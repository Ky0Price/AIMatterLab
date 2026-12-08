import {taskWorkerTarget} from "../../backend/main/compute/explicit-worker-binding.mjs";
import {executionNotStartedPrefix} from '../../contracts/compute/run-operation-receipt.mjs';
import {restoreTaskWorker} from "../../backend/main/compute/worker-restore.mjs";
import test from 'node:test';import assert from 'node:assert/strict';
import {DeploymentOutbox,deploymentOutbox,deploymentConfig} from "../../frontend/features/workflows/deployment-draft.mjs";
import {validDeploymentDraft} from "../../contracts/compute/deployment-draft.mjs";

import {saveDeploymentDraft,deploymentContext,assertDeploymentWorker} from "../../backend/main/workspace/deployment-state.mjs";
import {TaskRecords} from "../../agent/sessions/task-records.mjs";import {prepareDeployment,saveDeployment} from "../../backend/main/workspace/task-deployment.mjs";import {executeTask} from "../../backend/main/workspace/task-execution.mjs";
import {createAgentWorkflowContext} from "../../agent/sessions/workflow-context.mjs";import {openDeploymentSession} from "../../backend/main/workspace/deployment-session.mjs";
import {WorkerClient} from "../../agent/tools/worker-client.mjs";
import {snapshotIdentity} from "../../contracts/compute/deployment.mjs";

