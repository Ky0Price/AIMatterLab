import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {scientificSpec} from "../../../contracts/compute/deployment.mjs";


import {digest,reviewFingerprint,guardedReviewRequests,hasTaskBinding,matchesAuthoringSelection,readReviewText,requireTaskRequest,createInputReview,reviewEntryMetadata,reviewClosureDigest} from './review-authority.mjs';
const clone=value=>structuredClone(value),hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value),object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const basename=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,191}$/.test(value)&&!['.','..'].includes(value);
function inputPath(value){return typeof value==='string'&&value.startsWith('/')&&!/[\\\r\n\0]/.test(value)&&!value.split('/').some(part=>part==='..'||part==='.');}
const request=(value,keys)=>requireTaskRequest(value,keys,'Invalid typed local human review request');
function safeTask(task,verification=false,statusOnly=false){
 if(task.workflowVersion!==2||task.parameters?.engine!=='pygas.build')throw Error('Local review supports only canonical pygas.build; GPUMD sampling/other engines need a separate closed input contract');
 if(statusOnly){if(!task.authoring?.projectId||!task.authoring.environmentId||!inputPath(task.authoring.inputRoot))throw Error('The owned registered authoring context is required');return;}
 if(!task.composition||task.composition.status!=='rendered'||task.composition.render_blocked||task.composition.missing_fields?.length||task.composition.reasons?.length)throw Error('Complete and save the actual canonical graph/source before human review');
 if(!task.authoring?.projectId||!task.authoring.environmentId||!inputPath(task.authoring.inputRoot))throw Error('The owned registered authoring context is required');
}
const localReadPolicy = {
 minimumSize: 0,
 acceptOffset: (value, offset) => value.size === 0 || value.offset > offset,
 invalidPage: 'Only bounded complete UTF-8 canonical inputs are supported; binary/oversized/invalid reads remain blocked',
 changed: 'Input changed between preview pages',
 incomplete: 'Full input readback hash/size differs',
 tooManyPages: 'Input read exceeded bounded complete review pages',
};

