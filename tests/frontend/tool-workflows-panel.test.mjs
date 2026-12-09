import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {deferred} from "../helpers/agent-hooks.mjs";
import {toolWorkflowsHarness,groupRecord,workflowRead,executionConfiguration} from "../helpers/tool-workflows-components.mjs";

const calls=(h,method)=>h.calls.filter(call=>call.method===method),node=(h,id)=>h.find(node=>node.props?.['data-testid']===id);
async function selected(h){await h.flush();h.change('工具组定义','cpu-sequence');await h.flush();}
async function configured(h){await selected(h);for(const id of ['step-1','step-2']){h.change('步骤配置 '+id,'configuration-A');await h.flush();}}
async function opened(h){await h.flush();h.change('工具组执行快照','execution-A');await h.flush();}

test('WorkspacePanel composes the real workflow panel and startup performs only scoped metadata reads',async()=>{
 const source=fs.readFileSync(new URL("../../frontend/features/workflows/WorkspacePanel.tsx",import.meta.url),'utf8');assert.match(source,/import ToolWorkflowsPanel from/);assert.match(source,/<ToolWorkflowsPanel task=\{task\} worker=\{worker\} busy=\{busy\|\|saving\} toolWorkflowFocus=\{toolWorkflowFocus\}/);
 const h=toolWorkflowsHarness();await h.flush();assert.deepEqual(h.calls.map(call=>call.method),['tools.workflows.context']);assert.equal(h.timers.size,0);assert.match(h.text(h.tree()),/固定串行 CPU 工程参考/);h.unmount();
 for(const properties of [{worker:false},{busy:true},{task:{id:'task-A'}}]){const inactive=toolWorkflowsHarness({properties});await inactive.flush();assert.equal(inactive.calls.length,0);inactive.unmount();}
});

test('real configuration reads expose the common target; create only saves metadata and exact frozen references',async()=>{
 const h=toolWorkflowsHarness();await selected(h);assert.equal(calls(h,'tools.configurations.read').length,0);assert.equal(node(h,'tool-workflow-create').props.disabled,true);h.change('步骤配置 step-1','configuration-A');await h.flush();assert.equal(node(h,'tool-workflow-create').props.disabled,true);h.change('步骤配置 step-2','configuration-A');await h.flush();assert.match(h.text(node(h,'tool-workflow-target')),/environment-A/);h.change('工具组流程目录名','..escape');assert.equal(node(h,'tool-workflow-create').props.disabled,true);h.change('工具组流程目录名','cpu-sequence-1');h.click('tool-workflow-create');await h.flush();const value=calls(h,'tools.workflows.create')[0].data;assert.equal(value.task_id,'task-A');assert.equal(value.workspace_id,'workspace-A');assert.equal(value.group_version,h.data.groups.get('cpu-sequence').version);assert.deepEqual(value.configurations,[{step_id:'step-1',configuration_id:'configuration-A'},{step_id:'step-2',configuration_id:'configuration-A'}]);assert.deepEqual(value.target,{target:'local',environment_id:'environment-A'});assert(!Object.hasOwn(value,'policy'));assert.equal(calls(h,'tools.workflows.prepareStep').length,0);assert.equal(calls(h,'tools.workflows.executeStep').length,0);h.unmount();
});

test('missing execution skill, wrong function or mixed-target configurations cannot release workflow creation',async()=>{
 for(const mode of ['inactive','function','target']){const h=toolWorkflowsHarness();const second=executionConfiguration(h.data.record,'configuration-B',mode==='target'?'different-environment':'environment-A');if(mode==='inactive'){second.status='stale';second.execution_skill=undefined;}if(mode==='function')second.functions=second.functions.map(feature=>({...feature,id:'another-function'}));h.data.configurations.set(second.configuration_id,second);await selected(h);h.change('步骤配置 step-1','configuration-A');await h.flush();h.change('步骤配置 step-2','configuration-B');await h.flush();assert.equal(node(h,'tool-workflow-create').props.disabled,true);assert.equal(calls(h,'tools.workflows.create').length,0);if(mode!=='target')assert.match(h.text(node(h,'tool-workflow-error')),/激活|不匹配/);h.unmount();}
});

