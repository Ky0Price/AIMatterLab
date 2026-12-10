import {createHash,randomUUID} from 'node:crypto';
import {posix} from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import declarations from '../../../contracts/tools/scientific-parameter-views.json' with {type:'json'};
import {deploymentField} from '../../../contracts/compute/deployment.mjs';
import {actualAuthoringWorker,assertTaskWorker,sameWorkerBinding,validTaskWorkerSource} from '../../../contracts/compute/task-worker-binding.mjs';
import {parameterValue,setParameter,workflowMissing} from '../../../contracts/workflows/task-fields.mjs';
import {workflowInputPathKey} from '../../../contracts/workflows/task-input-fields.mjs';
import {resolveRoadmapInput,validateRoadmap} from '../../../contracts/workflows/roadmap.mjs';
import {applyScientificEdit,projectScientificParameters} from '../../../contracts/workflows/scientific-parameter-view.mjs';
import {remember} from './bounded-map.mjs';
import {hasTaskBinding,requireTaskRequest} from './review-authority.mjs';
import {taskOperation} from './task-operations.mjs';
import {commitNativeDraft,currentRunLock,localNativeExecutionState,roadmapNativeLock} from './task-native-execution.mjs';
import {nativeMdMirrors} from './task-native-md-mirrors.mjs';
import {readOperand} from '../../../contracts/workflows/scientific-native-text.mjs';
import {toolGroupIdentityText} from '../../../contracts/tools/tool-group.mjs';

const maxBytes=2*1024*1024, copyDir='studio-native-parameters';
const hash=value=>createHash('sha256').update(value).digest('hex');
const sha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const stepKey=value=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value);
const projectKey=value=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/.test(value);
const canonical=value=>typeof value==='string'&&value.length<=4096&&value.isWellFormed()&&value.startsWith('/')&&value!=='/'&&!/[\\\x00-\x1f\x7f]/.test(value)&&
 posix.normalize(value)===value&&!value.endsWith('/');
const within=(file,root)=>file===root||file.startsWith(root+'/');
const basename=value=>typeof value==='string'?value.split(/[\\/]/).at(-1):undefined;
const copyBasename=value=>typeof value==='string'&&value.length<=100&&value!=='.'&&value!=='..'&&!/[:/\\\x00-\x1f\x7f]/.test(value);
const list=value=>Array.isArray(value)?value:[];
const files=value=>Array.isArray(value)?value:[value];
const asPath=value=>typeof value==='string'?workflowInputPathKey(value):undefined;
const present=value=>value!==undefined&&value!==null&&value!=='';
const protectedPath=file=>/^\/(?:proc|sys|dev|etc)(?:\/|$)/.test(file)||
 file.split('/').some(part=>['.ssh','.aws','.azure','.gnupg','.kube','.codex','.git','custom-cv-library'].includes(part.toLowerCase()));

class SourceIssue extends Error {}
const issue=code=>{throw new SourceIssue(code);};
const ownerChanged=()=>Error('native_parameters_owner_changed: Reopen the original conversation and read its current draft.');

function validateRequest(value,save){
 requireTaskRequest(value,save?['taskId','stepId','parameterRevision','sourceId','etag','bindingKey','value']:['taskId','stepId'],'Invalid native parameters request');
 if(value.stepId!==null&&!stepKey(value.stepId)||save&&(!Number.isSafeInteger(value.parameterRevision)||value.parameterRevision<0||
   !/^[a-f0-9-]{36}$/.test(typeof value.sourceId==='string'?value.sourceId:'')||!sha(value.etag)||!sha(value.bindingKey)||
   !(typeof value.value==='number'&&Number.isFinite(value.value)||typeof value.value==='string'&&value.value.length<=128)))
  throw Error('Invalid native parameters request');
}

