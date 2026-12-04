import test from 'node:test';import assert from 'node:assert/strict';
import {TaskRecords} from "../../agent/sessions/task-records.mjs";
import {readTaskPygas,saveTaskPygas,initializeTaskPygas,compositionToolGuard} from "../../backend/main/workspace/task-pygas.mjs";
import {registerWorkspaceTaskRoutes} from '../../backend/main/workspace/routes.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
function fixture(){
 const data=new Map(),catalog={get:(kind,id)=>structuredClone(data.get(kind+id)),put:(kind,id,value)=>data.set(kind+id,structuredClone(value)),list:kind=>[...data.entries()].filter(([key])=>key.startsWith(kind)).map(([,value])=>structuredClone(value))};
 const records=new TaskRecords(catalog,()=>{}),task=records.create({provider:'codex',threadId:'thread',planningMode:true,workflowVersion:2,request:'WTMetaD'});task.authoring={projectId:'project',environmentId:'author',inputRoot:'/owned/inputs'};task.projectId='project';task.composition={graphPath:'/owned/inputs/cv/workflow.json',sourcePath:'/owned/inputs/cv/build_bias.py',status:'rendered',render_blocked:false,expected:{journal_sha256:'a',files:{}}};task.review={status:'ready'};task.deployment={prepared:{artifactId:'old'}};records.save(task);
 const result={id:'cv',kind:'pygas-composition',project_id:'project',workspace_id:task.id,composition:{...task.composition,expected:{journal_sha256:'b',files:{}},graph_sha256:'c'},graph:{nodes:[],edges:[],settings:{}},catalog:{source:{files:{}}}};
 return {records,task,result};
}
test('Composer reads and saves the same bound owned graph using pair CAS',async()=>{const {records,task,result}=fixture(),calls=[];const worker={request:async(method,route,args)=>{calls.push({route,args});return result;}};
 const first=await readTaskPygas(records,worker,{taskId:task.id});assert.equal(first.taskId,task.id);assert.equal(calls[0].args.environment_id,'author');
 await saveTaskPygas(records,worker,{taskId:task.id,path:result.composition.graphPath,expected:result.composition.expected,catalog_files:{},graph:result.graph});
 assert.equal(calls[1].route,'/api/pygas/composition/save');const saved=records.read(task.id);assert.equal(saved.composition.graphPath,task.composition.graphPath);assert.equal(saved.review.status,'not_run');assert.equal(saved.deployment.prepared,undefined);assert.equal(saved.parameterRevision,2);
});
test('Foreign task paths, projects and workspace IDs cannot bind a composition',async()=>{const {records,task,result}=fixture();let count=0;const worker={request:async()=>{count++;return {...result,project_id:'other'};}};
 await assert.rejects(readTaskPygas(records,worker,{taskId:task.id,path:'/owned/inputs/else/workflow.json'}),/owned input/);assert.equal(count,0);
 await assert.rejects(readTaskPygas(records,worker,{taskId:task.id}),/does not belong/);
 const guard=compositionToolGuard(records,new Map([['codex',task.id]]));assert.throws(()=>guard.before('render_pygas_workflow',{project_id:'other'},'codex'),/active conversation/);
 assert.throws(()=>guard.before('render_pygas_workflow',{project_id:'project',workspace_id:'foreign'},'codex'),/another conversation/);
});
test('Failed saves invalidate review before mutation and keep the old run record',async()=>{const {records,task,result}=fixture();const worker={request:async()=>{const current=records.read(task.id);assert.equal(current.review.status,'not_run');assert.equal(current.deployment.prepared,undefined);throw Error('CAS conflict');}};
 await assert.rejects(saveTaskPygas(records,worker,{taskId:task.id,path:task.composition.graphPath,expected:result.composition.expected,catalog_files:{},graph:result.graph}),/CAS conflict/);assert.equal(records.read(task.id).composition.status,'blocked');
});
test('Agent canonical writes require current path and pair hashes; plain input edits also invalidate',()=>{const {records,task}=fixture(),guard=compositionToolGuard(records,new Map([['codex',task.id]]));
 assert.throws(()=>guard.before('render_pygas_workflow',{project_id:'project'},'codex'),/existing graph/);assert.equal(records.read(task.id).review.status,'ready');
 guard.before('write_project_input',{project_id:'project',name:'cv/workflow.json'},'codex');assert.equal(records.read(task.id).review.status,'not_run');
 assert.throws(()=>compositionToolGuard(records,new Map()).before('render_pygas_workflow',{},'codex'),/conversation-owned/);
});
test('Late reads cannot restore old readiness or overwrite a newer composition revision',async()=>{const {records,task,result}=fixture();let release;const worker={request:()=>new Promise(resolve=>{release=resolve;})};
 const pending=readTaskPygas(records,worker,{taskId:task.id});await Promise.resolve();const newer=records.read(task.id);newer.parameterRevision=2;newer.composition={...newer.composition,status:'blocked',render_blocked:true,graph_sha256:'NEW'};records.save(newer);release(result);
 await assert.rejects(pending,/changed during/);assert.equal(records.read(task.id).composition.graph_sha256,'NEW');assert.equal(records.read(task.id).composition.render_blocked,true);
});
test('Refreshes during a pending save do not supersede its owner; completion is still exact',async()=>{const {records,task,result}=fixture();let release;const worker={request:()=>new Promise(resolve=>{release=resolve;})};
 const pending=saveTaskPygas(records,worker,{taskId:task.id,path:task.composition.graphPath,expected:task.composition.expected,catalog_files:{},graph:result.graph});
 await assert.rejects(readTaskPygas(records,worker,{taskId:task.id}),/save is in progress/);release(result);await pending;assert.equal(records.read(task.id).composition.status,'rendered');
});
test('A deleted or rebound conversation cannot receive a late saved response',async()=>{const {records,task,result}=fixture();let release;const worker={request:()=>new Promise(resolve=>{release=resolve;})};
 const pending=readTaskPygas(records,worker,{taskId:task.id});await Promise.resolve();const changed=records.read(task.id);changed.authoring={...changed.authoring,projectId:'new-project'};records.save(changed);release(result);await assert.rejects(pending,/changed during/);assert.equal(records.read(task.id).authoring.projectId,'new-project');
});