test('tools installed for different requests can share the selected environment',async()=>{
 const h=toolWorkflowsHarness();
 const other=executionConfiguration(h.data.record,'configuration-B','environment-A');
 other.target.project_id='installation-owner-B';
 h.data.configurations.set(other.configuration_id,other);
 await selected(h);
 h.change('步骤配置 step-1','configuration-A');await h.flush();
 h.change('步骤配置 step-2','configuration-B');await h.flush();
 assert.equal(node(h,'tool-workflow-create').props.disabled,false);
 h.click('tool-workflow-create');await h.flush();
 assert.deepEqual(calls(h,'tools.workflows.create')[0].data.target,{target:'local',environment_id:'environment-A'});
 h.unmount();
});

test('historical group reads remain exact and an unfrozen legacy record cannot create a workflow',async()=>{
 const h=toolWorkflowsHarness(),original=h.data.groups.get('cpu-sequence'),latest=groupRecord({revision:2,count:1});h.data.groups.set(latest.id,latest);h.data.versions.set(latest.version,latest);await selected(h);h.change('历史工具组版本',original.version);h.click('读取此历史版本');await h.flush();assert.deepEqual(calls(h,'tools.groups.read').at(-1).data,{id:original.id,version:original.version});assert.match(h.text(node(h,'tool-workflow-group')),new RegExp(original.version));assert.equal(h.all().filter(value=>value.type==='select'&&value.props['aria-label']?.startsWith('步骤配置 ')).length,2);h.unmount();
 const legacy=toolWorkflowsHarness();legacy.data.groups.set('cpu-sequence',groupRecord({frozen:false}));await selected(legacy);assert.match(legacy.text(node(legacy,'tool-workflow-group')),/尚未冻结/);assert.equal(node(legacy,'tool-workflow-create').props.disabled,true);assert.equal(calls(legacy,'tools.groups.save').length,0);legacy.unmount();
});

test('explicit ordered-reference builder compiles real function/package facts and saves a frozen definition only on click',async()=>{
 const h=toolWorkflowsHarness();await h.flush();h.change('新工具组参考配置','configuration-A');await h.flush();h.change('新工具组功能','process');h.change('新工具组 ID','new-cpu-group');h.change('新工具组步骤数','2');h.click('编译有序 CPU 组定义');await h.flush();assert.match(h.text(node(h,'tool-group-draft')),/definition_checked.*执行: not_run/);assert.equal(calls(h,'tools.groups.save').length,0);const definition=calls(h,'tools.groups.compile')[0].data.definition;assert.deepEqual(definition.steps.map(step=>step.depends_on),[[],['step-1']]);assert(definition.steps.every(step=>step.tool_id===h.data.record.package_id&&step.package_version===h.data.record.package_version&&step.function_id==='process'));h.click('保存并冻结此定义');await h.flush();assert.equal(calls(h,'tools.groups.save')[0].data.expected_revision,0);assert.match(h.text(node(h,'tool-workflow-group')),/new-cpu-group|CPU 有序参考组/);assert.equal(calls(h,'tools.workflows.create').length,0);assert.equal(calls(h,'tools.workflows.prepareStep').length,0);h.unmount();
});

test('prepare creates only one reviewed existing run; native decline preserves it and execution uses exact review identity',async()=>{
 let decline=true;const h=toolWorkflowsHarness({withWorkflow:true,override:(method,value,standard,data)=>method==='tools.workflows.executeStep'&&decline?{...structuredClone(data.executions.get(value.execution_id)),cancelled:true}:standard(method,value)});await opened(h);assert.equal(node(h,'tool-step-prepare-step-2').props.disabled,true);h.click('tool-step-prepare-step-1');await h.flush();assert.equal(calls(h,'tools.workflows.executeStep').length,0);assert.match(h.text(node(h,'tool-step-review')),/original-run-step-1/);assert.match(h.text(node(h,'tool-step-review')),/Actual JSON, child PID/);assert.match(h.text(node(h,'tool-step-review')),/329 bytes/);h.click('tool-step-execute-step-1');await h.flush();assert.match(h.text(node(h,'tool-workflow-notice')),/保留同一已准备任务/);assert.equal(calls(h,'tools.workflows.prepareStep').length,1);assert.equal(h.timers.size,0);decline=false;h.click('tool-step-execute-step-1');await h.flush();assert.deepEqual(calls(h,'tools.workflows.executeStep').at(-1).data,{task_id:'task-A',execution_id:'execution-A',step_id:'step-1',expected_revision:2,review_sha256:'a'.repeat(64)});assert.equal(h.timers.size,1);h.unmount();assert.equal(h.timers.size,0);
});

