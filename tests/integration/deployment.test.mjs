import test from 'node:test';import assert from 'node:assert/strict';
import {TaskRecords} from "../../agent/sessions/task-records.mjs";import {saveDeployment,prepareDeployment as prepareActualDeployment} from "../../backend/main/workspace/task-deployment.mjs";import {scienceOnly,scientificSpec,deploymentCurrent,inputControlParameters} from "../../contracts/compute/deployment.mjs";
import {executeTask} from "../../backend/main/workspace/task-execution.mjs";
function fixture(){const data=new Map(),catalog={get:(k,id)=>structuredClone(data.get(k+id)),put:(k,id,v)=>{data.set(k+id,structuredClone(v));return v;},list:k=>[...data.entries()].filter(([key])=>key.startsWith(k)).map(([,v])=>structuredClone(v))},records=new TaskRecords(catalog,()=>{});const task=records.create({workflowVersion:2,planningMode:true,provider:'codex',threadId:'thread',request:'MetaD',projectId:'project'});const current=records.read(task.id);current.parameters={engine:'gpumd.sampling',files:['/fixture/run.in','/fixture/model.xyz','/fixture/bias.pt','/fixture/GAScfg.yaml'],bias_file:'bias.pt',structure_file:'model.xyz',mode:'static',cutoff:3,cv_size:2,sampling:{walkers:1}};current.steps=[];current.review={status:'ready',parameterRevision:current.parameterRevision};records.save(current);return {records,task:current};}
const config={target:'cluster',targetId:'cluster',projectId:'',inputSource:'local',directoryName:'short-metad',maxSeconds:300,resources:{cpus:1,gpus:1,memory_mb:4096,queue:'short',account:''}};
test('Scientific workflow strips deployment fields without discarding scientific settings',()=>{const value=scienceOnly({engine:'gpumd.sampling',md:{temperature:300,environment_id:'private'},resources:{queue:'private'},files:['/a/model.xyz']},[{id:'md',title:'MD',fields:[{key:'md.temperature'},{key:'resources.queue'}]},{id:'deploy',title:'队列部署',fields:[{key:'resources.queue'}]}],['resources.queue','md.temperature']);assert.equal(value.parameters.md.temperature,300);assert(!('resources' in value.parameters));assert.equal(value.steps.length,1);assert.deepEqual(value.missing,['md.temperature']);});
test('Scientific review succeeds without deployment or a prepared run',()=>{const {records,task}=fixture();records.prepareTurn('codex',{threadId:'thread',reviewMode:true});records.event({provider:'codex',method:'item/completed',params:{threadId:'thread',item:{tool:'present_task',result:{kind:'task-parameters',id:task.id,name:'MetaD',parameters:task.parameters,steps:[],missing_fields:[]}}}});records.event({provider:'codex',method:'turn/completed',params:{threadId:'thread',turn:{status:'completed'}}});const saved=records.read(task.id);assert.equal(saved.review.status,'ready');assert.equal(saved.artifacts.length,0);assert(!saved.deployment);});
test('Single walker is default, multiple CVs are allowed and multiple walkers are explicit unsupported',()=>{const {task}=fixture();delete task.parameters.sampling;assert.equal(scientificSpec(task).parameters.sampling.walkers,1);task.parameters.sampling={walkers:2};assert.throws(()=>scientificSpec(task),/多 walker/);});
test('Deployment changes preserve science review and invalidate only deployment snapshots',async()=>{const {records,task}=fixture();saveDeployment(records,{taskId:task.id,value:config});const calls=[],worker={request:async(_method,route,data)=>{calls.push({route,data});return {id:'run-'+calls.length,kind:'cluster-run',engine:'gpumd.sampling',project_id:data.spec.project_id,status:'draft'};}};await prepareDeployment(records,worker,{taskId:task.id});assert(deploymentCurrent(records.read(task.id)));saveDeployment(records,{taskId:task.id,value:{...config,resources:{...config.resources,queue:'another'}}});const next=records.read(task.id);assert.equal(next.review.status,'ready');assert.equal(next.parameterRevision,task.parameterRevision);assert(!deploymentCurrent(next));await prepareDeployment(records,worker,{taskId:task.id});assert.notEqual(calls[0].data.spec.idempotency_key,calls[1].data.spec.idempotency_key);});
test('Changed science creates a new immutable deployment request without requiring new review',async()=>{const {records,task}=fixture();saveDeployment(records,{taskId:task.id,value:config});const calls=[],worker={request:async(_m,_route,{spec})=>{calls.push(spec);return {id:'run',kind:'cluster-run',engine:spec.engine,project_id:spec.project_id,status:'draft',snapshots:[{name:'run.in',sha256:'hash-'+spec.parameters.cv_size}]};}};await prepareDeployment(records,worker,{taskId:task.id});const changed=records.edit({id:task.id,changes:{cv_size:1}});await prepareDeployment(records,worker,{taskId:task.id});assert.equal(records.read(task.id).review.status,'not_run');assert.notEqual(calls[0].idempotency_key,calls[1].idempotency_key);assert.throws(()=>records.edit({id:task.id,changes:{queue:'bad'}}),/独立部署/);});
test('Prepared execution captures its revisions while settings edits become next draft',async()=>{
 const {records,task}=fixture();saveDeployment(records,{taskId:task.id,value:config});
 const run={id:'run',kind:'cluster-run',engine:'gpumd.sampling',project_id:'project',status:'draft'};let submit=0;
 const worker={request:async(_method,route,data)=>{
  if(route.endsWith('prepare'))run.project_id=data.spec.project_id;
  if(route.endsWith('prepare')||route.endsWith('status'))return {...run};
  if(route.endsWith('validate')){
   saveDeployment(records,{taskId:task.id,value:{...config,maxSeconds:200}});
   return {...run,status:'ready',validation:{status:'passed'}};
  }
  assert(route.endsWith('submit'));submit++;return {...run,status:'queued'};
 }};
 await prepareDeployment(records,worker,{taskId:task.id});
 await executeTask(records,worker,{runChecks:true,taskId:task.id,artifactId:run.id,inputReceipt:records.read(task.id).deployment.prepared.inputIdentity});
 assert.equal(submit,1);assert.equal(records.read(task.id).deployment.config.maxSeconds,200);
});