const clone=value=>structuredClone(value),config={target:'local',projectId:'',targetId:'env',inputSource:'local',directoryName:'short',maxSeconds:300,gpu:0,resources:{cpus:1,gpus:1,memory_mb:1024,queue:'',account:''}},spec={name:'Compute fixture',policy:{engines:['pygas.build'],environments:['env'],clusters:[],input_roots:['/owned/inputs'],gpus:[0],max_seconds:3600,max_concurrent:1}};
function storage(){const data=new Map();return {getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};}
function fixture(){const data=new Map(),catalog={get:(kind,id)=>clone(data.get(kind+id)),put:(kind,id,v)=>{data.set(kind+id,clone(v));return v;},list:kind=>[...data.entries()].filter(([k])=>k.startsWith(kind)).map(([,v])=>clone(v))},records=new TaskRecords(catalog,()=>{}),task=records.create({workflowVersion:2,planningMode:true,provider:'codex',threadId:'thread',request:'Fixture'}),calls=[],projects=[];
 task.parameters={engine:'pygas.build',files:['/owned/inputs/build_bias.py'],family:'WTMetaD',cv_definition:'synthetic',cv_units:['angstrom'],atom_selection:[[0,1]],pbc_convention:'mic',cutoff:3,output_file:'bias.pt'};task.review={status:'ready',parameterRevision:task.parameterRevision};records.save(task);
 const worker={connection:{id:'connection'},identity:{distribution:'Ubuntu',root:'/worker'},async request(method,route,args){calls.push({method,route,args});if(route==='/api/projects'){if(method==='GET')return clone(projects);projects.push(clone(args));return clone(args);}if(route==='/api/environments')return [{id:'env'}];if(route==='/api/clusters')return [];if(route==='/api/runs/prepare')return {id:'run',engine:'pygas.build',project_id:args.spec.project_id,status:'draft',snapshots:[]};throw Error(route);}};
 return {records,task,worker,calls,projects};
}
test('Incomplete deployment settings persist without granting review or creating worker records',()=>{const f=fixture(),before=clone(f.records.read(f.task.id).review);const saved=saveDeploymentDraft(f.records,f.worker,{taskId:f.task.id,value:{...config,directoryName:'',maxSeconds:0},expectedRevision:0,mutationId:'settings-1'});assert.equal(saved.deploymentDraft.config.projectId,'');assert.deepEqual(saved.review,before);assert.equal(saved.deployment,undefined);assert.deepEqual(saved.deploymentDraft.workerBinding,f.worker.identity);assert.equal(f.calls.length,0);assert.deepEqual(deploymentConfig(f.records.read(f.task.id)),saved.deploymentDraft.config);});
test('Draft retries are idempotent, concurrent revisions and changed retry content are rejected',()=>{const f=fixture(),args={taskId:f.task.id,value:config,expectedRevision:0,mutationId:'settings-1'};const first=saveDeploymentDraft(f.records,f.worker,args);assert.deepEqual(saveDeploymentDraft(f.records,f.worker,args),first);assert.throws(()=>saveDeploymentDraft(f.records,f.worker,{...args,mutationId:'settings-2'}),/其他页面/);assert.throws(()=>saveDeploymentDraft(f.records,f.worker,{...args,value:{...config,maxSeconds:9}}),/内容发生变化/);});
test('A worker identity mismatch blocks draft, context and preparation without any worker mutation',async()=>{const f=fixture();saveDeploymentDraft(f.records,f.worker,{taskId:f.task.id,value:config,expectedRevision:0,mutationId:'settings-1'});f.worker.identity.root='/other';assert.throws(()=>saveDeploymentDraft(f.records,f.worker,{taskId:f.task.id,value:config,expectedRevision:1,mutationId:'settings-2'}),/不同/);await assert.rejects(deploymentContext(f.records,f.worker,{taskId:f.task.id}),/不同/);await assert.rejects(prepareDeployment(f.records,f.worker,{taskId:f.task.id}),/不同/);assert.equal(f.calls.length,0);});
test('Catalog reads cannot mix two service connections or turn failed lists into missing projects',async()=>{const f=fixture(),original=f.worker.request.bind(f.worker);f.worker.request=async(...args)=>{const result=await original(...args);if(args[1]==='/api/environments')f.worker.connection={id:'other'};return result;};await assert.rejects(deploymentContext(f.records,f.worker,{taskId:f.task.id}),/连接已变化/);f.worker.request=async()=>null;await assert.rejects(deploymentContext(f.records,f.worker,{taskId:f.task.id}),/完整读取/);});
test('Draft outbox saves latest edits through remount, A-B-A typing and process restart',async()=>{const f=fixture(),local=storage(),box=deploymentOutbox(f.task.id,local);let release,entered;const reached=new Promise(resolve=>entered=resolve),saved=[];box.stage(config,f.task);const pending=box.flush(async args=>{saved.push(args.value.maxSeconds);if(saved.length===1){entered();await new Promise(resolve=>release=resolve);}return saveDeploymentDraft(f.records,f.worker,args);});await reached;box.stage({...config,maxSeconds:400},f.task);box.stage({...config,maxSeconds:300},f.task);assert.equal(deploymentOutbox(f.task.id,local),box);assert.equal(new DeploymentOutbox(f.task.id,local).current(f.task).maxSeconds,300);release();await pending;assert.deepEqual(saved,[300,300]);assert.equal(box.pending,null);assert.equal(box.current(f.records.read(f.task.id)).targetId,'env');assert.equal(new DeploymentOutbox(f.task.id,local).pending,null);});
test('A failed settings write remains local and never discards an unacknowledged or foreign reply',async()=>{for(const result of [null,{id:'foreign',deploymentDraft:{revision:1}}]){const f=fixture(),local=storage(),box=new DeploymentOutbox(f.task.id,local);box.stage(config,f.task);await assert.rejects(box.flush(async()=>result),/保存未确认/);assert(new DeploymentOutbox(f.task.id,local).pending);}});
test('A corrupted settings cache is retained and cannot silently become an empty executable draft',async()=>{const local=storage();local.setItem('studio.deployment.pending.x','broken');const box=new DeploymentOutbox('x',local);assert(box.error);assert.equal(local.getItem('studio.deployment.pending.x'),'broken');assert.throws(()=>box.stage(config,{id:'x'}),/缓存/);await assert.rejects(box.flush(async()=>null),/缓存/);for(const value of [{...config,extra:'unsupported'},{...config,resources:{...config.resources,secret:'unknown'}}])assert.throws(()=>validDeploymentDraft(value));});
test('Concurrent prepare clicks join the same attempt and cannot create multiple run drafts',async()=>{const f=fixture();saveDeploymentDraft(f.records,f.worker,{taskId:f.task.id,value:config,expectedRevision:0,mutationId:'concurrent-prepare'});saveDeployment(f.records,{taskId:f.task.id,value:config},undefined,f.worker);const original=f.worker.request.bind(f.worker);let release,entered;const reached=new Promise(resolve=>entered=resolve);f.worker.request=async(...args)=>{if(args[1]==='/api/runs/prepare'){entered();await new Promise(resolve=>release=resolve);}return original(...args);};const one=prepareDeployment(f.records,f.worker,{taskId:f.task.id});await reached;const two=prepareDeployment(f.records,f.worker,{taskId:f.task.id});await assert.rejects(executeTask(f.records,f.worker,{runChecks:true,taskId:f.task.id,artifactId:'other'}),/已有操作/);release();assert.deepEqual(await one,await two);assert.equal(f.calls.filter(call=>call.route==='/api/runs/prepare').length,1);});
test('Deployment opens its own conversation independent of a global project selection',async()=>{const f=fixture(),activeTasks=new Map(),agents={active:'codex',selectContext:async()=>{},disconnect:()=>{}},workflowContext=createAgentWorkflowContext({records:f.records,activeTasks,selectedProvider:()=>agents.active});const value=await openDeploymentSession({records:f.records,agents,workflowContext,connect:async()=>{},assertIdle:()=>{}},{taskId:f.task.id});assert.equal(value.conversation.taskId,f.task.id);assert.equal(workflowContext.current().taskId,f.task.id);assert.equal(activeTasks.get('codex'),f.task.id);});
test('A late deployment open cannot steal the selection from a newer conversation',async()=>{const f=fixture(),other=f.records.create({workflowVersion:2,planningMode:true,provider:'codex',threadId:'other',request:'Other'}),activeTasks=new Map(),agents={active:'codex',selectContext:async()=>{},disconnect:()=>{}},workflowContext=createAgentWorkflowContext({records:f.records,activeTasks,selectedProvider:()=>agents.active});let release,entered;const reached=new Promise(resolve=>entered=resolve),one=openDeploymentSession({records:f.records,agents,workflowContext,connect:async()=>{entered();await new Promise(resolve=>release=resolve);},assertIdle:()=>{}},{taskId:f.task.id});await reached;await openDeploymentSession({records:f.records,agents,workflowContext,connect:async()=>{},assertIdle:()=>{}},{taskId:other.id});release();await assert.rejects(one,/conversation changed/);assert.equal(workflowContext.current().taskId,other.id);});
test('A newer unconfirmed settings draft blocks old prepare and execution before worker access',async()=>{const f=fixture();saveDeploymentDraft(f.records,f.worker,{taskId:f.task.id,value:config,expectedRevision:0,mutationId:'new-draft-gate'});saveDeployment(f.records,{taskId:f.task.id,value:config},undefined,f.worker);saveDeploymentDraft(f.records,f.worker,{taskId:f.task.id,value:{...config,maxSeconds:8},expectedRevision:1,mutationId:'newer-settings'});const count=f.calls.length;await assert.rejects(prepareDeployment(f.records,f.worker,{taskId:f.task.id}),/草稿与已确认/);await assert.rejects(executeTask(f.records,f.worker,{runChecks:true,taskId:f.task.id,artifactId:'old'}),/草稿与已确认/);assert.equal(f.calls.length,count);});
test('Worker connects coalesce identical settings and serialize a different requested service',async()=>{const worker=new WorkerClient(),entered=[],gates=[];worker.open=async settings=>{entered.push(settings.workerRoot);await new Promise(resolve=>gates.push(resolve));return settings.workerRoot;};const settings={distribution:'Ubuntu',workerRoot:'/first',workerPort:1};const a=worker.connect(settings,'source'),same=worker.connect({...settings},'source'),other=worker.connect({...settings,workerRoot:'/second'},'source');assert.deepEqual(entered,['/first']);gates.shift()();assert.equal(await a,'/first');assert.equal(await same,'/first');await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(entered,['/first','/second']);gates.shift()();assert.equal(await other,'/second');worker.close();});
test('Closed typed deployment requests reject extra authorization fields without accessing the worker',async()=>{const f=fixture();assert.throws(()=>saveDeploymentDraft(f.records,f.worker,{taskId:f.task.id,value:config,expectedRevision:0,mutationId:'settings-1',authorization:true}),/typed/);await assert.rejects(deploymentContext(f.records,f.worker,{taskId:f.task.id,project_id:'foreign'}),/typed/);assert.equal(f.calls.length,0);});

