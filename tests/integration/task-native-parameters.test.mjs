import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createWorkflowDraft,registerWorkspaceTaskRoutes} from '../../backend/main/workspace/routes.mjs';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {createConversationDraftTool} from '../../backend/main/workspace/workflow-draft-tool.mjs';
import {roadmapExecutionId} from '../../backend/main/workspace/roadmap-attempts.mjs';
import {toolGroupIdentityText} from '../../contracts/tools/tool-group.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {taskOperation} from '../../backend/main/workspace/task-operations.mjs';
import {projectRoadmapDisplayGroups,resolveRoadmapInput,validateRoadmap} from '../../contracts/workflows/roadmap.mjs';
import {scientificSpec} from '../../contracts/compute/deployment.mjs';
import {assertRendererWorkerRoute,assertRpc} from '../../contracts/transport-policy.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const projectId='draft-owned',root='/worker/projects/'+projectId+'/inputs';
const main='/worker',run=root+'/original/run.in',cold=root+'/cold/run.in',hot=root+'/hot/run.in',nep=root+'/original/nep.in';
const original='potential nep.txt\r\nvelocity 298 seed 7\r\nensemble\tnvt_nhc  300 310 100 # 温点\r\n time_step   1\r\ndump_exyz 5\r\nrun 10\r\n';
const training='type 2 1 8\r\ncutoff 8 4 # 保留\r\nlambda_e\t1 # energy\r\nbatch 10\r\n';
const field=(key,type)=>({key,type,label:key,required:true});
const clone=structuredClone;
const routes={read:'task.nativeParameters.read',save:'task.nativeParameters.save'};
function plan({shared=false,global=false}={}){
 const ctrl=(id,key)=>({id,label:id,field:global?'files':key,...global&&{file_name:'run.in'},basis:'user'});
 return validateRoadmap({schema_version:1,resources:[ctrl('cold-control','sweep.cold'),...shared?[]:[ctrl('hot-control','sweep.hot')],
  ...['model','model-potential'].map(id=>({id,label:id,field:id})),...['cold-result','hot-result'].map(id=>({id,label:id}))],
  inputs:[...shared?['cold-control']:['cold-control','hot-control'],'model','model-potential'],outputs:['cold-result','hot-result'],
  display_groups:[{id:'sweep',label:'Temperature sweep',members:['cold','hot'],primary:['cold','hot'].map(step_id=>
   ({kind:'resource',step_id,resource_id:(shared?'cold':step_id)+'-control',label:step_id+' source'}))}],
  steps:['cold','hot'].map(id=>({id,tool:'gpumd.md',label:id,parameter_field:'md-'+id,
   inputs:[{port:'control',resource:(shared?'cold':id)+'-control'},{port:'structure',resource:'model'},{port:'potential',resource:'model-potential'}],
   outputs:[{port:'trajectory',resource:id+'-result'}]}))});
}
function fixture({graph=null,workerKind='wsl',db,inherited=false,events=[]}={}){
 const threadId='session-1',provider='codex',binding=workerKind==='ssh'?{
  kind:'ssh',version:2,profileId:'ssh-a',profileVersion:1,hostIdentity:{hostname:'host',uid:1000,machineId:'machine'},root:main,runtime:'/worker/runtime',runtimeId:'runtime-a',
 }:{distribution:'WSL-fixture',root:main,port:8801};
 let owner='owned';
 const project={id:projectId,revision:0,authoring_only:true,authoring_task_id:owner,policy:{input_roots:[root],engines:[],clusters:[]}};
 let task={id:owner,workflowVersion:2,provider,threadId,projectId,parameterRevision:7,updatedAt:1,workspaceChoice:'draft',
  authoring:{projectId,inputRoot:root,environmentId:'review-python',workerBinding:clone(binding)},
  steps:[{id:'form',title:'Inputs',fields:[field('files','files')]}],artifacts:[],
  parameters:{engine:'gpumd.md',files:[run,root+'/model.xyz',root+'/nep.txt']},review:{status:'ready'},manualEdits:{}};
 if(graph){task.roadmap=graph;Object.assign(task.parameters,{sweep:{cold,hot},'md-cold':{},'md-hot':{},model:root+'/model.xyz','model-potential':root+'/nep.txt'});}
 let selection={taskId:owner,provider,threadId,projectId,inputRoot:root,environmentId:'review-python',serial:1};
 let activeProvider=provider,deleted=false,activeTask=owner,busy=false,allow=true,history=[],remoteStates=[];
 const calls=[],reads=[],created=[],saved=[],storage=new Map([[run,Buffer.from(original)],[cold,Buffer.from(original)],[hot,Buffer.from(original.replace('300 310','400 410'))],[nep,Buffer.from(training)]]),hooks={};
 const locals=new Map(),frozen=new Map();
 const records=db?new TaskRecords(db,event=>{events.push(event);hooks.published?.(event);}):{
  read(id){assert.equal(id,owner);return clone(task);},bound(){return {id:activeTask};},deleted(){return deleted;},
  publish(event){saved.push(clone(event.params.task));}};
 const catalog=db??{roadmapExecutionsForTask(id){assert.equal(id,owner);return clone(history);},
  list:kind=>[...locals.entries()].filter(([key])=>key.startsWith(kind+':')).map(([,value])=>clone(value)),
  get:(kind,id)=>kind==='agent-task'?clone(task):clone(locals.get(kind+':'+id)),
  put(kind,id,value){if(kind==='agent-task'){assert.equal(id,owner);task=clone(value);}else locals.set(kind+':'+id,clone(value));return value;},
  transaction:callback=>callback()};
 const worker={connection:{health:{root:main,roadmap_execution_schema:1,...workerKind==='ssh'&&{ssh_service:true,hostIdentity:clone(binding.hostIdentity),runtime:binding.runtime}}},
  identity:clone(binding),connectionTarget:{port:binding.port},connectionEpoch:1,async request(method,target,data){
   calls.push({method,target,data:clone(data)});
   if(method==='GET'&&target==='/api/projects')return [clone(project)];
   assert.equal(method,'POST');
   if(target==='/api/workflow/roadmap/list'){assert.deepEqual(data,{task_id:owner});return clone(remoteStates);}
   if(target==='/api/workflow/roadmap/snapshot'){
    assert.equal(data.task_id,owner);return clone(frozen.get(data.execution_id));
   }
   assert.equal(data.project_id,projectId);
   if(target==='/api/workspace/read'){
    reads.push(data.name);
    const bytes=storage.get(data.name);
    if(!bytes)throw Error('Input file does not exist');
    const base={path:data.name,name:data.name,size:bytes.length,sha256:digest(bytes)};
    if(bytes.includes(0))return {...base,binary:true,text:null};
    const page=bytes.subarray(data.offset,data.offset+256*1024);
    const value={...base,binary:false,text:page.toString('utf8'),offset:data.offset+page.length,truncated:data.offset+page.length<bytes.length};
    return hooks.read?await hooks.read(data,value):value;
   }
   if(target==='/api/workspace/materialize'){
    assert.deepEqual(Object.keys(data).sort(),['content','name','project_id']);
    assert.match(data.name,/^studio-native-parameters\/[a-f0-9]{64}\/[a-f0-9-]{36}\/(?:run|nep|actual-controls)\.in$/);
    assert.equal(data.name.split('/')[1],digest(owner));
    const path=root+'/'+data.name,bytes=Buffer.from(data.content);
    assert(!storage.has(path),'Existing workspace bytes must never be replaced');
    created.push(path);storage.set(path,bytes);
    const value={status:'created',name:data.name,path,sha256:digest(bytes),size:bytes.length};
    return hooks.materialize?await hooks.materialize(value):value;
   }
   assert.fail('Unexpected worker route (especially job, grant or directory): '+target);
 }};
 if(db){
  records.remember({provider,threadId,projectId,name:'Native fixture'});
  if(inherited){
   delete project.authoring_task_id;project.studio_workspace={schema_version:1};
   const assets=[{path:run,sha256:digest(original),size:Buffer.byteLength(original),mode:'copy'},
    {path:cold,sha256:digest(original),size:Buffer.byteLength(original),mode:'copy'}];
   db.put('workspace-index','legacy-index-key',{id:projectId,root,assets,workerBinding:clone(binding)});
   delete task.authoring;
  }
  const base=createWorkflowDraft({records,catalog,worker,workflowContext:{current:()=>selection}},
   {provider,threadId,request:'Native source fixture',workflowVersion:2,planningMode:true});
  if(inherited){assert.equal(base.workspaceChoice,'workspace');delete task.workspaceChoice;}
  const merged={...base,...task,id:base.id};
  owner=activeTask=selection.taskId=merged.id;
  if(!inherited)project.authoring_task_id=owner;
  records.save(merged);
 }
 const register=(store=records,sql=catalog)=>{
  const handlers=new Map();
  registerWorkspaceTaskRoutes({handle:(method,action)=>handlers.set(method,action),records:store,catalog:sql,worker,
   workflowContext:{selectedOwner:()=>({context:clone(selection),revision:selection.serial}),current:()=>({taskId:'not-the-foreground'})},
   agents:{get active(){return activeProvider;},isBusy(p,thread){assert.equal(p,provider);assert.equal(thread,threadId);return busy;}},
   assertNativeParameterEvidence:async(p,{task,projectId,file})=>{
    assert.equal(p,provider);assert.equal(task.id,owner);assert.equal(projectId,project.id);assert.equal(typeof file,'string');
    if(!allow)throw Error('Not shared');await hooks.access?.(file);
   }});
  return {handlers,read:(stepId=null)=>handlers.get(routes.read)({taskId:owner,stepId}),save:value=>handlers.get(routes.save)(value)};
 };
 return {owner,records,catalog,worker,project,calls,reads,created,saved,storage,hooks,register,...register(),
  snapshot:()=>records.read(owner),mutate:f=>{if(!db)f(task);else{const next=records.read(owner);f(next);records.save(next);}},put:(file,text)=>storage.set(file,Buffer.from(text)),
  select:value=>{selection={...selection,...value,serial:selection.serial+1};},provider:value=>{activeProvider=value;},
  deleted:()=>{deleted=true;},bind:value=>{activeTask=value;},busy:value=>{busy=value;},allow:value=>{allow=value;},
  history:value=>{history=value;},remote:value=>{remoteStates=value;},
  freeze(revision,status='running'){
   const snapshot={schema_version:1,task_id:owner,revision:{parameters:revision,deployment:1},
    target:workerKind==='ssh'?{cluster_id:'fixture',conversation:{provider,thread_id:threadId}}:{environment_id:'fixture'}},sha=digest(JSON.stringify(snapshot));
   const id=roadmapExecutionId(owner,sha),state={id,task_id:owner,snapshot_sha256:sha,confirmed_at:100,status};
   frozen.set(id,{snapshot_sha256:sha,snapshot});remoteStates=[state];
   history=[{id,task_id:owner,snapshot_sha256:sha,confirmed_at:100,worker_binding:clone(binding)}];
   return {state,snapshot,history:clone(history)};
  }};
}
const nodeSource=(task,id)=>{
 const step=task.roadmap.steps.find(row=>row.id===id),resourceId=step.inputs.find(row=>row.port==='control').resource;
 const resource=task.roadmap.resources.find(row=>row.id===resourceId);
 return {resourceId,resource,path:resolveRoadmapInput(task.parameters,resource).value};
};
const rows=view=>view.projection.sections.flatMap(section=>section.rows);
const row=(view,id)=>rows(view).find(row=>row.id===id);
const slot=(view,id,key)=>row(view,id).slots.find(row=>row.id===key);
const temperatures=view=>row(view,'temperature').slots;
function edit(view,target,value){
 return {taskId:view.taskId,stepId:view.stepId,parameterRevision:view.parameterRevision,sourceId:view.source.id,
  etag:view.source.etag,bindingKey:target.edit.key,value};
}
function assertDraftOnly(f){
 assert(f.calls.every(call=>['/api/projects','/api/workspace/read','/api/workspace/materialize','/api/workflow/roadmap/list','/api/workflow/roadmap/snapshot'].includes(call.target)));
 assert.equal(f.snapshot().execution,undefined);
 assert.deepEqual(f.snapshot().artifacts,[]);
}