// A historical receipt must remain readable without fabricating authoring identity.
const receiptsFor=task=>[...list(task.nativeParameterCopies),...list(task.authoring?.nativeParameterCopies)];
const legacyReceiptOnly=value=>value&&Object.keys(value).length===1&&Array.isArray(value.nativeParameterCopies);
const groupAliases={inputs:{'run-in':'control','model-xyz':'structure'},outputs:{'dump-xyz':'trajectory','thermo-out':'thermodynamics'}};
function frozenMdGroup(catalog,graph,node){
 // Mirror the only applicable native group adapter (roadmap_group.py and
 // roadmap_invocation.py). Source commit/engine alone never proves grammar.
 const ref=graph.tool_group;
 if(node.tool!=='gpumd.md'||!sha(ref.version)||!catalog?.get)return null;
 const currentGroup=catalog.get('tool-group',ref.id);
 if(currentGroup?.schema_version!==1||currentGroup.id!==ref.id)return null;
 const group=catalog.get('tool-group-version',hash(ref.id+'\0'+ref.version));
 if(group?.schema_version!==1||group.group_id!==ref.id||group.group_version!==ref.version||
    typeof group.definition_text!=='string'||JSON.stringify(group.definition)!==group.definition_text||
    hash(toolGroupIdentityText(group.definition_text))!==ref.version||group.definition.id!==ref.id)return null;
 const recipe=list(group.definition.steps),members=recipe.filter(step=>step.id===node.id);
 if(members.length!==1||!equal(recipe.map(step=>step.id).sort(),graph.steps.map(step=>step.id).sort()))return null;
 const member=members[0],{tool_id:package_id,package_version,function_id}=member;
 if(!sha(package_version)||typeof package_id!=='string'||typeof function_id!=='string')return null;
 if(catalog.get('tool-package',package_id)?.schema_version!==1)return null;
 const pkg=catalog.get('tool-package-version',hash(package_id+'\0'+package_version));
 const matches=list(pkg?.manifest?.functions).filter(feature=>feature.id===function_id),feature=matches[0];
 if(pkg?.schema_version!==1||pkg.immutable!==true||pkg.package_id!==package_id||pkg.package_version!==package_version||
    pkg.manifest?.id!==package_id||matches.length!==1||feature.engine!==node.tool||!equal(feature.operation?.command,['{executable:gpumd}']))return null;
 const formats={inputs:{control:'gpumd.control',structure:'extxyz',potential:'potential'},outputs:{trajectory:'extxyz',thermodynamics:'gpumd.thermo'}};
 for(const side of ['inputs','outputs']){
  const ports=new Map();
  for(const port of list(feature[side])){
   const key=Object.hasOwn(groupAliases[side],port.id)?groupAliases[side][port.id]:port.id;
   if(ports.has(key)||port.type!=='file'||!Object.hasOwn(formats[side],key)||port.format!==formats[side][key]&&
      !(key==='thermodynamics'&&['text','txt'].includes(port.format)))return null;
   ports.set(key,port.id);
  }
  if(side==='inputs'&&(ports.size!==3||node.inputs.length!==3)||node[side].some(binding=>!ports.has(binding.port)))return null;
  if(side==='inputs')for(const [actual,declared] of ports){
   const source=member.inputs?.[declared],target=node.inputs.find(binding=>binding.port===actual)?.resource;
   if(source?.input_id){
    if(target!==source.input_id||!graph.inputs.includes(target))return null;
   }else{
    const producer=graph.steps.find(step=>step.id===source?.step_id);
    const output=producer?.tool==='gpumd.md'&&Object.hasOwn(groupAliases.outputs,source?.port_id)?groupAliases.outputs[source.port_id]:source?.port_id;
    if(actual==='control'||!target||!producer?.outputs.some(binding=>binding.port===output&&binding.resource===target))return null;
   }
  }
 }
 const compiled=list(group.compiled?.steps).find(step=>step.id===node.id);
 if(!compiled||compiled.tool_id!==package_id||compiled.package_version!==package_version||compiled.function_id!==function_id||
  !compiled.parameters||typeof compiled.parameters!=='object'||Array.isArray(compiled.parameters))return null;
 return {binding:{package_id,package_version,function_id},pinnedParameters:compiled.parameters,stamp:hash(JSON.stringify(feature))};
}

function invocation(task,stepId,catalog){
 const graph=task.roadmap, parameters=task.parameters||{};
 const ssh=(task.authoring?.workerBinding??task.workspace?.workerBinding)?.kind==='ssh';
 const matching=stepId===null?[]:list(graph?.steps).filter(step=>step.id===stepId);
 if(stepId!==null&&matching.length!==1)return {status:matching.length?'ambiguous':'unbound'};
 const node=matching[0],engine=node?.tool??parameters.engine;
 const forms=list(task.steps).filter(step=>node?step?.id===node.id:!step?.tool||step.tool===engine);
 const fields=forms.flatMap(step=>list(step?.fields));
 const rule=typeof engine==='string'&&Object.hasOwn(declarations.engines,engine)?declarations.engines[engine]:null;
 let registered;
 if(rule&&node&&graph.tool_group)try{registered=frozenMdGroup(catalog,graph,node);}catch{/* No verified grammar. */}
 const unsupported={status:'unsupported',engine,options:{fields,parameters,node}};
 // Resource adapters with a familiar engine name don't inherit its ports.
 if(!rule||node&&graph.tool_group&&!registered||forms.some(step=>step?.tool_function!==undefined&&
   (!registered||!equal(step.tool_function,registered.binding)))||forms.some(step=>step?.tool&&step.tool!==engine))return unsupported;
 const name=rule.source;
 const base={engine,node,name,registered,options:{engine,sourceRevision:rule.revision,node,fields,parameters}};
 if(node){
  if(engine!=='gpumd.md')return unsupported;
  const matches=list(node.inputs).filter(input=>input.port==='control');
  const port=matches[0]?.port,resourceId=matches[0]?.resource;
  if(matches.length!==1)return {...base,status:matches.length?'ambiguous':'unbound'};
  const source={kind:'native',name,port,resourceId};
  const resources=list(graph.resources).filter(resource=>resource.id===resourceId);
  if(resources.length!==1||list(graph.inputs).filter(id=>id===resourceId).length!==1||list(graph.steps).some(step=>list(step.outputs).some(output=>output.resource===resourceId)))
   return {...base,source,status:resources.length>1?'ambiguous':'unbound'};
  const resource=resources[0];
  if(!resource.field||deploymentField(resource.field)||list(task.steps).some(step=>list(step?.fields).some(field=>overlaps(field.key,resource.field)&&field.reference_only)))
   return {...base,source,status:'unbound'};
  const resolved=resolveRoadmapInput(parameters,resource);
  const candidates=files(resolved.value);
  if(resolved.ambiguous||candidates.length>1)return {...base,source,status:'ambiguous'};
  const file=asPath(candidates[0]);
  const status=canonical(file)&&!(ssh&&file!==candidates[0])?'ready':'unbound';
  return {...base,source,bound:status==='ready'?{file,resource,port,source}:undefined,status};
 }
 const source={kind:'native',name};
 // The standalone prepare path treats these paths as scheduler-side mounts,
 // not files on the authoring worker (identical spelling does not prove identity).
 if(task.deployment?.config?.inputSource==='remote'||task.deploymentDraft?.config?.inputSource==='remote')return {...base,source,status:'unbound'};
 const manifest=list(parameters.files),matches=manifest.filter(value=>basename(value)===name);
 const candidates=[...new Set(matches.map(asPath))];
 if(candidates.length!==1)return {...base,source,status:candidates.length?'ambiguous':'unbound'};
 const file=candidates[0];
 if(!canonical(file)||ssh&&!matches.includes(file))return {...base,source,status:'unbound'};
 // An explicitly declared control file cannot disagree with the mounted name.
 const nodeScopes=list(graph?.steps).map(step=>step.parameter_field).filter(Boolean);
 const controls=fields.filter(field=>!field.reference_only&&!nodeScopes.some(scope=>field.key===scope||field.key.startsWith(scope+'.'))&&
   ['file','files'].includes(field.type)&&['control_file','run_in','nep_in','run_file','nep_input'].includes(field.key.split('.').at(-1)));
 if(controls.some(field=>files(parameterValue(parameters,field.key)).some(value=>present(value)&&value!==name&&asPath(value)!==file)))
  return {...base,source,status:'ambiguous'};
 return {...base,source,bound:{file,source},status:'ready',manifest};
}