test('status preserves independent step verdicts and never prepares an eligible downstream step automatically',async()=>{
 const h=toolWorkflowsHarness({withWorkflow:true});await opened(h);h.click('tool-step-prepare-step-1');await h.flush();h.click('tool-step-execute-step-1');await h.flush();const value=h.data.executions.get('execution-A');value.execution.revision++;value.execution.status='failed';value.execution.steps[0].status='failed';value.execution.steps[0].run_status='succeeded';value.execution.steps[0].reason='Actual child receipt does not match';h.tick();await h.flush();assert.match(h.text(node(h,'tool-workflow-step-step-1')),/步骤判定: failed · 实际作业状态: succeeded/);assert.match(h.text(node(h,'tool-workflow-step-step-1')),/Actual child receipt/);assert.equal(node(h,'tool-step-prepare-step-2').props.disabled,true);assert.equal(h.timers.size,0);value.execution.revision++;value.execution.status='pending';value.execution.steps[0].status='passed';value.execution.steps[1].eligible=true;value.execution.steps[1].reason=null;h.click('核对原流程状态');await h.flush();assert.equal(node(h,'tool-step-prepare-step-2').props.disabled,false);assert.equal(calls(h,'tools.workflows.prepareStep').length,1);h.unmount();
});

test('interrupted workflow tracking retains the original execution and cannot run a saved step',async t=>{
 const h=toolWorkflowsHarness({withWorkflow:true});t.after(h.unmount);
 await opened(h);h.click('tool-step-prepare-step-1');await h.flush();
 const {execution}=h.data.executions.get('execution-A');
 execution.revision++;
 execution.status='tracking_interrupted';
 execution.tracking={status:'interrupted',lastStatus:'prepared',sourceRuntimeId:'a'.repeat(20),sourceSchema:1,reason:'unsupported_tracking_contract'};
 await Promise.resolve(h.click('核对原流程状态'));await h.flush();
 assert.match(h.text(node(h,'tool-workflow-execution')),/追踪已中断/);
 assert.equal(node(h,'tool-step-execute-step-1').props.disabled,true);
 node(h,'tool-step-execute-step-1').props.onClick();await h.flush();
 assert.equal(calls(h,'tools.workflows.executeStep').length,0);
 assert.equal(h.timers.size,0);
});

test('unknown state and observation failures preserve original run and require manual observation without new attempts',async()=>{
 let observationFails=false;const h=toolWorkflowsHarness({withWorkflow:true,override:(method,value,standard)=>method==='tools.workflows.status'&&observationFails?Promise.reject(Error('Observation lost')):standard(method,value)});await opened(h);h.click('tool-step-prepare-step-1');await h.flush();h.click('tool-step-execute-step-1');await h.flush();observationFails=true;h.tick();await h.flush();assert.equal(h.timers.size,0);assert.match(h.text(node(h,'tool-workflow-step-step-1')),/original-run-step-1/);observationFails=false;const value=h.data.executions.get('execution-A');value.execution.status='unknown';value.execution.revision++;value.execution.steps[0].status='unknown';value.execution.steps[0].reason='Original submission reply unavailable';h.click('核对原流程状态');await h.flush();assert.equal(node(h,'tool-step-prepare-step-1').props.disabled,true);assert.equal(node(h,'tool-step-execute-step-1').props.disabled,true);assert.match(h.text(node(h,'tool-workflow-step-step-1')),/Original submission reply unavailable/);assert.equal(h.timers.size,0);assert.equal(calls(h,'tools.workflows.prepareStep').length,1);assert.equal(calls(h,'tools.workflows.executeStep').length,1);h.unmount();
});

test('unknown metadata creation is retried only by its persisted explicit request and never prepares a job',async()=>{
 const h=toolWorkflowsHarness();h.data.creations.push({request_id:'original-create-key',status:'unknown',name:'Lost metadata creation',group_id:'cpu-sequence',group_version:h.data.groups.get('cpu-sequence').version,reason:'Reply lost'});await h.flush();assert.equal(calls(h,'tools.workflows.retryCreate').length,0);h.click('核对并重试原创建请求');await h.flush();assert.deepEqual(calls(h,'tools.workflows.retryCreate')[0].data,{task_id:'task-A',request_id:'original-create-key'});assert.equal(calls(h,'tools.workflows.create').length,0);assert.equal(calls(h,'tools.workflows.prepareStep').length,0);h.unmount();
});