// Actual TaskRecords + executeTask; every worker response below is an inert
// contract fixture. No connection, scheduler operation or scientific engine runs.
function executionAuthFixture({kind='cluster-run',errorCode='needs_human_auth',stage='submit',legacy=false,localHuman=false}={}){
 const f=fixture(),hooks={},requests=[],authority={kind:'local-human',id:'fixture-review',sha256:'b'.repeat(64)};
 f.worker.connectionEpoch=7;f.worker.connectionTarget={port:8888};
 const run={id:'prepared-fixture',kind,name:'Prepared fixture',project_id:'compute-project',cluster_id:kind==='cluster-run'?'saved-cluster':undefined,nonce:'fixture-original-nonce',directory:'/worker/runs/prepared-fixture',engine:'pygas.build',status:'draft',validation:{status:'not_run'},submit_attempted:false,job_id:null,inputs:{'run.in':'/worker/projects/compute-project/inputs/run.in'},snapshots:[{name:'run.in',sha256:'a'.repeat(64),size:12,source:'/worker/projects/compute-project/inputs/run.in'}],parameters:{temperature:300},resources:{cpus:1,gpus:0,memory_mb:512,queue:'fixture'},max_seconds:60,cluster:kind==='cluster-run'?{id:'saved-cluster',version:3,scheduler:'slurm',environment:{executables:{python:'/registered/python'}}}:undefined};
 const value=f.records.read(f.task.id);value.workflowVersion=legacy?1:2;value.projectId='compute-project';value.artifacts=[{id:run.id,kind,name:run.name,engine:run.engine,parameters:clone(run.parameters),preparedRevision:value.parameterRevision}];value.review={status:'ready',parameterRevision:value.parameterRevision,artifactIds:[run.id],summary:'Original reviewed fixture'};
 value.deployment={revision:2,workerBinding:{...f.worker.identity,port:8888},config:{...config,target:kind==='cluster-run'?'cluster':'local',projectId:run.project_id,targetId:kind==='cluster-run'?run.cluster_id:'env',resources:clone(run.resources)},prepared:{artifactId:run.id,parameterRevision:value.parameterRevision,deploymentRevision:2}};
 if(localHuman){value.deployment.prepared.reviewAuthority=clone(authority);value.localInputReview={status:'confirmed',receiptId:'fixture-review'};}
 value.deployment.prepared.inputIdentity=snapshotIdentity(value,run);f.records.save(value);
 let statuses=0;
 f.worker.request=async(method,route,args)=>{
  requests.push({method,route,args:clone(args)});assert.equal(method,'POST');assert.equal(args.run_id,run.id);
  if(route.endsWith('/status')){statuses++;if(statuses>1)await hooks.proof?.(run);if(statuses>1&&hooks.proofError)throw Error('fixture proof unavailable');return clone(run);}
  if(route.endsWith('/validate')){await hooks.validate?.(run);if(stage==='validate')throw Error(errorCode);run.status='ready';run.validation={status:'passed'};return clone(run);}
  if(route.endsWith('/submit')){assert.equal(f.records.read(f.task.id).execution.phase,'submitting');await hooks.submit?.(run);throw Error(errorCode);}
  throw Error('Unexpected fixture route '+route);
 };
 const localReview=localHuman?{authority:()=>clone(authority),beginOperation:()=>({id:'fixture-operation'}),assertOperation:()=>{},verify:async()=>({authority:clone(authority)}),verifyPrepared:async()=>({authority:clone(authority)})}:undefined;
 return {...f,run,hooks,requests,localReview,read:()=>f.records.read(f.task.id),mutate:change=>{const value=f.records.read(f.task.id);change(value);f.records.save(value);},execute:()=>executeTask(f.records,f.worker,{runChecks:true,taskId:f.task.id,artifactId:run.id,inputReceipt:f.records.read(f.task.id).deployment.prepared.inputIdentity},localReview)};
}