test('source-only native read and exact edit write a new basename-preserving standalone manifest, not a compatibility file or job',async()=>{
 const f=fixture();
 f.mutate(t=>{t.manualInputs={files:{type:'files',value:[...t.parameters.files],approvedValues:[...t.parameters.files]}};});
 const view=await f.read();
 assert.equal(view.status,'ready');assert.equal(view.parameterRevision,7);assert.equal(view.readOnlyReason,null);
 assert.equal(view.source.text,original);assert.equal(view.source.etag,digest(Buffer.from(original)));assert.equal(view.source.size,Buffer.byteLength(original));
 assert.deepEqual(f.reads,[run]);assert.deepEqual(f.saved,[]);assert.deepEqual(f.created,[]);
 assert.deepEqual(temperatures(view).map(row=>row.value),[300,310]);
 assert.equal(row(view,'potential').edit,undefined);assert.equal(temperatures(view)[0].binding,undefined);
 const request=edit(view,temperatures(view)[0],305),saved=await f.save(request),changed=original.replace('300 310','305 310');
 assert.equal(saved.status,'saved');assert.equal(saved.scientificValidation,'not_run');assert.equal(saved.parameterRevision,8);
 assert.match(saved.source.path,/\/run\.in$/);assert.notEqual(saved.source.path,run);
 assert.deepEqual(f.storage.get(saved.source.path),Buffer.from(changed));assert.equal(saved.source.sha256,digest(Buffer.from(changed)));
 assert.deepEqual(f.storage.get(run),Buffer.from(original));assert.equal(f.reads.filter(path=>path===saved.source.path).length,1);
 assert.equal(scientificSpec(f.snapshot()).inputs['run.in'],saved.source.path);assert.equal(f.snapshot().review.status,'not_run');
 assert.deepEqual(f.snapshot().manualInputs.files.approvedValues,[root+'/model.xyz',root+'/nep.txt']);
 const reopened=await f.read();assert.equal(reopened.source.text,changed);assert.equal(reopened.source.etag,saved.source.etag);
 assert.equal((await f.save(request)).status,'stale');
 const savedAgain=await f.save(edit(reopened,temperatures(reopened)[1],315));
 assert.equal(savedAgain.status,'saved');assert.notEqual(savedAgain.source.path,saved.source.path);
 assert.deepEqual(f.storage.get(saved.source.path),Buffer.from(changed));
 assertDraftOnly(f);
});

test('a numeric edit preserves configured sampling component operands and reports shared internal stage scope',async()=>{
 const f=fixture(),input=original.replace('dump_exyz 5','GASMD bias.pt GAScfg.yaml state.txt\r\ndump_exyz 5')+'run 5\r\n';
 f.put(run,input);f.mutate(t=>{t.parameters.engine='gpumd.sampling';});
 const view=await f.read(),module=row(view,'module');
 assert.equal(module.status,'configured');assert.deepEqual(module.slots.map(slot=>slot.value),['bias.pt','GAScfg.yaml','state.txt']);
 assert(module.slots.every(slot=>!slot.edit));
 const temp=temperatures(view)[0];assert.deepEqual(temp.edit.affectedStages,[1,2]);
 const saved=await f.save(edit(view,temp,299));assert.equal(saved.status,'saved');
 assert.equal(f.storage.get(saved.source.path).toString('utf8'),input.replace('300 310','299 310'));
 assertDraftOnly(f);
});