test('run navigation focus reads only an indexed execution in the original workspace and never prepares or executes',async()=>{
 const focus={execution_id:'execution-A',step_id:'step-2',nonce:'navigation-1'},h=toolWorkflowsHarness({withWorkflow:true,focus});await h.flush();assert.deepEqual(calls(h,'tools.workflows.read')[0].data,{task_id:'task-A',execution_id:'execution-A'});assert.equal(node(h,'tool-workflow-step-step-2').props['data-focused'],true);assert.equal(calls(h,'tools.workflows.read').length,1);assert.equal(calls(h,'tools.workflows.prepareStep').length,0);assert.equal(calls(h,'tools.workflows.executeStep').length,0);h.unmount();
 const wrong=toolWorkflowsHarness({withWorkflow:true,focus:{...focus,execution_id:'another-workspace-execution'}});await wrong.flush();assert.match(wrong.text(node(wrong,'tool-workflow-error')),/不属于当前工作区/);assert.equal(calls(wrong,'tools.workflows.read').length,0);wrong.unmount();
});

test('old workspace, group selection and unmounted reads cannot publish late execution or configuration replies',async()=>{
 for(const mode of ['workspace','selection','unmount']){const pending=deferred(),h=toolWorkflowsHarness({withWorkflow:true,override:(method,value,standard)=>method==='tools.workflows.read'?pending.promise:standard(method,value)});await h.flush();h.change('工具组执行快照','execution-A');await h.flush();if(mode==='workspace'){const task={...h.props.task,workspace:{...h.props.task.workspace,id:'workspace-B'}};h.data.task=task;h.update({task});}else if(mode==='selection')h.change('工具组定义','cpu-sequence');else h.unmount();await h.flush();pending.resolve(workflowRead());await h.flush();assert.throws(()=>node(h,'tool-workflow-execution'),/not found/);assert.equal(calls(h,'tools.workflows.executeStep').length,0);if(mode!=='unmount')h.unmount();}
});

test('a changed owner after a configuration read invalidates creation without publishing the old active receipt',async()=>{
 const pending=deferred(),h=toolWorkflowsHarness({override:(method,value,standard)=>method==='tools.configurations.read'?pending.promise:standard(method,value)});await selected(h);h.change('步骤配置 step-1','configuration-A');await h.flush();h.data.owner_key='new-owner';pending.resolve(executionConfiguration());await h.flush();assert.match(h.text(node(h,'tool-workflow-error')),/作业服务已变化/);assert.throws(()=>node(h,'tool-workflow-target'),/not found/);assert.equal(calls(h,'tools.workflows.create').length,0);h.unmount();
});

test('worker replacement invalidates a pending prepared receipt and cannot enable execution',async()=>{
 const pending=deferred(),h=toolWorkflowsHarness({withWorkflow:true,override:async(method,value,standard)=>method==='tools.workflows.prepareStep'?pending.promise:standard(method,value)});await opened(h);h.click('tool-step-prepare-step-1');await h.flush();h.data.owner_key='new-worker';h.event('studio/workerConnected');await h.flush();const value=workflowRead();value.execution.revision=2;value.execution.steps[0]={...value.execution.steps[0],status:'prepared',run_id:'old-worker-run',review:{run_id:'old-worker-run'}};pending.resolve(value);await h.flush();assert.throws(()=>node(h,'tool-step-review'),/not found/);assert.equal(calls(h,'tools.workflows.executeStep').length,0);h.unmount();
});

