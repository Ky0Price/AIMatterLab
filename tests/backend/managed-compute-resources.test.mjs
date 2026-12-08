import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ProjectSkills} from '../../agent/skills/project-skills.mjs';
import {createManagedComputeAliases,resourceFingerprint} from '../../backend/main/compute/managed-compute-aliases.mjs';
import {createManagedComputeResources} from '../../backend/main/compute/managed-compute-resources.mjs';
import {requestsComputeName} from '../../backend/main/compute/managed-compute-intent.mjs';
import {createManagedComputeServices,managedWorkerProject} from '../../backend/main/compute/managed-compute-services.mjs';
import {managedProjectAccess} from '../../backend/main/compute/managed-project-access.mjs';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {taskForRecordIndex,SSH_WORKER_HISTORY} from '../../backend/main/compute/worker-service-version.mjs';
import {assertRendererWorkerRoute} from '../../contracts/transport-policy.mjs';
import {developerComputeAccess} from '../../backend/main/compute/developer-compute-access.mjs';
import {toolFailure} from '../../agent/tools/tool-failure.mjs';
import {createManagedComputeTools} from '../../agent/tools/managed-compute-tools.mjs';
import {createComputeSubmitAttempts} from '../../backend/main/compute/managed-compute-attempts.mjs';
import {createConversationActivity} from '../../backend/main/compute/conversation-activity.mjs';
import {TaskRecords} from '../../agent/sessions/task-records.mjs';
import {registerManagedRunRecords} from '../../desktop/platform/managed-run-records.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const profile=(id,name)=>({id,kind:'ssh',version:1,name,host:'private-'+id+'.invalid',username:'private-user',port:22,
 ssh_client:'/usr/bin/ssh',distribution:'Private WSL',mode:'interactive',identity_file:'/secret/key',proxy_jump:[],via:[]});
const verified=(connectionId,profile)=>({connectionId,profileId:profile.id,profileVersion:profile.version,status:'authenticated',authentication:'verified',capabilities:{multiplex:true}});
const fixtureScope=(provider,threadId,projectId='project')=>({provider,threadId,projectId,taskId:'task-'+threadId,checkCurrent:()=>true});

test('desktop retirement refuses local-only targeting, without blocking exact SSH using a WSL transport',async t=>{
 const f=fixture(t,{allowLocalCompute:false,workflowSourceUnavailable:scope=>scope.taskId?'local_compute_retired':null});
 const scope=f.owner;
 await assert.rejects(f.manager.publishWsl({}),/local_compute_retired/);
 await f.publish('A');
 f.turn(scope,'请用本地查看队列');
 await assert.rejects(f.manager.acquire(scope,{resourceId:'ssh:A'}),/local_compute_retired/);
 await assert.rejects(f.manager.acquire(scope,{alias:'wsl'}),/local_compute_retired/);
 assert.deepEqual(f.calls,[]);
 f.turn(scope,'使用材料中心查看队列（WSL OpenSSH）');
 assert.equal((await f.manager.acquire(scope,{resourceId:'ssh:A'})).status,'acquired');
 const before=f.calls.length;
 await assert.rejects(f.manager.serviceRequest(scope,{resourceId:'ssh:A',method:'POST',target:'/mcp',mcp:true,
  data:{method:'tools/call',params:{name:'prepare_cluster_run',arguments:{spec:{}}}}}),/local_compute_retired/);
 await assert.rejects(f.manager.serviceRequest(scope,{resourceId:'ssh:A',method:'POST',target:'/api/managed-schedules/upsert'}),/local_compute_retired/);
 assert.equal(f.calls.length,before);
});

test('developer tests use only the selected hosted workspace, and switching it off retires the test lease',async t=>{
 let selected=null,human=true,denied=false;
 const ids={A:'a'.repeat(64),B:'b'.repeat(64)};
 const access=developerComputeAccess({workspaceId:()=>selected,userTurn:()=>human});
 const options={developerCompute:access,authorizeTerminal:()=>denied?'denied':false,
  resourceWorkspace:{assertHandoff:async ref=>({workspaceId:ids[ref.profileId]}),publicWorkspace:value=>value},
  terminalAuthorization:{input:async()=>({accepted:true})}};
 const f=fixture(t,options),owner=f.owner;
 await f.publish('A');await f.publish('B');
 f.turn(owner,'测试当前工具');
 assert.throws(()=>access.verifyChange(null,'c'.repeat(64),f.manager.snapshot()),/hosted SSH/);
 access.verifyChange(null,ids.A,f.manager.snapshot());selected=ids.A;access.changed(null,selected);
 const inventory=await f.manager.list(owner);
 assert.deepEqual(inventory.resources.map(r=>[r.resourceId,r.canAcquire,r.developerWorkspace]),[['ssh:A',true,true],['ssh:B',false,undefined]]);
 const lease=await f.manager.acquire(owner,{profileId:'A'});
 assert.equal(lease.status,'acquired');
 const input={session_id:lease.terminal.sessionId,request_id:'probe',action:'type',data:'pwd'};
 assert.equal((await f.manager.callTerminalTool('write_compute_terminal',input,owner)).accepted,true);
 human=false;
 await assert.rejects(f.manager.callTerminalTool('write_compute_terminal',input,owner),/grant_required/);
 human=true;denied=true;
 await assert.rejects(f.manager.callTerminalTool('write_compute_terminal',input,owner),/grant_required/);
 denied=false;const previous=selected;selected=null;access.changed(previous,null);f.manager.endDeveloperAccess(previous);
 await assert.rejects(f.manager.callTerminalTool('write_compute_terminal',input,owner),/lease|grant/);
 assert.equal((await f.manager.list(owner)).resources.some(row=>row.developerWorkspace),false);
});

test('an unreadable project catalog is distinct from an observed absence of authority',async()=>{
 const check=response=>managedWorkerProject({projectId:'p'},{kind:'wsl'},{forward:async()=>response},()=>{});
 assert.equal(await check({status:200,data:[]}),null);
 for(const response of [{status:401},{status:403,data:{error:'MCP credential is restricted to /mcp'}}])
  await assert.rejects(check(response),/managed_compute_project_authentication_failed/);
 for(const response of [{status:403},{status:500}])
  await assert.rejects(check(response),/managed_compute_project_observation_failed/);
 await assert.rejects(check({status:200,data:{}}),/managed_compute_project_receipt_invalid/);
});
function deferred(){let resolve;const promise=new Promise(ack=>resolve=ack);return {promise,resolve};}

function fixture(t,options={}){
 const stored=new Map([['A',profile('A','材料中心')],['B',profile('B','图形中心')]]),states=new Map(),shells=new Map(),calls=[],acquisitions=[];
 for(const item of stored.values())states.set('conn-'+item.id,verified('conn-'+item.id,item));
 const profiles={read:({id})=>structuredClone(stored.get(id))};
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'managed-aliases-'));
 const owner=fixtureScope('codex','chat');
 const projectSkills=new ProjectSkills({root:directory,current:()=>owner});
 const aliases=createManagedComputeAliases({projectSkills});
 let now=30000,serial=0,openGate;
 const connections={state:async({connectionId})=>structuredClone(states.get(connectionId)),async managedShell(op,ref){
  calls.push({op,ref});
  if(op==='open'){
   const result={sessionId:'pty-'+(++serial),ownerEpoch:2,alive:true,expiresAt:now+3600000};
   shells.set(ref.leaseId,result);
   if(openGate){const gate=openGate;openGate=null;await gate.promise;}
   return result;
  }
  if(op==='close'){shells.delete(ref.leaseId);return {closed:true};}
  const value=shells.get(ref.leaseId);
  if(!value)throw Error('terminal_session_exited');
  if(op==='state')return value;
  if(op==='input')return {accepted:true,requestId:ref.requestId};
  return {output:value.sessionId,cursor:0,dropped:false};
 }};
 const make=(more={})=>createManagedComputeResources({terminal:{connections},profiles,aliases,authorizeTerminal:scope=>scope.projectId==='project',
  onAcquired:(scope,resource)=>acquisitions.push([scope.threadId,resource.resourceId]),now:()=>now,...options,...more});
 const manager=make();
 const publish=async(id,connectionId='conn-'+id,target=manager)=>{
  const current=states.get(connectionId);
  return target.publish({connectionId,profileId:id,profileVersion:current.profileVersion});
 };
 function turn(scope,text,turnId='turn-'+(++serial),target=manager){target.recordUserTurn({...scope,text,turnId});}
 t.after(async()=>{await manager.stop();fs.rmSync(directory,{recursive:true,force:true});});
 return {manager,make,owner,stored,states,profiles,connections,projectSkills,aliases,calls,shells,acquisitions,publish,turn,
  pauseOpen(){openGate=deferred();return openGate;},time:value=>{now=value;}};
}

test('de1cd3f2: publishing an authenticated SSH resource immediately returns the exact desktop connection receipt',t=>checkGenerated(async ({integer,pick,index})=>{
 const f=fixture(t),target=pick(['A','B']),profile=f.stored.get(target),connectionId=`prepared-${target}-${index}`;
 profile.version=integer(2,50);profile.name=`Approved target ${index}`;
 f.states.set(connectionId,verified(connectionId,profile));
 const ref={connectionId,profileId:target,profileVersion:profile.version};
 const [first,retry]=await Promise.all([f.manager.publish(ref),f.manager.publish(ref)]);
 const resourceId=`ssh:${target}`;
 assert.deepEqual([first.resourceId,first.connectionId,first.profileId,first.profileVersion],[resourceId,connectionId,target,profile.version]);
 assert.deepEqual(retry,first);
 assert.deepEqual(f.manager.snapshot(),[first]);
 assert.deepEqual(await f.manager.publish(ref),first);
 const selection=await f.manager.list(f.owner),agentView=selection.resources.find(record=>record.resourceId===resourceId);
 assert(agentView);assert(!Object.hasOwn(agentView,'connectionId'));
 assert.deepEqual(f.calls,[]);
}));

test('desktop record reads work from a hosted service and fence replaced workspaces without a conversation lease',async t=>{
 const id='a'.repeat(64),runtimeId='b'.repeat(20),calls=[],gate=deferred(),entered=deferred();
 let hold=false,status='queued',versionUnavailable=false;
 const release={remoteVersion:'1.0.0',bundledVersion:'0.13.0',order:'remote_newer'};
 const workspace={resourceId:'workspace-resource',workspaceId:'first-workspace',root:'/owned',hostIdentity:{hostname:'fixture'}};
 let activeWorkspace=workspace;
 const service={id,generation:'channel-A',health:{runtimeId},async verify(){return this.health;},
  async forward(method,target,data,_mcp,_timeout,beforeDispatch){
   beforeDispatch?.();
   calls.push({method,target,data});
   if(hold&&target==='/api/cluster-runs'){entered.resolve();await gate.promise;}
   return {status:200,data:target==='/api/runs'?[]:target==='/api/cluster-runs'?[{id:'external-run',status}]:
    target==='/api/cluster/log'?{text:'existing job log'}:{id:'external-run',status}};
  }};
 const {manager,publish}=fixture(t,{services:{ssh:async()=>service,comparison:async()=>{
  if(versionUnavailable)throw Error('Missing local comparison');
  return {release};
 }},resourceWorkspace:{
  assertHandoff:async()=>workspace,publicWorkspace:value=>value,resolveHostedResourceWorkspace:()=>activeWorkspace}});
 await publish('A');await manager.refreshService({connectionId:'conn-A'});
 const routes=new Map();registerManagedRunRecords({handle:(name,fn)=>routes.set(name,fn),desktopRunSource:manager.desktopRunSource,bundledRuntimeId:()=>runtimeId});
 const ref={connectionId:'conn-A',profileId:'A',profileVersion:1},read=routes.get('compute.managed.runRecords'),observe=routes.get('compute.managed.readRun');
 assert.deepEqual(await read(ref),{sourceId:id,generation:'channel-A',serviceVersion:'current',local:[],cluster:[{id:'external-run',status:'queued'}],release});
 status='succeeded';
 versionUnavailable=true;
 assert.deepEqual(await read(ref),{sourceId:id,generation:'channel-A',serviceVersion:'current',local:[],cluster:[{id:'external-run',status:'succeeded'}]});
 const receipt={...ref,sourceId:id,generation:'channel-A',kind:'cluster',runId:'external-run'};
 assert.deepEqual(await observe({...receipt,operation:'log'}),{text:'existing job log'});
 const readCount=calls.length;
 assert.equal(await read({...ref,connectionId:'conn-B'}),null);
 for(const request of [{...receipt,operation:'submit'},{...receipt,operation:'log',generation:'previous-channel'},{...receipt,operation:'log',runtimePath:'/owned'}])
  await assert.rejects(observe(request),/invalid_managed_run_observation|managed_compute_service_changed/);
 assert.equal(calls.length,readCount);
 hold=true;
 const inFlight=read(ref);
 await entered.promise;
 activeWorkspace={...workspace,workspaceId:'second-workspace',root:'/other'};
 gate.resolve();
 await assert.rejects(inFlight,/ssh_workspace_changed/);
});

test('a hosted desktop opens and refreshes both imported jobs using their scoped original index',async t=>{
 const id='f'.repeat(64),currentRoot='/target',oldId='same-original-id',runtimeId='9'.repeat(20),calls=[];
 const hostIdentity={hostname:'fixture',uid:1000,machineId:'fixture-machine'};
 const workspace={workspaceId:'workspace-A',resourceId:'workspace-resource',root:'/work',hostIdentity};
 const rows=new Map(),catalog={get:(kind,key)=>rows.get(kind+'/'+key),put:(kind,key,value)=>rows.set(kind+'/'+key,value)};
 const make=(letter,root,job_id)=>({id:'migrated-'+letter.repeat(64),project_id:'project',cluster_id:'cluster',job_id,status:'running',
  migration_origin:{source_id:letter.repeat(64),kind:'cluster-run',run_id:oldId,root,...hostIdentity}});
 const first=make('a','/legacy/A','9001'),second=make('b','/legacy/B','9002');
 const local={id:'migrated-'+'c'.repeat(64),project_id:'project',environment_id:'environment',status:'tracking_interrupted',
  migration_origin:{...first.migration_origin,kind:'run'}};
 const firstSource='1'.repeat(64),secondSource='2'.repeat(64);
 for(const [sourceId,run] of [[firstSource,first],[secondSource,second]])catalog.put(SSH_WORKER_HISTORY,sourceId,{sourceId,
  root:run.migration_origin.root,hostIdentity});
 const cluster={id:'cluster',version:1,transport_kind:'ssh-service-local'};
 const submitAttempts=createComputeSubmitAttempts({catalog});
 let activeWorkspace=workspace,authorizedRun=true;
 const service={id,generation:'active-channel',health:{runtimeId},binding:{kind:'ssh',root:currentRoot,hostIdentity},async verify(){return this.health;},
  async forward(method,target,data,mcp,_timeout,check){
   check?.(this.health);calls.push({method,target,data,mcp});
   if(target==='/api/cluster-runs')return {status:200,data:[first,second]};
   if(target==='/api/runs')return {status:200,data:[local]};
   if(target==='/api/projects')return {status:200,data:[{id:'project',policy:{clusters:[cluster.id]}}]};
   if(target==='/api/clusters')return {status:200,data:[cluster]};
   if(target==='/api/cluster/profile')return {status:200,data:{...cluster,service_binding:{root:currentRoot,...hostIdentity}}};
   if(target==='/api/maintenance/migrated-run'){
    const picked=[first,second,local].find(row=>row.migration_origin.root===data.root&&row.migration_origin.kind===data.kind);
    return {status:picked?200:400,data:picked};
   }
   if(target==='/api/cluster/status')return {status:200,data:data.run_id===first.id?{...first,status:'succeeded'}:second};
   if(target==='/api/run/log'&&data.run_id===local.id)return {status:200,data:{text:'Original local log',offset:12}};
   throw Error('unexpected route');
  }};
 const f=fixture(t,{selectionCatalog:catalog,services:{ssh:async()=>service},submitAttempts,
  authorizeRun:(scope,run)=>authorizedRun&&scope.projectId==='project'&&run.resourceId==='ssh:A'&&run.sourceId===firstSource&&
   run.kind==='cluster-run'&&run.runId===oldId&&run.readStatus,resourceWorkspace:{
  assertHandoff:async()=>workspace,publicWorkspace:value=>value,resolveHostedResourceWorkspace:()=>activeWorkspace}});
 await f.publish('A');await f.manager.refreshService({connectionId:'conn-A'});
 const routes=new Map();registerManagedRunRecords({handle:(name,fn)=>routes.set(name,fn),desktopRunSource:f.manager.desktopRunSource,bundledRuntimeId:()=>runtimeId});
 const ref={connectionId:'conn-A',profileId:'A',profileVersion:1};
 const read=routes.get('compute.managed.runRecords'),observe=routes.get('compute.managed.readRun');
 const request={...ref,sourceId:id,generation:'active-channel',kind:'cluster',runId:oldId,operation:'observation'};
 const list=await read(ref);
 assert.deepEqual(list.cluster,[first,second]);
 assert.deepEqual(list.local,[local]);
 assert.deepEqual(await observe({...request,originalSourceId:firstSource}),first);
 const originalLocal={...request,kind:'local',originalSourceId:firstSource};
 assert.deepEqual(await observe({...originalLocal,operation:'status'}),local);
 assert.deepEqual(await observe({...originalLocal,operation:'log',offset:0}),{text:'Original local log',offset:12});
 assert.deepEqual(await observe({...request,originalSourceId:secondSource,operation:'inspect'}),second);
 assert.equal((await observe({...request,originalSourceId:firstSource,operation:'inspect'})).job_id,'9001');
 assert.equal(calls.at(-1).data.run_id,first.id);
 const count=calls.length;
 await assert.rejects(observe({...request,originalSourceId:'3'.repeat(64)}),/managed_compute_run_source_changed/);
 assert.equal(calls.length,count);
 const owner=f.owner,toolCallId='dsh-call-'+'e'.repeat(64);
 f.turn(owner,'使用材料中心');
 assert.equal((await f.manager.acquire(owner,{resourceId:'ssh:A',access:'service'})).status,'acquired');
 const attempt=submitAttempts.begin(owner,{sourceId:firstSource,kind:'cluster-run',resourceId:'ssh:A',runId:oldId},'old-turn',toolCallId,'old-chat-turn');
 submitAttempts.finish(attempt);
 const reconcile=()=>submitAttempts.observeToolRun(toolCallId,()=>({context:owner,revision:1}),f.manager.serviceRequest);
 assert.deepEqual(await reconcile(),{state:'observed',observedSourceId:id,observedRunId:first.id,jobId:'9001'});
 assert.equal(calls.at(-1).data.run_id,first.id);
 assert.equal(calls.at(-1).mcp,false);
 authorizedRun=false;
 const denied=calls.filter(call=>call.target==='/api/maintenance/migrated-run').length;
 await assert.rejects(reconcile(),/managed_compute_run_source_changed/);
 assert.equal(calls.filter(call=>call.target==='/api/maintenance/migrated-run').length,denied);
 activeWorkspace={...workspace,workspaceId:'different-workspace'};
 await assert.rejects(observe({...request,originalSourceId:firstSource}),/ssh_workspace_changed/);
});

