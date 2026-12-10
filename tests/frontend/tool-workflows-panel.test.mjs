import test from 'node:test';
import assert from 'node:assert/strict';
import {toolWorkflowsHarness,historyFocus,groupRecord} from '../helpers/tool-workflows-components.mjs';

const node=(h,id)=>h.find(value=>value.props?.['data-testid']===id);
const calls=(h,method)=>h.calls.filter(call=>call.method===method).map(call=>call.data);
const onlyReads=h=>assert(h.calls.every(({method})=>['tools.workflows.context','tools.workflows.read','tools.workflows.status','tools.groups.read'].includes(method)),JSON.stringify(h.calls));
function noAuthoring(h){
 assert(!h.all().some(({type,props})=>['select','input'].includes(type)||/^tool-(?:step-(?:prepare|execute)|workflow-create|group-draft)/.test(props?.['data-testid']??'')));
 assert.doesNotMatch(h.text(h.tree()),/新建工具组流程|编译有序 CPU 组定义|核对并重试原创建请求|审阅并确认执行此步骤/);
}

// Exercise the real WorkspacePanel and inspect both the nested-component tree and existing inputs.
test('new drafts do not mount an engineering workflow card or read its directory, connected or offline',async t=>{
 for(const worker of [true,false]){
  const h=toolWorkflowsHarness({workspacePanel:true,properties:{worker,task:{id:'task-A',workspaceChoice:'pending'}}});t.after(h.unmount);
  await h.flush();
  assert.match(h.text(node(h,'workspace-choice')),/工作区与文件/);
  assert.match(h.text(node(h,'workspace-saved-choice')),/工作区尚未选择/);
  assert.equal(h.find(value=>value.type==='button'&&h.text(value)==='沿用草稿目录').props.disabled,!worker);
  assert(!h.all().some(value=>value.type?.name==='ToolWorkflowsPanel'||value.props?.['data-testid']==='tool-workflows-panel'));
  assert.deepEqual(h.calls.map(call=>call.method),worker?['workspace.list']:[]);
 }
 const h=toolWorkflowsHarness({withWorkflow:true});t.after(h.unmount);await h.flush();
 assert.equal(h.tree(),null);assert.deepEqual(h.calls,[]);
});

test('explicit history reads only its indexed execution, focused step and exact frozen group, not the latest group',async t=>{
 const views=[],h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus('execution-A','step-2'),properties:{onFrozenGroup:value=>views.push(value)}});t.after(h.unmount);
 const original=h.data.group,latest=groupRecord({revision:2,count:1});h.data.versions.set(latest.version,latest);
 assert.notEqual(original.version,latest.version);
 await h.flush();
 assert.deepEqual(calls(h,'tools.workflows.read'),[{task_id:'task-A',execution_id:'execution-A'}]);
 assert.deepEqual(calls(h,'tools.groups.read'),[{id:original.id,version:original.version}]);
 assert.equal(views.at(-1).record.version,original.version);
 assert.equal(node(h,'tool-workflow-step-step-2').props['data-focused'],true);
 assert.match(h.text(node(h,'tool-step-review')),/original-run-step-1/);
 assert.match(h.text(node(h,'tool-step-review')),/329 bytes/);
 assert.equal(h.timers.size,0);
 noAuthoring(h);onlyReads(h);
});

test('missing or foreign execution references do not read a different workspace and wrong step cannot be shown',async t=>{
 for(const [focus,error,expected] of [[historyFocus('other-execution'),/无法核对原对话/,0],[historyFocus('execution-A','unknown-step'),/无法核对原对话/,1]]){
  const h=toolWorkflowsHarness({withWorkflow:true,focus});t.after(h.unmount);await h.flush();
  assert.match(h.text(node(h,'tool-workflow-error')),error);
  assert.throws(()=>node(h,'tool-workflow-execution'),/not found/);
  assert.equal(calls(h,'tools.workflows.read').length,expected);assert.equal(calls(h,'tools.groups.read').length,0);
  noAuthoring(h);onlyReads(h);
 }
});

test('historical focus without the saved workspace does not read, switch or execute anything',async t=>{
 const h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus(),properties:{task:{id:'task-A',workspaceChoice:'pending'}}});t.after(h.unmount);
 await h.flush();
 assert.match(h.text(node(h,'tool-workflows-panel')),/请返回此流程原来保存的工作区；未自动切换或执行。/);
 assert.throws(()=>node(h,'tool-workflow-execution'),/not found/);
 assert.deepEqual(h.calls,[]);assert.equal(h.timers.size,0);noAuthoring(h);
});