test('lost prepare or execute replies require observation of the same run before another step action',async()=>{
 for(const method of ['tools.workflows.prepareStep','tools.workflows.executeStep']){let lost=true;const h=toolWorkflowsHarness({withWorkflow:true,override:async(name,value,standard)=>{const result=await standard(name,value);if(name===method&&lost){lost=false;throw Error('Original step reply lost');}return result;}});await opened(h);h.click('tool-step-prepare-step-1');await h.flush();if(method.endsWith('executeStep')){h.click('tool-step-execute-step-1');await h.flush();}assert.equal(node(h,'tool-step-prepare-step-1').props.disabled,true);assert.equal(node(h,'tool-step-execute-step-1').props.disabled,true);assert.match(h.text(h.tree()),/步骤操作响应尚未确认/);h.click('核对原流程状态');await h.flush();assert.match(h.text(node(h,'tool-workflow-step-step-1')),/original-run-step-1/);assert.equal(calls(h,'tools.workflows.prepareStep').length,1);assert.equal(calls(h,'tools.workflows.executeStep').length,method.endsWith('executeStep')?1:0);h.unmount();}
});

test('connection loss retains the observed original run with disabled controls rather than allocating a replacement',async()=>{
 const h=toolWorkflowsHarness({withWorkflow:true});await opened(h);h.click('tool-step-prepare-step-1');await h.flush();const before=h.calls.length;h.update({worker:false});await h.flush();assert.match(h.text(node(h,'tool-workflow-step-step-1')),/original-run-step-1/);assert.match(h.text(h.tree()),/仅显示上次流程记录/);assert.equal(node(h,'tool-step-execute-step-1').props.disabled,true);assert.equal(h.calls.length,before);assert.equal(h.timers.size,0);h.unmount();
});

test('a rejection received after remote owner change cannot publish the old failure or retain actionable context',async()=>{
 const pending=deferred(),h=toolWorkflowsHarness({override:(method,value,standard)=>method==='tools.configurations.read'?pending.promise:standard(method,value)});await selected(h);h.change('步骤配置 step-1','configuration-A');await h.flush();h.data.owner_key='another-owner';pending.reject(Error('OLD OWNER FAILURE'));await h.flush();assert.match(h.text(node(h,'tool-workflow-error')),/作业服务已变化/);assert(!h.text(h.tree()).includes('OLD OWNER FAILURE'));assert.equal(calls(h,'tools.workflows.create').length,0);h.unmount();
});

test('editing a future group while a run is active re-arms readonly polling without preparing or submitting another step',async()=>{
 const h=toolWorkflowsHarness({withWorkflow:true});await opened(h);h.click('tool-step-prepare-step-1');await h.flush();h.click('tool-step-execute-step-1');await h.flush();assert.equal(h.timers.size,1);const before={status:calls(h,'tools.workflows.status').length,prepare:calls(h,'tools.workflows.prepareStep').length,execute:calls(h,'tools.workflows.executeStep').length};h.change('新工具组 ID','future-group');await h.flush();h.tick();await h.flush();assert.equal(calls(h,'tools.workflows.status').length,before.status+1);assert.equal(h.timers.size,1);assert.equal(calls(h,'tools.workflows.prepareStep').length,before.prepare);assert.equal(calls(h,'tools.workflows.executeStep').length,before.execute);h.unmount();
});

test('program completion with advisory findings stays distinct from passed checks and does not auto-submit a successor',async()=>{
 const h=toolWorkflowsHarness({withWorkflow:true});const value=h.data.executions.get('execution-A');value.execution.steps[0]={...value.execution.steps[0],status:'completed',run_status:'succeeded',check_findings:[{status:'warning',code:'reference_check_failed',message:'Program exited successfully; optional output check failed'}]};value.execution.steps[1].eligible=true;await opened(h);assert.match(h.text(node(h,'tool-workflow-step-step-1')),/程序已完成.*succeeded/);assert.match(h.text(node(h,'tool-step-findings-step-1')),/optional output check failed/);assert.equal(node(h,'tool-step-prepare-step-2').props.disabled,false);assert.equal(calls(h,'tools.workflows.executeStep').length,0);assert.equal(calls(h,'tools.workflows.prepareStep').length,0);h.unmount();
});

test('a returned saved execution skill can configure future steps while stale evidence remains advisory',async()=>{
 const h=toolWorkflowsHarness();const configuration=h.data.configurations.get('configuration-A');configuration.status='stale';configuration.check_findings=[{status:'warning',code:'environment_changed',message:'Original evidence uses an older registered environment'}];await configured(h);assert.equal(node(h,'tool-workflow-create').props.disabled,false);assert.equal(calls(h,'tools.workflows.executeStep').length,0);assert.equal(calls(h,'tools.workflows.prepareStep').length,0);h.unmount();
});