test('a missing SSH capability grant is confirmed in the conversation before opening a scoped shell',async t=>{
 const requested=deferred(),decision=deferred();let denied=false;
 const workspace={resourceId:'fixed-resource',workspaceId:'fixed-workspace',root:'/work',account:'fixture',hostIdentity:{hostname:'fixture'}};
 const f=fixture(t,{authorizeTerminal:()=>denied?'denied':false,
  terminalAuthorization:{input:async()=>({accepted:true})},resourceWorkspace:{assertHandoff:async()=>workspace,
   publicWorkspace:value=>value,resolveHostedResourceWorkspace:()=>workspace},
  requestTerminalApproval(scope,resource,access){requested.resolve({scope,resource,access});return decision.promise;}});
 await f.publish('A');
 f.turn(f.owner,'使用材料中心');
 const operation=f.manager.acquire(f.owner,{resourceId:'ssh:A',access:'terminal'});
 const {scope,resource,access}=await requested.promise;
 assert.equal(scope.threadId,f.owner.threadId);assert.equal(resource.resourceId,'ssh:A');assert.equal(resource.workspace.root,'/work');
 assert.equal(access,'terminal');assert.equal(f.calls.length,0);
 decision.resolve(true);
 assert.equal((await operation).status,'acquired');
 assert.equal(f.calls.filter(call=>call.op==='open').length,1);
 denied=true;
 await assert.rejects(f.manager.acquire(f.owner,{resourceId:'ssh:A',access:'terminal'}),/grant_required/);
 assert.equal(f.calls.filter(call=>call.op==='open').length,1);
});

test('publication retains independent hosts and grants exactly one distinct PTY per provider, conversation and resource',async t=>{
 const f=fixture(t),{manager,owner}=f;
 f.states.get('conn-A').authentication='pending';
 await assert.rejects(f.publish('A'),/authentication_required/);
 f.states.get('conn-A').authentication='verified';
 await Promise.all([f.publish('A'),f.publish('B')]);
 const foreign=fixtureScope('codex','chat-2','other-project');
 const inventory=await manager.list(foreign);
 assert.deepEqual(inventory.resources.map(row=>[row.kind,row.canAcquire]),[['ssh',false],['ssh',false]]);
 assert.doesNotMatch(JSON.stringify(inventory),/private|conn-A|secret|targetFingerprint/);
 f.turn(foreign,'用材料中心');
 await assert.rejects(manager.acquire(foreign,{resourceId:'ssh:A'}),/project_grant_required/);
 f.turn(owner,'用材料中心和图形中心分别跑');
 const [a,b]=await Promise.all([manager.acquire(owner,{resourceId:'ssh:A'}),manager.acquire(owner,{resourceId:'ssh:B'})]);
 assert.notEqual(a.terminal.sessionId,b.terminal.sessionId);
 const other=fixtureScope('deepseek','chat');
 f.turn(other,'用材料中心');
 const otherA=await manager.acquire(other,{resourceId:'ssh:A'});
 assert.notEqual(otherA.terminal.sessionId,a.terminal.sessionId);
 await assert.rejects(manager.callTerminalTool('write_compute_terminal',{session_id:a.terminal.sessionId,request_id:'other',data:'fixture'},other),/lease_required/);
 f.turn(owner,'继续');
 assert.deepEqual((await manager.acquire(owner,{resourceId:'ssh:A'})).terminal,a.terminal);
 assert.equal(f.calls.filter(row=>row.op==='open').length,3);
 assert.deepEqual((await manager.callTerminalTool('list_compute_terminals',{},owner)).sessions.map(s=>s.resourceId),['ssh:A','ssh:B']);
 const released=await manager.release(owner,{resourceId:'ssh:A'});
 assert.equal(released.terminalClosed,true);
 assert.deepEqual((await manager.callTerminalTool('list_compute_terminals',{},owner)).sessions.map(s=>s.resourceId),['ssh:B']);
 assert.equal((await manager.callTerminalTool('list_compute_terminals',{},other)).sessions.length,1);
});

test('adding a workflow retains the original chat channel and inspection without granting a new resource or project',async t=>{
 const entries=new Map(),revocation=new Map(),observed=[];
 const catalog={get:(kind,id)=>entries.get(kind+id),put:(kind,id,value)=>entries.set(kind+id,value),remove:(kind,id)=>entries.delete(kind+id),list:()=>[]};
 const policy=managedProjectAccess({catalog});
 const services={ssh:async resource=>({
  id:'service-'+resource.profileId,verify:async()=>({}),
  async forward(_method,target,_payload,_mcp,_timeout,assertCurrent){
   if(target==='/api/projects'){
    await revocation.get(resource.profileId)?.promise;
    assertCurrent?.();
    return {status:200,data:[]};
   }
   observed.push(target);
   throw Error('Unexpected scheduler action');
  },
 })};
 const f=fixture(t,{services,selectionCatalog:catalog,authorizeTerminal:policy.terminalDecision,terminalPolicyRevision:policy.terminalRevision});
 const {manager}=f;
 await Promise.all([f.publish('A'),f.publish('B')]);
 const ordinary={...f.owner,taskId:null};
 f.turn(ordinary,'检查材料中心的队列');
 const original=await manager.acquire(ordinary,{resourceId:'ssh:A'});
 await manager.acquire(ordinary,{resourceId:'ssh:A',access:'service'});
 assert.equal((await manager.inspectService(ordinary,'ssh:A')).project_access,'project_missing');
 assert.deepEqual((await manager.callTerminalTool('list_compute_terminals',{},ordinary)).sessions,[original.terminal]);
 const planning={...ordinary,taskId:'the-workflow'};
 f.turn(planning,'继续制定流程，先不提交计算');
 assert.equal((await manager.acquire(planning,{resourceId:'ssh:A'})).reused,true);
 assert.deepEqual((await manager.callTerminalTool('list_compute_terminals',{},planning)).sessions,[original.terminal]);
 const write={session_id:original.terminal.sessionId,request_id:'fixture-write',action:'type',data:'pwd'};
 assert.equal((await manager.callTerminalTool('write_compute_terminal',write,planning)).accepted,true);
 assert.equal((await manager.inspectService(planning,'ssh:A')).project_access,'project_missing');
 await assert.rejects(manager.resolveService(planning,'ssh:A'),/project_grant_required/);
 assert.equal(f.calls.filter(({op})=>op==='open').length,1);
 const other={...planning,threadId:'other-chat'};
 await assert.rejects(manager.callTerminalTool('write_compute_terminal',write,other),/lease_required/);
 await assert.rejects(manager.inspectService({...planning,projectId:'different-project'},'ssh:A'),/lease_required/);
 f.turn(planning,'请用图形中心');
 await assert.rejects(manager.acquire(planning,{resourceId:'ssh:B'}),/project_grant_required/);
 f.turn(planning,'改用图形中心');
 await assert.rejects(manager.callTerminalTool('write_compute_terminal',write,planning),/user_instruction_required/);
 assert.deepEqual((await manager.callTerminalTool('list_compute_terminals',{},planning)).sessions,[]);
 assert.equal((await manager.list(planning)).resources.length,2);
 f.turn(planning,'不要用 ssh:A');
 await assert.rejects(manager.callTerminalTool('write_compute_terminal',write,planning),/user_instruction_required/);
 f.turn(planning,'继续核对材料中心');
 const pending=deferred();
 revocation.set('A',pending);
 const inspecting=manager.inspectService(planning,'ssh:A');
 // The service's project read can arrive after the human withdraws the
 // original project capability. It cannot revive that lease.
 const a=f.stored.get('A');
 policy.set(ordinary.projectId,{...a,profileId:a.id,targetFingerprint:resourceFingerprint(a)},false);
 pending.resolve();
 await assert.rejects(inspecting,/project_grant_required/);
 await assert.rejects(manager.callTerminalTool('write_compute_terminal',write,planning),/project_grant_required/);
 assert.equal(f.calls.filter(({op})=>op==='input').length,1);
 assert.deepEqual(observed,[]);
});

test('a project-free chat keeps its acquired service and requires a genuine target receipt after planning starts',async t=>{
 const catalog={get:()=>null};
 const services={ssh:async resource=>({id:'service-'+resource.profileId,verify:async()=>({})})};
 const f=fixture(t,{services,authorizeTerminal:managedProjectAccess({catalog}).terminalDecision});
 await f.publish('A');
 const ordinary={...f.owner,taskId:null,projectId:null},planning={...ordinary,taskId:'draft'};
 f.turn(ordinary,'检查材料中心的队列');
 await f.manager.acquire(ordinary,{resourceId:'ssh:A',access:'service'});
 f.turn(planning,'继续写流程');
 const access=await f.manager.inspectService(planning,'ssh:A');
 assert.equal(access.project_access,'unobserved');
 assert.equal(access.terminal_available,false);
 const terminal=await f.manager.acquire(planning,{resourceId:'ssh:A',access:'terminal'});
 assert.equal(terminal.status,'terminal_unavailable');
 assert.equal(terminal.code,'managed_compute_project_grant_required');
 await assert.rejects(f.manager.resolveService(planning,'ssh:A'),/project_observation_failed/);
 assert.equal(f.calls.filter(({op})=>op==='open').length,0);
});

test('a project change identifies the old conversation channel and leaves the SSH resource available after releasing it',async t=>{
 const f=fixture(t,{services:{ssh:async resource=>({id:'service-'+resource.profileId,verify:async()=>({})})}});
 const {manager,owner}=f;
 const ordinary={...owner,taskId:null,projectId:null};
 await f.publish('A');
 f.turn(ordinary,'检查材料中心');
 assert.equal((await manager.acquire(ordinary,{resourceId:'ssh:A',access:'service'})).status,'acquired');
 f.turn(owner,'请用「材料中心」核对当前项目');
 await assert.rejects(manager.acquire(owner,{resourceId:'ssh:A',access:'service'}),{
  message:'managed_compute_resource_project_changed',operationNotStarted:true,
 });
 const [old]=manager.consoleEntries().channels;
 assert.equal(old.projectId,null);
 assert.equal((await manager.releaseFromConsole(old)).status,'released');
 f.turn(owner,'请用「材料中心」继续核对当前项目');
 const replacement=await manager.acquire(owner,{resourceId:'ssh:A',access:'service'});
 assert.equal(replacement.status,'acquired');
 const [current]=manager.consoleEntries().channels;
 assert.equal(current.projectId,owner.projectId);
 assert.equal(current.connectionId,old.connectionId);
 assert.notEqual(current.leaseId,old.leaseId);
});

test('an acquisition already authorized in chat reconciles a late shell under the planning turn',async t=>{
 const f=fixture(t,{authorizeTerminal:managedProjectAccess({catalog:{get:()=>null}}).terminalDecision});
 const {manager}=f;
 await f.publish('A');
 let chatCurrent=true;
 const chat={...f.owner,taskId:null,projectId:null,checkCurrent:()=>chatCurrent};
 const plan={...f.owner,taskId:'workflow',projectId:null};
 f.turn(chat,'请用材料中心');
 const pause=f.pauseOpen();
 const first=assert.rejects(manager.acquire(chat,{resourceId:'ssh:A'}),/context_changed/);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.calls.filter(({op})=>op==='open').length,1);
 chatCurrent=false;
 manager.recordUserTurn({...plan,text:'请根据已经讨论的目标制定流程',turnId:'planning',planningMode:true});
 const inventory=await manager.list(plan);
 assert.equal(inventory.resources[0].acquired,false);
 assert.equal(inventory.resources[0].canAcquire,true);
 const after=manager.acquire(plan,{resourceId:'ssh:A'});
 await new Promise(resolve=>setImmediate(resolve));
 pause.resolve();
 await first;
 assert.equal((await after).status,'acquired');
 assert.deepEqual(f.calls.filter(({op})=>['open','close'].includes(op)).map(({op})=>op),['open','close','open']);
 assert.equal(f.shells.size,1);
});

test('reconnect verifies a recorded target and capability, unlike a discovery-only observation',async t=>{
 const rows=new Map(),catalog={get:(kind,id)=>rows.get(kind+id),put:(kind,id,value)=>rows.set(kind+id,value),remove:(kind,id)=>rows.delete(kind+id),list:()=>[]};
 const policy=managedProjectAccess({catalog});
 const f=fixture(t,{selectionCatalog:catalog,authorizeTerminal:policy.terminalDecision,terminalPolicyRevision:policy.terminalRevision});
 const chat={...f.owner,taskId:null},plan={...f.owner,taskId:'workflow'};
 const listed={...chat,threadId:'listed-in-chat'};
 await f.publish('A');
 f.turn(chat,'请用材料中心');
 await f.manager.acquire(chat,{resourceId:'ssh:A'});
 f.turn(listed,'请用材料中心');
 await f.manager.list(listed);
 await f.manager.stop();
 const restarted=f.make();
 t.after(()=>restarted.stop());
 f.states.get('conn-A').authentication='pending';
 await assert.rejects(f.publish('A','conn-A',restarted),/authentication_required/);
 f.states.get('conn-A').authentication='verified';
 await f.publish('A','conn-A',restarted);
 restarted.recordUserTurn({...plan,text:'请根据已有讨论制定流程',turnId:'after-restart',planningMode:true});
 assert.deepEqual((await restarted.list(plan)).resources.map(r=>[r.acquired,r.canAcquire]),[[false,true]]);
 assert.equal((await restarted.acquire(plan,{resourceId:'ssh:A'})).status,'acquired');
 const listedPlan={...listed,taskId:'other-workflow'};
 f.turn(listedPlan,'继续设计',undefined,restarted);
 await assert.rejects(restarted.acquire(listedPlan,{resourceId:'ssh:A'}),/project_grant_required/);
 await assert.rejects(restarted.release({...plan,projectId:'other'}, {resourceId:'ssh:A'}),/lease_required/);
 await restarted.release(plan,{resourceId:'ssh:A'});
 await assert.rejects(restarted.acquire(plan,{resourceId:'ssh:A'}),/project_grant_required/);
 assert.equal(f.calls.filter(({op})=>op==='open').length,2);
});

test('711cb9a6: revoking a project while its terminal decision is pending prevents channel dispatch',t=>checkGenerated(async ({pick,index})=>{
 const rows=new Map(),catalog={get:(kind,id)=>rows.get(kind+id),put:(kind,id,value)=>rows.set(kind+id,value)};
 const policy=managedProjectAccess({catalog}),entered=deferred(),continuePolicy=deferred();
 const f=fixture(t,{authorizeTerminal:async(scope,resource)=>{
  const captured=policy.terminalDecision(scope,resource);
  entered.resolve();await continuePolicy.promise;return captured;
 },terminalPolicyRevision:policy.terminalRevision});
 const target=pick(['A','B']),resource=f.stored.get(target);
 const concrete={...resource,profileId:target,targetFingerprint:resourceFingerprint(resource)};
 await f.publish(target);policy.set(f.owner.projectId,concrete,true);
 f.turn(f.owner,'请用'+resource.name,`property-turn-${index}`);
 const acquisition=assert.rejects(f.manager.acquire(f.owner,{resourceId:`ssh:${target}`}),/project_grant_required/);
 await entered.promise;
 policy.set(f.owner.projectId,concrete,false);continuePolicy.resolve();await acquisition;
 assert.deepEqual(f.calls.filter(({op})=>op==='open'),[]);assert.equal(f.shells.size,0);
 assert.equal(f.manager.snapshot().find(row=>row.resourceId===`ssh:${target}`).connectionId,`conn-${target}`);
}));