test('Reading an externally changed blocked pair clears stale ready/prepared state before deployment',async()=>{const {records,task,result}=fixture();result.composition={...result.composition,status:'blocked',render_blocked:true};await readTaskPygas(records,{request:async()=>result},{taskId:task.id});const current=records.read(task.id);assert.equal(current.review.status,'not_run');assert.equal(current.deployment.prepared,undefined);assert.equal(current.composition.render_blocked,true);});
test('Read-back preserves both canonical build inputs and does not write unchanged metadata repeatedly',async()=>{const {records,task,result}=fixture();const source=task.composition.sourcePath,graph=task.composition.graphPath;const current=records.read(task.id);current.parameters={engine:'pygas.build',files:[source,graph,'/owned/inputs/model.xyz']};records.save(current);result.composition.expected.files={'build_bias.py':'b'.repeat(64),'workflow.json':'c'.repeat(64)};const worker={request:async()=>result};
 await readTaskPygas(records,worker,{taskId:task.id});const first=records.read(task.id);assert.deepEqual(new Set(first.parameters.files),new Set([source,graph,'/owned/inputs/model.xyz']));
 await readTaskPygas(records,worker,{taskId:task.id});const second=records.read(task.id);assert.equal(first.updatedAt,second.updatedAt);assert.equal(first.parameterRevision,second.parameterRevision);
});


