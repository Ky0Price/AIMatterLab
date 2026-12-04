import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {createToolWorkflowController,registerToolWorkflowRoutes} from '../../backend/main/workspace/tool-workflows.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const index='tool-workflow-index',intent='tool-workflow-creation',taskId='current-task',workspaceId='registered-workspace';
const binding={distribution:'Fixture',root:'/worker',port:8888},otherBinding={...binding,root:'/other'};
const health={name:'gpu-sampling-studio',root:binding.root,runtime:'/fixture-runtime',execution_policy:'desktop-review-v1',tool_workflow_schema:1};
const settings={distribution:binding.distribution,workerRoot:binding.root,workerPort:binding.port};
function sqlite(t){
 const root=mkdtempSync(join(tmpdir(),'aimlab-tool-workflow-index-')),catalog=new Catalog(root);
 t.after(()=>{catalog.db.close();rmSync(root,{recursive:true,force:true});});
 return {root,catalog};
}
function routes(catalog){
 const task={id:taskId,provider:'codex',threadId:'thread',workflowVersion:2,workspaceChoice:'workspace',
  workspace:{id:workspaceId,root:'/worker/projects/registered-workspace',workerBinding:binding}};
 let owner={provider:task.provider,threadId:task.threadId,taskId:task.id,serial:1},duringHealth=()=>{};
 const calls=[],worker={identity:{distribution:binding.distribution,root:binding.root},connectionTarget:{port:binding.port},
  connectionEpoch:1,connection:{health},request:async (method,route)=>{
   calls.push([method,route]);assert.deepEqual([method,route],['GET','/api/health']);
   await duringHealth();return health;
  }};
 const controller=createToolWorkflowController({catalog,worker,current:()=>owner,getSettings:()=>settings,
  getTask:id=>id===taskId?task:null,groups:{list:()=>[{id:'frozen-group',has_frozen_version:true}]},
  configurations:{list:()=>[{configuration_id:'current',worker_binding:binding},{configuration_id:'foreign',worker_binding:otherBinding}]}});
 const handlers=new Map();
 registerToolWorkflowRoutes({handle:(method,handler)=>handlers.set(method,handler),controller});
 const call=operation=>handlers.get('tools.workflows.'+operation)({task_id:taskId});
 return {call,calls,onHealth:fn=>{duringHealth=fn;},switchConversation:()=>{owner={...owner,threadId:'another-thread',serial:2};}};
}
function workflow(id,owner=taskId,workspace_id=workspaceId){
 return {schema_version:1,id,execution_id:id,workflow_id:'workflow-'+id,task_id:owner,workspace_id,worker_binding:binding,last_revision:1};
}
function creation(id,owner=taskId,workspace_id=workspaceId,worker_binding=binding){
 return {id,task_id:owner,source_request:{workspace_id},worker_binding,request_id:'request-'+id,status:'creating',
  name:'Saved workflow '+id,group_id:'frozen-group',group_version:'a'.repeat(64)};
}
const recoveries=catalog=>catalog.db.prepare('SELECT kind,id,data,error FROM record_recovery ORDER BY kind,id').all();
const contents=catalog=>catalog.db.prepare('SELECT kind,id,data FROM records ORDER BY kind,id').all();

test('indexed tool workflow UI handlers agree with a full read of legacy references and creation receipts',async t=>{
 const {catalog}=sqlite(t),before=routes({list:catalog.list.bind(catalog)}),after=routes(catalog);
 await checkGenerated(async ({index:sample,pick,integer})=>{
  catalog.db.exec('DELETE FROM records; DELETE FROM record_recovery');
  for(const [kind,make] of [[index,workflow],[intent,creation]]){
   for(let i=0;i<integer(2,9);i++){
    const id='ordinary-'+i,owner=pick([taskId,'another-task','1',null]),workspace=pick([workspaceId,'other-workspace']);
    catalog.put(kind,id,{...make(id,owner,workspace,pick([binding,otherBinding])),status:pick(['creating','unknown','created']),
     reason:pick(['','original connection unavailable',null]),execution_id:pick([undefined,'existing-execution'])});
   }
   catalog.put(kind,'alias-key',make('separate-record-id'));
   const raw=(key,data)=>catalog.statements.put.run(kind,key,data);
   const duplicate=JSON.stringify(make('duplicate-id')).slice(1);
   raw('duplicate-owner','{"task_id":"foreign",'+duplicate.replace('"task_id"','"task_\\u0069d"'));
   raw('duplicate-foreign','{"task_id":"'+taskId+'",'+JSON.stringify(make('foreign-id','foreign')).slice(1));
   raw('invalid-json','{"task_id":"foreign",');
   raw('blob-record',Buffer.from(JSON.stringify(make('binary-object','foreign'))));
   raw('array-record','[{"task_id":"foreign"}]');
   raw('null-record','null');
  }
  catalog.db.exec(`PRAGMA reverse_unordered_selects=${sample%5===0?'ON':'OFF'}`);
  const raw=contents(catalog),expectedContext=await before.call('context'),expectedList=await before.call('list');
  const damage=recoveries(catalog);
  catalog.db.exec('DELETE FROM record_recovery');
  assert.deepEqual(await after.call('context'),expectedContext);
  assert.deepEqual(await after.call('list'),expectedList);
  assert.deepEqual(contents(catalog),raw);
  assert.deepEqual(recoveries(catalog),damage);
  assert.equal(damage.length,8);
  assert(expectedContext.workflows.some(row=>row.id==='separate-record-id'));
  assert(expectedContext.creations.some(row=>row.request_id==='request-duplicate-id'));
  assert(!expectedContext.workflows.some(row=>row.id==='foreign-id'));
  assert.deepEqual(after.calls,before.calls);
 });
});

test('migration and guarded indexed reads retain the exact current workspace across writes and owner changes',async t=>{
 const {root,catalog}=sqlite(t);
 catalog.db.exec('DROP INDEX tool_workflow_task; DROP INDEX tool_workflow_creation_task');
 const oldRoutes=routes({list:catalog.list.bind(catalog)});
 const owned=workflow('old-reference'),created=creation('old-creation'),moved=workflow('foreign-workspace',taskId,'foreign');
 catalog.put(index,owned.id,owned);catalog.put(intent,created.id,created);catalog.put(index,moved.id,moved);
 const saved=contents(catalog),connected=new Catalog(root);
 try{
  assert.deepEqual(contents(connected),saved);
  const expected=await oldRoutes.call('context'),current=routes(connected),list=connected.list.bind(connected);
  connected.list=kind=>{assert(![index,intent].includes(kind),'Selected routes use the task index');return list(kind);};
  assert.deepEqual(await current.call('context'),expected);
  assert.deepEqual(await current.call('list'),[owned]);
  assert.throws(()=>catalog.transaction(()=>{
   catalog.put(index,owned.id,{...owned,task_id:'foreign'});
   assert.deepEqual(connected.recordsForTask(index,taskId),[moved,owned]);
   throw Error('discard authoring changes');
  }),/discard authoring changes/);
  assert.deepEqual(await current.call('list'),[owned]);
  catalog.put(index,owned.id,{...owned,task_id:'foreign'});
  catalog.put(intent,created.id,{...created,worker_binding:otherBinding});
  assert.deepEqual(await current.call('list'),[]);
  assert.deepEqual((await current.call('context')).creations,[]);
  const transaction=contents(connected);
  current.onHealth(()=>current.switchConversation());
  await assert.rejects(current.call('context'),/owner, target or service changed/);
  assert.throws(()=>current.call('list'),/original conversation/);
  assert.deepEqual(contents(connected),transaction);
 }finally{connected.db.close();}
});