test('NEP manifest and actual control-file field both follow the edited copy, omission is written only when chosen',async()=>{
 const f=fixture();f.mutate(t=>{
  t.parameters={engine:'nep.train',files:[nep,root+'/train.xyz',root+'/test.xyz'],control_file:nep};
  t.steps[0].fields.push(field('control_file','file'));
 });
 const view=await f.read();assert.deepEqual(row(view,'elements').value,['H','O']);
 assert.equal(row(view,'training-index').value,root+'/train.xyz');
 assert.deepEqual(row(view,'training-index').source,{kind:'input',name:'train.xyz',port:'train.xyz',path:root+'/train.xyz'});
 assert.equal(slot(view,'loss-weights','force').status,'omitted');
 assert.deepEqual(f.reads,[nep]);
 const saved=await f.save(edit(view,slot(view,'loss-weights','force'),'0.20'));
 assert.equal(saved.status,'saved');assert.equal(f.snapshot().parameters.control_file,saved.source.path);
 assert.equal(scientificSpec(f.snapshot()).inputs['nep.in'],saved.source.path);
 assert.deepEqual(f.storage.get(saved.source.path),Buffer.from(training+'lambda_f 0.20\r\n'));
 assert.deepEqual(f.storage.get(nep),Buffer.from(training));assertDraftOnly(f);
});

for(const scenario of ['different paths','one original via different resources','shared initial resource','shared manifest resource']){
 test('parallel temperature draft isolates the selected invocation: '+scenario,async()=>{
  const graph=plan({shared:scenario.startsWith('shared'),global:scenario==='shared manifest resource'});
  const f=fixture({graph,workerKind:'ssh'});
  if(scenario==='one original via different resources')f.mutate(t=>{t.parameters.sweep.hot=cold;});
  const before=f.snapshot(),other=nodeSource(before,'hot');
  const view=await f.read('cold');assert.equal(view.status,'ready');assert.equal(view.source.path,nodeSource(before,'cold').path);
  assert.deepEqual(f.reads,[view.source.path]);assert.equal(view.projection.source.port,'control');
  const saved=await f.save(edit(view,temperatures(view)[1],312));
  assert.equal(saved.status,'saved');const after=f.snapshot();
  assert.equal(nodeSource(after,'cold').path,saved.source.path);assert.deepEqual(nodeSource(after,'hot'),other);
  assert.deepEqual(after.roadmap.steps[1],before.roadmap.steps[1]);assert.deepEqual(after.parameters.files,before.parameters.files);
  const group=after.roadmap.display_groups[0];assert.deepEqual(group.members,['cold','hot']);
  assert.equal(group.primary[0].resource_id,nodeSource(after,'cold').resourceId);
  assert.deepEqual(group.primary[1],before.roadmap.display_groups[0].primary[1]);
  assert.deepEqual(f.storage.get(other.path),Buffer.from(scenario==='different paths'?original.replace('300 310','400 410'):original));
  assert.deepEqual(f.storage.get(saved.source.path),Buffer.from(original.replace('300 310','300 312')));
  const a=await f.read('cold'),b=await f.read('hot');assert.equal(temperatures(a)[1].value,312);assert.equal(temperatures(b)[1].value,scenario==='different paths'?410:310);
  assertDraftOnly(f);
 });
}

test('native group targets follow the current authorized member and port through a same-name resource split',async()=>{
 const graph=plan({shared:true});
 const target=(step_id,extra={})=>({kind:'native',label:'Steps',step_id,port:'control',row_id:'run-steps',stage:1,...extra});
 graph.display_groups[0].primary.push(target('cold'),target('hot'),target('cold',{stage:2}),
  target('cold',{row_id:'potential'}),target('cold',{port:'structure'}));
 const f=fixture({graph:validateRoadmap(graph)});
 const project=(receipts=[])=>{
  const task=f.snapshot();
  return projectRoadmapDisplayGroups(task.roadmap,task,{extended:true,native:{taskId:task.id,parameterRevision:task.parameterRevision,
   receipts:new Map(receipts)}})[0].primary;
 };
 const unread=project();assert.deepEqual(f.calls,[]);
 assert.deepEqual(unread.slice(2).map(item=>[item.editable,item.row]),Array(5).fill([false,undefined]));
 f.allow(false);
 const denied=await f.read('cold');assert.equal(denied.status,'denied');
 assert.deepEqual(project([['cold',denied]]),unread);
 f.allow(true);f.busy(true);
 const locked=await f.read('cold');assert.equal(locked.readOnlyReason,'busy');
 assert.equal(project([['cold',locked]])[2].row.value,10);
 assert.equal(project([['cold',locked]])[2].editable,false);
 f.busy(false);
 const coldBefore=await f.read('cold'),hotBefore=await f.read('hot');
 assert.equal(project([['cold',hotBefore]])[2].row,undefined);
 const duplicate=structuredClone(coldBefore),section=duplicate.projection.sections.find(section=>section.rows.some(row=>row.id==='run-steps'));
 section.rows.push(section.rows.find(row=>row.id==='run-steps'));
 assert.deepEqual(project([['cold',duplicate]])[2],unread[2]);
 const foreign={...coldBefore,taskId:'other'};
 assert.deepEqual(project([['cold',foreign]])[2],unread[2]);
 const oldPath=f.snapshot();oldPath.parameters.sweep.cold=hot;
 const mismatched=projectRoadmapDisplayGroups(oldPath.roadmap,oldPath,{extended:true,native:{taskId:oldPath.id,
  parameterRevision:oldPath.parameterRevision,receipts:new Map([['cold',coldBefore]])}})[0].primary[2];
 assert.deepEqual(mismatched,unread[2]);
 const receiptsBefore=structuredClone([coldBefore,hotBefore]);
 const observed=project([['cold',coldBefore],['hot',hotBefore]]);
 assert.deepEqual([coldBefore,hotBefore],receiptsBefore);
 assert.deepEqual(observed.slice(2).map(item=>[item.editable,item.row?.value]),[[true,10],[true,10],[false,undefined],[false,'nep.txt'],[false,undefined]]);
 assert.deepEqual(observed[2].source,unread[2].source);
 assert.equal(observed[2].row.source.port,'control');
 assert.equal(observed[2].row.source.path,cold);
 const wrongMember=await f.save({...edit(coldBefore,observed[2].row,13),stepId:'hot'});
 assert.equal(wrongMember.status,'stale');assert.deepEqual(f.created,[]);
 const saved=await f.save(edit(coldBefore,observed[2].row,13));
 assert.equal(saved.status,'saved');
 const after=f.snapshot();
 assert.deepEqual(after.roadmap.display_groups[0].primary.slice(2),graph.display_groups[0].primary.slice(2));
 assert.notEqual(nodeSource(after,'cold').resourceId,nodeSource(after,'hot').resourceId);
 assert.equal(nodeSource(after,'cold').path,saved.source.path);
 assert.equal(nodeSource(after,'hot').path,cold);
 assert.equal(after.roadmap.display_groups[0].primary[0].resource_id,nodeSource(after,'cold').resourceId);
 assert.deepEqual(after.roadmap.display_groups[0].primary[1],graph.display_groups[0].primary[1]);
 assert.deepEqual(project([['cold',coldBefore],['hot',hotBefore]]).slice(2),unread.slice(2));
 const rebound=project([['cold',await f.read('cold')],['hot',await f.read('hot')]]);
 assert.equal(rebound[2].row.value,13);assert.equal(rebound[2].row.source.path,saved.source.path);
 assert.equal(rebound[3].row.value,10);assert.equal(rebound[3].row.source.path,cold);
 assert.deepEqual(f.storage.get(cold),Buffer.from(original));
 assert.deepEqual(f.storage.get(saved.source.path),Buffer.from(original.replace('run 10','run 13')));
 assertDraftOnly(f);
});

