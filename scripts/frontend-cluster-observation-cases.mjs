import assert from 'node:assert/strict';
import path from 'node:path';
import {captureState,captureTransition} from './fsm/capture.mjs';

const readCount=(page,target)=>page.evaluate(target=>window.__test.calls.filter(call=>call.method==='worker.request'&&call.data.target===target).length,target);

async function configureFixture(page){
 await page.clock.install();
 await page.evaluate(()=>{
  const f=window.__test;
  f.job={...f.run,id:'observed-run',name:'Observed cluster job',kind:'cluster-run',status:'unknown',cluster:{scheduler:'slurm'},cluster_id:'fixture-cluster',resources:{cpus:1},job_id:'31',snapshots:[],script:'# Synthetic fixture',scientific_validation:{status:'not_run'},cancellation:{status:'requested',signal_sent:true}};
  f.clusterList=[{...f.job,status:'succeeded'}];
  f.clusterReadVisible=true;
  Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>f.clusterReadVisible?'visible':'hidden'});
  f.responses={
   '/api/cluster-runs':()=>{if(f.clusterListFailure)throw Error('Synthetic observation failure');return f.clusterList;},
   '/api/cluster/observation':()=>f.holdClusterRead?new Promise((resolve,reject)=>{f.pendingClusterRead={resolve,reject};}):f.job,
   '/api/cluster/status':()=>f.job,
   '/api/cluster/log':()=>({text:'Synthetic identified log'}),
  };
 });
}

