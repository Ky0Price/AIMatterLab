import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import {registerWorkspaceTaskRoutes} from "../../backend/main/workspace/routes.mjs";
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {createRoadmapAttempts,roadmapExecutionId,roadmapIntentId} from '../../backend/main/workspace/roadmap-attempts.mjs';
import {TaskRecords} from "../../agent/sessions/task-records.mjs";
import {snapshotIdentity} from "../../contracts/compute/deployment.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';


function mainRoutes({records,catalog,worker,workflowContext={current:()=>({})},agents={},selectedResource=()=>null,dialog={showOpenDialog:async()=>({canceled:true})}}){
  const handlers=new Map(),source=fs.readFileSync(new URL("../../desktop/main.mjs",import.meta.url),'utf8');
  const parsed=ts.createSourceFile('main.mjs',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  const declarations=parsed.statements.filter(node=>ts.isFunctionDeclaration(node)&&['trusted','handle'].includes(node.name?.text)).map(node=>node.getText(parsed));
  const registrations=[];
  function visit(node){if(ts.isCallExpression(node)&&node.expression.getText(parsed)==='registerWorkspaceTaskRoutes')registrations.push(node.getText(parsed));ts.forEachChild(node,visit);}
  visit(parsed);assert.equal(declarations.length,2);assert.equal(registrations.length,1);
  const nativeWindow=id=>({isDestroyed:()=>false,webContents:{id,isDestroyed:()=>false,getURL:()=> 'file:///studio/index.html'}});
  const context={
    registerWorkspaceTaskRoutes,taskRecords:records,catalog,worker,workflowContext,agents,dialog,authoringAuthorization:null,toolGroups:null,toolPackages:null,
    ipcMain:{handle:(name,handler)=>{assert(!handlers.has(name),'Duplicate route '+name);handlers.set(name,handler);}},
    window:nativeWindow(7),shuttingDown:false,settings:{distribution:'Global',workerRoot:'/global',workerPort:9999},
    authorizeWorkflowBilling:async()=>assert.fail('Unexpected paid queue authorization'),
    localReview:undefined,assertIdleAgent:()=>{},emit:()=>{},
    computeResource:{peek:selectedResource},
  };
  // Execute the production composition call, including its live dependency closures.
  vm.runInNewContext(declarations.join('\n')+'\n'+registrations[0],context);
  return {context,handlers,nativeWindow,bridge:{shutdown:()=>{context.shuttingDown=true;}},invoke:(name,value,changed={})=>{
    const event={sender:{id:context.window.webContents.id,isDestroyed:()=>false},senderFrame:{parent:null,url:context.window.webContents.getURL()}};
    return handlers.get('studio:'+name)({...event,...changed},value);
  }};
}

function fixture({workspaceIdentity={distribution:'Original',root:'/original'},taskVersion=2}={}){
  const calls=[],saved=[],identity={distribution:'Original',root:'/original'};
  const records={
    create:value=>({id:'flow',workflowVersion:taskVersion,projectId:value.projectId}),
    save:value=>{saved.push(structuredClone(value));return value;},
    read:id=>({id,name:'Existing workflow'}),edit:value=>{calls.push(['edit',value]);return value;},
    linkRun:(taskId,run,expected)=>{calls.push(['link',taskId,run,expected]);return {taskId,run};},
  };
  const catalog={list:kind=>kind==='workspace-index'?[{id:'project',root:'/inputs',workerBinding:workspaceIdentity}]:[{id:'existing'}],put:()=>{throw Error('Unexpected catalog write');}};
  const worker={identity,request:async(method,target,data)=>{calls.push(['request',method,target,data]);return {id:data.run_id,status:'unknown',...target==='/api/cluster/status'?{kind:'cluster-run'}:{}};}};
  return {calls,saved,...mainRoutes({records,catalog,worker})};
}

function workflowFixture(persistentCatalog){
  const data=new Map(),calls=[],events=[];
  const catalog=persistentCatalog??{get:(kind,id)=>structuredClone(data.get(kind+':'+id)),put:(kind,id,value)=>{data.set(kind+':'+id,structuredClone(value));return value;},list:kind=>[...data.entries()].filter(([key])=>key.startsWith(kind+':')).map(([,value])=>structuredClone(value))};
  const records=new TaskRecords(catalog,event=>events.push(event));
  const task=records.create({provider:'codex',threadId:'thread',planningMode:true,workflowVersion:2,request:'Synthetic route fixture'});
  const binding={distribution:'Original',root:'/original',port:8888};
  task.workspaceChoice='workspace';task.workspace={id:'workspace',root:'/original/inputs',workerBinding:binding,assets:[]};task.parameters={engine:'pygas.build',files:[]};records.save(task);
  const worker={connection:{health:{root:binding.root}},identity:{distribution:binding.distribution,root:binding.root},connectionTarget:{port:binding.port},connectionEpoch:1,request:async(method,target,value)=>{calls.push({method,target,value});throw Error('Unexpected worker request '+target);}};
  const owner={serial:1,provider:task.provider,threadId:task.threadId,taskId:task.id};
  const workflowContext={current:()=>owner,revision:()=>owner.serial,begin:()=>owner,assert:()=>{},synchronize:async(_ticket,select)=>select(task.provider,{})};
  const harness=mainRoutes({records,catalog,worker,workflowContext,agents:{active:'codex',selectContext:async()=>{}}});
  return {...harness,records,task,worker,calls,events};
}

const sharedWorkspaceId='workspace-shared-source';
const sharedWorkerRoot='/fixture/data';
const sshWorkspaceIdentity={kind:'ssh',version:3,profileId:'original-profile',profileVersion:1,
  hostIdentity:{hostname:'host.fixture',uid:1000,machineId:'fixture-machine'},root:sharedWorkerRoot,
  runtime:`${sharedWorkerRoot}/runtimes/01234567890123456789`,runtimeId:'01234567890123456789',connectionId:'login-original'};

function workspaceSource(identity,title,port=8767){
  const workspace={id:sharedWorkspaceId,name:title,root:`${sharedWorkerRoot}/projects/${sharedWorkspaceId}/inputs`,directories:['reports'],asset_mode:'copy',assets:[]};
  const health={root:identity.root,...identity.kind==='ssh'?{ssh_service:true,hostIdentity:identity.hostIdentity,runtime:identity.runtime}:{}};
  const worker={identity,connection:{health},connectionEpoch:1,connectionTarget:{port},async request(method,route,body){
    assert.equal(method,'POST');assert.equal(body.project_id,workspace.id);
    if(route==='/api/studio-workspace/read')return structuredClone(workspace);
    if(route==='/api/authoring/context')return {project:{id:workspace.id,authoring_only:true},input_root:workspace.root,environment_id:'fixture-python',imports:[]};
    throw Error('Unexpected workspace route '+route);
  }};
  return {worker,workspace};
}

function openWorkspaceRoutes(catalog,worker){
  const records=new TaskRecords(catalog,()=>{});
  let current;
  const workflowContext={current:()=>current,begin:()=>current,synchronize:async(_ticket,select)=>select('codex',{})};
  const routes=mainRoutes({records,catalog,worker,workflowContext,agents:{active:'codex',selectContext:async()=>{}}});
  return {records,...routes,useTask(task){current={serial:1,taskId:task.id,provider:task.provider,threadId:task.threadId};}};
}

async function createWorkspaceDraft(desktop,threadId,newWorkflow=false){
  return desktop.invoke('task.create',{provider:'codex',threadId,newWorkflow,planningMode:true,workflowVersion:2,request:'Registered test workspace'});
}

test('pending draft project recovery uses the current SSH service, retains inputs, and commits only a confirmed target',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-draft-recovery-'));
 const catalog=new Catalog(directory);
 t.after(()=>{catalog.db.close();fs.rmSync(directory,{recursive:true,force:true});});
 const records=new TaskRecords(catalog,()=>{});
 const task=records.create({provider:'codex',threadId:'thread',planningMode:true,workflowVersion:2,request:'HotPP training draft'});
 const oldProject={id:'old-draft',name:'Old draft',authoring_only:true,authoring_task_id:task.id};
 const target={id:'draft-target',name:'Draft target',authoring_only:true,studio_workspace:{asset_mode:'copy'},policy:{clusters:[]}};
 Object.assign(task,{projectId:oldProject.id,workspaceChoice:'pending',parameters:{engine:'hotpp.training',files:['/inputs/train.xyz'],epochs:8}});
 records.save(task);
 records.bindProject(task.provider,task.threadId,task.projectId);
 catalog.put('workspace-index','old',{id:oldProject.id,workerBinding:{...sshWorkspaceIdentity,profileId:'A',root:'/data-A'}});
 const identity={...sshWorkspaceIdentity,profileId:'B',root:'/data-B',connectionId:'login-B'};
 const selection={serial:1,taskId:task.id,provider:task.provider,threadId:task.threadId};
 const resource={kind:'ssh-connection',profileId:'B',profileVersion:1,connectionId:'login-B'};
 let projects=[oldProject,target],missingInput=false,offline=false,switchDuringRead=false;
 const calls=[];
 const worker={identity,connectionEpoch:1,connection:{health:{root:identity.root,ssh_service:true,hostIdentity:identity.hostIdentity,runtime:identity.runtime}},
  async request(method,route,body){
   calls.push(route);
   if(offline)throw Error('service unavailable');
   if(route==='/api/projects')return projects;
   if(route==='/api/workspace/read'){
    assert.equal(body.name,'/inputs/train.xyz');
    if(switchDuringRead)this.connectionEpoch++;
    if(missingInput)throw Error('Input file does not exist');
    return {sha256:'a'.repeat(64)};
   }
   if(route==='/api/studio-workspace/read')return {id:target.id,root:'/data-B/projects/draft-target/inputs',assets:[]};
   if(route==='/api/authoring/context')return {project:target,input_root:'/data-B/projects/draft-target/inputs',environment_id:null};
   assert.fail('Unexpected worker operation: '+route);
  }};
 const routes=mainRoutes({records,catalog,worker,selectedResource:()=>resource,
  workflowContext:{current:()=>selection,begin:()=>selection,synchronize:async()=>{}},agents:{}});
 const status=()=>routes.invoke('workspace.projectStatus',{taskId:task.id});
 const original=records.read(task.id);
 const stillPresent=await status();
 assert.equal(stillPresent.access,'authoring_only');
 assert.equal(stillPresent.differentConnection,false);
 assert.equal(records.read(task.id).projectId,oldProject.id);
 projects=[target];
 let review=await status();
 assert.equal(review.access,'project_missing');
 assert.equal(review.differentConnection,true);
 assert.deepEqual(review.targets,[{id:target.id,name:target.name,authoringOnly:true}]);
 assert.deepEqual(records.read(task.id),original,'closing the review never writes the draft');
 const recover=()=>routes.invoke('workspace.recoverProject',{taskId:task.id,projectId:target.id,epoch:review.epoch,revision:review.revision});
 offline=true;
 assert.equal((await status()).access,'service_unavailable');
 await assert.rejects(recover(),/恢复目标不可用/);
 offline=false;missingInput=true;
 assert.deepEqual(await recover(),{status:'inputs_unavailable',files:['/inputs/train.xyz']});
 assert.deepEqual(records.read(task.id),original);
 missingInput=false;switchDuringRead=true;
 await assert.rejects(recover(),/作业服务已变化/);
 assert.deepEqual(records.read(task.id),original);
 switchDuringRead=false;review=await status();
 const saved=await recover();
 assert.equal(saved.status,'recovered');
 assert.equal(saved.authoringOnly,true);
 const reopened=new TaskRecords(catalog,()=>{}).read(task.id);
 assert.equal(reopened.projectId,target.id);
 assert.deepEqual(reopened.parameters,original.parameters);
 assert.equal(reopened.authoring.workerBinding.profileId,'B');
 assert.equal(records.conversation(task.provider,task.threadId).projectId,target.id);
 assert.equal((await status()).access,'authoring_only');
 assert.ok(!calls.some(route=>/submit|run\/start/.test(route)));
});