test('an awaited terminal authorization cannot outlive explicit project revocation',async t=>{
 const rows=new Map(),catalog={get:(kind,id)=>rows.get(kind+id),put:(kind,id,value)=>rows.set(kind+id,value)};
 const policy=managedProjectAccess({catalog}),entered=deferred(),continuePolicy=deferred();
 const f=fixture(t,{authorizeTerminal:async(scope,resource)=>{
  const captured=policy.terminalDecision(scope,resource);
  entered.resolve();await continuePolicy.promise;
  return captured;
 },terminalPolicyRevision:policy.terminalRevision});
 await f.publish('A');
 const a=f.stored.get('A'),concrete={...a,profileId:a.id,targetFingerprint:resourceFingerprint(a)};
 policy.set(f.owner.projectId,concrete,true);
 f.turn(f.owner,'请用材料中心');
 const acquired=f.manager.acquire(f.owner,{resourceId:'ssh:A'});
 await entered.promise;
 policy.set(f.owner.projectId,concrete,false);
 continuePolicy.resolve();
 await assert.rejects(acquired,/project_grant_required/);
 assert.equal(f.calls.filter(({op})=>op==='open').length,0);
});

test('a pending terminal acquisition sees policy changes committed through another SQLite connection',t=>checkGenerated(async ({index,integer,pick})=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'managed-terminal-policy-'));
 const reader=new Catalog(root),writer=new Catalog(root);
 const policy=managedProjectAccess({catalog:reader}),settings=managedProjectAccess({catalog:writer});
 const entered=deferred(),resume=deferred();
 let hold=true;
 const f=fixture(t,{authorizeTerminal:async (scope,resource)=>{
  const decision=policy.terminalDecision(scope,resource);
  if(hold){hold=false;entered.resolve();await resume.promise;}
  return decision;
 },terminalPolicyRevision:policy.terminalRevision});
 const projectId=`project-${integer(1,1000)}-${index}`,scope={...f.owner,projectId};
 const target=pick(['A','B']),otherTarget=target==='A'?'B':'A';
 const descriptor=id=>({...f.stored.get(id),profileId:id,targetFingerprint:resourceFingerprint(f.stored.get(id))});
 const resource=descriptor(target),reference={resourceId:`ssh:${target}`};
 const change=index%4;
 try{
  await f.publish(target);
  if(index%8<4)writer.put('managed-project-terminal-access',JSON.stringify([projectId,target]),{
   projectId,profileId:target,target:resource.targetFingerprint,allowed:true
  });
  else settings.set(projectId,resource,true);
  f.turn(scope,'请用'+resource.name,`sqlite-policy-${index}`);
  const outcome=f.manager.acquire(scope,reference).then(result=>({result}),error=>({error}));
  await entered.promise;
  try{
   if(change===0){settings.set(projectId,resource,false);settings.set(projectId,resource,true);}
   if(change===1)settings.set(projectId,resource,false);
   if(change===2)settings.set(projectId+'-unrelated',resource,false);
   if(change===3)settings.set(projectId,descriptor(otherTarget),false);
  }finally{resume.resolve();}
  const {result,error}=await outcome;
  assert.equal(f.calls.filter(({op})=>op==='open').length,change<2?0:1,'terminal open dispatches');
  if(change<2)assert.match(error?.message??'',/project_grant_required/);
  else assert.ifError(error);
  if(change===1)assert.equal(policy.terminalDecision(scope,resource),'denied');
  else{
   assert.equal(policy.terminalDecision(scope,resource),true);
   if(change===0)assert.equal((await f.manager.acquire(scope,reference)).status,'acquired');
   else assert.equal(result.status,'acquired');
   assert.equal(f.calls.filter(({op})=>op==='open').length,1);
  }
 }finally{
  await f.manager.stop();
  reader.db.close();writer.db.close();fs.rmSync(root,{recursive:true,force:true});
 }
}));

test('a terminal inventory retains only current channels after asynchronous observation',t=>checkGenerated(async ({index,pick})=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'managed-terminal-inventory-'));
 const reader=new Catalog(root),writer=new Catalog(root);
 const policy=managedProjectAccess({catalog:reader}),settings=managedProjectAccess({catalog:writer});
 const f=fixture(t,{authorizeTerminal:policy.terminalDecision,terminalPolicyRevision:policy.terminalRevision});
 const first=pick(['A','B']),second=first==='A'?'B':'A';
 const change=['revoke','regrant','unrelated','release'][index%4];
 const checked=index%8<4&&change!=='release'?first:second;
 const scope={...f.owner,projectId:`terminal-inventory-${index}`};
 const descriptor=id=>({...f.stored.get(id),profileId:id,targetFingerprint:resourceFingerprint(f.stored.get(id))});
 const entered=deferred(),resume=deferred();
 try{
  for(const id of [first,second]){
   await f.publish(id);
   settings.set(scope.projectId,descriptor(id),true);
  }
  f.turn(scope,'用材料中心和图形中心分别跑');
  const original=(await f.manager.acquire(scope,{resourceId:`ssh:${first}`})).terminal;
  const other=(await f.manager.acquire(scope,{resourceId:`ssh:${second}`})).terminal;
  const shell=f.connections.managedShell.bind(f.connections);
  f.connections.managedShell=async(op,ref)=>{
   const state=await shell(op,ref);
   if(op==='state'&&ref.profileId===checked){entered.resolve();await resume.promise;}
   return state;
  };
  const from=f.calls.length;
  const pending=f.manager.callTerminalTool('list_compute_terminals',{},scope);
  await entered.promise;
  try{
   if(change==='release')assert.equal((await f.manager.release(scope,{resourceId:original.resourceId})).status,'released');
   else if(change==='unrelated')settings.set(scope.projectId+'-other',descriptor(first),false);
   else{
    settings.set(scope.projectId,descriptor(first),false);
    if(change==='regrant')settings.set(scope.projectId,descriptor(first),true);
   }
  }finally{resume.resolve();}
  assert.deepEqual((await pending).sessions,change==='unrelated'?[original,other]:[other]);
  assert.deepEqual(f.calls.slice(from).filter(entry=>entry.op==='state').map(entry=>entry.ref.profileId),[first,second]);
  assert.deepEqual(f.calls.slice(from).filter(entry=>entry.op!=='state').map(entry=>entry.op),change==='release'?['close']:[]);
 }finally{
  await f.manager.stop();
  reader.db.close();writer.db.close();fs.rmSync(root,{recursive:true,force:true});
 }
}));

test('an ambiguous target change still offers eligible candidates without dispatching either',async t=>{
 const f=fixture(t);
 f.stored.get('A').name='同名中心';
 f.stored.get('B').name='同名中心';
 await Promise.all([f.publish('A'),f.publish('B')]);
 f.turn(f.owner,'改用同名中心');
 const result=await f.manager.acquire(f.owner,{alias:'同名中心'});
 assert.equal(result.status,'choice_required');
 assert.deepEqual(new Set(result.candidates.map(row=>row.resourceId)),new Set(['ssh:A','ssh:B']));
 assert.equal(f.calls.filter(({op})=>op==='open').length,0);
});

test('an authenticated terminal lease permits ordinary skill saves for that account without a job service',async t=>{
 const registration=Object.fromEntries(['A','B'].map((id,index)=>[id,{
  profileId:id,resourceId:String(index+1).repeat(64),workspaceId:String(index+4).repeat(64),
  account:'same-name',hostIdentity:{hostname:id,uid:1001,machineId:id},root:'/workspace/'+id,
 }]));
 const f=fixture(t,{resourceWorkspace:{
  assertHandoff:async({profileId})=>registration[profileId],
  publicWorkspace:value=>value,
  resolveHostedResourceWorkspace:(id,{profileId})=>registration[profileId]?.resourceId===id?registration[profileId]:null,
 }});
 const {manager,owner,projectSkills}=f;
 projectSkills.resolveResource=manager.resolveSkillLibrary;
 await Promise.all([f.publish('A'),f.publish('B')]);
 f.turn(owner,'用材料中心');
 await manager.acquire(owner,{resourceId:'ssh:A'});
 const name='tool-handbook',body='---\nname: '+name+'\ndescription: Read this resource handbook.\n---\n\nNotes for this account.';
 const args={scope:'resource',resource_id:'ssh:A',name,body,expected_sha256:null};
 const archived=await projectSkills.call('write_project_skill',args,owner);
 assert.match(archived.path,/resource-[a-f0-9]{64}[/\\]tool-handbook[/\\]SKILL\.md$/);
 await assert.rejects(()=>projectSkills.call('write_project_skill',{...args,resource_id:'ssh:B'},owner),/lease_required/);
 await assert.rejects(()=>projectSkills.call('write_project_skill',args,owner),/Skill revision changed/);
 const changed=await projectSkills.call('write_project_skill',{...args,body:body+'\nMore notes.',expected_sha256:archived.sha256},owner);
 assert.notEqual(changed.sha256,archived.sha256);
 const newRoot=projectSkills.prepareRoot(path.join(path.dirname(projectSkills.root),path.basename(projectSkills.root)+'-migrated'));
 t.after(()=>fs.rmSync(newRoot,{recursive:true,force:true}));
 projectSkills.root=newRoot;
 assert.equal((await projectSkills.call('read_project_skill',{scope:'resource',resource_id:'ssh:A',name},owner)).sha256,changed.sha256);
 f.states.get('conn-A').authentication='lost';
 await assert.rejects(()=>projectSkills.call('write_project_skill',{...args,expected_sha256:changed.sha256},owner),/unavailable/);
});

test('a user-selected alias uses the stable profile after rename and requires confirmation after the target changes',async t=>{
 const f=fixture(t),{manager,owner,aliases}=f;
 await f.publish('A');await f.publish('B');
 f.turn(owner,'用学校集群');
 const selection=await manager.acquire(owner,{alias:'学校集群'});
 assert.equal(selection.status,'choice_required');
 assert.equal(selection.candidates.length,2);
 assert.equal(aliases.read('学校集群',()=>true),null);
 assert.deepEqual(await manager.acquire(owner,{resourceId:'ssh:B'}),selection);
 assert.deepEqual(manager.capture(owner.provider,owner.threadId).resources,[]);
 f.turn(owner,'材料中心');
 const chosen=await manager.acquire(owner,{alias:'学校集群'});
 assert.equal(chosen.resource.profileId,'A');
 assert.deepEqual(aliases.read('学校集群',()=>true),{alias:'学校集群',profileId:'A',targetFingerprint:resourceFingerprint(f.stored.get('A'))});
 const doc=f.projectSkills.call('read_project_skill',{scope:'user',name:'compute-resource-aliases'},owner);
 assert.doesNotMatch(doc.body,/private-|secret\/key|conn-A/);
 assert.throws(()=>f.projectSkills.call('write_project_skill',{scope:'user',name:'compute-resource-aliases',expected_sha256:doc.sha256,body:doc.body},owner),/human resource choice/);

 await manager.revokeConnection({connectionId:'conn-A'});
 const renamed={...f.stored.get('A'),version:2,name:'材料科学中心'};
 f.stored.set('A',renamed);f.states.set('conn-A2',verified('conn-A2',renamed));
 await f.publish('A','conn-A2');
 const another=fixtureScope('kimi','chat-2');
 f.turn(another,'用学校集群');
 assert.equal((await manager.acquire(another,{alias:'学校集群'})).resource.name,'材料科学中心');
 await manager.revokeConnection({connectionId:'conn-A2'});
 const moved={...renamed,version:3,host:'changed.invalid'};
 f.stored.set('A',moved);f.states.set('conn-A3',verified('conn-A3',moved));
 await f.publish('A','conn-A3');
 f.turn(another,'用学校集群');
 const replacement=await manager.acquire(another,{alias:'学校集群'});
 assert.equal(replacement.status,'choice_required');
 assert.deepEqual(await manager.acquire(another,{resourceId:'ssh:A'}),replacement);
 assert.deepEqual(manager.capture(another.provider,another.threadId).resources,[]);
 f.turn(another,'材料科学中心');
 assert.equal((await manager.acquire(another,{alias:'学校集群'})).resource.profileId,'A');
 assert.equal(aliases.read('学校集群',()=>true).targetFingerprint,resourceFingerprint(moved));
});

test('confirmed alias storage honors the 0.1.12 built-in skill boundary',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'managed-builtin-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const projectSkills=new ProjectSkills({root:directory,bundledRoot:directory,current:()=>null});
 const aliases=createManagedComputeAliases({projectSkills});
 assert.throws(()=>aliases.read('fixture',()=>true),/separate from the built-in/);
 assert.deepEqual(fs.readdirSync(directory),[]);
});

test('generic user choice is temporary and old clarification replies cannot authorize a fresh or unrelated turn',async t=>{
 const f=fixture(t),{manager,owner}=f;
 await f.publish('A');
 f.turn(owner,'用集群');
 assert.equal((await manager.acquire(owner,{alias:'集群'})).resource.profileId,'A');
 assert.equal(f.aliases.read('集群',()=>true),null);
 await manager.release(owner,{resourceId:'ssh:A'});
 await f.publish('B');
 f.turn(owner,'用学校集群','question');
 const pending=await manager.acquire(owner,{alias:'学校集群'});
 assert.equal(pending.status,'choice_required');
 f.turn(owner,'材料中心','first-answer');
 f.turn(owner,'这不是资源选择','latest');
 f.turn(owner,'材料中心','first-answer');
 await assert.rejects(manager.acquire(owner,{alias:'学校集群'}),/instruction_required/);
 assert.equal(f.aliases.read('学校集群',()=>true),null);
 f.turn(owner,'如何使用材料中心');
 await assert.rejects(manager.acquire(owner,{resourceId:'ssh:A'}),/instruction_required/);
});

test('release during pending acquisition fences the late shell and never releases another conversation',async t=>{
 const f=fixture(t),{manager,owner}=f;
 await f.publish('A');
 const other=fixtureScope('codex','chat-2');f.turn(other,'用材料中心');
 await manager.acquire(other,{resourceId:'ssh:A'});
 f.turn(owner,'用材料中心');
 const paused=f.pauseOpen(),pending=manager.acquire(owner,{resourceId:'ssh:A'});
 await new Promise(resolve=>setImmediate(resolve));
 const duplicate=manager.acquire(owner,{resourceId:'ssh:A'});
 await new Promise(resolve=>setImmediate(resolve));
 const rejected=Promise.allSettled([pending,duplicate]);
 assert.equal((await manager.release(owner,{resourceId:'ssh:A'})).terminalClosed,true);
 paused.resolve();
 assert.deepEqual((await rejected).map(result=>result.status),['rejected','rejected']);
 assert.equal(f.calls.filter(row=>row.op==='open').length,2);
 assert.equal((await manager.callTerminalTool('list_compute_terminals',{},other)).sessions.length,1);
 assert.equal(f.shells.size,1);
});

test('capacity and connection loss are isolated per host and idle retirement leaves authenticated resources visible',async t=>{
 const f=fixture(t),{manager}=f;
 await f.publish('A');await f.publish('B');
 const owners=Array.from({length:5},(_,index)=>fixtureScope('compatible','scope-'+index));
 for(const scope of owners)f.turn(scope,'用材料中心和图形中心');
 await Promise.all(owners.slice(0,4).map(scope=>manager.acquire(scope,{resourceId:'ssh:A'})));
 await assert.rejects(manager.acquire(owners[4],{resourceId:'ssh:A'}),/session_limit/);
 await manager.acquire(owners[4],{resourceId:'ssh:B'});
 f.states.get('conn-A').status='unavailable';f.states.get('conn-A').authentication='lost';
 await manager.sweep({idleMs:60000});
 assert.deepEqual(manager.snapshot().map(row=>row.resourceId),['ssh:B']);
 assert.equal(f.shells.size,1);
 f.time(100000);await manager.sweep({idleMs:60000});
 assert.equal(manager.snapshot()[0].terminalAvailable,4);
 assert.equal(f.shells.size,0);
});

test('a first manual publication retries a timed-out proof once on its exact SSH connection',async t=>{
 const calls=[],registration={root:'/host/AIMatterLab',workspaceId:'a'.repeat(64)};
 const f=fixture(t,{resourceWorkspace:{async assertHandoff(ref,check){
  check();calls.push(['workspace',ref.connectionId]);return registration;
 },publicWorkspace:value=>value}});
 const state=f.connections.state;
 f.connections.state=async value=>{
  const {connectionId}=value;
  calls.push(['proof',connectionId]);
  if(calls.length===1||connectionId==='conn-B')throw Error('ssh_control_timeout');
  return state(value);
 };
 const [published,duplicate]=await Promise.all([f.publish('A'),f.publish('A')]);
 assert.equal(published.connectionId,'conn-A');
 assert.deepEqual(duplicate,published);
 await assert.rejects(f.publish('B'),/ssh_control_timeout/);
 assert.deepEqual(calls,[['proof','conn-A'],['proof','conn-A'],['workspace','conn-A'],['proof','conn-B'],['proof','conn-B']]);
 assert.deepEqual(f.manager.snapshot().map(value=>value.connectionId),['conn-A']);
});

