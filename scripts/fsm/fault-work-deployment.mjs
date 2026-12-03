import assert from 'node:assert/strict';
import {exerciseFault} from './fault-condition.mjs';

const id='deployment-audit';
const trace=page=>page.evaluate(()=>window.workDeployment.calls);
const hasCall=(page,method,count)=>page.waitForFunction(({method,count})=>window.workDeployment.calls.filter(c=>c.method===method).length===count,{method,count});
async function deployment(page,{contextUnavailable=false,failDraft=false}={}){
 await page.evaluate(async({id,contextUnavailable,failDraft})=>{
  const f=window.__test,base=window.studio.invoke,{snapshotIdentity}=await import('/contracts/compute/deployment.mjs');
  const config={target:'local',projectId:'',targetId:'env',inputSource:'local',directoryName:'fixture-original',gpu:0,maxSeconds:60,resources:{queue:'',account:'',cpus:1,gpus:1,memory_mb:1024}};
  const task={id,name:'Audit workflow deployment',workflowVersion:2,parameters:{engine:'pydyn.md',files:['/fixture/run.py']},parameterRevision:1,review:{status:'ready',parameterRevision:1},deployment:{revision:1,config},updatedAt:1};
  const audit=window.workDeployment={calls:[],task,contextUnavailable,failDraft,prepared:[],opens:[]};
  const results={taskId:id,worker:{distribution:'Fixture',root:'/fixture/worker',port:8767},projects:[f.project],environments:[f.environment],clusters:[]};
  window.studio.invoke=async(method,request)=>{
   if(!method.startsWith('task.deployment.')&&!['task.execute','task.linkRun'].includes(method)&&!(method==='worker.request'&&request.target==='/api/run/status'))return base(method,request);
   audit.calls.push({method,request});
   if(method==='task.deployment.context'){
    if(audit.contextUnavailable)throw Error('Audit worker catalog unavailable');
    return results;
   }
   if(method==='task.deployment.draft'){
    if(audit.failDraft){audit.failDraft=false;throw Error('Audit deployment draft failed');}
    audit.task={...audit.task,deploymentDraft:{revision:(audit.task.deploymentDraft?.revision||0)+1,config:request.value,lastMutationId:request.mutationId}};
    return audit.task;
   }
   if(method==='task.deployment.save'){
    audit.task={...audit.task,deployment:{revision:(audit.task.deployment?.revision||0)+1,config:request.value}};
    return audit.task;
   }
   if(method==='task.deployment.prepare'){
    const run={...f.run,id:'audit-prepared-'+(audit.prepared.length+1),status:'ready',snapshots:[{name:'run.py',source:'/fixture/run.py',sha256:'a'.repeat(64),size:40}]};
    const prepared={artifactId:run.id,parameterRevision:audit.task.parameterRevision,deploymentRevision:audit.task.deployment.revision};
    audit.task={...audit.task,deployment:{...audit.task.deployment,prepared},artifacts:[{kind:'run',id:run.id}]};
    prepared.inputIdentity=snapshotIdentity(audit.task,run);audit.prepared.push(run);return run;
   }
   if(method==='task.execute')return new Promise(resolve=>audit.ack=()=>{
    const run={...audit.prepared.at(-1),status:'unknown',reconciliation:{message:'Audit submit confirmation unavailable'}};
    audit.task={...audit.task,execution:{phase:'unknown',artifactId:run.id,status:'unknown'},updatedAt:audit.task.updatedAt+1};resolve(run);
   });
   if(method==='task.linkRun')return audit.task;
   return audit.prepared.find(run=>run.id===request.data.run_id);
  };
  audit.mount=()=>window.renderTest('DeploymentPanel',{task:audit.task,worker:true,projects:[f.project],environments:[f.environment],onTask(){},onRun:(...args)=>audit.opens.push(args),onError:e=>{audit.error=e.message;},onRefresh:()=>audit.mount()});
  return audit.mount();
 },{id,contextUnavailable,failDraft});
}

