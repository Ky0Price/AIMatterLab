import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';
import {captureState,captureTransition} from './fsm/capture.mjs';
export async function frontendLayoutExperienceCases({check,out}){
 await check('control-language-shell-toggle-anchors-and-dock-state',async page=>{
  const positions=[];
  await page.evaluate(()=>{
   localStorage.setItem('studio.sidebarVisible','true');
   localStorage.setItem('studio.bottomExpanded','false');
   return window.renderTest('App');
  });
  const nav=page.getByTestId('toggle-navigation'),sidebar=page.locator('nav.sidebar'),dock=page.getByTestId('toggle-bottom-panel');
  const queue=page.locator('.bottom-tabs').getByRole('button',{name:/运行队列/});
  const terminal=page.locator('.bottom-tabs').getByRole('button',{name:'终端',exact:true});
  const focused=locator=>locator.evaluate(el=>document.activeElement===el);
  async function roundTrip(control,visible,initial,width){
   const before=await control.boundingBox();
   const point={x:before.x+before.width/2,y:before.y+before.height/2};
   const hit=await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('button,aside,section,div')?.outerHTML.slice(0,260),point);
   assert(hit?.includes(await control.getAttribute('data-testid')),'control center unavailable at '+width+': '+hit);
   const closeNav=control===nav,first={from:closeNav?'app.shell.wide':'app.shell',to:closeNav?'app.shell.rail':'app.queue',button:closeNav?'收起导航':'展开底部面板'};
   const second={from:first.to,to:first.from,button:closeNav?'展开导航':'收起底部面板'};
   const toggle=async show=>{await page.mouse.click(point.x,point.y);await visible.waitFor({state:show?'visible':'hidden'});};
   if(width===1440&&closeNav)await captureState(page,'app.shell.wide','宽屏展开的工作台导航。');
   if(width===1440)await captureTransition(page,{...first,action:()=>toggle(!initial)});
   else await toggle(!initial);
   const after=await control.boundingBox();
   assert.deepEqual(after,before);
   assert.equal(await control.getAttribute('aria-expanded'),String(!initial));
   assert.equal(await focused(control),true);
   if(width===1440)await captureState(page,closeNav?'app.shell.rail':'app.queue',closeNav?'收起到图标栏后的工作台。':'工作区底部显示当前队列。');
   if(width===1440)await captureTransition(page,{...second,action:()=>toggle(initial)});
   else await toggle(initial);
   assert.equal(await control.getAttribute('aria-expanded'),String(initial));
   positions.push({control:await control.getAttribute('data-testid'),width,before,after});
  }
  for(const width of [1440,1180]){
   await page.setViewportSize({width,height:800});
   await sidebar.waitFor();
   assert.equal(await nav.evaluate(el=>getComputedStyle(el).getPropertyValue('-webkit-app-region')),'no-drag');
   await roundTrip(nav,sidebar,true,width);
   await page.getByTestId('navigate-runs').focus();
   await page.keyboard.press('Control+b');await sidebar.waitFor({state:'hidden'});
   assert.equal(await focused(nav),true);
   await nav.press('Space');await sidebar.waitFor();
   assert.equal(await focused(nav),true);
   await roundTrip(dock,page.locator('#workspace-queue'),false,width);
  }
  for(const view of [queue,terminal])assert.equal(await view.getAttribute('aria-pressed'),'false');
  await captureTransition(page,{from:'app.shell',to:'term.main',button:'终端',action:async()=>{await terminal.press('Enter');await page.locator('#workspace-terminal').waitFor();}});
  await captureState(page,'term.main','从折叠的底部区域打开终端。');
  assert.equal(await terminal.getAttribute('aria-pressed'),'true');
  await queue.click();await page.locator('#workspace-queue').waitFor();
  assert.equal(await terminal.getAttribute('aria-pressed'),'false');
  assert.equal(await queue.getAttribute('aria-pressed'),'true');
  await page.locator('.dock-new-terminal').focus();
  await page.keyboard.press('Control+j');await page.locator('#workspace-queue').waitFor({state:'hidden'});
  assert.equal(await focused(dock),true);
  assert.equal(await queue.getAttribute('aria-pressed'),'false');
  await page.setViewportSize({width:640,height:760});
  await page.locator('.navigation-rail').waitFor();
  assert.equal(await nav.isVisible(),false);
  const history=page.getByTestId('open-conversation-history');
  const dialog=page.getByRole('dialog',{name:'历史会话',exact:true});
  await history.focus();
  await captureState(page,'app.shell.compact','640 像素窗口中的图标导航与历史会话入口。');
  await captureTransition(page,{from:'app.shell.compact',to:'chat.history.list',button:'历史会话 / Ctrl+B',action:async()=>{await page.keyboard.press('Control+b');await dialog.waitFor();}});
  await captureState(page,'chat.history.list','窄窗使用 Ctrl+B 打开的历史会话窗口。');
  await dialog.press('Escape');
  await dialog.waitFor({state:'detached'});assert.equal(await focused(history),true);
  await page.getByTestId('show-workspace').click();
  await roundTrip(dock,page.locator('#workspace-queue'),false,640);
  await fs.writeFile(path.join(out,'shell-control-positions.json'),JSON.stringify(positions,null,2));
  assert(!await page.evaluate(()=>window.__test.calls.some(call=>call.method==='sharedTerminal.open'||call.method==='task.execute')));
 });
 await check('review-pinned-tools-sidebar-directory-and-reload',async page=>{
  await page.setViewportSize({width:1366,height:768});
  await page.evaluate(()=>{localStorage.setItem('studio.pinnedTools','["unknown"]');return window.renderTest('App');});
  await page.getByTestId('navigate-tools').click();
  await page.getByTestId('open-tool-md').click();
  const pin=page.getByTestId('pin-tool');
  assert.equal(await pin.getAttribute('aria-pressed'),'false');
  await pin.click();
  const sidebar=page.getByTestId('sidebar-pinned-tools');
  await sidebar.getByRole('button',{name:'分子动力学引擎'}).click();
  assert.equal(await pin.getAttribute('aria-pressed'),'true');
  await page.reload();await page.waitForFunction(()=>window.renderTest);
  await page.evaluate(()=>window.renderTest('App'));
  await sidebar.getByRole('button',{name:'分子动力学引擎'}).waitFor();
  await page.getByTestId('navigate-tools').click();
  const directory=page.getByTestId('directory-pinned-tools');
  await directory.getByTestId('open-tool-md').waitFor();
  assert.equal(await page.getByTestId('open-tool-md').count(),1);
  assert.equal(await sidebar.count(),0);
  await page.setViewportSize({width:640,height:720});
  await page.locator('.workspace-shell.single-panel').waitFor();
  await page.locator('.navigation-rail:not([hidden])').getByTestId('navigate-tools').click();
  await directory.getByRole('button',{name:'分子动力学引擎'}).click();
  assert.equal(await pin.getAttribute('aria-pressed'),'true');
  await pin.click();await page.getByTestId('navigate-tools').click();
  assert.equal(await directory.count(),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.pinnedTools')),'[]');
 });
 await check('review-home-actions-follow-visible-sidebar-and-queue',async page=>{
  await page.setViewportSize({width:1440,height:960});
  await page.evaluate(()=>{
   const f=window.__test,prior=window.studio.invoke;
   const chats=[['pinned','Pinned discussion',{pinned:true}],['grouped','Experiment notes',{groupId:'experiment'}],['ungrouped','Ungrouped discussion',{}]]
    .map(([id,name,organization])=>({id:'codex:'+id,threadId:id,provider:'codex',name,taskId:null,projectId:null,updatedAt:1,...organization}));
   f.chatGroups=[{id:'experiment',name:'Experiment group'}];
   f.run={...f.run,name:'Active local job',status:'running'};
   f.responses={'/api/cluster-runs':()=>[{...f.run,name:'Completed cluster job',kind:'cluster-run',status:'succeeded'}]};
   window.studio.invoke=(method,data)=>method==='conversation.list'?Promise.resolve(chats):prior(method,data);
   localStorage.setItem('studio.section','home');localStorage.setItem('studio.sidebarVisible','true');localStorage.setItem('studio.bottomExpanded','false');
   return window.renderTest('App');
  });
  const home=page.locator('.home-page'),sidebar=page.locator('.sidebar'),bottom=page.getByTestId('toggle-bottom-panel');
  const action=(scope,name)=>scope.getByRole('button',{name,exact:true});
  for(const name of ['Pinned discussion','Experiment notes','Ungrouped discussion']){
   await action(sidebar,name).waitFor();await home.getByText(name,{exact:true}).waitFor();assert.equal(await action(home,name).count(),0);
  }
  const group=sidebar.locator('details.conversation-project').filter({hasText:'Experiment group'});
  await group.locator('summary').press('Enter');
  await action(home,'Experiment notes').waitFor();assert.equal(await action(sidebar,'Experiment notes').count(),0);
  await group.locator('summary').press('Enter');
  await action(sidebar,'Experiment notes').waitFor();await action(home,'Experiment notes').waitFor({state:'detached'});
  const search=sidebar.getByRole('textbox',{name:'搜索会话',exact:true});
  await search.fill('Experiment notes');await action(home,'Pinned discussion').waitFor();await action(home,'Ungrouped discussion').waitFor();
  await search.fill('');await action(sidebar,'Pinned discussion').waitFor();await action(home,'Pinned discussion').waitFor({state:'detached'});
  const local='local:run',cluster='cluster:run';
  const run=(kind,tag='button')=>home.locator(tag+'[data-job-key="'+kind+'"]');
  await run(local).waitFor();await run(cluster).waitFor();assert.equal(await run(local).isEnabled(),true);
  await bottom.press('Enter');
  await run(local,'div').waitFor();await run(cluster).waitFor();
  assert.equal(await page.locator('.queue-strip').getByRole('button',{name:/Active local job/}).isEnabled(),true);
  await bottom.press('Enter');await run(local).waitFor();
  await page.setViewportSize({width:640,height:760});
  await page.locator('.workspace-shell.single-panel').waitFor();
  await page.getByTestId('show-workspace').click();
  await action(home,'Experiment notes').waitFor();await action(home,'Pinned discussion').waitFor();await run(local).waitFor();
 });
 await check('review-narrow-panels-restore-focus-caret-and-scroll',async page=>{
  await page.setViewportSize({width:640,height:600});
  await page.evaluate(()=>{
   const invoke=window.studio.invoke;
   window.studio.invoke=async(method,data)=>{
    if(method==='sharedTerminal.list')return {sessions:[]};
    if(method==='compute.resource.status')return {schemaVersion:2,selectionId:null,kind:null,status:'none'};
    return invoke(method,data);
   };
   return window.renderTest('App');
  });
  await page.getByTestId('navigate-tools').click();
  await page.getByTestId('tool-directory-resources').locator('summary').click();
  const field=page.getByTestId('open-tool-hamiltonian');
  await field.focus();
  const scrollTop=await page.locator('.workspace-content').evaluate(el=>{el.scrollTop=68;return el.scrollTop;});
  assert(scrollTop>0);
  await page.getByTestId('show-agent').click();
  const draft=page.locator('.agent-panel .composer textarea');
  await page.waitForFunction(()=>document.activeElement?.matches('.agent-panel .composer textarea'));
  await draft.fill('未发送的草稿');await draft.evaluate(el=>el.setSelectionRange(2,4));
  await page.getByTestId('show-workspace').click();
  await page.waitForFunction(()=>document.activeElement?.dataset.testid==='open-tool-hamiltonian');
  assert.equal(await page.locator('.workspace-content').evaluate(el=>el.scrollTop),scrollTop);
  await page.getByTestId('show-agent').click();
  await page.waitForFunction(()=>document.activeElement?.matches('.agent-panel .composer textarea'));
  assert.deepEqual(await draft.evaluate(el=>[el.value,el.selectionStart,el.selectionEnd]),['未发送的草稿',2,4]);
  await page.getByTestId('show-workspace').click();
  const terminalTab=page.locator('.bottom-tabs').getByRole('button',{name:'终端',exact:true});
  await terminalTab.click();await page.locator('.terminal-holder').waitFor();
  await page.getByTestId('show-agent').click();await draft.waitFor();
  await page.getByTestId('show-workspace').click();
  await page.waitForFunction(()=>document.activeElement?.closest('.bottom-tabs')&&document.activeElement.textContent==='终端');
  await page.locator('.terminal-holder').waitFor();
 });
 await check('review-terminal-log-20000-lines-text-dom-and-selection',async page=>{
  await page.evaluate(()=>{
   const f=window.__test;
   f.largeLog=Array.from({length:20000},(_,i)=>'step '+(i+1)).join('\n');
   f.responses={'/api/run/log':({data})=>({offset:f.largeLog.length,text:data.offset===0?f.largeLog:''})};
   return window.renderTest('RunDetail',{run:{...f.run,status:'succeeded'},connected:true,onRefresh:()=>{},onError:cause=>{throw cause;}});
  });
  await page.waitForFunction(()=>document.querySelector('pre.console')?.textContent.endsWith('step 20000'));
  const observed=await page.locator('pre.console').evaluate(pre=>{
   const text=pre.textContent,needle='step 19998\nstep 19999',node=pre.firstElementChild.firstChild,start=node.textContent.indexOf(needle);
   const range=document.createRange();range.setStart(node,start);range.setEnd(node,start+needle.length);
   const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
   pre.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
   return {exact:text===window.__test.largeLog,lines:text.split('\n').length,spans:pre.children.length,selection:selection.toString()};
  });
  assert.deepEqual(observed,{exact:true,lines:20000,spans:1,selection:'step 19998\nstep 19999'});
 });
 async function app(page){await page.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='compute.resource.status'?{schemaVersion:1,kind:'none',selectionId:null}:method==='compute.profiles.list'?{profiles:[],defaults:{}}:method==='sharedTerminal.list'?{sessions:[]}:original(method,data);localStorage.setItem('studio.bottomExpanded','true');localStorage.setItem('studio.bottom','190');return window.renderTest('App');});await page.getByTestId('toggle-bottom-panel').waitFor();if(await page.locator('.sidebar').isVisible())await page.getByTestId('toggle-navigation').click();}
 await check('third-layout-pointer-preview-and-single-commit',async page=>{
  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(async()=>{
   localStorage.setItem('studio.sidebarVisible','true');localStorage.setItem('studio.bottomExpanded','true');localStorage.setItem('studio.section','runs');
   // Keep real layout events independent of synthetic worker polling.
   const original=window.studio.invoke;
   window.studio.invoke=(method,data)=>method==='worker.restore'||method==='worker.status'?Promise.resolve({status:'disconnected',checkedAt:1}):original(method,data);
   window.__test.appRenders=0;
   const {default:App}=await import('/frontend/app/App.tsx?count-app-renders');
   window.testRoot.render(window.React.createElement(App));
  });
  const cases=[
   {name:'调整会话列表宽度',target:'.workspace-shell .sidebar',key:'studio.sidebarWidth',axis:'width',delta:34},
   {name:'调整对话与内容比例',target:'.workspace-panels>.agent-panel',key:'studio.overviewAgentWidth',axis:'width',delta:-34},
   {name:'调整终端与队列高度',target:'[data-testid="bottom-panel"]',key:'studio.bottom',axis:'height',delta:-30},
  ];
  await page.getByRole('separator',{name:cases[0].name}).waitFor();
  await page.evaluate(()=>{const set=Storage.prototype.setItem;window.__test.layoutWrites=[];Storage.prototype.setItem=function(k,v){window.__test.layoutWrites.push([k,v]);return set.call(this,k,v);};});
  const measurements=[];
  for(const {name,target,key,axis,delta} of cases){
   const bar=page.getByRole('separator',{name,exact:true}),panel=page.locator(target);const box=await bar.boundingBox(),before=(await panel.boundingBox())[axis];
   const x=box.x+box.width/2,y=box.y+box.height/2;
   const writes=()=>page.evaluate(key=>window.__test.layoutWrites.filter(([k])=>k===key),key);
   await page.mouse.move(x,y);await page.waitForFunction(()=>performance.now()-window.__test.lastAppRender>350);
   const commits=await page.evaluate(()=>window.__test.appRenders);assert(commits>0);await page.mouse.down();
   await page.mouse.move(x+(axis==='width'?delta:0),y+(axis==='height'?delta:0),{steps:8});
   const during=(await panel.boundingBox())[axis];assert(Math.abs(during-before)>20,name+' changes visually while dragging');
   const intermediateAppRenders=await page.evaluate(()=>window.__test.appRenders)-commits;
   assert.equal(intermediateAppRenders,0,name+' does not rerender App during drag');
   assert.deepEqual(await writes(),[],name+' has no intermediate writes');
   await page.mouse.up();await page.waitForFunction(key=>window.__test.layoutWrites.some(([k])=>k===key),key);
   assert.equal((await writes()).length,1);assert.equal((await panel.boundingBox())[axis],during);
   assert.equal(await bar.getAttribute('data-dragging'),null);
   measurements.push({key,from:before,to:during,steps:8,intermediateAppRenders,preferenceWrites:(await writes()).length});
  }
  await fs.writeFile(path.join(out,'pane-drag-measurements.json'),JSON.stringify(measurements,null,2));
 });
 await check('experience-round2-layout-navigation-labels-and-keyboard-height',async page=>{
  await app(page);
  for(const [id,label] of [['navigate-home','工作区'],['navigate-tools','工具与资源'],['navigate-runs','运行记录']]){await page.getByTestId(id).focus();await page.getByRole('tooltip').filter({hasText:label}).waitFor();assert.equal(await page.getByTestId(id).getAttribute('aria-label'),label);await page.keyboard.press('Escape');assert.equal(await page.getByRole('tooltip').count(),0);}
  const divider=page.getByRole('separator',{name:'调整终端与队列高度',exact:true});await divider.focus();assert.equal(await divider.getAttribute('aria-orientation'),'horizontal');
   await page.keyboard.press('ArrowUp');await page.waitForFunction(()=>getComputedStyle(document.querySelector('[data-testid="bottom-panel"]')).height==='222px');
  await page.keyboard.press('Shift+ArrowDown');assert.equal(await divider.getAttribute('aria-valuenow'),'221');await page.keyboard.press('End');assert.equal(await divider.getAttribute('aria-valuenow'),'380');await page.keyboard.press('Home');assert.equal(await divider.getAttribute('aria-valuenow'),'90');
  await page.keyboard.press('ArrowUp');assert.equal(await page.evaluate(()=>localStorage.getItem('studio.bottom')),'122');
  const panel=await page.getByTestId('bottom-panel').boundingBox(),bar=await divider.boundingBox();assert(Math.abs(bar.width-panel.width)<2&&bar.height>=6);
  await page.getByTestId('toggle-bottom-panel').click();assert.equal(await divider.count(),0);await page.getByTestId('toggle-bottom-panel').click();assert.equal(await divider.getAttribute('aria-valuenow'),'122');
  await page.screenshot({path:path.join(out,'experience-round2-layout-keyboard-height.png')});
  const mutations=await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute'||c.method==='sharedTerminal.open'||c.method==='agent.rpc'&&c.data?.method==='turn/start'));assert.deepEqual(mutations,[]);
 });
 await check('experience-round2-layout-light-english-controls',async page=>{
   await page.setViewportSize({width:1024,height:768});
  await page.evaluate(()=>{window.__test.settings.theme='light';window.__test.settings.language='en';});await app(page);
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
   const actions=await page.locator('.navigation-rail').evaluate(rail=>{
    const bounds=rail.getBoundingClientRect();
    return [...rail.querySelectorAll('.rail-settings-actions button')].map(button=>{
     const rect=button.getBoundingClientRect();
     return {fits:rect.width>=28&&rect.height>=28&&rect.left>=bounds.left&&rect.right<=bounds.right,y:rect.y};
    });
   });
   assert.equal(actions.length,3);
   assert(actions.every(action=>action.fits));
   assert.equal(new Set(actions.map(action=>action.y)).size,3);
  await page.getByTestId('navigate-runs').focus();const label=await page.getByTestId('navigate-runs').getAttribute('aria-label');assert.match(label,/[A-Za-z]/);assert.doesNotMatch(label,/[\u4e00-\u9fff]/);await page.getByRole('tooltip').filter({hasText:label}).waitFor();await page.keyboard.press('Escape');
  const divider=page.getByRole('separator',{name:'Adjust terminal and queue height',exact:true});await divider.focus();await page.keyboard.press('ArrowUp');assert.equal(await divider.getAttribute('aria-valuenow'),'222');
  await page.screenshot({path:path.join(out,'experience-round2-layout-light-english.png')});
 });
 await check('experience-round2-layout-pointer-resize-and-release',async page=>{
  await app(page);const divider=page.getByRole('separator',{name:'调整终端与队列高度',exact:true}),box=await divider.boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2,box.y-60,{steps:10});await page.mouse.up();
  const height=Number(await divider.getAttribute('aria-valuenow'));assert(height>=248&&height<=256);await page.mouse.move(box.x+30,box.y-140);assert.equal(Number(await divider.getAttribute('aria-valuenow')),height);
  await divider.focus();await page.keyboard.press('Home');assert.equal(await divider.getAttribute('aria-valuenow'),'90');await page.screenshot({path:path.join(out,'experience-round2-layout-pointer-height.png')});
 });
}