test('an uncertain SSH proof leaves a published resource and its existing lease intact',async t=>{
 const f=fixture(t),{manager,owner}=f;
 await Promise.all([f.publish('A'),f.publish('B')]);
 f.turn(owner,'用材料中心');await manager.acquire(owner,{resourceId:'ssh:A'});
 const state=f.connections.state;
 for(const code of ['ssh_control_timeout','ssh_control_unavailable']){
  f.connections.state=async value=>{if(value.connectionId==='conn-A')throw Error(code);return state(value);};
  await manager.sweep({idleMs:60000});
  assert.deepEqual(manager.snapshot().map(value=>value.resourceId),['ssh:A','ssh:B']);
  assert.equal(f.shells.size,1);assert.equal(f.calls.filter(value=>value.op==='close').length,0);
  await assert.rejects(f.publish('A'),new RegExp(code));
 }
 f.connections.state=state;
 assert.equal((await f.publish('A')).connectionId,'conn-A');
});

test('a private service control timeout keeps the original source for the next verified request',async t=>{
 let verificationError=null,attachments=0,forwarded=0,closed=0;
 const health={resource_tool_schema:1};
 async function verify(){
  if(verificationError)throw Error(verificationError);
  return health;
 }
 const services={ssh:async()=>{
  attachments++;
  return {id:'original',generation:'original-channel',health,verify,
   close(){closed++;},
   async forward(_method,_target,_data,_mcp,_timeout,beforeDispatch){
    const observed=await verify();
    beforeDispatch?.(observed);
    forwarded++;
    return {status:200,data:{targets:[]}};
   }};
 }};
 const {manager,publish}=fixture(t,{services});
 await publish('A');
 assert.equal((await manager.refreshService({connectionId:'conn-A'})).id,'original');
 const [source]=manager.listSources();
 const listTools=()=>source.request('POST','/api/resource-tools/list',{});

 verificationError='ssh_control_timeout';
 await assert.rejects(listTools(),/ssh_control_timeout/);
 await assert.rejects(manager.observeConsoleService({resourceId:'ssh:A',generation:source.generation}),/ssh_control_timeout/);
 await manager.sweep({idleMs:60000});
 assert.equal(manager.listSources()[0]?.generation,source.generation);
 assert.equal(await manager.refreshService({connectionId:'conn-A'}),null);
 assert.equal(manager.listSources()[0]?.generation,source.generation);
 assert.equal(attachments,1);
 assert.equal(forwarded,0);
 assert.equal(closed,0);

 verificationError=null;
 assert.equal(await manager.observeConsoleService({resourceId:'ssh:A',generation:source.generation}),true);
 assert.deepEqual(await listTools(),{targets:[]});
 assert.equal(forwarded,1);

 verificationError='managed_compute_service_changed';
 await manager.sweep({idleMs:60000});
 assert.equal(manager.listSources().length,0);
 assert.equal(closed,1);
});

test('failed job-service health retains its first public receipt alongside a working command lease',async t=>{
 let verifyError,attachError,verifyGate,attached=0,commands=0;
 const services={ssh:async()=>{
  if(attachError)throw Error(attachError);
  const generation='channel-'+(++attached);
  return {id:'original',generation,async verify(){if(verifyGate)await verifyGate.promise;if(verifyError)throw Error(verifyError);},
   async forward(){return {status:200,data:[]};}};
 }};
 const f=fixture(t,{services,authorizeTerminal:()=>true,resourceWorkspace:{assertHandoff:async()=>({}),publicWorkspace:value=>value},
  terminalAuthorization:{async execute({assertCurrent,verifyConnection}){
   await verifyConnection();assertCurrent();commands++;return {exit_code:0};
  }}});
 const {manager}=f,scope={...f.owner,taskId:null,projectId:null},resource_id='ssh:A';
 const args={resourceId:resource_id};
 await f.publish('A');
 await manager.refreshService({connectionId:'conn-A'});
 f.turn(scope,'检查材料中心的作业服务');
 await manager.acquire(scope,{...args,access:'service'});
 await manager.acquire(scope,{...args,access:'command'});

 const observedAt=35000;
 f.time(observedAt);verifyError='worker_health_invalid';
 await manager.sweep();
 const diagnosis={channel:'job_service',observed_at:new Date(observedAt).toISOString(),step:'health_check',reason:'worker_health_invalid'};
 const [listed]=(await manager.list(scope)).resources;
 assert.equal(listed.serviceStatus,'unavailable');
 assert.equal(listed.commandAvailable,true);
 assert.equal(listed.acquired,true);
 assert.deepEqual(listed.serviceFailure,diagnosis);
 assert.equal((await manager.acquire(scope,{...args,access:'command'})).reused,true);
 const inspected=await manager.inspectService(scope,resource_id,{probeScheduler:true});
 assert.equal(inspected.command_available,true);
 assert.equal(inspected.terminal_available,false);
 assert.equal(inspected.scheduler.reason,'service_unavailable');
 assert.deepEqual(inspected.service_failure,diagnosis);
 assert.match(inspected.next_step,/original resource.*reacquire/);
 assert.equal((await manager.callTool('run_compute_command',{resource_id,request_id:'read-one',command:'pwd'},scope)).exit_code,0);
 assert.equal(commands,1);

 async function acquisitionFailure(){
  try{await manager.acquire(scope,{...args,access:'service'});}
  catch(error){return error;}
  assert.fail('Expected job-service acquisition to fail');
 }
 attachError='raw remote error with private output';
 f.time(40000);
 assert.equal(await manager.refreshService({connectionId:'conn-A',existingOnly:true}),null);
 const failure=await acquisitionFailure();
 const blocked=JSON.parse(toolFailure(failure,{toolName:'acquire_compute_resource'}).content[0].text);
 assert.equal(blocked.code,'connection_unavailable');
 assert.equal(blocked.operation_state,'not_started');
 assert.deepEqual(blocked.service_failure,diagnosis);
 assert.doesNotMatch(JSON.stringify(blocked),/private output|correct the request/);
 const unknown=JSON.parse(toolFailure(failure,{dispatched:true,toolName:'submit_compute_run'}).content[0].text);
 assert.equal(unknown.operation_state,'unconfirmed');
 assert.equal(unknown.automatic_retry,false);
 assert.match(unknown.next_step,/reconcile the original operation/);
 assert.equal(attached,1);

 verifyError=null;attachError=null;
 await manager.refreshService({connectionId:'conn-A',existingOnly:true});
 const changed=JSON.parse(toolFailure(Error('managed_compute_service_changed')).content[0].text);
 assert.equal(changed.code,'connection_unavailable');
 assert.match(changed.next_step,/original resource.*reacquire/);
 assert.equal((await manager.acquire(scope,{...args,access:'service'})).reused,false);
 assert.equal((await manager.inspectService(scope,resource_id)).service_failure,undefined);

 verifyError='raw remote error with private output';
 await manager.sweep();
 const unclassified=(await manager.inspectService(scope,resource_id)).service_failure;
 assert.equal(unclassified.reason,'service_failure_unclassified');
 assert.doesNotMatch(JSON.stringify(unclassified),/private output/);

 verifyError=null;
 await manager.refreshService({connectionId:'conn-A',existingOnly:true});
 verifyGate=deferred();
 const refresh=manager.refreshService({connectionId:'conn-A',existingOnly:true});
 const attachments=attached;
 await manager.revokeConnection({connectionId:'conn-A'});
 verifyGate.resolve();
 assert.equal(await refresh,null);
 assert.equal(attached,attachments);
});

test('independent command authorization keeps inspection available when the retained worker grant cannot be verified',async t=>{
 const saved=new Map(),catalog={get:(_,id)=>saved.get(id),put:(_,id,row)=>saved.set(id,structuredClone(row)),remove:(_,id)=>saved.delete(id)};
 let desktop=false,observation,projectReads=0,queueReads=0;
 const binding={root:'/fixture',hostIdentity:{hostname:'fixture',uid:1000,machineId:'fixture'}};
 const cluster={id:'scheduler',version:1,transport_kind:'ssh-service-local'};
 const service={id:'worker',generation:'generation',binding,schedulerInspection:true,verify:async()=>{},
  async forward(_method,target){
   if(target==='/api/projects'){
    projectReads++;
    if(observation instanceof Error)throw observation;
    return observation??{status:200,data:[{id:'project',policy:{clusters:['scheduler']}}]};
   }
   if(target==='/api/clusters')return {status:200,data:[cluster]};
   if(target==='/api/cluster/profile')return {status:200,data:{...cluster,service_binding:{root:binding.root,...binding.hostIdentity}}};
   assert.equal(target,'/api/ssh-service/inspect-scheduler');
   queueReads++;
   return {status:200,data:{status:'observed',observed_at:100,automatic_retry:false,observations:[
    {scheduler:'slurm',status:'observed',queues:[]},{scheduler:'lsf',status:'not_found',queues:[]},
   ]}};
  }};
 const f=fixture(t,{services:{ssh:async()=>service},selectionCatalog:catalog,authorizeTerminal:()=>desktop,
  resourceWorkspace:{assertHandoff:async()=>({}),publicWorkspace:value=>value},
  terminalAuthorization:{execute:async()=>({exit_code:0})}});
 const {manager,owner}=f,resource_id='ssh:A';
 const gateway=createManagedComputeTools({resources:manager,assertWorkflow:()=>({id:owner.taskId}),authorizeTask:()=>{}});
 await f.publish('A');
 await manager.refreshService({connectionId:'conn-A'});
 f.turn(owner,'检查材料中心的作业服务');
 await gateway.call('acquire_compute_resource',{resource_id,access:'service'},owner);

 observation=Error('private remote path and credential');
 await assert.rejects(gateway.call('acquire_compute_resource',{resource_id,access:'service'},owner),error=>{
  const failure=JSON.parse(toolFailure(error).content[0].text);
  assert.equal(failure.code,'observation_unavailable');
  assert.equal(failure.project_access_step,'project_catalog');
  assert.equal(failure.project_access_http_status,undefined);
  assert.equal(failure.operation_state,'not_started');
  assert.doesNotMatch(JSON.stringify(failure),/private remote/);
  return true;
 });
 desktop=true;
 await gateway.call('acquire_compute_resource',{resource_id,access:'command'},owner);
 observation={status:503};
 const before=projectReads;
 const inspect=()=>gateway.call('inspect_compute_service',{resource_id,probe_scheduler:true},owner);
 const receipt=await inspect();
 assert.equal(receipt.project_access,'unobserved');
 assert.equal(receipt.project_access_http_status,503);
 assert.equal(receipt.command_available,true);
 assert.equal(receipt.scheduler.status,'observed');
 assert.equal(projectReads,before+1);
 assert.equal(queueReads,1);
 await assert.rejects(manager.resolveService(owner,resource_id),error=>error.projectObservationHttpStatus===503);
 desktop='denied';
 await assert.rejects(inspect(),/managed_compute_project_observation_failed/);
 assert.equal(queueReads,1);
});

test('inspection distinguishes project HTTP failures from job-service identity loss while retaining the command lease',async t=>{
 let identityChanged=false;
 const services={ssh:async()=>({id:'original',generation:'channel',async verify(){},async forward(_method,target){
  assert.equal(target,'/api/projects');
  if(identityChanged)throw Error('ssh_service_registration_identity_changed');
  return {status:503};
 }})};
 const f=fixture(t,{services,authorizeTerminal:()=>true,resourceWorkspace:{assertHandoff:async()=>({}),publicWorkspace:value=>value},
  terminalAuthorization:{execute:async()=>({exit_code:0})}});
 const {manager}=f,scope={...f.owner,taskId:null},resourceId='ssh:A';
 await f.publish('A');
 await manager.refreshService({connectionId:'conn-A'});
 f.turn(scope,'检查材料中心的作业服务');
 await manager.acquire(scope,{resourceId,access:'command'});
 await manager.acquire(scope,{resourceId,access:'service'});
 const projectFailure=await manager.inspectService(scope,resourceId);
 assert.equal(projectFailure.project_access,'unobserved');
 assert.equal(projectFailure.project_access_reason,'request_failed');
 assert.equal(projectFailure.service_status,'ready');
 assert.equal(projectFailure.service_failure,undefined);

 identityChanged=true;
 const unavailable=await manager.inspectService(scope,resourceId,{probeScheduler:true});
 assert.equal(unavailable.project_access,'unobserved');
 assert.equal(unavailable.project_access_reason,'service_unavailable');
 assert.equal(unavailable.service_status,'unavailable');
 assert.deepEqual(unavailable.service_failure,{channel:'job_service',observed_at:new Date(30000).toISOString(),
  step:'project_observation',reason:'ssh_service_registration_identity_changed'});
 assert.equal(unavailable.command_available,true);
 assert.equal(unavailable.scheduler.reason,'service_unavailable');
 assert.deepEqual((await manager.list(scope)).resources[0].serviceFailure,unavailable.service_failure);
});

test('private services verify exact registration, authorize the selected worker projects and preserve original run provenance',async t=>{
 const f=fixture(t),channels=new Map(),packets=[],starts=[];
 const health=id=>({name:'gpu-sampling-studio',execution_policy:'desktop-review-v1',root:'/owned/'+id,port:21000+id.charCodeAt(0),
  runtime:'/owned/'+id+'/runtimes/'+'a'.repeat(20),runtimeId:'a'.repeat(20),hostIdentity:{hostname:'remote-'+id,uid:1001,machineId:'machine-'+id},managed_schedule_schema:1});
 const saved=id=>({...health(id),runtimeManifestSha256:'a'.repeat(64)});
 const registration={validateReuse(profile,observed){if(observed){assert.equal(observed.root,health(profile.id).root);assert.equal(observed.runtimeManifestSha256,'a'.repeat(64));}return saved(profile.id);}};
 Object.assign(f.connections,{
  serviceState:async({connectionId})=>channels.get(connectionId)??{connectionId,profileId:connectionId.at(-1),profileVersion:1,status:'idle',serviceActive:false},
  async openService(ref,data,context){
   starts.push({ref,data,context});
   channels.set(ref.connectionId,{...ref,serviceId:'service-'+ref.profileId,status:'connected',serviceActive:true,channelKind:'private',service:saved(ref.profileId)});
  },
  async privateServiceRequest(packet){
   packets.push(packet);
   const id=packet.connectionId.at(-1),actual=health(id);
   assert.equal(packet.serviceId,'service-'+id);
   const cluster={id:'scheduler-'+id,version:2,transport_kind:'ssh-service-local'};
   let data={fixture:id};
   if(packet.target==='/api/health')data=actual;
   if(packet.target==='/api/projects')data=[{id:'project',policy:{clusters:[cluster.id]}}];
   if(packet.target==='/api/clusters')data=[cluster];
   if(packet.target==='/api/cluster/profile')data={...cluster,service_binding:{...actual.hostIdentity,root:actual.root}};
   return {status:200,data};
  }
 });
 const services=createManagedComputeServices({connections:f.connections,registration,source:'fixture',transportSource:'fixture',
  prepareResources:async(_source,value)=>value});
 const originalRef={connectionId:'conn-A',profileId:'A',profileVersion:1};
 await assert.rejects(services.ssh(originalRef,f.stored.get('A'),()=>{},{existingOnly:true}),/managed_compute_private_service_unavailable/);
 assert.deepEqual(starts,[]);
 const manager=f.make({services,authorizeTerminal:()=>false,authorizeRun:(_scope,run)=>run.resourceId==='ssh:A'&&run.runId==='run-on-A'});
 t.after(()=>manager.stop());
 await f.publish('A','conn-A',manager);await f.publish('B','conn-B',manager);
 await Promise.all(['conn-A','conn-B'].map(connectionId=>manager.refreshService({connectionId})));
 assert.deepEqual(starts.map(start=>start.data.port).sort(),[21065,21066]);
 assert(starts.every(start=>start.data.reuseOnly&&start.context.conversationChannel));
 const original=manager.listSources({scheduleReady:true});
 assert.equal(original.length,2);
 for(const source of original){
  const binding={kind:'ssh',version:2,profileId:source.profileId,profileVersion:1,...health(source.profileId)};
  assert.equal(source.id,taskForRecordIndex({authoring:{workerBinding:binding}}).workerSourceId);
  assert.equal(source.generation,'service-'+source.profileId);
 }
 f.turn(f.owner,'用材料中心和图形中心','both',manager);
 await manager.acquire(f.owner,{resourceId:'ssh:A'});await manager.acquire(f.owner,{resourceId:'ssh:B'});
 assert.deepEqual((await manager.resolveService(f.owner,'ssh:B')).clusterIds,['scheduler-B']);
 const prepare={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'prepare_cluster_run',arguments:{spec:{project_id:'project',cluster_id:'scheduler-B'}}}};
 const selected=await manager.serviceRequest(f.owner,{resourceId:'ssh:B',method:'POST',target:'/mcp',data:prepare,mcp:true});
 assert.equal(selected.data.fixture,'B');
 await assert.rejects(manager.serviceRequest(f.owner,{resourceId:'ssh:A',method:'POST',target:'/mcp',data:prepare,mcp:true}),/project_grant_required/);
 const read={jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'cluster_run_status',arguments:{run_id:'run-on-A'}}};
 await assert.rejects(manager.serviceRequest(f.owner,{resourceId:'ssh:B',method:'POST',target:'/mcp',data:read,mcp:true}),/run_source_changed/);
 assert.equal((await manager.serviceRequest(f.owner,{resourceId:'ssh:A',method:'POST',target:'/mcp',data:read,mcp:true})).data.fixture,'A');
 const sourceA=original.find(source=>source.profileId==='A'),sourceB=original.find(source=>source.profileId==='B');
 const observeRoute='/api/managed-schedules/observe-once',observe={sourceId:sourceB.id,scheduleId:'fixture-schedule',requestId:'manual-check'};
 assert.throws(()=>assertRendererWorkerRoute('POST',observeRoute));
 await assert.rejects(manager.serviceRequest(f.owner,{resourceId:'ssh:B',method:'POST',target:observeRoute,data:observe}),/invalid_request/);
 await assert.rejects(sourceA.request('POST',observeRoute,observe),/invalid_request/);
 assert.equal((await sourceB.request('POST',observeRoute,observe)).fixture,'B');
 assert.deepEqual(packets.filter(packet=>packet.target===observeRoute).map(({connectionId,data,mcp})=>({connectionId,data,mcp})),
  [{connectionId:'conn-B',data:observe,mcp:false}]);
 await manager.revokeConnection({connectionId:'conn-A'});
 await assert.rejects(sourceA.request('GET','/api/health'),/resource_unavailable/);
 assert.equal((await sourceB.request('GET','/api/health')).hostIdentity.hostname,'remote-B');
 assert.equal(packets.filter(packet=>packet.target==='/mcp').length,2);
});