export async function workDeploymentFaults({check}){
 await check('fault-work-deployment-context-and-durable-draft-retry',async page=>{
  page.setDefaultTimeout(12000);
  await deployment(page,{contextUnavailable:true,failDraft:true});
  const pane=page.getByTestId('deployment-context-state'),fieldset=page.locator('.deployment-settings');
  const reread=pane.getByRole('button',{name:'重新读取',exact:true});
  await pane.getByText('暂时无法读取此流程的计算环境',{exact:true}).waitFor();
  await exerciseFault(page,'c-787c54146aabbe7e7e',async()=>{
   await reread.click();await hasCall(page,'task.deployment.context',2);
   await pane.getByText('暂时无法读取此流程的计算环境',{exact:true}).waitFor();assert.equal(await fieldset.getAttribute('disabled'),'');
  },'从运行设置尝试读取当前任务自己的上下文，保留输入并解释当前资源目录仍不可用。');
  await exerciseFault(page,'c-b9641d045917eae029',async()=>{
   await page.evaluate(()=>window.workDeployment.contextUnavailable=false);
   await reread.click();await hasCall(page,'task.deployment.context',3);
   await pane.waitFor({state:'detached'});assert.equal(await fieldset.getAttribute('disabled'),null);
  },'服务可用后只读原部署上下文；完成前后未执行任务。');
  const directory=page.getByLabel('工作目录名',{exact:true});
  await directory.fill('fixture-next-local-draft');
  const failed=page.getByTestId('deployment-draft-error');await failed.waitFor();
  assert.equal(await directory.inputValue(),'fixture-next-local-draft');
  assert.equal(await page.getByTestId('execute-deployment').isDisabled(),true);
  await exerciseFault(page,'c-231bf4b88bb5dbf2e4',async()=>{
   await failed.getByRole('button',{name:'重试保存',exact:true}).click();await hasCall(page,'task.deployment.draft',2);
   await failed.waitFor({state:'detached'});assert.equal(await directory.inputValue(),'fixture-next-local-draft');
  },'显式重试本机部署草稿，使用原任务、原 revision 和同一 mutation ID。');
  const calls=await trace(page);assert.deepEqual(calls.slice(0,3),Array.from({length:3},()=>({method:'task.deployment.context',request:{taskId:id}})));
  assert.deepEqual(calls[3].request,calls[4].request);assert.equal(calls.length,5);
 });

 await check('fault-work-deployment-preview-invalidation-and-unknown-original',async page=>{
  await deployment(page);const prepare=page.getByTestId('prepare-deployment'),preview=page.getByRole('heading',{name:'输入快照 · ready',exact:true});
  await prepare.click();await preview.waitFor();
  const inspect=page.getByRole('button',{name:/^run\.py/});await inspect.waitFor();
  const directory=page.getByLabel('工作目录名',{exact:true});
  await exerciseFault(page,'c-abdcb7167c1a8b6ac5',async()=>{
   await directory.fill('new-explicit-directory');await preview.waitFor({state:'detached'});
   await hasCall(page,'task.deployment.draft',1);assert.equal(await directory.inputValue(),'new-explicit-directory');
  },'准备完成的原快照不会跟随新工作目录；修改保存为下一次部署的草稿。');
  await prepare.click();await preview.waitFor();await hasCall(page,'task.deployment.prepare',2);
  const execute=page.getByTestId('execute-deployment');
  await exerciseFault(page,'c-6955967bc349ad5377',async()=>{
   await execute.click();await hasCall(page,'task.execute',1);
   await exerciseFault(page,'c-c0e1f6e60ce33041d1',async()=>{
    await page.evaluate(()=>window.workDeployment.ack());
    await page.getByTestId('deployment-active-attempt').waitFor();
    await page.getByText(/原作业仍在运行或待核对/).waitFor();assert.equal(await execute.isDisabled(),true);
   },'本次提交回执标为 unknown，继续核对同一份原记录，不能再提交。');
  },'仅提交当前已准备、匹配输入收据的第二份快照。');
  const records=await trace(page),written=records.filter(c=>c.method==='task.execute');
  assert.equal(written.length,1);assert.equal(written[0].request.taskId,id);assert.equal(written[0].request.artifactId,'audit-prepared-2');assert.match(written[0].request.inputReceipt,/audit-prepared-2/);
 });

 await check('fault-work-consumer-target-cancel-preserves-unconfirmed',async page=>{
  await page.evaluate(id=>{
   const audit=window.workDeployment={calls:[],confirmed:0};
   const api={inspect:async request=>{audit.calls.push({method:'inspect',request});return {taskId:id,challengeId:'current-target-challenge',scope:{taskId:id,parameterRevision:1,deploymentRevision:2,scopeSha:'a'.repeat(64),configuredPython:'python',observedPython:'/fixture/env/bin/python',config:{projectId:'project',targetId:'env',gpu:0,maxSeconds:20,directoryName:'target',resources:{cpus:1,gpus:0,memory_mb:512}}},entries:[{name:'run.py',sha256:'b'.repeat(64),size:40,role:'driver'}]};},
    confirm:async request=>{audit.calls.push({method:'confirm',request});return {taskId:id,status:'cancelled'};}};
   return window.renderTest('ConsumerTargetReview',{taskId:id,revision:1,deploymentRevision:2,workerReady:true,api,onConfirmed:()=>audit.confirmed++});
  },id);
  await page.getByTestId('consumer-target-inspect').click();await page.getByText('/fixture/env/bin/python',{exact:true}).waitFor();
  const button=page.getByTestId('consumer-target-confirm');
  await exerciseFault(page,'c-03cb11eaf156b76a6c',async()=>{
   await button.click();await page.getByText('已取消；没有目标确认收据。',{exact:true}).waitFor();
   assert.equal(await button.count(),0);assert.equal(await page.evaluate(()=>window.workDeployment.confirmed),0);
  },'实际目标核对按钮将挑战 ID 交给隔离桥；返回取消后不展示目标确认收据。');
  assert.deepEqual(await trace(page),[{method:'inspect',request:{taskId:id}},{method:'confirm',request:{taskId:id,challengeId:'current-target-challenge'}}]);
 });
}