test('a single named graph port can consume a distinct basename; rebinding uses the actual resource field',async()=>{
 const f=fixture({graph:plan()}),custom=root+'/cold/actual-controls.in';
 f.put(custom,original);f.mutate(t=>{t.parameters.sweep.cold=custom;});
 const view=await f.read('cold');assert.equal(view.source.name,'actual-controls.in');assert.equal(view.projection.source.name,'run.in');assert.equal(view.source.path,custom);
 const saved=await f.save(edit(view,temperatures(view)[0],301));
 assert.equal(saved.status,'saved');assert.match(saved.source.path,/\/actual-controls\.in$/);assert.equal(f.snapshot().parameters.sweep.cold,saved.source.path);
 assert.equal(nodeSource(f.snapshot(),'cold').path,saved.source.path);
});

test('unknown/control-port absence, basename conflicts and independently registered implementations are not guessed',async()=>{
 const f=fixture();f.mutate(t=>t.parameters.files.push(cold));
 let view=await f.read();assert.equal(view.status,'ambiguous');assert.equal(view.source,null);assert.equal(row(view,'temperature').reason,'ambiguous');
 assert.deepEqual(f.calls,[]);
 f.mutate(t=>{t.parameters.files=[run];t.steps[0].tool_function={package_id:'third-party',package_version:'a'.repeat(64),function_id:'md'};});
 view=await f.read();assert.equal(view.status,'unsupported');assert.deepEqual(f.calls,[]);
 const remote=fixture();remote.mutate(t=>{t.deployment={config:{inputSource:'remote'}};});
 assert.equal((await remote.read()).status,'unbound');assert.deepEqual(remote.calls,[]);
 const g=fixture({graph:plan()});g.mutate(t=>{t.roadmap.steps[0].inputs[0].port='not-control';});
 assert.equal((await g.read('cold')).status,'unbound');assert.equal((await g.read('unknown')).status,'unbound');assert.deepEqual(g.calls,[]);
 const h=fixture({graph:plan({shared:true,global:true})});
 assert.equal((await h.read()).readOnlyReason,'shared_binding');assert.deepEqual(h.created,[]);
});

test('standalone first-party PyDyn locates only its saved run.py and does not execute or infer the driver',async()=>{
 const f=fixture({workerKind:'ssh'}),driver=root+'/author/run.py',text='# No static declaration receipt\nvalue = unknown_runtime_value()\n';
 f.put(driver,text);f.mutate(t=>{t.parameters={engine:'pydyn.md',files:[driver],dynamics:{temperature_K:300}};});
 const view=await f.read();assert.equal(view.status,'ready');assert.equal(view.readOnlyReason,'no_native_edits');
 assert.equal(view.source.path,driver);assert.equal(view.source.text,text);assert.equal(row(view,'temperature').status,'unknown');
 assert.deepEqual(f.reads,[driver]);assert.deepEqual(f.created,[]);assertDraftOnly(f);
});

test('full paginated UTF-8 must match byte lengths, etag and final hash; partial and binary observations never edit',async()=>{
 const f=fixture(),large=original+'#'+('温度'.repeat(48_000))+'\r\n';
 f.put(run,large);
 assert.equal(Buffer.byteLength(large)>256*1024,true);
 f.hooks.read=(data,value)=>{
  const bytes=f.storage.get(data.name);
  if(data.offset===0&&value.truncated){
   // Same rule as the worker's incremental strict decoder: incomplete final
   // code points are repeated at the start of the next requested byte page.
   let end=value.offset;while((bytes[end]&0xc0)===0x80)end--;
   return {...value,text:bytes.subarray(0,end).toString('utf8'),offset:end};
  }
  return value;
 };
 let view=await f.read();assert.equal(view.status,'ready');assert.equal(view.source.text,large);assert.equal(view.source.sha256,digest(large));assert.deepEqual(f.reads,[run,run]);
 const request=edit(view,temperatures(view)[0],309),goodPage=f.hooks.read;
 f.hooks.read=(data,value)=>data.offset?{...value,sha256:'0'.repeat(64)}:goodPage(data,value);
 assert.equal((await f.save(request)).status,'conflict');assert.deepEqual(f.created,[]);
 f.hooks.read=undefined;f.put(run,'a'.repeat(2*1024*1024+1));
 view=await f.read();assert.equal(view.status,'incomplete');assert.equal(view.source,null);
 f.put(run,Buffer.from([0xff,0]));view=await f.read();assert.equal(view.status,'binary');assert.equal(view.source,null);
 f.put(run,original);f.hooks.read=(_data,value)=>({...value,sha256:'0'.repeat(64)});
 view=await f.read();assert.equal(view.status,'conflict');assert.deepEqual(f.created,[]);
});

test('only current owned scope reaches file reads; offline and old/changed service never remap paths',async()=>{
 const f=fixture({workerKind:'ssh'});
 await assert.rejects(f.handlers.get(routes.read)({taskId:'other-task',stepId:null}),/owner_changed/);
 await assert.rejects(f.handlers.get(routes.read)({taskId:f.owner,stepId:null,path:run}),/Invalid native/);
 f.select({threadId:'other'});await assert.rejects(f.read(),/owner_changed/);
 f.select({threadId:'session-1'});f.provider('deepseek');await assert.rejects(f.read(),/owner_changed/);f.provider('codex');
 f.bind('other');await assert.rejects(f.read(),/owner_changed/);f.bind(f.owner);
 const connected=f.worker.connection;f.worker.connection=null;assert.equal((await f.read()).status,'offline');f.worker.connection=connected;
 f.worker.identity.runtimeId='runtime-b';assert.equal((await f.read()).status,'unverified_service');f.worker.identity.runtimeId='runtime-a';
 f.select({projectId:'other-project'});assert.equal((await f.read()).status,'denied');f.select({projectId});
 assert.deepEqual(f.calls,[]);
 f.project.authoring_task_id='other';assert.equal((await f.read()).status,'denied');f.project.authoring_task_id=f.owner;
 f.allow(false);assert.equal((await f.read()).status,'denied');f.allow(true);
 f.mutate(t=>{t.parameters.files=['/worker/projects/draft-other/inputs/run.in'];});
 assert.equal((await f.read()).status,'denied');assert.deepEqual(f.reads,[]);
 f.mutate(t=>{t.parameters.files=[run];});f.hooks.read=(_data,value)=>({...value,path:'/elsewhere/run.in'});
 assert.equal((await f.read()).status,'redirected');
 f.deleted();await assert.rejects(f.read(),/owner_changed/);assert.deepEqual(f.created,[]);
});

test('explicit external grant is accepted, a directory grant alone or a redirected link is not',async()=>{
 const f=fixture(),source='/data/known/run.in';
 f.put(source,original);f.mutate(t=>{t.parameters.files=[source];});
 f.project.policy.input_roots.push('/data');
 assert.equal((await f.read()).status,'denied');assert.deepEqual(f.reads,[]);
 f.project.policy.input_roots.push(source);
 assert.equal((await f.read()).source.path,source);
 f.mutate(t=>{t.authoring.imports=[{path:source,mode:'link'}];});
 assert.equal((await f.read()).status,'redirected');assert.deepEqual(f.reads,[source]);
});

test('shared workspace grants only this task’s recorded file and cannot open an unattached staging copy',async()=>{
 const f=fixture();
 delete f.project.authoring_task_id;f.project.studio_workspace={schema_version:1};
 f.mutate(t=>{t.workspace={id:projectId,root,assets:[]};});
 assert.equal((await f.read()).status,'denied');assert.deepEqual(f.reads,[]);
 f.mutate(t=>{t.authoring.generatedInputs=[run];});
 const view=await f.read();assert.equal(view.status,'ready');
 f.hooks.materialize=()=>{throw Error('lost reply');};
 assert.equal((await f.save(edit(view,temperatures(view)[0],302))).status,'uncertain');
 assert.equal(f.created.length,1);
 f.mutate(t=>{t.parameters.files=[f.created[0]];});f.reads.length=0;
 assert.equal((await f.read()).status,'denied');assert.deepEqual(f.reads,[]);
});