const overlaps=(a,b)=>!!a&&!!b&&(a===b||a.startsWith(b+'.')||b.startsWith(a+'.'));
const graphField=(graph,key)=>graph?.resources.some(resource=>overlaps(resource.field,key))||
 graph?.steps.some(step=>overlaps(step.parameter_field,key)||!step.parameter_field&&step.tool==='gpumd.md'&&overlaps('md',key));

function sameMemberSharedInput(inv){
 return inv.node&&inv.node.inputs.filter(binding=>binding.resource===inv.bound.resource.id).length>1;
}
function readOnlyReason(task,inv,overlay){
 if(currentRunLock(task))return 'execution_locked';
 if(task.composition||task.stageConfiguration||task.consumerStage||task.consumerArtifact)return 'separate_input_contract';
 if(overlay?.engines&&Object.hasOwn(overlay.engines,inv.engine))return 'adapter_unverified';
 // A member-level resource summary doesn't distinguish two ports of that member.
 if(sameMemberSharedInput(inv))return 'shared_binding';
 // The immutable recipe's input IDs cannot be split without editing the group.
 if(inv.registered&&(task.roadmap.outputs.includes(inv.bound.resource.id)||task.roadmap.steps.some(step=>
  step.inputs.some(binding=>binding.resource===inv.bound.resource.id&&(step.id!==inv.node.id||binding.port!==inv.bound.port)))))return 'shared_binding';
 if(inv.engine.startsWith('pydyn.')||inv.engine==='nep.eval'||!copyBasename(basename(inv.bound.file)))return 'no_native_edits';
 if(!inv.node&&task.roadmap){
  // The independent-job manifest must not move another invocation's input.
  if(task.roadmap.resources.some(resource=>resource.field==='files'||resource.field?.startsWith('files.'))||
    task.roadmap.steps.some(step=>step.parameter_field==='files'||step.parameter_field?.startsWith('files.')))return 'shared_binding';
  for(const step of list(task.steps))for(const field of list(step?.fields)){
   if(field.reference_only||!['file','files'].includes(field.type)||field.key==='files')continue;
   if(files(parameterValue(task.parameters,field.key)).some(value=>asPath(value)===inv.bound.file)&&graphField(task.roadmap,field.key))return 'shared_binding';
  }
 }
 return null;
}

