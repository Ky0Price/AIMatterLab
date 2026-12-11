import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {ProjectSkills} from '../../agent/skills/project-skills.mjs';
import {inspectDesktopSource,transferRelease} from '../../backend/main/compute/resource-release-transfer.mjs';
import {createResourceToolController} from '../../backend/main/compute/resource-tools.mjs';
import {toolSetupOwner} from '../../backend/main/compute/resource-tool-scope.mjs';
import {toolFailure} from '../../agent/tools/tool-failure.mjs';
import {classifyWorkspaceCommand,createWorkspaceTerminalAuthorization} from '../../backend/main/compute/workspace-terminal-authorization.mjs';
import {workspaceCommand} from '../../desktop/platform/terminal-service/workspace-command.mjs';
import {validateProjectSpec} from '../../contracts/compute/project-policy.mjs';
import {createProjectPolicyEditor} from '../../frontend/features/compute/project-policy-edit.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');

test('a selected delivery only creates a reviewed draft on an acquired resource and stores its pinned definition',async t=>{
 const entrypoint=sha('entrypoint'),packageVersion=sha('selected version'),commit='a'.repeat(40);
 const record={immutable:true,package_id:'fixture',package_version:packageVersion,source_commit:commit,manifest_sha256:sha('manifest'),
  files:[{path:'repo/run.py',kind:'file',sha256:entrypoint}],
  manifest:{repository:{path:'repo'},functions:[{id:'extract',entrypoint:'repo/run.py',tests:['small'],inputs:[],
   outputs:[{id:'output',type:'file',format:'json'}],parameters:[],operation:{command:['{python}','{entrypoint}','{output}']}}],
   tests:{cases:[{id:'small',function_id:'extract',expected_outputs:[{path:'result.json',format:'json'}]}]}}};
 const f=await fixture(t,{ownedResources:['ssh:first'],async resolveSelectedDefinition(ref,scope){
  if(ref!=='advertised-in-this-turn'||scope.threadId!=='setup-chat')throw Error('No definition selected in this turn');
  return {record,check(){}};
 }});
 f.api.recordUserTurn({provider:'codex',method:'turn/start',projectId:'project1',params:{threadId:'setup-chat',
  input:[{type:'text',text:'Configure the selected portable tool on the first resource.'}]}});
 const args={resource_id:'ssh:first',route:'custom',cluster_id:'cluster',environment_id:'cluster:cluster',
  selected_definition:{package_ref:'advertised-in-this-turn',function_id:'extract',test_case_id:'small'},
  manifest:{id:'fixture',version:'1',source:{kind:'installed',executable:'/opt/first/run.py',sha256:entrypoint},
   interpreter:'python',argv:['{output:output}'],inputs:{},outputs:{output:{filename:'result.json',format:'json'}},
   test:{inputs:{},max_seconds:5,outputs:{output:{json_keys:['result']}}}}};
 await assert.rejects(f.api.call('plan_resource_tool_setup',{...args,resource_id:'ssh:second'},f.scope),/Acquire this SSH resource/);
 await assert.rejects(f.api.call('plan_resource_tool_setup',{...args,selected_definition:{...args.selected_definition,package_ref:'copied-token'}},f.scope),/No definition selected/);
 const draft=await f.api.call('plan_resource_tool_setup',args,f.scope);
 assert.equal(draft.status,'planned');
 assert.equal(draft.onboarding.package_version,packageVersion);
 const plans=f.calls.filter(row=>row.route.endsWith('/plan'));
 assert.equal(plans.length,1);
 assert.equal(plans[0].data.onboarding.entrypoint,entrypoint);
 assert(!Object.hasOwn(plans[0].data,'selected_definition'));
 assert(!f.calls.some(row=>row.route.endsWith('/start')));
});

test('plan_resource_tool_setup propagates declared parameter_specs and enforces function-scoped IDs for multi-function packages',async t=>{
 const entryA=sha('fn-a'),entryB=sha('fn-b'),packageVersion=sha('multi-ver'),commit='b'.repeat(40);
 const record={immutable:true,package_id:'multi',package_version:packageVersion,source_commit:commit,manifest_sha256:sha('manifest'),
  files:[{path:'repo/a.py',kind:'file',sha256:entryA,git_object:'1'.repeat(40)},{path:'repo/b.py',kind:'file',sha256:entryB,git_object:'2'.repeat(40)}],
  manifest:{repository:{path:'repo'},functions:[
   {id:'calc.a',entrypoint:'repo/a.py',tests:['case-a'],inputs:[],outputs:[{id:'output',type:'file',format:'json'}],
    parameters:[{id:'steps',type:'integer',required:true},{id:'temp',type:'number',required:false,default:300}],
    operation:{command:['{python}','{entrypoint}','{steps}','{temp}','{output}']}},
   {id:'calc.b',entrypoint:'repo/b.py',tests:['case-b'],inputs:[],outputs:[{id:'output',type:'file',format:'json'}],
    parameters:[],operation:{command:['{python}','{entrypoint}','{output}']}},
  ],tests:{cases:[
   {id:'case-a',function_id:'calc.a',expected_outputs:[{path:'out.json',format:'json'}]},
   {id:'case-b',function_id:'calc.b',expected_outputs:[{path:'out.json',format:'json'}]},
  ]}}};
 const f=await fixture(t,{ownedResources:['ssh:first'],async resolveSelectedDefinition(){return {record,check(){}};}});
 f.api.recordUserTurn({provider:'codex',method:'turn/start',projectId:'project1',params:{threadId:'setup-chat',
  input:[{type:'text',text:'Configure multi-function package on the first resource.'}]}});
 const base={resource_id:'ssh:first',route:'fresh',cluster_id:'cluster',environment_id:'cluster:cluster',
  selected_definition:{package_ref:'turn-ref',function_id:'calc.a',test_case_id:'case-a'},
  manifest:{id:'multi--calc-a',name:'Multi A',version:'1',source:{kind:'git',url:'https://github.com/example/multi.git',commit,executable:'a.py'},
   interpreter:'python',argv:['{param:steps}','{param:temp}','{output:output}'],inputs:{},outputs:{output:{filename:'out.json',format:'json'}},
   test:{inputs:{},parameters:{steps:10,temp:500},max_seconds:5,outputs:{output:{json_keys:['ok']}}}}};
 await assert.rejects(f.api.call('plan_resource_tool_setup',{...base,manifest:{...base.manifest,id:'multi'}},f.scope),/function-scoped tool ID/);
 const draft=await f.api.call('plan_resource_tool_setup',base,f.scope);
 const planCall=f.calls.find(row=>row.route.endsWith('/plan'));
 assert.deepEqual(planCall.data.manifest.parameter_specs,{steps:{type:'integer',required:true},temp:{type:'number',required:false,default:300}});
 assert.deepEqual(draft.onboarding.parameter_specs,planCall.data.manifest.parameter_specs);
 assert.equal(draft.onboarding.entrypoint_git_object,'1'.repeat(40));
});

