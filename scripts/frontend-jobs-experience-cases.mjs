import {captureState,captureTransition} from './fsm/capture.mjs';
// Natural job-list interaction using synthetic records; no worker or scheduler access.
import assert from 'node:assert/strict';
import {exerciseFault} from './fsm/fault-condition.mjs';
import path from 'node:path';
import {expectPaneLocation,outerScrollRoom,panePosition} from './fixtures/pane-navigation.mjs';
export async function frontendJobsExperienceCases({check,out}){
 async function show(page,{narrow=false,missing=false}={}){await page.evaluate(async({narrow,missing})=>{
  const {default:JobsPage}=await import('/frontend/features/runs/JobsPage.tsx'),now=Date.now()/1000,planning=Array.from({length:7},(_,i)=>({id:'planning-'+i,name:'Planning flow '+(i+1),parameters:{engine:'pydyn.md'}}));
  document.getElementById('root').style.cssText='height:100vh;overflow:auto;background:var(--bg);color:var(--text);'+(narrow?'width:350px;margin:auto;':'width:100%;');if(narrow)document.documentElement.style.setProperty('--ui-min-font','18px');
  const f=window.__jobsFixture={actions:[],props:{local:[{id:'local-running',name:'Older local run',project_id:'other',status:'running',engine:'pydyn.md',created_at:now-60*86400},{id:'local-done',name:'Completed local run',project_id:'current',status:'succeeded',engine:'pydyn.md',created_at:now}],cluster:missing?[]:[{id:'cluster-queued',name:'Queued cluster run',project_id:'current',status:'queued',engine:'gpumd.md',created_at:now},{id:'cluster-unknown',name:'Unconfirmed cluster run',project_id:'current',status:'unknown',engine:'gpumd.md',created_at:now}],observations:{local:{at:now,loaded:true,stale:false},cluster:{at:missing?null:now,loaded:!missing,stale:!missing}},projects:[{id:'current',name:'Current project'},{id:'other',name:'Other project'}],projectId:'current',tasks:planning,conversations:planning.map(task=>({id:'conversation-'+task.id,taskId:task.id})),worker:true,busy:false,onRefresh:()=>f.actions.push('refresh'),onOpen:job=>f.actions.push(['open',job.key]),onConversation:conversation=>f.actions.push(['conversation',conversation.id])}};
  window.testRoot.render(window.React.createElement(JobsPage,f.props));
 },{narrow,missing});await page.getByTestId('jobs-page').waitFor();}
 const noActions=async page=>assert.deepEqual(await page.evaluate(()=>window.__jobsFixture.actions),[]);
 await check('fault-app-unknown-job-filter',async page=>{
  await show(page);const card=page.getByTestId('jobs-overview-unknown'),query=page.getByLabel('搜索任务',{exact:true});
  await query.fill('cluster');
  const verify=async(expected,on)=>{assert.equal(await card.getAttribute('aria-pressed'),String(on));assert.equal(await page.getByLabel('任务状态筛选',{exact:true}).inputValue(),expected);assert.equal(await query.inputValue(),'cluster');await noActions(page);};
  for(const [id,expected,on] of [['c-16038d7028a686d64f','unknown',true],['c-f100d64310f3c8fa4e','all',false],['c-e51f693402aac6d165','unknown',true]]){
   if(id==='c-e51f693402aac6d165')await page.getByTestId('jobs-overview-running').click();
   await exerciseFault(page,id,async()=>{await card.click();await verify(expected,on);});
  }
 });
 await check('experience-jobs-secondary-filters-are-keyboard-accessible',async page=>{
  await show(page,{narrow:true});
  const more=page.locator('.jobs-more-filters>summary'),time=page.getByLabel('任务时间筛选',{exact:true});
  assert.equal(await time.isVisible(),false);
  await more.focus();await page.keyboard.press('Enter');assert.equal(await time.isVisible(),true);
  await page.keyboard.press('Tab');assert(await time.evaluate(node=>node===document.activeElement));
  await time.selectOption('7');await more.focus();await page.keyboard.press('Space');
  assert.equal(await time.isVisible(),false);assert.match(await page.getByTestId('jobs-filter-summary').innerText(),/最近七天/);
  await page.getByLabel('搜索任务',{exact:true}).fill('no matching record');
  assert.equal(await page.getByRole('button',{name:/清除筛选/}).count(),1);
  await page.getByRole('button',{name:/清除筛选/}).click();assert.equal(await page.locator('.job-record').count(),4);await noActions(page);
 });
 await check('experience-round2-jobs-global-count-preserves-other-filters',async page=>{
  await show(page);await page.getByLabel('计算位置筛选',{exact:true}).selectOption('cluster');await page.locator('.jobs-more-filters>summary').click();await page.getByLabel('任务时间筛选',{exact:true}).selectOption('1');assert.equal(await page.getByLabel('任务项目筛选',{exact:true}).count(),0);await page.getByLabel('搜索任务',{exact:true}).fill('not-found');await page.getByTestId('jobs-empty').getByText('没有匹配的运行记录',{exact:true}).waitFor();
  await captureTransition(page,{from:'app.runs',to:'app.runs.status',button:'运行中',action:async()=>{
    await page.getByTestId('jobs-overview-running').click();await page.getByTestId('jobs-overview-running').and(page.locator('[aria-pressed=true]')).waitFor();
  }});assert.equal(await page.locator('.job-record').count(),0);for(const [label,value] of [['计算位置筛选','cluster'],['任务时间筛选','1']])assert.equal(await page.getByLabel(label,{exact:true}).inputValue(),value);assert.equal(await page.getByLabel('搜索任务',{exact:true}).inputValue(),'not-found');assert.equal(await page.getByLabel('任务状态筛选',{exact:true}).inputValue(),'running');assert.equal(await page.getByTestId('jobs-overview-running').getAttribute('aria-pressed'),'true');await page.screenshot({path:path.join(out,'round2-jobs-global-running.png'),fullPage:true});
  await captureTransition(page,{from:'app.runs.status',to:'app.runs',button:'运行中',action:async()=>{
    await page.getByTestId('jobs-overview-running').press('Space');await page.getByTestId('jobs-overview-running').and(page.locator('[aria-pressed=false]')).waitFor();
  }});
  assert.equal(await page.getByTestId('jobs-overview-running').getAttribute('aria-pressed'),'false');
  assert.equal(await page.getByLabel('任务状态筛选',{exact:true}).inputValue(),'all');
  assert.equal(await page.getByLabel('搜索任务',{exact:true}).inputValue(),'not-found');await noActions(page);
 });
 await check('experience-round2-jobs-seven-plans-expand-and-focus',async page=>{
  await show(page);
  const overview=page.getByTestId('jobs-overview-planning'),details=page.locator('#planning-overview'),summary='#planning-overview>summary';
  const pane='.workspace-content';
  await page.locator('#root').evaluate(node=>{
   node.classList.add('workspace-content');node.style.maxHeight='380px';node.style.marginTop='120px';
   // A clipping wrapper between the summary and the actual scroll pane.
   node.querySelector('.jobs-planning').style.overflowX='auto';
  });
  assert.equal(await details.evaluate(node=>node.open),false);
  await captureTransition(page,{from:'app.runs',to:'app.runs.planning',button:'正在规划',action:async()=>{
   await outerScrollRoom(page,80);
   await overview.evaluate(node=>node.focus({preventScroll:true}));
   const before=await panePosition(page,pane);
   await page.keyboard.press('Enter');
   assert.equal(await details.evaluate(node=>node.open),true);
   await expectPaneLocation(page,pane,before,summary);
   assert(await page.locator(summary).evaluate(node=>{
    const pane=node.closest('.workspace-content');
    return Math.abs(node.getBoundingClientRect().top-pane.getBoundingClientRect().top-pane.clientTop-12)<=2
     ||pane.scrollHeight-pane.clientHeight-pane.scrollTop<=1;
   }),'planning summary keeps start alignment and its CSS scroll margin');
   await outerScrollRoom(page,null);
  }});
  assert.equal(await page.locator('.planning-cards>button').count(),7);
  assert.equal(await page.locator(summary).evaluate(node=>node===document.activeElement),true);
  const bounds=await page.locator(summary).boundingBox(),viewportHeight=await page.evaluate(()=>window.innerHeight);
  assert(bounds.y>=0&&bounds.y+bounds.height<=viewportHeight,JSON.stringify({bounds,viewportHeight}));
  assert(await page.evaluate(()=>{const root=document.getElementById('root');return root.scrollTop>0||root.scrollHeight<=root.clientHeight;}));
  await page.screenshot({path:path.join(out,'round2-jobs-planning-expanded.png'),fullPage:true});
  await captureTransition(page,{from:'app.runs.planning',to:'app.runs',button:'规划中的计算流程',action:async()=>{
   await page.keyboard.press('Enter');await page.waitForFunction(()=>!document.getElementById('planning-overview').open);
  }});
  await overview.click();await page.getByRole('button',{name:'Planning flow 7 pydyn.md · 待完善',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.__jobsFixture.actions),[['conversation','conversation-planning-6']]);
 });
 await check('experience-round2-jobs-narrow-large-text-reset-and-source-status',async page=>{
  await show(page,{narrow:true});await page.getByLabel('搜索任务',{exact:true}).fill('long-search-without-a-match-'.repeat(5));await page.getByTestId('jobs-empty').waitFor();await page.getByRole('button',{name:'清除筛选，查看全部记录',exact:true}).click();assert.equal(await page.locator('.job-record').count(),4);assert.equal(await page.getByLabel('搜索任务',{exact:true}).inputValue(),'');await page.getByTestId('jobs-overview-unknown').click();assert.equal(await page.locator('.job-record').count(),1);await page.getByText('上次记录 · 请核对原作业',{exact:true}).waitFor();const overflow=await page.evaluate(()=>{const root=document.getElementById('root');return {width:root.clientWidth,content:root.scrollWidth,page:document.querySelector('.jobs-page').getBoundingClientRect().width};});assert(overflow.content<=overflow.width+1,JSON.stringify(overflow));await page.getByTestId('jobs-filter-summary').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,'round2-jobs-narrow-filters.png'),fullPage:true});await noActions(page);
  await show(page,{missing:true});await page.getByLabel('计算位置筛选',{exact:true}).selectOption('cluster');await page.getByTestId('jobs-empty').getByText('记录尚未读取完整',{exact:true}).waitFor();assert.match(await page.getByTestId('jobs-overview-running').innerText(),/—/);await noActions(page);
 });
}