function emptyFixture(){const f=fixture(),task=f.records.read(f.task.id);delete task.composition;task.customCv={id:'private-entry',expected:{codeSha:'unchanged'}};f.records.save(task);const selection={provider:'codex',threadId:task.threadId,taskId:task.id,projectId:'project',environmentId:'author',inputRoot:'/owned/inputs',serial:7},request={taskId:task.id,expected:{journal_sha256:null,files:{}},catalog_files:{'base/colvar.py':'a'.repeat(64)}},directory='/owned/inputs/cv-'+task.id;const result={...f.result,composition:{id:'cv-'+task.id,graphPath:directory+'/workflow.json',sourcePath:directory+'/build_bias.py',status:'draft',expected:{journal_sha256:'b'.repeat(64),files:{'workflow.json':'c'.repeat(64)}},graph_sha256:'c'.repeat(64),source_sha256:null,render_blocked:true},graph:{version:2,mode:'cvonly',nodes:[],edges:[],settings:{}}};return {...f,task,selection,request,result};}

test('Human initialization creates one owned empty draft and preserves private reviews/history',async()=>{const f=emptyFixture(),calls=[],worker={request:async(method,route,args)=>{assert.equal(f.records.read(f.task.id).review.status,'not_run');assert.equal(f.records.read(f.task.id).deployment.prepared,undefined);calls.push({method,route,args});return f.result;}};const result=await initializeTaskPygas(f.records,worker,f.request,()=>f.selection);assert.equal(result.taskId,f.task.id);assert.equal(calls.length,1);assert.equal(calls[0].route,'/api/pygas/composition/initialize');assert.equal(calls[0].args.workspace_id,f.task.id);assert.equal(calls[0].args.path,undefined);assert.equal(calls[0].args.graph,undefined);const saved=f.records.read(f.task.id);assert.equal(saved.composition.status,'draft');assert.equal(saved.composition.source_sha256,null);assert.deepEqual(saved.customCv,f.task.customCv);assert.equal(saved.authoring.lastHumanCompositionRevision,saved.parameterRevision);});

test('Initialization rejects caller graph/path, nonempty receipts, and existing indexed pairs before dispatch',async()=>{const f=emptyFixture();let calls=0;const worker={request:()=>{calls++;throw Error('must not dispatch');}};for(const extra of [{path:'/other/workflow.json'},{graph:{}},{expected:{journal_sha256:'old',files:{}}},{expected:{journal_sha256:null,files:{'workflow.json':'old'}}},{catalog_files:{}}])await assert.rejects(initializeTaskPygas(f.records,worker,{...f.request,...extra},()=>f.selection),/empty pair/);const task=f.records.read(f.task.id);task.composition=f.result.composition;f.records.save(task);await assert.rejects(initializeTaskPygas(f.records,worker,f.request,()=>f.selection),/existing composition/);assert.equal(calls,0);});

test('Initialization requires the main current provider, conversation and compute owner',async()=>{const f=emptyFixture();let calls=0;for(const field of ['provider','threadId','taskId','projectId','environmentId','inputRoot'])await assert.rejects(initializeTaskPygas(f.records,{request:()=>{calls++;}},f.request,()=>({...f.selection,[field]:'foreign'})),/current conversation/);assert.equal(calls,0);});

test('Late initialization cannot bind a stale conversation or restore its readiness',async()=>{const f=emptyFixture();let release,selection=f.selection;const pending=initializeTaskPygas(f.records,{request:()=>new Promise(r=>release=r)},f.request,()=>selection);selection={...selection,serial:8};release(f.result);await assert.rejects(pending,/current conversation/);const task=f.records.read(f.task.id);assert.equal(task.composition,undefined);assert.equal(task.review.status,'not_run');assert.equal(task.deployment.prepared,undefined);});

test('Concurrent or unexpected rendered initialization never overwrites a current pair',async()=>{const f=emptyFixture();let release;const worker={request:()=>new Promise(r=>release=r)},pending=initializeTaskPygas(f.records,worker,f.request,()=>f.selection);await assert.rejects(initializeTaskPygas(f.records,worker,f.request,()=>f.selection),/save is in progress/);release({...f.result,composition:{...f.result.composition,status:'rendered'}});await assert.rejects(pending,/non-executable/);assert.equal(f.records.read(f.task.id).composition,undefined);});


