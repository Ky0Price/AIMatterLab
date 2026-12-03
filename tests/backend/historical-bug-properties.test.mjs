import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createComputeSubmitAttempts} from '../../backend/main/compute/managed-compute-attempts.mjs';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {createConversationDraftTool} from '../../backend/main/workspace/workflow-draft-tool.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const letters = 'abcdefghijklmnopqrstuvwxyz';

test('6fe1fe48: reopening an original job pins the read-only observation to the exact saved worker source',()=>checkGenerated(async ({pick,index})=>{
  const rows=new Map(),catalog={get:(kind,id)=>rows.get(kind+id),put:(kind,id,value)=>rows.set(kind+id,value)};
  const scope={provider:pick(['codex','kimi','qwen']),threadId:`existing-${index}`,projectId:`owned-${index}`};
  const ref={kind:pick(['run','cluster-run']),sourceId:`original-source-${index}`,resourceId:`ssh:registration-${index}`,runId:`run-${index}`};
  const attempt=`dsh-call-${index.toString(16).padStart(64,'0')}`,request=createComputeSubmitAttempts({catalog});
  request.finish(request.begin(scope,ref,`turn-${index}`,attempt,'visible'),undefined);
  const calls=[],reply=await request.observeToolRun(attempt,()=>({revision:1,context:scope}),async (caller,operation)=>{
    calls.push(operation);
    assert.equal(caller.threadId,scope.threadId);assert.equal(operation.expectedRunSourceId,ref.sourceId);
    assert.equal(operation.resourceId,ref.resourceId);assert.equal(operation.target,'/mcp');assert.equal(operation.mcp,true);
    assert.deepEqual(operation.data.params,{name:ref.kind==='run'?'run_status':'cluster_run_status',arguments:{run_id:ref.runId}});
    operation.checkCurrent();
    const data={jsonrpc:'2.0',id:operation.data.id,result:{content:[{type:'text',text:JSON.stringify({id:ref.runId,kind:ref.kind,project_id:scope.projectId,status:'running'})}]}};
    return {status:200,data,observedSourceId:ref.sourceId};
  });
  assert.equal(reply.observedSourceId,ref.sourceId);assert.equal(calls.length,1);
}));

function isolatedCatalog(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aimlab-historical-catalog-'));
  let current;
  t.after(() => {
    current?.db.close();
    fs.rmSync(directory, {recursive:true, force:true});
  });
  return () => {
    current?.db.close();
    current = new Catalog(directory);
    return current;
  };
}

test('403550fd: repeated catalog operations reuse fixed query plans without changing stored records',t=>{
 const catalog=isolatedCatalog(t)(),original=catalog.db.prepare;
 return checkGenerated(({integer,pick,index})=>{
  const kind='fixture-group-'+index,foreign=kind+'-other';
  const rows=Array.from({length:integer(3,12)},(_,n)=>({id:String(n).padStart(2,'0'),value:integer(-500,500),label:pick(['sample','样本','fixture'])}));
  const calls=[];
  catalog.db.prepare=function(sql){calls.push(sql);return original.call(this,sql);};
  try{
   for(const {id,...data} of rows){
    catalog.put(kind,id,data);
    catalog.put(foreign,id,{...data,value:data.value+1});
    assert.deepEqual(catalog.get(kind,id),data);
   }
   const byId=(left,right)=>left.id.localeCompare(right.id);
   assert.deepEqual(catalog.list(kind).sort(byId),rows);
   assert.deepEqual(catalog.keys(kind).sort(),rows.map(row=>row.id));
   for(const {id} of rows.filter((_,i)=>i%2===0))catalog.remove(kind,id);
   assert.deepEqual(catalog.list(kind).sort(byId),rows.filter((_,i)=>i%2!==0));
   assert.deepEqual(catalog.list(foreign).sort(byId),rows.map(row=>({...row,value:row.value+1})));
   assert.equal(calls.length,0,'fixed statements do not recompile as the catalog grows');
  }finally{catalog.db.prepare=original;}
 });
});