test('stale revision, step swap, disconnect, source drift, forged or injected edits and duplicate saves do not bind',async()=>{
 const f=fixture({graph:plan({shared:true})}),view=await f.read('cold'),request=edit(view,temperatures(view)[0],310);
 assert.equal((await f.save({...request,stepId:'hot'})).status,'stale');
 assert.equal((await f.save({...request,parameterRevision:6})).status,'stale');
 assert.equal((await f.save({...request,etag:'0'.repeat(64)})).status,'stale');
 await assert.rejects(f.save({...request,name:'run.in'}),/Invalid native/);
 f.select({threadId:'away'});f.select({threadId:'session-1'});assert.equal((await f.save(request)).status,'stale');
 let current=await f.read('cold');f.worker.connectionEpoch++;assert.equal((await f.save(edit(current,temperatures(current)[0],301))).status,'stale');
 current=await f.read('cold');assert.equal((await f.save({...edit(current,temperatures(current)[0],301),bindingKey:'f'.repeat(64)})).status,'read_only');
 current=await f.read('cold');assert.equal((await f.save(edit(current,temperatures(current)[0],'305\ninclude other'))).status,'invalid_value');
 current=await f.read('cold');f.put(cold,original+'# external change\n');assert.equal((await f.save(edit(current,temperatures(current)[0],301))).status,'conflict');
 current=await f.read('cold');f.project.revision++;assert.equal((await f.save(edit(current,temperatures(current)[0],301))).status,'conflict');
 current=await f.read('cold');f.mutate(t=>{t.roadmap.steps[0].label='changed exact invocation';});
 assert.equal((await f.save(edit(current,temperatures(current)[0],301))).status,'stale');
 assert.deepEqual(f.created,[]);assert.deepEqual(f.saved,[]);assertDraftOnly(f);
});

for(const fault of ['lost write receipt','bad readback','owner switch','epoch switch','CAS change','source changes during write','old materialize unavailable']){
 test('staging does not attach after '+fault,async()=>{
  const f=fixture(),before=f.snapshot(),view=await f.read(),request=edit(view,temperatures(view)[0],309);
  f.hooks.materialize=value=>{
   if(fault==='lost write receipt')throw Error('worker response lost');
   if(fault==='old materialize unavailable'){f.storage.delete(value.path);f.created.pop();throw Error('Unknown route');}
   if(fault==='bad readback')f.put(value.path,'tampered bytes');
   if(fault==='owner switch')f.select({threadId:'other'});
   if(fault==='epoch switch')f.worker.connectionEpoch++;
   if(fault==='CAS change')f.mutate(t=>{t.parameterRevision++;});
   if(fault==='source changes during write')f.put(run,original+'# changed while saving\n');
   return value;
  };
  if(['owner switch','epoch switch','CAS change'].includes(fault))await assert.rejects(f.save(request),/owner_changed/);
  else assert.equal((await f.save(request)).status,fault==='source changes during write'?'conflict':fault==='old materialize unavailable'?'materialize_unavailable':'uncertain');
  if(fault==='owner switch')f.select({threadId:'session-1'});
  assert.equal((await f.save(request)).status,'stale');assert.equal(f.created.length,fault==='old materialize unavailable'?0:1);
  assert.deepEqual(f.snapshot().parameters,before.parameters);assert.deepEqual(f.saved,[]);
  const opened=await f.read();assert.equal(opened.source.path,run);assertDraftOnly(f);
 });
}

test('prepared/frozen work, missing graph protocol and declared mirror fields have no inappropriate native edit',async()=>{
 const f=fixture();f.mutate(t=>{t.deployment={prepared:{artifactId:'frozen'}};});
 const frozen=await f.read();assert.equal(frozen.readOnlyReason,'execution_locked');assert.equal(temperatures(frozen)[0].edit,undefined);
 const g=fixture({graph:plan()});g.worker.connection.health.roadmap_execution_schema=undefined;
 assert.equal((await g.read('cold')).readOnlyReason,'execution_lock_unverified');
 g.worker.connection.health.roadmap_execution_schema=1;g.freeze(7);
 assert.equal((await g.read('cold')).readOnlyReason,'execution_locked');
 g.remote([]);g.history([{task_id:g.owner,status:'passed'}]);
 assert.equal((await g.read('cold')).readOnlyReason,'execution_lock_unverified');
 g.history([]);g.mutate(t=>{t.parameters['md-cold'].temperature_K=300;});
 const mirror=await g.read('cold');assert.equal(temperatures(mirror)[0].edit,undefined);assert.ok(row(mirror,'time-step').edit);
 assert.equal(row(mirror,'temperature').reason,'conflict');assert.deepEqual(row(mirror,'temperature').sources,[{kind:'field',key:'md-cold.temperature_K'}]);
 assert.deepEqual(f.created,[]);assert.deepEqual(g.created,[]);
});

test('save shares the main job operation slot and does not retry a different pending edit',async()=>{
 const f=fixture(),view=await f.read();
 f.busy(true);const busyView=await f.read();assert.equal(busyView.status,'ready');
 assert.equal(busyView.source.text,original);assert.equal(busyView.readOnlyReason,'busy');assert(!temperatures(busyView).some(row=>row.edit));
 assert.equal((await f.save(edit(view,temperatures(view)[0],309))).status,'busy');f.busy(false);
 let done;const pending=taskOperation(f.records,f.owner,'roadmap-confirm','running',()=>new Promise(resolve=>{done=resolve;}));
 assert.equal((await f.read()).readOnlyReason,'busy');
 assert.equal((await f.save(edit(view,temperatures(view)[0],309))).status,'busy');done();await pending;
 let enter,release;const entered=new Promise(resolve=>{enter=resolve;}),wait=new Promise(resolve=>{release=resolve;});
 f.hooks.materialize=async value=>{enter();await wait;return value;};
 const first=f.save(edit(view,temperatures(view)[0],309));await entered;
 assert.equal((await f.save(edit(view,temperatures(view)[1],319))).status,'stale');release();
 assert.equal((await first).status,'saved');assert.equal(f.created.length,1);assertDraftOnly(f);
});

test('NEP locates the authorized training and heldout ports independently, without opening dataset bytes',async()=>{
 const f=fixture(),train='/selected/dataset/train.xyz',heldout='/heldout/monitoring/test.xyz',hidden='/not-shared/foreign/train.xyz';
 f.project.policy.input_roots.push(train,heldout,hidden);
 f.mutate(t=>{t.parameters={engine:'nep.train',files:[nep,train,heldout],train_file:train};t.steps[0].fields.push(field('train_file','file'));});
 f.hooks.access=file=>{if(file===hidden)throw Error('Private path');};
 const view=await f.read();
 for(const [id,path,port] of [['training-index',train,'train.xyz'],['monitoring-index',heldout,'test.xyz']]){
  assert.equal(row(view,id).value,path);assert.equal(row(view,id).source.port,port);assert.equal(row(view,id).source.path,path);
 }
 f.mutate(t=>{t.parameters.files.push(hidden);t.parameters.train_file=hidden;});
 const ambiguous=await f.read();
 assert.equal(row(ambiguous,'training-index').status,'unknown');assert.equal(row(ambiguous,'training-index').reason,'ambiguous');
 assert.equal(row(ambiguous,'training-index').source.path,train);
 assert(!JSON.stringify(ambiguous).includes(hidden));
 f.project.policy.input_roots=f.project.policy.input_roots.filter(path=>path!==heldout);
 const denied=await f.read();assert.equal(row(denied,'monitoring-index').status,'unknown');assert(!JSON.stringify(denied).includes(heldout));
 assert.deepEqual(f.reads,[nep,nep,nep]);assert.deepEqual(f.created,[]);
});

function tempCatalog(t){
 const root=mkdtempSync(join(tmpdir(),'native-parameters-cas-')),connections=[];
 t.after(()=>{for(const db of connections)db.db.close();rmSync(root,{recursive:true,force:true});});
 return ()=>{const db=new Catalog(root);connections.push(db);return db;};
}