test('draft project recovery respects task-scoped roadmap history without a node run',async t=>{
 const attempts='roadmap-submission-attempt',claims='roadmap-dispatch-claim',executions='roadmap-execution-index';
 for(const [label,mode] of [
  ['unresolved submission after preview','unknown'],['received submission after preview','received'],
  ['native claim after preview','native'],['completed execution after preview','indexed'],
  ['claim during input check','checking'],['claim just before the catalog write lock','committing'],
  ['same-name draft with another task’s history','other'],
 ])await t.test(label,async child=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-roadmap-recovery-'));
  const catalog=new Catalog(directory),journal=new Catalog(directory);
  child.after(()=>{journal.db.close();catalog.db.close();fs.rmSync(directory,{recursive:true,force:true});});
  const records=new TaskRecords(catalog,()=>{}),draft={provider:'codex',threadId:'owner',planningMode:true,workflowVersion:2,
   request:'Shared draft name',projectId:'original'};
  const other=records.create(draft),task=records.create({...draft,newWorkflow:true});
  assert.notEqual(task.id,other.id);
  task.workspaceChoice='pending';task.parameters.files=['/inputs/train.xyz'];records.save(task);
  const {provider,threadId,projectId,id:taskId}=mode==='other'?other:task;
  const digest='a'.repeat(64),executionId=roadmapExecutionId(taskId,digest),id=roadmapIntentId({provider,threadId,requestId:'send'});
  const {connectionId,...binding}={...sshWorkspaceIdentity,version:2};
  const ledger=createRoadmapAttempts(journal),claim=()=>ledger.claimManual(taskId,executionId,undefined,()=>{},binding);
  const index=()=>journal.put(executions,executionId,{id:executionId,task_id:taskId,snapshot_sha256:digest,
   worker_binding:binding,confirmed_at:1000,observation:{status:'passed'}});
  const attempt=status=>journal.put(attempts,id,{id,taskId,provider,threadId,projectId,executionId,snapshotSha256:digest,
   status,source:{binding},...(status==='received'?{confirmedAt:1000}:{})});
  const history=()=>[attempts,claims,executions].map(kind=>journal.list(kind));
  const original=records.read(task.id),conversation=records.conversation(task.provider,task.threadId);
  assert.equal(original.projectId,draft.projectId);assert.equal(conversation.projectId,draft.projectId);
  assert.equal(original.execution,undefined);assert.deepEqual(original.artifacts,[]);
  const {worker,workspace}=workspaceSource(sshWorkspaceIdentity,'Chosen workspace');
  const target={id:workspace.id,name:workspace.name,authoring_only:true,studio_workspace:{asset_mode:'copy'}};
  const {request}=worker,calls=[];let recorded,refreshed=0;
  worker.request=async(method,route,body)=>{
   calls.push(route);
   if(method==='GET'&&route==='/api/projects')return [target];
   if(route==='/api/workspace/read'){
    assert.equal(method,'POST');assert.deepEqual(body,{project_id:target.id,name:task.parameters.files[0]});
    if(mode==='checking'){claim();recorded=history();}
    return {sha256:digest};
   }
   return request(method,route,body);
  };
  const owner={taskId:task.id,provider:task.provider,threadId:task.threadId,projectId:task.projectId};
  const routes=mainRoutes({records,catalog,worker,selectedResource:()=>({kind:'ssh-connection',connectionId,
   profileId:binding.profileId,profileVersion:binding.profileVersion}),workflowContext:{current:()=>owner,begin:()=>owner,synchronize:async()=>{refreshed++;}}});
  const status=()=>routes.invoke('workspace.projectStatus',{taskId:task.id});
  const review=await status(),recover=()=>routes.invoke('workspace.recoverProject',{taskId:task.id,projectId:target.id,epoch:review.epoch,revision:review.revision});
  assert.deepEqual(review.targets.map(row=>row.id),[target.id]);
  if(mode==='unknown'||mode==='received')attempt(mode);
  if(mode==='indexed')index();
  if(mode==='native')claim();
  if(mode==='other'){
   const delegated=ledger.start({id,taskId,provider,threadId,projectId,executionId,snapshotSha256:digest,
    source:{binding,sourceId:'b'.repeat(64)},stepIds:['train'],goalIds:['model']},()=>{});
   ledger.received(delegated.row,{id:executionId,task_id:taskId,snapshot_sha256:digest,
    confirmed_at:1000,status:'passed',nodes:{train:{status:'passed'}},goals:[{resource:'model',status:'passed'}]},()=>{});
   index();
  }
  if(mode==='committing'){
   // A second desktop wins the write lock just before the recovery transaction starts.
   const transaction=catalog.transaction.bind(catalog);
   catalog.transaction=work=>{claim();recorded=history();return transaction(work);};
  }else if(mode!=='checking')recorded=history();
  if(mode==='other'){
   assert.deepEqual((await status()).targets,review.targets);
   assert.equal((await recover()).status,'recovered');
   const saved=journal.get('agent-task',task.id);
   assert.equal(saved.projectId,target.id);assert.deepEqual(saved.parameters,original.parameters);
   assert.equal(journal.get('conversation',conversation.id).projectId,target.id);
   assert.deepEqual(journal.get('agent-task',other.id),other);
   assert.deepEqual(journal.list('workspace-index').map(row=>row.id),[target.id]);assert.equal(refreshed,1);
   assert.deepEqual(calls.filter(route=>route!=='/api/projects'),['/api/workspace/read','/api/studio-workspace/read','/api/authoring/context']);
  }else{
   await assert.rejects(recover(),/项目|整图|恢复/);
   const observed=await status();assert.equal(observed.access,'project_missing');assert.deepEqual(observed.targets,[]);
   assert.deepEqual(journal.get('agent-task',task.id),original);
   assert.deepEqual(journal.get('conversation',conversation.id),conversation);
   assert.deepEqual(journal.list('workspace-index'),[]);assert.equal(refreshed,0);
   if(mode!=='committing')assert.ok(!calls.includes('/api/authoring/context'));
   if(mode!=='checking'&&mode!=='committing')assert.ok(calls.every(route=>route==='/api/projects'));
  }
  assert.ok(recorded?.some(rows=>rows.length));assert.deepEqual(history(),recorded);
 });
});