test('WSL is published only after an independent original worker relay verifies its scope and runtime',async t=>{
 const f=fixture(t),runtime='/owned/wsl/runtimes/'+'b'.repeat(20),root='/owned/wsl',distribution='Test Linux',port=9042;
 f.stored.set('WSL',{id:'WSL',kind:'wsl',version:1,name:'Local',distribution,root,port});
 const observed=[],clients=[];
 function newWslClient(){
  const client={
   async restore(config,{current}){assert.equal(current(),true);observed.push(config);this.connection={};return {status:'connected'};},
   matchesTarget(config){return config.distribution===distribution&&config.workerRoot===root&&config.workerPort===port;},
   async forward(_method,target){
    const responses={'/api/health':{name:'gpu-sampling-studio',execution_policy:'desktop-review-v1',root,runtime},
     '/api/projects':[{id:'project',policy:{environments:['env']}}],'/api/environments':[{id:'env',secret:'private local environment'}]};
    return {status:200,data:responses[target]};
   },
   close(){this.connection=null;}
  };
  clients.push(client);return client;
 }
 const manager=f.make({services:createManagedComputeServices({newWslClient})});
 t.after(()=>manager.stop());
 const receipt={profileId:'WSL',profileVersion:1,distribution,root,port,runtime};
 assert.deepEqual(manager.snapshot(),[]);
 await assert.rejects(manager.publishWsl({...receipt,runtime:'/different/runtime'}),/private_service_unavailable/);
 const wsl=await manager.publishWsl(receipt);
 assert.equal(wsl.kind,'wsl');assert.equal(wsl.serviceStatus,'ready');
 assert.deepEqual(observed,[{distribution,workerRoot:root,workerPort:port},{distribution,workerRoot:root,workerPort:port}]);
 assert.equal(clients[0].connection,null);
 f.turn(f.owner,'用本地','where',manager);
 const acquired=await manager.acquire(f.owner,{alias:'本地'});
 assert.equal(acquired.terminal,undefined);
 assert.deepEqual((await manager.resolveService(f.owner,acquired.resource.resourceId)).environmentIds,['env']);
 assert.equal(manager.listSources()[0].id,taskForRecordIndex({authoring:{workerBinding:{kind:'wsl',distribution,root,port}}}).workerSourceId);
 assert.equal(manager.listSources({scheduleReady:true}).length,0);
 assert.equal(f.calls.filter(call=>call.op==='open').length,0);
 await manager.stop();assert.equal(clients[1].connection,null);
});

test('human first-use setup opens one private service on its published host without occupying or borrowing a shell',async t=>{
 const f=fixture(t),calls=[],saved=new Map(),channels=new Map();
 const health={name:'gpu-sampling-studio',execution_policy:'desktop-review-v1',root:'/fixture/data',port:34567,
  runtime:'/fixture/data/runtimes/'+'c'.repeat(20),runtimeId:'c'.repeat(20),hostIdentity:{hostname:'fixture',uid:1000,machineId:'fixture-id'}};
 const registration={
  validateReuse(profile){if(!saved.has(profile.id))throw Error('ssh_service_registration_required');return saved.get(profile.id);},
  read({profileId}){return saved.has(profileId)?{status:'configured',registration:saved.get(profileId)}:{status:'unconfigured'};},
  remember(profile,observed,tools){calls.push({registered:profile.id});assert.equal(observed.root,health.root);assert.equal(tools.count,1);saved.set(profile.id,observed);}
 };
 Object.assign(f.connections,{
  serviceState:async({connectionId})=>channels.get(connectionId)??{connectionId,profileId:connectionId.at(-1),profileVersion:1,status:'idle',serviceActive:false},
  async openService(ref,bootstrap,context){calls.push({ref,bootstrap,context});channels.set(ref.connectionId,{...ref,serviceId:'setup-'+ref.profileId,status:'connected',serviceActive:true,channelKind:'private',service:{...health,runtimeManifestSha256:'c'.repeat(64)}});},
  async privateServiceRequest(packet){return {status:200,data:packet.target==='/api/health'?health:{jsonrpc:'2.0',id:packet.data.id,result:{tools:[{name:'fixture'}]}}};}
 });
 const services=createManagedComputeServices({connections:f.connections,registration,prepareResources:async()=>({payload:{port:health.port,expected_runtime_id:health.runtimeId}})});
 const manager=f.make({services});t.after(()=>manager.stop());
 await f.publish('A','conn-A',manager);await f.publish('B','conn-B',manager);
 await manager.refreshService({connectionId:'conn-A'});
 assert.equal(manager.snapshot().find(row=>row.profileId==='A').serviceStatus,'configuration_required');
 f.turn(f.owner,'用材料中心','independent',manager);
 assert((await manager.acquire(f.owner,{resourceId:'ssh:A'})).terminal?.sessionId);
 await assert.rejects(manager.resolveService(f.owner,'ssh:A'),/ssh_service_registration_required/);
 assert.equal((await manager.callTerminalTool('list_compute_terminals',{},f.owner)).sessions.length,1);
 const ref={connectionId:'conn-A',profileId:'A',profileVersion:1};
 const views=await Promise.all([manager.configureService(ref),manager.configureService(ref)]);
 assert(views.every(row=>row.serviceStatus==='ready'&&row.connectionId===ref.connectionId&&row.profileVersion===ref.profileVersion));
 assert.equal(calls.filter(call=>call.ref).length,1);
 assert.equal(calls[0].ref.connectionId,'conn-A');assert.equal(calls[0].context.conversationChannel,true);
 assert.equal(calls[0].bootstrap.reuseOnly,undefined);
 assert.equal(calls[1].registered,'A');assert.equal(saved.size,1);
 assert.equal((await manager.callTerminalTool('list_compute_terminals',{},f.owner)).sessions.length,1);
 assert.equal(manager.owns('configureService'),false);
 await assert.rejects(manager.configureService({...ref,connectionId:'conn-B'}),/resource_unavailable/);
});

for(const mode of ['legacy','missing-manifest','breaking','late-format','late-inventory','newer','warning','partial-loss','total-loss'])test('hosted reuse checks '+mode+' worker evidence before an explicit in-place update',async t=>{
 const breaking=mode==='breaking',lateFormat=mode==='late-format',missingManifest=mode==='missing-manifest',newer=mode==='newer';
 const f=fixture(t), ref={connectionId:'conn-A',profileId:'A',profileVersion:1}, calls=[];
 const a='a'.repeat(64),b='b'.repeat(64),hostIdentity={hostname:'fixture',uid:1000,machineId:'fixture-id'};
 let unfinished=true, fingerprint='1'.repeat(64);
 const reviewLevel=mode==='warning'?'warning':['partial-loss','total-loss'].includes(mode)?'danger':undefined;
 const lostCount=mode==='partial-loss'?1:mode==='total-loss'?2:0;
 const health=hash=>({name:'gpu-sampling-studio',execution_policy:'desktop-review-v1',root:'/fixture/data',port:34567,...hash===a&&(breaking||lateFormat)?{job_record_schema:2,...breaking&&{job_activity_schema:1}}:{},
  runtime:'/fixture/data/runtimes/'+hash.slice(0,20),runtimeId:hash.slice(0,20),...!missingManifest||hash!==a?{runtimeManifestSha256:hash}:{},hostIdentity});
 const channel=(hash,id)=>({...ref,serviceId:id,status:'connected',serviceActive:true,channelKind:'private',
  service:{...health(hash),...(newer&&hash===a)?{worker_package_version:'0.20.0'}:{}}});
 let registered=health(a), observed=channel(a,'service-old');
 const registration={validateReuse(){return registered;},read(){return {status:'configured',registration:registered};},remember(_profile,result){registered=result;}};
 Object.assign(f.connections,{
  serviceState:async()=>observed,
  async closeService(data){assert.equal(data.serviceId,'service-old');calls.push('close');return observed={...ref,status:'disconnected',serviceActive:false};},
  async openService(data,bootstrap){assert.equal(data.connectionId,ref.connectionId);
   if(mode==='late-inventory'&&bootstrap.reuseOnly){
    assert.equal(bootstrap.startCached,false);assert.equal(bootstrap.updateReview,undefined);
    assert.equal(bootstrap.payload.expected_runtime_id,a.slice(0,20));
    calls.push('reconnect-original');observed=channel(a,'original-refreshed');return;
   }
   assert.equal(bootstrap.payload.expected_runtime_id,b.slice(0,20));
   if(reviewLevel)assert.deepEqual(bootstrap.updateReview,{source_runtime_id:a.slice(0,20),source_root:'/fixture/data',source_port:34567,target_runtime_id:b.slice(0,20),fingerprint});
   calls.push('update');observed=lateFormat||mode==='late-inventory'?{...ref,status:'failed',serviceActive:false,error:{code:lateFormat?'job_format_requires_finished_tasks':'service_update_review_changed',phase:'starting_worker'}}:channel(b,'service-new');},
  async privateServiceRequest(value){
   if(mode==='late-inventory'&&(!observed.serviceActive||observed.serviceId!==value.serviceId))throw Error('terminal_service_unknown');
   if(value.target==='/api/maintenance/upgrade-inventory')return {status:200,data:{schema:1,job_record_schema:breaking?2:1,trackedCount:reviewLevel?2:1,unfinishedCount:reviewLevel?2:Number(breaking&&unfinished),lostCount,fingerprint}};
   if(value.target==='/api/runs')return {status:200,data:[{id:'owned-job',status:'running'}]};
   if(value.target==='/api/health')return {status:200,data:{...observed.service,worker_package_version:'99.0.0'}};
   return {status:200,data:{jsonrpc:'2.0',id:value.data.id,result:{tools:[{name:'fixture'}]}}};
  },
 });
 const services=createManagedComputeServices({connections:f.connections,registration,prepareResources:async(_source,options)=>({payload:{port:34567,
  expected_runtime_id:options.expectedRuntimeId||b.slice(0,20),runtime_manifest_sha256:b},workerPackageVersion:'0.13.0'})});
 const manager=f.make({services});t.after(()=>manager.stop());
 await manager.publish(ref);await manager.refreshService({connectionId:ref.connectionId});
 const check=await manager.serviceStatus(ref);
 const release={remoteVersion:'0.20.0',bundledVersion:'0.13.0',order:'remote_newer'};
 assert.deepEqual(check.runtimeComparison,{status:'different',jobRecordsCompatible:!breaking&&!lateFormat,remoteRuntimeId:a.slice(0,20),remoteManifestSha256:missingManifest?undefined:a,
  bundledRuntimeId:b.slice(0,20),bundledManifestSha256:b,...newer?{release}:{}});
 const request={...ref,expectedRuntimeId:a.slice(0,20),bundledRuntimeId:b.slice(0,20)};
 if(newer){
  const source=manager.desktopRunSource(ref);
  assert.deepEqual((await source.comparison()).release,release);
  assert.deepEqual(await source.request('GET','/api/runs'),[{id:'owned-job',status:'running'}]);
  await assert.rejects(manager.updateService(request),/ssh_service_desktop_update_available/);
  assert.equal((await manager.serviceStatus(ref)).workflowReady,true);assert.deepEqual(calls,[]);
  return;
 }
 if(breaking){
  await assert.rejects(manager.updateService({...ref,expectedRuntimeId:a.slice(0,20),bundledRuntimeId:b.slice(0,20)}),/service_update_review_required/);
  assert.equal((await manager.serviceStatus(ref)).workflowReady,true);assert.deepEqual(calls,[]);
  unfinished=false;
 }
 assert.deepEqual(calls,[]);
 await assert.rejects(manager.updateService({...request,expectedRuntimeId:'c'.repeat(20)}),/changed/);
 assert.deepEqual(calls,[]);
 if(lateFormat){
  await assert.rejects(manager.updateService(request),/job_format_requires_finished_tasks/);
  assert.deepEqual(calls,['close','update']);
  assert.equal(registered.runtimeId,a.slice(0,20));
  assert.equal((await manager.serviceStatus(ref)).error.code,'job_format_requires_finished_tasks');
  return;
 }
 if(mode==='late-inventory'){
  await assert.rejects(manager.updateService(request),/service_update_review_changed/);
  assert.deepEqual(calls,['close','update','reconnect-original']);
  const restored=await manager.serviceStatus(ref);
  assert.equal(restored.workflowReady,true);
  assert.equal(restored.health.runtimeId,a.slice(0,20));
  assert.equal(registered.runtimeId,a.slice(0,20));
  return;
 }
 if(reviewLevel){
  const preview=await manager.reviewServiceUpdate(request);
  assert.equal(preview.level,reviewLevel);
  assert.equal(preview.lossCount,lostCount);
  assert.equal(preview.unfinishedCount,2);
  await assert.rejects(manager.updateService(request),/service_update_review_required/);
  fingerprint='2'.repeat(64);
  await assert.rejects(manager.updateService({...request,approvalId:preview.approvalId}),/service_update_review_changed/);
  assert.deepEqual(calls,[]);
  const latest=await manager.reviewServiceUpdate(request);
  await manager.updateService({...request,approvalId:latest.approvalId});
 }else await manager.updateService(request);
 assert.deepEqual(calls,['close','update']);
 const updated=await manager.serviceStatus(ref);
 assert.equal(updated.health.root,check.health.root);
 assert.equal(updated.runtimeComparison.status,'current');
});