test('active history polls only its status; error pauses polling, retains the last run and manual retry observes the same run',async t=>{
 let fails=true;
 const h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus(),override:(method,value,standard)=>{
  if(method==='tools.workflows.status'&&fails)throw Error('Observation lost');return standard(method,value);
 }});t.after(h.unmount);
 const {execution}=h.data.executions.get('execution-A');execution.status='running';execution.steps[0].status='running';execution.steps[0].run_status='running';
 await h.flush();assert.equal(h.timers.size,1);h.tick();await h.flush();
 assert.equal(h.timers.size,0);assert.match(h.text(node(h,'tool-workflow-error')),/Observation lost/);
 assert.match(h.text(node(h,'tool-workflow-step-step-1')),/original-run-step-1/);
 fails=false;execution.revision++;execution.status='unknown';execution.steps[0].status='unknown';execution.steps[0].reason='Original submission reply unavailable';
 h.click('核对原流程状态');await h.flush();
 assert.deepEqual(calls(h,'tools.workflows.status'),Array(2).fill({task_id:'task-A',execution_id:'execution-A'}));
 assert.match(h.text(node(h,'tool-workflow-step-step-1')),/Original submission reply unavailable/);
 assert.equal(h.timers.size,0);noAuthoring(h);onlyReads(h);
});

test('an initial read or frozen group failure remains visible and a manual retry reads only the same historical source',async t=>{
 for(const failure of ['tools.workflows.read','tools.groups.read']){
  let fails=true;
  const h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus(),override:(method,value,standard)=>{
   if(method===failure&&fails)throw Error('Original source not readable');return standard(method,value);
  }});t.after(h.unmount);await h.flush();
  assert.match(h.text(node(h,'tool-workflow-error')),/Original source not readable/);
  fails=false;h.click(failure==='tools.workflows.read'?'重试':'核对原流程状态');await h.flush();
  assert.match(h.text(node(h,'tool-workflow-execution')),/execution-A/);
  assert.throws(()=>node(h,'tool-workflow-error'),/not found/);
  assert.equal(calls(h,failure).length,2);noAuthoring(h);onlyReads(h);
 }
});

test('interrupted tracking is shown while verified, then disconnect clears unconfirmed detail without writes',async t=>{
 const h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus()});t.after(h.unmount);
 const {execution}=h.data.executions.get('execution-A');execution.status='tracking_interrupted';
 execution.tracking={status:'interrupted',lastStatus:'prepared',sourceRuntimeId:'a'.repeat(20),sourceSchema:1,reason:'unsupported_tracking_contract'};
 await h.flush();assert.match(h.text(node(h,'tool-workflow-execution')),/追踪已中断/);
 const before=h.calls.length;h.update({worker:false});await h.flush();
 assert.match(h.text(h.tree()),/原作业服务未连接/);
 assert(!h.all().some(node=>node.props?.['data-testid']==='tool-workflow-execution'));
 assert.equal(h.calls.length,before);assert.equal(h.timers.size,0);noAuthoring(h);onlyReads(h);
});

test('program exit, independent step outcome and advisory check findings remain distinct',async t=>{
 const h=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus()});t.after(h.unmount);
 const {execution}=h.data.executions.get('execution-A');execution.steps[0].status='completed';execution.steps[0].run_status='succeeded';
 execution.steps[0].check_findings=[{status:'warning',code:'reference_check_failed',message:'Program exited; optional output check failed'}];execution.steps[1].eligible=true;
 await h.flush();
 assert.match(h.text(node(h,'tool-workflow-step-step-1')),/程序已完成.*succeeded/);
 assert.match(h.text(node(h,'tool-step-findings-step-1')),/optional output check failed/);
 execution.revision++;execution.status='failed';execution.steps[0].status='failed';execution.steps[0].reason='Independent verdict failed';
 h.click('核对原流程状态');await h.flush();
 assert.match(h.text(node(h,'tool-workflow-step-step-1')),/步骤判定: failed · 实际作业状态: succeeded.*Independent verdict failed/);
 noAuthoring(h);onlyReads(h);
});