test('a historical local draft stays read-only when the user opens SSH project recovery',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-retired-draft-'));
 const catalog=new Catalog(root);
 t.after(()=>{catalog.db.close();fs.rmSync(root,{recursive:true,force:true});});
 const records=new TaskRecords(catalog,()=>{});
 const task=records.create({provider:'codex',threadId:'thread',planningMode:true,workflowVersion:2,request:'Historical draft'});
 task.projectId='original';task.authoring={projectId:'original',inputRoot:'/fixture/old/projects/original/inputs',
  workerBinding:{distribution:'Fixture Linux',root:'/fixture/old',port:8767}};
 records.save(task);
 const original=records.read(task.id),selection={taskId:task.id,provider:task.provider,threadId:task.threadId};
 const identity={...sshWorkspaceIdentity,connectionId:'selected-login'},worker={identity,connectionEpoch:1,
  connection:{health:{root:identity.root,ssh_service:true,hostIdentity:identity.hostIdentity,runtime:identity.runtime}}};
 const calls=[];worker.request=async(...args)=>{calls.push(args);return [{id:'original'}];};
 const routes=mainRoutes({records,catalog,worker,selectedResource:()=>({kind:'ssh-connection',profileId:identity.profileId,
  profileVersion:identity.profileVersion,connectionId:identity.connectionId}),agents:{},workflowContext:{current:()=>selection}});
 assert.deepEqual(await routes.invoke('workspace.projectStatus',{taskId:task.id}),{access:'local_compute_retired'});
 await assert.rejects(routes.invoke('workspace.recoverProject',{taskId:task.id,projectId:'original',epoch:1,revision:original.updatedAt}),/local_compute_retired/);
 assert.deepEqual(calls,[]);assert.deepEqual(records.read(task.id),original);
});