test('Duplicate reads of the identical current pair share one worker request and preserve human origin',async()=>{const f=emptyFixture();await initializeTaskPygas(f.records,{request:async()=>f.result},f.request,()=>f.selection);const before=structuredClone(f.records.read(f.task.id));let release,calls=0;const worker={request:()=>{calls++;return new Promise(r=>release=r);}};const first=readTaskPygas(f.records,worker,{taskId:f.task.id}),second=readTaskPygas(f.records,worker,{taskId:f.task.id});await Promise.resolve();assert.equal(calls,1);release(f.result);const [a,b]=await Promise.all([first,second]);assert.deepEqual(a,b);assert.notEqual(a,b);assert.deepEqual(f.records.read(f.task.id),before);assert.equal(f.records.read(f.task.id).authoring.compositionIntent.origin,'human');});

test('A real write still invalidates every coalesced old read and a failed read can be refreshed',async()=>{const f=emptyFixture();await initializeTaskPygas(f.records,{request:async()=>f.result},f.request,()=>f.selection);let release;const worker={request:()=>new Promise(r=>release=r)},first=readTaskPygas(f.records,worker,{taskId:f.task.id}),second=readTaskPygas(f.records,worker,{taskId:f.task.id});await Promise.resolve();const pending=Promise.allSettled([first,second]);const task=f.records.read(f.task.id);task.parameterRevision++;f.records.save(task);release(f.result);const replies=await pending;assert(replies.every(r=>r.status==='rejected'&&/changed during/.test(r.reason.message)));assert.equal((await readTaskPygas(f.records,{request:async()=>f.result},{taskId:f.task.id})).taskId,f.task.id);});

function compositionRoutes(f, sample) {
  const suffix = sample.string('abdefgkmnprstuvxyz123456789', 7, 12);
  const initial = sample.index % 2 ? {
    kind: 'ssh', version: 2, profileId: `profile-${suffix}`, profileVersion: 2,
    hostIdentity: {hostname: `host-${suffix}`, uid: 1000, machineId: suffix},
    root: '/service-store', runtime: '/service-runtime', runtimeId: suffix,
  } : {distribution: `distribution-${suffix}`, root: '/service-store', port: sample.integer(1200, 45000)};
  const other = initial.kind === 'ssh' ? {...initial, profileVersion: initial.profileVersion + 1} : {...initial, port: initial.port + 1};
  const current = f.records.read(f.task.id);
  current.authoring.workerBinding = initial;
  f.records.save(current);
  const calls = [], replies = [], routes = new Map();
  const worker = {
    connectionEpoch: 0,
    request(method, target, payload) {
      calls.push({method, target, payload, connection: this.connection});
      return new Promise(resolve => replies.push(resolve));
    },
  };
  function connect(source) {
    worker.identity = source;
    worker.connectionTarget = {port: source.port};
    worker.connection = {health: {root: source.root,
      ...source.kind === 'ssh' && {ssh_service: true, hostIdentity: source.hostIdentity, runtime: source.runtime}}};
    worker.connectionEpoch++;
  }
  connect(initial);
  registerWorkspaceTaskRoutes({handle: (name, fn) => routes.set(name, fn),
    records: f.records, worker, workflowContext: {current: () => f.selection}});
  return {
    worker, initial, other, calls, connect,
    call(name, value) {return routes.get(`task.pygas.${name}`)(value);},
    respond(receipt = f.result) {for(const resolve of replies.splice(0)) resolve(receipt);},
  };
}