test('run mutations check exact source, active project grant, user intent and known canonical state before dispatch',async t=>{
 const dispatched=[],runStates=new Map(),f=fixture(t),held=deferred(),entered=deferred();
 let authorized=false,monitorAvailable=true,authenticated=false,projectGranted=true,approve;
 const workerBinding={kind:'ssh',root:'/fixture/worker',hostIdentity:{hostname:'fixture',uid:100,machineId:'fixture'}};
 const services={async ssh(resource){
  const id=resource.profileId,clusterId='cluster-'+id,cluster={id:clusterId,version:1,transport_kind:'ssh-service-local'};
  const health=id==='A'?{managed_run_action_schema:1,managed_submit_monitor_schema:1,run_action_revision_schema:1}:{};
  return {id:'worker-'+id,binding:workerBinding,health,async verify(){},
   async forward(method,target,data,mcp,_timeout,check){
    const observed=monitorAvailable?health:{...health,managed_submit_monitor_schema:undefined};
    check?.(observed);
    if(target==='/api/projects')return {status:200,data:projectGranted?[{id:'project',policy:{clusters:[clusterId]}}]:[]};
    if(target==='/api/clusters')return {status:200,data:[cluster]};
    if(target==='/api/cluster/profile')return {status:200,data:{...cluster,service_binding:{root:workerBinding.root,...workerBinding.hostIdentity}}};
    if(target==='/api/cluster/observation')return {status:200,data:structuredClone(runStates.get(data.run_id))};
    if(target==='/api/cluster/submit'){
     assert.equal(method,'POST');assert.equal(mcp,false);
     dispatched.push({resource:id,name:'submit_cluster_run',arguments:data});
     if(data.run_id==='run-auth-A'&&!authenticated)return {status:500,data:{status:'needs_human_auth',code:'needs_human_auth',message:'Private authentication required',operation_state:'not_started'}};
     if(['run-confirmed-A','run-auth-A'].includes(data.run_id))return {status:200,data:{...runStates.get(data.run_id),status:'queued',job_id:'456'}};
     entered.resolve();await held.promise;return {status:502,data:{fixture:'lost acknowledgement'}};
    }
    if(target==='/mcp'){
     dispatched.push({resource:id,...data.params});
     assert.notEqual(data.params.name,'submit_cluster_run','Managed submissions must use the trusted worker endpoint');
     return {status:200,data:{fixture:true}};
    }
    assert.fail('Unexpected route '+target);
   }};
 }};
 const manager=f.make({services,authorizeRun:(_scope,ref)=>ref.runId.endsWith(ref.resourceId.at(-1)),authorizeRunAction:()=>authorized,
  requestRunApproval:(scope,ref,run)=>{
   if(!approve)throw Error('managed_compute_run_intent_required');
   return approve(scope,ref,run);
  }});
 t.after(()=>manager.stop());
 await Promise.all(['A','B'].map(id=>f.publish(id,'conn-'+id,manager)));
 await Promise.all(['A','B'].map(id=>manager.refreshService({connectionId:'conn-'+id})));
 f.turn(f.owner,'用材料中心和图形中心','use-both',manager);
 await Promise.all(['A','B'].map(id=>manager.acquire(f.owner,{resourceId:'ssh:'+id})));
 const mutation=(id,name,runId='run-'+id,extra)=>manager.serviceRequest(f.owner,{resourceId:'ssh:'+id,method:'POST',target:'/mcp',mcp:true,
  data:{jsonrpc:'2.0',id:'fixture',method:'tools/call',params:{name,arguments:{run_id:runId,...extra}}}});
 runStates.set('run-A',{id:'run-A',project_id:'project',cluster_id:'cluster-A',status:'draft'});
 await assert.rejects(manager.serviceRequest(f.owner,{resourceId:'ssh:A',expectedSourceId:'replaced-worker',
  method:'POST',target:'/mcp',mcp:true,onDispatch:()=>assert.fail('Rebound service did not match the expected source'),
  data:{jsonrpc:'2.0',id:'fixture',method:'tools/call',params:{name:'cluster_run_status',arguments:{run_id:'run-A'}}},
 }),/service_changed/);
 await assert.rejects(mutation('A','submit_cluster_run'),/run_intent_required/);
 authorized=true;
 await assert.rejects(mutation('B','submit_cluster_run','run-A'),/run_source_changed/);
 await assert.rejects(mutation('B','submit_cluster_run'),/worker_update_required/);
 await assert.rejects(mutation('A','submit_cluster_run','run-A',{managed_monitor:{sourceId:'worker-B'}}),/invalid_request/);
 runStates.get('run-A').status='unknown';
 await assert.rejects(mutation('A','validate_cluster_run'),/state_unconfirmed/);
 await assert.rejects(mutation('A','cancel_cluster_run'),/state_unconfirmed/);
 await assert.rejects(mutation('B','cancel_cluster_run'),/worker_update_required/);
 runStates.get('run-A').status='draft';
 assert.equal((await mutation('A','validate_cluster_run')).status,200);
 monitorAvailable=false;
 await assert.rejects(mutation('A','submit_cluster_run'),/worker_update_required/);
 monitorAvailable=true;
 const first=mutation('A','submit_cluster_run');
 await Promise.race([first,entered.promise]);
 await assert.rejects(mutation('A','submit_cluster_run'),/run_busy/);
 held.resolve();assert.equal((await first).status,502);
 await assert.rejects(mutation('A','submit_cluster_run'),/action_unconfirmed/);
 runStates.get('run-A').status='running';runStates.get('run-A').job_id='123';runStates.get('run-A').action_revision=4;
 assert.equal((await mutation('A','cancel_cluster_run')).status,200);
 assert.equal(dispatched.at(-1).arguments.expected_revision,4);
 runStates.set('run-confirmed-A',{id:'run-confirmed-A',project_id:'project',cluster_id:'cluster-A',status:'ready'});
 const confirmed=await mutation('A','submit_cluster_run','run-confirmed-A');
 assert.deepEqual(confirmed,{status:200,data:{jsonrpc:'2.0',id:'fixture',result:{isError:false,content:[{type:'text',text:JSON.stringify({...runStates.get('run-confirmed-A'),status:'queued',job_id:'456'})}]}}});
 runStates.set('run-auth-A',{id:'run-auth-A',project_id:'project',cluster_id:'cluster-A',status:'ready'});
 assert.equal((await mutation('A','submit_cluster_run','run-auth-A')).data.operation_state,'not_started');
 assert.equal(runStates.get('run-auth-A').status,'ready');
 authenticated=true;assert.equal((await mutation('A','submit_cluster_run','run-auth-A')).status,200);
 assert.deepEqual(dispatched.filter(item=>item.name==='submit_cluster_run').map(item=>item.arguments),['run-A','run-confirmed-A','run-auth-A','run-auth-A'].map(runId=>({run_id:runId,
  managed_monitor:{schemaVersion:1,sourceId:'worker-A',scope:{provider:f.owner.provider,threadId:f.owner.threadId,taskId:f.owner.taskId,projectId:f.owner.projectId,runId}}})));
 assert.deepEqual(dispatched.map(({resource,name,arguments:args})=>[resource,name,args.require_known??false]),
  [['A','validate_cluster_run',false],['A','submit_cluster_run',false],['A','cancel_cluster_run',true],['A','submit_cluster_run',false],['A','submit_cluster_run',false],['A','submit_cluster_run',false]]);
 const waiting=deferred(),answer=deferred();
 const run={id:'run-approval-A',project_id:'project',cluster_id:'cluster-A',status:'draft',script:'original'};
 runStates.set(run.id,run);authorized=false;
 approve=(scope,ref,observed)=>{waiting.resolve({scope,ref,observed});return answer.promise;};
 const rejected=assert.rejects(mutation('A','validate_cluster_run',run.id),/state_unconfirmed/);
 const request=await waiting.promise;
 assert.equal(request.scope.threadId,f.owner.threadId);assert.equal(request.ref.sourceId,'worker-A');assert.deepEqual(request.observed,run);
 assert.equal(dispatched.length,6);
 run.script='changed';answer.resolve(()=>true);await rejected;
 assert.equal(dispatched.length,6);
 approve=()=>()=>true;
 assert.equal((await mutation('A','validate_cluster_run',run.id)).status,200);
 assert.equal(dispatched.at(-1).arguments.run_id,run.id);
 const beforeRevocation=dispatched.length,review=deferred(),decision=deferred();
 approve=()=>{review.resolve();return decision.promise;};
 const revoked=assert.rejects(mutation('A','validate_cluster_run',run.id),/project_grant_required/);
 await review.promise;
 projectGranted=false;
 decision.resolve(()=>true);
 await revoked;
 assert.equal(dispatched.length,beforeRevocation);
});

test('a local run and a cluster run with the same worker-side string keep distinct attempts',()=>{
 const rows=new Map();
 const catalog={get:(_kind,id)=>rows.get(id),put:(_kind,id,value)=>rows.set(id,value),list:()=>[...rows.values()]};
 const attempts=createComputeSubmitAttempts({catalog});
 const scope={provider:'codex',threadId:'same-conversation',projectId:'same-project'};
 const common={sourceId:'source-both',resourceId:'resource-exact',runId:'same-id'};
 const local={...common,kind:'run'},remote={...common,kind:'cluster-run'};
 const one=attempts.begin(scope,local,'local-turn'),two=attempts.begin(scope,remote,'cluster-turn');
 assert.notEqual(one.attemptId,two.attemptId);
 assert.throws(()=>attempts.assertAvailable(local),/unconfirmed/);
 assert.equal(attempts.captureRead(scope,local),undefined);
 attempts.finish(one,undefined);
 attempts.captureRead(scope,local)({status:200,data:{jsonrpc:'2.0',id:'read',result:{
  content:[{type:'text',text:JSON.stringify({id:'same-id',project_id:'same-project',status:'queued'})}],
 }}},'read');
 attempts.assertAvailable(local);
 assert.throws(()=>attempts.assertAvailable(remote),/unconfirmed/);
 assert.deepEqual(attempts.list(scope).map(row=>row.kind),['cluster-run']);
 attempts.finish(two,undefined);
 const read=(jobId)=>({status:200,data:{jsonrpc:'2.0',id:'read',result:{
  content:[{type:'text',text:JSON.stringify({id:'same-id',project_id:'same-project',kind:'cluster-run',status:'unknown',job_id:jobId})}],
 }}});
 attempts.captureRead(scope,remote)(read(null),'read');
 assert.equal(attempts.list(scope).length,1);
 attempts.captureRead(scope,remote)(read('9137'),'read');
 assert.deepEqual(attempts.list(scope),[]);
 assert.equal(attempts.originalAttempt(scope,remote).status,'unknown');
});

test('a restart preserves event ordering even with a clock behind the last persisted observation',()=>{
 const rows=new Map();
 const catalog={get:(_kind,id)=>rows.get(id),put:(_kind,id,value)=>rows.set(id,value),list:()=>[...rows.values()]};
 const entry={scope:{provider:'codex',threadId:'original-thread',projectId:'project'},kind:'run',
  sourceId:'original-service',resourceId:'wsl:local',runId:'exact-run',operation:'status'};
 const receipt=(status,observationStartedAt)=>({...entry,observationStartedAt,observation:{id:'exact-run',kind:'run',status}});
 const first=createConversationActivity({catalog,now:()=>2000});
 first.recordRun(receipt('queued',first.nextObservationStartedAt()));
 const reopened=createConversationActivity({catalog,now:()=>1000});
 const delayed=reopened.nextObservationStartedAt(),latest=reopened.nextObservationStartedAt();
 reopened.recordRun(receipt('succeeded',latest));
 reopened.recordRun(receipt('running',delayed));
 assert.equal(reopened.modelObservations(entry.scope)[0].status,'succeeded');
});

test('recovered ordinary submissions use an acquired same-source service for either observation entry',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'managed-recovered-run-')),catalog=new Catalog(directory);
 t.after(()=>{catalog.db.close();fs.rmSync(directory,{recursive:true,force:true});});
 const previous={provider:'deepseek',threadId:'retired-chat',projectId:'project',taskId:null};
 const owner={...previous,threadId:'replacement-chat',checkCurrent:()=>true};
 const oldId=previous.provider+':'+previous.threadId;
 catalog.put('retired-conversation-context',oldId,{...previous,replacementThreadId:owner.threadId,reason:'explicit-missing-history-recovery'});
 catalog.put('conversation',owner.provider+':'+owner.threadId,{...owner,checkCurrent:undefined});
 const attempts=createComputeSubmitAttempts({catalog});
 const ref={sourceId:'a'.repeat(64),resourceId:'ssh:A',kind:'cluster-run',runId:'original-run'};
 const row=attempts.begin(previous,ref,'original-request');
 attempts.finish(row);
 let authorized=true,runStatus='draft';
 const reads=[],hostIdentity={hostname:'fixture',uid:100,machineId:'fixture'};
 const run={id:ref.runId,project_id:owner.projectId,cluster_id:'cluster-A',kind:ref.kind};
 const scopeFor=(scope,reference)=>reference.readStatus?attempts.originalAttempt(scope,reference)?.kind:null;
 const f=fixture(t,{selectionCatalog:catalog,submitAttempts:attempts,authorizeRun:(scope,reference)=>scopeFor(scope,reference)===reference.kind,
  resourceWorkspace:{assertHandoff:async({profileId})=>({workspaceId:'workspace-'+profileId}),publicWorkspace:value=>value},
  services:{async ssh(resource){
   const cluster={id:'cluster-'+resource.profileId,version:1,transport_kind:'ssh-service-local'};
   return {id:resource.profileId.toLowerCase().repeat(64),binding:{kind:'ssh',root:'/worker',hostIdentity},health:{},async verify(){},
    async forward(_method,target,data,_mcp,_timeout,before){
     before?.({});
     if(target==='/api/projects')return {status:200,data:authorized?[{id:owner.projectId,policy:{clusters:[cluster.id]}}]:[]};
     if(target==='/api/clusters')return {status:200,data:[cluster]};
     if(target==='/api/cluster/profile')return {status:200,data:{...cluster,service_binding:{root:'/worker',...hostIdentity}}};
     assert.equal(target,'/mcp');
     assert.deepEqual(data.params,{name:'cluster_run_status',arguments:{run_id:ref.runId}});
     reads.push(resource.resourceId);
     const value={...run,status:runStatus,...runStatus==='queued'?{job_id:'912'}:{}};
     return {status:200,data:{jsonrpc:'2.0',id:data.id,result:{content:[{type:'text',text:JSON.stringify(value)}]}}};
    }};
  }}});
 const selected=()=>({revision:1,context:owner});
 const observe=(forward=f.manager.serviceRequest)=>attempts.observeRecoveredRun(row.attemptId,selected,forward);
 await assert.rejects(observe(),/lease_required/);
 for(const id of ['A','B']){await f.publish(id);await f.manager.refreshService({connectionId:'conn-'+id});}
 f.turn(owner,'Check the original job at 材料中心 and inspect 图形中心');
 for(const id of ['A','B'])assert.equal((await f.manager.acquire(owner,{resourceId:'ssh:'+id,access:'service'})).status,'acquired');
 authorized=false;
 await assert.rejects(observe(),/grant_required/);
 authorized=true;
 const tools=createManagedComputeTools({resources:f.manager,schedules:{},assertRunSource:({scope,...reference})=>scopeFor(scope,reference),assertRunIntent:()=>true});
 const request={resource_id:ref.resourceId,run_id:ref.runId};
 await assert.rejects(tools.call('submit_compute_run',request,owner),/original service/);
 await assert.rejects(tools.call('read_compute_run_log',{...request,name:'queue.out'},owner),/original service/);
 await assert.rejects(observe((scope,request)=>f.manager.serviceRequest(scope,{...request,resourceId:'ssh:B'})),/run_source_changed/);
 assert.deepEqual(reads,[]);
 assert.deepEqual(await observe(),{state:'unconfirmed',observedSourceId:ref.sourceId});
 runStatus='queued';
 assert.equal((await tools.call('read_compute_run_status',request,owner)).job_id,'912');
 assert.deepEqual(await observe(),{state:'observed',observedSourceId:ref.sourceId,jobId:'912'});
 assert.equal(attempts.originalAttempt(owner,ref).threadId,previous.threadId);
 assert.deepEqual(reads,[ref.resourceId,ref.resourceId,ref.resourceId]);
});

test('the original-tool reader keeps only its newest authorized cluster observation, including conflicts after confirmation',async()=>{
 const rows=new Map(),catalog={get:(kind,id)=>rows.get(kind+id),put:(kind,id,row)=>rows.set(kind+id,row)};
 const attempts=createComputeSubmitAttempts({catalog}),ref={sourceId:'source-A',resourceId:'ssh:A',kind:'cluster-run',runId:'reused-string'};
 const owner={provider:'deepseek',threadId:'original-chat',projectId:'original-project'},call='dsh-call-'+'1'.repeat(64);
 const row=attempts.begin(owner,ref,'human-intent',call,'visible-turn');
 attempts.finish(row,undefined);
 const run={id:ref.runId,project_id:owner.projectId,kind:ref.kind,status:'unknown',job_id:'521'};
 const conflict={conflict:'job_id_mismatch',job_ids:['521','522']};
 let context=owner,revision=1;
 const selected=()=>({context,revision});
 const reads=[];
 const service=(scope,request)=>{
  assert.equal(request.expectedRunSourceId,ref.sourceId);assert.equal(request.resourceId,ref.resourceId);
  assert.equal(request.data.params.name,'cluster_run_status');assert.deepEqual(request.data.params.arguments,{run_id:ref.runId});
  const receipt=attempts.captureRead(scope,ref),gate=Promise.withResolvers();
  reads.push(evidence=>gate.resolve(evidence));
  return gate.promise.then(evidence=>{
   const id=request.data.id,response={status:200,data:{jsonrpc:'2.0',id,result:{content:[{type:'text',text:JSON.stringify({...run,reconciliation_evidence:evidence})}]}}};
   let verified;try{request.checkCurrent();verified=response;return response;}finally{receipt(verified,id);}
  });
 };
 const read=()=>attempts.observeToolRun(call,selected,service);
 const old=read(),newer=read();
 reads[1](conflict);assert.deepEqual(await newer,{state:'unconfirmed',reconciliationEvidence:conflict});
 reads[0]();assert.deepEqual(await old,{state:'unconfirmed',reconciliationEvidence:conflict});
 const initial=read();reads[2]();assert.deepEqual(await initial,{state:'observed',jobId:'521'});
 const delayed=read(),latest=read();
 reads[3]();await delayed;reads[4](conflict);
 assert.deepEqual(await latest,{state:'unconfirmed',reconciliationEvidence:conflict});
 const saved=catalog.get('managed-compute-tool-attempt',call);
 assert.equal(saved.jobId,'521');assert.deepEqual(saved.reconciliationEvidence,conflict);
 assert.throws(()=>attempts.begin(owner,ref,'another'),/unconfirmed/);
 const stale=read(),restored=read();
 reads[6]();assert.deepEqual(await restored,{state:'observed',jobId:'521'});
 reads[5](conflict);assert.deepEqual(await stale,{state:'observed',jobId:'521'});
 const changed=read();revision++;reads[7](conflict);await assert.rejects(changed,/context_changed/);
 context={...owner,projectId:'other'};
 await assert.rejects(read(),/context_changed/);assert.equal(reads.length,8);
 context=owner;attempts.begin(owner,ref,'new authorized attempt','dsh-call-'+'2'.repeat(64),'new-visible-turn');
 await assert.rejects(read(),/context_changed/);assert.equal(reads.length,8);
});