for(const workerKind of ['wsl','ssh'])test('inherited '+workerKind+' workspace keeps ordinary present_task after native save and reads legacy receipts',async t=>{
 const open=tempCatalog(t),db=open(),f=fixture({graph:plan({shared:true}),workerKind,db,inherited:true}),before=f.snapshot();
 const scope={sessionId:'selected',provider:before.provider,threadId:before.threadId,taskId:f.owner};
 const canPresent=records=>createConversationDraftTool({records,assertScope:()=>records.read(f.owner)})
  .list(scope)?.tools.some(tool=>tool.name==='present_task');
 assert.equal(canPresent(f.records),true);assert.equal(before.authoring,undefined);
 const first=await f.read('cold');assert.equal(first.status,'ready');
 const request=edit(first,temperatures(first)[0],305),saved=await f.save(request);
 assert.equal(saved.status,'saved');assert.equal((await f.save(request)).status,'stale');
 const reopened=new TaskRecords(open(),()=>{}),next=reopened.read(f.owner);
 assert.equal(canPresent(reopened),true);assert.equal(next.authoring,undefined);
 reopened.prepareTurnState(scope.provider,{threadId:scope.threadId,studioTaskId:f.owner,planningMode:true,input:[]});
 const presenter=createConversationDraftTool({records:reopened,assertScope:()=>reopened.read(f.owner)});
 const presented=presenter.call({task_id:f.owner,name:'Reopened editable workflow',steps:next.steps,parameters:next.parameters,
  missing_fields:next.missingFields,roadmap:next.roadmap},scope);
 assert.equal(presented.status,'draft');assert.equal(nodeSource(reopened.read(f.owner),'cold').path,saved.source.path);
 assert.deepEqual(next.workspace,before.workspace);assert.deepEqual(next.nativeParameterCopies,[{
  id:saved.source.id,path:saved.source.path,sha256:saved.source.sha256,size:saved.source.size,
 }]);
 assert.deepEqual(nodeSource(next,'hot'),nodeSource(before,'hot'));assert.deepEqual(f.storage.get(cold),Buffer.from(original));
 assert.deepEqual(next.artifacts,before.artifacts);assert.equal(next.execution,undefined);
 // Emulate an already persisted receipt-only authoring object from the prior build.
 f.mutate(t=>{t.authoring={nativeParameterCopies:t.nativeParameterCopies};delete t.nativeParameterCopies;});
 const legacy=await f.read('cold');assert.equal(legacy.source.text,original.replace('300 310','305 310'));
 const good=f.storage.get(saved.source.path);f.put(saved.source.path,'stale');assert.equal((await f.read('cold')).status,'conflict');
 f.put(saved.source.path,good);
 assert.equal((await f.save(edit(legacy,temperatures(legacy)[1],312))).status,'saved');
 assert.equal(canPresent(reopened),true);assert.equal(f.snapshot().authoring,undefined);
 const current=f.snapshot(),otherOwner=current.nativeParameterCopies[0].path.replace(digest(f.owner),digest('other-owner'));
 f.mutate(t=>{const {resource}=nodeSource(t,'cold');assert(resource.field.startsWith('native_input_copies.'));
  t.parameters.native_input_copies[resource.field.split('.').at(-1)]=otherOwner;t.nativeParameterCopies[0].path=otherOwner;});
 const readCount=f.reads.length;assert.equal((await f.read('cold')).status,'denied');assert.equal(f.reads.length,readCount);
});

test('two SQLite connections cannot commit from the same draft row; observation follows durable publication',async t=>{
 const open=tempCatalog(t),db=open(),competing=open(),f=fixture({db});
 const other=new TaskRecords(competing,()=>{}),port=f.register(other,competing),request=await f.read(),alternate=await port.read();
 let ready,release;const staged=new Promise(resolve=>{ready=resolve;}),resume=new Promise(resolve=>{release=resolve;});
 f.hooks.materialize=async value=>{if(f.created.length===1){ready();await resume;}return value;};
 const slow=f.save(edit(request,temperatures(request)[0],306));await staged;
 try{
  const winner=await port.save(edit(alternate,temperatures(alternate)[1],315));assert.equal(winner.status,'saved');
  assert.equal(db.get('agent-task',f.owner).parameters.files[0],winner.source.path);
 }finally{release();}
 await assert.rejects(slow,/owner_changed/);
 assert.equal(f.snapshot().parameterRevision,8);assert.equal(f.snapshot().parameters.files[0],f.created[1]);
 f.hooks.published=event=>{
  assert.equal(db.db.isTransaction,false);
  assert.deepEqual(other.read(f.owner),event.params.task);
 };
 const fresh=await f.read();assert.equal((await f.save(edit(fresh,temperatures(fresh)[0],311))).status,'saved');
 assert.equal(f.snapshot().parameterRevision,9);
});

test('native commit rechecks a same-revision whole-row mutation and owner inside BEGIN IMMEDIATE',async t=>{
 const open=tempCatalog(t),primary=open(),competing=open(),events=[],f=fixture({db:primary,events});
 const transaction=primary.transaction.bind(primary);
 for(const change of ['row','owner']){
  const view=await f.read(),before=events.length;
  primary.transaction=work=>{
   primary.transaction=transaction;
   const task=competing.get('agent-task',f.owner);
   if(change==='row')competing.put('agent-task',f.owner,{...task,request:'Another writer saved the same revision'});
   else{
    const id=task.provider+':'+task.threadId;
    competing.put('agent-task','other-task',{id:'other-task',provider:task.provider,threadId:task.threadId});
    competing.put('conversation',id,{...competing.get('conversation',id),taskId:'other-task'});
   }
   return transaction(work);
  };
  await assert.rejects(f.save(edit(view,temperatures(view)[0],309)),/owner_changed/);
  assert.equal(events.length,before);assert.equal(f.snapshot().parameterRevision,7);assert.equal(f.snapshot().parameters.files[0],run);
 }
 assert.equal(f.snapshot().request,'Another writer saved the same revision');
});

test('ambiguous semantic group member using the same resource at two ports is read-only before materialize',async()=>{
 const graph=plan({shared:true});graph.steps[0].inputs.find(port=>port.port==='potential').resource='cold-control';
 const f=fixture({graph:validateRoadmap(graph)}),before=f.snapshot(),view=await f.read('cold');
 assert.equal(view.status,'ready');assert.equal(view.readOnlyReason,'shared_binding');assert(!temperatures(view).some(slot=>slot.edit));
 const editable=await f.read('hot');
 assert.equal((await f.save({...edit(editable,temperatures(editable)[0],304),stepId:'cold'})).status,'stale');
 assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.created,[]);
});

test('unique per-invocation scalar mirrors update the actual thermostat endpoints and timestep with the copy',async()=>{
 const f=fixture({graph:plan({shared:true})});f.put(cold,original.replace('300 310','300 300'));
 f.mutate(t=>{t.parameters['md-cold']={temperature:300,time_step_fs:1};t.steps.push({id:'cold',title:'Cold MD invocation',fields:[
  {...field('md-cold.temperature','number'),unit:'K'},{...field('md-cold.time_step_fs','number'),unit:'fs'},
 ]});});
 const before=f.snapshot(),view=await f.read('cold'),temperature=row(view,'temperature');
 assert(temperature.edit);assert(!temperature.slots.some(slot=>slot.edit));
 assert.deepEqual(temperature.sources,[{kind:'field',key:'md-cold.temperature'}]);
 const first=await f.save(edit(view,temperature,305));assert.equal(first.status,'saved');
 assert.equal(f.snapshot().parameters['md-cold'].temperature,305);
 assert.equal(f.storage.get(first.source.path).toString(),original.replace('300 310','305 305'));
 const reopened=await f.read('cold'),dt=row(reopened,'time-step');assert(dt.edit);
 const second=await f.save(edit(reopened,dt,2));assert.equal(second.status,'saved');
 assert.equal(f.snapshot().parameters['md-cold'].time_step_fs,2);
 assert.equal(f.storage.get(second.source.path).toString(),original.replace('300 310','305 305').replace('time_step   1','time_step   2'));
 assert.deepEqual(nodeSource(f.snapshot(),'hot'),nodeSource(before,'hot'));
 assert.deepEqual(f.storage.get(cold),Buffer.from(original.replace('300 310','300 300')));assertDraftOnly(f);
});