/** Ignored candidate. Main must inject sender validation, native confirm, and a dedicated receipt store. No MCP method exists. */
export function createTaskLocalReview({records,worker,current,assertHuman,confirm,receiptStore,uuid=randomUUID,now=Date.now}){
 function owner(taskId,verification=false,statusOnly=false){
  const task=records.read(taskId),selection=clone(current());
  if(!matchesAuthoringSelection(task,selection)||!hasTaskBinding(records,task))throw Error('Select this current conversation-owned workflow for local review');
  safeTask(task,verification,statusOnly);if(!worker.connection)throw Error('Connect the selected worker before local review');return {task,selection,verification,statusOnly,connection:worker.connection,state:clone(worker.connection)};
 }
 const {guard,call}=guardedReviewRequests(worker,owner,'Local review owner, task revision, environment or worker changed');
 function human(event){if(assertHuman(event)!==true)throw Error('Only the actual trusted human interface can review local inputs');}
 const file=(snapshot,filePath)=>readReviewText(call,snapshot,filePath,localReadPolicy);
 async function closure(start){
  const task=start.task,spec=scientificSpec(task),root=task.authoring.inputRoot.replace(/\/$/,''),c=task.composition;
  if(!inputPath(c.graphPath)||!inputPath(c.sourcePath)||path.posix.basename(c.graphPath)!=='workflow.json'||path.posix.basename(c.sourcePath)!=='build_bias.py'||path.posix.dirname(c.sourcePath)!==path.posix.dirname(c.graphPath)||!c.graphPath.startsWith(root+'/'))throw Error('Canonical pair paths must remain in this owned workspace');
  const pair=await call(start,'/api/pygas/composition/read',{project_id:task.authoring.projectId,environment_id:task.authoring.environmentId,source_id:'pygas',workspace_id:task.id,path:c.graphPath});
  if(pair.workspace_id!==task.id||pair.project_id!==task.authoring.projectId||pair.kind!=='pygas-composition'||!equal(pair.composition,c)||!pair.graph||pair.render_blocked||pair.missing_fields?.length||pair.reasons?.length||pair.catalog?.ports?.status!=='passed'||pair.catalog?.settings_schema?.status!=='passed'||!object(pair.catalog.source?.files))throw Error('Current source-backed pair is not fully rendered and matched');
  if(!['metad','cvonly'].includes(pair.graph.mode))throw Error('This first local build form supports source-matched metad/cvonly only; OPES needs a separately closed state contract');
  const runtime=await call(start,'/api/runtime-guide',{environment_id:task.authoring.environmentId,engine:'pygas.build'});
  if(runtime.status!=='observed'||!hash(runtime.receipt)||runtime.facts?.environment_id!==task.authoring.environmentId||runtime.facts?.engine!=='pygas.build'||!hash(runtime.facts?.configuration_sha256)||!inputPath(runtime.facts?.python?.executable)||!inputPath(runtime.facts?.executables?.python)||runtime.facts?.python?.registration_match!==true)throw Error('A current observed registered runtime receipt is required, never an assumed installation');
  const graph=await file(start,c.graphPath),source=await file(start,c.sourcePath),expected=c.expected;
  if(!expected||!hash(expected.journal_sha256)||!equal(Object.keys(expected.files||{}).sort(),['build_bias.py','workflow.json'])||graph.sha256!==c.graph_sha256||source.sha256!==c.source_sha256||graph.sha256!==expected.files['workflow.json']||source.sha256!==expected.files['build_bias.py'])throw Error('Actual canonical pair hash/CAS differs');
  let actual,header;const index=source.text.indexOf('\n');try{actual=JSON.parse(graph.text);if(!source.text.startsWith('# studio-pygas-source: ')||index<0)throw Error();header=JSON.parse(source.text.slice('# studio-pygas-source: '.length,index));}catch{throw Error('Canonical graph/source header is invalid');}
  if(!equal(actual,pair.graph)||header.composition?.schema!=='studio.composition/1'||header.composition.graph_sha256!==graph.sha256||header.composition.body_sha256!==digest(source.text.slice(index+1))||!equal(header.catalog_files,pair.catalog.source.files))throw Error('Graph/source/current library source binding differs');
  const io=header.io,bindings=header.composition.inputs;
  if(!object(bindings)||Object.keys(bindings).length<1||Object.keys(bindings).length>32||!io||io.portable!==true||io.workflow!=='workflow.json'||!Array.isArray(io.inputs)||!Array.isArray(io.outputs)||io.outputs.length!==1||!basename(io.outputs[0])||!io.outputs[0].endsWith('.pt')||spec.parameters.output_file!==io.outputs[0]||pair.graph.settings?.artifact_formats&&!equal(pair.graph.settings.artifact_formats,['torchscript']))throw Error('Only an explicit single TorchScript canonical build has a closed reviewed IO contract; AOTI/unknown outputs stay blocked');
  if(io.inputs.length!==1||!basename(io.inputs[0])||pair.graph.settings?.atoms_path!==io.inputs[0]||!hash(bindings[io.inputs[0]]))throw Error('Actual saved structure input binding is missing');
  const privateBindings=pair.graph.metadata?.studio_custom_cvs||[];
  if(!Array.isArray(privateBindings)||privateBindings.length>1||!equal(privateBindings,pair.catalog.custom_cv_bindings||[]))throw Error('Only zero or one exact currently approved private primitive is supported in this first local form');
  if(privateBindings.length){const b=privateBindings[0],v=task.customCv;if(!v||v.id!==b.id||v.specSha!==b.spec_sha256||v.codeSha!==b.code_sha256||v.parametersSha!==b.parameters_sha256||!hash(b.numerical_receipt_sha256)||!basename(b.module_file)||b.module_file!=='studio_custom_'+b.code_sha256+'.py'||bindings[b.module_file]!==b.code_sha256)throw Error('Exact current approved private module/numerical/structure lineage is required');}
  const names=['workflow.json','build_bias.py',...Object.keys(bindings)];if(new Set(names).size!==names.length||names.some(name=>!basename(name))||!equal(Object.keys(spec.inputs).sort(),names.slice().sort()))throw Error('Scientific inputs do not exactly equal the known canonical dependency closure');
  const directory=path.posix.dirname(c.graphPath),entries=[];
  for(const name of names){const location=directory+'/'+name;if(spec.inputs[name]!==location)throw Error('A canonical dependency is not the actual selected owned file');const value=name==='workflow.json'?graph:name==='build_bias.py'?source:await file(start,location);if(name in bindings&&value.sha256!==bindings[name])throw Error('Saved selected structure/reference/module changed');const role=name==='workflow.json'?'canonical-graph':name==='build_bias.py'?'generated-source':privateBindings.some(b=>b.module_file===name)?'approved-private-module':name===io.inputs[0]?'structure':'source-bound-reference';entries.push({id:uuid(),name,path:location,sha256:value.sha256,size:value.size,role,text:value.text});}
  const stage=task.stageConfiguration;
  if(stage){
   const identity=items=>items.map(({name,path,sha256,size})=>({name,path,sha256,size}));
   if(stage.origin!=='human-source-contract'||stage.engine!=='pygas.build'||!equal(stage.pair,c)||!equal(identity(stage.files),identity(entries)))throw Error('Reopen the visible stage form for this current saved canonical pair');
   for(const [key,value]of Object.entries(stage.derivedValues||{}))if(!equal(spec.parameters[key],value))throw Error('A source-derived native parameter differs from its saved stage source: '+key);
  }
  return {engine:spec.engine,spec,graph:pair.graph,composition:clone(c),catalogFiles:clone(pair.catalog.source.files),runtimeReceipt:runtime.receipt,runtimeConfigurationSha:runtime.facts.configuration_sha256,runtimeInterpreter:runtime.facts.python.executable,runtimeConfiguredInvocation:runtime.facts.executables.python,privateBindings:clone(privateBindings),entries};
 }
 const review=createInputReview({records,receiptStore,owner,guard,human,request,closure,file,confirm,uuid,now,
  inspectDetails:data=>({runtimeReceiptSha:data.runtimeReceipt}),
  statusDetails:task=>({taskId:task.id,fileCheck:'Saved human receipt identity only; current files and ABI are not validated by status. Re-read at prepare and execute'}),
  afterRead:(_snapshot,event)=>human(event),
  afterRecheck:(snapshot,event)=>{human(event);guard(snapshot);},
  confirmation:({task},before)=>({taskId:task.id,projectId:task.authoring.projectId,environmentId:task.authoring.environmentId,
   inputRoot:task.authoring.inputRoot,parametersSha:digest(task.parameters),runtimeInterpreter:before.runtimeInterpreter,
   runtimeConfiguredInvocation:before.runtimeConfiguredInvocation,runtimeConfigurationSha:before.runtimeConfigurationSha,
   parameterRevision:task.parameterRevision,scope:'Local input completeness only; target validation and human execution remain required',
   entries:before.entries.map(reviewEntryMetadata),composition:before.composition,runtimeReceiptSha:before.runtimeReceipt,privateBindings:before.privateBindings}),
  messages:{staleChallenge:'Local review challenge is stale or already used',superseded:'A newer local review replaced this challenge',
   changedOwner:'Reviewed workflow identity changed',unknownEntry:'Select only an opaque listed review entry',
   changedEntry:'The actual input changed after inspection',unopened:'Open every actual listed input before local confirmation',
   staleConfirmation:'Local review is stale',changedBefore:'Saved source/runtime/dependency identity changed before confirmation',
   changedAfter:'Saved inputs/runtime changed during native confirmation'},
 });
 const {authority}=review;
 async function verify(taskId){const start=owner(taskId,true),receipt=receiptStore.get(start.task.localInputReview?.receiptId);if(!authority(start.task))throw Error('A current independent local human receipt is required');const data=await closure(start);if(reviewClosureDigest(data)!==receipt.closureSha)throw Error('Local reviewed files/source/runtime changed; review the current actual inputs');return {authority:authority(start.task),receipt:clone(receipt),data};}
 async function verifyActual(taskId){const start=owner(taskId,true),data=await closure(start),sha=reviewClosureDigest(data);return {authority:{kind:'input-observation',id:sha,sha256:sha},receipt:{closureSha:sha},data};}
 async function verifyPrepared(taskId,run,config,sourcePaths,execution=false,actual=false){
  const checked=await (actual?verifyActual(taskId):verify(taskId)),start=owner(taskId,true),receipt=checked.receipt,data=checked.data;
  if(config.target!=='local'||config.inputSource!=='local'||config.targetId!==start.task.authoring.environmentId||run.engine!==data.engine||run.project_id!==config.projectId||run.environment_id!==config.targetId||run.environment_snapshot?.id!==config.targetId||(execution?!['draft','ready'].includes(run.status):run.status!=='draft'||run.validation?.status!=='not_run')||run.identity||run.started_at||run.exit||!equal(run.parameters,data.spec.parameters))throw Error('Only a fresh unstarted local draft in the registered runtime may match the actual input observation');
  const runtimeIdentity=await call(start,'/api/run/environment-identity',{run_id:run.id});
  if(runtimeIdentity?.kind!=='immutable-run-environment-identity-v1'||runtimeIdentity.run_id!==run.id||runtimeIdentity.project_id!==run.project_id||runtimeIdentity.environment_id!==run.environment_id||runtimeIdentity.engine!==run.engine||runtimeIdentity.configuration_sha256!==data.runtimeConfigurationSha||runtimeIdentity.interpreter!==data.runtimeConfiguredInvocation||!object(run.environment_snapshot)||run.environment_snapshot.executables?.python!==data.runtimeConfiguredInvocation)throw Error('Immutable prepared runtime snapshot differs from the worker-authoritative full human-reviewed registration fingerprint');
  const names=data.entries.map(entry=>entry.name).sort();if(!object(sourcePaths)||!equal(Object.keys(sourcePaths).sort(),names)||!equal(run.inputs,sourcePaths)||!Array.isArray(run.snapshots)||run.snapshots.length!==names.length||new Set(run.snapshots.map(item=>item.name)).size!==names.length)throw Error('Actual run snapshot names/inputs differ from the reviewed closure');
  const lineage=[];
  for(const entry of data.entries){
   const snapshot=run.snapshots.find(item=>item.name===entry.name),source=sourcePaths[entry.name];
   if(!snapshot||snapshot.source!==source||snapshot.sha256!==entry.sha256||snapshot.size!==entry.size||!inputPath(source)||path.posix.basename(source)!==entry.name)throw Error('Actual snapshot source/name/size/hash differs from the human-reviewed input');
   if(source!==entry.path){
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(config.projectId)||!source.endsWith('/projects/'+config.projectId+'/inputs/adopt-'+entry.sha256.slice(0,24)+'/'+entry.name))throw Error('Unknown source-to-adoption lineage is not a reviewed input');
    const adopted=await call(start,'/api/workspace/read',{project_id:config.projectId,name:source,offset:0});
    if(adopted.path!==source||adopted.sha256!==entry.sha256||adopted.size!==entry.size||adopted.binary!==false||adopted.truncated||typeof adopted.text!=='string'||digest(adopted.text)!==entry.sha256)throw Error('Actual adopted copy differs or requires unsupported paged adoption read');
   }
   const actual=await call(start,'/api/run/input',{run_id:run.id,name:entry.name});
   if(actual.name!==entry.name||actual.sha256!==entry.sha256||actual.size!==entry.size||actual.editable!==true||typeof actual.text!=='string'||Buffer.byteLength(actual.text)!==entry.size||digest(actual.text)!==entry.sha256)throw Error('Actual immutable snapshot readback differs from the reviewed file');
   lineage.push({name:entry.name,role:entry.role,sourcePath:entry.path,adoptedPath:source,sha256:entry.sha256,size:entry.size});
  }
  const expectedVersions=data.privateBindings.map(item=>({entry_id:item.id,spec_sha256:item.spec_sha256,code_sha256:item.code_sha256,parameters_sha256:item.parameters_sha256}));
  const versions=run.private_cv_versions||[];if(!equal(versions,expectedVersions))throw Error('Actual run private version lineage differs; unknown/history versions remain blocked');
  return {authority:checked.authority,lineage,closureSha:receipt.closureSha};
 }
 function beginOperation(taskId){const start=owner(taskId,true);return {taskId,selection:start.selection,connection:start.connection,workerState:start.workerState,fingerprint:reviewFingerprint(start.task),receiptId:start.task.localInputReview?.receiptId,deployment:clone({config:start.task.deployment?.config,revision:start.task.deployment?.revision})};}
 function assertOperation(token){const start=owner(token.taskId,true);if(start.connection!==token.connection||!equal(start.workerState,token.workerState)||!equal(start.selection,token.selection)||reviewFingerprint(start.task)!==token.fingerprint||start.task.localInputReview?.receiptId!==token.receiptId||!equal({config:start.task.deployment?.config,revision:start.task.deployment?.revision},token.deployment))throw Error('Local review operation owner/selection/input/deployment changed');}
 return {...review,verify,verifyActual,verifyPrepared,verifyPreparedActual:(id,run,config,paths,execution=false)=>verifyPrepared(id,run,config,paths,execution,true),beginOperation,assertOperation};
}