async function indexWorkspace(desktop,threadId){
  const task=await createWorkspaceDraft(desktop,threadId);
  desktop.useTask(task);
  return desktop.invoke('workspace.select',{taskId:task.id,workspaceId:sharedWorkspaceId});
}

test('registered workspace/task operations keep the actual main sender and shutdown boundary',async()=>{
  const f=fixture(),native=['task.nativeParameters.read','task.nativeParameters.save'];
  assert.deepEqual([...f.handlers.keys()].sort(),[
   'task.create','task.deployment.context','task.deployment.draft','task.deployment.open','task.deployment.prepare','task.deployment.save',
   'task.edit','task.execute','task.input.read','task.linkRun','task.list','task.pygas.initialize','task.pygas.normalize','task.pygas.read',
   'task.pygas.save','task.read','task.roadmap.edit','task.toolDisplay','workspace.attach','workspace.create','workspace.import',
   'workspace.keepDraft','workspace.list','workspace.projectStatus','workspace.recoverProject','workspace.select',...native,
  ].map(name=>'studio:'+name).sort());
  assert.deepEqual(await f.invoke('task.toolDisplay',{taskId:'flow'}),{taskId:'flow',updatedAt:null,steps:[]});
  await assert.rejects(f.invoke('task.toolDisplay',{taskId:'flow'},{sender:{id:8,isDestroyed:()=>false}}),/Untrusted IPC sender/);
  assert(f.handlers.has('studio:workspace.projectStatus'));assert(f.handlers.has('studio:workspace.recoverProject'));
  assert.equal(f.handlers.has('studio:task.deployment.createProject'),false);
  for(const changed of [
    {sender:{id:8,isDestroyed:()=>false}},
    {senderFrame:{parent:{},url:'file:///studio/index.html'}},
    {senderFrame:{parent:null,url:'https://foreign.invalid/'}},
  ]){
   await assert.rejects(f.invoke('task.create',{projectId:'project'},changed),/Untrusted IPC sender/);
   for(const method of native)await assert.rejects(f.invoke(method,{taskId:'flow',stepId:null},changed),/Untrusted IPC sender/);
  }
  assert.equal(f.saved.length,0);
  for(const method of ['task.create',...native])assert.equal(await f.invoke(method,{projectId:'project'},{sender:{id:7,isDestroyed:()=>true}}),null);
  f.bridge.shutdown();
  for(const method of ['task.create',...native])assert.equal(await f.invoke(method,{projectId:'project'}),null);
  assert.equal(f.saved.length,0);
});

