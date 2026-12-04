import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {exerciseFault} from './fault-condition.mjs';
import {workflowRead} from '../../tests/helpers/tool-workflows-components.mjs';

const exec=promisify(execFile),taskId='fault-work-tool-task',workspaceId='fault-work-tool-workspace',runId='fault-work-prepared-step';
const origin='fault-work-original-directory-request';
function preparedSample(){
 const value=workflowRead({taskId,workspaceId});
 const step=value.execution.steps[0];
 Object.assign(step,{status:'prepared',eligible:false,run_id:runId,run_status:'draft'});
 const directory=value.execution.root+'/fixture-step';
 step.review={target:value.execution.target,run_id:runId,directory,working_directory:directory+'/results',max_seconds:30,
  package_id:step.tool_id,package_version:step.package_version,function_id:step.function_id,group_id:value.execution.group.id,
  group_version:value.execution.group.version,configuration_id:step.configuration_id,execution_skill_id:step.execution_skill_id,
  execution_skill_sha256:'d'.repeat(64),environment_sha256:'e'.repeat(64),authorization_sha256:'f'.repeat(64),request_hash:'b'.repeat(64),
  review_sha256:'a'.repeat(64),python:{path:'/fixture/python'},argv:['/fixture/python','/fixture/run.py'],install_files:[],inputs:[],criteria:{}};
 return value;
}

async function mountGroup(page,value){
 await page.evaluate(async({value,taskId,workspaceId,origin})=>{
  const fallback=window.studio.invoke,Module=(await import('/frontend/features/workflows/ToolWorkflowsPanel.tsx')).default;
  const binding={distribution:'Fixture',root:'/fixture',port:8767},task={id:taskId,provider:'codex',threadId:'audit',workspace:{id:workspaceId,workerBinding:binding},authoring:{workerBinding:binding}};
  const audit=window.workToolGroup={calls:[],bundle:value,contextUnavailable:true,chosen:'cancel',executions:0};
  const context={task_id:taskId,workspace_id:workspaceId,owner_key:'audit-owner',worker_binding:binding,groups:[],configurations:[],
   creations:[{request_id:origin,status:'unknown',name:'Original CPU directory'}],workflows:[{execution_id:value.execution.id,task_id:taskId,workspace_id:workspaceId,workflow_id:value.workflow.id,name:value.workflow.name,group_id:value.execution.group.id,group_version:value.execution.group.version}]};
  window.studio.invoke=async(method,request)=>{
   if(!method.startsWith('tools.workflows.'))return fallback(method,request);
   audit.calls.push({method,request});
   if(method==='tools.workflows.context'){
    if(audit.contextUnavailable)throw Error('Catalog unavailable for original workspace');
    return structuredClone(context);
   }
   if(method==='tools.workflows.retryCreate'||method==='tools.workflows.read')return structuredClone(audit.bundle);
   if(method==='tools.workflows.executeStep'){
    const accepted=window.workGroupNativeConfirm?await window.workGroupNativeConfirm(request,audit.chosen):audit.chosen==='accept';
    if(!accepted)return {...structuredClone(audit.bundle),cancelled:true};
    const execution=audit.bundle.execution;execution.status='running';execution.revision++;
    Object.assign(execution.steps[0],{status:'running',run_status:'running'});audit.executions++;
    return structuredClone(audit.bundle);
   }
   if(method==='tools.workflows.status')throw Error('Original active step temporarily unreadable');
   throw Error('Unexpected workflow fixture connection '+method);
  };
  window.renderWithProviders(React.createElement(Module,{task,worker:true,busy:false}));
 },{value,taskId,workspaceId,origin});
}

async function bindNativeConfirmation(page,application,value,out){
 const allowed=process.platform==='win32'&&application&&process.env.STUDIO_FSM_NATIVE_WINDOWS==='1';
 if(!allowed)return null;
 const win=await application.browserWindow(page);
 const owner=await win.evaluate(w=>({id:w.id,handle:Number(w.getNativeWindowHandle().readBigUInt64LE()),pid:process.pid}));
 const step=value.execution.steps[0],review=step.review,observed=[];
 const options={type:'question',buttons:['取消','执行这个步骤'],defaultId:0,cancelId:0,message:'执行已复核的这个流程步骤？',detail:[value.workflow.name,step.id,review.run_id,review.target.project_id,review.target.environment_id,review.directory,review.argv.join(' '),'Review SHA256: '+review.review_sha256].join('\n')};
 await page.exposeFunction('workGroupNativeConfirm',async(request,choice)=>{
  assert.deepEqual(request,{task_id:taskId,execution_id:value.execution.id,step_id:step.id,expected_revision:value.execution.revision,review_sha256:review.review_sha256});
  const active=application.evaluate(({BrowserWindow,dialog},{id,options})=>dialog.showMessageBox(BrowserWindow.fromId(id),{...options,signal:AbortSignal.timeout(12000)}),{id:owner.id,options});
  const selected=choice==='accept'?1:0;
  const script=fileURLToPath(new URL('./owned-dialog.ps1',import.meta.url));
  // The helper posts the command for the supplied verified label to this PID-owned
  // dialog; its older parameter names came from the tool installation fixture.
  const input=exec('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,
   '-OwnerHandle',String(owner.handle),'-ExpectedProcess',String(owner.pid),'-Operation','Cancel',
   '-CancelLabel',options.buttons[selected],'-InstallLabel',options.buttons[1-selected],'-PackageName',runId],{windowsHide:true,timeout:16000});
  const [{response},{stdout}]=await Promise.all([active,input]);
  const receipt=JSON.parse(stdout);assert.equal(receipt.ownerProcess,owner.pid);assert.equal(receipt.owner,owner.handle);assert.equal(response,selected);
  observed.push({request,choice,response,receipt});
  await writeFile(path.join(out,'tool-group-native-confirmation.json'),JSON.stringify(observed,null,2)+'\n');
  return response===1;
 });
 return observed;
}

