import {localReviewUnsupportedCode} from "../../../contracts/workflows/local-review-eligibility.mjs";
import {createWorkerResourceReader} from '../compute/worker-resources.mjs';import {engineContracts} from "../../../contracts/tools/engine-contracts.mjs";
import {randomUUID} from 'node:crypto';import {isDeepStrictEqual as equal} from 'node:util';
import {verifyConsumerInputs} from './consumer-input-closure.mjs';import {scientificSpec} from "../../../contracts/compute/deployment.mjs";import {digest,reviewFingerprint,guardedReviewRequests,requireTaskRequest,hasAuthoringOwner,readReviewText,createInputReview,reviewEntryMetadata,reviewClosureDigest} from './review-authority.mjs';
const clone=v=>structuredClone(v),hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const request=(value,keys)=>requireTaskRequest(value,keys,'Invalid typed consumer input review request');
const inputReadPolicy = {
 minimumSize: 1,
 acceptOffset: (value, offset) => value.offset > offset,
 invalidMetadata: 'Actual input metadata/format differs',
 invalidPage: 'Complete bounded UTF8 text required',
 changed: 'Input changed across pages',
 incomplete: 'Full actual UTF8 readback differs',
 tooManyPages: 'Input exceeds bounded complete pages',
};
/** Local scientific-input authority only. Target selection/confirmation is an independent main store. */
export function createTaskConsumerReview({records,worker,current,assertHuman,confirm,receiptStore,artifactAccess,targetReview,uuid=randomUUID,now=Date.now}){
 const readResource=createWorkerResourceReader(worker);
 function human(e){if(assertHuman(e)!==true)throw Error('Trusted human input review required');}
 function owner(id,verification=false,statusOnly=false){const task=records.read(id),selection=clone(current());if(task.workflowVersion!==2||!['bias.validate','gpumd.sampling'].includes(task.parameters?.engine)||!hasAuthoringOwner(records,task,selection)||!worker.connection)throw Error('Select the current consumer workflow in its original connected authoring workspace');if(statusOnly&&(!task.authoring?.projectId||!task.authoring.environmentId||typeof task.authoring.inputRoot!=='string'||!task.authoring.inputRoot.startsWith('/')||/[\\\r\n\0]/.test(task.authoring.inputRoot)||task.authoring.inputRoot.split('/').some(part=>part==='.'||part==='..')))throw Error('The owned registered authoring context is required');if(!statusOnly){const unsupported=localReviewUnsupportedCode(task.parameters?.engine,task.parameters);if(unsupported&&unsupported!=='LOCAL_REVIEW_UNSUPPORTED_CONSUMER_MODE')throw Error(unsupported);if(task.composition?.status!=='rendered'||task.composition.render_blocked)throw Error('Save and complete the actual current canonical pair');if(unsupported)throw Error(unsupported);}return {task,selection,verification,statusOnly,connection:worker.connection,state:clone(worker.connection)};}
 const {guard,call}=guardedReviewRequests(worker,owner,'Consumer input owner, revision, worker or authoring context changed');
 async function file(o,filePath,binary){
  if(typeof filePath!=='string'||!filePath.startsWith(o.task.authoring.inputRoot.replace(/\/$/,'')+'/')||/[\\\0\r\n]/.test(filePath)||filePath.split('/').some(x=>x==='.'||x==='..'))throw Error('Only current selected owned consumer inputs may be reviewed');
  if (!binary) {
   const {size,sha256,text}=await readReviewText(call,o,filePath,inputReadPolicy);
   return {path:filePath,size,sha256,binary:false,text};
  }
  const value=await call(o,'/api/workspace/read',{project_id:o.task.authoring.projectId,name:filePath,offset:0});
  if(value.path!==filePath||!hash(value.sha256)||!Number.isSafeInteger(value.size)||value.size<=0||value.size>64*1024*1024||value.binary!==true)throw Error('Actual input metadata/format differs');
  if(value.text!==null||value.truncated)throw Error('Binary review must expose metadata only');
  return {path:filePath,size:value.size,sha256:value.sha256,binary:true,text:null};
 }
 async function closure(o){const p=await artifactAccess.deriveCurrentProducer(o.task.id);guard(o);if(!equal(p.task,o.task)||!equal(p.selection,o.selection))throw Error('Exact current producer owner differs');const spec=scientificSpec(o.task),data=await verifyConsumerInputs({engine:spec.engine,task:o.task,spec,readFile:name=>file(o,spec.inputs[name],name===spec.parameters.bias_file),producer:p.producer,currentPair:{composition:p.pair.composition,graph:p.pair.graph},privateBindings:p.privateBindings});guard(o);return {...data,spec,graph:clone(p.pair.graph),composition:clone(p.pair.composition),privateBindings:clone(p.privateBindings),producer:{runId:p.producer.run.id,projectId:p.producer.run.project_id,output:clone(p.producer.artifact)},validationPlan:validationPlan(spec),authoring:{projectId:o.task.authoring.projectId,environmentId:o.task.authoring.environmentId,inputRoot:o.task.authoring.inputRoot},entries:data.entries.map(e=>({...e,id:uuid()}))};}
 const validationPlan=spec=>({device:'cuda',fdStep:spec.parameters.validation?.fd_step??spec.parameters.fd_step??engineContracts.engines[spec.engine].validation_controls.fd_step.default,fdAtol:spec.parameters.validation?.fd_atol??spec.parameters.fd_atol??engineContracts.engines[spec.engine].validation_controls.fd_atol.default,explicit:clone(spec.parameters.validation||{}),fullCvAtomSelection:clone(spec.parameters.atom_selection),coverage:spec.parameters.validation?.atom_selection?{kind:'explicit-FD-sample',indices:clone(spec.parameters.validation.atom_selection)}:{kind:'worker-source-derived',rule:'All distinct declared CV atoms when <=32, otherwise a deterministic sample of 8 declared atoms. Actual report records exact coverage.'},history:spec.parameters.validation_history?'Explicit saved bias+CV validation history; not an MD restart':'No history selected; zero-force checks alone cannot establish the full WT bias target behavior',sourceFiles:Object.fromEntries(['tools/derivatives.py','tools/derivative_selection.py','engine_contracts.json'].map(name=>['backend/worker/studio_worker/'+name,digest(readResource('studio_worker/'+name))])),scope:'Source technical numerical controls, not physical parameters or executed evidence'});
 function guardHuman(snapshot,event){guard(snapshot);human(event);}
 const review=createInputReview({records,receiptStore,owner,guard,human,request,closure,file,confirm,uuid,now,
  inspectDetails:data=>({runtimeReceiptSha:null,targetConfirmationRequired:true,validationPlan:clone(data.validationPlan)}),
  readDetails:entry=>({binary:entry.binary,evidence:entry.binary?'metadata-only-current-producer-not-ABI':'complete-UTF8'}),
  statusDetails:()=>({targetConfirmationRequired:true,fileCheck:'Saved human receipt identity only; current files, producer and ABI are not validated by status. Full re-read at prepare/execute and separate target receipt required'}),
  afterRead:guardHuman,afterRecheck:guardHuman,
  onConfirmed:task=>{task.localTargetReview={status:'stale',reason:'Scientific input review was newly confirmed; confirm the selected target separately'};},
  confirmation:({task},before,taskId)=>({kind:'consumer-science-native-scope-v1',taskId,projectId:task.authoring.projectId,
   environmentId:task.authoring.environmentId,parametersSha:digest(task.parameters),parameterRevision:task.parameterRevision,
   entries:before.entries.map(reviewEntryMetadata),composition:clone(before.composition),privateBindings:clone(before.privateBindings),
   consumerConstraints:clone(before.consumerConstraints),validationPlan:clone(before.validationPlan),
   scope:'Scientific input completeness only, binary SHA/source metadata not ABI; target environment remains unselected/unconfirmed, separate target review and human execution required'}),
  messages:{staleChallenge:'Consumer input review is stale, forged or consumed',superseded:'Newer input inspection superseded this one',
   changedOwner:'Consumer scientific input review changed',unknownEntry:'Select only a listed opaque input',
   changedEntry:'Actual selected input changed after inspection',unopened:'Open every actual text input and explicitly inspect serialized binary metadata first',
   staleConfirmation:'Input review is stale',changedBefore:'Actual input/source/producer changed before confirmation',
   changedAfter:'Actual inputs/source/producer changed during confirmation'},
 });
 const {authority}=review;
 async function verify(taskId){const o=owner(taskId,true),auth=authority(o.task),receipt=receiptStore.get(o.task.localInputReview?.receiptId);if(auth?.kind!=='local-human'||!receipt)throw Error('Independent current human scientific input receipt required');const data=await closure(o);if(reviewClosureDigest(data)!==receipt.closureSha)throw Error('Actual source/input/producer changed; review the saved science again');guard(o);return {authority:auth,receipt:clone(receipt),data};}
 function beginOperation(taskId){const o=owner(taskId,true);return {taskId,selection:o.selection,connection:o.connection,state:o.state,fingerprint:reviewFingerprint(o.task),receiptId:o.task.localInputReview?.receiptId,targetReceiptId:o.task.localTargetReview?.receiptId,deployment:clone({config:o.task.deployment?.config,revision:o.task.deployment?.revision})};}
 function assertOperation(token){const o=owner(token.taskId,true);if(o.connection!==token.connection||!equal(o.state,token.state)||!equal(o.selection,token.selection)||reviewFingerprint(o.task)!==token.fingerprint||o.task.localInputReview?.receiptId!==token.receiptId||o.task.localTargetReview?.receiptId!==token.targetReceiptId||!equal({config:o.task.deployment?.config,revision:o.task.deployment?.revision},token.deployment))throw Error('Consumer operation owner/input/deployment receipt changed');}
 async function verifyPrepared(...args){const api=targetReview();if(!api)throw Error('Independent target confirmation is unavailable');return api.verifyPrepared(...args);}
 async function verifyActual(taskId){const o=owner(taskId,true),data=await closure(o),sha=reviewClosureDigest(data);guard(o);return {authority:{kind:'input-observation',id:sha,sha256:sha},receipt:{closureSha:sha},data};}
 return {...review,verify,verifyActual,verifyPrepared,verifyPreparedActual:(...args)=>targetReview().verifyPreparedActual(...args),beginOperation,assertOperation};
}