for(const runtimeChanged of [false,true])test('ordinary chat reconciles a lost submission after restart with '+(runtimeChanged?'a compatible replacement worker':'the original worker'),async t=>{
 const fixtureData=fixture(t),rows=new Map(),writes=[],reads=[];
 const catalog={
  get:(kind,id)=>structuredClone(rows.get(kind)?.get(id)),
  list:kind=>[...(rows.get(kind)?.values()||[])].map(value=>structuredClone(value)),
  put(kind,id,value){if(!rows.has(kind))rows.set(kind,new Map());rows.get(kind).set(id,structuredClone(value));return value;},
 };
 let current=true,authorized=true,runStatus='draft',turnId='original-request',statusGate,provedNotStarted=true;
 const originalSource='a'.repeat(64),replacementSource='c'.repeat(64);
 let currentSource=originalSource,format=1;
 const owner={...fixtureData.owner,taskId:null,checkCurrent:()=>current};
 const run={id:'run-a',project_id:'project',cluster_id:'cluster-A',kind:'cluster-run'};
 const hostIdentity={hostname:'fixture',uid:100,machineId:'fixture'};
 const workers={async ssh(resource){
  const cluster={id:'cluster-'+resource.profileId,version:1,transport_kind:'ssh-service-local'};
  const health={managed_submit_monitor_schema:1,get job_record_schema(){return format;}};
  return {id:resource.profileId==='A'?currentSource:'b'.repeat(64),binding:{kind:'ssh',root:'/fixture/worker',hostIdentity},health,async verify(){},
   async forward(_method,target,data,_mcp,_timeout,check){
    check?.(health);
    if(target==='/api/projects')return {status:200,data:authorized?[{id:'project',policy:{clusters:[cluster.id]}}]:[]};
    if(target==='/api/clusters')return {status:200,data:[cluster]};
    if(target==='/api/cluster/profile')return {status:200,data:{...cluster,service_binding:{root:'/fixture/worker',...hostIdentity}}};
    if(target==='/api/cluster/observation')return {status:200,data:{...run,status:runStatus}};
    if(target==='/api/cluster/submit'){
     writes.push(data.run_id);
     if(provedNotStarted)return {status:500,data:{status:'needs_human_auth',code:'needs_human_auth',message:'Fixture auth required',operation_state:'not_started'}};
     return {status:502,data:{fixture:'lost reply'}};
    }
    assert.equal(data.params.name,'cluster_run_status');reads.push(data.params.arguments.run_id);
    if(statusGate){const {entered,reply}=statusGate;entered.resolve();await reply.promise;}
    return {status:200,data:{jsonrpc:'2.0',id:data.id,result:{content:[{type:'text',text:JSON.stringify({...run,status:runStatus,...runStatus==='queued'?{job_id:'9137'}:{}})}]}}};
   }};
 }};
 const activity=createConversationActivity({catalog});
 activity.recordRun({scope:owner,sourceId:originalSource,runId:run.id,kind:run.kind});
 const choices=['A','B'];
 async function launch(){
  const attempts=createComputeSubmitAttempts({catalog});
  const owns=(scope,ref)=>activity.runKind(scope,ref.sourceId,ref.runId)||
   (ref.readStatus&&attempts.originalAttempt(scope,{kind:run.kind,...ref})?.kind);
  const workspace=id=>({resourceId:'verified-'+id,workspaceId:'work-'+id,profileId:id,root:'/work',account:'fixture',hostIdentity});
  const manager=fixtureData.make({services:workers,selectionCatalog:catalog,resourceWorkspace:{
   assertHandoff:async ref=>workspace(ref.profileId),publicWorkspace:value=>value,
   resolveHostedResourceWorkspace:(_id,ref)=>workspace(ref.profileId)},authorizeRun:(scope,ref)=>owns(scope,ref)===ref.kind,authorizeRunAction:()=>true,
   submitAttempts:attempts,runTurnIdentity:()=>turnId,runChatTurnIdentity:()=>'visible-turn'});
  t.after(()=>manager.stop());
  for(const id of choices){
   await fixtureData.publish(id,'conn-'+id,manager);
   await manager.refreshService({connectionId:'conn-'+id});
  }
  fixtureData.turn(owner,'Use 材料中心 and 图形中心',turnId,manager);
  for(const id of choices)await manager.acquire(owner,{resourceId:'ssh:'+id});
  const tools=createManagedComputeTools({resources:manager,schedules:{},assertWorkflow:scope=>({id:scope.taskId}),nextObservationStartedAt:activity.nextObservationStartedAt,
   assertRunSource:ref=>owns(ref.scope,ref),assertRunIntent:()=>true,onRunObserved:entry=>{
    const original=entry.operation==='status'&&attempts.originalAttempt(entry.scope,entry);
    activity.recordRun(original?{...entry,scope:{...entry.scope,taskId:original.taskId}}:entry);
   }});
  const records=new TaskRecords(catalog,()=>{},{computeState:scope=>({attempts:attempts.list(scope),observations:activity.modelObservations(scope,attempts.history(scope))})});
  records.remember({provider:owner.provider,threadId:owner.threadId,projectId:owner.projectId,intent:'Submit one independent job'});
  const view=threadId=>records.prepareTurn(owner.provider,{threadId,input:[{type:'text',text:'Check the submission'}]}).input.at(-1).text;
  return {attempts,records,view,manager,call:(name,id='A',toolCallId)=>tools.call(name,{
   resource_id:'ssh:'+id,run_id:run.id,...name==='read_compute_run_log'?{name:'queue.out'}:{},
  },owner,{toolCallId})};
 }
 const first=await launch();
 await assert.rejects(first.call('submit_compute_run'),error=>error.workerFailure.operation_state==='not_started');
 assert.deepEqual(first.attempts.list(owner),[]);
 provedNotStarted=false;
 const toolCallId='dsh-call-'+'a'.repeat(64);
 await assert.rejects(first.call('submit_compute_run','A',toolCallId),error=>error.operationDispatched===true);
 const loadCall=()=>catalog.get('managed-compute-tool-attempt',toolCallId);
 assert.equal(loadCall().chatTurnId,'visible-turn');assert.equal(loadCall().sourceId,originalSource);
 assert.deepEqual(writes,[run.id,run.id]);
 assert.match(first.view(owner.threadId),/needs_original_observation/);
 const [saved]=first.attempts.list(owner);
 assert.equal(saved.turnId,'original-request');
 assert.equal(saved.resourceId,'ssh:A');
 assert.equal(saved.sourceId,originalSource);
 await first.manager.stop();

 turnId='later-request';
 if(runtimeChanged)currentSource=replacementSource;
 const reopened=await launch();
 reopened.records.event({provider:owner.provider,method:'thread/compacted',params:{threadId:owner.threadId}});
 assert.match(reopened.view(owner.threadId),new RegExp(saved.attemptId));
 assert.doesNotMatch(reopened.view('unrelated-thread'),/run-a/);
 await assert.rejects(reopened.call('submit_compute_run'),runtimeChanged?/original service/:/action_unconfirmed/);
 const flow=reopened.records.create({provider:owner.provider,threadId:owner.threadId,projectId:owner.projectId,planningMode:true,request:'Review my workflow'});
 owner.taskId=flow.id;
 fixtureData.turn(owner,'Check original job at 材料中心','planning-request',reopened.manager);
 assert.equal(reopened.attempts.list(owner)[0].attemptId,saved.attemptId);
 assert.deepEqual(reopened.attempts.list({...owner,projectId:'another-project'}),[]);
 assert.match(reopened.view(owner.threadId),new RegExp(saved.attemptId));
 await assert.rejects(reopened.call('read_compute_run_status','B'),/original service/);
 await assert.rejects(reopened.call('read_compute_run_log'),/original service/);
 assert.equal((await reopened.call('read_compute_run_status')).status,'draft');
 assert.match(reopened.view(owner.threadId),/needs_original_observation/);

 authorized=false;
 await assert.rejects(reopened.call('read_compute_run_status'),/grant_required/);
 assert.equal(reopened.attempts.list(owner).length,1);
 authorized=true;
 runStatus='queued';
 statusGate={entered:deferred(),reply:deferred()};
 const stale=reopened.call('read_compute_run_status');
 await statusGate.entered.promise;
 current=false;statusGate.reply.resolve();
 await assert.rejects(stale,/context_changed/);
 assert.equal(reopened.attempts.list(owner).length,1);
 statusGate=undefined;current=true;
 const observeCard=(forward=reopened.manager.serviceRequest)=>reopened.attempts.observeToolRun(toolCallId,()=>({context:owner,revision:1}),forward);
 const withOtherSource=(scope,request)=>reopened.manager.serviceRequest(scope,{...request,expectedRunSourceId:'wrong-source'});
 await assert.rejects(observeCard(withOtherSource),/run_source_changed/);
 const withMutation=(scope,request)=>reopened.manager.serviceRequest(scope,{...request,data:{...request.data,params:{...request.data.params,name:'submit_cluster_run'}}});
 await assert.rejects(observeCard(withMutation),/invalid_request/);
 if(runtimeChanged){
  format=2;
  await assert.rejects(observeCard(),/run_source_changed/);
  await assert.rejects(reopened.call('read_compute_run_status'),/original service/);
  assert.equal(reopened.attempts.list(owner).length,1);
  format=1;
 }
 assert.deepEqual(await observeCard(),{state:'observed',observedSourceId:currentSource,jobId:'9137'});
 const recovered=await reopened.call('read_compute_run_status');
 assert.equal(recovered.job_id,'9137');
 if(runtimeChanged){
  assert.equal(recovered.original_source_id,originalSource);
  assert.equal(recovered.observed_source_id,replacementSource);
  assert.equal(reopened.attempts.originalAttempt(owner,saved).observedSourceId,replacementSource);
  assert.equal(loadCall().sourceId,originalSource);assert.equal(loadCall().observedSourceId,replacementSource);
 }
 assert.deepEqual(reopened.attempts.list(owner),[]);
 assert.match(reopened.view(owner.threadId),/"jobId":"9137"/);assert.equal(loadCall().jobId,'9137');assert.equal(loadCall().state,'observed');
 await assert.rejects(reopened.call('submit_compute_run'),/original service/);
 owner.taskId=null;
 fixtureData.turn(owner,'Check original job at 材料中心','final-request',reopened.manager);
 await assert.rejects(reopened.call('submit_compute_run'),runtimeChanged?/original service/:/state_unconfirmed/);
 assert.deepEqual(writes,[run.id,run.id]);
 assert.deepEqual(reads,[run.id,run.id,run.id,run.id]);
});
test('a saved display name containing example remains selectable in a concrete queue request',()=>{
 assert.equal(requestsComputeName('查示例甲的队列','示例甲'),true);
 assert.equal(requestsComputeName('不要查示例甲的队列','示例甲'),false);
 assert.equal(requestsComputeName('如果查看示例甲的队列','示例甲'),false);
 assert.equal(requestsComputeName('check queues on example','example'),true);
});

test('a verified replacement resumes existing schedules and limits each historical request to its delegated identity',async t=>{
 const f=fixture(t),entries=new Map(),calls=[];
 const catalog={get:(kind,id)=>entries.get(kind+'/'+id),
  put:(kind,id,value)=>entries.set(kind+'/'+id,structuredClone(value)),
  list:kind=>[...entries].filter(([key])=>key.startsWith(kind+'/')).map(([,value])=>value)};
 const original='a'.repeat(64),current='b'.repeat(64);
 const hostIdentity={hostname:'login',uid:1001,machineId:'machine'};
 const workspace={workspaceId:'work-A',resourceId:'host-A',profileId:'A',root:'/work',hostIdentity};
 const cluster={id:'queue',version:1,transport_kind:'ssh-service-local'},root='/worker';
 let sourceId=original,active=workspace,authorized=true,legacy=false,replySource=original;
 const health={managed_schedule_schema:1,managed_schedule_takeover_schema:1,job_record_schema:1};
 const services={async ssh(){
  return {id:sourceId,generation:sourceId,binding:{root,hostIdentity},health,async verify(){},
   async forward(_method,target,data,_mcp,_timeout,before){
    before?.(health);
    if(target==='/api/projects')return {status:200,data:authorized?[{id:'project',policy:{clusters:['queue']}}]:[]};
    if(target==='/api/clusters')return {status:200,data:[cluster]};
    if(target==='/api/cluster/profile')return {status:200,data:{...cluster,service_binding:{root,...hostIdentity}}};
    calls.push({target,data});return {status:200,data:{sourceId:replySource}};
   }};
 }};
 async function open(){
  const resourceWorkspace={assertHandoff:async()=>workspace,publicWorkspace:row=>row,resolveHostedResourceWorkspace:()=>active,
   resolveHistoricalWorkspace:()=>legacy?workspace:null};
  const manager=f.make({selectionCatalog:catalog,resourceWorkspace,services,
   authorizeRun:(_scope,run)=>run.sourceId===original&&run.runId==='parent',
   authorizeSchedule:(scope,ref)=>scope.threadId===f.owner.threadId&&ref.sourceId===original&&ref.scheduleId==='original-plan'});
  t.after(()=>manager.stop());await f.publish('A','conn-A',manager);await manager.refreshService({connectionId:'conn-A'});
  return manager;
 }
 const first=await open();await first.stop();sourceId=current;
 const manager=await open();
 f.turn(f.owner,'使用材料中心','review',manager);await manager.acquire(f.owner,{resourceId:'ssh:A'});
 const sources=()=>manager.listSources({scheduleReady:true});
 const alias=sources().find(row=>row.id===original),live=sources().find(row=>row.id===current);
 assert.equal(alias.existingSchedulesOnly,true);
 assert.deepEqual(manager.listSources().map(row=>row.id),[current]);
 const originalRecordSources=()=>manager.listSources({historicalRuns:true})[0].readSourceIds;
 assert.deepEqual(originalRecordSources(),[original]);
 const target=action=>'/api/managed-schedules/'+action;
 await alias.request('POST',target('pump'),{sourceId:original});
 assert.deepEqual(calls.at(-1).data,{sourceId:original,previousSourceIds:[current]});
 await live.request('POST',target('pump'),{sourceId:current});
 assert.deepEqual(calls.at(-1).data,{sourceId:current,previousSourceIds:[original]});
 for(const [action,ref] of [['upsert',original],['stop',current],['pump',current]]){
  await assert.rejects(alias.request('POST',target(action),{sourceId:ref}),/invalid_request/);
 }
 const request=(action,data)=>manager.serviceRequest(f.owner,{resourceId:'ssh:A',expectedSourceId:current,method:'POST',target:target(action),data});
 const owner={provider:f.owner.provider,threadId:f.owner.threadId,taskId:f.owner.taskId,projectId:f.owner.projectId,runId:'parent'};
 const plan={sourceId:original,scheduleId:'original-plan'};
 await request('status',plan);await request('stop',plan);
 await assert.rejects(request('stop',{...plan,scheduleId:'other-plan'}),/project_grant_required/);
 await assert.rejects(request('upsert',{sourceId:original,scope:owner}),/project_grant_required/);
 const edit={...plan,scope:owner,expectedRevision:1};
 await request('upsert',edit);
 assert.deepEqual(calls.at(-1).data,{...edit,existingOnly:true});
 const fresh={sourceId:current,scope:owner};
 await request('upsert',fresh);
 assert.deepEqual(calls.at(-1).data,{...fresh,previousSourceIds:[original],replayOnly:true});
 replySource=current;await assert.rejects(request('upsert',fresh),/service_changed/);
 await assert.rejects(request('upsert',{...fresh,previousSourceIds:[original]}),/invalid_request/);
 const before=calls.length;
 health.managed_schedule_takeover_schema=0;
 await assert.rejects(request('upsert',edit),/worker_update_required/);
 assert.equal(calls.length,before);
 assert.equal(await manager.eligibleForWake(f.owner,original),true);
 authorized=false;assert.equal(await manager.eligibleForWake(f.owner,original),false);authorized=true;
 const history=catalog.get('managed-ssh-runtime-history',original);
 delete history.workspaceId;
 assert.deepEqual(sources().map(row=>row.id),[current]);legacy=true;
 assert.equal(sources().some(row=>row.id===original),true);
 active={...workspace,workspaceId:'other-workspace'};
 assert.deepEqual(originalRecordSources(),[]);
 await assert.rejects(manager.eligibleForWake(f.owner,original),/service_changed/);
 await assert.rejects(alias.request('POST',target('pump'),{sourceId:original}),/service_changed/);
 active=workspace;health.job_record_schema=2;
 assert.deepEqual(sources().map(row=>row.id),[current]);
 assert.deepEqual(originalRecordSources(),[]);
});

