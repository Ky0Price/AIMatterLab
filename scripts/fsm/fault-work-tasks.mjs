import assert from 'node:assert/strict';
import {captureTransition} from './capture.mjs';
import {exerciseFault} from './fault-condition.mjs';

const move=(page,from,to,button,action,description)=>captureTransition(page,{from,to,button,action,description});

const taskId='audited-workflow';
const path='/fixture/workflow/run.in';
const runId='original-workflow-run';
const calls=page=>page.evaluate(()=>window.workTask.calls);
const wait=(page,key,n)=>page.waitForFunction(({key,n})=>window.workTask.waiting[key]?.length===n,{key,n});
const reply=(page,key,value,reject=false)=>page.evaluate(({key,value,reject})=>{
 const gate=window.workTask.waiting[key]?.shift();if(!gate)throw Error('No isolated receipt awaited for '+key);
 if(reject)gate.reject(Error(value));else gate.resolve(value);
},{key,value,reject});
async function fixture(page,mode){
 await page.evaluate(({mode,taskId,path,runId})=>{
  const f=window.__test,original=window.studio.invoke;
  const task={id:taskId,name:'Verify original workflow',workflowVersion:mode==='review'?2:1,provider:'codex',threadId:'audit-thread',parameterRevision:1,updatedAt:1,parameters:{engine:mode==='review'?'bias.validate':'pydyn.md',temperature:300,input_file:path},
   steps:[{id:'parameters',title:'Workflow inputs',fields:[{key:'temperature',label:'温度',type:'number',required:true},{key:'input_file',label:'输入文件',type:'file',required:true}]}],artifacts:[],missingFields:[],review:{status:'not_run'}};
  if(mode==='observation'){
   task.workerSourceId='e'.repeat(64);task.projectId=f.run.project_id;
   task.artifacts=[{kind:'run',id:runId}];task.execution={phase:'unknown',status:'unknown',artifactId:runId};
  }
  const audit=window.workTask={calls:[],waiting:{},update:[],task};
  const gate=(key,request)=>{
   audit.calls.push({key,request});return new Promise((resolve,reject)=>(audit.waiting[key]??=[]).push({resolve,reject}));
  };
  f.responses={'/api/run/status':request=>{
   if(request.expectedSourceId!==task.workerSourceId||request.data.run_id!==runId)throw Error('Unexpected source or run in status read');
   return gate('observe',request.data);
  }};
  window.studio.invoke=async(method,request)=>{
   if(method==='task.edit')return gate('edit',request);
   if(method==='task.input.read')return gate('file',request);
   if(method==='task.linkRun')return gate('link',request);
   if(method==='task.localReview.status')return gate('local-review',request);
   return original(method,request);
  };
  audit.mount=change=>{audit.task={...audit.task,...change};return window.renderTest('AgentTaskPage',{worker:true,runSourceScope:audit.task.workerSourceId?JSON.stringify(['worker-source',audit.task.workerSourceId]):'audit-original-source',task:audit.task,environments:[],theme:'dark',onError:error=>audit.update.push(error.message),onRun(){},onCluster(){},onSetup(){},onAgent(){},onReview(){},onReplace(){},onRefresh:()=>audit.update.push('refresh')});};
  return audit.mount({});
 },{mode,taskId,path,runId});
}