test('encoded workflow inventory preserves the full default list, source authority and damaged rows',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'task-inventory-'));
 const catalog=new Catalog(root);
 const {invoke}=mainRoutes({catalog});
 try{
  await checkGenerated(async({integer,pick,string})=>{
   const sourceOptions=[null,{distribution:'Fixture',root:'/worker',port:8767},
    {kind:'wsl',distribution:'Invalid WSL',root:'relative',port:0},
    {kind:'ssh',profileId:'saved',profileVersion:2,root:'/worker',runtime:'/worker/runtimes/current',
     runtimeId:'current',hostIdentity:{hostname:'fixture',uid:1001,machineId:'machine'}},{kind:'ssh'}];
   catalog.transaction(()=>{
    catalog.db.exec('DELETE FROM record_recovery; DELETE FROM records');
    for(let index=0,count=integer(1,14);index<count;index++){
     const field=pick(['deployment','deploymentDraft','workspace','authoring']),binding=pick(sourceOptions);
     const task={...pick([true,false])?{id:'saved-alias-'+index}:{},provider:'deepseek',
      threadId:'saved-thread-'+index,name:string('A零😀β"\n'),...binding?{[field]:{workerBinding:binding}}:{},
      ...pick([true,false])?{workerSourceId:'saved-hint'}:{},
      artifacts:[{id:'run-'+index,kind:pick(['run','cluster-run']),details:{label:'原记录',keys:[null,1,false]}}]};
     catalog.put('agent-task','row-'+index,task);
    }
    catalog.statements.put.run('agent-task','legacy','{"name":"old","name":"saved","__proto__":{"own":true},"number":[-0,1e999,-1e999]}');
    catalog.statements.put.run('agent-task','malformed','{"unfinished"');
    catalog.statements.put.run('agent-task','not-object','[null,1]');
   });
   const encoded=await invoke('task.list',{encoding:'catalog-json-v1'});
   const respectedDamage=catalog.recovery().map(({id,error})=>({id,error}));
   const baseline=await invoke('task.list');
   const decoded=encoded.rows.map(([id,json,workerSourceId])=>({
    id,...JSON.parse(json),...workerSourceId===undefined?{}:{workerSourceId},
   }));
   assert.deepEqual(decoded,baseline);
   assert.deepEqual(decoded.map(Object.keys),baseline.map(Object.keys));
   assert.deepEqual(await invoke('task.list',{encoding:'unrecognized'}),baseline);
   assert.deepEqual(respectedDamage.map(({id})=>id).sort(),['malformed','not-object']);
   assert.deepEqual(catalog.recovery().map(({id,error})=>({id,error})),respectedDamage);
  });
  await assert.rejects(invoke('task.list',{encoding:'catalog-json-v1'},{senderFrame:{url:'https://foreign.invalid/'}}),/Untrusted IPC sender/);
 }finally{catalog.db.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('task creation binds only a workspace registered for the actual original worker',async()=>{
  const same=fixture(),task=await same.invoke('task.create',{projectId:'project'});
  assert.equal(task.workspaceChoice,'workspace');assert.equal(task.workspace.root,'/inputs');assert.equal(same.saved.length,1);
  const other=fixture({workspaceIdentity:{distribution:'Other',root:'/other'}}),pending=await other.invoke('task.create',{projectId:'project'});
  assert.equal(pending.workspaceChoice,'pending');assert(!pending.workspace);
  const legacy=fixture({taskVersion:1});assert.equal((await legacy.invoke('task.create',{projectId:'project'})).workflowVersion,1);assert.equal(legacy.saved.length,0);
});

test('the same registered workspace ID cannot replace another saved SSH source',async t=>{
  const distinct=[
    ['profile',identity=>{identity.profileId='second-profile';}],
    ['profile version',identity=>{identity.profileVersion++;}],
    ['account',identity=>{identity.hostIdentity.uid++;}],
    ['host',identity=>{identity.hostIdentity.hostname='secondary.fixture';identity.hostIdentity.machineId='other-machine';}],
    ['runtime',identity=>{identity.runtimeId='00000000000000000000';identity.runtime=`${sharedWorkerRoot}/runtimes/${identity.runtimeId}`;}],
  ];
  for(const [source,change] of distinct)for(const reverse of [false,true]){
    await t.test(`${source}, ${reverse?'reverse':'forward'} arrival`,async child=>{
      const directory=fs.mkdtempSync(path.join(os.tmpdir(),'workspace-source-index-'));
      const connections=[new Catalog(directory),new Catalog(directory)];
      child.after(()=>{for(const catalog of connections)catalog.db.close();fs.rmSync(directory,{recursive:true,force:true});});
      const other=structuredClone(sshWorkspaceIdentity);change(other);
      const workers=[workspaceSource(structuredClone(sshWorkspaceIdentity),'First workspace').worker,workspaceSource(other,'Second workspace').worker];
      const desktops=workers.map((worker,index)=>openWorkspaceRoutes(connections[index],worker));
      const saved=[];
      for(const index of reverse?[1,0]:[0,1])saved[index]=await indexWorkspace(desktops[index],`thread-${index}`);
      const reopened=new Catalog(directory);connections.push(reopened);
      const entries=reopened.list('workspace-index');
      assert.equal(entries.length,2);
      for(const [index,worker] of workers.entries()){
        const desktop=openWorkspaceRoutes(reopened,worker);
        const created=await createWorkspaceDraft(desktop,`thread-${index}`,true);
        assert.equal(created.workspaceChoice,'workspace');
        assert.deepEqual(created.workspace,saved[index].workspace);
      }
    });
  }
});

test('fresh drafts reuse the saved workspace through SSH relogin and WSL port metadata',async t=>{
  for(const kind of ['ssh','wsl'])await t.test(kind,async child=>{
    const directory=fs.mkdtempSync(path.join(os.tmpdir(),'workspace-relogin-'));
    const catalog=new Catalog(directory);
    child.after(()=>{catalog.db.close();fs.rmSync(directory,{recursive:true,force:true});});
    const identity=kind==='ssh'?structuredClone(sshWorkspaceIdentity):{distribution:'Fixture Linux',root:sharedWorkerRoot};
    const {worker}=workspaceSource(identity,kind+' workspace');
    const original=await indexWorkspace(openWorkspaceRoutes(catalog,worker),'thread');
    if(kind==='ssh'){
      worker.identity={...worker.identity,connectionId:'second-login',sessionId:'current-session'};
      worker.connectionTarget={port:8721};worker.connectionEpoch++;
    }
    const next=await createWorkspaceDraft(openWorkspaceRoutes(catalog,worker),'thread',true);
    assert.equal(next.workspaceChoice,'workspace');
    assert.deepEqual(next.workspace,original.workspace);
    if(kind==='wsl'){
      worker.connectionTarget={port:9001};
      const other=await createWorkspaceDraft(openWorkspaceRoutes(catalog,worker),'thread',true);
      assert.equal(other.workspaceChoice,'pending');
      assert.equal(other.workspace,undefined);
    }
  });
});

test('legacy workspace indexes retain their binding and require current SSH verification',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'workspace-legacy-owner-'));
  const catalog=new Catalog(directory);
  t.after(()=>{catalog.db.close();fs.rmSync(directory,{recursive:true,force:true});});
  const {connectionId,...identity}={...sshWorkspaceIdentity,version:2};
  const {worker,workspace}=workspaceSource(identity,'Legacy SSH workspace');
  const saved={...workspace,workerBinding:identity};
  catalog.put('workspace-index',`undefined:${identity.root}:${workspace.id}`,saved);
  const initial=openWorkspaceRoutes(catalog,worker);
  initial.records.remember({provider:'codex',threadId:'legacy',projectId:workspace.id,name:'Legacy owner'});
  assert.deepEqual((await createWorkspaceDraft(initial,'legacy')).workspace,saved);
  worker.connection.health={...worker.connection.health,hostIdentity:{...worker.connection.health.hostIdentity,uid:2000}};
  const changed=await createWorkspaceDraft(openWorkspaceRoutes(catalog,worker),'legacy',true);
  assert.equal(changed.workspaceChoice,'pending');
  assert.equal(changed.workspace,undefined);
  assert.deepEqual(catalog.list('workspace-index'),[saved]);
});