const datasetPorts={'nep.train':{'train.xyz':'training','test.xyz':'monitoring'},'nep.eval':{'train.xyz':'evaluation','nep.txt':null}};
const datasetRowId=role=>role?role+'-index':'potential';
const datasetSpecs=engine=>Object.assign({},...Object.values(declarations.views[engine==='nep.train'?'nep-train':'nep-eval']));
function project(task,inv,content,reason,sourceStatus,datasets={inputs:[],issues:new Map()}){
 const source=inv.bound?.source??inv.source;
 const file=content?inv.bound?.file:undefined;
 // Native edit planning needs the real candidate operands even in a read-only
 // observation. The bindings never leave main; `reason` gates every edit key.
 const options={...inv.options,...(sourceStatus==='unsupported'&&{engine:undefined}),readOnly:!content,
  ...(inv.name&&{sourceName:inv.name}),...(file&&{sourcePath:file}),...(content&&{sourceText:content.text,sourceComplete:true}),
  inputs:[...(source?[{name:source.name,path:file,source:{...source,kind:'input'}}]:[]),...datasets.inputs]};
 // Dataset labels may be authored, but a raw field is not an access receipt.
 // Only the separately authorized mount below can publish a dataset locator.
 const roleKeys=Object.hasOwn(datasetPorts,inv.engine)?new Set(Object.values(datasetPorts[inv.engine]).flatMap(role=>
  datasetSpecs(inv.engine)[datasetRowId(role)].keys)):new Set();
 if(roleKeys.size)options.fields=list(options.fields).filter(field=>!roleKeys.has(field.key));
 const view=projectScientificParameters(options);
 // The form already owns saved field values. Don't echo an unverified file
 // value (for example a denied candidate embedded in the `files` detail).
 view.details=view.details.map(detail=>['file','files','object','list'].includes(detail.field.type)?{...detail,value:undefined}:detail);
 const md=content&&view.sourceRead&&inv.engine?.startsWith('gpumd.');
 const mirror=md?nativeMdMirrors(task,inv,content.text):()=>null;
 // The pure view deliberately removes native dt bindings for declared mirrors.
 // Recover only the exact same native row and let the execution-aware planner
 // prove both writes; never re-enable a pure-view conflict.
 let nativeDt;
 function unmaskedDt(row){
  if(!md||row.id!=='time-step'||row.status!=='known'||row.binding||!row.sources?.some(source=>source.kind==='field'))return row;
  nativeDt??=new Map(projectScientificParameters({...options,fields:[]}).sections
   .flatMap(section=>section.rows.filter(row=>row.id==='time-step').map(row=>[row.stage,row])));
  const raw=nativeDt.get(row.stage);
  return raw&&equal(raw.source,row.source)&&raw.value===row.value?{...row,binding:raw.binding}:row;
 }
 const bindings=new Map();
 function expose(binding,location,sync){
  if(reason||!content||!['native','native-insert'].includes(binding?.kind)||binding.syntax==='token')return;
  const key=hash(JSON.stringify([location,binding.kind,binding.command,binding.syntax,binding.source.line,binding.source.operand,sync?.key]));
  bindings.set(key,{binding,sync});
  return {key,syntax:binding.syntax,...(binding.affectedStages?.length?{affectedStages:binding.affectedStages}:{})};
 }
 const clean=(row,location,editable=true)=>{
  const {binding,slots,...rest}=row;
  const relation=mirror(unmaskedDt(row));
  const datasetIssue=datasets.issues.get(row.id);
  const conflict=relation?.conflict||datasetIssue;
  const plan=relation?.sync;
  // For a constant thermostat both endpoints are the same checked scalar.
  // Put a single editor on the target row; no misleading endpoint-only editor.
  const edit=editable&&!conflict&&(row.status==='known'||row.status==='omitted')?expose(plan?.operands[0]??binding,location,plan):undefined;
  const sources=relation?[...list(rest.sources),...relation.sources.filter(item=>!list(rest.sources).some(source=>equal(source,item)))]:rest.sources;
  const unverifiedFile=['file','files'].includes(rest.field?.type);
  return {...rest,...(unverifiedFile&&{status:'unknown',value:undefined,reason:'unavailable'}),
   ...(sources&&{sources}),...(!content&&rest.status==='unknown'&&!rest.reason?{reason:sourceStatus}:{}),
   ...(conflict&&{status:'unknown',value:undefined,reason:rest.reason==='conflicting-input-role'?rest.reason:datasetIssue??'conflict'}),...(edit&&{edit}),
   ...(slots&&{slots:slots.map((slot,index)=>clean(slot,[...location,index],editable&&!relation&&!conflict&&row.status!=='configured'))})};
 };
 return {projection:{...view,sections:view.sections.map(section=>({...section,rows:section.rows.map((row,index)=>clean(row,[section.id,index]))}))},bindings};
}