for(const errorCode of ['needs_human_auth','needs_worker_update'])test('Recognized cluster '+errorCode+' reads a fresh exact no-dispatch proof and preserves the prepared review',async()=>{
 const f=executionAuthFixture({errorCode}),before=f.read();
 await assert.rejects(f.execute(),error=>error.message===executionNotStartedPrefix+errorCode&&error.cause?.message===errorCode);
 const after=f.read();
 assert.equal(after.execution.phase,'blocked');assert.equal(after.execution.authenticationRequired,true);assert.equal(after.execution.notSubmitted,true);assert.equal(after.execution.artifactId,f.run.id);assert.deepEqual(after.deployment.prepared,before.deployment.prepared);assert.deepEqual(after.review,before.review);
 assert.deepEqual(f.requests.map(x=>x.route),['/api/cluster/status','/api/cluster/validate','/api/cluster/submit','/api/cluster/status']);assert.equal(f.requests.filter(x=>x.route.endsWith('/submit')).length,1);
});

test('A fresh cluster health observation does not change its immutable prepared snapshot or claim submission',async()=>{
 const f=executionAuthFixture(),before=f.read();f.run.cluster.connection_check={status:'passed',observed_at:1};f.run.cluster.probe={observed_at:1};f.hooks.proof=run=>{run.cluster.connection_check={status:'failed',observed_at:2};run.cluster.probe={observed_at:2};};await assert.rejects(f.execute(),/needs_human_auth/);const after=f.read();assert.equal(after.execution.phase,'blocked');assert.equal(after.execution.notSubmitted,true);assert.deepEqual(after.review,before.review);assert.deepEqual(after.deployment.prepared,before.deployment.prepared);
});