export async function workTaskFaults({check}){
 await check('fault-work-task-parameter-outbox-and-input-read-recovery',async page=>{
  await fixture(page,'edit');
  const heading=page.getByRole('button',{name:/Workflow inputs/});await heading.click();
  const field=page.locator('[data-field="temperature"] input'),retry=page.getByRole('button',{name:'重试保存',exact:true});
  const stage=page.getByText('保存参数中…',{exact:true});
  await move(page,'work.task_primary','work.task_saving','修改字段',async()=>{
   await field.fill('325');await wait(page,'edit',1);await stage.waitFor();assert.equal(await field.inputValue(),'325');
  },'展开流程参数并输入新值；写请求仍在途，本地字段已经保留新值。');
  await move(page,'work.task_saving','work.task_save_error','普通字段尚未保存',async()=>{
   await reply(page,'edit','Parameters unavailable on current worker',true);
   await retry.waitFor();assert.equal(await field.inputValue(),'325');
  },'原写响应被拒绝，保留本机 outbox 和当前数值。');
  await move(page,'work.task_save_error','work.task_saving','重试保存',async()=>{
   await retry.click();await wait(page,'edit',1);await stage.waitFor();
  },'用户显式重试同一任务、同一尚待保存的值。');
  await reply(page,'edit','One more controlled save failure',true);await retry.waitFor();
  await move(page,'work.task_save_error','work.task','重试保存',async()=>{
   await retry.click();await wait(page,'edit',1);
   const response=await page.evaluate(()=>({...window.workTask.task,parameterRevision:2,updatedAt:2,parameters:{...window.workTask.task.parameters,temperature:325}}));
   await reply(page,'edit',response);await retry.waitFor({state:'detached'});assert.equal(await field.inputValue(),'325');
  },'来自同一输入的明确重试取得保存回执，失败提示撤下。');
  const read=page.getByRole('button',{name:'预览实际文件 run.in',exact:true});
  await read.click();await wait(page,'file',1);await reply(page,'file','Original input reader unavailable',true);
  const preview=page.getByTestId('task-input-preview');await preview.getByText('文件尚未读取',{exact:true}).waitFor();
  await move(page,'work.task_file','work.task_file','重新读取',async()=>{
   await preview.getByRole('button',{name:'重新读取',exact:true}).click();await wait(page,'file',1);
   await reply(page,'file',{path,text:'# authoritative audit input',sha256:'a'.repeat(64),size:27});
   await preview.getByText('# authoritative audit input',{exact:true}).waitFor();
  },'保持输入文件这一确切路径，在原服务重新读取并显示实际文本与散列。');
  assert.deepEqual(await calls(page),[...Array.from({length:3},()=>({key:'edit',request:{id:taskId,changes:{temperature:325}}})),...Array.from({length:2},()=>({key:'file',request:{taskId,path}}))]);
 });

 await check('fault-work-task-original-run-observation-and-read-retry',async page=>{
  await page.clock.install();await fixture(page,'observation');await wait(page,'observe',1);
  const history=page.getByTestId('workflow-run-history'),stale=page.getByTestId('workflow-status-unavailable');
  const run=await page.evaluate(id=>({...window.__test.run,id,status:'ready'}),runId);
  await exerciseFault(page,'c-5d1bc58b8ee5376150',async()=>{
   assert.equal(await history.count(),0);await reply(page,'observe',run);await history.locator(':scope > summary').waitFor();
  },'原工作流已有记录引用，同一作业身份的服务回执显示原作业与版本区。');
  await move(page,'work.task_run_observation','work.task_run_observation','当前版本作业 / 历史作业',async()=>{
   await history.locator(':scope > summary').click();await history.getByText(new RegExp(runId)).waitFor();
  },'展开已核对的原作业记录，只显示实际回执。');
  await exerciseFault(page,'c-9d8f41998e33fdf38e',async()=>{
   await page.getByTestId('reconcile-known-run').click();await wait(page,'link',1);await reply(page,'link',{id:taskId});
   await page.waitForFunction(()=>window.workTask.update.includes('refresh'));await history.waitFor();
  },'运行响应不明确，只核对工作流引用的原作业，未再次执行。');
  await page.clock.runFor(17000);await wait(page,'observe',1);
  await reply(page,'observe','Original run status temporarily unavailable',true);await stale.waitFor();await history.waitFor();
  await exerciseFault(page,'c-e0ae6f8276ffa4b258',async()=>{
   await stale.getByRole('button',{name:'重新查询',exact:true}).click();await wait(page,'observe',1);await reply(page,'observe',run);
   await stale.waitFor({state:'detached'});await history.getByText(new RegExp(runId)).waitFor();
  },'最近状态失败且原记录仍可查，手动只读查询须继续使用同一作业。');
  assert.deepEqual(await calls(page),[{key:'observe',request:{run_id:runId}},{key:'link',request:{taskId,runId,kind:'run'}},
   {key:'observe',request:{run_id:runId}},{key:'observe',request:{run_id:runId}}]);
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute'||c.data?.target?.endsWith('/submit')).length),0);
 });

 await check('fault-work-local-review-receipt-expires-on-new-revision',async page=>{
  await fixture(page,'review');await wait(page,'local-review',1);
  const proof={taskId,parameterRevision:1,provider:'codex',threadId:'audit-thread',scope:'local',status:'current',authority:{kind:'local-human',id:'review-old',sha256:'a'.repeat(64)}};
  const confirmed=page.getByText('本地人工输入复核已确认；目标环境与实际产物仍须验证。',{exact:true});
  await reply(page,'local-review',proof);await confirmed.first().waitFor();
  await exerciseFault(page,'c-02ae035e3941764052',async()=>{
   await page.evaluate(()=>window.workTask.mount({parameterRevision:2,updatedAt:2}));await wait(page,'local-review',1);
   await reply(page,'local-review',{...proof,parameterRevision:2,status:'stale',authority:null});
   await page.getByTestId('local-review-status').getByText('请先完成当前科学流程的参数复核。',{exact:true}).waitFor();
   assert.equal(await confirmed.count(),0);
  },'已保存的参数版本变化使原人工回执不再适用，刷新读回 stale 后移除确认标签。');
  assert.deepEqual(await calls(page),Array.from({length:2},()=>({key:'local-review',request:{taskId}})));
 });

 await check('fault-work-roadmap-missing-tool-and-read-only-receipt-recovery',async page=>{
  await page.evaluate(()=>{
   const original=window.studio.invoke,f=window.workTask={calls:[],waiting:{}};
   window.studio.invoke=(method,request)=>{
    if(!['task.roadmap.list','task.roadmap.preview'].includes(method))return original(method,request);
    f.calls.push({key:method,request});return new Promise((resolve,reject)=>(f.waiting[method]??=[]).push({resolve,reject}));
   };
   return window.renderTest('RoadmapExecutionPanel',{taskId:'audited-roadmap',revision:'r1',connected:true,configured:true,disabled:false,nodes:[{id:'density',label:'Trajectory density'}],environments:[],onRun(){}});
  });
  const panel=page.getByTestId('roadmap-execution'),receipt={id:'audit-roadmap-run',task_id:'audited-roadmap',status:'passed',nodes:{density:{status:'passed',run_id:'original-density-run'}},goals:[]};
  await panel.locator(':scope > summary').click();await wait(page,'task.roadmap.list',1);
  await reply(page,'task.roadmap.list','Receipt directory not reachable',true);await panel.getByText('暂时无法读取原作业服务的部分或全部执行回执',{exact:true}).waitFor();
  await exerciseFault(page,'c-a3c2fb304d5e74428e',async()=>{
   await panel.getByTestId('roadmap-preview').click();await wait(page,'task.roadmap.preview',1);
   await reply(page,'task.roadmap.preview',{missing_tools:[{step_id:'density',tool:'audit.density',reason:'tool_not_configured'}]});
   await panel.getByTestId('roadmap-missing-tools').getByText(/Trajectory density · audit\.density/).waitFor();
   assert.equal(await panel.getByTestId('roadmap-confirm').count(),0);
  },'正常预览返回缺少这一节点的工具，确认执行入口保持关闭。');
  const retry=panel.getByRole('button',{name:'重试读取回执',exact:true}),refresh=panel.getByRole('button',{name:'刷新回执',exact:true});
  await move(page,'work.roadmap_exec','work.roadmap_receipt','重试读取回执',async()=>{
   await retry.click();await wait(page,'task.roadmap.list',1);await reply(page,'task.roadmap.list',{rows:[receipt],unavailable:false});
   await panel.getByTestId('roadmap-step-receipt-density').waitFor();
  },'本地连接仍可读原回执目录。重试列表后只展示实际读回的流程回执。');
  await move(page,'work.roadmap_receipt','work.roadmap_exec','刷新回执',async()=>{
   await refresh.click();await wait(page,'task.roadmap.list',1);await reply(page,'task.roadmap.list','Latest history could not be read',true);
   await panel.getByTestId('roadmap-step-receipt-density').waitFor({state:'detached'});
   assert.equal(await panel.getByText('Latest history could not be read',{exact:true}).count(),0);
   await retry.waitFor();
  },'刷新失败且来源未确认时隐藏旧回执和私有错误。');
  await retry.click();await wait(page,'task.roadmap.list',1);await reply(page,'task.roadmap.list',{rows:[receipt],unavailable:false});
  await panel.getByTestId('roadmap-step-receipt-density').waitFor();await retry.waitFor({state:'detached'});
  assert.deepEqual((await calls(page)).map(c=>c.key),['task.roadmap.list','task.roadmap.preview','task.roadmap.list','task.roadmap.list','task.roadmap.list']);
  assert((await calls(page)).every(c=>c.request.taskId==='audited-roadmap'));
 });
}