function nextDraft(task,inv,copy,tag,mirror){
 const next=structuredClone(task),edits=[];
 const update=(key,value)=>{
  next.parameters=setParameter(next.parameters,key,value);
  edits.push(key);
  // Retain only prior approvals for unchanged values; the new copy already
  // has its own receipt and must not authorize any further import.
  const old=next.manualInputs?.[key];
  if(old){
   const approvedValues=equal(old.value,parameterValue(task.parameters,key))?list(old.approvedValues).filter(item=>files(value).includes(item)):[];
   if(approvedValues.length)next.manualInputs[key]={...old,value:structuredClone(value),approvedValues};
   else delete next.manualInputs[key];
  }
 };
 if(inv.node){
  const {resource,port}=inv.bound;
  const graph=next.roadmap,step=graph.steps.find(item=>item.id===inv.node.id);
  const portBinding=step.inputs.find(binding=>binding.port===port);
  const shared=graph.steps.some(item=>item.inputs.some(binding=>binding.resource===resource.id&&binding!==portBinding))||graph.outputs.includes(resource.id);
  if(shared&&(inv.registered||sameMemberSharedInput(inv)||graph.resources.length>=256||graph.inputs.length>=256))issue('shared_binding');
  const resourceId=shared?'native-'+tag:resource.id;
  // Keep a dedicated scalar path when no other resource, invocation parameter
  // object or manifest depends on that field. Otherwise isolate the actual port.
  const privateScalar=!shared&&!overlaps('engine',resource.field)&&!overlaps('files',resource.field)&&
   !list(next.parameters.files).some(file=>asPath(file)===inv.bound.file)&&
   typeof parameterValue(next.parameters,resource.field)==='string'&&
   !graph.resources.some(other=>other.id!==resource.id&&overlaps(other.field,resource.field))&&
   !graph.steps.some(item=>overlaps(item.parameter_field,resource.field)||!item.parameter_field&&item.tool==='gpumd.md'&&overlaps('md',resource.field));
  const field=privateScalar?resource.field:'native_input_copies.'+tag;
  if(!privateScalar&&(graphField(graph,field)||Object.hasOwn(next.parameters.native_input_copies||{},tag)||
    next.parameters.native_input_copies!==undefined&&(!next.parameters.native_input_copies||typeof next.parameters.native_input_copies!=='object'||Array.isArray(next.parameters.native_input_copies)))||
    shared&&graph.resources.some(item=>item.id===resourceId))issue('binding_conflict');
  const replacement={...resource,id:resourceId,field,file_name:basename(copy.path)};
  if(shared){
   graph.resources.push(replacement);graph.inputs.push(resourceId);portBinding.resource=resourceId;
   // Preserve authored grouping and retarget only the selected member's
   // exact source references. Other members keep both old port and summary.
   for(const group of list(graph.display_groups)){
    for(const entry of list(group.primary))if(entry.kind==='resource'&&entry.step_id===step.id&&entry.resource_id===resource.id)entry.resource_id=resourceId;
   }
  }else graph.resources[graph.resources.findIndex(item=>item.id===resource.id)]=replacement;
  update(field,copy.path);
  try{next.roadmap=validateRoadmap(graph);}catch{issue('binding_conflict');}
  if(resolveRoadmapInput(next.parameters,replacement).value!==copy.path)issue('binding_conflict');
 }else{
  const before=inv.bound.file;
  for(const step of list(next.steps))for(const field of list(step?.fields)){
   if((step?.tool&&step.tool!==inv.engine)||field.reference_only||!['file','files'].includes(field.type)||overlaps(field.key,'files')||deploymentField(field.key))continue;
   const old=parameterValue(next.parameters,field.key);
   const replace=value=>asPath(value)===before?copy.path:value;
   const value=Array.isArray(old)?old.map(replace):replace(old);
   if(!equal(old,value)){
    if(graphField(next.roadmap,field.key))issue('shared_binding');
    update(field.key,value);
   }
  }
  update('files',inv.manifest.map(value=>asPath(value)===before?copy.path:value));
  if(invocation(next,null).bound?.file!==copy.path)issue('binding_conflict');
 }
 if(mirror)update(mirror.key,mirror.value);
 next.parameterRevision++;
 if(inv.node)next.manualRoadmapRevision=next.parameterRevision;
 next.manualEdits={...next.manualEdits,...Object.fromEntries(edits.map(key=>[key,next.parameterRevision]))};
 next.review={status:'not_run'};
 if(next.localInputReview)next.localInputReview={status:'stale',reason:'Native draft input changed'};
 next.missingFields=workflowMissing(next.steps||[],next.parameters,next.missingFields||[]);
 // One entry for each still-bound copy, not a per-edit history log.
 const referenced=new Set(list(next.parameters.files).map(asPath));
 for(const resource of list(next.roadmap?.resources))for(const value of files(resolveRoadmapInput(next.parameters,resource).value))referenced.add(asPath(value));
 const prior=receiptsFor(next).filter(row=>row&&referenced.has(row.path));
 next.nativeParameterCopies=[...prior,copy];
 if(legacyReceiptOnly(next.authoring)&&next.workspace?.workerBinding)delete next.authoring;
 else if(next.authoring)delete next.authoring.nativeParameterCopies;
 return next;
}

/** Typed desktop scope only. Worker read/materialize ports are existing data I/O,
 * not grants, source generation, execution, or arbitrary renderer paths. */
