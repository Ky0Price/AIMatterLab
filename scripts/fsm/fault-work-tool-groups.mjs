import assert from 'node:assert/strict';
import {captureState,captureTransition} from './capture.mjs';
import {sshSourceId} from '../../backend/main/compute/worker-service-version.mjs';
import {groupRecord,workflowRead} from '../../tests/helpers/tool-workflows-components.mjs';

const taskId='fault-work-tool-task',workspaceId='fault-work-tool-workspace',runId='fault-work-original-step';
const stepId='step-1';
function savedSample(group){
 const value=workflowRead({group,taskId,workspaceId});
 const step=value.execution.steps[0];
 const directory=value.execution.root+'/fixture-step';
 Object.assign(step,{status:'queued',eligible:false,run_id:runId,run_status:'queued',
  check_findings:[{status:'warning',code:'fixture-receipt-warning',message:'Saved check finding'}],
  review:{target:value.execution.target,run_id:runId,directory,working_directory:directory+'/results',max_seconds:30,
   package_id:step.tool_id,package_version:step.package_version,function_id:step.function_id,group_id:value.execution.group.id,
   group_version:value.execution.group.version,configuration_id:step.configuration_id,execution_skill_id:step.execution_skill_id,
   execution_skill_sha256:'d'.repeat(64),environment_sha256:'e'.repeat(64),authorization_sha256:'f'.repeat(64),request_hash:'b'.repeat(64),
   review_sha256:'a'.repeat(64),python:{path:'/fixture/python'},argv:['/fixture/python','/fixture/run.py'],install_files:[],inputs:[],criteria:{}}});
 value.workflow.run_ids=[runId];
 value.execution.status='queued';
 return value;
}

const workerBinding={kind:'ssh',version:2,profileId:'fault-work-tool-profile',profileVersion:1,hostIdentity:{hostname:'fixture',uid:1000,machineId:'fault-work-tool-host'},root:'/fixture',runtime:'/fixture/runtime',runtimeId:'fixture-runtime'};
const sourceId=sshSourceId(workerBinding);
async function mountHistory(page,value,group){
 await page.evaluate(async({value,group,taskId,workspaceId,runId,stepId,binding,sourceId})=>{
  const React=window.React,fallback=window.studio.invoke;
  const {default:Task}=await import('/frontend/features/workflows/AgentTaskPage.tsx');
  const {default:RunDetail}=await import('/frontend/features/runs/RunDetail.tsx');
  const {useToolWorkflowNavigation}=await import('/frontend/features/workflows/useToolWorkflowNavigation.ts');
  
  const task={id:taskId,name:'Saved historical draft',provider:'codex',threadId:'audit',workflowVersion:2,
   workspace:{id:workspaceId,root:'/fixture/workspace',workerBinding:binding},workspaceChoice:'workspace',steps:[],artifacts:[],parameters:{}};
  const conversation={id:'codex:audit',provider:task.provider,threadId:task.threadId,taskId};
  const {execution,workflow}=value,step=execution.steps.find(item=>item.id===stepId);
  const run={...window.__test.run,id:runId,name:'Original tool-group step',status:'queued',engine:'installation.check',
   studio_workflow_binding:{schema_version:1,workflow_id:workflow.id,execution_id:execution.id,step_id:step.id,
    snapshot_sha256:execution.snapshot_sha256,group_id:group.id,group_version:group.version,configuration_id:step.configuration_id,
    execution_skill_id:step.execution_skill_id,execution_skill_sha256:step.review.execution_skill_sha256}};
  const location={task_id:taskId,provider:task.provider,thread_id:task.threadId,conversation_id:conversation.id,
   workspace_id:workspaceId,workflow_id:workflow.id,execution_id:execution.id,step_id:step.id,run_id:runId,source_id:sourceId,snapshot_sha256:execution.snapshot_sha256};
   window.workToolLookup={run_id:runId,kind:'local',origin:{sourceId},binding:run.studio_workflow_binding};
  const context={task_id:taskId,source_id:sourceId,workspace_id:workspaceId,owner_key:'audit-owner',worker_binding:binding,groups:[],configurations:[],creations:[],
   workflows:[{schema_version:1,execution_id:execution.id,task_id:taskId,workspace_id:workspaceId,workflow_id:workflow.id,
    name:workflow.name,group_id:group.id,group_version:group.version,target:execution.target,worker_binding:binding,created_at:1,last_revision:1,snapshot_sha256:execution.snapshot_sha256}]};
  const audit=window.workToolHistory={calls:[],workspaceReads:[],status:'running',readUnavailable:true,groupUnavailable:true,rejectNextStatus:false};
  window.studio.invoke=async(method,request)=>{
   if(method==='workspace.list'){audit.workspaceReads.push(request);return {status:'ready',taskId,workspaces:[]};}
   if(!/^tools\.(?:workflows|groups)\./.test(method))return fallback(method,request);
   audit.calls.push({method,request});
   if(method==='tools.workflows.locateRun')return structuredClone(location);
   if(method==='tools.workflows.context')return structuredClone(context);
   if(method==='tools.groups.read'){
    if(audit.groupUnavailable)throw Error('Original frozen group temporarily unreadable');
    return structuredClone(group);
   }
   if(method==='tools.workflows.read'){
    if(audit.readUnavailable)throw Error('Original workflow temporarily unreadable');
    return structuredClone(value);
   }
   if(method==='tools.workflows.status'){
    if(audit.status==='unavailable')throw Error('Original active step temporarily unreadable');
    const next=structuredClone(value),interrupted=audit.status==='tracking_interrupted';
    next.execution.status=audit.status;next.execution.revision=interrupted?3:2;
    Object.assign(next.execution.steps[0],{status:'running',run_status:audit.status});
    if(interrupted)next.execution.tracking={lastStatus:'running'};
    if(audit.rejectNextStatus){audit.status='unavailable';audit.rejectNextStatus=false;}
    return next;
   }
   throw Error('Unexpected historical workflow request '+method);
  };
  function Fixture(){
   const [view,setView]=React.useState('draft');
   const mounted=React.useRef(true),selected=React.useRef(conversation),selectionSequence=React.useRef(0),navigationSequence=React.useRef(0);
   const onError=error=>{throw error;};
   const {focus,open}=useToolWorkflowNavigation({mounted,selected,selectionSequence,navigationSequence,conversations:[conversation],
    chooseConversation:()=>{throw Error('Same source must not switch conversation');},onOpen:()=>setView('history'),onError});
   return React.createElement(React.Fragment,null,
    view==='run'?React.createElement(RunDetail,{run,sourceScope:JSON.stringify(['worker-source',sourceId]),workflowOrigin:{sourceId},connected:false,onError,onRefresh(){},onOpenWorkflow:open}):
     React.createElement('button',{onClick:()=>setView('run')},'打开示例原作业'),
    view==='run'&&React.createElement('button',{onClick:()=>setView('draft')},'只回到草稿'),
    React.createElement('div',{hidden:view==='run'},React.createElement(Task,{task,worker:true,viewActive:view!=='run',runSourceScope:'historical-fixture',environments:[],theme:'light',toolWorkflowFocus:focus,onError,onRefresh(){}})));
  }
  window.renderWithProviders(React.createElement(Fixture));
 },{value,group,stepId,taskId,workspaceId,runId,binding:workerBinding,sourceId});
}