test('A changed worker source before proof recognition prevents even a fresh proof read and stays unknown',async()=>{
 const f=executionAuthFixture();f.hooks.submit=()=>{f.worker.connectionEpoch++;};await assert.rejects(f.execute(),/needs_human_auth/);const after=f.read();assert.equal(after.execution.phase,'unknown');assert.notEqual(after.execution.notSubmitted,true);assert.deepEqual(f.requests.map(x=>x.route),['/api/cluster/status','/api/cluster/validate','/api/cluster/submit']);
});

test('Missing original nonce or worker epoch cannot manufacture a no-dispatch auth proof',async()=>{
 for(const missing of ['nonce','epoch']){const f=executionAuthFixture();if(missing==='nonce')delete f.run.nonce;else delete f.worker.connectionEpoch;await assert.rejects(f.execute(),/needs_human_auth/);assert.equal(f.read().execution.phase,'unknown');assert.notEqual(f.read().execution.notSubmitted,true);assert.equal(f.requests.filter(x=>x.route.endsWith('/status')).length,1);}
});

for(const [label,change]of [
 ['artifact id',run=>{run.id='foreign-artifact';}],['project',run=>{run.project_id='foreign-project';}],['cluster id',run=>{run.cluster_id='foreign-cluster';}],['nonce',run=>{run.nonce='different-original-nonce';}],
 ['directory',run=>{run.directory='/other/immutable-run';}],['engine',run=>{run.engine='gpumd.md';}],['inputs',run=>{run.inputs['run.in']='/other/input/run.in';}],['snapshot hash',run=>{run.snapshots[0].sha256='c'.repeat(64);}],['snapshot size',run=>{run.snapshots[0].size++;}],['snapshot source',run=>{run.snapshots[0].source='/other/input/run.in';}],
 ['parameters',run=>{run.parameters.temperature=301;}],['resources',run=>{run.resources.cpus++;}],['walltime',run=>{run.max_seconds++;}],['saved cluster version',run=>{run.cluster.version++;}],['saved cluster environment',run=>{run.cluster.environment.executables.python='/other/python';}],['new immutable cluster field',run=>{run.cluster.future_route_revision='changed';}],
 ['submission attempted',run=>{run.submit_attempted=true;}],['job identity',run=>{run.job_id='observed-job';}],['worker status unknown',run=>{run.status='unknown';}],['worker status running',run=>{run.status='running';}]
])test('An auth rejection with changed '+label+' proof remains unknown and never retries submission',async()=>{
 const f=executionAuthFixture();f.hooks.proof=change;await assert.rejects(f.execute(),/needs_human_auth/);const after=f.read();assert.equal(after.execution.phase,'unknown');assert.notEqual(after.execution.notSubmitted,true);assert.notEqual(after.execution.authenticationRequired,true);assert.equal(after.review.status,'ready');assert.equal(f.requests.filter(x=>x.route.endsWith('/submit')).length,1);assert.equal(f.requests.filter(x=>x.route.endsWith('/status')).length,2);
});

