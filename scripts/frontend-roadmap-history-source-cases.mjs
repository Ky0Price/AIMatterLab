import assert from 'node:assert/strict';

// Register with frontend-regression's check() from the owning integration. Only the
// renderer transport is controlled; Disclosure, focus, and the panel are real.
export async function frontendRoadmapHistorySourceCases({check}){
 for(const connected of [true,false])await check(connected?'roadmap-original-history-exact-hosted-focus-with-same-source-foreground-and-revocation':'roadmap-original-history-no-foreground-exact-focus-and-revocation',async page=>{
  await page.evaluate(async connected=>{
   const {default:Panel}=await import('/frontend/features/workflows/RoadmapExecutionPanel.tsx');
   const {setLanguage}=await import('/frontend/ui/i18n.ts');setLanguage('zh-CN');
   const taskId='original-task',sourceId='a'.repeat(64),runId='same-run',stepId='same-node';
   const hosted={id:'d'.repeat(64),snapshot_sha256:'e'.repeat(64),task_id:taskId,status:'passed',confirmed_at:1,goals:[],directory:'/private/actual-hosted',
    history_origin:{sourceId,kind:'cluster',generation:'lease-A'},nodes:{[stepId]:{status:'passed',run_id:runId,job_id:'hosted-job'}}};
   // The foreground can see the same source, execution and run, without the hosted generation.
   const foreground={...hosted,directory:'/private/foreground-copy',history_origin:{sourceId,kind:'cluster'},nodes:{[stepId]:{status:'passed',run_id:runId,job_id:'foreground-job'}}};
   const calls=[],read=Promise.withResolvers(),lateList=Promise.withResolvers();let phase='valid',opened;
   const focus={task_id:taskId,execution_id:hosted.id,step_id:stepId,source_id:sourceId,source_generation:'lease-A',roadmap:true,snapshot_sha256:hosted.snapshot_sha256,run_id:runId,nonce:'exact'};
   const expected={taskId,executionId:hosted.id,snapshotSha256:hosted.snapshot_sha256,stepId,runId,origin:{sourceId,generation:'lease-A'}};
   window.studio.invoke=async(method,data)=>{
    calls.push({method,data});
    if(method==='task.roadmap.list'){
     if(!data.focus)return {rows:[connected?foreground:hosted],unavailable:false};
     if(phase==='waiting'&&data.focus.origin.generation==='lease-stale')return {rows:[hosted],unavailable:false};
     const {origin,...identity}=data.focus,{origin:selected,...want}=expected;
     if(data.taskId!==taskId||Object.keys(want).some(key=>identity[key]!==want[key])||origin.sourceId!==selected.sourceId||origin.generation!==selected.generation||phase==='revoked')throw Error('private scope error');
     return phase==='waiting'?lateList.promise:{rows:[hosted],unavailable:false};
    }
    if(connected&&method==='task.deployment.context'&&phase==='valid'&&data.taskId===taskId)return {taskId,clusters:[]};
    if(method==='task.roadmap.snapshot')return read.promise;
    throw Error('Unexpected setup or write: '+method);
   };
   const mount=(historyScope,historyFocus=focus)=>window.renderWithProviders(window.React.createElement(Panel,{taskId,revision:'r1',connected,configured:connected,cluster:true,defaultEnvironment:'fixture',disabled:connected,
    nodes:[],environments:[],historyScope,historyFocus,onRun:request=>{opened=request;}}));
   window.originalRoadmapCase={calls,expected,get opened(){return opened;},ordinary(){mount('lease-A',null);},focus(){mount('lease-A');},
    hold(){phase='waiting';},stale(){mount('lease-A',{...focus,source_generation:'lease-stale',nonce:'stale'});},
    revoke(){phase='revoked';mount('lease-B');},
    late(){lateList.resolve({rows:[hosted],unavailable:false});read.resolve({snapshot_sha256:hosted.snapshot_sha256,snapshot:{task_id:taskId,original_request:'private late snapshot',target:{environment_id:'fixture'},initial:{},steps:[],goals:[]}});}};
   window.originalRoadmapCase.ordinary();
  },connected);
  const panel=page.getByTestId('roadmap-execution');
  await panel.locator(':scope > summary').click();
  await panel.getByRole('button',{name:connected?'foreground-job':'hosted-job',exact:true}).waitFor();
  await page.evaluate(()=>window.originalRoadmapCase.focus());
  await page.waitForFunction(()=>document.activeElement?.matches('[data-testid="roadmap-step-receipt-same-node"][data-focused="true"]'));
  const exact=panel.locator('[data-execution-id][data-focused="true"]');
  assert.equal(await exact.getAttribute('data-execution-id'),'d'.repeat(64));
  assert.equal(await panel.getByRole('button',{name:'刷新回执',exact:true}).isEnabled(),true);
  assert.equal(await panel.getByTestId('roadmap-preview').isDisabled(),true);
  assert.equal(await panel.locator('[data-execution-id]').count(),1);
  assert.equal(await panel.getByRole('button',{name:'foreground-job',exact:true}).count(),0);
  const focus=await page.evaluate(()=>window.originalRoadmapCase.expected);
  await exact.getByRole('button',{name:'hosted-job',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.originalRoadmapCase.opened),{...focus,origin:{...focus.origin,kind:'cluster'}});
  await page.evaluate(()=>window.originalRoadmapCase.hold());
  await panel.getByRole('button',{name:'刷新回执',exact:true}).click();
  await page.waitForFunction(()=>window.originalRoadmapCase.calls.filter(call=>call.method==='task.roadmap.list').length===3);
  await exact.getByText('查看已冻结快照',{exact:true}).click();
  await page.waitForFunction(()=>window.originalRoadmapCase.calls.some(call=>call.method==='task.roadmap.snapshot'));
  await page.evaluate(()=>window.originalRoadmapCase.stale());
  await panel.getByRole('alert').waitFor();
  await exact.waitFor({state:'detached'});
  await page.evaluate(()=>window.originalRoadmapCase.revoke());
  await page.waitForFunction(()=>window.originalRoadmapCase.calls.filter(call=>call.method==='task.roadmap.list').length===5);
  await panel.getByRole('alert').waitFor();
  await page.evaluate(async()=>{window.originalRoadmapCase.late();await new Promise(requestAnimationFrame);});
  assert.equal(await panel.locator('[data-execution-id]').count(),0);
  assert.doesNotMatch(await panel.innerText(),/private|hosted-job|foreground-job|same-run/);
  const focusedList={method:'task.roadmap.list',data:{taskId:focus.taskId,history:true,focus}};
  assert.deepEqual(await page.evaluate(()=>window.originalRoadmapCase.calls),[
   ...(connected?[{method:'task.deployment.context',data:{taskId:focus.taskId}}]:[]),
   {method:'task.roadmap.list',data:{taskId:focus.taskId,history:true}},focusedList,focusedList,
   {method:'task.roadmap.snapshot',data:{taskId:focus.taskId,executionId:focus.executionId,snapshotSha256:focus.snapshotSha256,...focus.origin}},
   {method:'task.roadmap.list',data:{...focusedList.data,focus:{...focus,origin:{...focus.origin,generation:'lease-stale'}}}},focusedList,
  ]);
 });
}