test('source-backed standard NPT and MTTK scalar mirrors write exactly both thermostat operands in one member copy',async()=>{
 for(const [clause,edited] of [
  ['npt_ber  275 275 100 12 2 250','npt_ber  278 278 100 12 2 250'],
  ['nvt_mttk tperiod 100 temp  275\t275','nvt_mttk tperiod 100 temp  278\t278'],
  ['npt_mttk x -1 0 y 2 3 pperiod 250 temp  275\t275','npt_mttk x -1 0 y 2 3 pperiod 250 temp  278\t278'],
  ['npt_mttk temp  275\t275 iso 0 0 x 1 2 x 2 3','npt_mttk temp  278\t278 iso 0 0 x 1 2 x 2 3'],
 ]){
  const f=fixture({graph:plan({shared:true})}),input=original.replace('nvt_nhc  300 310 100',clause);
  f.put(cold,input);f.mutate(t=>{
   t.parameters['md-cold']={md:{temperature_K:275}};
   t.parameters['md-hot']={md:{temperature_K:410}};
   t.steps.push({id:'cold',title:'Cold MD invocation',fields:[{...field('md-cold.md.temperature_K','number'),unit:'K'}]});
  });
  const before=f.snapshot(),view=await f.read('cold'),target=row(view,'temperature');
  assert.deepEqual(target.value,[275,275],clause);assert(target.edit,clause);assert(!target.slots.some(slot=>slot.edit));
  const saved=await f.save(edit(view,target,278));assert.equal(saved.status,'saved',clause);
  const next=f.snapshot(),after=await f.read('cold');
  assert.deepEqual(next.parameters['md-cold'],{md:{temperature_K:278}});
  assert.deepEqual(row(after,'temperature').value,[278,278]);assert(row(after,'temperature').edit);
  assert.equal(nodeSource(next,'cold').path,saved.source.path);assert.notEqual(saved.source.path,cold);
  assert.equal(after.source.text,input.replace(clause,edited));
  assert.deepEqual(f.storage.get(cold),Buffer.from(input));
  assert.deepEqual(nodeSource(next,'hot'),nodeSource(before,'hot'));
  assert.deepEqual(next.parameters['md-hot'],before.parameters['md-hot']);assertDraftOnly(f);
 }
});

test('a locally readable thermostat cannot synchronize a conflicting scalar or an unproven MD source',async()=>{
 const npt='npt_mttk temp 275 275 iso 0 0';
 for(const [clause,tail,temperature] of [
  [npt,'',260], [npt.replace('275 275','275 280'),'',275],
  [npt+' temp 275 275','',275], ['npt_mttk temp 275 275 tensor 1 2','',275],
  ['nvt_mttk temp 275 275 iso 0 0','',275], ['nph_mttk iso 0 0','',275], ['nve','',275],
  [npt,'ensemble nvt_mttk temp 275 275\r\nrun 5\r\n',275], [npt,'attached-marker',275],
 ]){
  const f=fixture({graph:plan()});
  let input=original.replace('nvt_nhc  300 310 100',clause);
  input=tail==='attached-marker'?input.replace('potential nep.txt','potential nep.txt#suffix'):input+tail;
  f.put(cold,input);f.mutate(t=>{t.parameters['md-cold']={temperature};});
  const view=await f.read('cold');
  for(const item of rows(view).filter(row=>row.id==='temperature')){
   assert.equal(item.reason,'conflict',clause);assert(!item.edit&&!item.slots?.some(slot=>slot.edit),clause);
   assert(item.sources.some(source=>source.key==='md-cold.temperature'));
  }
  assert.deepEqual(f.created,[]);assertDraftOnly(f);
 }
});

test('distinct stage time-step mirrors and NPT thermostat mismatches list both sources without one-sided edits',async()=>{
 const f=fixture({graph:plan()});
 const input=original.replace('ensemble\tnvt_nhc  300 310 100','ensemble npt_ber 300 300 100 1 2 100')+'time_step 1\r\nrun 5\r\n';
 // Both stages inherit 300 K; 295 K is a real scalar mismatch. The two equal
 // dt operands have different byte ranges and no single mirrored edit target.
 f.put(cold,input);f.mutate(t=>Object.assign(t.parameters['md-cold'],{temperature:295,time_step_fs:1}));
 const before=f.snapshot(),view=await f.read('cold');
 for(const [id,key] of [['temperature','temperature'],['time-step','time_step_fs']]){
  const items=rows(view).filter(row=>row.id===id);assert.deepEqual(items.map(item=>item.stage),[1,2]);
  assert.equal(new Set(items.map(item=>item.source.line)).size,id==='temperature'?1:2);
  for(const item of items){assert.equal(item.reason,'conflict');assert.equal(item.source.path,cold);
   assert(item.sources.some(source=>source.key==='md-cold.'+key));assert(!item.edit&&!item.slots?.some(slot=>slot.edit));}
 }
 const pressure=row(view,'pressure').slots[0];assert(pressure.edit,'An NPT pressure operand is independent of thermostat and time-step mirrors');
 assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.created,[]);assert.deepEqual(f.storage.get(cold),Buffer.from(input));
 const saved=await f.save(edit(view,pressure,1.5));assert.equal(saved.status,'saved');
 const after=await f.read('cold');assert.equal(after.source.text,input.replace('100 1 2 100','100 1.5 2 100'));
 assert.deepEqual(f.snapshot().parameters['md-cold'],before.parameters['md-cold']);
 assert.deepEqual(f.storage.get(cold),Buffer.from(input));assertDraftOnly(f);
});

test('one NPT thermostat inherited by two stages edits both endpoints and only its own invocation scalar',async()=>{
 const f=fixture({graph:plan({shared:true})});
 const input=original.replace('ensemble\tnvt_nhc  300 310 100','ensemble npt_ber 300 300 100 1 2 100')+'run 5\r\n';
 f.put(cold,input);f.mutate(t=>{
  t.parameters['md-cold']={temperature:300,time_step_fs:1};t.parameters['md-hot']={temperature:300};
  for(const step of ['cold','hot'])t.steps.push({id:step,title:step,fields:[{...field('md-'+step+'.temperature','number'),unit:'K'}]});
 });
 const before=f.snapshot(),view=await f.read('cold');
 const targets=rows(view).filter(item=>item.id==='temperature');assert.deepEqual(targets.map(item=>item.stage),[1,2]);
 for(const item of targets){
  assert.deepEqual(item.value,[300,300]);assert.deepEqual(item.edit?.affectedStages,[1,2]);
  assert(item.sources.some(source=>source.key==='md-cold.temperature'));assert(!item.slots.some(slot=>slot.edit));
 }
 const saved=await f.save(edit(view,targets[1],305));assert.equal(saved.status,'saved');
 const next=f.snapshot(),reopened=await f.read('cold'),edited=input.replace('300 300','305 305');
 assert.equal(next.parameterRevision,before.parameterRevision+1);
 assert.equal(reopened.source.path,saved.source.path);assert.equal(nodeSource(next,'cold').path,saved.source.path);
 assert.deepEqual(f.storage.get(saved.source.path),Buffer.from(edited));assert.equal(reopened.source.text,edited);
 assert.deepEqual(rows(reopened).filter(item=>item.id==='temperature').map(item=>[item.stage,item.value,item.edit?.affectedStages]),
  [[1,[305,305],[1,2]],[2,[305,305],[1,2]]]);
 assert.deepEqual(next.parameters['md-cold'],{temperature:305,time_step_fs:1});
 assert.deepEqual(next.parameters['md-hot'],before.parameters['md-hot']);assert.deepEqual(nodeSource(next,'hot'),nodeSource(before,'hot'));
 const sibling=await f.read('hot');assert.equal(sibling.source.text,input);
 assert.deepEqual(rows(sibling).filter(item=>item.id==='temperature').map(item=>item.value),[[300,300],[300,300]]);
 assert.deepEqual(f.storage.get(cold),Buffer.from(input));assertDraftOnly(f);
});