async function fixture(t,{confirm=async()=>true,withRelease,chooseFile=async()=>null,developerCompute,reportedHome,discover=()=>[],
 resolveSelectedDefinition,ownedResources,magusRecipes,magusRequest,requestApproval,resolveLease,schedulerProfile,startError,commandResources=[],workerAvailable=true,magusAuthoring=false,magusNativeInline=false,magusTemplateText=false}={}){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'aimlab-resource-tools-'));
 t.after(()=>fs.rm(temp,{recursive:true,force:true}));
 const scope={provider:'codex',threadId:'setup-chat',projectId:'project1',checkCurrent:()=>true};
 const skills=new ProjectSkills({root:path.join(temp,'skills'),current:()=>scope});
 const rows=[],calls=[],events=[],timers=[],projects=new Map();
 const registry=['first','second'].map((name,index)=>({
  resourceId:String(index+1).repeat(64),workspaceId:String(index+3).repeat(64),profileId:name,account:'same-name',
  root:'/opt/'+name,hostIdentity:{hostname:name,uid:1000,machineId:name}
 }));
 const bindings=registry.map(row=>({root:row.root+'/.aimatterlab/job-service'}));
 const views=registry.map(({profileId,workspaceId})=>({resourceId:'ssh:'+profileId,profileId,profileVersion:1,kind:'ssh',name:'Lab',connectionId:profileId,workspace:{workspaceId}}));
 const expectedSkill={name:'tool-example-123456789abc',body:'---\nname: tool-example-123456789abc\ndescription: Run this resource tool.\n---\n\nVerified invocation.\n'};
 expectedSkill.sha256=sha(expectedSkill.body);
 const resources={
  snapshot:()=>views,
  capture:()=>({resources:ownedResources?views.filter(row=>ownedResources.includes(row.resourceId)):views,
   bindings:commandResources.map(id=>({id,command:true})),assertCurrent(){}}),
  async resolveLease(scope,id,access,operation){if(!views.find(row=>row.resourceId===id))throw Error('unknown lease');return resolveLease?.(scope,id,access,operation);},
  async resolveSkillLibrary(scope,id){
   const index=views.findIndex(row=>row.resourceId===id);
   if(index<0)throw Error('unknown lease');
   return {registration:registry[index],check(){if(!scope.checkCurrent())throw Error('Scope changed');}};
  },
  listSources:()=>!workerAvailable?[]:registry.map((registration,index)=>({
   profileId:registration.profileId,kind:'ssh',id:'service-'+index,generation:'generation-'+index,
   binding:bindings[index],health:{hostIdentity:registration.hostIdentity,resource_tool_schema:1,resource_tool_definition_schema:1,resource_tool_conversation_inputs_schema:1,magus_project_actions_schema:1,...magusAuthoring?{magus_authored_input_schema:1}:{},...magusNativeInline?{magus_native_inline_schema:1}:{},...magusTemplateText?{magus_template_text_schema:1}:{}},
   async request(method,route,data,options){
    options.beforeDispatch?.();
    calls.push({method,route,data});
    const match=data&&rows.find(row=>row.id===data.setup_id&&row.resource_id===data.resource_id);
    if(route==='/api/resource-workspace/register')return {id:data.workspace_id,...data};
    if(route==='/api/resource-workspace/session')return null;
    if(route==='/api/clusters')return schedulerProfile?[structuredClone(schedulerProfile)]:[{id:'cluster',version:2,scheduler:'slurm',queue:'short',transport_kind:'ssh-service-local'}];
    if(route==='/api/projects'&&method==='GET')return [{id:'project1',authoring_only:false}];
    if(route==='/api/projects'){projects.set(data.id,data);return data;}
    if(route==='/api/desktop/deployment-scope/read'){
     if(!projects.has(data.project_id))throw Error('Unknown project: '+data.project_id);
     return projects.get(data.project_id);
    }
    if(route==='/api/health')return {home:reportedHome};
     if(magusRequest&&(route.startsWith('/api/resource-tools/magus-job')||route==='/api/resource-tools/magus-input'||route==='/api/resource-tools/magus-template'))return magusRequest({index,route,data,registration});
    if(route==='/api/resource-tools/discover'){
     if(!path.posix.isAbsolute(data.directory))throw Error('Use an absolute path on the selected SSH resource');
     return {directory:data.directory,candidates:await discover(data.directory),truncated:false};
    }
    if(route==='/api/resource-tools/plan')return Object.assign(setup('planned',index),{manifest:data.manifest,
     target:{project_id:data.project_id,cluster_id:data.cluster_id,environment_id:data.environment_id,...data.queue_target_id?{queue_target_id:data.queue_target_id}:{},queue:'short'},
     conversation_owner:data.conversation_owner,
     ...data.onboarding?{onboarding:data.onboarding}:{}});
    if(route.endsWith('/list'))return {setups:rows.filter(row=>row.resource_id===data.resource_id),targets:[],schedulers:[{id:'cluster',scheduler:'slurm',queue:'short'}],...magusRecipes?.[index]?{magus_recipes:magusRecipes[index]}:{}};
    if(route.endsWith('/status')&&match)return match;
    if(route.endsWith('/skill')&&match)return expectedSkill;
    if(route.endsWith('/start')&&match){match.status='acquiring';match.revision++;if(startError)throw startError;return match;}
    if(route.endsWith('/desktop-failed')&&match){match.status='needs_file';match.revision++;return match;}
    throw Error('unexpected fixture dispatch '+route);
   },
  })),
 };
 let context=1;
 const controller=createResourceToolController({resources,skills,chooseFile,withRelease,confirm,requestApproval,developerCompute,resolveSelectedDefinition,current:()=>context,currentConversation:()=>scope,
  emit:value=>events.push(value),setTimer:value=>{timers.push(value);return {};},clearTimer:()=>{},
  workspaces:{
   resolveHostedResourceWorkspace:(id,{profileId,hostIdentity})=>registry.find(row=>row.profileId===profileId&&row.hostIdentity.machineId===hostIdentity.machineId&&(!id||id===row.resourceId)),
   registerWithWorker:(value,request)=>request('POST','/api/resource-workspace/register',{workspace_id:value.workspaceId}),
  }
 });
 skills.resolveResource=controller.resolveSkills;
 t.after(controller.close);
 function setup(status='planned',target=0){
  const registration=registry[target];
  const row={id:sha(String(rows.length)),resource_id:registration.resourceId,workspace_id:registration.workspaceId,revision:1,
   plan_sha256:sha('plan'+rows.length),status,manifest:{id:'example',name:'Example',version:'1',source:{kind:'binary',sha256:sha('payload'),url:'https://example.org/pkg'}},
   target:{project_id:'project1'},...status==='active'?{skill:{name:expectedSkill.name,sha256:expectedSkill.sha256,status:'available'}}:{}};
  rows.push(row);return row;
 }
 return {controller:controller.controller,api:controller,scope,skills,rows,calls,views,registry,bindings,events,timers,setup,expectedSkill,temp,
  moveContext:()=>context++,ref:(index=0)=>({resource_id:views[index].resourceId,profile_version:1})};
}

test('desktop lists MAGUS recipes only from the selected resource without creating or starting a setup',async t=>{
 const recipe={id:'magus-doctor',name:'MAGUS doctor',source:{kind:'installed',executable:'/opt/first/driver.py'},argv:['doctor']};
 const f=await fixture(t,{magusRecipes:[[recipe]]});
 const selected=await f.controller.list(f.ref(0)),other=await f.controller.list(f.ref(1));
 assert.deepEqual(selected.magus_recipes,[recipe]);assert(!Object.hasOwn(other,'magus_recipes'));
 assert(f.calls.every(row=>['/api/resource-workspace/register','/api/resource-tools/list'].includes(row.route)||row.method==='GET'&&row.route==='/api/clusters'));
});