for(const [label,change]of [
 ['worker epoch',f=>{f.worker.connectionEpoch++;}],['worker connection',f=>{f.worker.connection={id:'replacement'};}],['original source binding',f=>f.mutate(task=>{task.deployment.workerBinding.root='/other-worker';})],
 ['scientific review',f=>f.mutate(task=>{task.review.status='not_run';})],['prepared artifact',f=>f.mutate(task=>{task.deployment.prepared.artifactId='other-prepared';})],
 ['artifact metadata',f=>f.mutate(task=>{task.artifacts[0].name='Changed while proving';})],['science revision',f=>f.mutate(task=>{task.parameterRevision++;})],
 ['deployment revision',f=>f.mutate(task=>{task.deployment.revision++;})],['saved input receipt',f=>f.mutate(task=>{task.deployment.prepared.inputIdentity='other-receipt';})]
])test('A late '+label+' change preserves independent draft edits and verifies the original worker proof',async()=>{
 const f=executionAuthFixture();f.hooks.proof=()=>change(f);await assert.rejects(f.execute(),/needs_human_auth/);const after=f.read();assert.equal(after.execution.phase,['worker epoch','worker connection','original source binding'].includes(label)?'unknown':'blocked');assert.equal(after.execution.notSubmitted,!['worker epoch','worker connection','original source binding'].includes(label)?true:undefined);assert.equal(f.requests.filter(x=>x.route.endsWith('/submit')).length,1);
});

test('A failed fresh auth proof read stays unknown, keeps the original artifact and never polls or submits again automatically',async()=>{
 const f=executionAuthFixture();f.hooks.proofError=true;await assert.rejects(f.execute(),/needs_human_auth/);const before=f.requests.length,after=f.read();assert.equal(after.execution.phase,'unknown');assert.equal(after.execution.artifactId,f.run.id);assert.notEqual(after.execution.notSubmitted,true);await assert.rejects(f.execute(),/proof unavailable/);assert.equal(f.requests.length,before+1);
});

for(const errorCode of ['remote_transport_unconfirmed','remote_operation_unconfirmed','response lost','needs_human_auth with extra text'])test('A genuine or ambiguous '+errorCode+' submit error never triggers the auth-proof reset',async()=>{
 const f=executionAuthFixture({errorCode});await assert.rejects(f.execute(),error=>error.message===errorCode);const after=f.read();assert.equal(after.execution.phase,'unknown');assert.notEqual(after.execution.notSubmitted,true);assert.equal(after.review.status,'ready');assert.equal(f.requests.filter(x=>x.route.endsWith('/status')).length,1);assert.equal(f.requests.filter(x=>x.route.endsWith('/submit')).length,1);
});

