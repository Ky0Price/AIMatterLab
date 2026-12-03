import assert from 'node:assert/strict';
import {exerciseFault} from './fault-condition.mjs';

const wait=(page,key)=>page.waitForFunction(key=>window.workDraft[key],key);
const submitTrace=page=>page.evaluate(()=>window.workDraft.calls);

export async function workDraftFaults({check}){
 await check('fault-work-plan-late-save-and-expired-undo',async page=>{
  page.setDefaultTimeout(12000);
  await page.evaluate(async()=>{
   const {WorkflowPage}=await import('/frontend/features/workflows/Workflows.tsx');
   const {createPlan}=await import('/frontend/features/workflows/workflow-catalog.mjs');
   const {useToast}=await import('/frontend/ui/Toast.tsx');
   const f=window.workDraft={calls:[],saves:[],agents:[]};
   window.studio.invoke=(method,request)=>{
    if(method!=='workflow.save')throw Error('Unexpected workflow action '+method);
    f.calls.push({method,request});return new Promise((resolve,reject)=>f.pending={resolve,reject});
   };
   function Plan({saved}){
    const {show}=useToast();
    const initial=saved?{...createPlan('sampling'),id:'audit-saved-plan',name:'Saved audit plan'}:undefined;
    return React.createElement(WorkflowPage,{taskId:'sampling',initial,onSaved:(...args)=>f.saves.push(args),onAgent:m=>f.agents.push(m),onTool:()=>{},onError:e=>show({severity:'error',message:e.message,testId:'audit-plan-error'})});
   }
   f.mount=saved=>window.renderWithProviders(React.createElement(Plan,{key:saved?'saved':'new',saved}));f.mount(false);
  });
  const name=page.getByLabel('任务名称',{exact:true}),discard=page.getByTestId('plan-discard'),undo=page.getByTestId('workflow-plan-discarded');
  await name.fill('Clicked plan snapshot');
  await exerciseFault(page,'c-def14ba77972a41670',async()=>{
   await page.getByRole('button',{name:'保存任务计划',exact:true}).click();await wait(page,'pending');
   await name.fill('New input while saving');
   await page.evaluate(()=>window.workDraft.pending.reject(Error('Plan write response unavailable')));
   await page.getByTestId('audit-plan-error').getByText('Plan write response unavailable',{exact:true}).waitFor();
   assert.equal(await name.inputValue(),'New input while saving');
  },'点击保存后继续编辑，受控保存回执失败；新输入和原请求版本都保留。');
  await discard.click();await undo.waitFor();
  await exerciseFault(page,'c-0a8e14f0d8db1c89de',async()=>{
   await name.fill('Continue editing the new template');await undo.waitFor({state:'detached'});
   assert.equal(await name.inputValue(),'Continue editing the new template');
  },'未保存模板丢弃后开始新编辑，旧撤销入口退出，当前输入不回滚。');
  await page.evaluate(()=>window.workDraft.mount(true));
  await page.waitForFunction(()=>document.querySelector('[data-testid="workflow-plan"] input').value==='Saved audit plan');
  await name.fill('Unsaved changes to the saved plan');await discard.click();await undo.waitFor();
  assert.equal(await name.inputValue(),'Saved audit plan');
  await exerciseFault(page,'c-62c5af2b1e719e9cb0',async()=>{
   await name.fill('New edit on saved audit plan');await undo.waitFor({state:'detached'});
   assert.equal(await name.inputValue(),'New edit on saved audit plan');
  },'保存过的计划独立取消上一次撤销，保留新输入。');
  const trace=await submitTrace(page);assert.equal(trace.length,1);assert.equal(trace[0].request.name,'Clicked plan snapshot');
  assert.deepEqual(await page.evaluate(()=>[window.workDraft.saves,window.workDraft.agents]),[[],[]]);
 });

 await check('fault-work-native-stage-discard-uncertain-and-draft-save',async page=>{
  await stage(page,false);
  const inspect=page.getByTestId('stage-inspect'),cutoff=page.locator('[data-field="cutoff"] input'),save=page.getByTestId('stage-save');
  await inspect.click();await cutoff.fill('4.5');
  await exerciseFault(page,'c-c5a8885cc476773082',async()=>{
   await page.getByTestId('stage-discard').click();
   assert.equal(await cutoff.inputValue(),'3');
   await page.getByTestId('stage-discard').waitFor({state:'detached'});
  },'丢弃仅恢复上次读取的本地值，未进行远端写入。');
  await cutoff.fill('5.2');await page.evaluate(()=>window.workDraft.saveError=true);
  await exerciseFault(page,'c-446f7be6d402a007bc',async()=>{
   await save.click();
   await page.getByTestId('stage-draft-retained').getByText('保存结果尚待核对；请先重新读取实际记录。',{exact:true}).waitFor();
   assert.equal(await cutoff.inputValue(),'5.2');assert.equal(await save.isDisabled(),true);
  },'保存响应不确定时保留本机输入，必须重新读取原来源才允许显式保存。');
  await page.evaluate(()=>window.workDraft.saveError=false);
  await inspect.click();await save.and(page.locator(':enabled')).waitFor();
  await cutoff.fill('');await page.getByTestId('stage-engine').selectOption('pygas.build');
  await exerciseFault(page,'c-4b0cfbc93d8b778ba3',async()=>{
   await save.getByText('保存未完成阶段草稿',{exact:true}).click();
   await page.getByText('已保存同一流程草稿；仍需独立复核，尚未构建或运行。',{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>window.workDraft.saved),1);
  },'采用当前来源并明确选择 pyGAS Build；允许保存未补齐输入的原流程草稿。');
  const calls=await submitTrace(page);
  assert.deepEqual(calls.map(c=>c.method),['inspect','save','inspect','save']);
  assert.deepEqual(calls.filter(c=>c.method==='save').map(c=>c.request),[5.2,null].map(cutoff=>({taskId:'audit-task',engine:'pygas.build',inspectionId:'build-1',values:{cutoff,cv_definition:'saved definition 1'}})));
 });

 await check('fault-work-consumer-artifacts-read-recovery',async page=>{
  await page.evaluate(()=>{
   const f=window.workDraft={calls:[],n:0};
   const api={list:async request=>{f.calls.push({method:'read',request});if(++f.n===1)throw Error('Artifact index unavailable');return {taskId:'audit-task',parameterRevision:1,options:[{selectionId:'fixture-current',name:'model.pt',size:40,sha256:'a'.repeat(64),runId:'original-run',status:'current-collected-observation-not-ABI'}],unavailable:[]};},adopt:async()=>{throw Error('Unexpected adopt');}};
   return window.renderTest('ConsumerArtifactPicker',{taskId:'audit-task',revision:1,workerReady:true,api,onAdopted(){}});
  });
  await page.getByTestId('consumer-artifacts-list').click();
  await page.getByText('暂时无法核对实际构建产物',{exact:true}).waitFor();
  await exerciseFault(page,'c-51bae042962dec5990',async()=>{
   await page.getByRole('button',{name:'重新读取',exact:true}).click();
   await page.getByTestId('consumer-artifact-option').getByText('model.pt · 40 bytes',{exact:true}).waitFor({state:'attached'});
  },'索引读取失败后只请求原任务；第二次读取可选择当前观测项。');
  assert.deepEqual(await submitTrace(page),Array.from({length:2},()=>({method:'read',request:{taskId:'audit-task'}})));
 });

 await check('fault-work-consumer-provenance-conflict-and-stale-preview',async page=>{
  await stage(page,true);
  const inspect=page.getByTestId('consumer-stage-inspect'),temperature=page.locator('[data-field="temperature_K"] input');
  const steps=page.locator('[data-field="steps"] input'),proposal=page.getByTestId('consumer-stage-proposal');
  await page.getByLabel('消费阶段',{exact:true}).selectOption('gpumd.sampling');
  await inspect.click();await temperature.fill('325');assert.equal(await steps.inputValue(),'');
  await exerciseFault(page,'c-c57b2f0ce01d101c2a',async()=>{
   await page.getByTestId('consumer-prefill-adopt').click();assert.equal(await steps.inputValue(),'72');assert.equal(await temperature.inputValue(),'325');
  },'同一流程来源清楚标明。采用只填空白步数，已编辑温度保持不变。');
  await page.getByLabel('实际已导入 NEP4 势模型',{exact:true}).selectOption('potential-1');
  const preview=page.getByTestId('consumer-stage-preview');await preview.click();await proposal.waitFor();
  await exerciseFault(page,'c-eca93abd974a0e1819',async()=>{
   await temperature.fill('330');await proposal.waitFor({state:'detached'});
   assert.equal(await page.getByTestId('consumer-stage-save').count(),0);
  },'继续修改使早先预览退出，界面没有提供保存过期预览的入口。');
  await page.evaluate(()=>window.workDraft.mount({revision:2}));await inspect.click();
  const conflict=page.getByTestId('consumer-draft-conflict');await conflict.waitFor();
  assert.equal(await temperature.inputValue(),'330');
  await exerciseFault(page,'c-87af633153559ac2c6',async()=>{
   await conflict.locator('summary').click();await conflict.getByText(/temperature_K: 330/).waitFor();
   await conflict.getByRole('button',{name:'已核对，采用新来源并保留可编辑项',exact:true}).click();
   await conflict.waitFor({state:'detached'});assert.equal(await temperature.inputValue(),'330');
  },'先读取新保存来源并打开差异，明确采用后保留手工填好的温度。');
  const calls=await submitTrace(page);assert.deepEqual(calls.map(c=>c.method),['inspect','propose','inspect']);assert.equal(calls[1].request.values.steps,72);
 });
}