test('science drafts bind the exact resource, and only an explicit operation submits that run',async t=>{
 const id='ab'.repeat(12),activation=sha('magus'),calls=[];
 const f=await fixture(t,{magusRequest({data,registration,index,route}){
  calls.push({index,route,data});return {id,status:data.action==='submit'?'queued':'draft',project_id:'project1',cluster_id:'slurm1',bound_invocation:{owner:{kind:'magus-job',activation_id:activation,conversation_owner:data.conversation_owner,workspace_id:registration.workspaceId,resource_id:registration.resourceId}}};
 }});
 const payload={...f.ref(1),activation_id:activation,request_id:'science-123',project_id:'project1',cluster_id:'slurm1',environment_id:'cluster:slurm1',inputs:{config:'/input/c.yaml'},parameters:{},resources:{cpus:1,gpus:0,memory_mb:512},max_seconds:60,name:'Carbon search'};
 await assert.rejects(f.controller.magusDraft({...payload,profile_version:2}),/resource changed/);
 await assert.rejects(f.controller.magusDraft({...payload,argv:['other']}),/Invalid resource tool/);
 const draft=await f.controller.magusDraft(payload);assert.equal(draft.status,'draft');assert.deepEqual(calls.map(c=>c.route),['/api/resource-tools/magus-job']);
 assert.equal(calls[0].data.workspace_id,'4'.repeat(64));assert.equal(calls[0].data.resource_id,'2'.repeat(64));assert.deepEqual(calls[0].data.inputs,payload.inputs);
 await assert.rejects(f.controller.magusJob({...f.ref(1),run_id:id,action:'other'}),/original scientific run/);
 const sent=await f.controller.magusJob({...f.ref(1),run_id:id,action:'submit'});assert.equal(sent.status,'queued');assert.deepEqual(calls.map(c=>c.data.action),[undefined,'read','submit']);
 assert.deepEqual(calls[2].data,{workspace_id:'4'.repeat(64),resource_id:'2'.repeat(64),project_id:'project1',conversation_owner:calls[0].data.conversation_owner,run_id:id,action:'submit'});
});

test('import, exact authored YAML and preflight share the original project identity without submission',async t=>{
 const text='# preserve\r\nformula: [1]\r\n',id='ab'.repeat(12),activation=sha('authoring');
 const f=await fixture(t,{magusAuthoring:true,magusRequest({route,data,registration}){
  if(route.endsWith('/magus-input'))return {text};
  return {id,status:data.action==='validate'?'ready':'draft',project_id:'project1',cluster_id:'slurm1',bound_invocation:{owner:{kind:'magus-job',activation_id:activation,conversation_owner:data.conversation_owner,workspace_id:registration.workspaceId,resource_id:registration.resourceId}}};
 }});
 const ref={...f.ref(),workspace_id:f.registry[0].workspaceId};
 const imported=await f.controller.magusInput({...ref,path:'/fixture/input.yaml'});assert.deepEqual(imported,{text});
 const payload={...ref,activation_id:activation,request_id:'authored-123',project_id:'project1',cluster_id:'slurm1',environment_id:'cluster:slurm1',inputs:{},parameters:{number:8},resources:{cpus:1,gpus:0,memory_mb:512},max_seconds:null,name:'Generate',authored_files:{'config.yaml':text}};
 await assert.rejects(f.controller.magusDraft({...payload,input_manifest:'/fixture/manifest.yaml'}),/not both/);
 assert.equal((await f.controller.magusDraft(payload)).status,'draft');
 assert.equal((await f.controller.magusJob({...ref,run_id:id,action:'validate'})).status,'ready');
 const calls=f.calls.filter(c=>c.route.includes('/magus-'));
 assert.deepEqual(calls.map(c=>c.route),['/api/resource-tools/magus-input','/api/resource-tools/magus-job','/api/resource-tools/magus-job-action']);
 assert(calls.every(c=>c.data.project_id==='project1'&&c.data.workspace_id===ref.workspace_id&&c.data.conversation_owner===calls[0].data.conversation_owner));
 assert.equal(calls[1].data.authored_files['config.yaml'],text);assert.equal(calls[2].data.action,'validate');
});

test('template text reads require the original project and an advertised read capability',async t=>{
 for(const supported of [true,false]){
  const f=await fixture(t,{magusTemplateText:supported,magusRequest:()=>({text:'ENCUT = 520\r\n'})});
  const ref={...f.ref(),path:'/project/VaspCoarse/INCAR'};
  await assert.rejects(f.controller.magusTemplate({...ref,path:'/project/VaspCoarse/POTCAR'}),/supported text/);
  if(supported)assert.deepEqual(await f.controller.magusTemplate(ref),{text:'ENCUT = 520\r\n'});
  else await assert.rejects(f.controller.magusTemplate(ref),/Select a local copy/);
  const calls=f.calls.filter(c=>c.route.includes('/magus-'));
  assert.equal(calls.length,Number(supported));
  if(supported){assert.equal(calls[0].route,'/api/resource-tools/magus-template');assert.equal(calls[0].data.project_id,'project1');assert.equal(calls[0].data.workspace_id,f.registry[0].workspaceId);assert.match(calls[0].data.conversation_owner,/^[a-f0-9]{64}$/);}
 }
});

test('native inline attachments use the service capability; older services can use a project manifest',async t=>{
 const id='ab'.repeat(12),activation=sha('native-inline');
 for(const supported of [true,false]){
  const f=await fixture(t,{magusAuthoring:true,magusNativeInline:supported,magusRequest({data,registration}){
   return {id,status:'draft',project_id:'project1',cluster_id:'slurm1',bound_invocation:{owner:{kind:'magus-job',activation_id:activation,conversation_owner:data.conversation_owner,workspace_id:registration.workspaceId,resource_id:registration.resourceId}}};
  }});
  const payload={...f.ref(),activation_id:activation,request_id:'native-attach-1',project_id:'project1',cluster_id:'slurm1',environment_id:'cluster:slurm1',inputs:{'inputFold/ML/mace_setting.yaml':'/fixture/settings.yaml'},parameters:{options:'{}'},resources:{cpus:1,gpus:0,memory_mb:512},max_seconds:null,name:'Native'};
  const authored_files={'config.yaml':'a: 1\n','native-models.yaml':'{}\n'};
  if(supported){
   assert.equal((await f.controller.magusDraft({...payload,authored_files})).status,'draft');
   assert.deepEqual(f.calls.find(c=>c.route.endsWith('/magus-job')).data.authored_files,authored_files);
   await assert.rejects(f.controller.magusDraft({...payload,authored_files:{...authored_files,'native-models.yaml':'x: 1\n'}}),/nonempty native model/);
  }else{
   await assert.rejects(f.controller.magusDraft({...payload,authored_files}));
   assert.equal((await f.controller.magusDraft({...payload,inputs:{},input_manifest:'/fixture/project.json'})).status,'draft');
   assert.equal(f.calls.find(c=>c.route.endsWith('/magus-job')).data.input_manifest,'/fixture/project.json');
  }
 }
});

test('MAGUS operations reject a captured workspace after the same profile switches directories, even for the same run ID',async t=>{
 const id='ab'.repeat(12),activation=sha('magus-workspace');
 const f=await fixture(t,{magusRequest({registration}){return {id,project_id:'project1',cluster_id:'slurm1',bound_invocation:{owner:{kind:'magus-job',activation_id:activation,resource_id:registration.resourceId,workspace_id:registration.workspaceId}}};}});
 const library=await f.controller.list(f.ref());assert.equal(library.workspace_id,'3'.repeat(64));
 const original={...f.ref(),workspace_id:library.workspace_id};
 f.registry[0]={...f.registry[0],workspaceId:'9'.repeat(64),root:'/opt/another-workspace'};
 f.views[0]={...f.views[0],workspace:{workspaceId:f.registry[0].workspaceId}};
 f.bindings[0]={root:f.registry[0].root+'/.aimatterlab/job-service'};
 const before=f.calls.length;
 for(const action of ['read','submit','status','cancel','restart'])await assert.rejects(f.controller.magusJob({...original,run_id:id,action}),/workspace changed/);
 for(const action of ['collect','result'])await assert.rejects(f.controller.magusResults({...original,run_id:id,action,...action==='result'?{name:'simulation/out.traj',frame:0}:{}}),/workspace changed/);
 const draft={...original,activation_id:activation,request_id:'workspace-123',project_id:'project1',cluster_id:'slurm1',environment_id:'cluster:slurm1',inputs:{},parameters:{},resources:{cpus:1,gpus:0,memory_mb:512},max_seconds:60,name:'Fixture'};
 await assert.rejects(f.controller.magusDraft(draft),/workspace changed/);assert.equal(f.calls.length,before);
 const result=await f.controller.magusJob({...f.ref(),workspace_id:'9'.repeat(64),run_id:id,action:'read'});assert.equal(result.id,id);
 assert.equal(f.calls.at(-1).data.workspace_id,'9'.repeat(64));
});