test('An already unknown cluster record is reconciled read-only without validation, submit or auth reset',async()=>{
 const f=executionAuthFixture();f.run.status='unknown';f.run.submit_attempted=true;f.mutate(task=>{task.execution={artifactId:f.run.id,phase:'unknown',status:'unknown'};});const result=await f.execute();assert.equal(result.status,'unknown');const after=f.read();assert.equal(after.execution.phase,'unknown');assert.notEqual(after.execution.notSubmitted,true);assert.deepEqual(f.requests.map(x=>x.route),['/api/cluster/status']);
});

test('Desktop unknown delivery cannot be reset by a ready worker record or cause a second submit',async()=>{
 const f=executionAuthFixture();f.run.status='ready';const execution={artifactId:f.run.id,phase:'unknown',status:'unknown',message:'Original delivery remains uncertain'};f.mutate(task=>{task.execution=clone(execution);});await assert.rejects(f.execute(),/pending|never resubmit unknown/);assert.deepEqual(f.read().execution,execution);assert.deepEqual(f.requests.map(x=>x.route),['/api/cluster/status']);
});

test('Legacy reviewed cluster artifacts receive the same exact no-dispatch auth classification',async()=>{
 const f=executionAuthFixture({legacy:true}),before=f.read();await assert.rejects(f.execute(),/needs_human_auth/);const after=f.read();assert.equal(after.execution.phase,'blocked');assert.equal(after.execution.notSubmitted,true);assert.deepEqual(after.review,before.review);
});

for(const stage of ['validate','submit'])test('Local engine '+stage+' failures keep the existing policy and never use cluster auth recovery',async()=>{
 const f=executionAuthFixture({kind:'run',stage,localHuman:true});
 await assert.rejects(f.execute(),/needs_human_auth/);
 const after=f.read(),beforeSubmission=stage==='validate';
 assert.equal(after.execution.phase,beforeSubmission?'blocked':'unknown');
 assert.equal(after.execution.notSubmitted,beforeSubmission?true:undefined);
 assert.equal(after.execution.authenticationRequired,beforeSubmission?true:undefined);
 assert.equal(after.review.status,'ready');assert.equal(after.localInputReview.status,'confirmed');
 assert.equal(f.requests.filter(x=>x.route.endsWith('/submit')).length,beforeSubmission?0:1);
 assert(f.requests.every(x=>x.route.startsWith('/api/run/')));
});

test('saved historical deployment retains its exact port without dispatching a local restore',async()=>{
 const f=fixture();f.worker.connectionTarget={port:9012};
 const draft=saveDeploymentDraft(f.records,f.worker,{taskId:f.task.id,value:config,expectedRevision:0,mutationId:'port-preserve-1'});
 assert.equal(draft.deploymentDraft.workerBinding.port,9012);
 saveDeployment(f.records,{taskId:f.task.id,value:{...config,projectId:'project'}},undefined,f.worker);
 const saved=f.records.read(f.task.id),settings={distribution:'Other',workerRoot:'/other',workerPort:9999};
 assert.equal(saved.deployment.workerBinding.port,9012);assert.equal(taskWorkerTarget(saved,settings,{}).workerPort,9012);
 const worker={restore:async()=>assert.fail('retired local restore')};
 const result=await restoreTaskWorker({records:f.records,worker,settings:()=>settings,selection:()=>({taskId:saved.id,provider:saved.provider,threadId:saved.threadId})},{taskId:saved.id});
 assert.equal(result.reason,'local_compute_retired');assert.deepEqual(f.records.read(f.task.id),saved);assert.equal(f.calls.length,0);
});

test('deployment binding rejects invalid actual port instead of saving default or erasing source',()=>{for(const port of [0,'9012',null,65536]){const f=fixture();f.worker.connectionTarget={port};assert.throws(()=>saveDeploymentDraft(f.records,f.worker,{taskId:f.task.id,value:config,expectedRevision:0,mutationId:'invalid-port'}),/端口/);assert.equal(f.records.read(f.task.id).deploymentDraft,undefined);}});
