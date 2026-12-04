// Isolated browser renderer checks. No real worker/provider/SSH or science jobs.
import assert from 'node:assert/strict';
import path from 'node:path';
import {rendererRegression} from './fixtures/headless-renderer-regression.mjs';

const out=path.resolve(process.env.STUDIO_SHELL_OUTPUT||'.studio/v0182/round2/agent-b/frontend-final2');
const {check,finish,report}=await rendererRegression({
 out,
 scope:'Synthetic renderer software only; fixture IPC, no model turn, real worker, SSH or scientific execution.',
 workspace:true
});

async function seeded(page,{legacy=false,large=false,longTitles=false}={}){
 await page.evaluate(({legacy,large,longTitles})=>{
  if(legacy){localStorage.setItem('studio.bottom','190');window.__test.settings.agentLayout='center';}
  if(large)Object.assign(window.__test.settings,{fontSize:24,minimumFontSize:18,theme:'light'});
  const test=window.__test,now=Date.now()/1000;
  test.run={...test.run,status:'queued',created_at:now};
  test.cluster={...test.run,id:'run',kind:'cluster-run',name:'Remote NEB',status:'unknown',job_id:'1001',cluster_id:'cluster',cluster:{scheduler:'lsf'},resources:{gpus:1},snapshots:[]};
  test.conversations=[{id:'codex:thread',provider:'codex',threadId:'thread',name:'Current NEB workflow',projectId:'project',taskId:'flow',updatedAt:1},...['Saved MD','Training data','Analysis'].map((name,index)=>({id:'codex:other'+index,provider:'codex',threadId:'other'+index,name,projectId:null,taskId:null,updatedAt:index+2}))];
  if(longTitles){test.project.name='Long project name '.repeat(15)+'END';test.conversations[0].name='Long conversation title '.repeat(20)+'END';}
  test.task={id:'flow',name:'Fixture conversation workflow',provider:'codex',threadId:'thread',workflowVersion:1,parameterRevision:1,updatedAt:1,parameters:{temperature:300},steps:[{id:'science',title:'Temperature settings',fields:[{key:'temperature',label:'Temperature',type:'number',required:true,unit:'K'}]}],artifacts:[{id:'run',kind:'cluster-run',name:'Remote NEB',engine:'gpumd.neb'}],review:{status:'not_run'}};
 },{legacy,large,longTitles});
 await page.evaluate(()=>window.renderTest('App'));
 await page.getByTestId('new-conversation').waitFor();
}
async function connect(page){await page.evaluate(()=>window.studio.invoke('worker.connect'));await page.waitForFunction(()=>window.__test.calls.some(call=>call.method==='worker.request'&&call.data.target==='/api/cluster-runs'));}
async function openToolsThroughSkills(page){
 await page.locator('.primary-navigation').getByTestId('navigate-tools').click();
 const directory=page.getByTestId('tools-directory');
 const resources=directory.getByTestId('tool-directory-resources');
 await resources.waitFor();
 assert.equal(await resources.getAttribute('open'),null);
 await resources.locator('summary').click();
 await resources.getByRole('button',{name:'技能库',exact:true}).click();
 await page.getByTestId('skills-workbench').waitFor();
 await page.locator('.skill-navigation').getByRole('button',{name:'工具关系图',exact:true}).waitFor();
 await page.locator('.primary-navigation').getByTestId('navigate-tools').click();
 await directory.waitFor();
}
async function noWrites(page){assert.equal(await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='task.execute'||call.method==='agent.rpc'&&call.data.method==='turn/start'||call.method==='worker.request'&&call.data.method!=='GET'&&!['/api/run/status','/api/cluster/status','/api/run/log','/api/cluster/log'].includes(call.data.target)).length),0);}
try{
  await check('workflow-file-receipt-and-manual-parameter-display-in-their-fields',async page=>{
   await page.evaluate(async()=>{
    const test=window.__test;
    test.pickedFile='/fixture/inputs/import-checked/model-new.xyz';
    test.task={id:'flow',provider:'codex',threadId:'thread',name:'Prepared input sources',workflowVersion:2,parameterRevision:1,updatedAt:1,
     authoring:{inputRoot:'/fixture/inputs',projectId:'project'},artifacts:[],parameters:{engine:'gpumd.md',files:['/fixture/inputs/nep.txt','/fixture/inputs/run.in'],potential_file:'/fixture/inputs/nep.txt',control_file:'/fixture/inputs/run.in',structure_file:null,temperature:null},
     missingFields:['structure_file','temperature'],steps:[{id:'md',title:'Fixture MD settings',fields:[{key:'potential_file',label:'Potential',type:'file',required:true},{key:'control_file',label:'Control',type:'file',required:true},{key:'structure_file',label:'Structure',type:'file',required:true},{key:'temperature',label:'Temperature',type:'number',unit:'K',required:true}]}]};
    await window.renderTest('AgentTaskPage',{task:test.task,worker:true,environments:[],theme:'dark',importAsset:args=>window.studio.invoke('task.pygas.importAsset',args),onError:e=>{throw e;},onRefresh:async()=>{},onAgent:()=>{},onReview:()=>{},onRun:()=>{},onCluster:()=>{},onSetup:()=>{},onReplace:()=>{}});
   });
   await page.locator('.visual-step-heading').filter({hasText:'Fixture MD settings'}).click();
   assert.equal(await page.locator('[data-field="potential_file"] strong').textContent(),'nep.txt');
   assert.equal(await page.locator('[data-field="control_file"] strong').textContent(),'run.in');
   await page.locator('[data-field="structure_file"] button').filter({hasText:'选择文件'}).click();
   await page.locator('[data-field="structure_file"] strong').waitFor();
   assert.equal(await page.locator('[data-field="structure_file"] strong').textContent(),'model-new.xyz');
   await page.locator('[data-field="temperature"] input').fill('310');
   await page.waitForFunction(()=>window.__test.task.parameters.temperature===310);
   assert.equal(await page.locator('[data-field="temperature"] input').inputValue(),'310');
   const calls=await page.evaluate(()=>window.__test.calls);
   assert(calls.some(call=>call.method==='task.pygas.importAsset'&&call.data.taskId==='flow'));
   assert(calls.some(call=>call.method==='task.edit'&&call.data.changes.structure_file==='/fixture/inputs/import-checked/model-new.xyz'));
   assert(!calls.some(call=>call.method==='file.choose'||call.method==='task.execute'));
  });
 await check('startup-deferred-first-records-never-display-live-zero',async page=>{
  await seeded(page);await page.evaluate(()=>{window.__pendingLocal=[];window.__pendingCluster=[];window.__test.responses={'/api/runs':()=>new Promise(resolve=>window.__pendingLocal.push(resolve)),'/api/cluster-runs':()=>new Promise(resolve=>window.__pendingCluster.push(resolve))};});
  await connect(page);await page.waitForFunction(()=>window.__pendingLocal.length>0&&window.__pendingCluster.length>0);await page.waitForTimeout(60);
  assert.equal((await page.getByTestId('navigate-runs').innerText()).includes('0'),false);
  await page.evaluate(()=>window.__pendingLocal.forEach(resolve=>resolve([window.__test.run])));await page.waitForTimeout(60);assert.equal((await page.getByTestId('navigate-runs').innerText()).includes('0'),false);
  await page.evaluate(()=>window.__pendingCluster.forEach(resolve=>resolve([window.__test.cluster])));await page.waitForTimeout(80);
  await page.getByTestId('navigate-runs').click();assert.equal(await page.locator('.job-record').count(),2);assert.equal(await page.getByTestId('job-observation-local').locator('strong').textContent(),'本地');assert.match(await page.getByTestId('job-observation-local').textContent(),/已读取记录/);assert.match(await page.getByTestId('job-observation-cluster').textContent(),/已读取记录/);await noWrites(page);
 });
 await check('primary-navigation-history-search-new-chat-direct-focus',async page=>{
  await seeded(page);
  const primary=page.getByRole('navigation',{name:'工作台导航'}).locator('.primary-navigation');
  assert.deepEqual(await primary.getByRole('button').allTextContents(),['工作区','运行记录','工具与资源','计算资源']);
  assert.equal(await page.getByTestId('bottom-panel').evaluate(element=>element.classList.contains('is-collapsed')),true);
  const sidebar=await page.getByTestId('conversation-sidebar').boundingBox();assert(sidebar.height>350);
  await page.getByLabel('搜索会话',{exact:true}).fill('NEB');assert.equal(await page.locator('.conversation-item').count(),1);
  await page.locator('.conversation-item').click();await page.getByTestId('agent-task-page').waitFor();
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='conversation.select').at(-1).data.id),'codex:thread');
  await page.getByTestId('new-conversation').click();await page.waitForFunction(()=>document.activeElement===document.querySelector('.agent-panel .composer textarea'));
  await openToolsThroughSkills(page);assert.equal(await page.locator('.tool-directory-group').count(),3);
  assert.deepEqual(await page.locator('[data-testid^="open-tool-"]').evaluateAll(nodes=>nodes.map(node=>node.dataset.testid.slice('open-tool-'.length))),
   ['md','magus','pygas','training','hamiltonian','activelearning','assets','viewer','queue']);
  await page.getByTestId('open-tool-md').click();await page.locator('.tool-page').waitFor();await noWrites(page);
  await page.screenshot({path:path.join(out,'navigation-default.png')});
 });
 await check('legacy-layout-and-persistent-task-agent-terminal-across-navigation-and-resize',async page=>{
  await seeded(page,{legacy:true});await connect(page);await page.locator('.conversation-item').filter({hasText:'Current NEB'}).click();await page.getByTestId('agent-task-page').waitFor();
  await page.getByTestId('workflow-key-parameters').getByRole('button').filter({hasText:'Temperature'}).click();
  await page.evaluate(()=>{window.__test.deferEdit=true;window.__taskNode=document.querySelector('[data-testid="agent-task-page"]');window.__agentNode=document.querySelector('.agent-panel');});
  await page.locator('[data-field="temperature"] input').fill('350');await page.getByLabel('搜索流程参数').fill('Temperature');
  await page.locator('.agent-panel .composer textarea').fill('Keep this unsent draft');
  await page.getByRole('button',{name:'本地终端',exact:true}).click();
  const terminalHost=page.locator('.terminal-holder .shared-terminal-host');
  await terminalHost.waitFor();
  await page.waitForFunction(()=>window.__test.calls.some(call=>call.method==='sharedTerminal.read'&&call.data.sessionId==='fixture-terminal'));
  await terminalHost.evaluate(node=>window.__terminalNode=node);
  await openToolsThroughSkills(page);await page.getByTestId('open-tool-assets').click();await page.locator('.tool-page').waitFor();
  await page.keyboard.press('Control+k');
  await page.getByRole('textbox',{name:'搜索页面、引擎或任务…',exact:true}).fill('home');
  await page.locator('.command-list').getByRole('button',{name:'工作区',exact:true}).click();
  await page.getByRole('heading',{name:'计算工作区',exact:true}).waitFor();await page.locator('.conversation-item').filter({hasText:'Current NEB'}).click();await page.getByTestId('agent-task-page').waitFor();
  await page.getByTestId('navigate-runs').click();await page.getByTestId('jobs-page').waitFor();
  await page.getByTestId('navigate-home').click();await page.getByRole('heading',{name:'计算工作区',exact:true}).waitFor();await page.locator('.conversation-item').filter({hasText:'Current NEB'}).click();await page.getByTestId('agent-task-page').waitFor();
  await page.setViewportSize({width:660,height:760});await page.getByTestId('show-agent').click();assert.equal(await page.locator('.agent-panel .composer textarea').inputValue(),'Keep this unsent draft');
  await page.getByTestId('show-workspace').click();await page.getByTestId('agent-task-page').waitFor();
  assert.equal(await page.getByLabel('搜索流程参数').inputValue(),'Temperature');assert.equal(await page.locator('[data-field="temperature"] input').inputValue(),'350');
  assert.equal(await page.evaluate(()=>window.__taskNode===document.querySelector('[data-testid="agent-task-page"]')&&window.__agentNode===document.querySelector('.agent-panel')&&window.__terminalNode===document.querySelector('.terminal-holder .shared-terminal-host')),true);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('studio.pending.flow')).temperature.value),350);
  assert.equal(await page.evaluate(()=>window.__test.settings.agentLayout),'center');assert.equal(await page.getByTestId('bottom-panel').evaluate(element=>element.classList.contains('is-collapsed')),false);
  await page.getByTestId('toggle-bottom-panel').click();await page.getByTestId('toggle-bottom-panel').click();
  assert.equal(await terminalHost.evaluate(node=>node===window.__terminalNode),true);
  assert.deepEqual(await page.evaluate(()=>window.__test.calls.filter(call=>['sharedTerminal.open','sharedTerminal.close'].includes(call.method)).map(call=>call.method)),['sharedTerminal.open']);
  await noWrites(page);
  await page.screenshot({path:path.join(out,'narrow-persistent-workflow.png')});
 });
 await check('unified-real-route-records-filter-and-exact-conversation-return',async page=>{
  await seeded(page);await connect(page);await page.getByTestId('navigate-runs').click();await page.locator('[data-job-key="cluster:run"]').waitFor();
  assert.equal(await page.locator('.job-record').count(),2);assert.equal(await page.locator('[data-job-key="local:run"] .aml-status-badge').textContent(),'排队中');
  await page.getByLabel('计算位置筛选').selectOption('cluster');await page.getByLabel('任务状态筛选').selectOption('unknown');await page.locator('.jobs-more-filters>summary').click();await page.getByLabel('任务时间筛选').selectOption('7');await page.getByLabel('搜索任务',{exact:true}).fill('1001');assert.equal(await page.locator('.job-record').count(),1);
  await page.getByRole('button',{name:'返回会话 · Current NEB workflow'}).click();await page.getByTestId('agent-task-page').waitFor();assert.equal(await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='conversation.select').at(-1).data.id),'codex:thread');
  assert.equal(await page.evaluate(()=>window.__test.cluster.status),'unknown');await noWrites(page);
 });
 await check('source-failure-keeps-independent-record-status-and-read-time',async page=>{
  await page.evaluate(()=>{const fixture=window.__test;fixture.readTime=Date.now();Date.now=()=>fixture.readTime;});
  await seeded(page);await connect(page);await page.getByTestId('navigate-runs').click();await page.locator('[data-job-key="cluster:run"]').waitFor();
  const sync=page.getByRole('button',{name:'同步记录',exact:true});
  const refreshAt=async source=>{
   const timestamp=await page.evaluate(target=>{
    window.__test.failedSources=[target];
    window.__test.readTime+=10000;
    return '记录读取时间 · '+new Date(window.__test.readTime).toLocaleString();
   },source);
   await sync.click();
   await page.waitForFunction(expected=>document.querySelector('[data-testid="job-observation-local"] small')?.textContent===expected,timestamp);
   return timestamp;
  };
  const before=await refreshAt('/api/environments');
  assert.equal(await page.locator('[data-job-key="local:run"] .aml-status-badge').textContent(),'排队中');
  assert.equal(await page.getByTestId('job-observation-local').evaluate(element=>element.classList.contains('stale')),false);
  assert.equal(await page.getByTestId('job-observation-cluster').locator('small').textContent(),before);
  assert.match(await page.getByTestId('manual-refresh-feedback').textContent(),/部分记录未刷新/);
  await refreshAt('/api/cluster-runs');
  await page.waitForFunction(()=>document.querySelector('[data-testid="job-observation-cluster"]').classList.contains('stale'));
  assert.equal(await page.locator('.job-record').count(),2);
  assert.equal(await page.locator('[data-job-key="cluster:run"] .aml-status-badge').textContent(),'状态未知');
  assert.equal(await page.getByTestId('job-observation-cluster').locator('small').textContent(),before);
  await noWrites(page);await page.screenshot({path:path.join(out,'jobs-partial-offline.png')});
 });
 await check('failed-read-sources-pause-after-three-and-explicit-sync-recovers',async page=>{
  await page.evaluate(()=>{const interval=window.setInterval,wall=Date.now(),start=performance.now();Date.now=()=>wall+Math.floor((performance.now()-start)*1000);window.setInterval=(fn,ms,...args)=>interval(fn,ms===2500||ms===5000?50:ms,...args);});
  await seeded(page);await connect(page);await page.getByTestId('navigate-runs').click();await page.locator('[data-job-key="cluster:run"]').waitFor();
  await page.evaluate(()=>{window.__test.failedSources=['/api/environments','/api/cluster-runs','/api/gpu'];window.__test.countsBefore=Object.fromEntries(['/api/environments','/api/cluster-runs','/api/gpu'].map(target=>[target,window.__test.calls.filter(call=>call.method==='worker.request'&&call.data.target===target).length]));});
  await page.waitForFunction(()=>document.querySelector('[data-testid="job-observation-cluster"]').textContent.includes('自动同步已暂停'));
  await page.waitForFunction(()=>window.__test.calls.filter(call=>call.method==='worker.request'&&call.data.target==='/api/gpu').length-window.__test.countsBefore['/api/gpu']===3);
  const counts=await page.evaluate(()=>Object.fromEntries(Object.keys(window.__test.countsBefore).map(target=>[target,window.__test.calls.filter(call=>call.method==='worker.request'&&call.data.target===target).length-window.__test.countsBefore[target]])));assert.deepEqual(counts,{'/api/environments':3,'/api/cluster-runs':3,'/api/gpu':3});
  const localBefore=await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='worker.request'&&call.data.target==='/api/runs').length);await page.waitForTimeout(180);
  assert.deepEqual(await page.evaluate(()=>Object.fromEntries(Object.keys(window.__test.countsBefore).map(target=>[target,window.__test.calls.filter(call=>call.method==='worker.request'&&call.data.target===target).length-window.__test.countsBefore[target]]))),counts);
  assert(await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='worker.request'&&call.data.target==='/api/runs').length)>localBefore);
  assert.equal(await page.getByTestId('job-observation-local').evaluate(element=>element.classList.contains('stale')),false);
  await page.evaluate(()=>window.__test.failedSources=[]);await page.getByRole('button',{name:'同步记录',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[data-testid="job-observation-cluster"]').classList.contains('stale'));
  assert.equal(await page.locator('[data-job-key="local:run"] .aml-status-badge').textContent(),'排队中');await noWrites(page);
 });
 await check('final-css-large-center-long-history-no-horizontal-overflow',async page=>{
  await page.setViewportSize({width:1200,height:760});await seeded(page,{legacy:true,large:true,longTitles:true});await connect(page);
  const longGroupName='Long conversation group '.repeat(2)+'END';
  await page.getByRole('button',{name:'新建会话分组',exact:true}).click();
  const groupDialog=page.getByRole('dialog',{name:'新建会话分组',exact:true});
  await groupDialog.getByLabel('会话分组名称',{exact:true}).fill(longGroupName);
  await groupDialog.getByRole('button',{name:'创建分组',exact:true}).click();
  await page.locator('.conversation-project summary>span').first().waitFor();
  const longTitle='Long conversation title '.repeat(20)+'END';
  const sidebar=page.locator('.sidebar'),history=page.getByTestId('conversation-sidebar'),conversation=page.locator('.conversation-item').first(),title=conversation.locator(':scope > span'),groupTitle=page.locator('.conversation-project summary>span').first();
  const bounds=await sidebar.boundingBox();assert(bounds.width>=240&&bounds.width<=300);await conversation.click();await page.getByTestId('agent-task-page').waitFor();assert.equal(await page.locator('.workspace-shell').evaluate(element=>element.classList.contains('agent-center')),true);
  await conversation.hover();await page.getByRole('tooltip').filter({hasText:longTitle}).waitFor();assert.equal(await groupTitle.textContent(),longGroupName);
  for(const label of [title,groupTitle]){const geometry=await label.evaluate(element=>{const style=getComputedStyle(element);return {ellipsis:style.textOverflow,nowrap:style.whiteSpace,overflow:style.overflow,scroll:element.scrollWidth,client:element.clientWidth,font:parseFloat(style.fontSize)};});assert.equal(geometry.ellipsis,'ellipsis');assert.equal(geometry.nowrap,'nowrap');assert.equal(geometry.overflow,'hidden');assert(geometry.scroll>geometry.client);assert(geometry.font>=18);}
  assert.equal(await history.evaluate(element=>element.scrollWidth<=element.clientWidth+1),true);assert.equal(await sidebar.evaluate(element=>element.scrollWidth<=element.clientWidth+1),true);
  await conversation.scrollIntoViewIfNeeded();
  const historyBox=await history.boundingBox(),conversationBox=await conversation.boundingBox();assert(conversationBox.y>=historyBox.y-1&&conversationBox.y+conversationBox.height<=historyBox.y+historyBox.height+1,JSON.stringify({historyBox,conversationBox}));
  await page.locator('.conversation-row').first().locator('.conversation-menu-trigger').click();const remove=page.getByRole('menuitem',{name:/删除对话/});await remove.waitFor({state:'visible'});assert.equal(await remove.isEnabled(),true);const removeBox=await remove.boundingBox();assert(removeBox.x>=0&&removeBox.x+removeBox.width<=page.viewportSize().width);
  await remove.click();await page.getByRole('dialog',{name:'删除对话',exact:true}).waitFor();if(await page.getByTestId('global-diagnostic-toast').count())await page.getByTestId('global-diagnostic-toast').getByRole('button',{name:'关闭通知'}).click();await page.getByRole('dialog').getByRole('button',{name:'取消',exact:true}).click();assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>call.method==='conversation.delete')),false);
  await noWrites(page);await page.screenshot({path:path.join(out,'final-css-large-center-long-history.png')});
 });
 await check('large-type-narrow-navigation-and-expanded-empty-queue-wrap',async page=>{
  await page.setViewportSize({width:1200,height:760});await seeded(page,{legacy:true,large:true});
  const history=page.getByTestId('conversation-sidebar');
  await history.locator('.conversation-item').first().waitFor();
  const visible=await history.locator('.conversation-item').evaluateAll(elements=>elements.filter(element=>{const b=element.getBoundingClientRect(),p=element.closest('.conversation-sidebar').getBoundingClientRect();return b.height>0&&b.top>=p.top&&b.bottom<=p.bottom;}).length);assert(visible>=1);
  await page.setViewportSize({width:660,height:760});
  const rail=page.getByRole('navigation',{name:'主导航',exact:true});
  await rail.waitFor();assert.equal(await history.isVisible(),false);
  assert.deepEqual(await rail.locator('.rail-destinations button').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label'))),['工作区','运行记录','工具与资源','计算资源']);
  await page.getByTestId('new-conversation').click();await page.waitForFunction(()=>document.activeElement===document.querySelector('.composer textarea'));await page.getByTestId('show-workspace').click();
  await page.getByRole('button',{name:'运行队列',exact:false}).click();
  const fits=await page.locator('.queue-empty small').evaluate(element=>{const a=element.getBoundingClientRect(),p=element.closest('.bottom-panel').getBoundingClientRect();return a.width<=p.width&&a.bottom<=p.bottom&&getComputedStyle(element).whiteSpace==='normal';});assert.equal(fits,true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await noWrites(page);await page.screenshot({path:path.join(out,'large-light-narrow-queue.png')});
 });
}finally{await finish();}
report();