export async function frontendClusterObservationCases({check,out}){
 if(process.env.STUDIO_FSM_CAPTURE==='1')await check('fsm-ops-cluster-edit-confirm-and-submit',async page=>{
  await page.evaluate(()=>{
   const f=window.__test,gate=name=>new Promise(resolve=>f[name]=resolve);
   let initial=true;
   f.job={...f.run,id:'fixture-review',kind:'cluster-run',name:'示例集群草稿',cluster_id:'fixture-cluster',cluster:{scheduler:'slurm'},resources:{cpus:1},script:'# fixture snapshot',job_id:null,snapshots:[],scientific_validation:{status:'not_run'}};
   f.responses={
    '/api/cluster/observation':async()=>{if(initial){initial=false;await gate('initialRead');}return f.job;},
    '/api/cluster/submit':async()=>{await gate('submit');return f.job={...f.job,status:'queued',job_id:'42'};},
    '/api/cluster/status':async()=>{await gate('status');return f.job;},
    '/api/cluster/log':()=>{throw Error('fixture log unavailable');}
   };
   return window.renderTest('ClusterRunPage',{id:f.job.id,onAgent(){},onError(){}});
  });
  const edge=(from,to,button,action)=>captureTransition(page,{from,to,button,action}),wait=name=>page.waitForFunction(name=>!!window.__test[name],name),finish=name=>page.evaluate(name=>window.__test[name](),name);
  const edit=page.getByRole('checkbox',{name:'修改参数并创建新快照'}),submit=page.getByRole('button',{name:'审阅完成，提交到集群'});
  await wait('initialRead');
  await edge('ops.clusterRun.loading','ops.clusterRun','原记录读取成功',async()=>{await finish('initialRead');await edit.waitFor();});
  await edge('ops.clusterRun','ops.clusterRun.editor','修改参数并创建新快照',async()=>{await edit.check();await page.getByRole('button',{name:'保存修订并预览脚本'}).waitFor();});
  await edge('ops.clusterRun.editor','ops.clusterRun','取消勾选修改参数并创建新快照',async()=>{await edit.uncheck();await page.getByRole('button',{name:'保存修订并预览脚本'}).waitFor({state:'detached'});});
  await edge('ops.clusterRun','ops.clusterRun.submitConfirm','审阅完成，提交到集群',async()=>{await submit.click();await page.getByTestId('confirm-cluster-run-submit').waitFor();});
  await edge('ops.clusterRun.submitConfirm','ops.clusterRun.pending','提交作业',async()=>{await page.getByTestId('confirm-cluster-run-submit').click();await wait('submit');});
  await edge('ops.clusterRun.pending','ops.clusterRun','提交回执',async()=>{await finish('submit');await page.getByText('Job ID · 42',{exact:true}).waitFor();});
  await edge('ops.clusterRun','ops.clusterRun.inspect','核对作业与日志',async()=>{await page.getByRole('button',{name:'核对作业与日志'}).click();await wait('status');});
  await edge('ops.clusterRun.inspect','ops.clusterRun.logError','日志异常',async()=>{await finish('status');await page.getByRole('heading',{name:'日志连接暂不可用'}).waitFor();});
  assert.equal(await readCount(page,'/api/cluster/submit'),1);
 });
 await check('cluster-cancel-confirmation-preserves-original-job',async page=>{
  await configureFixture(page);
  await page.evaluate(()=>{
   const f=window.__test;
   f.responses['/api/cluster/cancel']=()=>f.job={...f.job,cancellation:{status:'unconfirmed',signal_sent:false}};
   return window.renderTest('ClusterRunPage',{id:f.job.id,onAgent(){},onError:error=>{throw error;}});
  });
  const review=page.getByTestId('cluster-review'),cancel=review.getByRole('button',{name:'取消已核实作业',exact:true});
  const dialog=page.getByRole('dialog',{name:'取消集群作业',exact:true}),confirm=page.getByTestId('confirm-cluster-run-cancel');
  await captureTransition(page,{from:'ops.clusterRun',to:'ops.clusterRun.cancelConfirm',button:'取消已核实作业',action:async()=>{await cancel.click();await dialog.getByText('Observed cluster job · fixture-cluster · 31',{exact:true}).waitFor();}});
  await captureTransition(page,{from:'ops.clusterRun.cancelConfirm',to:'ops.clusterRun',button:'取消',action:async()=>{await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});}});
  assert.equal(await readCount(page,'/api/cluster/cancel'),0);
  await cancel.click();await dialog.waitFor();
  await page.evaluate(()=>{window.__test.job={...window.__test.job,job_id:'45'};});await page.clock.runFor(11000);
  await review.getByText('Job ID · 45',{exact:true}).waitFor();
  await confirm.click();await dialog.waitFor({state:'detached'});assert.equal(await readCount(page,'/api/cluster/cancel'),0);
  await cancel.click();await dialog.getByText('Observed cluster job · fixture-cluster · 45',{exact:true}).waitFor();await confirm.click();
  await review.getByTestId('cluster-cancellation-receipt').getByText('原作业身份尚未核实，本次撤销命令未发出。',{exact:true}).waitFor();
  await captureState(page,'ops.clusterRun.cancelReceipt','核对后回执明示未发出撤销命令');
  assert.deepEqual(await page.evaluate(()=>window.__test.calls.filter(call=>call.data?.target==='/api/cluster/cancel').map(call=>call.data.data)),[{run_id:'observed-run'}]);
  assert.equal(await readCount(page,'/api/cluster/submit'),0);
 });

 await check('cluster-observation-terminal-stops-and-manual-logs',async page=>{
  await configureFixture(page);
  await page.evaluate(async()=>{
   return window.renderTest('ClusterRunPage',{id:window.__test.job.id,onAgent:()=>{},onError:error=>{throw error;}});
  });
  const panel=page.getByTestId('cluster-review');
  await panel.getByTestId('cluster-cancellation-receipt').waitFor();
  assert.equal(await readCount(page,'/api/cluster/observation'),1);
  await page.evaluate(()=>{window.__test.job={...window.__test.job,status:'cancelled'};});
  await page.clock.runFor(10100);
  assert.equal(await panel.locator('.page-heading .tag').innerText(),'cancelled');
  await page.clock.runFor(35000);
  assert.equal(await readCount(page,'/api/cluster/observation'),2);
  assert.equal(await readCount(page,'/api/cluster/status'),0);
  await panel.getByRole('button',{name:'核对作业与日志',exact:true}).press('Enter');
  await panel.getByText('Synthetic identified log',{exact:true}).waitFor();
  assert.equal(await readCount(page,'/api/cluster/status'),1);
  assert.equal(await readCount(page,'/api/cluster/log'),1);
  assert.equal(await readCount(page,'/api/cluster/cancel'),0);
 });

 await check('cluster-observation-monitor-keeps-discovery-and-pauses-hidden',async page=>{
  await configureFixture(page);
  await page.evaluate(()=>window.renderTest('ClusterPage',{worker:true,sourceId:'fixture-source',settings:window.__test.settings,onError:error=>{throw error;},onRefresh:()=>{},onAgent:()=>{},onRun:id=>{window.__test.openedCluster=id;},onAuthenticate:()=>{},onConnectCompute:()=>{},onTerminal:()=>{}}));
  await page.getByTestId('cluster-settings').waitFor();
  await page.clock.runFor(20000);
  assert.equal(await readCount(page,'/api/cluster-runs'),0);
  await page.locator('.cluster-page .settings-advanced summary').click();
  await page.getByRole('button',{name:'作业监视',exact:true}).click();
  const monitor=page.getByTestId('cluster-monitor'),observation=monitor.getByTestId('cluster-observation-status');
  await monitor.getByRole('button',{name:/^Observed cluster job/}).waitFor();
  await captureState(page,'ops.cluster.monitor','监视器显示具有原作业身份的已读取记录');
  await page.evaluate(()=>{const f=window.__test;f.clusterList=[...f.clusterList,{...f.job,id:'newly-submitted-run',name:'Newly observed job',status:'queued'}];});
  await page.clock.runFor(10100);
  const added=monitor.getByRole('button',{name:/^Newly observed job/});
  await added.click();
  assert.equal(await page.evaluate(()=>window.__test.openedCluster),'newly-submitted-run');
  const observedAt=await observation.locator('time').getAttribute('datetime');
  await page.evaluate(()=>{window.__test.clusterListFailure=true;});
  await page.clock.runFor(10100);
  assert.equal(await observation.getAttribute('data-stale'),'true');
  await captureState(page,'ops.cluster.monitorStale','最新读取失败，保留之前的记录和观测时间');
  assert.equal(await observation.locator('time').getAttribute('datetime'),observedAt);
  assert.equal(await added.count(),1);
  await page.screenshot({path:path.join(out,'cluster-monitor-retained-list.png')});
  await page.evaluate(()=>{const f=window.__test;f.clusterListFailure=false;f.clusterReadVisible=false;document.dispatchEvent(new Event('visibilitychange'));});
  const reads=await readCount(page,'/api/cluster-runs');
  await page.clock.runFor(45000);
  assert.equal(await readCount(page,'/api/cluster-runs'),reads);
  await page.evaluate(()=>{const f=window.__test;f.clusterReadVisible=true;document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForFunction(count=>window.__test.calls.filter(call=>call.method==='worker.request'&&call.data.target==='/api/cluster-runs').length>count,reads);
  await monitor.locator('[data-testid="cluster-observation-status"][data-stale="false"]').waitFor();
  assert.equal(await readCount(page,'/api/clusters'),1);
 });

 await check('cluster-observation-monitor-first-read-failure-can-sync-to-empty',async page=>{
  await configureFixture(page);
  await page.evaluate(()=>{
   const f=window.__test;
   f.responses['/api/cluster-runs']=()=>f.finishFirstRead?[]:new Promise((_,reject)=>{f.finishFirstRead=()=>reject(Error('Synthetic first-read failure'));});
   return window.renderTest('ClusterPage',{worker:true,sourceId:'fixture-source',settings:f.settings,
    onError:error=>{throw error;},onRefresh(){},onAgent(){},onRun(){},onAuthenticate(){},onConnectCompute(){},onTerminal(){}});
  });
  await page.locator('.cluster-page .settings-advanced summary').press('Enter');
  await page.getByRole('button',{name:'作业监视',exact:true}).press('Enter');
  const monitor=page.getByTestId('cluster-monitor');
  await monitor.locator('.aml-loading-state').getByRole('status').waitFor();
  await captureState(page,'ops.cluster.monitorReading','此监视器正在首次同步，尚无作业清单');
  await page.evaluate(()=>window.__test.finishFirstRead());
  const failure=monitor.locator('.aml-error-state');
  await failure.getByRole('alert').getByText('读取作业记录失败。',{exact:true}).waitFor();
  assert.equal(await monitor.locator('.aml-empty-state').count(),0);
  await failure.getByRole('button',{name:'同步记录',exact:true}).press('Enter');
  await monitor.locator('.aml-empty-state').getByRole('heading',{name:'尚无运行记录',exact:true}).waitFor();
  assert.equal(await readCount(page,'/api/cluster-runs'),2);
  assert.equal(await readCount(page,'/api/cluster/submit'),0);
 });

 await check('cluster-observation-native-app-preserves-original-restore-after-disconnect',async page=>{
  await configureFixture(page);
  await page.evaluate(()=>{
   const f=window.__test,standard=window.studio.invoke;
   const chat={id:'codex:restore-cluster',provider:'codex',threadId:'restore-cluster',name:'Synthetic original conversation',projectId:'project',taskId:'original-flow'};
   const task={id:chat.taskId,provider:chat.provider,threadId:chat.threadId,title:'Original flow',parameters:{},steps:[],artifacts:[{kind:'cluster-run',id:f.job.id}],deployment:{workerBinding:{distribution:'Ubuntu',root:'/original-fixture',port:8767}}};
   f.conversation=chat;f.task=task;
   f.clusterList=[f.job];
   localStorage.setItem('studio.conversation',chat.id);localStorage.setItem('studio.agent','false');
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.list')return [chat];
    if(method==='conversation.select'||method==='conversation.remember')return chat;
    if(method==='task.list')return [task];
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {model:'fixture-model',thread:{id:chat.threadId,turns:[{items:[{id:'fixture-history',type:'agentMessage',text:'Synthetic original history'}]}]}};
    if(method==='compute.connection.plan'){
     f.originalRestoreRequest=data;
     return {planId:'fixture-restore-plan',status:'review',scope:'task',intent:'standard',distributions:['Ubuntu'],target:{distribution:'Ubuntu',root:'/original-fixture',port:8767}};
    }
    if(method==='worker.status'||method==='worker.restore')return {status:f.offline?'disconnected':'connected',sourceId:'a'.repeat(64),serviceVersion:'current',checkedAt:1,taskId:task.id,conversationId:chat.id,...data};
    return standard(method,data);
   };
   return window.renderTest('App');
  });
  await page.getByText('Synthetic original history',{exact:true}).waitFor({state:'attached'});
  await page.locator('nav [data-testid="navigate-runs"]:visible').click();
  await page.locator('[data-job-key="cluster:observed-run"] .job-record-open').click();
  const review=page.getByTestId('cluster-review');
  await review.getByRole('heading',{name:'Observed cluster job',exact:true}).waitFor();
  await page.evaluate(()=>{window.__test.holdClusterRead=true;});
  await page.clock.runFor(10200);
  await page.waitForFunction(()=>window.__test.pendingClusterRead);
  await page.evaluate(()=>{window.__test.offline=true;});
  await page.clock.runFor(2800);
  const stale=review.getByTestId('cluster-observation-status');
  assert.equal(await stale.getAttribute('data-stale'),'true');
  await page.evaluate(()=>{window.__test.pendingClusterRead.reject(Error('needs_human_auth'));});
  const restore=page.getByRole('button',{name:'恢复原作业服务',exact:true});
  await restore.waitFor();
  await captureState(page,'ops.clusterRun.stale','失去原作业服务后保留最近状态，提供按原范围恢复入口');
  assert.equal(await review.getByRole('button',{name:'核对原作业连接',exact:true}).count(),0);
  await page.screenshot({path:path.join(out,'cluster-run-disconnected-retained.png')});
  await restore.click();
  await page.getByTestId('compute-connection-guide').waitFor();
  await captureState(page,'ops.wsl','正在复核原计算来源的 WSL 连接计划');
  await page.waitForFunction(()=>window.__test.originalRestoreRequest);
  assert.deepEqual(await page.evaluate(()=>window.__test.originalRestoreRequest),{taskId:'original-flow'});
  assert.equal(await readCount(page,'/api/cluster/submit'),0);
  assert.equal(await readCount(page,'/api/cluster/cancel'),0);
 });
}
