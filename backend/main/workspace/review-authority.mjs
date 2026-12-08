import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {remember} from './bounded-map.mjs';
import {scientificTaskSteps} from '../../../contracts/workflows/task-fields.mjs';
export function stable(value){if(Array.isArray(value))return value.map(stable);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]));return value;}
export const digest=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(stable(value))).digest('hex');
export function reviewFingerprint(task){return digest({id:task.id,provider:task.provider,threadId:task.threadId,workflowVersion:task.workflowVersion,projectId:task.projectId,parameterRevision:task.parameterRevision,parameters:task.parameters,steps:scientificTaskSteps(task.steps),missingFields:task.missingFields||[],authoring:{projectId:task.authoring?.projectId,environmentId:task.authoring?.environmentId,inputRoot:task.authoring?.inputRoot},composition:task.composition,customCv:task.customCv?Object.fromEntries(['id','specSha','codeSha','parametersSha','revision'].map(key=>[key,task.customCv[key]])):null});}
/** receipt is read ONLY from a separate main-owned store, never the task/renderer/MCP. */
export function reviewAuthority(task,{target='local',receipt}={}){
 if(target==='local'&&task.workflowVersion===2&&receipt?.kind==='local-human-input-review-v1'&&task.localInputReview?.status==='confirmed'&&task.localInputReview.receiptId===receipt.id&&receipt.taskId===task.id&&receipt.fingerprint===reviewFingerprint(task)&&['pygas.build','bias.validate','gpumd.sampling'].includes(receipt.engine)&&receipt.engine===task.parameters?.engine)return {kind:'local-human',id:receipt.id,sha256:digest(receipt)};
 if(task.review?.status==='ready'&&task.review.parameterRevision===task.parameterRevision)return {kind:'ai',parameterRevision:task.parameterRevision};
 return null;
}
export function sameAuthority(left,right){return !!left&&!!right&&digest(left)===digest(right);}

export function matchesAuthoringSelection(task, selection) {
 return selection && selection.provider === task.provider && selection.threadId === task.threadId &&
  selection.taskId === task.id && selection.projectId === task.authoring?.projectId &&
  selection.environmentId === task.authoring?.environmentId && selection.inputRoot === task.authoring?.inputRoot &&
  Number.isSafeInteger(selection.serial);
}

export function hasTaskBinding(records, task) {
 return !records.deleted(task.provider, task.threadId) && records.bound(task.provider, task.threadId)?.id === task.id;
}

export function hasAuthoringOwner(records, task, selection) {
 return !!task.threadId && hasTaskBinding(records, task) && matchesAuthoringSelection(task, selection);
}

export function nextReviewEpoch(epochs, taskId) {
 // A challenge can outlive its task's cache entry. Use an identity that cannot recur.
 return remember(epochs, taskId, Symbol(), {max:256});
}

export function requireTaskRequest(value, keys, message) {
 if (!value || typeof value !== 'object' || Array.isArray(value) ||
     !isDeepStrictEqual(Object.keys(value).sort(), keys.slice().sort()) ||
     typeof value.taskId !== 'string' || !value.taskId || value.taskId.length > 200) {
  throw Error(message);
 }
}

export function guardedReviewRequests(worker, owner, ownerChangedMessage) {
 function guard(snapshot) {
  const current = owner(snapshot.task.id, snapshot.verification, snapshot.statusOnly);
  if (snapshot.connection !== current.connection || !isDeepStrictEqual(snapshot.state, current.state) ||
      !isDeepStrictEqual(snapshot.task, current.task) || !isDeepStrictEqual(snapshot.selection, current.selection)) {
   throw Error(ownerChangedMessage);
  }
 }
 async function call(snapshot, target, data, method = 'POST') {
  guard(snapshot);
  const value = await worker.request(method, target, data);
  guard(snapshot);
  return value;
 }
 return {guard, call};
}

export const reviewEntryMetadata = ({text, ...entry}) => entry;
export const reviewClosureDigest = value => digest({
 ...value, entries: value.entries.map(({id, text, ...entry}) => entry),
});