async function stage(page,consumer){
 await page.evaluate(async consumer=>{
  const fixtures=await import('/tests/fixtures/frontend-workflow-experience.mjs');
  const Component=(await import(consumer?'/frontend/features/workflows/ConsumerStageEditor.tsx':'/frontend/features/workflows/TaskStageEditor.tsx')).default;
  const audit=window.workDraft={calls:[],saved:0,props:{taskId:'audit-task',revision:1,workerReady:true},n:0};
  const api={inspect:async request=>{
   audit.calls.push({method:'inspect',request});const {revision,taskId}=audit.props;
   if(!consumer)return fixtures.buildStage(taskId,revision);
   const value=fixtures.consumerStage(taskId,revision,++audit.n,request.engine);
   value.values.steps=null;
   value.prefill={taskId,parameterRevision:revision,parametersSha:'f'.repeat(64),sourceContractSha:value.source.sha256,
    proposals:[{key:'steps',value:72,sources:[{sourceKey:'saved.steps'}]},{key:'temperature_K',value:310,sources:[{sourceKey:'saved.temperature'}]}],conflicts:[]};
   return value;
  },propose:async request=>{audit.calls.push({method:'propose',request});return {taskId:request.taskId,proposalId:'audit-proposal',engine:'gpumd.sampling',files:[],derivedControls:{},scientificValidation:'not_run'};},
  save:async request=>{audit.calls.push({method:'save',request});if(audit.saveError)throw Error('Stage save response unavailable');return {taskId:request.taskId,status:'draft',review:'not_run',execution:'not_run'};}};
  audit.mount=patch=>{audit.props={...audit.props,...patch};window.renderWithProviders(React.createElement(Component,{...audit.props,api,onSaved:()=>audit.saved++}));};
  audit.mount({});
 },consumer);
}