export async function workToolGroupFaults({check}){
 await check('fault-work-historical-tool-group-read-only',async page=>{
  await page.clock.install();
  const group=groupRecord(),sample=savedSample(group);
  await mountHistory(page,sample,group);
  const workspace=page.getByTestId('workflow-workspace-entry');
  await workspace.locator(':scope > summary').click();
  await workspace.getByTestId('workspace-list-state').filter({hasText:'工作区列表已读取'}).waitFor({state:'attached'});
  const panel=page.getByTestId('tool-workflows-panel'),error=page.getByTestId('tool-workflow-error');
  const calls=()=>page.evaluate(()=>window.workToolHistory.calls);
  assert.equal(await panel.count(),0);
  assert.deepEqual(await calls(),[]);
  await page.getByRole('button',{name:'打开示例原作业',exact:true}).click();
  const open=page.getByTestId('open-tool-workflow-step');
  await open.waitFor();
  await open.scrollIntoViewIfNeeded();
  const move=(from,to,button,action)=>captureTransition(page,{from,to,button,action});
  await move('work.run','work.group.readFailed','返回所属工具组步骤',async()=>{
   await open.click();
   await panel.getByRole('heading',{name:'历史工具组流程',exact:true}).waitFor();
   await error.getByText('Original workflow temporarily unreadable',{exact:true}).waitFor();
   await error.scrollIntoViewIfNeeded();
  });
  assert.deepEqual((await calls()).filter(call=>call.method==='tools.workflows.locateRun'),[{method:'tools.workflows.locateRun',request:await page.evaluate(()=>window.workToolLookup)}]);
  const execution=page.getByTestId('tool-workflow-execution'),step=execution.getByTestId('tool-workflow-step-'+stepId);
  const review=step.getByTestId('tool-step-review');
  await error.scrollIntoViewIfNeeded();
  await move('work.group.readFailed','work.group_steps.readFailed','重试',async()=>{
   await page.evaluate(()=>window.workToolHistory.readUnavailable=false);
   await error.getByRole('button',{name:'重试',exact:true}).press('Enter');
   await step.waitFor();
   await error.getByText('Original frozen group temporarily unreadable',{exact:true}).waitFor();
   await error.scrollIntoViewIfNeeded();
  });
  await execution.getByText(group.id+' · '+group.version,{exact:false}).first().waitFor({state:'attached'});
  assert.equal(await step.getAttribute('data-focused'),'true');
  assert.deepEqual((await calls()).filter(call=>call.method==='tools.groups.read'),[{method:'tools.groups.read',request:{id:group.id,version:group.version}}]);
  const assertOriginalReceipt=async()=>{
   await execution.getByText('工作区: '+workspaceId+' · 计算目标: '+sample.execution.target.environment_id,{exact:true}).waitFor();
   await execution.getByText(sample.execution.id+' · '+sample.execution.snapshot_sha256,{exact:true}).waitFor();
   await review.getByText(runId,{exact:true}).waitFor();
   await review.getByText(group.id+' · '+group.version,{exact:true}).waitFor();
   await review.getByText(sample.execution.steps[0].review.directory,{exact:true}).waitFor();
  };
  await assertOriginalReceipt();
  await page.waitForFunction(id=>document.activeElement?.id===id,'tool-flow-step-'+sample.execution.id+'-'+stepId);
  const receiptSummary=review.locator(':scope > summary');
  await receiptSummary.scrollIntoViewIfNeeded();
  assert.equal(await receiptSummary.innerText(),'本步骤实际执行回执');
  await captureState(page,'work.group_review','已有原作业回执，包括冻结组身份；没有新增准备或提交。');
  const findings=step.getByTestId('tool-step-findings-'+stepId);
  await findings.locator('summary').scrollIntoViewIfNeeded();
  await move('work.group_steps.readFailed','work.group_steps.readFailed','流程检查提示',async()=>{
   await findings.locator('summary').press('Enter');
   await findings.getByText('Saved check finding',{exact:true}).waitFor();
  });
  const statusCalls=async()=> (await calls()).filter(call=>call.method==='tools.workflows.status');
  await page.clock.runFor(3000);
  assert.equal((await statusCalls()).length,0);
  const status=execution.getByRole('button',{name:'核对原流程状态',exact:true});
  await status.scrollIntoViewIfNeeded();
  await page.evaluate(()=>{window.workToolHistory.groupUnavailable=false;window.workToolHistory.rejectNextStatus=true;});
  await move('work.group_steps.readFailed','work.group_steps','核对原流程状态',async()=>{
   await status.press('Enter');
   await step.getByText(/实际作业状态.*running/).waitFor();
   await error.waitFor({state:'detached'});
  });
  assert.deepEqual((await calls()).filter(call=>call.method==='tools.groups.read').map(call=>call.request),Array(2).fill({id:group.id,version:group.version}));
  await move('work.group_steps','work.group_steps.readFailed','自动状态读取',async()=>{
   await page.clock.runFor(3000);
   await error.getByText('Original active step temporarily unreadable',{exact:true}).waitFor();
   await step.getByText(/实际作业状态.*running/).waitFor();
   await error.scrollIntoViewIfNeeded();
  });
  assert.equal((await statusCalls()).length,2);
  await page.clock.runFor(10000);
  assert.equal((await statusCalls()).length,2);
  await page.evaluate(()=>window.workToolHistory.status='tracking_interrupted');
  await status.scrollIntoViewIfNeeded();
  await move('work.group_steps.readFailed','work.group_steps.trackingInterrupted','核对原流程状态',async()=>{
   await status.press('Enter');
   await execution.getByTestId('tool-workflow-tracking-interrupted').waitFor();
   await error.waitFor({state:'detached'});
  });
  await page.clock.runFor(10000);
  await assertOriginalReceipt();
  assert.equal(await step.getAttribute('data-focused'),'true');
  const reference={task_id:taskId,execution_id:sample.execution.id};
  assert.deepEqual((await statusCalls()).map(call=>call.request),[reference,reference,reference]);
  assert.deepEqual((await calls()).filter(call=>call.method==='tools.workflows.read').map(call=>call.request),[reference,reference]);
  assert((await calls()).every(({method})=>['tools.workflows.locateRun','tools.workflows.context','tools.workflows.read','tools.workflows.status','tools.groups.read'].includes(method)));
  assert.equal(await panel.locator('[data-testid="tool-workflow-creation"], [data-testid="tool-group-draft"], [data-testid^="tool-step-prepare-"], [data-testid^="tool-step-execute-"]').count(),0);
  const summary=workspace.locator(':scope > summary'),runButton=page.getByRole('button',{name:'打开示例原作业',exact:true});
  const requests=()=>page.evaluate(()=>({history:window.workToolHistory.calls,management:window.workToolHistory.workspaceReads}));
  const observed=await requests();
  await summary.press('Enter');await panel.waitFor({state:'detached'});
  await runButton.click();await page.getByRole('button',{name:'只回到草稿'}).click();
  await summary.waitFor();await page.clock.runFor(3000);
  assert.equal(await workspace.evaluate(el=>el.open),false);
  assert.equal(await panel.count(),0);assert.deepEqual(await requests(),observed,'A retained old focus must not restart history or management reads');
  await runButton.click();await page.getByTestId('open-tool-workflow-step').press('Enter');
  await step.waitFor();await page.waitForFunction(id=>document.activeElement?.id===id,'tool-flow-step-'+sample.execution.id+'-'+stepId);
  const again=(await calls()).slice(observed.history.length);
  assert.deepEqual(again.filter(c=>c.method==='tools.workflows.read').map(c=>c.request),[reference]);
  assert.deepEqual(again.filter(c=>c.method==='tools.groups.read').map(c=>c.request),[{id:group.id,version:group.version}]);
  assert(again.every(({method})=>['tools.workflows.locateRun','tools.workflows.context','tools.workflows.read','tools.groups.read'].includes(method)));
 });
}