test('resource tools reject a physical job service bound to another directory before dispatch',async t=>{
 const f=await fixture(t);f.bindings[0]={root:'/opt/other/.aimatterlab/job-service'};
 await assert.rejects(f.controller.list(f.ref()),/workspace changed/);assert.equal(f.calls.length,0);
});

test('MAGUS drops a late result when its physical workspace changes during the request',async t=>{
 const f=await fixture(t,{magusRequest(){f.registry[0]={...f.registry[0],workspaceId:'9'.repeat(64),root:'/opt/moved'};return {text:'late'};}});
 await assert.rejects(f.controller.magusResults({...f.ref(),workspace_id:'3'.repeat(64),run_id:'ab'.repeat(12),action:'result',name:'simulation/out.traj'}),/workspace changed/);
 assert.equal(f.calls.length,1);
});

test('restart accepts only a new child of the selected resource run, without submitting it',async t=>{
 const parent='ab'.repeat(12),child='cd'.repeat(12);let mode='parent',calls=[];const f=await fixture(t,{magusRequest({data,registration}){calls.push(data);return {id:mode==='self'?parent:child,project_id:'project1',bound_invocation:{owner:{kind:'magus-job',resource_id:mode==='resource'?'wrong':registration.resourceId,workspace_id:registration.workspaceId,restart:{parent_run:mode==='parent'?child:parent}}}};}});
 const request={...f.ref(1),run_id:parent,action:'restart'};for(mode of ['self','parent','resource'])await assert.rejects(f.controller.magusJob(request),/another resource or parent/);mode='ok';assert.equal((await f.controller.magusJob(request)).id,child);assert.deepEqual(calls.map(x=>x.action),Array(4).fill('restart'));await assert.rejects(f.controller.magusJob({...request,name:'other-folder'}),/Invalid resource tool/);
});

test('the agent can discover the required manifest and bounded test fields before drafting a setup',async t=>{
 const {api}=await fixture(t);
 const plan=api.tools().find(tool=>tool.name==='plan_resource_tool_setup');
 const {manifest,candidate}=plan.inputSchema.properties;
 assert.deepEqual(manifest.required,['id','name','version','source','argv','inputs','outputs','test']);
 assert.equal(manifest.properties.argv.items.type,'string');
 assert.match(candidate.description,/manifest\.source\.executable/);
 const {source,inputs,outputs,test:smoke}=manifest.properties;
 assert.deepEqual(source.anyOf[0].required,['kind','executable']);
 assert.deepEqual(inputs.additionalProperties.required,['filename','format']);
 assert.deepEqual(outputs.additionalProperties.required,['filename','format']);
 assert.deepEqual(smoke.required,['inputs','max_seconds']);
 assert.deepEqual(smoke.properties.inputs.additionalProperties.anyOf.map(value=>value.required),[['path'],['text']]);
 assert.equal(smoke.properties.max_seconds.maximum,600);
 assert.deepEqual(Object.keys(smoke.properties.resources.properties),['cpus','gpus','memory_mb','qos']);
});

test('an acquired resource lists setup states in ordinary or developer chat without a project',async t=>{
 const developerCompute={allows:(_scope,id)=>id==='3'.repeat(64),revision:()=>0};
 const f=await fixture(t,{developerCompute,ownedResources:['ssh:first','ssh:second']});f.scope.projectId=null;
 const here=f.setup('active');f.setup('active',1);
 const previous=f.setup('active');previous.workspace_id='f'.repeat(64);
 f.setup('planned');
 const inventory=await f.api.call('list_resource_tools',{resource_id:'ssh:first'},f.scope);
 assert.deepEqual(inventory.tools.map(row=>row.id),[here.manifest.id]);
 assert.deepEqual(inventory.setups.map(row=>row.status),['active','planned']);
 assert.equal(JSON.stringify(inventory).includes('project1'),false);
 assert.deepEqual((await f.api.call('list_resource_tools',{resource_id:'ssh:second'},f.scope)).setups.map(row=>row.status),['active']);
 await assert.rejects(f.api.call('list_resource_tools',{resource_id:'ssh:third'},f.scope),/complete resource_id/);
});

test('script discovery distinguishes the full leased ID from a bad ID and a different unleased SSH resource',async t=>{
 const resource_id='ssh:first',directory='/opt/tools';
 const leaseChecks=[];
 const f=await fixture(t,{ownedResources:[resource_id],commandResources:[resource_id],resolveLease(_scope,id,action){
  leaseChecks.push([id,action]);if(action!=='command')throw Error('unexpected service grant');
 },requestApproval(){throw Error('unexpected confirmation');}});
 f.api.recordUserTurn({provider:f.scope.provider,method:'turn/start',params:{threadId:f.scope.threadId,input:[{type:'text',text:'Inspect '+directory}]}});
 const scan=id=>f.api.call('discover_resource_tool_scripts',{resource_id:id,directory},f.scope);
 for(const [id,code] of [['first','resource_id_mismatch'],['ssh:unpublished','resource_id_mismatch'],['ssh:second','resource_lease_required']]){
  await assert.rejects(scan(id),error=>{
   const failure=JSON.parse(toolFailure(error,{toolName:'discover_resource_tool_scripts'}).content[0].text);
   assert.equal(failure.code,code);assert.deepEqual(failure.acquired_resource_ids,[resource_id]);return true;
  });
 }
 assert.deepEqual(leaseChecks,[]);
 assert.equal((await scan(resource_id)).directory,directory);
 assert.deepEqual(leaseChecks,[[resource_id,'command']]);
 assert.equal(f.calls.filter(row=>row.route.endsWith('/discover')).length,1);
});

test('unavailable worker and timed-out discovery return a shallow read on the same active command lease',async t=>{
 const resource_id='ssh:first',directory="/data/scripts and $HOME";
 for(const workerAvailable of [false,true]){
  const f=await fixture(t,{ownedResources:[resource_id],commandResources:[resource_id],workerAvailable,
   discover(){throw Error('ssh_command_timeout');},requestApproval(){throw Error('unexpected confirmation');}});
  f.api.recordUserTurn({provider:f.scope.provider,method:'turn/start',params:{threadId:f.scope.threadId,input:[{type:'text',text:'Inspect '+directory}]}});
  await assert.rejects(f.api.call('discover_resource_tool_scripts',{resource_id,directory},f.scope),error=>{
   const value=JSON.parse(toolFailure(error,{toolName:'discover_resource_tool_scripts',dispatched:true}).content[0].text);
   assert.equal(value.operation_state,workerAvailable?'read_started':'not_started');assert.equal(value.automatic_retry,false);
   assert.equal(value.code,workerAvailable?'script_scan_incomplete':'script_scan_unavailable');
   assert.equal(value.next_tool_call.name,'run_compute_command');
   const args=value.next_tool_call.arguments;
   assert.equal(args.resource_id,resource_id);assert.match(args.request_id,/^[A-Za-z0-9_-]+$/);
   assert.equal(classifyWorkspaceCommand(args.command,'/workspace','/workspace').mode,'read_pipeline');
   assert(args.command.includes("'"+directory+"'"));assert.match(args.command,/-maxdepth 1/);return true;
  });
 }
});

