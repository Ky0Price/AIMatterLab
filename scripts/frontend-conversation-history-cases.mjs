import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

async function selectMessageText(page,body,excerpt){
 await body.scrollIntoViewIfNeeded();
 const [start,end]=await body.evaluate((element,excerpt)=>{
  const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
  let node=walker.nextNode();
  while(node&&!node.textContent.includes(excerpt))node=walker.nextNode();
  if(!node)throw Error('Missing fixture excerpt: '+excerpt);
  const from=node.textContent.indexOf(excerpt);
  const point=offset=>{
   const range=document.createRange();
   range.setStart(node,offset);range.collapse(true);
   const {x,y,height}=range.getBoundingClientRect();
   return {x,y:y+height/2};
  };
  return [point(from),point(from+excerpt.length)];
 },excerpt);
 await page.mouse.move(start.x,start.y);
 await page.mouse.down();
 await page.mouse.move(end.x,end.y,{steps:8});
 await page.mouse.up();
 assert.equal(await page.evaluate(()=>window.getSelection()?.toString()),excerpt);
}

async function measureHistoryControls(page,directory,body,addSelection,theme,excerpt){
 await page.evaluate(async()=>{
  await document.fonts.ready;
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 });
 const [rail,text,placement]=await Promise.all([directory.boundingBox(),body.boundingBox(),addSelection.evaluate(node=>{
  const {x,y,width,height}=node.getBoundingClientRect();
  const log=document.querySelector('.agent-panel .chat-scroll').getBoundingClientRect();
  const selection=document.getSelection();
  const rects=selection?.rangeCount===1?Array.from(selection.getRangeAt(0).getClientRects()):[];
  const fragments=rects.map(rect=>({
   left:Math.max(0,log.left,rect.left),right:Math.min(innerWidth,log.right,rect.right),
   top:Math.max(0,log.top,rect.top),bottom:Math.min(innerHeight,log.bottom,rect.bottom),
  })).filter(rect=>rect.left<rect.right&&rect.top<rect.bottom);
  return {button:{x,y,width,height},viewport:{width:innerWidth,height:innerHeight},fragments,selected:selection?.toString(),
   appearance:{theme:document.documentElement.dataset.theme,fits:document.documentElement.scrollWidth<=innerWidth}};
 })]);
 const {button,viewport,fragments,selected,appearance}=placement;
 assert(rail&&text);
 assert(rail.height>rail.width&&rail.x<text.x,'vertical directory stays left of the transcript');
 assert(button.x>=0&&button.y>=0&&button.x+button.width<=viewport.width&&button.y+button.height<=viewport.height,'selection button stays within the viewport');
 assert.deepEqual(appearance,{theme,fits:true});
 assert.equal(selected,excerpt);
 assert(fragments.length,'the selection has visible text in the transcript');
 const selection={
  left:Math.min(...fragments.map(rect=>rect.left)),right:Math.max(...fragments.map(rect=>rect.right)),
  top:Math.min(...fragments.map(rect=>rect.top)),bottom:Math.max(...fragments.map(rect=>rect.bottom)),
 };
 const horizontalGap=Math.min(...fragments.map(rect=>Math.max(0,rect.left-(button.x+button.width),button.x-rect.right)));
 const verticalGap=Math.max(selection.top-(button.y+button.height),button.y-selection.bottom);
 const maxGap=16;
 // A tall selection may overlap a viewport edge when neither side can fit the button.
 const edgeSpace=Math.max(selection.top,viewport.height-selection.bottom);
 const edgeOverlap=fragments.some(rect=>rect.top>selection.top+1)&&edgeSpace<button.height+8&&
  Math.min(button.y,viewport.height-(button.y+button.height))<=maxGap;
 assert(horizontalGap<=maxGap&&(verticalGap>=-1&&verticalGap<=maxGap||edgeOverlap),
  `selection button sits above or below the text (${horizontalGap.toFixed(1)} px horizontal gap, ${verticalGap.toFixed(1)} px vertical gap)`);
 return {theme,viewport,rail,button,selection,horizontalGap,verticalGap};
}