export function createTaskNativeParameters({records,worker,catalog,current,getProvider=()=>undefined,assertIdle=()=>{},getPresetOverlay=()=>null,assertEvidence}){
 const receipts=new Map(),connectionIds=new WeakMap();
 function context(taskId){
  const selected=structuredClone(current());
  if(selected?.taskId!==taskId||!selected.threadId||!selected.provider||!Number.isSafeInteger(selected.serial)||
    (getProvider()??selected.provider)!==selected.provider)throw ownerChanged();
  const task=structuredClone(records.read(taskId));
  if(task.id!==taskId||task.workflowVersion!==2||task.provider!==selected.provider||task.threadId!==selected.threadId||!hasTaskBinding(records,task))throw ownerChanged();
  if(!Number.isSafeInteger(task.parameterRevision)||task.parameterRevision<0)throw Error('Current saved parameter revision required');
  const {connection,connectionEpoch:epoch}=worker;
  const overlay=structuredClone(getPresetOverlay());
  const projectId=task.authoring?.projectId??task.workspace?.id;
  const root=task.authoring?.inputRoot??task.workspace?.root;
  const source=task.authoring?.workerBinding?{source:'authoring',binding:task.authoring.workerBinding}:{source:'workspace',binding:task.workspace?.workerBinding};
  let identity,status;
  const matchesRuntime=()=>identity?.kind!=='ssh'||(connection.health?.runtime_id??connection.health?.runtimeId??identity.runtimeId)===identity.runtimeId;
  if(!connection)status='offline';
  else if(!projectKey(projectId)||!canonical(root)||selected.projectId!==projectId||task.projectId!==projectId||
    task.workspace&&task.workspace.id!==projectId||task.authoring?.inputRoot&&selected.inputRoot!==root||
   task.authoring?.environmentId&&selected.environmentId!==task.authoring.environmentId)status='denied';
  else{
   try{
    identity=actualAuthoringWorker(worker);
    assertTaskWorker(task,worker);
    if(!Number.isSafeInteger(epoch)||!validTaskWorkerSource(source)||!sameWorkerBinding(source.binding,worker)||
     task.workspace?.workerBinding&&!sameWorkerBinding(task.workspace.workerBinding,worker))issue('unverified_service');
    // Compare the saved authoring receipt to the verified worker layout; it is
    // not inferred or repaired from a project name supplied by the renderer.
    if(!matchesRuntime())issue('unverified_service');
    if(!canonical(identity.root)||root!==posix.join(identity.root,'projects',projectId,'inputs'))status='denied';
   }catch{status='unverified_service';}
  }
  const guard=()=>{
   if(!equal(selected,current())||(getProvider()??selected.provider)!==selected.provider||!hasTaskBinding(records,task)||
     !equal(task,records.read(taskId))||worker.connection!==connection||worker.connectionEpoch!==epoch||!equal(overlay,getPresetOverlay()))throw ownerChanged();
   if(identity&&!status){
    try{if(!matchesRuntime()||!equal(identity,actualAuthoringWorker(worker))||!sameWorkerBinding(source.binding,worker))throw ownerChanged();}catch{throw ownerChanged();}
   }
  };
  const call=async(method,path,data)=>{
   guard();let result;
   try{result=await worker.request(method,path,data);}
   catch(error){guard();throw error;}
   guard();return result;
  };
  if(connection&&!connectionIds.has(connection))connectionIds.set(connection,randomUUID());
  const recheck=()=>({selected,connectionId:connection&&connectionIds.get(connection),epoch,identity,status,taskStamp:hash(JSON.stringify(task)),
    overlayStamp:hash(JSON.stringify(overlay??null))});
  return {task,root,projectId,guard,call,status,recheck,overlay,identity};
 }
 async function projectAccess(ctx,file,{freshCopy=false}={}){
  const {task,root,projectId,identity}=ctx;
  if(protectedPath(file))issue('denied');
  const tail=file.startsWith(root+'/')?file.slice(root.length+1):null;
  if(tail?.startsWith(copyDir+'/')&&(!tail.startsWith(copyDir+'/'+hash(task.id)+'/')||
    !freshCopy&&!receiptsFor(task).some(row=>row?.path===file&&sha(row.sha256)&&Number.isSafeInteger(row.size)&&row.size>=0)))issue('denied');
  if(within(file,identity.root)&&!tail)issue('denied');
  let projects;
  try{projects=await ctx.call('GET','/api/projects');}catch(error){ctx.guard();issue('unavailable');}
  const rows=list(projects).filter(row=>row?.id===projectId),project=rows[0];
  if(rows.length!==1||project.conversation_scope||!Array.isArray(project.policy?.input_roots)||
    project.authoring_task_id!==undefined&&project.authoring_task_id!==task.id||
    project.authoring_only===true&&project.authoring_task_id!==task.id&&
     !(project.studio_workspace?.schema_version===1&&task.workspace?.id===projectId&&task.workspace?.root===root))issue('denied');
  const exclusive=project.authoring_task_id===task.id;
  if(!exclusive||!tail){
   const known=list(task.authoring?.imports).some(row=>row.status==='passed'&&(row.path===file||row.source===file))||
    list(task.authoring?.generatedInputs).includes(file)||list(task.workspace?.assets).some(row=>row.path===file)||
    !!tail?.startsWith(copyDir+'/'+hash(task.id)+'/')&&receiptsFor(task).some(row=>row?.path===file);
   const selected=Object.entries(task.manualInputs||{}).some(([key,row])=>
    list(row.approvedValues).some(value=>asPath(value)===file)&&equal(row.value,parameterValue(task.parameters,key)));
   // A shared named workspace is not authority to discover a different
   // conversation's files. Require an exact grant or recorded selection.
   if((!tail&&!project.policy.input_roots.some(grant=>canonical(grant)&&within(file,grant)))||
     (!freshCopy&&!project.policy.input_roots.includes(file)&&!known&&!selected))issue('denied');
  }
  if(typeof assertEvidence!=='function')issue('denied');
  try{await assertEvidence(task.provider,{task,projectId,file});}catch{ctx.guard();issue('denied');}
  ctx.guard();
  return project;
 }
 async function text(ctx,file){
  let offset=0,etag,size;const parts=[];
  for(let page=0;page<10;page++){
   let row;
   try{row=await ctx.call('POST','/api/workspace/read',{project_id:ctx.projectId,name:file,offset});}
   catch(error){
    ctx.guard();
    if(/outside the authorized|permission|access.denied/i.test(error.message))issue('denied');
    if(/symbolic link|cyclic read/i.test(error.message))issue('redirected');
    if(/changed|hash conflict/i.test(error.message))issue('conflict');
    issue('unavailable');
   }
   if(typeof row?.path!=='string'||typeof row.name!=='string')issue('incomplete');
   if(row.path!==file||row.name!==file)issue('redirected');
   if(!sha(row.sha256)||!Number.isSafeInteger(row.size)||row.size<0)issue('incomplete');
   if(offset&&(etag!==row.sha256||size!==row.size))issue('conflict');
   etag=row.sha256;size=row.size;
   if(row.binary===true||typeof row.text==='string'&&(!row.text.isWellFormed()||row.text.includes('\0')))issue('binary');
   if(size>maxBytes||row.binary!==false||typeof row.text!=='string')issue('incomplete');
   const length=Buffer.byteLength(row.text);
   if(row.offset!==offset+length||row.offset>size||row.truncated!==(row.offset<size))issue('incomplete');
   parts.push(row.text);
   if(!row.truncated){
    const content=parts.join('');
    if(hash(content)!==etag)issue('conflict');
    return {path:file,sha256:etag,size,text:content};
   }
   if(!length)issue('incomplete');
   offset=row.offset;
  }
  issue('incomplete');
 }
 async function locked(ctx,inv){
  const reason=readOnlyReason(ctx.task,inv,ctx.overlay);
  if(reason)return {reason};
  if(!catalog?.transaction||!catalog.get||!catalog.put)return {reason:'execution_lock_unverified'};
  const local=localNativeExecutionState(catalog,ctx.task);
  if(!local)return {reason:null,local};
  const graphReason=await roadmapNativeLock(ctx,worker,local);
  return {reason:graphReason||(!equal(local,localNativeExecutionState(catalog,ctx.task))?'execution_lock_unverified':null),local};
 }
 function linked(task,file){
  return [...list(task.workspace?.assets),...list(task.authoring?.imports)].some(row=>row.path===file&&row.mode==='link');
 }
 async function datasetLocators(ctx,inv,observed){
  const inputs=[],issues=new Map(),ports=Object.hasOwn(datasetPorts,inv.engine)?datasetPorts[inv.engine]:null;
  if(!ports||!inv.manifest||!observed.content)return {inputs,issues};
  const spec=datasetSpecs(inv.engine);
  for(const [name,role] of Object.entries(ports)){
   const id=datasetRowId(role);
   const raw=inv.manifest.filter(value=>basename(value)===name);
   const candidates=[...new Set(raw.map(asPath))],visible=[];
   const keys=spec[id].keys;
   const declarations=keys.flatMap(key=>files(parameterValue(ctx.task.parameters,key))).filter(present);

   // The standalone consumer mounts by basename. Do not turn a duplicate
   // manifest into a unique executable binding by dropping a denied path.
   if(candidates.length<=100)for(const file of candidates){
    if(!canonical(file)||ctx.identity.kind==='ssh'&&!raw.includes(file)||linked(ctx.task,file))continue;
    try{
     if(!equal(observed.policy,await projectAccess(ctx,file)))continue;
     visible.push({name,path:file,...(role&&{role}),source:{kind:'input',port:name}});
    }catch(error){if(!(error instanceof SourceIssue))throw error;}
   }
   inputs.push(...visible);
   if(candidates.length>1)issues.set(id,'ambiguous');
   else if(candidates.length&&!visible.length)issues.set(id,'denied');
   if(candidates.length===1&&visible.length===1&&declarations.some(value=>value!==name&&asPath(value)!==visible[0].path))
    issues.set(id,'conflicting-input-role');
  }
  return {inputs,issues};
 }
 async function observe(ctx,inv){
  const {task}=ctx;
  if(!inv.bound)return {status:inv.status};
  if(ctx.status)return {status:ctx.status};
  try{
   const {file}=inv.bound;
   if(linked(task,file))issue('redirected');
   const policy=await projectAccess(ctx,file);
   const content=await text(ctx,file);
   const pinned=[...receiptsFor(task),...list(task.workspace?.assets),
    ...list(task.authoring?.imports).filter(row=>row.status==='passed')].filter(row=>row?.path===file&&sha(row.sha256));
   if(pinned.some(row=>row.sha256!==content.sha256||row.size!==undefined&&row.size!==content.size))issue('conflict');
   if(!equal(policy,await projectAccess(ctx,file)))issue('conflict');
   return {status:'ready',content,policy};
  }catch(error){if(error instanceof SourceIssue)return {status:error.message};throw error;}
 }
 const saveResult=(status,ctx,stepId)=>({status,taskId:ctx.task.id,stepId,parameterRevision:ctx.task.parameterRevision});
 return {
  async read(value){
   validateRequest(value,false);
   const {taskId,stepId}=value,ctx=context(taskId),inv=invocation(ctx.task,stepId,catalog);
   const overlaid=ctx.overlay?.engines&&Object.hasOwn(ctx.overlay.engines,inv.engine);
   const observed=overlaid?{status:'unsupported'}:await observe(ctx,inv),{status,content,policy}=observed;
   let reason=overlaid?'adapter_unverified':content?(await locked(ctx,inv)).reason:null;
   const datasets=content?await datasetLocators(ctx,inv,observed):undefined;
   if(content&&!reason)try{
    // No worker action: probe the same slot used by prepare/execute/confirm.
    await taskOperation(records,taskId,'native-parameters-read-idle',randomUUID(),()=>{ctx.guard();assertIdle(ctx.task);});
   }catch{ctx.guard();reason='busy';}
   ctx.guard();
   const {projection,bindings}=project(ctx.task,inv,content,reason,status,datasets);
   let source=null;
   if(content){
    const id=randomUUID();source={id,name:basename(content.path),etag:content.sha256,...content};
    if(bindings.size)remember(receipts,id,{anchor:{...ctx.recheck(),taskId,stepId,etag:content.sha256},
     policyStamp:hash(JSON.stringify(policy)),adapter:inv.registered}, {max:128});
   }
   return {...saveResult(status,ctx,stepId),source,projection,readOnlyReason:reason??(content&&!bindings.size?'no_native_edits':null)};
  },
  async save(value){
   validateRequest(value,true);
   const {taskId,stepId,sourceId,etag,bindingKey,value:replacement}=value,ctx=context(taskId);
   const receipt=receipts.get(sourceId),anchor={...ctx.recheck(),taskId,stepId,etag};
   if(!equal(receipt?.anchor,anchor)||ctx.task.parameterRevision!==value.parameterRevision)return saveResult(ctx.status??'stale',ctx,stepId);
   // Consume each editable observation only once. A lost write acknowledgement
   // leaves an unbound copy; a retry with this observation cannot publish again.
   return taskOperation(records,taskId,'native-parameters-save',JSON.stringify([sourceId,bindingKey,replacement]),async()=>{
    try{ctx.guard();assertIdle(ctx.task);}catch(error){ctx.guard();return saveResult('busy',ctx,stepId);}
    if(receipts.get(sourceId)!==receipt)return saveResult('stale',ctx,stepId);
    receipts.delete(sourceId);
    const inv=invocation(ctx.task,stepId,catalog);
    if(!equal(inv.registered,receipt.adapter))return saveResult('stale',ctx,stepId);
    const observed=await observe(ctx,inv);
    if(!observed.content)return saveResult(observed.status,ctx,stepId);
    if(observed.content.sha256!==etag||receipt.policyStamp!==hash(JSON.stringify(observed.policy)))return saveResult('conflict',ctx,stepId);
    const initialLock=await locked(ctx,inv);
    if(initialLock.reason)return saveResult('read_only',ctx,stepId);
    const {bindings}=project(ctx.task,inv,observed.content,null,'ready'),plan=bindings.get(bindingKey);
    if(!plan)return saveResult('read_only',ctx,stepId);
    const {binding,sync}=plan;
    const scalar=sync&&readOperand(String(replacement),binding.syntax);
    if(sync&&(scalar===undefined||sync.positive&&!(scalar>0)))return saveResult('invalid_value',ctx,stepId);
    let edited;
    try{
     const original=observed.content.text;
     if(!sync)edited=applyScientificEdit(original,binding,replacement);
     else{
      edited=original;
      // Validate each span against the same exact receipt and splice right to
      // left so one edit can't shift the other endpoint or alter its comment.
      for(const operand of [...sync.operands].sort((a,b)=>b.start-a.start)){
       const changed=applyScientificEdit(original,operand,replacement);
       const end=changed.length-(original.length-operand.end);
       edited=edited.slice(0,operand.start)+changed.slice(operand.start,end)+edited.slice(operand.end);
      }
     }
    }
    catch(error){
     if(error.code==='scientific_edit_invalid_value')return saveResult('invalid_value',ctx,stepId);
     if(error.code==='scientific_edit_conflict')return saveResult('conflict',ctx,stepId);
     throw error;
    }
    if(edited===observed.content.text)return saveResult('unchanged',ctx,stepId);
    if(Buffer.byteLength(edited)>maxBytes)return saveResult('incomplete',ctx,stepId);
    const tag=randomUUID(),sourceName=basename(inv.bound.file),name=copyDir+'/'+hash(taskId)+'/'+tag+'/'+sourceName;
    const copy={id:tag,path:ctx.root+'/'+name,sha256:hash(edited),size:Buffer.byteLength(edited)};
    let next;
    try{next=nextDraft(ctx.task,inv,copy,tag,sync&&{key:sync.key,value:scalar});}catch(error){
     if(error instanceof SourceIssue)return saveResult('read_only',ctx,stepId);
     throw error;
    }
    // The read endpoint checks worker project authorization. The materialize
    // endpoint also pins the destination directories and never replaces a file.
    // /workspace/write has an admin overwrite path; do not fall back to it.
    try{
     if(!equal(observed.policy,await projectAccess(ctx,copy.path,{freshCopy:true})))return saveResult('conflict',ctx,stepId);
     if((await text(ctx,inv.bound.file)).sha256!==etag)return saveResult('conflict',ctx,stepId);
     if(!equal(initialLock.local,localNativeExecutionState(catalog,ctx.task)))return saveResult('read_only',ctx,stepId);
     assertIdle(ctx.task);
    }catch(error){ctx.guard();return saveResult(error instanceof SourceIssue?error.message:'busy',ctx,stepId);}
    let written;
    try{written=await ctx.call('POST','/api/workspace/materialize',{project_id:ctx.projectId,name,content:edited});}
    catch(error){
     ctx.guard();
     const status=/Unknown route|Unsupported worker route|Safe stage materialization requires/i.test(error.message)?'materialize_unavailable':
      /linked or replaced|no-follow|symbolic link/i.test(error.message)?'redirected':'uncertain';
     return saveResult(status,ctx,stepId);
    }
    let finalLock;
    try{
     if(written?.status!=='created'||written.name!==name||written.path!==copy.path||written.sha256!==copy.sha256||written.size!==copy.size)issue('uncertain');
     if(!equal(observed.policy,await projectAccess(ctx,inv.bound.file))||(await text(ctx,inv.bound.file)).sha256!==etag)issue('conflict');
     if(!equal(observed.policy,await projectAccess(ctx,copy.path,{freshCopy:true})))issue('conflict');
     const verified=await text(ctx,copy.path);
     if(verified.sha256!==copy.sha256||verified.size!==copy.size||verified.text!==edited)issue('uncertain');
     finalLock=await locked(ctx,inv);
     if(finalLock.reason||!equal(initialLock.local,finalLock.local))return saveResult('read_only',ctx,stepId);
     assertIdle(ctx.task);ctx.guard();
    }catch(error){
     ctx.guard();
     // Never bind on an uncertain response, even if the worker did write it.
     return saveResult(error.message==='conflict'?'conflict':'uncertain',ctx,stepId);
    }
    try{
     if(!commitNativeDraft({catalog,records,ctx,next,locks:finalLock.local,assertIdle,invocationCurrent:()=>
      equal(inv,invocation(ctx.task,stepId,catalog))}))return saveResult('stale',ctx,stepId);
    }catch(error){
     if([5,6].includes(error.errcode&255))return saveResult('busy',ctx,stepId);
     throw error;
    }
    return {status:'saved',taskId,stepId,parameterRevision:next.parameterRevision,
     source:{...copy,name:sourceName,etag:copy.sha256},scientificValidation:'not_run'};
   }).catch(error=>{if(error.operationNotStarted)return saveResult('busy',ctx,stepId);throw error;});
  },
 };
}