test('Changed metadata with identical actual inputs produces an explicit advisory finding',async()=>{const {records,task}=fixture();saveDeployment(records,{taskId:task.id,value:config});const worker={request:async(_method,_route,{spec})=>({id:'run',kind:'cluster-run',project_id:spec.project_id,engine:'gpumd.sampling',status:'draft',snapshots:[{name:'run.in',sha256:'same'}]})};await prepareDeployment(records,worker,{taskId:task.id});let next=records.edit({id:task.id,changes:{cv_size:3}});next.review={status:'ready',parameterRevision:next.parameterRevision};records.save(next);await prepareDeployment(records,worker,{taskId:task.id});assert.equal(records.read(task.id).inputBinding.findings[0].code,'declared_controls_changed_with_identical_inputs');});

test('Execution requires a receipt tied to the precise prepared input hashes',async()=>{const {records,task}=fixture();saveDeployment(records,{taskId:task.id,value:config});let requests=0;const worker={request:async(_method,_route,{spec})=>{requests++;return {id:'run',kind:'cluster-run',project_id:spec.project_id,engine:'gpumd.sampling',status:'draft',snapshots:[{name:'run.in',sha256:'new',size:10}]};}};await prepareDeployment(records,worker,{taskId:task.id});requests=0;await assert.rejects(executeTask(records,worker,{runChecks:true,taskId:task.id,artifactId:'run',inputReceipt:'old'}),/actual input/);assert.equal(requests,0);});

test("Native NEB keeps endpoints and optimizer separate from sampling walkers",()=>{const task={parameters:{engine:"gpumd.neb",files:["/fixture/run.in","/fixture/is.xyz","/fixture/fs.xyz","/fixture/nep.txt"],neb:{optimizer:"fire",force_tolerance:0.01,max_steps:1000}}};const spec=scientificSpec(task);assert.equal(spec.engine,"gpumd.neb");assert.equal(spec.parameters.neb.max_steps,1000);assert.equal(spec.parameters.sampling,undefined);assert.equal(spec.inputs["is.xyz"],"/fixture/is.xyz");});