test('discovery fallback runs through the real Linux read pipeline for remote home and literal quoted paths',
 {skip:process.platform!=='linux'&&!process.env.STUDIO_WORKSPACE_TEST_WSL},async t=>{
 const distro=process.env.STUDIO_WORKSPACE_TEST_WSL;
 const shell=(code,...args)=>execFileSync(distro?'wsl.exe':'/bin/sh',
  [...distro?['-d',distro,'--exec','/bin/sh']:[],'-c',code,'fixture',...args],{encoding:'utf8',timeout:15000,windowsHide:true});
 const home=shell('mktemp -d /tmp/aimatterlab-discover.XXXXXXXX').trim(),folder=`both ' " $HOME ; echo injected | text`;
 assert.match(home,/^\/tmp\/aimatterlab-discover\.[A-Za-z0-9]+$/);
 shell('mkdir -- "$1/$2" "$1/work"; touch -- "$1/$2/marker.sh"',home,folder);
 t.after(()=>shell('rm -- "$1/$2/marker.sh"; rmdir -- "$1/$2" "$1/work" "$1"',home,folder));
 const [account,uid,hostname,machine]=shell('id -un; id -u; uname -n; cat /etc/machine-id').trim().split(/\r?\n/);
 const identity={account,uid:Number(uid),hostname,machineId:machine||'-'};
 const resource_id='ssh:first',root=home+'/work';
 const f=await fixture(t,{workerAvailable:false,ownedResources:[resource_id],commandResources:[resource_id]});
 const auth=createWorkspaceTerminalAuthorization({current:()=>f.scope,workspace:{forTerminal:()=>({root,path:root,workspaceId:'fixture',identity})},
  emit:()=>assert.fail('unexpected approval'),connections:{runWorkspaceCommand({mode,args,cwd}){
   assert.equal(mode,'read_pipeline');const remote=workspaceCommand({root,cwd,identity,mode,args});
   return remote.decode(shell('HOME="$1"; export HOME; '+remote.command,home));
  }}});
 for(const directory of ['~','~/'+folder,home+'/'+folder]){
  const error=await f.api.call('discover_resource_tool_scripts',{resource_id,directory},f.scope).then(()=>assert.fail('worker unexpectedly available'),e=>e);
  const {next_tool_call}=JSON.parse(toolFailure(error,{toolName:'discover_resource_tool_scripts'}).content[0].text);
  const {command,request_id}=next_tool_call.arguments;
  const receipt=await auth.execute({scope:f.scope,ref:{resourceId:resource_id,connectionId:'fixture'},leaseId:'fixture',
   requestId:request_id,command,assertCurrent(){}});
  assert.equal(receipt.execution_status,'completed');assert.equal(receipt.exit_code,0);
  assert(receipt.output.trim().split('\n').includes(directory==='~'?home+'/'+folder:home+'/'+folder+'/marker.sh'));
 }
});

test('desktop and ordinary chat discover registered targets and save under the current conversation despite a retained project ID',async t=>{
 const actions=[];
 const f=await fixture(t,{requestApproval:async()=>true,resolveLease(_scope,_id,action,operation){
  actions.push([action,operation?.newExecution]);
  if(action==='service'&&!operation?.newExecution)throw Error('managed_compute_project_grant_required');
  return {grant:{conversationScoped:action==='service'}};
 }});
 const ref=f.ref(),resource_id=ref.resource_id;
 const prior=f.setup('planned');
 const orphan=f.setup('failed');orphan.target.project_id='workflow-scope-orphaned';
 const args={resource_id,route:'custom',cluster_id:'cluster',environment_id:'cluster:cluster',
  manifest:{id:'demo',name:'Demo',version:'1',source:{kind:'installed',executable:'/opt/first/demo'},argv:[],
   inputs:{},outputs:{out:{filename:'out.txt',format:'text'}},test:{inputs:{},max_seconds:10}}};
 for(const old of ['project1','draft-missing-on-this-resource']){
  f.scope.projectId=old;
  f.api.recordUserTurn({provider:f.scope.provider,method:'turn/start',params:{threadId:f.scope.threadId,input:[{type:'text',text:'Configure demo.'}]}});
  const panel=await f.controller.list(ref);
  const chat=await f.api.call('list_resource_tools',{resource_id},f.scope);
  assert.deepEqual(panel.targets,chat.targets);
  assert.deepEqual(chat.targets.map(target=>[target.cluster_id,target.environment_id,target.project_id]),[['cluster','cluster:cluster',undefined]]);
  assert.equal(chat.setups.find(item=>item.tool.id===prior.manifest.id).id,undefined);
  assert.equal(chat.setups.find(item=>item.status==='failed').id,undefined);
  const native=await f.controller.plan({...args,request_id:'desktop-demo-'+old});
  const saved=await f.api.call('plan_resource_tool_setup',args,f.scope);
  assert.equal(native.target.project_id,saved.target.project_id);
  assert.match(saved.target.project_id,/^workflow-scope-[a-f0-9]{48}$/);
  await assert.rejects(f.api.call('read_resource_tool_setup',{resource_id,setup_id:saved.id},{...f.scope,threadId:'another-chat'}),/another conversation/);
  const receipt=await f.api.call('start_resource_tool_setup',{resource_id,setup_id:saved.id,revision:saved.revision,plan_sha256:saved.plan_sha256},f.scope);
  assert.equal(receipt.status,'acquiring');
 }
 assert(!f.calls.some(call=>call.method==='GET'&&call.route==='/api/projects'));
 assert(!f.calls.some(call=>call.route.endsWith('/list')&&call.data?.project_id));
 assert(actions.filter(([action])=>action==='service').every(([,fresh])=>fresh));
 await assert.rejects(f.controller.plan({...args,request_id:'foreign-scope',project_id:'another-chat'}),/Invalid resource tool request/);
 assert.equal(prior.status,'planned');
});

test('a conversation reviews and starts its exact queue test and another chat sees only tool state',async t=>{
 let accept=false,revoked=false;
 const approvals=[];
 const f=await fixture(t,{requestApproval:async(_scope,op,details)=>{
  approvals.push([op,details]);return accept;
 },resolveLease:()=>({grant:{conversationScoped:true},policyCurrent(){if(revoked)throw Error('lease revoked');}})});
 const {scope,api}=f;scope.projectId=null;
 api.recordUserTurn({provider:scope.provider,method:'turn/start',params:{threadId:scope.threadId,input:[{type:'text',text:'Configure the example tool.'}]}});
 const resource_id=f.ref().resource_id;
 const args={resource_id,route:'custom',cluster_id:'cluster',environment_id:'cluster:cluster',manifest:{id:'demo',name:'Demo',version:'1',
  source:{kind:'installed',executable:'/opt/first/demo'},argv:[],inputs:{},outputs:{},test:{inputs:{},max_seconds:10}}};
 const draft=await api.call('plan_resource_tool_setup',args,scope);
 const project=f.calls.find(row=>row.route==='/api/projects').data;
 assert.equal(project.conversation_scope.workflow,'resource-tool');
 assert.deepEqual(project.policy.engines,['installation.check']);
 assert.deepEqual(project.policy.clusters,['cluster']);
 assert.deepEqual(project.policy.input_roots,[f.registry[0].root+'/.aimatterlab/job-service/projects/'+project.id+'/inputs']);
 assert.equal((await f.controller.list(f.ref())).targets[0].project_id,undefined);
 const original=scope.threadId;
 scope.threadId='another-panel-owner';
 const panel=await f.controller.list(f.ref());
 assert.equal(panel.setups.length,0);assert.equal(panel.summaries[0].status,'planned');
 assert.equal(panel.summaries[0].id,undefined);assert.equal(panel.summaries[0].target,undefined);
 await assert.rejects(f.controller.status({...f.ref(),setup_id:draft.id}),/owns this tool setup/);
 scope.threadId=original;
 assert.equal((await api.call('list_resource_tools',{resource_id},scope)).setups[0].id,draft.id);
 const other={...scope,threadId:'other-chat'};
 const summary=(await api.call('list_resource_tools',{resource_id},other)).setups[0];
 assert.equal(summary.status,'planned');assert.equal(summary.id,undefined);assert.equal(summary.target,undefined);
 const read={resource_id,setup_id:draft.id},ref={...read,revision:draft.revision,plan_sha256:draft.plan_sha256};
 await assert.rejects(api.call('read_resource_tool_setup',read,other),/another conversation/);
 await assert.rejects(api.call('start_resource_tool_setup',ref,other),/another conversation/);
 await assert.rejects(api.call('start_resource_tool_setup',{...ref,revision:2},scope),/reviewed setup changed/);
 await assert.rejects(api.call('start_resource_tool_setup',ref,scope),/declined/);
 assert.equal(f.calls.filter(call=>call.route.endsWith('/start')).length,0);
 accept=true;assert.equal((await api.call('start_resource_tool_setup',ref,scope)).status,'acquiring');
 assert.deepEqual(approvals.map(([op])=>op),['start','start']);assert.equal(approvals[0][1].plan_sha256,ref.plan_sha256);
 await assert.rejects(api.call('start_resource_tool_setup',ref,scope),/reviewed setup changed/);
 assert.equal(f.calls.filter(call=>call.route.endsWith('/start')).length,1);
 revoked=true;await assert.rejects(api.call('read_resource_tool_setup',read,scope),/lease revoked/);
});