for(const observedOffline of [false,true])test('configureService repairs maintenance_required or broken cache on matching host and refuses host mismatch'+(observedOffline?' with the original offline workspace':''),async t=>{
 const entries=new Map();
 const catalog={
  get:(kind,id)=>entries.get(kind+'\0'+id),
  put:(kind,id,value)=>entries.set(kind+'\0'+id,structuredClone(value)),
  remove:(kind,id)=>entries.delete(kind+'\0'+id),
  list:kind=>[...entries.entries()].filter(([key])=>key.startsWith(kind+'\0')).map(([,value])=>structuredClone(value)),
  transaction:fn=>fn(),
 };
 const hostIdentity={hostname:'remote-A',uid:1001,machineId:'machine-A'};
 const oldRuntimeId='a'.repeat(20),repairedRuntimeId='b'.repeat(20),cacheRepairedRuntimeId='c'.repeat(20);
 const manifestFor=runtimeId=>runtimeId+'0'.repeat(44);
 const base={name:'gpu-sampling-studio',execution_policy:'desktop-review-v1',root:'/owned/A',port:21065,runtime:'/owned/A/runtimes/'+oldRuntimeId,runtimeId:oldRuntimeId,runtimeManifestSha256:manifestFor(oldRuntimeId),hostIdentity,managed_schedule_schema:1};
 let setup={status:'maintenance_required',reason:'runtime_missing',registration:{...base,hostIdentity:{hostname:'other-host',uid:1001,machineId:'machine-other'}}};
 let nextBundledId=repairedRuntimeId,failReuseError=null,healthBroken=false;
 let state={connectionId:'conn-A',profileId:'A',profileVersion:1,status:'idle',serviceActive:false};
 const opens=[];
 const registration={
  read:()=>structuredClone(setup),
  validateReuse(_profile,observed){
   if(setup.status==='maintenance_required')throw Error('ssh_service_maintenance_required');
   if(observed&&observed.runtimeId!==setup.registration.runtimeId)throw Error('managed_compute_service_changed');
   return structuredClone(setup.registration);
  },
  remember(profile,health){
   setup={status:'configured',registration:{...health,configuredAtProfileVersion:profile.version}};
  },
 };
 const f=fixture(t,{selectionCatalog:catalog});
 const account=f.stored.get('A').username;
 const workspace={workspaceId:'2'.repeat(64),resourceId:'1'.repeat(64),root:'/owned/A',account,hostIdentity,
  ...observedOffline&&{serviceObservation:{status:'offline',namespace:'A',root:base.root}}};
 const resourceWorkspace={
  assertHandoff:async()=>workspace,resolveHistoricalWorkspace:()=>workspace,
  publicWorkspace:row=>({workspaceId:row.workspaceId,root:row.root}),
 };
 Object.assign(f.connections,{
  serviceState:async()=>state,
  async openService(ref,data){
   assert.equal(Object.hasOwn(data,'workerPackageVersion'),false);
   opens.push({ref,reuseOnly:Boolean(data.reuseOnly),port:data.port});
   if(data.reuseOnly){
    const code=failReuseError||'worker_start_failed';
    throw Error(code);
   }
   const runtimeId=nextBundledId;
   const service={...base,runtime:'/owned/A/runtimes/'+runtimeId,runtimeId,runtimeManifestSha256:manifestFor(runtimeId),port:data.port||base.port};
   healthBroken=false;
   state={connectionId:ref.connectionId,profileId:ref.profileId,profileVersion:ref.profileVersion,serviceId:'service-'+runtimeId.slice(0,4),status:'connected',serviceActive:true,channelKind:'private',service};
   return state;
  },
  async privateServiceRequest(packet){
   if(packet.target==='/api/health'){
    if(healthBroken)throw Error('worker_cache_invalid');
    return {status:200,data:state.service};
   }
   if(packet.target==='/mcp')return {status:200,data:{id:packet.data.id,result:{tools:[{name:'list_runs'}]}}};
   if(packet.target==='/api/projects')return {status:200,data:[]};
   return {status:200,data:[]};
  },
 });
 const services=createManagedComputeServices({connections:f.connections,registration,source:'fixture',transportSource:'fixture',
  prepareResources:async(_source,value)=>({payload:{expected_runtime_id:nextBundledId,port:value?.port??base.port,runtime_manifest_sha256:manifestFor(nextBundledId)},
   ...value.describePackage?{workerPackageVersion:'0.13.0'}:{}})});
 const manager=f.make({services,serviceRegistration:registration,resourceWorkspace});
 t.after(()=>manager.stop());

 await f.publish('A','conn-A',manager);
 for(let i=0;i<10&&manager.snapshot()[0]?.serviceStatus==='preparing';i++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(manager.snapshot()[0].serviceStatus,'configuration_required');
 await assert.rejects(manager.configureService({connectionId:'conn-A',profileId:'A',profileVersion:1}),/ssh_service_registration_identity_changed/);
 assert.equal(manager.snapshot()[0].serviceStatus,'configuration_required');
 state.error={code:'channel_timeout',phase:'waiting_python'};
 assert.equal((await manager.serviceStatus({connectionId:'conn-A',profileId:'A',profileVersion:1})).error.code,'ssh_service_registration_identity_changed');
 delete state.error;
 assert.deepEqual(catalog.list('managed-ssh-runtime-history'),[]);

 const ref={connectionId:'conn-A',profileId:'A',profileVersion:1};
 setup={status:'maintenance_required',reason:'runtime_missing',registration:{...base,workerPackageVersion:'0.20.0'}};
 const beforeRepair=opens.length;
 if(observedOffline){
  const discovered=workspace.serviceObservation;
  workspace.serviceObservation={...discovered,root:'/different/controller-root'};
  await assert.rejects(manager.configureService(ref),/ssh_service_registration_identity_changed/);
  workspace.serviceObservation={status:'unknown'};
  await assert.rejects(manager.configureService(ref),/ssh_service_discovery_unconfirmed/);
  workspace.serviceObservation=discovered;
  assert.equal(opens.length,beforeRepair);
 }
 await assert.rejects(manager.configureService(ref),/ssh_service_desktop_update_available/);
 assert.equal(opens.length,beforeRepair);
 delete setup.registration.workerPackageVersion;
 const repaired=await manager.configureService(ref);
 assert.equal(repaired.serviceStatus,'ready');
 assert.equal(opens.at(-1).reuseOnly,false);
 assert.deepEqual(catalog.list('managed-ssh-runtime-history').map(row=>row.sourceId),manager.listSources().map(source=>source.id));

 nextBundledId=cacheRepairedRuntimeId;
 failReuseError='worker_cache_invalid';
 healthBroken=true;
 state={connectionId:'conn-A',profileId:'A',profileVersion:1,status:'failed',serviceActive:false,error:{code:'worker_cache_invalid'}};
 assert.equal(await manager.refreshService({connectionId:'conn-A'}),null);
 assert.equal(manager.snapshot()[0].serviceStatus,'unavailable');
 const beforeFallback=opens.length;
 setup.registration.workerPackageVersion='0.20.0';
 await assert.rejects(manager.configureService(ref),/ssh_service_desktop_update_available/);
 assert.deepEqual(opens.slice(beforeFallback).map(value=>value.reuseOnly),[true]);
 assert.equal((await manager.serviceStatus(ref)).error.code,'ssh_service_desktop_update_available');
 delete setup.registration.workerPackageVersion;
 if(observedOffline){
  const open=f.connections.openService,blocked=opens.length;
  f.connections.openService=async(...args)=>{
   if(args[1].reuseOnly)state={...ref,status:'unknown',serviceActive:true};
   return open(...args);
  };
  await assert.rejects(manager.configureService(ref),/managed_compute_private_service_unavailable/);
  assert.deepEqual(opens.slice(blocked).map(value=>value.reuseOnly),[true]);
  f.connections.openService=open;
  state={...ref,status:'failed',serviceActive:false,error:{code:'worker_cache_invalid'}};
 }
 const repairedCache=await manager.configureService(ref);
 assert.equal(repairedCache.serviceStatus,'ready');
 assert.equal(opens.at(-1).reuseOnly,false);

 assert.notEqual(catalog.get('managed-ssh-hosting','A'),undefined);
 Object.assign(f.states.get('conn-A'),{status:'closed',authentication:'lost',closed:true});
 await manager.sweep();
 assert.equal(manager.snapshot().some(item=>item.profileId==='A'),false);
 assert.notEqual(catalog.get('managed-ssh-hosting','A'),undefined);
 manager.forgetProfile('A');
 assert.equal(catalog.get('managed-ssh-hosting','A'),undefined);
 assert.equal(manager.consoleEntries().entries.some(item=>item.profileId==='A'),false);
});
test('activating a completed migration closes only the retired transport and starts the reviewed successor',async()=>{
 const ref={connectionId:'conn-A',profileId:'A',profileVersion:1},profile={id:'A',version:1,kind:'ssh'};
 const parent='/home/user/.local/state/gpu-sampling-studio/ssh-services/';
 const hostIdentity={hostname:'fixture',uid:1000,machineId:'fixture-machine'},targetRuntimeId='b'.repeat(20);
 const health=(root,id)=>({name:'gpu-sampling-studio',execution_policy:'desktop-review-v1',root,hostIdentity,port:27980,
  runtime:root+'/runtimes/'+id.repeat(20),runtimeId:id.repeat(20),runtimeManifestSha256:id.repeat(64)});
 const old=health(parent+'original','a'),next=health(parent+'successor','b');
 const channel=(source,id)=>({...ref,status:'connected',serviceActive:true,channelKind:'private',serviceId:id,service:source});
 let view=channel(old,'retired-channel'),saved;
 const calls=[],connections={
  serviceState:async()=>view,closeService:async request=>{
   calls.push(['close',request.serviceId]);return view={...ref,serviceActive:false,status:'disconnected'};
  },
  openService:async(request,bootstrap)=>{
   calls.push(['open',bootstrap.payload.expected_runtime_id]);assert.equal(request.connectionId,ref.connectionId);
   view=channel(next,'successor-channel');
  },
  privateServiceRequest:async request=>request.target==='/api/health'?{status:200,data:next}:
   {status:200,data:{id:request.data.id,result:{tools:[{name:'inspect'}]}}}
 };
 const registration={read:()=>saved?{status:'configured',registration:saved}:{status:'unconfigured'},
  remember:(_profile,result)=>{saved=result;},validateReuse:()=>saved};
 const service=createManagedComputeServices({connections,registration,
  prepareResources:async(_source,options)=>{
   assert.equal(options.profileId,'successor');
   return {payload:{port:next.port,expected_runtime_id:targetRuntimeId,runtime_manifest_sha256:'b'.repeat(64)}};
  }});
 const context={ref,profile,targetRuntimeId,targetRoot:next.root,retiredRoots:[old.root],
  workspace:{hostIdentity,serviceNamespace:'successor',serviceObservation:{status:'new',namespace:'successor',authorityReserved:true}},guard(){}};
 await assert.rejects(service.activateMigration({...context,retiredRoots:[parent+'other']}),/managed_compute_service_changed/);
 assert.deepEqual(calls,[]);
 const client=await service.activateMigration(context);
 assert.equal(client.health.root,next.root);assert.equal(saved.runtimeId,targetRuntimeId);
 assert.deepEqual(calls,[['close','retired-channel'],['open',targetRuntimeId]]);
});
test('a same-directory service migration retains only the still-authorized conversation service lease',async t=>{
 const f=fixture(t),ref={connectionId:'conn-A',profileId:'A',profileVersion:1};
 const hostIdentity={hostname:'fixture',uid:1000,machineId:'fixture-id'};
 const old={profileId:'A',root:'/fixture/workspace',account:'fixture',hostIdentity,resourceId:'1'.repeat(64),workspaceId:'2'.repeat(64)};
 const next={...old,resourceId:'3'.repeat(64),workspaceId:'4'.repeat(64)};
 let active=old,deny=false,releasedDuringReview=false;
 const scope=threadId=>({provider:'codex',threadId,projectId:null,taskId:null,checkCurrent:()=>true});
 const first=scope('retained'),revoked=scope('revoked'),interrupted=scope('revoked-in-flight');
 const manager=f.make({restoreOwner:({provider,threadId})=>({provider,threadId,projectId:null,taskId:null}),
  authorizeTerminal:async scope=>{
   if(scope.threadId==='revoked-in-flight'&&active===next&&!releasedDuringReview){
    releasedDuringReview=true;await manager.release(interrupted,{resourceId:'ssh:A'});
   }
   return scope.threadId==='revoked'&&deny?'denied':true;
  },
  terminalPolicyRevision:scope=>scope.threadId==='revoked'&&deny?1:0,
  resourceWorkspace:{assertHandoff:async()=>active,publicWorkspace:value=>value,resolveHostedResourceWorkspace:()=>active},
  services:{async ssh(resource){
   const selected=resource.workspaceRegistration,oldTarget=selected.workspaceId===old.workspaceId;
   const root=oldTarget?'/fixture/old':'/fixture/elected',runtimeId=(oldTarget?'a':'b').repeat(20);
   return {id:(oldTarget?'a':'b').repeat(64),binding:{kind:'ssh',root,hostIdentity},health:{root,runtimeId,hostIdentity},
    async verify(){},async forward(){return {status:200,data:[]};}};
  }}});
 t.after(()=>manager.stop());
 await manager.publish(ref);await manager.refreshService({connectionId:ref.connectionId});
 for(const owner of [first,revoked,interrupted]){
  f.turn(owner,'使用材料中心',undefined,manager);
  await manager.acquire(owner,{resourceId:'ssh:A',access:'service'});
  assert.equal((await manager.resolveService(owner,'ssh:A')).sourceId,'a'.repeat(64));
 }
 const migration={ref,workspace:next,targetRoot:'/fixture/elected',targetRuntimeId:'b'.repeat(20),retiredRoots:['/fixture/old'],guard(){}};
 await manager.adoptMigratedWorkspace({...migration,workspace:{...next,root:'/different/path'}});
 assert.equal((await manager.resolveService(first,'ssh:A')).sourceId,'a'.repeat(64));
 active=next;deny=true;
 await manager.adoptMigratedWorkspace(migration);
 assert.equal((await manager.resolveService(first,'ssh:A')).sourceId,'b'.repeat(64));
 await assert.rejects(manager.resolveService(revoked,'ssh:A'),/lease_required|grant_required/);
 assert.equal(releasedDuringReview,true);
 await assert.rejects(manager.resolveService(interrupted,'ssh:A'),/lease_required/);
});

test('an already hosted connection reads the verified successor immediately after the workspace handoff',async t=>{
 const f=fixture(t), ref={connectionId:'conn-A',profileId:'A',profileVersion:1};
 const hostIdentity={hostname:'fixture',uid:1000,machineId:'fixture-id'},root='/fixture/workspace';
 const old={profileId:'A',root,account:'fixture',hostIdentity,resourceId:'1'.repeat(64),workspaceId:'2'.repeat(64)};
 const next={...old,resourceId:'3'.repeat(64),workspaceId:'4'.repeat(64),serviceNamespace:'elected'};
 let liveWorkspace=old;
 const sources=new Map();
 for(const [workspace,name,c] of [[old,'old','a'],[next,'elected','b']]){
  const serviceRoot='/fixture/'+name;
  const binding={kind:'ssh',hostIdentity,root:serviceRoot};
  const health={root:serviceRoot,hostIdentity,runtimeId:c.repeat(20)};
  sources.set(workspace.workspaceId,{id:c.repeat(64),generation:name,binding,health,async verify(){return health;},
   async forward(_method,target){return {status:200,data:target==='/api/runs'?[{id:name+'-run'}]:[]};}});
 }
 const manager=f.make({resourceWorkspace:{assertHandoff:async()=>liveWorkspace,publicWorkspace:value=>value,
   resolveHostedResourceWorkspace:()=>liveWorkspace},services:{async ssh(resource){return sources.get(resource.workspaceRegistration.workspaceId);}}});
 t.after(()=>manager.stop());
 await manager.publish(ref);await manager.refreshService({connectionId:ref.connectionId});
 const previous=manager.desktopRunSource(ref);
 assert.deepEqual(await previous.request('GET','/api/runs'),[{id:'old-run'}]);
 liveWorkspace=next;
 await manager.adoptMigratedWorkspace({ref,workspace:next,targetRoot:'/fixture/elected',targetRuntimeId:'b'.repeat(20),retiredRoots:['/fixture/old'],guard(){}});
 const successor=manager.desktopRunSource(ref);
 assert.deepEqual(await successor.request('GET','/api/runs'),[{id:'elected-run'}]);
 assert.throws(previous.check,/service_changed/);
 assert.equal(manager.snapshot()[0].serviceStatus,'ready');
});