test('list/read/edit retain existing record behavior without dispatching worker or creating a run',async()=>{
  const f=fixture(),request={id:'flow',changes:{temperature:300}};
  assert.deepEqual(await f.invoke('task.list',{}),[{id:'existing'}]);
  assert.deepEqual(await f.invoke('task.read',{id:'flow'}),{id:'flow',name:'Existing workflow'});
  assert.equal(await f.invoke('task.edit',request),request);
  assert.deepEqual(f.calls,[['edit',request]]);assert.equal(f.saved.length,0);
});

test('run linking reads the selected run kind and forwards its actual unknown state and prepared identity',async()=>{
  for(const [kind,target]of [['run','/api/run/status'],['cluster-run','/api/cluster/status']]){
    const f=fixture(),expected={artifactId:'original',parameterRevision:3};
    const value=await f.invoke('task.linkRun',{taskId:'flow',runId:'original',kind,expectedPrepared:expected});
    assert.equal(value.run.status,'unknown');
    assert.deepEqual(f.calls,[['request','POST',target,{run_id:'original'}],['link','flow',{id:'original',status:'unknown',...kind==='cluster-run'?{kind}:{}},expected]]);
    assert.equal(f.saved.length,0);
  }
  const f=fixture();await assert.rejects(f.invoke('task.linkRun',{taskId:'flow',runId:'original',kind:'invalid'}),/Invalid run reference/);assert.deepEqual(f.calls,[]);
});

const deploymentConfig={target:'local',projectId:'compute',targetId:'env',inputSource:'local',directoryName:'route-fixture',maxSeconds:30,gpu:0,resources:{cpus:1,gpus:0,memory_mb:128,queue:'',account:''}};