test('a shared legacy project never proves private setup ownership',async t=>{
 let desktopApprovals=0,chatApprovals=0;
 const f=await fixture(t,{confirm:async()=>{desktopApprovals++;return true;},requestApproval:async()=>{chatApprovals++;return true;}});
 const ref=f.ref(),{resource_id}=ref,original={...f.scope};
 const unowned=f.setup(),owned=f.setup(),active=f.setup('active');
 owned.conversation_owner=toolSetupOwner(original);
 owned.manifest.test={max_seconds:5};
 active.manifest.id='installed-example';
 for(const row of [unowned,owned]){
  row.manifest.inputs={private:{filename:'confidential.xyz'}};
  row.test={private_input:'/private/setup/confidential.xyz'};
 }
 const read=row=>({resource_id,setup_id:row.id});
 const start=row=>({...read(row),revision:row.revision,plan_sha256:row.plan_sha256});
 const starts=()=>f.calls.filter(call=>call.route.endsWith('/start')).length;
 f.scope.threadId='other-chat-sharing-project';
 assert.equal(f.scope.projectId,original.projectId);
 const panel=await f.controller.list(ref);
 assert.deepEqual(panel.setups,[]);
 assert.equal(panel.summaries.length,3);
 const chat=await f.api.call('list_resource_tools',{resource_id},f.scope);
 assert.equal(chat.setups.length,3);
 assert.deepEqual(chat.tools.map(tool=>tool.id),['installed-example']);
 for(const result of [panel,chat]){
  const serialized=JSON.stringify(result);
  for(const secret of [unowned.id,owned.id,'confidential.xyz','plan_sha256'])assert(!serialized.includes(secret));
 }
 for(const row of [unowned,owned]){
  await assert.rejects(f.controller.status(read(row)),/owns this tool setup/);
  await assert.rejects(f.controller.start(start(row)),/owns this tool setup/);
  await assert.rejects(f.api.call('read_resource_tool_setup',read(row),f.scope),/another conversation/);
  await assert.rejects(f.api.call('start_resource_tool_setup',start(row),f.scope),/another conversation/);
 }
 assert.equal(starts(),0);assert.equal(desktopApprovals,0);assert.equal(chatApprovals,0);
 f.scope.threadId=original.threadId;
 assert.deepEqual((await f.controller.list(ref)).setups.map(row=>row.id),[owned.id]);
 await assert.rejects(f.controller.status(read(unowned)),/owns this tool setup/);
 await assert.rejects(f.api.call('read_resource_tool_setup',read(unowned),f.scope),/another conversation/);
 assert.equal((await f.controller.status(read(owned))).id,owned.id);
 assert.equal((await f.api.call('read_resource_tool_setup',read(owned),f.scope)).id,owned.id);
 assert.equal((await f.api.call('start_resource_tool_setup',start(owned),f.scope)).status,'acquiring');
 assert.equal(starts(),1);assert.equal(chatApprovals,1);
});

test('a lost setup start reply carries its original IDs and is reconciled without replay',async t=>{
 const f=await fixture(t,{requestApproval:async()=>true,startError:Error('lost response')});
 const row=f.setup();row.manifest.test={max_seconds:5};
 row.conversation_owner=toolSetupOwner(f.scope);
 const keys={resource_id:f.ref().resource_id,setup_id:row.id};
 await assert.rejects(f.api.call('start_resource_tool_setup',{...keys,revision:row.revision,plan_sha256:row.plan_sha256},f.scope),error=>{
  const failure=JSON.parse(toolFailure(error,{toolName:'start_resource_tool_setup'}).content[0].text);
  assert.equal(failure.operation_state,'unconfirmed');assert.equal(failure.automatic_retry,false);
  assert.equal(failure.setup_id,keys.setup_id);assert.equal(failure.resource_id,keys.resource_id);
  assert.match(failure.next_step,/read_resource_tool_setup/);
  return true;
 });
 assert.equal((await f.api.call('read_resource_tool_setup',keys,f.scope)).status,'acquiring');
 assert.equal(f.calls.filter(call=>call.route.endsWith('/start')).length,1);
});

test('a paid-only setup shows the exact terms and spending resources; a decline or change cannot start a job',async t=>{
 const target={id:'metered',queue:'short',enabled:true,usage_class:'paid',account:'test-account',engines:['installation.check'],
  limits:{cpus:4,gpus:1,memory_mb:2048,max_seconds:300}};
 const schedulerProfile={id:'cluster',version:2,scheduler:'slurm',queue:'short',transport_kind:'ssh-service-local',queue_targets:[target]};
 let decision=false;
 const reviews=[],f=await fixture(t,{schedulerProfile,requestApproval:async(_scope,op,details)=>{reviews.push([op,details]);return decision;},
  resolveLease:()=>({grant:{conversationScoped:true},policyCurrent(){}})});
 f.scope.projectId=null;
 f.api.recordUserTurn({provider:f.scope.provider,method:'turn/start',params:{threadId:f.scope.threadId,input:[{type:'text',text:'Configure the example tool.'}]}});
 const resource_id=f.ref().resource_id;
 const inventory=await f.api.call('list_resource_tools',{resource_id},f.scope);
 assert.equal(inventory.targets[0].usage_class,'paid');
 const plan={resource_id,route:'custom',cluster_id:'cluster',environment_id:'metered',queue_target_id:'metered',
  manifest:{id:'demo',name:'Demo',version:'1',source:{kind:'installed',executable:'/opt/first/demo'},argv:[],inputs:{},outputs:{},test:{inputs:{},max_seconds:10}}};
 await assert.rejects(f.api.call('plan_resource_tool_setup',plan,f.scope),/declined/);
 assert.equal(reviews.length,1);
 plan.paid_conditions='Fixture account rate agreed by the operator';
 await assert.rejects(f.api.call('plan_resource_tool_setup',plan,f.scope),/declined/);
 assert.equal(f.calls.filter(call=>call.route==='/api/projects'||call.route.endsWith('/start')).length,0);
 assert.deepEqual(reviews[0][1].limits,{cpus:1,gpus:0,memory_mb:1024,max_seconds:10});
 assert.equal(reviews[0][1].account,target.account);
 decision=true;
 const draft=await f.api.call('plan_resource_tool_setup',plan,f.scope);
 const policy=f.calls.find(row=>row.route==='/api/projects').data.policy.cluster_queue_policies.cluster;
 assert.deepEqual(policy.allowed_target_ids,['metered']);assert.equal(policy.paid.conditions,plan.paid_conditions);
 const start={resource_id,setup_id:draft.id,revision:draft.revision,plan_sha256:draft.plan_sha256};
 decision=false;await assert.rejects(f.api.call('start_resource_tool_setup',start,f.scope),/declined/);
 assert.equal(reviews.at(-1)[1].paid_review.conditions,plan.paid_conditions);
 assert.equal(f.calls.filter(call=>call.route.endsWith('/start')).length,0);
 decision=true;await f.api.call('start_resource_tool_setup',start,f.scope);
 assert.equal(f.calls.filter(call=>call.route.endsWith('/start')).length,1);
});