export async function workToolGroupFaults({check,out}){
 await check('fault-work-group-directory-retry-and-owned-step-confirmation',async(page,{application})=>{
  page.setDefaultTimeout(12000);
  await page.clock.install();
  const original=preparedSample(),native=await bindNativeConfirmation(page,application,original,out);
  await mountGroup(page,original);
  const panel=page.getByTestId('tool-workflows-panel'),error=panel.getByTestId('tool-workflow-error');await error.waitFor();
  const creation=panel.getByTestId('tool-workflow-creation');
  await exerciseFault(page,'c-dee485d2dca987bd04',async()=>{
   await page.evaluate(()=>window.workToolGroup.contextUnavailable=false);
   await error.getByRole('button',{name:'重试',exact:true}).press('Enter');await error.waitFor({state:'detached'});await creation.waitFor();
  },'原工作区入口读取失败后恢复目录；不准备或提交任何步骤。');
  const review=panel.getByTestId('tool-step-review');
  await exerciseFault(page,'c-53915f2c15cc7959ef',async()=>{
   await creation.getByRole('button',{name:'核对并重试原创建请求',exact:true}).press('Enter');
   await review.getByText(runId,{exact:true}).waitFor();
   await panel.getByTestId('tool-workflow-notice').getByText(/没有自动准备或提交步骤/).waitFor();
  },'核对的是原元数据创建请求 ID，只恢复原目录与已读快照。');
  const execute=panel.getByTestId('tool-step-execute-step-1');
  await exerciseFault(page,'c-973e76eec2aad503d9',async()=>{
   await execute.press('Enter');await panel.getByTestId('tool-workflow-notice').getByText(/已取消本步骤执行/).waitFor();
   assert.equal(await execute.isEnabled(),true);assert.equal(await page.evaluate(()=>window.workToolGroup.executions),0);
   await review.getByText(runId,{exact:true}).waitFor();
  },native?'用户在隔离桌面点所属原生确认框的取消，原已准备步骤不变。':'正常点击实际执行审阅入口；隔离桥返回取消，原已准备步骤不变。');
  await page.evaluate(()=>window.workToolGroup.chosen='accept');
  await exerciseFault(page,'c-92cd7d2a52aea6a0d6',async()=>{
   await execute.press('Enter');
   await panel.getByTestId('tool-workflow-step-step-1').getByText(/实际作业状态.*running/).waitFor();
   assert.equal(await execute.isDisabled(),true);
  },native?'点击原步骤的真实所属确认框，隔离回执包含相同原任务 ID；实际工具未启动。':'实际按钮绑定已审阅原任务和当前修订。隔离确认返回已执行步骤状态，真实工具未启动。');
  await exerciseFault(page,'c-038e49b27296269903',async()=>{
   await page.clock.runFor(3500);await error.waitFor();
   await panel.getByText('自动状态读取已暂停；手动核对原记录后再操作。',{exact:true}).waitFor();
   await page.clock.runFor(10000);assert.equal(await page.evaluate(()=>window.workToolGroup.calls.filter(c=>c.method==='tools.workflows.status').length),1);
  },'进行中的原步骤自动轮询被原连接拒绝，停止后续自动读取并保留步骤与原任务。');
  if(native)assert.deepEqual(native.map(x=>x.response),[0,1]);
  const calls=await page.evaluate(()=>window.workToolGroup.calls);
  assert.deepEqual(calls.filter(c=>c.method==='tools.workflows.retryCreate').map(c=>c.request),[{task_id:taskId,request_id:origin}]);
  assert.deepEqual(calls.filter(c=>c.method==='tools.workflows.executeStep').map(c=>c.request),Array.from({length:2},()=>({task_id:taskId,execution_id:original.execution.id,step_id:'step-1',expected_revision:1,review_sha256:'a'.repeat(64)})));
  assert.equal(calls.filter(c=>c.method==='tools.workflows.prepareStep').length,0);
 });
}