test('actual main registration treats review as advisory and still rejects absent real inputs and runs',async()=>{
  const f=workflowFixture(),seen=[];
  f.context.localReview={authority:(_task,target)=>{seen.push(['initial',target]);return {};}};
  await f.invoke('task.deployment.save',{taskId:f.task.id,value:deploymentConfig});
  f.context.localReview={authority:(_task,target)=>{seen.push(['replacement',target]);return null;}};
  await f.invoke('task.deployment.save',{taskId:f.task.id,value:deploymentConfig});
  await assert.rejects(f.invoke('task.deployment.prepare',{taskId:f.task.id}),/实际输入/);
  await assert.rejects(f.invoke('task.execute',{taskId:f.task.id,artifactId:'unprepared'}),/Prepared run unavailable/);
  assert.deepEqual(seen,[['replacement','local']]);assert.deepEqual(f.calls,[]);
});

test('actual main deployment opens the original local record without probing or rebinding it',async()=>{
  const f=workflowFixture(),emitted=[];
  f.context.settings={distribution:'New global',workerRoot:'/new-global',workerPort:9998};
  f.context.emit=(...args)=>emitted.push(args);
  f.worker.restore=async()=>assert.fail('retired local restore');
  const original=f.records.read(f.task.id),result=await f.invoke('task.deployment.open',{taskId:f.task.id});
  assert.equal(result.task.id,f.task.id);
  assert.deepEqual(f.records.read(f.task.id),original);
  assert.deepEqual(emitted,[]);assert.deepEqual(f.calls,[]);
});

test('actual main native picker and sender guard use a replacement window after registration',async()=>{
  const f=workflowFixture(),picked=[];
  f.context.dialog.showOpenDialog=async(window,options)=>{picked.push({window,properties:[...options.properties]});return {canceled:true};};
  const replacement=f.nativeWindow(9);f.context.window=replacement;
  const request={taskId:f.task.id,mode:'copy',role:'input',source:''};
  await assert.rejects(f.invoke('workspace.import',request,{sender:{id:7,isDestroyed:()=>false}}),/Untrusted IPC sender/);
  const before=f.records.read(f.task.id),result=await f.invoke('workspace.import',request);
  assert.equal(result.id,f.task.id);assert.deepEqual(picked,[{window:replacement,properties:['openFile']}]);
  assert.deepEqual(f.records.read(f.task.id),before);assert.deepEqual(f.calls,[]);
});

test('actual workspace handler joins identical in-flight imports, rejects conflicting work and releases its operation slot',async()=>{
  const f=workflowFixture();let entered,release;
  const reached=new Promise(resolve=>{entered=resolve;}),pending=new Promise(resolve=>{release=resolve;});
  f.worker.request=async(method,target,value)=>{
    f.calls.push({method,target,value});assert.equal(method,'POST');assert.equal(target,'/api/studio-workspace/import');
    if(f.calls.length===1){entered();await pending;}
    return {id:'asset',path:'/original/inputs/input.in',name:'input.in',role:'input'};
  };
  const request={taskId:f.task.id,mode:'copy',role:'input',source:'/selected/input.in'},one=f.invoke('workspace.import',request);
  await reached;
  const same=f.invoke('workspace.import',{...request});
  await assert.rejects(f.invoke('workspace.import',{...request,role:'structure'}),/已有操作/);
  assert.equal(f.calls.length,1);assert.deepEqual(f.records.read(f.task.id).workspace.assets,[]);
  release();assert.deepEqual(await one,await same);assert.equal(f.calls.length,1);
  assert.deepEqual(f.records.read(f.task.id).workspace.assets.map(asset=>asset.id),['asset']);
  await f.invoke('workspace.import',{...request});assert.equal(f.calls.length,2);
});

test('a workspace attachment preserves later manual inputs and approvals in the desktop catalog',async t=>{
  const selected='/original/inputs/registered.xyz', existing='/original/inputs/original.xyz';
  const later='/original/inputs/later.xyz', other='/original/inputs/reference.xyz';
  const edits={add:files=>[...files,later],replace:()=>[later,other],
               removeOther:files=>files.filter(file=>file!==existing),
               removeAttachment:files=>files.filter(file=>file!==selected)};
  const append=files=>[...new Set([...files,selected])];
  for(const attached of [false,true])for(const order of ['edit-first','attach-first'])for(const [name,edit] of Object.entries(edits)){
    await t.test(`${attached?'previously attached':'new asset'}, ${order}, ${name}`,async child=>{
      const directory=fs.mkdtempSync(path.join(os.tmpdir(),'workspace-attachment-'));
      let catalog=new Catalog(directory);
      child.after(()=>{catalog.db.close();fs.rmSync(directory,{recursive:true,force:true});});
      const fixture=workflowFixture(catalog),taskId=fixture.task.id;
      const initial=attached?[existing,selected,other]:[existing,other];
      await fixture.invoke('task.edit',{id:taskId,changes:{files:initial}});
      const ready=Promise.withResolvers(),release=Promise.withResolvers();
      const original=fixture.records.read(taskId).workspace;
      fixture.worker.request=async(method,route,body)=>{
        fixture.calls.push({method,route,body});
        assert.deepEqual({method,route,body},{method:'POST',route:'/api/studio-workspace/read',body:{project_id:original.id}});
        ready.resolve();await release.promise;
        return {...original,assets:[{id:'registered',path:selected}]};
      };
      const pending=fixture.invoke('workspace.attach',{taskId,assetId:'registered'});
      await ready.promise;
      let expected;
      try{
        if(order==='edit-first'){
          const requested=edit(initial);
          await fixture.invoke('task.edit',{id:taskId,changes:{files:requested,temperature:417}});
          expected=attached&&!requested.includes(selected)?requested:append(requested);
          release.resolve();
          assert.deepEqual((await pending).parameters.files,expected);
        }else{
          release.resolve();
          assert.deepEqual((await pending).parameters.files,append(initial));
          expected=edit(append(initial));
          await fixture.invoke('task.edit',{id:taskId,changes:{files:expected,temperature:417}});
        }
      }finally{
        release.resolve();
      }
      assert.equal(fixture.calls.length,1);
      catalog.db.close();catalog=new Catalog(directory);
      const stored=new TaskRecords(catalog,()=>{}).read(taskId);
      assert.deepEqual(stored.parameters.files,expected);
      assert.equal(stored.parameters.temperature,417);
      assert.deepEqual(stored.manualInputs.files.value,expected);
      assert.deepEqual([...stored.manualInputs.files.approvedValues].sort(),[...expected].sort());
    });
  }
});