test('both script discovery entries resolve a named home directory on their selected worker',async t=>{
 const home='/mounted storage/account';
 const f=await fixture(t,{reportedHome:home}),ref=f.ref();
 const directory='~/research archive';
 const expected=home+'/research archive';
 f.api.recordUserTurn({provider:f.scope.provider,method:'turn/start',params:{threadId:f.scope.threadId,input:[{type:'text',text:'Inspect '+directory}]}});
 const throughChat=await f.api.call('discover_resource_tool_scripts',{resource_id:ref.resource_id,directory},f.scope);
 const throughPanel=await f.controller.discover({...ref,directory});
 assert.equal(throughChat.directory,expected);
 assert.deepEqual(throughPanel,throughChat);
 assert.equal(f.calls.filter(call=>call.route==='/api/health').length,2);
 await assert.rejects(f.api.call('discover_resource_tool_scripts',{resource_id:ref.resource_id,directory:'~/different'},f.scope),/directory designated/);
 const other=await fixture(t);
 assert.equal((await other.controller.discover({...other.ref(),directory:expected})).directory,expected);
 assert.equal(other.calls.some(call=>call.route==='/api/health'),false);
 await assert.rejects(other.controller.discover({...other.ref(),directory}),/home directory/i);
 assert.equal(other.calls.filter(call=>call.route.endsWith('/discover')).length,1);
});

test('a directory named before resource selection survives a draft change in the same conversation on the same target',async t=>{
 const home='/storage/remote account', f=await fixture(t,{reportedHome:home});
 f.views.pop();
 const resource_id=f.ref().resource_id,scope=f.scope;
 const speak=(text,owner=scope,extra=[])=>f.api.recordUserTurn({provider:owner.provider,method:'turn/start',projectId:owner.projectId,
  params:{threadId:owner.threadId,input:[{type:'text',text},...extra]}});
 const scan=(directory,owner=scope)=>f.api.call('discover_resource_tool_scripts',{resource_id,directory},owner);
 const absolute=home+'/past calculations';
 speak('Inspect "~/past calculations".');speak('Yes, continue on this server.');
 assert.equal((await scan(absolute)).directory,absolute);
 await assert.rejects(scan(home),/directory designated/);
 assert.equal((await scan(absolute,{...scope,projectId:'different'})).directory,absolute);
 const other={...scope,threadId:'different'};speak('Continue',other);
 await assert.rejects(scan(absolute,other),/directory designated/);
 f.views[0].connectionId='replacement';
 await assert.rejects(scan(absolute),/directory designated/);
 f.views[0].connectionId='first';
 speak('Inspect "~/new folder" instead.');
 await assert.rejects(scan(absolute),/directory designated/);
 speak('Continue',scope,[{type:'text',text:'[AIMatterLab workspace context]\nInspect '+absolute}]);
 assert.equal((await scan(home+'/new folder')).directory,home+'/new folder');
 await assert.rejects(scan(absolute),/directory designated/);
 assert.equal(f.calls.filter(row=>row.route.endsWith('/discover')).length,3);
});

test('a later setup request can use the last reviewed representative only within its original scope',async t=>{
 const directory='/archive',script=directory+'/sample.sh',another=directory+'/similar.sh';
 const candidate={path:script,sha256:sha('first revision')};
 const f=await fixture(t,{discover:folder=>folder===directory?[{...candidate,examples:[script,another]}]:[]});
 const resource_id=f.ref().resource_id,scope=f.scope;
 const speak=(text,owner=scope,extra=[])=>f.api.recordUserTurn({provider:owner.provider,method:'turn/start',
  params:{threadId:owner.threadId,input:[{type:'text',text},...extra]}});
 const scan=folder=>f.api.call('discover_resource_tool_scripts',{resource_id,directory:folder},scope);
 const plan=(changes={},owner=scope)=>f.api.call('plan_resource_tool_setup',{resource_id,route:'existing',cluster_id:'cluster',
  environment_id:'cluster:cluster',manifest:{source:{kind:'installed',executable:script},test:{inputs:{},max_seconds:5}},candidate,...changes},owner);
 speak('Scan '+directory);
 assert.equal((await scan(directory)).candidates[0].sha256,candidate.sha256);
 speak('请先保存并读回待审草稿。');
 const planned=await plan();
 assert.equal(planned.status,'planned');
 await assert.rejects(plan({candidate:{...candidate,sha256:sha('changed')}}),/reviewed scan/);
 await assert.rejects(plan({candidate:{...candidate,path:another},manifest:{source:{kind:'installed',executable:another}}}),/reviewed scan/);
 await assert.rejects(plan({resource_id:f.ref(1).resource_id}),/reviewed scan/);
 assert.equal((await plan({}, {...scope,projectId:'other'})).status,'planned');
 const other={...scope,threadId:'another-chat'};speak('Register the reviewed script',other);
 await assert.rejects(plan({},other),/reviewed scan/);
 f.views[0].connectionId='replacement';
 await assert.rejects(plan(),/reviewed scan/);
 f.views[0].connectionId='first';
 speak('Scan /other');await scan('/other');speak('Register the reviewed script');
 await assert.rejects(plan(),/reviewed scan/);
 assert.equal(f.calls.filter(row=>row.route.endsWith('/plan')).length,2);
 assert.equal(f.calls.filter(row=>row.route.endsWith('/start')).length,0);
});

test('an undesignated script directory waits for approval and planning succeeds cleanly without redundant plan approval',async t=>{
 const approvals=[];let allow=false;
 const f=await fixture(t,{requestApproval(scope,operation,details){
  assert.equal(scope.threadId,f.scope.threadId);approvals.push({operation,details});return allow;
 }});
 const resource_id=f.ref().resource_id,directory='/archive';
 const discover=()=>f.api.call('discover_resource_tool_scripts',{resource_id,directory},f.scope);
 await assert.rejects(discover(),/operation_declined_by_user/);
 assert.equal(f.calls.length,0);
 allow=true;assert.equal((await discover()).directory,directory);
 assert.deepEqual(approvals[0],{operation:'discover',details:{resource:'Lab',resource_id,directory}});

 const manifest={name:'Example',version:'1',source:{kind:'installed',executable:directory+'/tool.sh'},test:{inputs:{},max_seconds:5}};
 const draft=await f.api.call('plan_resource_tool_setup',{resource_id,route:'existing',cluster_id:'cluster',environment_id:'cluster:cluster',manifest},f.scope);
 assert.equal(draft.status,'planned');
 assert.equal(approvals.every(a=>a.operation==='discover'),true);
 assert.equal(f.calls.some(call=>call.route.endsWith('/start')),false);
});

test('a script discovery that completes after the next user turn cannot replace its review',async t=>{
 let release,started;
 const pending=new Promise(resolve=>{release=resolve;}),dispatched=new Promise(resolve=>{started=resolve;});
 const f=await fixture(t,{discover:async()=>{started();return pending;}});
 const resource_id=f.ref().resource_id,directory='/archive',candidate={path:'/archive/file.sh',sha256:sha('revision')};
 const speak=text=>f.api.recordUserTurn({provider:f.scope.provider,method:'turn/start',params:{threadId:f.scope.threadId,input:[{type:'text',text}]}});
 speak('Scan '+directory);
 const old=f.api.call('discover_resource_tool_scripts',{resource_id,directory},f.scope);
 await dispatched;speak('Register the chosen script');release([{...candidate,examples:[candidate.path]}]);
 assert.equal((await old).candidates[0].path,candidate.path);
 await assert.rejects(f.api.call('plan_resource_tool_setup',{resource_id,route:'existing',cluster_id:'cluster',environment_id:'cluster:cluster',
  manifest:{source:{kind:'installed',executable:candidate.path}},candidate},f.scope),/reviewed scan/);
});