test('CV composition read and mutators require the original authoring Worker before dispatch or local invalidation', () =>
  checkGenerated(async sample => {
    const operation = ['read', 'save', 'normalize', 'initialize'][sample.index % 4];
    const f = operation === 'initialize' ? emptyFixture() : fixture(), ports = compositionRoutes(f, sample);
    const value = operation === 'initialize' ? f.request : {
      taskId: f.task.id, path: f.result.composition.graphPath,
      ...operation === 'read' ? {} : {expected: f.task.composition.expected, catalog_files: {}, graph: f.result.graph},
    };
    const before = f.records.read(f.task.id);
    ports.connect(ports.other);
    const rejected = Promise.allSettled([ports.call(operation, value)]);
    await Promise.resolve();
    ports.respond();
    const [attempt] = await rejected;
    assert.equal(attempt.status, 'rejected');
    assert.match(attempt.reason.message, /恢复原服务/);
    assert.equal(ports.calls.length, 0);
    assert.deepEqual(f.records.read(f.task.id), before);

    ports.connect(ports.initial);
    const original = ports.call(operation, value);
    await Promise.resolve();
    ports.respond();
    assert.equal((await original).taskId, f.task.id);
    assert.equal(ports.calls[0].target, `/api/pygas/composition/${operation}`);
    assert.equal(ports.calls[0].payload.project_id, f.result.project_id);
  }));

test('CV composition reads never share stale connection promises or adopt replies after a service change', () =>
  checkGenerated(async sample => {
    const f = fixture(), ports = compositionRoutes(f, sample), value = {taskId: f.task.id};
    const mode = sample.index % 3, initial = f.records.read(f.task.id);
    const old = ports.call('read', value), observedOld = Promise.allSettled([old]);
    if (mode !== 0) {
      await Promise.resolve();
      assert.equal(ports.calls.length, 1);
    }
    ports.connect(ports.other);
    ports.connect(ports.initial);
    if (mode === 1) {
      const fresh = ports.call('read', value), duplicate = ports.call('read', value);
      const observedFresh = Promise.allSettled([fresh, duplicate]);
      await Promise.resolve();
      ports.respond();
      const [oldResult] = await observedOld, [freshResult, duplicateResult] = await observedFresh;
      assert.equal(oldResult.status, 'rejected');
      assert.equal(freshResult.status, 'fulfilled');
      assert.equal(duplicateResult.status, 'fulfilled');
      assert.deepEqual(freshResult.value, duplicateResult.value);
      assert.equal(ports.calls.length, 2);
      assert.notEqual(ports.calls[0].connection, ports.calls[1].connection);
      return;
    }
    await Promise.resolve();
    ports.respond();
    const [oldResult] = await observedOld;
    assert.equal(oldResult.status, 'rejected');
    assert.match(oldResult.reason.message, /changed during/);
    assert.equal(ports.calls.length, mode === 0 ? 0 : 1);
    assert.deepEqual(f.records.read(f.task.id), initial);
  }));

test('CV composition mutations retain pending review state when a prior Worker finishes after reconnect', () =>
  checkGenerated(async sample => {
    const operation = ['save', 'normalize', 'initialize'][sample.index % 3];
    const f = operation === 'initialize' ? emptyFixture() : fixture(), ports = compositionRoutes(f, sample);
    const value = operation === 'initialize' ? f.request : {taskId: f.task.id, path: f.result.composition.graphPath,
      expected: f.task.composition.expected, catalog_files: {}, graph: f.result.graph};
    const mutation = ports.call(operation, value), observed = Promise.allSettled([mutation]);
    assert.equal(ports.calls.length, 1);
    const invalidated = f.records.read(f.task.id);
    assert.equal(invalidated.review.status, 'not_run');
    ports.connect(ports.other);
    if (sample.index % 2) ports.connect(ports.initial);
    ports.respond();
    const [result] = await observed;
    assert.equal(result.status, 'rejected');
    assert.match(result.reason.message, /changed during/);
    assert.deepEqual(f.records.read(f.task.id), invalidated);
    assert.equal(ports.calls.length, 1);
  }));