test('workspace attachment rejects a reply from a different workspace without editing the draft',async()=>{
  const fixture=workflowFixture(),taskId=fixture.task.id;
  const original=fixture.records.read(taskId);
  fixture.worker.request=async()=>({id:'other-workspace',assets:[{id:'registered',path:'/other/hidden.xyz'}]});
  await assert.rejects(fixture.invoke('workspace.attach',{taskId,assetId:'registered'}),/工作区/);
  assert.deepEqual(fixture.records.read(taskId),original);
});

test('a removed Windows pathname stays removed when the attachment uses its WSL spelling',async()=>{
  const fixture=workflowFixture(),taskId=fixture.task.id;
  const original=fixture.records.read(taskId).workspace;
  await fixture.invoke('task.edit',{id:taskId,changes:{files:['D:\\owned\\registered.xyz']}});
  const reached=Promise.withResolvers(),release=Promise.withResolvers();
  fixture.worker.request=async()=>{
    reached.resolve();await release.promise;
    return {...original,assets:[{id:'registered',path:'/mnt/d/owned/registered.xyz'}]};
  };
  const pending=fixture.invoke('workspace.attach',{taskId,assetId:'registered'});
  await reached.promise;
  try{
    await fixture.invoke('task.edit',{id:taskId,changes:{files:[]}});
  }finally{
    release.resolve();
  }
  assert.deepEqual((await pending).parameters.files,[]);
  assert.deepEqual(fixture.records.read(taskId).manualInputs.files.approvedValues,[]);
});

test('linking a stored run requires its original service and the requested record on both sides of the read',async()=>{
 const f=workflowFixture(),args={taskId:f.task.id,kind:'run',runId:'shared'};
 const original=f.worker.identity;f.worker.identity={...original,root:'/elsewhere'};
 await assert.rejects(f.invoke('task.linkRun',args),/流程来源不同/);assert.equal(f.calls.length,0);
 f.worker.identity=original;
 f.worker.request=async()=>({id:'other',project_id:'project'});
 await assert.rejects(f.invoke('task.linkRun',args),/does not match/);
 f.worker.request=async()=>{f.worker.connectionEpoch++;return {id:'shared',project_id:'project'};};
 await assert.rejects(f.invoke('task.linkRun',args),/连接已变化/);
 assert.equal(f.records.read(f.task.id).artifacts.length,0);
});

test('actual execute handler keeps unknown runs read-only and rejects stale input receipts before worker access',async()=>{
  const f=workflowFixture(),run={id:'original',kind:'cluster-run',project_id:'compute',engine:'pygas.build',status:'unknown',snapshots:[{name:'input.in',sha256:'a'.repeat(64),size:12}]};
  const task=f.records.read(f.task.id);task.projectId='compute';
  task.artifacts=[{id:run.id,kind:'run',name:'Local namesake',preparedRevision:0},{id:run.id,kind:run.kind,engine:run.engine,preparedRevision:task.parameterRevision}];
  task.review={status:'ready',parameterRevision:task.parameterRevision,artifactIds:[run.id]};
  task.deployment={revision:2,workerBinding:{...f.worker.identity,port:8888},config:{...deploymentConfig,target:'cluster',targetId:'cluster'},prepared:{artifactId:run.id,parameterRevision:task.parameterRevision,deploymentRevision:2}};
  task.deployment.prepared.inputIdentity=snapshotIdentity(task,run);
  task.execution={artifactId:run.id,phase:'unknown',status:'unknown'};f.records.save(task);
  f.worker.request=async(method,target,value)=>{f.calls.push({method,target,value});assert.equal(method,'POST');assert.equal(target,'/api/cluster/status');assert.deepEqual(value,{run_id:run.id});return structuredClone(run);};
  const request={taskId:task.id,artifactId:run.id,inputReceipt:task.deployment.prepared.inputIdentity};
  assert.equal((await f.invoke('task.execute',request)).status,'unknown');
  assert.deepEqual(f.records.read(task.id).artifacts.map(item=>item.kind),['run','cluster-run']);
  assert.equal(f.records.read(task.id).artifacts[0].name,'Local namesake');
  assert.equal(f.records.read(task.id).execution.phase,'unknown');assert.equal(f.calls.length,1);
  run.status='ready';const before=f.records.read(task.id);
  await assert.rejects(f.invoke('task.execute',request),/never resubmit unknown/);
  assert.deepEqual(f.records.read(task.id),before);assert.equal(f.calls.length,2);
  await assert.rejects(f.invoke('task.execute',{...request,inputReceipt:'stale'}),/actual input snapshots/);
  assert.deepEqual(f.records.read(task.id),before);assert.equal(f.calls.length,2);
});
