import test from 'node:test';
import assert from 'node:assert/strict';
import {createConsumerArtifactAccess} from '../../backend/main/workspace/consumer-artifact-access.mjs';
import {saveDeploymentDraft} from '../../backend/main/workspace/deployment-state.mjs';
import {createTaskLocalReview} from '../../backend/main/workspace/task-local-review.mjs';
import {createTaskStage} from '../../backend/main/workspace/task-stage.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const admitted = Error('Request reached the domain handler');
function stopBeforeDomainWork() { throw admitted; }
const dependencies = {assertHuman:stopBeforeDomainWork, worker:{}};
const cases = [
 {
  label:'native stage save', accept:createTaskStage(dependencies).save,
  fields:['engine','inspectionId','taskId','values'], error:'Invalid typed stage request',
 },
 {
  label:'native input read', accept:createTaskLocalReview(dependencies).read,
  fields:['entryId','snapshotId','taskId'], error:'Invalid typed local human review request',
 },
 {
  label:'deployment draft save',
  accept:value=>saveDeploymentDraft({read:stopBeforeDomainWork}, {}, value),
  fields:['expectedRevision','mutationId','taskId','value'], error:'Invalid typed deployment request',
 },
 {
  label:'producer selection', accept:createConsumerArtifactAccess(dependencies).adopt,
  fields:['selectionId','taskId'], error:'Select only an opaque current workflow/artifact option',
 },
];

for (const {label, accept, fields, error} of cases) {
 test(label+' recognizes each exact field individually before domain work', ()=>checkGenerated(async ({integer,pick,string})=>{
  const taskId = string('abc019-_', 1, pick([1, 24, 199, 200]));
  const values = fields.map(key=>[key,key==='taskId'?taskId:string('abc019-_')]);
  const shift = integer(0, values.length-1);
  const input = Object.fromEntries([...values.slice(shift), ...values.slice(0,shift)]);
  const invoke = value=>Promise.resolve().then(()=>accept(value));
  await assert.rejects(invoke(input),cause=>cause===admitted);

  const compound = {...input, [fields.slice(0,2).join(',')]:true};
  for(const field of fields.slice(0,2))delete compound[field];
  // Direct domain calls can retain non-enumerable data when both names were combined.
  if(!Object.hasOwn(compound,'taskId'))Object.defineProperty(compound,'taskId',{value:taskId});
  await assert.rejects(invoke(compound),{message:error});

  const missing = {...input};
  delete missing[pick(fields)];
  for (const invalid of [missing, {...input, extra:true}, {...input, taskId:''},
   {...input, taskId:'x'.repeat(201)}, {...input, taskId:0}, [], null]) {
   await assert.rejects(invoke(invalid),{message:error});
  }
 }));
}