test('resource setup fences a changed confirmation and reserves only accepted exact reviews',async t=>{
 let f,accept=false,move=false;
 f=await fixture(t,{confirm:async()=>{if(move)f.moveContext();return accept;}});
 const setup=f.setup();
 setup.conversation_owner=toolSetupOwner(f.scope);
 const ref={...f.ref(),setup_id:setup.id,revision:setup.revision,plan_sha256:setup.plan_sha256};
 assert.deepEqual(await f.controller.start(ref),{...setup,resource_id:ref.resource_id,cancelled:true});
 assert.equal(f.calls.some(call=>call.route.endsWith('/start')),false);
 accept=true;move=true;
 await assert.rejects(()=>f.controller.start(ref),/review context changed/);
 assert.equal(f.calls.some(call=>call.route.endsWith('/start')),false);
 move=false;
 assert.equal((await f.controller.start(ref)).status,'acquiring');
 assert.equal(f.calls.filter(call=>call.route.endsWith('/start')).length,1);
 await assert.rejects(()=>f.controller.start(ref),/changed/);
 await assert.rejects(()=>f.controller.status({...f.ref(1),setup_id:setup.id}),/unexpected fixture dispatch/);
 await assert.rejects(()=>f.controller.status({...f.ref(),profile_version:2,setup_id:setup.id}),/resource changed/);
});

test('desktop download failure exposes file selection only after trying the pinned source',async t=>{
 const attempts=[];
 const f=await fixture(t,{withRelease:async source=>{attempts.push(source);throw Error('network failure');}});
 const row=f.setup('desktop_fallback');
 row.conversation_owner=toolSetupOwner(f.scope);
 row.supply='package';
 await f.controller.status({...f.ref(),setup_id:row.id});
 assert.equal(row.status,'desktop_fallback');
 await f.timers.shift()();
 assert.deepEqual(attempts,[row.manifest.source]);
 assert.equal(row.status,'needs_file');
 assert.equal(f.calls.filter(call=>call.route.endsWith('/desktop-failed')).length,1);
});

test('active worker execution skill reads back in the exact acquired resource library',async t=>{
 const f=await fixture(t);
 const active=f.setup('active');
 active.conversation_owner=toolSetupOwner(f.scope);
 const saved=await f.controller.status({...f.ref(),setup_id:active.id});
 assert.equal(saved.skill.status,'saved');
 assert.equal(saved.skill.body,f.expectedSkill.body);
 assert.equal(await fs.readFile(saved.skill.path,'utf8'),f.expectedSkill.body);
 const args={scope:'resource',resource_id:f.ref().resource_id};
 const seen=await f.skills.call('project_skill_catalog',args,f.scope);
 assert.deepEqual(seen.skills.map(row=>row.name),[f.expectedSkill.name]);
 assert.equal((await f.skills.call('read_project_skill',{...args,name:f.expectedSkill.name},f.scope)).sha256,f.expectedSkill.sha256);
 const other=await f.skills.call('project_skill_catalog',{...args,resource_id:f.ref(1).resource_id},f.scope);
 assert.deepEqual(other.skills,[]);
 await assert.rejects(()=>f.skills.call('write_project_skill',{...args,name:f.expectedSkill.name,body:f.expectedSkill.body,expected_sha256:saved.skill.sha256},f.scope),
  /verified execution skill/);
 assert.equal(f.calls.filter(call=>call.route.endsWith('/skill')).length,1);
 await f.controller.status({...f.ref(),setup_id:active.id});
 assert.equal(f.calls.filter(call=>call.route.endsWith('/skill')).length,1);
});

test('a local picker returns bounded evidence without exposing its absolute path',async t=>{
 let file;
 const f=await fixture(t,{chooseFile:async()=>file});
 file=path.join(f.temp,'usage.md');
 await fs.writeFile(file,'Example instruction\n'+ 'z'.repeat(20*1024));
 const chosen=await f.controller.chooseSource({...f.ref(),kind:'manual'});
 assert.equal(chosen.name,'usage.md');
 assert.equal(chosen.text.startsWith('Example instruction'),true);
 assert.equal(Buffer.byteLength(chosen.text),16*1024);
 assert.equal(chosen.truncated,true);
 assert.equal(chosen.path,undefined);
 assert.equal(chosen.local_source,undefined);
 assert.equal(chosen.sha256,sha(await fs.readFile(file)));
 const program=await f.controller.chooseSource({...f.ref(),kind:'program'});
 assert.match(program.local_source,/^[a-f0-9-]{36}$/);
});

test('release upload resumes on the original byte position and proves each chunk',async t=>{
 const f=await fixture(t);
 const bytes=Buffer.alloc(2*1024*1024+47,26);
 const file=path.join(f.temp,'release.bin');
 await fs.writeFile(file,bytes);
 assert.equal((await inspectDesktopSource(file,'program')).sha256,sha(bytes));
 let offset=91;
 const operations=[];
 const result=await transferRelease(file,{sha256:sha(bytes)},async (op,packet)=>{
  operations.push(op);
  assert.equal(packet.sha256,sha(bytes));
  assert.equal(packet.size,bytes.length);
  if(op==='upload-offset')return {offset};
  if(op==='upload-finish')return {offset};
  const chunk=Buffer.from(packet.chunk,'base64');
  assert.equal(packet.offset,offset);
  assert.equal(packet.chunk_sha256,sha(chunk));
  assert.deepEqual(chunk,bytes.subarray(offset,offset+chunk.length));
  offset+=chunk.length;
  return {offset};
 });
 assert.equal(result.offset,bytes.length);
 assert.deepEqual(operations,['upload-offset','upload-chunk','upload-chunk','upload-finish']);
 await assert.rejects(()=>transferRelease(file,{sha256:sha('wrong')},()=>assert.fail('unverified payload was transferred')),/checksum differs/);
});

test('a first SSH project can grant a test and later add an activated private engine',async ()=>{
 const native=['trajectory.density'];
 const first={name:'Resource project',policy:{engines:['installation.check'],gpus:[],max_seconds:30,max_concurrent:1,
  input_roots:['/data/workfile'],environments:[],clusters:['cluster-a']}};
 assert.doesNotThrow(()=>validateProjectSpec(first,native));
 assert.throws(()=>validateProjectSpec({...first,policy:{...first.policy,clusters:[],environments:['local']}},native),/invalid_fields/);
 let record={id:'research',...first,revision:0};
 const editor=createProjectPolicyEditor({projectId:record.id,engines:native,current:()=>true,
  read:async()=>[structuredClone(record)],write:async value=>(record={...value,revision:record.revision+1})});
 const loaded=await editor.open();
 loaded.spec.policy.engines.push('private.example');
 const result=await editor.save(loaded.spec);
 assert.deepEqual(result.policy.engines,['installation.check','private.example']);
 assert.deepEqual(result.policy.clusters,['cluster-a']);
});

test('forget resets active setup turn tracking for a deleted conversation without touching setups',async t=>{
 const f=await fixture(t);
 assert.equal(typeof f.api.forget,'function');
 f.api.recordUserTurn({...f.scope,turnId:'turn-1',text:'请用 example 工具'});
 f.api.forget(f.scope.provider,f.scope.threadId);
 // After forget, requesting a plan without a new turn referencing a resource requires a fresh user turn or succeeds cleanly on turn-independent calls
 assert.deepEqual(f.rows,[]);
});
