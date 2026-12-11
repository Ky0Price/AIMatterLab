import {isMagusTemplateName,isMagusTemplateText} from '../../../contracts/tools/magus-template-text.mjs';
import {scienceTarget,approveScienceSubmit,matchesScienceResource} from './magus-resource-access.mjs';
import {managedComputeSetupNames} from '../../../contracts/agent/managed-compute-capabilities.mjs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {billingResource} from './queue-billing.mjs';
import {isDeepStrictEqual} from 'node:util';
import {visibleUserText} from '../../../contracts/agent/user-message.mjs';
import {inspectDesktopSource,transferRelease,withDesktopRelease} from './resource-release-transfer.mjs';
import {bindResourceToolDefinition} from './resource-tool-definition.mjs';
import {isResourceWorkflowOwner,ownsResourceSetup,publicToolTargets,readSetupOwnerScope,resourceToolProject,resourceToolPaidReview,resourceToolTargets,toolSetupOwner} from './resource-tool-scope.mjs';

const selection=/^ssh:[A-Za-z0-9_-]{1,100}$/;
const sha256=/^[a-f0-9]{64}$/;
const planFields=['request_id','route','manifest','project_id','cluster_id','environment_id'];
const fields=(value,required,optional=[])=>{
 if(!value||typeof value!=='object'||Array.isArray(value)||required.some(key=>!Object.hasOwn(value,key))||
    Object.keys(value).some(key=>!required.includes(key)&&!optional.includes(key)))throw Error('Invalid resource tool request');
};
const portablePath=(root,child)=>{
 const rel=path.posix.relative(root,child);
 return path.posix.isAbsolute(child)&&!path.posix.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('../');
};
const ownerKey=({provider,threadId})=>JSON.stringify([provider,threadId]);
const setupRequest=/install|configur|setup|set up|adopt|register|tool|script|安装|配置|接入|登记|工具|脚本|\b(?:save|prepare|update)\b[^.!?\r\n]{0,48}\bdraft\b|(?:保存|准备|起草|更新)[^。！？\r\n]{0,24}草稿/i;
const hasDirectory=text=>/(?:~\/|(?<![A-Za-z0-9_.:/])\/[^\s/])/.test(text)||namesDirectory(text,'~');
function namesDirectory(text,value){
 if(!value)return false;
 for(let at=text.indexOf(value);at>=0;at=text.indexOf(value,at+1)){
  const after=text.slice(at+value.length);
  if((!at||!/[A-Za-z0-9_.:/~-]/.test(text[at-1]))&&
   (!after||/^[\s'"\x60),;:!?，。；：、！？）]/.test(after)||/^[./](?:\s|$)/.test(after)))return true;
 }
 return false;
}
const directoryRequired=()=>Object.assign(Error('Use the script directory designated by the user for this resource'),{operationNotStarted:true});
function discoveryRecovery(error,id,directory,command){
 if(typeof directory!=='string'||typeof id!=='string'||!selection.test(id))return error;
 const usable=(path.posix.isAbsolute(directory)||directory==='~'||directory.startsWith('~/'))&&
  directory.length<=2048&&!/[\\\x00-\x1f\x7f]/.test(directory)&&!directory.split('/').includes('..');
 if(!usable)return error;
 const quoted="'"+directory.replaceAll("'", `'"'"'`)+"'";
 const list='find '+quoted+' -mindepth 1 -maxdepth 1 -print | head -n 80';
 if(Buffer.byteLength(list)>8192)return error;
 return Object.assign(error,{discoveryRecovery:{resource_id:id,command_lease:command,
  next_tool_call:command?{name:'run_compute_command',arguments:{resource_id:id,request_id:randomUUID(),
   command:list}}:
   {name:'acquire_compute_resource',arguments:{resource_id:id,access:'command'}}}});
}
const input=(name,description,properties,required=Object.keys(properties),readOnlyHint=true)=>({
 name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint}
});
const resource_id={type:'string',pattern:selection.source};
const setup_id={type:'string',pattern:sha256.source};
const text={type:'string',minLength:1,maxLength:2048};
const string={type:'string'};
const integer={type:'integer'};
const strings={type:'array',items:string};
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const record=additionalProperties=>({type:'object',additionalProperties});
const port=object({filename:string,format:string});
const artifact=object({kind:{enum:['archive','binary']},url:string,sha256:setup_id,filename:string,executable:string},
 ['kind','sha256','filename','executable']);
const parameters=record({type:['string','number','boolean']});
const parameter_specs=record(object({
 type:{enum:['string','boolean','integer','number']},
 required:{type:'boolean'},
 default:{type:['string','number','boolean']},
},['type','required']));
const selected_definition=object({
 package_ref:{type:'string',description:'Opaque package_ref from scientific_skill_catalog.selected_skill.definitions in this turn.'},
 function_id:text,test_case_id:text
});
const testInputs=record({anyOf:[object({path:{type:'string',description:'Absolute path on the selected resource, within an authorized input root.'}}),object({text:string})]});
const manifest={
 ...object({
  id:{type:'string',description:'Lowercase identifier using letters, digits and hyphens, beginning with a letter.'},
  name:string,version:string,description:string,
  source:{anyOf:[
   object({kind:{enum:['installed']},executable:{type:'string',description:'Absolute path of the program or reviewed script to execute on the selected resource.'},sha256:setup_id},['kind','executable']),
   object({kind:{enum:['git']},url:string,commit:string,executable:string}),
   artifact,
  ]},
  interpreter:{enum:['bash','python']},
  argv:{...strings,description:'Arguments after the executable. Use individual strings and optional {input:port}, {output:port} or {param:name} references. Use [] when there are no arguments. No shell operators or scheduler command.'},
  dependencies:strings,support_files:strings,parameters,parameter_specs,
  citations:{type:'array',items:object({url:string,title:string,version:string},['url'])},
  build:object({steps:{type:'array',items:object({command:string,args:strings,cwd:string},['command','args'])},max_seconds:integer}),
  inputs:record(port),outputs:record(port),
  test:object({
   inputs:{...testInputs,description:'Supply one fixture per declared input port using {path} or {text}.'},
   outputs:record(object({sha256:setup_id,contains:string,json_keys:strings,min_bytes:integer},[])),
   parameters,max_seconds:{type:'integer',minimum:1,maximum:600},
   resources:object({cpus:integer,gpus:integer,memory_mb:integer,qos:string},[]),
  },['inputs','max_seconds']),
  git_bootstrap:{...artifact,properties:{...artifact.properties,kind:{enum:['archive']}}},
 },['id','name','version','source','argv','inputs','outputs','test']),
 description:'Tool definition and bounded test for desktop review. Supply inputs and outputs as maps keyed by port name.',
};
const definitions=[
 input(managedComputeSetupNames.list,'List tool setup states and scheduler targets in the acquired SSH workspace. Setups owned by this conversation include their review and execution receipts.',{resource_id}),
 input(managedComputeSetupNames.discover,'Scan an exact directory on the acquired SSH resource. AIMatterLab asks for confirmation when the directory needs a user decision. Report script groups and representative file hashes for the user to select.',{resource_id,directory:text}),
 input(managedComputeSetupNames.plan,'Save a resource tool setup for review. Use exact resource and scheduler IDs from list_resource_tools. Return the draft revision and plan digest for confirmation in this conversation.',{
  resource_id,route:{enum:['fresh','existing','custom']},cluster_id:text,environment_id:text,queue_target_id:text,paid_conditions:{type:'string',minLength:1,maxLength:2048},prior_run_id:{type:'string',pattern:'^[a-f0-9]{24}$'},
  manifest,selected_definition,candidate:{...object({path:text,sha256:setup_id}),description:'For the existing route, use the reviewed script path as manifest.source.executable and supply the digest of that same file.'}
 },['resource_id','route','cluster_id','environment_id','manifest'],false),
 input(managedComputeSetupNames.read,'Read the original tool setup receipt in this conversation on the acquired resource. Read the saved execution skill using read_project_skill with scope=resource.',{resource_id,setup_id}),
 input(managedComputeSetupNames.start,'Ask the user to confirm the exact reviewed configuration and start its bounded scheduler test. For an uncertain dispatch, read the original setup receipt.',{resource_id,setup_id,revision:{type:'integer',minimum:1},plan_sha256:setup_id},undefined,false),
];
const names=new Set(definitions.map(tool=>tool.name));
const terminalStates=new Set(['active','failed','needs_file','planned']);

export function createResourceToolController({resources,workspaces,skills,developerCompute,permissions,chooseFile,confirm,approveDesktopPaidQueue,requestApproval,resolveSelectedDefinition,emit=()=>{},
 current=()=>true,currentConversation=()=>null,currentScienceConversation=currentConversation,withRelease=withDesktopRelease,upload=transferRelease,inspect=inspectDesktopSource,setTimer=setTimeout,clearTimer=clearTimeout}){
 const desktopDownloads=new Map(),watches=new Map(),turns=new Map(),saveFailures=new Map();
 const selectedFiles=new Map(),setupFiles=new Map();
 let closed=false;

 function target(ref,guard=()=>{}){
  if(!selection.test(ref.resource_id)||ref.profile_version!==undefined&&(!Number.isSafeInteger(ref.profile_version)||ref.profile_version<1)||ref.workspace_id!==undefined&&!sha256.test(ref.workspace_id))throw Error('Select the authenticated SSH resource');
  const view=()=>resources.snapshot().find(row=>row.resourceId===ref.resource_id&&row.kind==='ssh');
  const selected=view();
  if(!selected||ref.profile_version!==undefined&&selected.profileVersion!==ref.profile_version)throw Error('SSH resource changed. Open its current tool setup');
  const service=()=>resources.listSources().find(row=>row.profileId===selected.profileId&&row.kind==='ssh');
  const origin=service();
  if(!origin||origin.health.resource_tool_schema!==1)throw Error('Connect the original job service with resource tool setup support');
  const registration=workspaces.resolveHostedResourceWorkspace(undefined,{profileId:selected.profileId,hostIdentity:origin.health.hostIdentity});
  if(!registration)throw Error('Confirm the workspace on this authenticated resource and login account');
  const originalWorkspace=ref.workspace_id??selected.workspace?.workspaceId;
  if(originalWorkspace!==undefined&&originalWorkspace!==registration.workspaceId||origin.binding?.root?.endsWith('/.aimatterlab/job-service')&&origin.binding.root!==registration.root+'/.aimatterlab/job-service')throw Error('Tool setup resource or workspace changed');
  const check=()=>{
   guard();
   const live=view(),source=service();
   const workspace=workspaces.resolveHostedResourceWorkspace(registration.resourceId,{profileId:selected.profileId,hostIdentity:origin.health.hostIdentity});
   if(closed||!live||live.profileVersion!==selected.profileVersion||live.connectionId!==selected.connectionId||
      source?.generation!==origin.generation||source?.id!==origin.id||workspace?.workspaceId!==registration.workspaceId||workspace?.root!==registration.root||live.workspace?.workspaceId!==selected.workspace?.workspaceId)throw Error('Tool setup resource or workspace changed');
  };
  const request=async(method,route,data,timeoutMs)=>{
   check();
   let dispatched=false;
   try{
    const result=await origin.request(method,route,data,{beforeDispatch:()=>{check();dispatched=true;},timeoutMs});
    check();
    if(route==='/api/resource-tools/start')receipt(result,{ref,registration},data.setup_id);
    return result;
   }catch(error){
    if(route==='/api/resource-tools/start')Object.assign(error,{operationDispatched:dispatched&&error.operationNotStarted!==true,
     originalSetupId:data.setup_id,originalResourceId:ref.resource_id});
    if(route==='/api/resource-tools/discover')Object.assign(error,{readOnlyOperation:true,operationDispatched:dispatched&&error.operationNotStarted!==true});
    throw error;
   }
  };
  const call=(operation,data={},timeoutMs)=>request('POST','/api/resource-tools/'+operation,{...data,resource_id:registration.resourceId},timeoutMs);
  const register=async()=>{check();await workspaces.registerWithWorker(registration,request);check();};
  return {ref,selected,origin,registration,check,call,register,request};
 }

 function receipt(value, selected, id){
  if(value?.resource_id!==selected.registration.resourceId||value.workspace_id!==selected.registration.workspaceId||!sha256.test(value.id||'')||id&&value.id!==id||
     !Number.isSafeInteger(value.revision)||!sha256.test(value.plan_sha256||''))throw Error('Worker tool setup receipt differs from the selected resource');
  return {...value,resource_id:selected.ref.resource_id};
 }

 async function save(selected,row,{withBody=false,retry=false}={}){
  if(row.status!=='active'||!row.skill)return row;
  const previous=saveFailures.get(row.id);
  if(!retry&&previous?.sha256===row.skill.sha256)return {...row,skill:{...row.skill,error:previous.error}};
  try{
   const current=skills.readResourceExecutionSkill(selected.registration,row.skill,selected.check);
   if(current){
    const {body,...saved}=current;
    return {...row,skill:{...saved,...withBody?{body}:{}}};
   }
   const skill=await selected.call('skill',{setup_id:row.id});
   if(skill?.name!==row.skill.name||skill?.sha256!==row.skill.sha256)throw Error('Execution skill differs from the activation receipt');
   const saved=skills.saveResourceExecutionSkill(selected.registration,skill,selected.check);
   saveFailures.delete(row.id);
   return {...row,skill:{...saved,...withBody?{body:skill.body}:{}}};
  }catch(error){
   selected.check();
   if(saveFailures.size>=128)saveFailures.delete(saveFailures.keys().next().value);
   saveFailures.set(row.id,{sha256:row.skill.sha256,error:error.message});
   return {...row,skill:{...row.skill,error:error.message}};
  }
 }

 async function browse(selected,setup_id,{withBody=false,publishSkill=true}={}){
  const row=receipt(await selected.call('status',{setup_id}),selected,setup_id);
  return publishSkill?save(selected,row,{withBody}):row;
 }

 function fallback(selected,row){
  const key=row.id;
  if(desktopDownloads.has(key))return desktopDownloads.get(key);
  const source=row.supply==='git'?row.manifest.git_bootstrap:row.manifest.source;
  if(!source?.url)throw Error('Worker release source is unavailable');
  const request=(operation,value)=>selected.call(operation,{...value,setup_id:row.id},operation==='upload-finish'?120000:30000);
  let acquired=false;
  const pending=(async()=>{
   try{
    await withRelease(source,file=>upload(file,source,request,{acquired:()=>{acquired=true;}}));
   }catch(error){
    selected.check();
    if(!acquired)await selected.call('desktop-failed',{setup_id:row.id});
    else throw error;
   }finally{desktopDownloads.delete(key);}
  })();
  desktopDownloads.set(key,pending);
  return pending;
 }

 function fileFor(selected,row){
  const found=setupFiles.get(row.id);
  if(!found||found.account!==selected.registration.account||found.resourceId!==selected.registration.resourceId||
     found.workspaceId!==selected.registration.workspaceId||row.supply&&row.supply!=='package')return null;
  return found;
 }

 function attachFile(id,file){
  if(setupFiles.size>=64)setupFiles.delete(setupFiles.keys().next().value);
  setupFiles.set(id,file);
 }

 async function transferPicked(selected,row,file){
  const source=row.manifest.source;
  const request=(operation,value)=>selected.call(operation,{...value,setup_id:row.id},operation==='upload-finish'?120000:30000);
  return upload(file.path,source,request);
 }

 function watch(ref,row){
  if(closed||terminalStates.has(row.status)&&!(row.status==='needs_file'&&setupFiles.has(row.id))||watches.has(row.id)||watches.size>=64)return;
  ref={...ref,workspace_id:row.workspace_id};
  const watch={failures:0,last:row.revision};
  watches.set(row.id,watch);
  const finish=()=>{if(watches.get(row.id)===watch)watches.delete(row.id);};
  const schedule=(delay)=>{
   if(closed){finish();return;}
   watch.timer=setTimer(async()=>{
    try{
     const selected=target(ref);
     const next=await browse(selected,row.id);
     if(next.revision!==watch.last||next.status==='active'){
      watch.last=next.revision;
      emit({resource_id:ref.resource_id,setup_id:row.id});
     }
     if(next.status==='needs_file'){
      const file=fileFor(selected,next);
      if(!file){finish();return;}
      try{await transferPicked(selected,next,file);setupFiles.delete(next.id);}
      catch(error){
       selected.check();
       if(watch.failures>=2)setupFiles.delete(next.id);
       throw error;
      }
     }else if(terminalStates.has(next.status)){setupFiles.delete(next.id);finish();return;}
     if(next.status==='desktop_fallback')await fallback(selected,next);
     watch.failures=0;
     schedule(3500);
    }catch{
     watch.failures++;
     if(watch.failures<3)schedule(5000*watch.failures);
     else finish(); // The original confirmed receipt resumes when the resource is opened again.
    }
   },delay);
   watch.timer.unref?.();
  };
  schedule(250);
 }

 function authorizeTestBilling(scope,selected,ref,review,ask){
  if(!resources.billing)return ask?.(review);
  const ctx={resource:selected.selected.name,resource_id:selected.ref.resource_id,resource_key:billingResource(selected.ref.resource_id,selected.origin.binding,review.billing_account_key),
   software:ref.manifest.id,authority_software:ref.manifest.id,task_type:'minimal-test'};
  const key=JSON.stringify(['tool-test',ref.manifest.id,ref.manifest.version,ref.cluster_id,ref.queue_target_id]);
  const declared=resources.billing.userTimeLimit(scope,ctx,review);
  if(declared&&review.technical_max_seconds>declared)throw Error('Use a minimal test within the maximum runtime specified in this conversation');
  const scoped={...review,user_max_seconds:declared??review.user_max_seconds};
  return resources.billing.authorize(scope,ctx,scoped,key,ask,selected.check);
 }
 const controller={
  async list(ref){
   fields(ref,['resource_id'],['workspace_id','profile_version']);
   const active=current(),scope=currentConversation(),selected=target(ref,()=>{if(current()!==active)throw Error('Tool setup context changed');});await selected.register();
   const science=currentScienceConversation(),scienceProject=matchesScienceResource(science,selected)?science?.projectId:null;
   const data=await selected.call('list',{workspace_id:selected.registration.workspaceId,...selected.origin.health.magus_project_actions_schema===1&&{magus_project_id:scienceProject??null,...scope?.threadId&&{conversation_owner:toolSetupOwner(scope)}}});
   const setups=data.setups.filter(row=>row.workspace_id===selected.registration.workspaceId).map(value=>receipt(value,selected));
   const published=[],summaries=[];
   for(const row of setups){
    if(await desktopOwnsSetup(selected,scope,row)){
     watch(ref,row);
     published.push(await save(selected,row));
    }else summaries.push({name:row.manifest.name,version:row.manifest.version,status:row.status,stage:row.stage});
   }
   const targets=publicToolTargets(await resourceToolTargets(selected,data.schedulers??[]));
   const inProject=row=>!!scope?.threadId&&!!scienceProject&&row.project_id===scienceProject&&(!scienceProject.startsWith('workflow-scope-')||!!science?.taskId&&selected.origin.health.magus_project_actions_schema===1);
   selected.check();return {workspace_id:selected.registration.workspaceId,...(Array.isArray(data.magus_recipes)?{magus_recipes:data.magus_recipes}:{}),...(Array.isArray(data.magus_jobs)?{magus_jobs:data.magus_jobs.filter(inProject),magus_recent:(data.magus_recent||[]).filter(inProject),magus_authored_input:selected.origin.health.magus_authored_input_schema===1,magus_native_inline:selected.origin.health.magus_native_inline_schema===1}:{}),setups:published,summaries,installations:data.installations??[],targets,schedulers:data.schedulers,workfile_root:data.workfile_root};
  },
  async magusTemplate(ref){
    fields(ref,['resource_id','profile_version','path'],['workspace_id']);
    if(typeof ref.path!=='string'||ref.path.length>4096||!path.posix.isAbsolute(ref.path)||ref.path.includes('\0')||!isMagusTemplateName(path.posix.basename(ref.path)))throw Error('Choose an absolute project path to a supported text template');
    const {selected,scope,project}=scienceTarget(ref,{target,current,currentConversation:currentScienceConversation});
    if(selected.origin.health.magus_template_text_schema!==1)throw Error('This job service does not support reading stage templates. Select a local copy or paste the contents.');
    const result=await selected.call('magus-template',{workspace_id:selected.registration.workspaceId,project_id:project,conversation_owner:toolSetupOwner(scope),path:ref.path});
    if(!isMagusTemplateText(result?.text))throw Error('The service did not return bounded template text');
    return {text:result.text};
   },
   async magusInput(ref){
    fields(ref,['resource_id','profile_version','path'],['workspace_id']);
    if(typeof ref.path!=='string'||ref.path.length>4096||!ref.path.startsWith('/')||!(/\.ya?ml$/i).test(ref.path)||ref.path.includes('\0'))throw Error('Choose an absolute .yaml or .yml project input path');
    const {selected,scope,project}=scienceTarget(ref,{target,current,currentConversation:currentScienceConversation});
    if(selected.origin.health.magus_authored_input_schema!==1)throw Error('Update the original job service to open YAML from the project; local import is still available');
    const result=await selected.call('magus-input',{workspace_id:selected.registration.workspaceId,project_id:project,conversation_owner:toolSetupOwner(scope),path:ref.path});
    if(typeof result?.text!=='string'||Buffer.byteLength(result.text)>256*1024||result.text.includes('\0'))throw Error('The service did not return a bounded UTF-8 YAML file');
    return {text:result.text};
   },
   async magusDraft(ref){
   const keys=['activation_id','request_id','project_id','cluster_id','environment_id','inputs','parameters','resources','max_seconds','name'];
   if(Object.hasOwn(ref,'input_manifest'))keys.push('input_manifest');
    if(Object.hasOwn(ref,'authored_files'))keys.push('authored_files');
   fields(ref,['resource_id','profile_version',...keys],['workspace_id']);
   if(!sha256.test(ref.activation_id)||typeof ref.request_id!=='string'||!/^[A-Za-z0-9_-]{8,120}$/.test(ref.request_id))throw Error('Select the tested MAGUS activation and a scientific run identity');
   const {selected,scope}=scienceTarget(ref,{target,current,currentConversation:currentScienceConversation});
   if(Object.hasOwn(ref,'authored_files')){
     if(selected.origin.health.magus_authored_input_schema!==1)throw Error('Update the original job service to use edited YAML, or select an existing project file');
     if(ref.input_manifest!==undefined)throw Error('Choose the edited YAML or a project manifest, not both');
     const nativeInline=selected.origin.health.magus_native_inline_schema===1;
      fields(ref.authored_files,['config.yaml'],['inputFold/EMT/emt.yaml',...(nativeInline?['native-models.yaml']:[])]);
      if(Object.hasOwn(ref.authored_files,'native-models.yaml')&&ref.authored_files['native-models.yaml']!=='{}\n')throw Error('Bind a project file for nonempty native model selections');
     if(Object.values(ref.authored_files).some(text=>typeof text!=='string'||!text.trim()||Buffer.byteLength(text)>256*1024||text.includes('\0')))throw Error('Use nonempty UTF-8 YAML up to 256 KiB');
    }
    const args=Object.fromEntries(keys.map(k=>[k,ref[k]]));
   const stamp=selected.origin.health.magus_project_actions_schema===1?{conversation_owner:toolSetupOwner(scope)}:{};
   const run=await selected.call('magus-job',{...args,...stamp,workspace_id:selected.registration.workspaceId},90000);
   const owner=run?.bound_invocation?.owner;
   if(!/^[a-f0-9]{24}$/.test(run?.id)||owner?.kind!=='magus-job'||stamp.conversation_owner&&owner.conversation_owner!==stamp.conversation_owner||owner.activation_id!==ref.activation_id||owner.resource_id!==selected.registration.resourceId||owner.workspace_id!==selected.registration.workspaceId||run.project_id!==ref.project_id||run.cluster_id!==ref.cluster_id)throw Error('Scientific run differs from the reviewed resource and project');
   return run;
  },
  async magusJob(ref){
   fields(ref,['resource_id','profile_version','run_id','action'],['workspace_id']);
   if(!/^[a-f0-9]{24}$/.test(ref.run_id)||!['read','validate','submit','status','cancel','restart'].includes(ref.action))throw Error('Select the original scientific run');
   const {selected,scope,project}=scienceTarget(ref,{target,current,currentConversation:currentScienceConversation});
   const request={workspace_id:selected.registration.workspaceId,run_id:ref.run_id};
   const scoped=selected.origin.health.magus_project_actions_schema===1;
   if(ref.action==='validate'&&selected.origin.health.magus_authored_input_schema!==1)throw Error('The original job service does not support draft preflight');
   if(scoped)Object.assign(request,{project_id:project,conversation_owner:toolSetupOwner(scope)});
   if(ref.action==='submit'||!scoped&&ref.action!=='read'){
    const original=await selected.call('magus-job-action',{...request,action:'read'},90000);
    if(original?.id!==ref.run_id||original.project_id!==project||original.bound_invocation?.owner?.workspace_id!==request.workspace_id||original.bound_invocation.owner.resource_id!==selected.registration.resourceId||original.bound_invocation.owner.kind!=='magus-job')throw Error('Scientific job belongs to another project or workspace');
    if(ref.action==='submit')await approveScienceSubmit(selected,scope,original,resources.billing,details=>approveDesktopPaidQueue?.(scope,{...details,software:original.engine}));
   }
   const run=await selected.call('magus-job-action',{...request,action:ref.action},90000);
   const owner=run?.bound_invocation?.owner;
    const identity=ref.action==='restart'?/^[a-f0-9]{24}$/.test(run?.id)&&run.id!==ref.run_id&&owner?.restart?.parent_run===ref.run_id:run?.id===ref.run_id;
    if(!identity||run?.project_id!==project||owner?.kind!=='magus-job'||owner.resource_id!==selected.registration.resourceId||owner.workspace_id!==selected.registration.workspaceId)throw Error('Scientific run receipt is for another resource or parent');
   return run;
  },
  async magusResults(ref){
   fields(ref,['resource_id','profile_version','run_id','action'],['workspace_id','name','frame']);
   if(!/^[a-f0-9]{24}$/.test(ref.run_id)||!['collect','result'].includes(ref.action))throw Error('Select a recorded scientific result');
   const {selected,scope,project}=scienceTarget(ref,{target,current,currentConversation:currentScienceConversation});
   const request={workspace_id:selected.registration.workspaceId,run_id:ref.run_id};
   if(selected.origin.health.magus_project_actions_schema===1)Object.assign(request,{project_id:project,conversation_owner:toolSetupOwner(scope)});
   else{const original=await selected.call('magus-job-action',{...request,action:'read'},90000);if(original?.id!==ref.run_id||original.project_id!==project||original.bound_invocation?.owner?.kind!=='magus-job'||original.bound_invocation.owner.workspace_id!==request.workspace_id||original.bound_invocation.owner.resource_id!==selected.registration.resourceId)throw Error('Scientific result belongs to another project or workspace');}
   return selected.call('magus-job-action',{...request,action:ref.action,...ref.name!==undefined&&{name:ref.name},...ref.frame!==undefined&&{frame:ref.frame}},90000);
  },
  async discover(ref){
   fields(ref,['resource_id','directory'],['profile_version','workspace_id']);
   return discoverScripts(target(ref),ref.directory);
  },
  async plan(ref){
   fields(ref,['resource_id',...planFields.filter(name=>name!=='project_id')],['workspace_id','profile_version','candidate','queue_target_id','paid_conditions','prior_run_id','local_source']);
   const scope=currentConversation();
   if(!scope?.provider||!scope.threadId)throw Error('Open a conversation to configure this resource');
   const revision=current(),selected=target(ref,()=>{if(current()!==revision||ownerKey(currentConversation()??{})!==ownerKey(scope))throw Error('Tool setup conversation changed');});
   await selected.register();
   const project_id=await resourceToolProject(selected,scope,ref,undefined,review=>authorizeTestBilling(scope,selected,ref,review,details=>approveDesktopPaidQueue?.(scope,details)));
   const file=ref.local_source===undefined?null:selectedFiles.get(ref.local_source);
   if(ref.local_source!==undefined&&!sameLocalSelection(file,selected,ref.manifest?.source))throw Error('Select the exact local program or release for this setup');
   const result=await plan(selected,{...ref,project_id},undefined,scope);
   if(file)attachFile(result.id,file);
   return result;
  },
  async chooseSource(ref,event){
   fields(ref,['resource_id','kind'],['profile_version','workspace_id']);
   if(!['program','manual'].includes(ref.kind))throw Error('Choose a local program or a manual');
   const revision=current();
   const selected=target(ref,()=>{if(current()!==revision)throw Error('Tool setup context changed');});
   const file=await chooseFile(event,ref.kind);
   selected.check();
   if(!file)return null;
   const item=await inspect(file,ref.kind);
   selected.check();
   if(ref.kind==='manual')return item;
   const local_source=randomUUID();
   if(selectedFiles.size>=64)selectedFiles.delete(selectedFiles.keys().next().value);
   selectedFiles.set(local_source,{path:file,sha256:item.sha256,context:revision,
    resourceId:selected.registration.resourceId,workspaceId:selected.registration.workspaceId,account:selected.registration.account});
   return {...item,local_source};
  },
  async status(ref){
   fields(ref,['resource_id','setup_id'],['workspace_id','profile_version']);
   const active=current(),selected=target(ref,()=>{if(current()!==active)throw Error('Tool setup context changed');});
   const row=await browse(selected,ref.setup_id,{publishSkill:false});
   await checkDesktopSetupOwner(selected,row);
   const result=await save(selected,row,{withBody:true});
   watch(ref,result);
   return result;
  },
  async start(ref,event){
   fields(ref,['resource_id','setup_id','revision','plan_sha256'],['profile_version','workspace_id']);
   const active=current(), guard=()=>{if(current()!==active)throw Error('Tool setup review context changed');};
   const selected=target(ref,guard);
   const row=await browse(selected,ref.setup_id,{publishSkill:false});
   await checkDesktopSetupOwner(selected,row);
   if(row.status!=='planned'||row.revision!==ref.revision||row.plan_sha256!==ref.plan_sha256||
      row.workspace_id!==selected.registration.workspaceId)throw Error('The reviewed setup changed. Open its current plan');
   let paid_review=await resourceToolPaidReview(selected,row),billingCheck;
   if(paid_review&&resources.billing){
    const info=await authorizeTestBilling(currentConversation(),selected,{manifest:row.manifest,...row.target},paid_review,
     details=>approveDesktopPaidQueue?.(currentConversation(),details));
    const {assertCurrent,...metadata}=info;billingCheck=assertCurrent;paid_review={...paid_review,...metadata};
   }
   if(!await confirm(paid_review?{...row,paid_review}:row,selected.selected,selected.registration,event)){
    selected.check();return {...row,cancelled:true};
   }
   selected.check();billingCheck?.();
   if(!fileFor(selected,row)){
    const files=[...selectedFiles.values()].filter(file=>sameLocalSelection(file,selected,row.manifest.source));
    if(files.length===1)attachFile(row.id,files[0]);
   }
   const result=receipt(await selected.call('start',{setup_id:ref.setup_id,revision:ref.revision,plan_sha256:ref.plan_sha256}),selected,ref.setup_id);
   watch(ref,result);
   return result;
  },
  async supplyFile(ref,event){
   fields(ref,['resource_id','setup_id','revision'],['profile_version','workspace_id']);
   const active=current();
   const selected=target(ref,()=>{if(current()!==active)throw Error('Tool setup context changed');});
   const row=await browse(selected,ref.setup_id,{publishSkill:false});
   await checkDesktopSetupOwner(selected,row);
   if(row.status!=='needs_file'||row.revision!==ref.revision)throw Error('Refresh the release request before selecting a file');
   const file=await chooseFile(event);
   selected.check();
   if(!file)return {...row,cancelled:true};
   const source=row.supply==='git'?row.manifest.git_bootstrap:row.manifest.source;
   const result=receipt(await upload(file,source,(operation,data)=>selected.call(operation,{...data,setup_id:ref.setup_id},
    operation==='upload-finish'?120000:30000)),selected,ref.setup_id);
   watch(ref,result);
   return result;
  },
  async supplyRemote(ref){
   fields(ref,['resource_id','setup_id','revision','path'],['workspace_id','profile_version']);
   const active=current(),selected=target(ref,()=>{if(current()!==active)throw Error('Tool setup context changed');});
   await checkDesktopSetupOwner(selected,await browse(selected,ref.setup_id,{publishSkill:false}));
   const result=receipt(await selected.call('supply-remote',{setup_id:ref.setup_id,revision:ref.revision,path:ref.path},120000),selected,ref.setup_id);
   watch(ref,result);
   return result;
  },
  async saveSkill(ref){
   fields(ref,['resource_id','setup_id'],['workspace_id','profile_version']);
   const active=current(),selected=target(ref,()=>{if(current()!==active)throw Error('Tool setup context changed');});
   const row=await browse(selected,ref.setup_id,{publishSkill:false});
   await checkDesktopSetupOwner(selected,row);
   return save(selected,row,{retry:true,withBody:true});
  },
 };

 async function checkDesktopSetupOwner(selected,row){
  if(await desktopOwnsSetup(selected,currentConversation(),row))return;
  throw Error('Open the conversation that owns this tool setup');
 }
 async function desktopOwnsSetup(selected,scope,row){
  if(!scope?.provider||!scope.threadId||row.conversation_owner&&row.conversation_owner!==toolSetupOwner(scope))return false;
  if(await ownsResourceSetup(selected,scope,row,scope.projectId))return true;
  return !!scope.taskId&&row.target.project_id.startsWith('workflow-scope-')&&await ownsDeployment(selected,scope,row.target.project_id);
 }

 async function ownsDeployment(selected,scope,id){
  const project=await readSetupOwnerScope(selected,id);
  return isResourceWorkflowOwner(selected,scope,project);
 }

 function sameLocalSelection(file,selected,source){
  return !!file&&file.context===current()&&file.resourceId===selected.registration.resourceId&&
   file.workspaceId===selected.registration.workspaceId&&file.account===selected.registration.account&&
   ['archive','binary'].includes(source?.kind)&&!source.url&&file.sha256===source.sha256;
 }

 async function plan(selected,value,onboarding,scope){
  const payload=Object.fromEntries([...planFields,'candidate','queue_target_id','prior_run_id'].filter(key=>value[key]!==undefined).map(key=>[key,value[key]]));
  const conversation_owner=selected.origin.health.resource_tool_conversation_inputs_schema===1?toolSetupOwner(scope):undefined;
  const result=receipt(await selected.call('plan',{...payload,workspace_id:selected.registration.workspaceId,...onboarding?{onboarding}:{},
   ...conversation_owner?{conversation_owner}:{}}),selected);
  if(!isDeepStrictEqual(result.onboarding,onboarding)||result.target?.project_id!==value.project_id||result.conversation_owner!==conversation_owner)throw Error('The target setup receipt differs from the selected package or execution scope');
  emit({resource_id:selected.ref.resource_id,setup_id:result.id});
  return result;
 }

 async function discoverScripts(selected,directory,instruction,reviewDirectory){
  if(typeof directory!=='string'||!directory)throw directoryRequired();
  const abbreviated=directory==='~'||directory.startsWith('~/');
  let designated=instruction===undefined||namesDirectory(instruction,directory);
  if(abbreviated||!designated&&directory.startsWith('/')&&(instruction.includes('~/')||namesDirectory(instruction,'~'))){
   const health=await selected.request('GET','/api/health');
   const home=health?.home;
   if(typeof home!=='string'||!path.posix.isAbsolute(home)||path.posix.normalize(home)!==home||/[\\\x00-\x1f\x7f]/.test(home)){
    throw Error('The selected SSH service did not report its home directory. Use an absolute script directory.');
   }
   // Preserve the user's path components for validation by the remote worker.
   const prefix=home.replace(/\/$/,'');
   if(abbreviated){
    directory=prefix+(directory.slice(1)||'/');
    designated=designated||namesDirectory(instruction,directory);
   }else{
    const homeNotation=directory===home?'~':directory.startsWith(prefix+'/')?'~'+directory.slice(prefix.length):null;
    designated=namesDirectory(instruction,homeNotation);
   }
  }
  if(!designated){
   if(!reviewDirectory||!path.posix.isAbsolute(directory)||/[\\\x00-\x1f\x7f]/.test(directory)||directory.split('/').some(part=>part==='..'||part==='.'))throw directoryRequired();
   await reviewDirectory(directory);
   selected.check();
  }
  await selected.register();
  return selected.call('discover',{workspace_id:selected.registration.workspaceId,directory});
 }

 async function resolveSkills(scope,id,action,draftTurn,operation,discoveryDirectory){
  const captured=resources.capture(scope.provider,scope.threadId);
  const acquired=captured.resources.filter(row=>row.kind==='ssh');
  const ref=acquired.find(row=>row.resourceId===id);
  if(!ref){
   const known=typeof id==='string'&&selection.test(id)&&resources.snapshot().some(row=>row.kind==='ssh'&&row.resourceId===id);
   throw Object.assign(Error(known?'Acquire this SSH resource in the current conversation':'Use the complete resource_id from list_compute_resources'),{
    operationNotStarted:true,acquiredResourceIds:acquired.map(row=>row.resourceId).filter(value=>selection.test(value)).slice(0,32)});
  }
  const command=discoveryDirectory!==undefined&&captured.bindings?.some(binding=>binding.id===id&&binding.command===true)===true;
  if(command)action='command';
  const workspaceId=developerCompute&&resources.snapshot().find(resource=>resource.resourceId===id)?.workspace?.workspaceId;
  const development=developerCompute?.allows(scope,workspaceId)===true,revision=developerCompute?.revision(workspaceId,scope);
  let granted;
  const guard=()=>{
   if(scope.checkCurrent?.()!==true||draftTurn&&turns.get(ownerKey(scope))!==draftTurn)throw Error('The resource tool conversation changed');
   if(development&&(!developerCompute.allows(scope,workspaceId)||developerCompute.revision(workspaceId,scope)!==revision))throw Error('Developer workspace access changed');
   captured.assertCurrent();
   granted?.policyCurrent?.();
   if(command&&granted?.lease&&!granted.lease.command)throw Error('managed_compute_resource_lease_changed');
   if(action==='service'&&granted?.lease&&granted.lease.service!==granted.service)throw Error('The conversation service lease changed');
  };
  guard();
  granted=await resources.resolveLease(scope,id,action,operation);
  guard();
  try{
   return {...target({resource_id:id,profile_version:ref.profileVersion},guard),command,legacyProject:
    action==='service'&&granted?.grant?.conversationScoped!==true?scope.projectId:null};
  }catch(error){
   if(['Connect the original job service with resource tool setup support','Confirm the workspace on this authenticated resource and login account'].includes(error.message)){
    error.operationNotStarted=true;
    throw discoveryRecovery(error,id,discoveryDirectory,command);
   }
   throw error;
  }
 }

 function rememberTurn(key,user,directoryInstruction){
  const previous=turns.get(key);
  // A later turn can select a hashed representative. Other example paths belong to the original scan turn.
  const turn={user,scan:previous?.scan?.representatives?previous.scan:null,examples:null,
   directoryInstruction:hasDirectory(user)?directoryInstruction:previous?.directoryInstruction};
  turns.delete(key);
  if(turns.size>=128)turns.delete(turns.keys().next().value);
  turns.set(key,turn);
  return turn;
 }

 function scanContext({selected,registration,origin}){
  return JSON.stringify([selected.resourceId,selected.profileVersion,selected.connectionId,
   registration.resourceId,registration.workspaceId,registration.account,origin.id,origin.generation]);
 }

 function recordUserTurn({provider,method,params={}}){
  if(!['turn/start','turn/steer'].includes(method)||typeof params.threadId!=='string')return;
  const input=Array.isArray(params.input)?visibleUserText(params.input).slice(0,16000):'';
  const key=ownerKey({provider,threadId:params.threadId});
  let directoryInstruction;
  if(hasDirectory(input)){
   const owned=resources.capture(provider,params.threadId).resources.filter(row=>row.kind==='ssh');
   const candidates=owned.length?owned:resources.snapshot().filter(row=>row.kind==='ssh'&&!row.verificationPending);
   if(candidates.length===1){
    try{
     const selected=target({resource_id:candidates[0].resourceId});
     directoryInstruction={text:input,context:scanContext(selected)};
    }catch{/* A directory can be named again once this resource has a verified workspace. */}
   }
  }
  rememberTurn(key,input,directoryInstruction);
 }

 async function call(name,args,scope,{signal}={}){
  if(!names.has(name)||!args||scope.checkCurrent?.()!==true)throw Error('Invalid resource tool arguments');
  const key=ownerKey(scope),turn=turns.get(key)??rememberTurn(key,'');
  const writing=name===managedComputeSetupNames.plan||name===managedComputeSetupNames.start;
  let selected=await resolveSkills(scope,args.resource_id,name===managedComputeSetupNames.plan?'service':'inspect',writing?turn:undefined,
   {newExecution:name===managedComputeSetupNames.plan,targetId:args.queue_target_id,clusterId:args.cluster_id},
   name===managedComputeSetupNames.discover?args.directory:undefined);
  const workspace_id=selected.registration.workspaceId;
  const development=developerCompute?.allows(scope,workspace_id)===true;
  const user=turn.user;
  const review=requestApproval?async(operation,details)=>{
   const check=()=>{
    selected.check();
    if(signal?.aborted||turns.get(key)!==turn)throw Object.assign(Error('operation_approval_interrupted'),{operationNotStarted:true});
   };
   check();
   if(await requestApproval(scope,operation,{resource:selected.selected.name,resource_id:args.resource_id,...details},{signal})!==true)
    throw Object.assign(Error('operation_declined_by_user'),{operationNotStarted:true});
   check();
  }:null;
  if(name===managedComputeSetupNames.discover){
   fields(args,['resource_id','directory']);
   const scan={context:scanContext(selected),representatives:null};
   const remembered=turn.directoryInstruction;
   const instruction=remembered?.context===scan.context?remembered.text:user;
   turn.scan=scan;turn.examples=null;
   const readAllowed=permissions?.compute('read',selected.registration.root,args.directory);
   let result;
   try{
    result=await discoverScripts(selected,args.directory,development||readAllowed?undefined:instruction,
     review?directory=>review('discover',{directory}):undefined);
   }catch(error){
    if(/timeout|timed out|unavailable|unconfirmed|managed_compute_service_changed/i.test(error.message))
     throw discoveryRecovery(error,args.resource_id,args.directory,selected.command);
    throw error;
   }
   if(turns.get(key)===turn&&turn.scan===scan){
    scan.representatives=new Map(result.candidates.filter(row=>sha256.test(row.sha256)).map(row=>[row.path,row.sha256]));
    turn.examples=new Set(result.candidates.flatMap(row=>row.examples));
   }
   return result;
  }
  if(name===managedComputeSetupNames.plan){
   fields(args,['resource_id','manifest','route','cluster_id','environment_id'],['candidate','queue_target_id','paid_conditions','prior_run_id','selected_definition']);
   const source=args.manifest?.source;
   const scan=turn.scan;
   const reviewed=scan?.context===scanContext(selected)&&(turn.examples?.has(source?.executable)||
    args.route==='existing'&&args.candidate?.path===source?.executable&&sha256.test(args.candidate?.sha256)&&
    scan.representatives?.get(source?.executable)===args.candidate.sha256);
   if(args.candidate&&!reviewed){
    throw Error('Use a script from the reviewed scan or re-run script discovery');
   }
   if(source?.kind==='installed'&&(!source.executable||typeof source.executable!=='string'||!path.posix.isAbsolute(source.executable)||/[\\\x00-\x1f\x7f]/.test(source.executable))){
    throw Error('Use a script from the reviewed scan or a valid absolute installed path');
   }
   let binding,onboarding,setupManifest=args.manifest;
   if(args.selected_definition!==undefined){
    if(selected.origin.health.resource_tool_definition_schema!==1)throw Error('This job service needs the registered tool definition setup capability');
    fields(args.selected_definition,['package_ref','function_id','test_case_id']);
    if(typeof resolveSelectedDefinition!=='function')throw Error('Select a registered delivery package for this turn');
    binding=await resolveSelectedDefinition(args.selected_definition.package_ref,scope);
    onboarding=bindResourceToolDefinition(binding.record,args.selected_definition,args.manifest);
    if(onboarding.parameter_specs)setupManifest={...args.manifest,parameter_specs:onboarding.parameter_specs};
   }
   await selected.register();
   const project_id=await resourceToolProject(selected,scope,args,async ()=>{},details=>authorizeTestBilling(scope,selected,args,details,review&& (async info=>{await review('paid',{tool:setupManifest.name,...info});return true;})));
   binding?.check();
   return plan(selected,{...args,manifest:setupManifest,request_id:randomUUID(),project_id},onboarding,scope);
  }
  if(name===managedComputeSetupNames.read||name===managedComputeSetupNames.start){
   fields(args,['resource_id','setup_id',...writing?['revision','plan_sha256']:[]]);
   const result=await browse(selected,args.setup_id,{publishSkill:false});
   const newExecution=result.target.project_id.startsWith('workflow-scope-');
   if(!newExecution&&!await ownsResourceSetup(selected,scope,result,scope.projectId))
    throw Error('This setup belongs to another conversation or execution scope');
   let project_id;
   if(writing){
    selected=await resolveSkills(scope,args.resource_id,'service',turn,{newExecution,targetId:result.target.queue_target_id,clusterId:result.target.cluster_id});
    project_id=selected.legacyProject;
   }else if(scope.projectId&&result.target.project_id===scope.projectId){
    const verified=await resolveSkills(scope,args.resource_id,'service');
    project_id=verified.legacyProject;verified.check();
   }
   if(!await ownsResourceSetup(selected,scope,result,project_id))throw Error('This setup belongs to another conversation or execution scope');
   if(writing){
    if(result.status!=='planned'||result.revision!==args.revision||result.plan_sha256!==args.plan_sha256)
     throw Error('The reviewed setup changed. Read its current receipt before starting');
    if(!review)throw Error('Conversation confirmation is unavailable for this tool test');
    const {manifest,target}=result;let billingCheck,paid_review=await resourceToolPaidReview(selected,result);
    if(paid_review&&resources.billing){
     const {assertCurrent,...info}=await authorizeTestBilling(scope,selected,{manifest,...target},paid_review,
      async details=>{await review('paid',{tool:manifest.name,...details});return true;});
     assertCurrent();billingCheck=assertCurrent;paid_review={...paid_review,...info};
    }
    await review('start',{...paid_review?{paid_review}:{},setup_id:result.id,revision:result.revision,plan_sha256:result.plan_sha256,tool:manifest.name,
     version:manifest.version,source:manifest.source,install_root:result.install_root,...target,
     max_seconds:manifest.test.max_seconds,resources:manifest.test.resources??{},argv:manifest.argv,...manifest.build?{build:manifest.build}:{}});
    billingCheck?.();
    const started=receipt(await selected.call('start',{setup_id:args.setup_id,revision:args.revision,plan_sha256:args.plan_sha256}),selected,args.setup_id);
    watch(selected.ref,started);
    return started;
   }
   watch(selected.ref,result);
   return save(selected,result);
  }
  fields(args,['resource_id']);await selected.register();
  const result=await selected.call('list',{workspace_id});
  // Read-only resource inventory remains available to a chat with a terminal/command lease.
  // A historical receipt can be opened separately under its original execution scope.
  const setups=[];
  for(const value of result.setups){
   if(value.workspace_id!==workspace_id)continue;
   const current=receipt(value,selected);
   const owned=await ownsResourceSetup(selected,scope,current);
   const tool={id:current.manifest.id,name:current.manifest.name,version:current.manifest.version,
    ...current.status==='active'?{engine:'private.'+current.manifest.id,
     target:Object.fromEntries(['cluster_id','environment_id','queue_target_id','queue','scheduler'].filter(key=>current.target[key]!==undefined).map(key=>[key,current.target[key]])),
     verification:{scope:'minimal_scheduler_test',status:current.test?.status??'unknown'},
     parameters: Object.fromEntries(Object.entries(current.manifest.parameter_specs??current.manifest.parameters??{}).map(([name,entry])=>
      [name,typeof entry==='object'&&entry?{type:entry.type,required:entry.required}:{type:typeof entry,required:false}]))}:{} ,
    ...current.status==='active'||owned?{inputs:current.manifest.inputs,outputs:current.manifest.outputs}:{}};
   const summary={resource_id:current.resource_id,status:current.status,stage:current.stage,tool};
   if(!owned){setups.push(summary);continue;}
   watch(selected.ref,current);
   const row=await save(selected,current);
   setups.push({...summary,id:row.id,revision:row.revision,plan_sha256:row.plan_sha256,route:row.route,target:row.target,
    test:row.test,skill:row.skill,activation_id:row.activation_id});
  }
  const targets=publicToolTargets(await resourceToolTargets(selected,result.schedulers??[]));
  const installed=result.installations??[];
  const known=new Set(installed.map(tool=>tool.activation_id));
  const tools=[...installed,...setups.filter(row=>row.status==='active'&&!known.has(row.activation_id)&&
   !installed.some(tool=>tool.id===row.tool.id&&tool.version===row.tool.version)).map(row=>row.tool)];
  return {resource_id:args.resource_id,workfile_root:result.workfile_root,setups,targets,schedulers:result.schedulers,
   tools};
 }

 return {controller,tools:()=>definitions,owns:name=>names.has(name),call,resolveSkills:(scope,id)=>resources.resolveSkillLibrary(scope,id),recordUserTurn,
  forget(provider,threadId){turns.delete(ownerKey({provider,threadId}));},
  close(){closed=true;for(const watch of watches.values())clearTimer(watch.timer);watches.clear();turns.clear();selectedFiles.clear();setupFiles.clear();}};
}

export function registerResourceToolRoutes(handle,controller){
 for(const name of ['list','magusInput','magusTemplate','magusDraft','magusJob','magusResults','discover','plan','chooseSource','status','start','supplyFile','supplyRemote','saveSkill']){
  handle('tools.resource.'+name,(data,event)=>controller[name](data,event));
 }
}
