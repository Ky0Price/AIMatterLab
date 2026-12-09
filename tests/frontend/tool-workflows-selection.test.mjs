// Actual read-only history UI with delayed responses at its typed transport boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import {deferred} from '../helpers/agent-hooks.mjs';
import {toolWorkflowsHarness,workflowRead,recordedStep,historyFocus} from '../helpers/tool-workflows-components.mjs';

const requests=(h,method)=>h.calls.filter(call=>call.method===method).map(call=>call.data);
const node=(h,id)=>h.find(value=>value.props?.['data-testid']===id);
const assertNoWrites=h=>assert(h.calls.every(call=>['tools.workflows.context','tools.workflows.read','tools.groups.read','tools.workflows.status'].includes(call.method)));

test('a captured status callback cannot read execution A after navigation to B or reuse an older observation',async t=>{
 const h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus()});t.after(h.unmount);
 h.data.executions.set('execution-B',recordedStep(workflowRead({id:'execution-B'}),{stepId:'step-2'}));
 const button=()=>h.find(value=>value.type==='button'&&h.text(value)==='核对原流程状态');
 await h.flush();const old=button().props.onClick;
 h.update({toolWorkflowFocus:historyFocus('execution-B','step-2','second')});await h.flush();
 old();await h.flush();assert.deepEqual(requests(h,'tools.workflows.status'),[]);
 const next=button().props.onClick;next();await h.flush();
 next();await h.flush();assert.deepEqual(requests(h,'tools.workflows.status'),[{task_id:'task-A',execution_id:'execution-B'}]);
 assert.match(h.text(node(h,'tool-workflow-execution')),/execution-B/);assertNoWrites(h);
});

test('late history cannot cross the workspace, selected execution or unmount boundary',async t=>{
 for(const mode of ['workspace','selection','unmount']){
  const pending=deferred(),h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus(),override:(method,value,standard)=>method==='tools.workflows.read'&&value.execution_id==='execution-A'?pending.promise:standard(method,value)});
  if(mode!=='unmount')t.after(h.unmount);
  h.data.executions.set('execution-B',recordedStep(workflowRead({id:'execution-B'}),{stepId:'step-2'}));
  await h.flush();assert.deepEqual(requests(h,'tools.workflows.read'),[{task_id:'task-A',execution_id:'execution-A'}]);
  if(mode==='workspace'){
   const task={...h.props.task,workspace:{...h.props.task.workspace,id:'workspace-B'}};h.data.task=task;h.update({task});
  }else if(mode==='selection')h.update({toolWorkflowFocus:historyFocus('execution-B','step-2','second')});
  else h.unmount();
  await h.flush();pending.resolve(recordedStep(workflowRead()));await h.flush();
  if(mode==='selection')assert.match(h.text(node(h,'tool-workflow-execution')),/execution-B/);
  else assert.throws(()=>node(h,'tool-workflow-execution'),/not found/);
  assertNoWrites(h);
 }
});

test('a changed owner rejects both late historical replies and late errors from the original owner',async t=>{
 for(const mode of ['reply','error']){
  const pending=deferred(),h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus(),override:(method,value,standard)=>method==='tools.workflows.read'?pending.promise:standard(method,value)});t.after(h.unmount);
  await h.flush();h.data.owner_key='new-owner';
  if(mode==='reply')pending.resolve(recordedStep(workflowRead()));else pending.reject(Error('OLD OWNER FAILURE'));
  await h.flush();assert.match(h.text(node(h,'tool-workflow-error')),/无法核对原对话/);
  assert.doesNotMatch(h.text(h.tree()),/OLD OWNER FAILURE/);
  assert.throws(()=>node(h,'tool-workflow-execution'),/not found/);assertNoWrites(h);
 }
});

test('a failed read and a rejected final context hide both previous private detail and both errors',async t=>{
 let statusFailed=false;
 const h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus(),override:(method,value,standard)=>{
  if(method==='tools.workflows.status'){statusFailed=true;throw Error('PRIVATE A READ ERROR');}
  if(method==='tools.workflows.context'&&statusFailed)throw Error('PRIVATE B CONTEXT ERROR');
  return standard(method,value);
 }});t.after(h.unmount);
 await h.flush();assert.match(h.text(node(h,'tool-workflow-execution')),/\/fixture\/projects/);
 h.click('核对原流程状态');await h.flush();
 assert.throws(()=>node(h,'tool-workflow-execution'),/not found/);
 assert.doesNotMatch(h.text(h.tree()),/PRIVATE|\/fixture\/projects/);
 assert.match(h.text(node(h,'tool-workflow-error')),/无法核对原对话/);assertNoWrites(h);
});

test('worker replacement invalidates a pending old read and history can only reread the same original index',async t=>{
 const pending=deferred();let count=0;
 const h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus(),override:(method,value,standard)=>method==='tools.workflows.read'&&++count===1?pending.promise:standard(method,value)});t.after(h.unmount);
 await h.flush();h.data.owner_key='new-worker';h.event('studio/workerConnected');await h.flush();
 const old=recordedStep(workflowRead());old.execution.steps[0].reason='Old worker reply';pending.resolve(old);await h.flush();
 assert.doesNotMatch(h.text(h.tree()),/Old worker reply/);
 assert.match(h.text(node(h,'tool-workflow-execution')),/execution-A/);
 assert.deepEqual(requests(h,'tools.workflows.read'),Array(2).fill({task_id:'task-A',execution_id:'execution-A'}));assertNoWrites(h);
});

test('a substituted workflow or frozen group cannot reuse the already observed execution ID',async t=>{
 const h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus()});t.after(h.unmount);
 await h.flush();
 const value=h.data.executions.get('execution-A');value.execution.group.version='7'.repeat(64);
 h.click('核对原流程状态');await h.flush();
 assert.match(h.text(node(h,'tool-workflow-error')),/无法核对原对话/);
 assert.throws(()=>node(h,'tool-workflow-execution'),/not found/);
 assert.deepEqual(requests(h,'tools.workflows.status'),[]);assertNoWrites(h);
});

test('a stale revision cannot replace a newer record; only explicit read-only retry can recover',async t=>{
 let stale=true;
 const h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus(),override:async(method,value,standard)=>{
  const result=await standard(method,value);
  if(method==='tools.workflows.status'&&stale){result.execution.revision--;result.execution.steps[0].reason='stale-run';}
  return result;
 }});t.after(h.unmount);
 await h.flush();h.click('核对原流程状态');await h.flush();
 assert.match(h.text(node(h,'tool-workflow-error')),/收到较旧流程状态/);
 assert.match(h.text(node(h,'tool-workflow-step-step-1')),/original-run-step-1/);
 assert.doesNotMatch(h.text(h.tree()),/stale-run/);
 stale=false;h.click('核对原流程状态');await h.flush();
 assert.throws(()=>node(h,'tool-workflow-error'),/not found/);assertNoWrites(h);
});