test('1c9dc2e1: an inherited workspace lets its conversation save an isolated draft after scope checks', async t => {
  const open = isolatedCatalog(t), events = [];
  const records = new TaskRecords(open(), event => events.push(event));
  await checkGenerated(({pick, integer, string, index}) => {
    const provider = pick(['codex','kimi','deepseek','qwen','compatible']);
    const threadId = `history-owner-${index}`, projectId = `project-${string(letters)}`;
    records.remember({provider, threadId, projectId});
    const task = records.create({provider, threadId, projectId, planningMode:true, workflowVersion:2, request:'Train this model'});
    const workspace = {id:projectId, root:`/work/${string(letters)}`};
    records.save({...task, workspace});
    records.prepareTurnState(provider, {threadId, planningMode:true, studioTaskId:task.id, input:[]});
    const scope = {provider, threadId, taskId:task.id, sessionId:`session-${index}`};
    const draft = createConversationDraftTool({records, assertScope:() => records.bound(provider, threadId)});
    assert.deepEqual(draft.list(scope)?.tools.map(tool => tool.name), ['present_task']);
    const artifactsBefore = records.read(task.id).artifacts;
    const params = {engine:'hotpp.train', files:[`/work/${string(letters)}.xyz`], training:{Train:{maxEpoch:integer(1, 1000)}}};
    const args = {task_id:task.id, name:`Training ${index}`, parameters:params, steps:['Training'], missing_fields:[]};
    const initial = records.read(task.id);
    assert.throws(() => draft.call({...args, task_id:`foreign-${index}`}, scope), /belong to this conversation/);
    assert.deepEqual(records.read(task.id), initial);
    assert.equal(draft.call(args, scope).status, 'draft');
    const saved = records.read(task.id);
    assert.deepEqual(saved.workspace, workspace);
    assert.deepEqual(saved.parameters, params);
    assert.deepEqual(saved.artifacts, artifactsBefore);
    assert.equal(saved.execution, undefined);
    assert.equal(saved.parameterRevision, 1);
  });
});

const mcpRun = (id, run) => ({status:200, data:{jsonrpc:'2.0', id, result:{content:[{type:'text', text:JSON.stringify(run)}]}}});

test('d7ae55c9: a lost submission stays fenced across restart until the newest original observation confirms it', async t => {
  const open = isolatedCatalog(t);
  await checkGenerated(({pick, string, integer, index}) => {
    const catalog = open(), original = createComputeSubmitAttempts({catalog});
    const owner = {provider:'deepseek', threadId:`original-${index}`, projectId:`project-${string(letters)}`};
    const ref = {kind:'cluster-run', sourceId:`source-${index}`, resourceId:`ssh:${index}`, runId:`run-${string(letters)}`};
    const call = `dsh-call-${index.toString(16).padStart(64, '0')}`;
    const job = String(integer(1, 10000));
    const record = original.begin(owner, ref, 'requested', call, `chat-${index}`);
    original.finish(record, undefined);
    const restarted = createComputeSubmitAttempts({catalog:open()});
    assert.throws(() => restarted.begin(owner, ref, 'retry'), /unconfirmed/);
    for (const field of ['provider','threadId','projectId']) {
      assert.equal(restarted.captureRead({...owner, [field]:'foreign'}, ref), undefined);
    }
    assert.equal(restarted.captureRead(owner, {...ref, sourceId:'another-worker'}), undefined);
    assert.equal(restarted.captureRead(owner, {...ref, kind:'run'}), undefined);
    assert.equal(restarted.list(owner).at(0).state, 'needs_original_observation');
    const old = restarted.captureRead(owner, ref), latest = restarted.captureRead(owner, ref);
    const base = {id:ref.runId, project_id:owner.projectId, kind:ref.kind, status:pick(['queued','running','unknown'])};
    old(mcpRun('old', {...base, job_id:job}), 'old');
    assert.equal(restarted.list(owner).length, 1);
    latest(mcpRun('latest', base), 'latest');
    assert.equal(restarted.list(owner).length, 1);
    restarted.captureRead(owner, ref)(mcpRun('current', {...base, job_id:job}), 'current');
    assert.deepEqual(restarted.list(owner), []);
    assert.equal(restarted.originalAttempt(owner, ref).jobId, job);
    assert.throws(() => restarted.begin(owner, ref, 'retry', call, `chat-${index}`), /already_dispatched/);
  });
});