test('a later draft can edit beside an older running snapshot but not an unresolved dispatch or wrong source',async()=>{
 const f=fixture({graph:plan(),workerKind:'ssh'}),prior=f.freeze(7),before=await f.read('cold');
 assert.equal(before.readOnlyReason,'execution_locked');assert.equal(before.status,'ready');
 f.mutate(t=>{t.parameterRevision=8;});
 const view=await f.read('cold');assert.equal(view.readOnlyReason,null);
 const request=edit(view,temperatures(view)[0],302);
 f.catalog.put('roadmap-submission-attempt','pending',{taskId:f.owner,status:'unknown'});
 assert.equal((await f.save(request)).status,'read_only');assert.deepEqual(f.created,[]);
 f.catalog.put('roadmap-submission-attempt','pending',{taskId:'other',status:'unknown'});
 f.history([{...prior.history[0],worker_binding:{...prior.history[0].worker_binding,runtimeId:'wrong'}}]);
 assert.equal((await f.read('cold')).readOnlyReason,'execution_lock_unverified');
 f.history(prior.history);
 const editable=await f.read('cold');assert.equal((await f.save(edit(editable,temperatures(editable)[0],302))).status,'saved');
 assert.deepEqual(f.catalog.roadmapExecutionsForTask(f.owner),prior.history);
 assert.deepEqual(f.storage.get(cold),Buffer.from(original));assertDraftOnly(f);
});

test('an older prepared run binds its own receipt and does not permanently lock a newer independent draft',async()=>{
 const f=fixture();f.mutate(t=>{
  t.artifacts=[{kind:'run',id:'old',preparedRevision:7,projectId:'frozen-project'}];
  t.deployment={revision:2,prepared:{artifactId:'old',parameterRevision:7,deploymentRevision:2,projectId:'frozen-project'},
   request:{id:'old-request',parameterRevision:7,deploymentRevision:2,projectId:'frozen-project'}};
  t.execution={phase:'confirmed',status:'running',artifactId:'old',artifactKind:'run',parameterRevision:7};
 });
 assert.equal((await f.read()).readOnlyReason,'execution_locked');
 f.mutate(t=>{t.parameterRevision=8;});
 const before=f.snapshot(),view=await f.read();assert.equal(view.readOnlyReason,null);
 assert.equal((await f.save(edit(view,temperatures(view)[0],307))).status,'saved');
 for(const key of ['execution','artifacts','deployment'])assert.deepEqual(f.snapshot()[key],before[key]);
});

test('immutable native GPUMD group resolves exact control binding; resource-only NEP, PyDyn and sampling ports are not guessed',async()=>{
 const f=fixture({graph:plan()}),pkg='fixture-native',pv='a'.repeat(64),fn='md';
 const inputs=[['run-in','gpumd.control'],['model-xyz','extxyz'],['potential','potential']].map(([id,format])=>({id,type:'file',format}));
 f.catalog.put('tool-package',pkg,{schema_version:1,package_version:'b'.repeat(64)});
 f.catalog.put('tool-package-version',digest(pkg+'\0'+pv),{schema_version:1,package_id:pkg,package_version:pv,immutable:true,
  manifest:{id:pkg,functions:[{id:fn,engine:'gpumd.md',operation:{command:['{executable:gpumd}']},inputs,outputs:[{id:'dump-xyz',type:'file',format:'extxyz'}]}]}});
 const definition={id:'native-md',steps:['cold','hot'].map(id=>({id,tool_id:pkg,package_version:pv,function_id:fn,
  inputs:{'run-in':{input_id:id+'-control'},'model-xyz':{input_id:'model'},potential:{input_id:'model-potential'}}}))};
 const definition_text=JSON.stringify(definition),version=digest(toolGroupIdentityText(definition_text));
 f.catalog.put('tool-group',definition.id,{schema_version:1,id:definition.id,version:'c'.repeat(64)});
 f.catalog.put('tool-group-version',digest(definition.id+'\0'+version),{schema_version:1,group_id:definition.id,group_version:version,definition,definition_text,
  compiled:{steps:definition.steps.map(step=>({...step,parameters:{}}))}});
 f.mutate(t=>{t.roadmap.tool_group={id:definition.id,version};});
 const view=await f.read('cold');assert.equal(view.status,'ready');assert.equal(view.projection.source.port,'control');
 assert.equal(view.projection.source.resourceId,'cold-control');assert.equal(view.source.path,cold);
 for(const engine of ['nep.train','pydyn.md','gpumd.sampling']){
  f.mutate(t=>{t.roadmap.steps[0].tool=engine;});
  const unsupported=await f.read('cold');assert.equal(unsupported.status,'unsupported');assert.equal(unsupported.source,null);
 }
 assert.deepEqual(f.reads,[cold]);assert.deepEqual(f.created,[]);
});

test('preload exposes only the two typed native parameter channels; MCP and generic worker ports do not acquire them',async()=>{
 const {SCIENTIFIC_TOOL_ACCESS}=await import('../../agent/tools/private-cv-access.mjs');
 const exposed={},sent=[];
 const source=readFileSync(new URL('../../desktop/preload.cjs',import.meta.url),'utf8');
 runInNewContext(source,{require(name){assert.equal(name,'electron');return {
  contextBridge:{exposeInMainWorld:(key,value)=>{exposed[key]=value;}},ipcRenderer:{invoke:(method,data)=>{sent.push({method,data});return Promise.resolve({value:true});},on(){},send(){}},
 };},window:{addEventListener(){}},document:{addEventListener(){}}});
 for(const route of Object.values(routes)){
  await exposed.studio.invoke(route,{taskId:'owned',stepId:null});
  assert(!Object.hasOwn(SCIENTIFIC_TOOL_ACCESS,route));assert.throws(()=>assertRpc(route),/Unsupported Codex/);
 }
 assert.deepEqual(sent.map(row=>row.method),Object.values(routes).map(route=>'studio:'+route));
 assert.throws(()=>assertRendererWorkerRoute('POST','/api/workspace/materialize'),/main-owned/);
 await assert.rejects(exposed.studio.invoke('task.nativeParameters.writeFile',{}),/Unsupported method/);
});

test('production sender guard rejects the two channels from another window or a child frame',async()=>{
 const f=fixture(),handlers=new Map(),source=readFileSync(new URL('../../desktop/main.mjs',import.meta.url),'utf8');
 const trusted=source.slice(source.indexOf('function trusted(event)'),source.indexOf('// Private preload channel'));
 const handle=source.split('\n').find(line=>line.startsWith('function handle(name, fn)'));
 const registration=runInNewContext(trusted+'\n'+handle+'\nhandle',{
  ipcMain:{handle:(key,fn)=>handlers.set(key,fn)},shuttingDown:false,
  window:{isDestroyed:()=>false,webContents:{id:7,isDestroyed:()=>false,getURL:()=> 'file:///studio/index.html'}},
 });
 for(const route of Object.values(routes))registration(route,f.handlers.get(route));
 const frame={parent:null,url:'file:///studio/index.html'},user={id:7,isDestroyed:()=>false};
 for(const route of Object.values(routes)){
  const invoke=handlers.get('studio:'+route);
  await assert.rejects(invoke({sender:{...user,id:8},senderFrame:frame},{taskId:f.owner,stepId:null}),/Untrusted IPC sender/);
  await assert.rejects(invoke({sender:user,senderFrame:{...frame,parent:{}}},{taskId:f.owner,stepId:null}),/Untrusted IPC sender/);
 }
 assert.deepEqual(f.calls,[]);
 assert.equal((await handlers.get('studio:'+routes.read)({sender:user,senderFrame:frame},{taskId:f.owner,stepId:null})).status,'ready');
});
