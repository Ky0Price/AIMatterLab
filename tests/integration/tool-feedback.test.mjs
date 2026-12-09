import test from 'node:test';
import assert from 'node:assert/strict';
import {toolFailure} from "../../agent/tools/tool-failure.mjs";
import {toolActivity,toolLabel} from "../../frontend/features/conversations/tool-activity.mjs";

import {WorkerClient} from "../../agent/tools/worker-client.mjs";
import {workerConnectionFailure} from "../../backend/main/compute/worker-connection-failure.mjs";
import {WSL_ACCESS_DENIED_MESSAGE} from '../../desktop/platform/wsl-access.mjs';

test('persisted MCP failures distinguish SSH preflight, unknown outcomes and resource inventory',()=>{
 const activity=(tool,receipt)=>toolActivity({tool,status:'completed',result:{
  content:[{type:'text',text:JSON.stringify(receipt)}],structuredContent:null}});
 const error={status:'blocked',code:'connection_unconfirmed',message:'ssh_control_timeout',operation_state:'not_started',automatic_retry:false};
 const preflight=activity('run_compute_command',error);
 assert.equal(preflight.state,'blocked');assert.match(preflight.hint,/命令尚未发送/);
 const pending=activity('run_compute_command',{...error,status:'unknown',operation_state:'unconfirmed'});
 assert.equal(pending.state,'unknown');assert.match(pending.hint,/原请求编号/);
 const list=activity('list_resource_tools',{...error,status:'failed',code:'tool_error',message:'fixture'});
 assert.equal(list.state,'failed');assert.match(list.hint,/清单查询尚未开始/);
 assert.equal(activity('list_resource_tools',{setups:[{status:'failed',reason:'test failed'}]}).state,'completed');
});

test('Action names are readable while unknown names retain their identity',()=>{
 assert.equal(toolLabel('present_task'),'更新计算流程');assert.equal(toolLabel('future_tool'),'future tool');
});
test('Expected blockers and uncertain completion retain separate status and next steps',()=>{
 const input=toolActivity({status:'completed',result:toolFailure(Error('Missing required field'))});assert.equal(input.state,'blocked');assert.match(input.hint,/Agent/);assert.equal(input.artifact,undefined);
 const rejected=toolActivity({status:'completed',result:toolFailure(Object.assign(Error('invalid terminal input'),{operationNotStarted:true}),{dispatched:true})});assert.equal(rejected.state,'blocked');
 const unknown=toolActivity({status:'completed',result:toolFailure(Error('Missing acknowledgement'),{dispatched:true})});assert.equal(unknown.state,'unknown');assert.match(unknown.hint,/重复提交/);
 const generic=toolActivity({status:'failed',error:{message:'Unexpected failure'}});assert.equal(generic.state,'failed');
});
test('Nested success cannot hide transport failure or expose an execute link',()=>{
 const result={content:[{type:'text',text:JSON.stringify({id:'draft',engine:'pydyn.md',status:'passed'})}]};
 const activity=toolActivity({status:'failed',error:{message:'failed'},result});assert.equal(activity.state,'failed');assert.equal(activity.artifact,undefined);
 assert.equal(toolActivity({status:'completed',result:{content:[{type:'text',text:'{"status":"blocked"}'}]}}).state,'completed');
});

test('successful status queries keep the actual run result and do not claim a new draft was prepared',()=>{
 for(const status of ['draft','ready','running','succeeded','failed','unknown']){
  const run={id:'original',engine:'gpumd.sampling',status,validation:{status:'failed'}};
  const activity=toolActivity({tool:'run_status',status:'completed',result:{content:[{type:'text',text:JSON.stringify(run)}]}});
  assert.equal(activity.state,'completed');assert.equal(activity.summary,'运行记录已更新');assert.deepEqual(activity.artifact,run);
 }
});
test('Connection diagnostics contain bounded categories, never subprocess arguments',()=>{
 for(const [error,code] of [[{code:'ENOENT'},'wsl_unavailable'],[{stderr:'secret WSL_E_DISTRO_NOT_FOUND'},'distribution_not_found'],[{code:'ETIMEDOUT'},'worker_connection_timeout'],[{message:'command --token secret',stderr:'private path secret'},'worker_start_failed']]){
  const failure=workerConnectionFailure(error);assert.equal(failure.code,code);assert.equal(JSON.stringify(failure).includes('secret'),false);
 }
});
test('WSL access denial in encoded failure stdout is safe and remains distinct from target file permissions',()=>{
 const text='private-user private-path --token private-secret\nWsl/EnumerateDistros/Service/E_ACCESSDENIED';
 const bigEndian=Buffer.from(text,'utf16le');bigEndian.swap16();
 for(const error of [
  {stdout:Buffer.from(text,'utf16le')},
  {stdout:Buffer.concat([Buffer.from([254,255]),bigEndian])},
  {stdout:text.split('').join('\0')},
  {stderr:Buffer.from(text,'utf16le')},
  {message:text},
 ]){
  const failure=workerConnectionFailure(error);
  assert.deepEqual(failure,{code:'wsl_access_denied',message:WSL_ACCESS_DENIED_MESSAGE});
  assert(!JSON.stringify(failure).includes('private-'));
 }
 assert.equal(workerConnectionFailure({stderr:'Permission denied: private-path'}).code,'worker_start_failed');
});
test('Failed connection cleans the partial bridge and a successful reconnect clears its diagnosis',async()=>{
 const worker=new WorkerClient();let closed=0;worker.proxy={close(){closed++;}};worker.open=async()=>{worker.connection={partial:true};throw Object.assign(Error('secret'),{code:'ENOENT'});};
 await assert.rejects(worker.connect({},''));assert.equal(worker.connection,null);assert.equal(closed,1);assert.equal(worker.connectionFailure.code,'wsl_unavailable');
 worker.open=async()=>({ok:true});assert.deepEqual(await worker.connect({},''),{ok:true});assert.equal(worker.connectionFailure,null);worker.close();
});
