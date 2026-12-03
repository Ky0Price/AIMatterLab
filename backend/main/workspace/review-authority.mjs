import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {remember} from './bounded-map.mjs';
export function stable(value){if(Array.isArray(value))return value.map(stable);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]));return value;}
export const digest=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(stable(value))).digest('hex');
export function reviewFingerprint(task){return digest({id:task.id,provider:task.provider,threadId:task.threadId,workflowVersion:task.workflowVersion,projectId:task.projectId,parameterRevision:task.parameterRevision,parameters:task.parameters,steps:task.steps,missingFields:task.missingFields||[],authoring:{projectId:task.authoring?.projectId,environmentId:task.authoring?.environmentId,inputRoot:task.authoring?.inputRoot},composition:task.composition,customCv:task.customCv?Object.fromEntries(['id','specSha','codeSha','parametersSha','revision'].map(key=>[key,task.customCv[key]])):null});}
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
 return remember(epochs, taskId, (epochs.get(taskId) || 0) + 1, {max:256});
}

export function requireConsumerRequest(value, keys, message) {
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