export async function frontendConversationHistoryCases({check,out}){
 await check('conversation-history-experience-pagination-search-selection-directory-archive',async page=>{
  await page.evaluate(()=>{
   window.studio.conversationHistory=true;
   const f=window.__test,prior=window.studio.invoke,chat=(id,name)=>({id:'deepseek:'+id,provider:'deepseek',threadId:id,projectId:null,taskId:null,name,updatedAt:1});
   const a=chat('long-history','温度扫描'),b=chat('other-history','并行对话');
   const tools={id:'job-details',type:'mcpToolCall',tool:'submit_cluster_run',status:'completed'};
   const question=(id,text)=>({id,type:'userMessage',content:[{type:'text',text}]});
   const turns=Array.from({length:2000},(_,index)=>({id:'turn-'+(index+1),status:'completed',items:[
    question('question-'+(index+1),'第 '+(index+1)+' 轮问题'),
    {id:'old-repeated-answer',type:'agentMessage',text:index===3?'用 350 K 温区重复这个实验。':('第 '+(index+1)+' 轮结果。\n').repeat(7)},
    ...index===3?[{...tools,studioDetail:true}]:[],
   ]}));
   const otherTurns=[{id:'other-turn-1',status:'completed',items:[question('other-question','另一段会话的问题'),{id:'other-answer',type:'agentMessage',text:'另一段会话的答复。'}]}];
   const rows=[a,b],transcripts=new Map([[a.id,turns],[b.id,otherTurns]]);
   f.historyCalls=[];f.pageReceipts=[];f.historyFixture={a,b};
   const emit=(method,params)=>f.events.forEach(listener=>listener({method,provider:'deepseek',params}));
   const older=(owner,end=transcripts.get(owner.id).length)=>{
    const first=Math.max(0,end-30),before=first?String(first):null,value={conversation:{...owner},turns:transcripts.get(owner.id).slice(first,end),before,atLatest:end===transcripts.get(owner.id).length,bookmarks:[]};
    f.pageReceipts.push({turns:value.turns.length,bytes:new TextEncoder().encode(JSON.stringify(value)).length,atLatest:value.atLatest});return value;
   };
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.list')return structuredClone(rows);
    if(method==='conversation.select')return data.new?{fresh:true}:structuredClone(rows.find(row=>row.id===data.id));
    if(method==='conversation.delete'){
     const index=rows.findIndex(row=>row.id===data.id),[owner]=rows.splice(index,1);
     transcripts.delete(data.id);
     const result={id:owner.id,provider:owner.provider,threadId:owner.threadId,taskIds:[]};emit('studio/conversationDeleted',result);return result;
    }
    if(method==='conversation.activity.list')return [];
    if(!method.startsWith('conversation.history.'))return prior(method,data);
    f.historyCalls.push({method,data});
    const owner=rows.find(row=>row.id===(data.conversationId||data.id));
    const anchor={conversationId:a.id,turnId:'turn-4',itemId:'old-repeated-answer'};
    if(method==='conversation.history.search'){
     const allowed=rows.some(row=>row.id===a.id)&&(data.conversationId===a.id||data.projectId===a.projectId);
     const matching=allowed&&(['350 K','job-77099'].includes(data.query)||data.query==='温区');
     return {matches:matching?[{...anchor,itemId:data.query==='job-77099'?tools.id:anchor.itemId,name:a.name,snippet:data.query==='job-77099'?'作业 job-77099':'用 350 K 温区重复这个实验。',archived:a.archived}]:[],unavailable:0};
    }
    if(!owner)throw Error('Fixture conversation was deleted');
    if(method==='conversation.history.page'){
     if(owner.id===a.id&&data.before!==undefined)return new Promise(resolve=>{f.releaseOlder=()=>resolve(older(owner,Number(data.before)));});
     if(owner.id===a.id&&f.failNextLatest){f.failNextLatest=false;return new Promise((_resolve,reject)=>{f.rejectLatest=()=>reject(Error('Latest page unavailable'));});}
     return older(owner);
    }
    if(method==='conversation.history.directory'){
     const turns=transcripts.get(owner.id);
     const end=data.before?Number(data.before.replace('directory:','')):turns.length;
     const first=Math.max(0,end-100);
     return {entries:turns.slice(first,end).map(turn=>({turnId:turn.id,title:turn.items[0].content[0].text})),before:first?'directory:'+first:null};
    }
    if(method==='conversation.history.locate'){
     const turns=transcripts.get(owner.id),index=turns.findIndex(turn=>turn.id===data.turnId);
     if(index<0)throw Error('Fixture history location not found: '+data.turnId);
     return older(owner,Math.min(turns.length,Math.max(index+16,30)));
    }
    if(method==='conversation.history.detail')return {...tools,result:{content:[{type:'text',text:'Saved tool receipt job-77099'}]}};
    if(method==='conversation.history.archive'){owner.archived=data.archived;emit('studio/conversationUpdated',{conversation:{...owner},organizationOnly:true});return {...owner};}
    throw Error('Unexpected history fixture request '+method);
   };
   localStorage.setItem('studio.conversation',a.id);
   return window.renderTest('App');
  });
  const row=turn=>page.locator('.message.agent[data-turn-id="'+turn+'"]');
  const body=turn=>row(turn).locator('[data-chat-selectable-text]');
  const located=turn=>page.locator('.message.user[data-turn-id="'+turn+'"][data-located="true"]');
  const directory=page.getByTestId('conversation-turn-directory');
  const marker=turn=>directory.locator('[data-directory-turn-id="'+turn+'"]');
  const focusOn=turn=>page.waitForFunction(turn=>document.activeElement?.getAttribute('data-directory-turn-id')===turn,turn);
  const chatScroll=page.locator('.chat-scroll');
  const composer=page.locator('.agent-panel .composer textarea');
  const earlier=page.getByRole('button',{name:'加载更早消息',exact:true});
  await row('turn-2000').waitFor();
  assert.equal(await page.locator('.message.agent[data-turn-id]').count(),30);
  assert.equal(await page.evaluate(()=>window.__test.pageReceipts[0].turns),30);
  await marker('turn-2000').waitFor();
  const tabStop=directory.locator('[data-directory-turn-id][tabindex="0"]');
  assert.equal(await tabStop.count(),1,'the turn directory has one tab stop');
  await tabStop.focus();
  await page.keyboard.press('End');
  await focusOn('turn-2000');
  await page.keyboard.press('ArrowUp');
  await focusOn('turn-1999');
  await page.keyboard.press('Enter');
  await located('turn-1999').waitFor();
  await focusOn('turn-1999');
  assert.deepEqual(await page.evaluate(()=>window.__test.historyCalls.filter(call=>call.method==='conversation.history.locate')),[]);
  await chatScroll.evaluate(node=>{node.scrollTop=0;node.dispatchEvent(new Event('scroll'));});
  await earlier.click();
  await page.waitForFunction(()=>!!window.__test.releaseOlder);
  const top=()=>row('turn-1971').evaluate(node=>node.getBoundingClientRect().top-node.closest('.chat-scroll').getBoundingClientRect().top);
  const offset=await top();
  await page.evaluate(()=>{
   const f=window.__test,threadId=f.historyFixture.a.threadId;
   const event=(method,params)=>f.events.forEach(listener=>listener({method,provider:'deepseek',params:{threadId,...params}}));
   event('turn/started',{turn:{id:'turn-2001'}});
   event('item/agentMessage/delta',{turnId:'turn-2001',itemId:'fresh-stream',delta:'正在流入新结果'});
   event('turn/completed',{turn:{id:'turn-2001',status:'completed'}});
   f.releaseOlder();
  });
  await row('turn-1941').waitFor();await row('turn-2001').waitFor();
  assert(Math.abs(await top()-offset)<=2,'prepend and stream retain original reading anchor');
  assert.equal(await page.evaluate(()=>window.__test.historyCalls.filter(call=>call.method==='conversation.history.detail').length),0);
  assert.equal(await row('turn-1850').count(),0);
  await marker('turn-1850').click();
  await located('turn-1850').waitFor();
  await page.waitForFunction(()=>{
   const log=document.querySelector('.chat-scroll')?.getBoundingClientRect();
   const target=document.querySelector('.message[data-turn-id="turn-1850"][data-located="true"]')?.getBoundingClientRect();
   return log&&target&&target.top>=log.top-2&&target.top<log.top+log.height/2;
  });
  await marker('turn-1850').and(page.locator('[aria-current="location"]')).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__test.historyCalls.filter(call=>call.method==='conversation.history.locate').map(call=>call.data)),[{conversationId:'deepseek:long-history',turnId:'turn-1850'}]);
  const findTrigger=page.getByRole('button',{name:'在会话中查找',exact:true});
  await findTrigger.click();
  const find=page.getByRole('searchbox',{name:'在会话中查找',exact:true});
  await find.press('Escape');
  assert.equal(await findTrigger.getAttribute('aria-expanded'),'false');
  assert.equal(await findTrigger.evaluate(node=>node===document.activeElement),true);
  await findTrigger.press('Enter');await find.fill('job-77099');
  await page.getByRole('button',{name:/温度扫描.*job-77099/}).click();
  const target=page.locator('[data-located="true"][data-item-id="job-details"]');
  await target.waitFor();
  await target.getByText('查看工具详情',{exact:true}).click();
  await target.locator('pre').filter({hasText:'Saved tool receipt job-77099'}).waitFor();
  assert.equal(await page.evaluate(()=>window.__test.historyCalls.filter(call=>call.method==='conversation.history.detail').length),1);
  const draft='保留原来的草稿',excerpt='350 K 温区',expectedDraft=draft+'\n\n> '+excerpt+'\n\n';
  const addSelection=page.getByRole('button',{name:'添加到会话',exact:true});
  const oldActions=row('turn-4').getByRole('button',{name:/^(引用到草稿|从此轮另开讨论|添加书签|移除书签)$/});
  assert.equal(await oldActions.count(),0);
  assert.equal(await addSelection.count(),0);
  const sidebar=page.getByTestId('conversation-sidebar');
  if(!await sidebar.isVisible())await page.getByRole('button',{name:'展开导航',exact:true}).click();
  const wide=page.viewportSize(),narrow={width:640,height:720};
  await composer.fill(draft);
  await selectMessageText(page,body('turn-4'),excerpt);
  await addSelection.waitFor();
  const layouts=[await measureHistoryControls(page,directory,body('turn-4'),addSelection,'dark',excerpt)];
  await page.screenshot({path:path.join(out,'conversation-controls-wide-dark.png')});
  await page.setViewportSize(narrow);
  await sidebar.waitFor({state:'hidden'});
  const resized=await measureHistoryControls(page,directory,body('turn-4'),addSelection,'dark',excerpt);
  assert(Math.abs(resized.selection.left-layouts[0].selection.left)>100,'the selected text moves when the transcript layout changes');
  layouts.push(resized);
  await addSelection.click();
  await addSelection.waitFor({state:'detached'});
  assert.equal(await composer.inputValue(),expectedDraft);
  await page.setViewportSize(wide);
  await sidebar.waitFor();
  const theme=page.getByRole('button',{name:'切换主题',exact:true});
  await theme.click();
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
  await page.setViewportSize(narrow);
  await sidebar.waitFor({state:'hidden'});
  await selectMessageText(page,body('turn-4'),excerpt);
  await addSelection.waitFor();
  layouts.push(await measureHistoryControls(page,directory,body('turn-4'),addSelection,'light',excerpt));
  await page.screenshot({path:path.join(out,'conversation-controls-narrow-light.png')});
  await page.keyboard.press('Escape');
  await addSelection.waitFor({state:'detached'});
  assert.equal(await composer.inputValue(),expectedDraft);
  await page.setViewportSize(wide);
  await sidebar.waitFor();
  const latest=page.getByTestId('agent-new-messages');
  await page.getByRole('button',{name:'回到最新记录',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:/回到最新记录|回到底部/}).count(),1);
  const previousTop=await chatScroll.evaluate(node=>node.scrollTop);
  await page.evaluate(()=>{window.__test.failNextLatest=true;});
  await latest.press('Enter');
  await page.getByRole('button',{name:'正在读取最新记录…',exact:true}).waitFor();
  assert.equal(await latest.getAttribute('aria-busy'),'true');
  await page.evaluate(()=>window.__test.rejectLatest());
  await page.getByRole('button',{name:'重试读取最新记录',exact:true}).waitFor();
  assert.equal(await chatScroll.evaluate(node=>node.scrollTop),previousTop);
  assert.equal(await row('turn-4').first().isVisible(),true);
  await latest.press('Enter');await row('turn-2000').waitFor();
  await latest.waitFor({state:'detached'});
  await page.waitForFunction(()=>document.activeElement?.matches('.chat-scroll'));
  await selectMessageText(page,body('turn-2000'),'2000 轮');
  await addSelection.waitFor();
  await sidebar.getByRole('button',{name:'并行对话',exact:true}).press('Enter');
  await row('other-turn-1').waitFor();
  await marker('other-turn-1').waitFor();
  await addSelection.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.getSelection()?.toString()),'');
  assert.equal(await composer.inputValue(),'');
  assert.equal(await marker('turn-2000').count(),0);
  await sidebar.getByRole('button',{name:'温度扫描',exact:true}).press('Enter');
  await row('turn-2000').waitFor();
  assert.equal(await composer.inputValue(),expectedDraft);
  const menu=page.getByRole('button',{name:'会话菜单 · 温度扫描',exact:true});
  await menu.click();
  await page.getByRole('menuitem',{name:'归档会话',exact:true}).click();
  await menu.waitFor({state:'detached'});
  await page.getByTestId('open-conversation-history').click();
  const history=page.getByRole('dialog',{name:'历史会话',exact:true});
  await history.getByRole('button',{name:'搜索聊天正文',exact:true}).click();
  await history.getByRole('searchbox',{name:'搜索聊天正文',exact:true}).fill('温区');
  const matches=history.getByRole('button',{name:/温度扫描.*已归档.*350 K/});await matches.waitFor();
  await matches.click();await history.waitFor({state:'detached'});
  await page.getByTestId('open-conversation-history').click();
  await history.getByText('已归档会话',{exact:true}).click();
  await history.getByRole('button',{name:'恢复归档会话',exact:true}).click();
  await history.getByRole('button',{name:'会话菜单 · 温度扫描',exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await history.waitFor({state:'detached'});
  await menu.click();
  await page.getByRole('menuitem',{name:'删除对话 · 温度扫描',exact:true}).click();
  await page.getByRole('dialog',{name:'删除对话',exact:true}).getByRole('button',{name:'确认删除',exact:true}).click();
  await menu.waitFor({state:'detached'});
  await page.getByTestId('open-conversation-history').click();
  await history.getByRole('button',{name:'搜索聊天正文',exact:true}).click();
  await history.getByRole('searchbox',{name:'搜索聊天正文',exact:true}).fill('job-77099');
  await history.getByText('没有匹配的消息',{exact:true}).waitFor();
  const result=await page.evaluate(()=>{
   const f=window.__test;
   return {pages:f.pageReceipts,historyCalls:f.historyCalls,unwanted:f.calls.filter(call=>['agent.connect','task.execute','agent.bindProject'].includes(call.method)||call.method==='agent.rpc'&&['thread/read','turn/start'].includes(call.data.method))};
  });
  assert.deepEqual(result.unwanted,[]);
  await fs.writeFile(path.join(out,'conversation-history-controls.json'),JSON.stringify({...result,layouts},null,2));
 });
}