/** The science-specific owner, closure and native dialog remain with each review. */
export function createInputReview({
 records, receiptStore, owner, guard, human, request, closure, file, confirm, uuid, now,
 inspectDetails, readDetails, statusDetails, confirmation, afterRead, afterRecheck, onConfirmed, messages,
}) {
 const inspections = new Map(), epochs = new Map();
 function challenge({taskId, snapshotId}) {
  const saved = inspections.get(snapshotId);
  if (!saved || saved.taskId !== taskId || saved.used || epochs.get(taskId) !== saved.epoch) throw Error(messages.staleChallenge);
  return saved;
 }
 function sameOwner(snapshot, saved, message) {
  if (!isDeepStrictEqual(snapshot.selection, saved.selection) || reviewFingerprint(snapshot.task) !== saved.fingerprint) throw Error(message);
 }
 async function inspect(value, event) {
  request(value, ['taskId']); human(event);
  const {taskId} = value, snapshot = owner(taskId), epoch = nextReviewEpoch(epochs, taskId);
  const data = await closure(snapshot);
  guard(snapshot); human(event);
  if (epochs.get(taskId) !== epoch) throw Error(messages.superseded);
  const {task, selection} = snapshot, snapshotId = uuid();
  remember(inspections, snapshotId, {taskId, epoch, selection, fingerprint:reviewFingerprint(task),
   closure:data, closureSha:reviewClosureDigest(data), viewed:new Set(), used:false}, {max:64});
  return {taskId, snapshotId, scope:'local-human-input-review-v1', parameterRevision:task.parameterRevision,
   engine:data.engine, entries:data.entries.map(reviewEntryMetadata), parameters:structuredClone(task.parameters),
   steps:structuredClone(task.steps || []), graph:structuredClone(data.graph), ...inspectDetails(data),
   aiReview:structuredClone(task.review), canConfirm:false, scientificValidation:'not_run'};
 }
 async function read(value, event) {
  request(value, ['taskId', 'snapshotId', 'entryId']); human(event);
  const saved = challenge(value), snapshot = owner(value.taskId);
  sameOwner(snapshot, saved, messages.changedOwner);
  const entry = saved.closure.entries.find(item => item.id === value.entryId);
  if (!entry) throw Error(messages.unknownEntry);
  const actual = await file(snapshot, entry.path, entry.binary);
  if (actual.sha256 !== entry.sha256 || actual.size !== entry.size) throw Error(messages.changedEntry);
  afterRead(snapshot, event); challenge(value);
  saved.viewed.add(entry.id);
  return {...reviewEntryMetadata(entry), text:actual.text, complete:true, ...readDetails?.(entry),
   canConfirm:saved.viewed.size === saved.closure.entries.length};
 }
 async function confirmReview(value, event) {
  request(value, ['taskId', 'snapshotId']); human(event);
  const {taskId} = value, saved = challenge(value);
  saved.used = true;
  const snapshot = owner(taskId);
  sameOwner(snapshot, saved, messages.staleConfirmation);
  const before = await closure(snapshot);
  if (reviewClosureDigest(before) !== saved.closureSha) throw Error(messages.changedBefore);
  human(event);
  const accepted = await confirm(confirmation(snapshot, before, taskId), event);
  guard(snapshot); human(event);
  if (accepted !== true) return {taskId, status:'cancelled'};
  const after = await closure(snapshot);
  if (reviewClosureDigest(after) !== saved.closureSha) throw Error(messages.changedAfter);
  afterRecheck(snapshot, event);
  const {provider, threadId} = snapshot.task;
  const receipt = {kind:'local-human-input-review-v1', id:uuid(), taskId, provider, threadId, target:'local',
   engine:after.engine, fingerprint:saved.fingerprint, closureSha:saved.closureSha,
   closure:{...after, entries:after.entries.map(reviewEntryMetadata)}, confirmedAt:now(), scientificValidation:'not_run'};
  receiptStore.put(receipt.id, structuredClone(receipt));
  const task = records.read(taskId);
  task.localInputReview = {status:'confirmed', kind:receipt.kind, receiptId:receipt.id, parameterRevision:task.parameterRevision};
  onConfirmed?.(task);
  if (task.deployment) {
   delete task.deployment.prepared;
   delete task.deployment.request;
  }
  records.save(task);
  return {taskId, status:'confirmed', receipt:structuredClone(receipt), aiReview:structuredClone(task.review)};
 }
 function authority(task, target = 'local') {
  return reviewAuthority(task, {target, receipt:task.localInputReview?.receiptId?receiptStore.get(task.localInputReview.receiptId):null});
 }
 function status(value, event) {
  request(value, ['taskId']); human(event);
  const snapshot = owner(value.taskId, false, true), {task} = snapshot, saved = authority(task);
  guard(snapshot); human(event);
  return {taskId:value.taskId, parameterRevision:task.parameterRevision, provider:task.provider, threadId:task.threadId,
   status:saved?.kind==='local-human'?'current':task.localInputReview?'stale':'not_run',
   authority:saved?.kind==='local-human'?saved:null, scope:'local', ...statusDetails(task)};
 }
 return {inspect, read, confirm:confirmReview, status, authority};
}

export async function readReviewText(call, snapshot, filePath, policy) {
 let offset = 0, text = '', identity;
 for (let page = 0; page < 9; page++) {
  const value = await call(snapshot, '/api/workspace/read', {
   project_id: snapshot.task.authoring.projectId, name: filePath, offset,
  });
  if (value.path !== filePath || value.binary !== false || typeof value.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(value.sha256) || !Number.isSafeInteger(value.size) ||
      value.size < policy.minimumSize || value.size > 2 * 1024 * 1024) {
   throw Error(policy.invalidMetadata ?? policy.invalidPage);
  }
  if (typeof value.text !== 'string' || !Number.isSafeInteger(value.offset) ||
      value.offset > value.size || !policy.acceptOffset(value, offset)) {
   throw Error(policy.invalidPage);
  }
  const next = {sha256: value.sha256, size: value.size};
  if (identity && !isDeepStrictEqual(identity, next)) throw Error(policy.changed);
  identity = next;
  text += value.text;
  if (value.truncated) {
   offset = value.offset;
   continue;
  }
  if (value.offset !== value.size || Buffer.byteLength(text) !== value.size || digest(text) !== value.sha256) {
   throw Error(policy.incomplete);
  }
  return {path:filePath, ...identity, text};
 }
 throw Error(policy.tooManyPages);
}