test('Changed declared controls preserve actual input hashes and expose the mismatch as a finding',async()=>{
 const {records,task}=fixture();task.parameters.md={temperature:300,steps:10};task.parameters.structure={provenance:'first read'};task.parameters.review={scope:'first'};records.save(task);saveDeployment(records,{taskId:task.id,value:config});
 const worker={request:async(_method,_route,{spec})=>({id:'run',kind:'cluster-run',project_id:spec.project_id,engine:'gpumd.sampling',status:'draft',snapshots:[{name:'run.in',sha256:'unchanged'}]})};await prepareDeployment(records,worker,{taskId:task.id});
 function reviewed(parameters){const next=records.read(task.id);next.parameters=parameters;next.parameterRevision++;next.review={status:'ready',parameterRevision:next.parameterRevision};records.save(next);return next;}
 const evidence=structuredClone(task.parameters);evidence.review={scope:'fresh read',derived_inputs:{atomic_number:29,driver_dt:0.0001}};evidence.structure.provenance='read back with the same hash';evidence.md.settings_source='current driver';evidence.validation={atom_selection:[0,3],fd_step:1e-5};reviewed(evidence);await prepareDeployment(records,worker,{taskId:task.id});
 for(const change of [p=>p.md.temperature=310,p=>p.md.time_step_fs=0.1,p=>delete p.md.steps,p=>p.unregistered_control=1,p=>p.md.driver_dt=0.0001,p=>p.structure.atomic_number=29]){
  const changed=structuredClone(evidence);change(changed);reviewed(changed);await prepareDeployment(records,worker,{taskId:task.id});assert.equal(records.read(task.id).inputBinding.findings[0].code,'declared_controls_changed_with_identical_inputs');
 }
});

test('A reviewed authoring workspace executes only in the session scope recorded by preparation',async()=>{
 for(const runProject of ['project','foreign']){
  const {records,task}=fixture();task.projectId='draft-authoring';task.authoring={projectId:'draft-authoring'};records.save(task);saveDeployment(records,{taskId:task.id,value:{...config,target:'local',targetId:'env'}});
  let submitted=0;const run={id:'target',engine:'gpumd.sampling',project_id:runProject,status:'draft',snapshots:[{name:'run.in',sha256:'hash',size:4}]};const worker={request:async(_method,route,data)=>{if(route==='/api/authoring/adopt')return {paths:Object.fromEntries(data.paths.map(path=>[path,path]))};if(route.endsWith('prepare')){run.project_id=data.spec.project_id;assert.match(run.project_id,/^workflow-scope-/);return run;}if(route.endsWith('status'))return runProject==='foreign'?{...run,project_id:'foreign'}:run;if(route.endsWith('validate'))return {...run,validation:{status:'passed'}};if(route.endsWith('submit')){submitted++;return {...run,status:'queued'};}throw Error(route);}};
  await prepareDeployment(records,worker,{taskId:task.id});const receipt=records.read(task.id).deployment.prepared.inputIdentity;
  if(runProject==='foreign')await assert.rejects(executeTask(records,worker,{runChecks:true,taskId:task.id,artifactId:'target',inputReceipt:receipt}),/Run identity does not match the workflow deployment/);else{await executeTask(records,worker,{runChecks:true,taskId:task.id,artifactId:'target',inputReceipt:receipt});assert.equal(records.read(task.id).projectId,'draft-authoring');}
  assert.equal(submitted,runProject==='project'?1:0);
 }
});

test('Authoritative scientific preparation rejects a blocked composition despite a stale ready flag',()=>{
 const task={parameters:{engine:'gpumd.md',files:['/owned/run.in','/owned/model.xyz','/owned/nep.txt']},composition:{status:'blocked',render_blocked:true},review:{status:'ready'}};
 assert.throws(()=>scientificSpec(task),/CV\/bias/);
});


test('Input bindings canonicalize only equal declared CV group aliases, preserving all science controls',()=>{
 const full=Array.from({length:108},(_,i)=>i),base={cv:{atom_selection:full,unit:'dimensionless'},sigma:[.1]};
 const root={atom_selection:full,cv:{unit:'dimensionless'},sigma:[.1]};
 assert.deepEqual(inputControlParameters(base),inputControlParameters({...base,atom_selection:full}));
 assert.deepEqual(inputControlParameters(base),inputControlParameters(root));
 assert.notDeepEqual(inputControlParameters(base),inputControlParameters({...root,atom_selection:full.slice(0,8)}));
 assert.notDeepEqual(inputControlParameters(base),inputControlParameters({...root,sigma:[.2]}));
 assert.throws(()=>inputControlParameters({...base,atom_selection:[0,1]}),/Conflicting/);
 assert.deepEqual(base.cv.atom_selection,full);assert.equal(base.atom_selection,undefined);
});

function prepareDeployment(records,worker,args){
 const bound={connection:{id:'connection'},identity:{distribution:'Ubuntu',root:'/worker'},
  request(method,route,data){
   if(method==='GET'&&route==='/api/clusters')return [{id:'cluster',version:1,scheduler:'slurm'}];
   if(method==='GET'&&route==='/api/environments')return [{id:'env'}];
   if(method==='POST'&&route==='/api/projects'){
    assert.match(data.id,/^workflow-scope-/);
    assert.equal(data.conversation_scope.workflow,args.taskId);
    return structuredClone(data);
   }
   return worker.request(method,route,data);
  }};
 return prepareActualDeployment(records,bound,args);
}
