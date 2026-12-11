import {captureState,captureTransition} from './fsm/capture.mjs';
import {capturePendingCallback} from './fsm/pending-callback.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {expectPaneLocation,outerScrollRoom,panePosition} from './fixtures/pane-navigation.mjs';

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
 await check('conversation-history-search-hides-prior-project-in-first-react-commit',async page=>{
  await page.evaluate(async()=>{
   const {ConversationHistorySearch}=await import('/frontend/features/conversations/ConversationHistory.tsx');
   const fixture=window.__test.searchScope={requests:[],commits:[],opened:[]};
   const original=window.studio.invoke;
   window.studio.invoke=async(method,data)=>{
    if(method!=='conversation.history.search')return original(method,data);
    fixture.requests.push(data);
    if(data.projectId==='project-b')await new Promise(resolve=>fixture.finish=resolve);
    const older=data.projectId==='project-a';
    return {matches:[{conversationId:older?'chat-a':'chat-b',turnId:older?'first':'second',name:older?'Earlier chat':'Current chat',snippet:older?'Earlier search result':'Current search result'}],unavailable:older?1:0};
   };
   function Probe(){
    const [projectId,setProject]=window.React.useState('project-a');
    fixture.select=setProject;
    window.React.useLayoutEffect(()=>{
     fixture.commits.push({projectId,text:document.querySelector('.history-search-results')?.textContent||''});
    },[projectId]);
    return window.React.createElement(ConversationHistorySearch,{scope:{projectId},
     conversations:[{id:'chat-a',projectId:'project-a'},{id:'chat-b',projectId:'project-b'}],onOpen:item=>fixture.opened.push(item)});
   }
   window.renderWithProviders(window.React.createElement(Probe));
  });
  const search=page.getByRole('searchbox',{name:'搜索聊天正文'});
  await search.fill('same query');
  await page.getByText('Earlier search result',{exact:true}).waitFor();
  await page.evaluate(()=>window.__test.searchScope.select('project-b'));
  await page.waitForFunction(()=>typeof window.__test.searchScope.finish==='function');
  const first=await page.evaluate(()=>window.__test.searchScope.commits.find(commit=>commit.projectId==='project-b'));
  assert.match(first.text,/正在搜索聊天正文/);
  assert.doesNotMatch(first.text,/Earlier search result|没有匹配的消息|部分聊天历史暂时无法读取/);
  assert.equal(await search.inputValue(),'same query');
  await page.evaluate(()=>window.__test.searchScope.finish());
  await page.getByRole('button',{name:/Current chat.*Current search result/}).click();
  assert.deepEqual(await page.evaluate(()=>window.__test.searchScope.opened),[{conversationId:'chat-b',turnId:'second'}]);
 });
 await check('conversation-history-cursor-cycle-preserves-rows-and-retries-original-page',async page=>{
  await page.evaluate(()=>{
   window.studio.conversationHistory=true;
   const fixture=window.__test, prior=window.studio.invoke;
   const row={id:'deepseek:cursor-cycle',provider:'deepseek',threadId:'cursor-cycle',name:'History cursor',taskId:null,projectId:null,updatedAt:1};
   fixture.olderReads=[];
   const response=(id,before,atLatest=false)=>({conversation:row,before,atLatest,bookmarks:[],
    turns:[{id,status:'completed',items:[{id:'answer-'+id,type:'agentMessage',text:id}]}]});
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.list')return [row];
    if(method==='conversation.select')return row;
    if(method==='conversation.history.directory')return {entries:[],before:null};
    if(method==='conversation.history.page'){
     if(!data.before)return response('recent-page','older-a',true);
     fixture.olderReads.push(data.before);
     if(data.before==='older-a')return response('middle-page','older-b');
     if(data.before==='older-b')return response('earlier-page',fixture.releaseCycle?null:'older-a');
     throw Error('Unexpected history cursor');
    }
    return prior(method,data);
   };
   localStorage.setItem('studio.conversation',row.id);
   return window.renderTest('App');
  });
  const earlier=page.getByRole('button',{name:'加载更早消息',exact:true});
  const messages=()=>page.locator('.message.agent[data-turn-id]').evaluateAll(elements=>elements.map(element=>element.dataset.turnId));
  await page.getByText('recent-page',{exact:true}).waitFor();
  await earlier.click();
  await page.getByText('middle-page',{exact:true}).waitFor();
  await earlier.click();
  await page.waitForFunction(()=>window.__test.olderReads.length===2);
  const raw=page.locator('pre.diagnostic-raw').filter({hasText:'Invalid provider history cursor'}).first();
  await raw.waitFor({state:'attached'});
  await page.locator('details').filter({has:raw}).locator('summary').filter({hasText:'完整原始诊断'}).first().click();
  await raw.waitFor();
  assert.deepEqual(await messages(),['middle-page','recent-page']);
  await page.evaluate(()=>{window.__test.releaseCycle=true;});
  await earlier.click();
  await page.getByText('earlier-page',{exact:true}).waitFor();
  assert.deepEqual(await messages(),['earlier-page','middle-page','recent-page']);
  assert.deepEqual(await page.evaluate(()=>window.__test.olderReads),['older-a','older-b','older-b']);
 });
 for(const [width,entry,count,eventFirst] of [[1366,'sidebar',3,true],[1366,'history',9,false],[1024,'history',17,true]])await check(`conversation-delete-pending-controls-${width}-${entry}`,async page=>{
  await page.setViewportSize({width,height:850});
  await page.evaluate(count=>{
   window.studio.conversationHistory=true;
   const fixture=window.__test,prior=window.studio.invoke;
   const row=(threadId,name,extra={})=>({id:'deepseek:'+threadId,provider:'deepseek',threadId,name,projectId:null,taskId:null,updatedAt:1,...extra});
   const target=row('delete-owned','删除样例');
   let rows=[target,row('archive-original','已有归档',{archived:true}),...Array.from({length:count},(_,i)=>row('keep-'+i,'保留 '+i,{pinned:i%3===0}))];
   const emit=(method,params)=>fixture.events.forEach(listener=>listener({method,params,provider:'deepseek'}));
   fixture.deleteProbe={calls:[],selection:0,late(){const late=row('late-survivor','迟到的会话');rows.push(late);emit('studio/conversationUpdated',{conversation:late});}};
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.list')return structuredClone(rows);
    if(method==='conversation.select'){fixture.deleteProbe.selection++;return rows.find(value=>value.id===data.id)||null;}
    if(method==='conversation.delete')return new Promise((resolve,reject)=>{
     fixture.deleteProbe.calls.push(data);
     fixture.deleteProbe.reject=()=>reject(Error('隔离删除拒绝'));
     const receipt={id:target.id,threadId:target.threadId,provider:target.provider,taskIds:[]};
     fixture.deleteProbe.publish=()=>emit('studio/conversationDeleted',receipt);
     fixture.deleteProbe.resolve=()=>{rows=rows.filter(value=>value.id!==target.id);resolve(receipt);};
    });
    return prior(method,data);
   };
   return window.renderTest('App');
  },count);
  const sidebar=page.getByTestId('conversation-sidebar'),history=page.getByRole('dialog',{name:'搜索会话',exact:true});
  if(entry==='history'){
   await page.getByTestId('open-conversation-search').click();
   await history.getByText('已归档会话',{exact:true}).click();
  }
  const source=entry==='history'?history:sidebar;
  const trigger=source.getByRole('button',{name:'会话菜单 · 删除样例',exact:true});
  await trigger.press('ArrowDown');
  await page.getByRole('menuitem',{name:'删除对话 · 删除样例',exact:true}).press('Enter');
  const dialog=page.getByRole('dialog',{name:'删除对话',exact:true});
  const confirm=dialog.getByRole('button',{name:'确认删除',exact:true});
  const cancel=dialog.getByRole('button',{name:'取消',exact:true});
  await page.waitForFunction(()=>document.activeElement?.textContent==='取消');
  const rows=page.locator('.conversation-row .conversation-item');
  const state=()=>rows.evaluateAll(buttons=>buttons.map(button=>[button.textContent,button.disabled]));
  await confirm.press('Enter');
  await page.waitForFunction(()=>window.__test.deleteProbe.calls.length===1);
  await page.waitForFunction(()=>[...document.querySelectorAll('.conversation-row .conversation-item')].every(button=>button.disabled));
  assert.equal(await cancel.isDisabled(),true);
  if(entry==='history')assert.equal(await history.getByRole('button',{name:'搜索聊天正文',exact:true}).isDisabled(),true);
  await page.keyboard.press('Escape');await dialog.waitFor();
  await confirm.evaluate(button=>button.click());
  await page.evaluate(()=>window.__test.deleteProbe.late());
  const late=source.getByRole('button',{name:'迟到的会话',exact:true});
  await late.waitFor();assert.equal(await late.isDisabled(),true);
  const blocked=await page.evaluate(()=>window.__test.deleteProbe.selection);
  await late.evaluate(button=>button.click());
  assert.equal(await page.evaluate(()=>window.__test.deleteProbe.selection),blocked);
  await page.evaluate(()=>window.__test.deleteProbe.reject());
  await page.getByRole('alert').filter({hasText:'隔离删除拒绝'}).waitFor();
  await page.waitForFunction(()=>[...document.querySelectorAll('.conversation-row .conversation-item')].every(button=>!button.disabled));
  assert((await state()).every(([,disabled])=>!disabled));
  await confirm.press('Enter');
  await page.waitForFunction(()=>window.__test.deleteProbe.calls.length===2);
  await page.evaluate(eventFirst=>{
   const probe=window.__test.deleteProbe;
   if(eventFirst)probe.publish();
   probe.resolve();
  },eventFirst);
  await dialog.waitFor({state:'detached'});
  if(!eventFirst)await page.evaluate(()=>window.__test.deleteProbe.publish());
  await trigger.waitFor({state:'detached'});
  const survivors=(await state());
  assert(survivors.length>=count+1);
  assert(survivors.every(([label,disabled])=>label!=='删除样例'&&!disabled));
  assert.deepEqual(await page.evaluate(()=>window.__test.deleteProbe.calls),[{id:'deepseek:delete-owned'},{id:'deepseek:delete-owned'}]);
 });
 for(const width of [1024,1366])await check(`conversation-group-entry-at-${width}`,async page=>{
  const compact=width<1180;
  await page.setViewportSize({width,height:768});
  await page.evaluate(()=>{window.__test.chatGroups=[{id:'existing-group',name:'基准组'}];return window.renderTest('App');});
  const history=page.getByRole('dialog',{name:'搜索会话',exact:true});
  const sidebar=page.locator('nav.sidebar');
  const createDialog=page.getByRole('dialog',{name:'新建会话分组',exact:true});
  const nameInput=createDialog.getByRole('textbox',{name:'会话分组名称',exact:true});
  const input=page.locator('.composer textarea');
  const openHistory=async()=>{await page.keyboard.press('Control+b');await history.waitFor();};
  if(compact){await sidebar.waitFor({state:'hidden'});await openHistory();}else await sidebar.waitFor();
  const origin=compact?history:sidebar;
  const create=origin.getByRole('button',{name:'新建会话分组',exact:true});
  if(compact){
   const search=history.getByRole('textbox',{name:'搜索会话',exact:true});
   await search.fill('保留搜索');
   await captureTransition(page,{from:'chat.history.list',to:'chat.group.create',button:'新建会话分组',action:async()=>{await create.press('Enter');await nameInput.waitFor();}});
   assert.equal(await nameInput.evaluate(element=>element===document.activeElement),true);
   await captureTransition(page,{from:'chat.group.create',to:'chat.history.list',button:'关闭',action:async()=>{
    await page.keyboard.press('Escape');await createDialog.waitFor({state:'hidden'});
    assert.equal(await search.inputValue(),'保留搜索');
    assert.equal(await create.evaluate(element=>element===document.activeElement),true);
   }});
  }
  await create.press('Space');await nameInput.fill('新样例分组');
  await createDialog.getByRole('button',{name:'创建分组',exact:true}).press('Enter');
  await createDialog.waitFor({state:'hidden'});await history.waitFor({state:'hidden'});
  await page.getByTestId('agent-connect').click();
  const send=async (text,count)=>{
   await input.fill(text);await page.getByRole('button',{name:'发送',exact:true}).click();
   await page.waitForFunction(expected=>window.__test.calls.filter(call=>call.method==='conversation.remember').length===expected,count);
  };
  await send('分组创建后的第一条对话',1);
  if(compact){
   await page.getByTestId('open-conversation-search').click();await history.waitFor();
   await captureTransition(page,{from:'chat.history.list',to:'chat.history.list',button:'会话分组',action:async()=>{
    await history.locator('summary').filter({hasText:'会话分组'}).press('Enter');
    await history.getByRole('button',{name:'在分组中新建对话 · 基准组',exact:true}).waitFor();
   }});
  }
  const existing=origin.getByRole('button',{name:'在分组中新建对话 · 基准组',exact:true});
  const openExisting=async()=>{await existing.press('Space');await history.waitFor({state:'hidden'});await input.waitFor();};
  if(compact)await captureTransition(page,{from:'chat.history.list',to:'chat.select.new',button:'在分组中新建对话',action:openExisting});
  else await openExisting();
  await send('属于原有分组的对话',2);
  const evidence=await page.evaluate(()=>({groups:window.__test.chatGroups,calls:window.__test.calls}));
  const createdId=evidence.groups.find(group=>group.name==='新样例分组')?.id;
  assert(createdId);
  assert.deepEqual(evidence.calls.filter(call=>call.method==='conversation.createGroup').map(call=>call.data),[{name:'新样例分组'}]);
  assert.deepEqual(evidence.calls.filter(call=>call.method==='conversation.remember').map(call=>call.data.groupId),[createdId,'existing-group']);
  assert(!evidence.calls.some(call=>call.method==='worker.request'&&call.data.method!=='GET'));
 });
 await check('scientific-turn-inputs-acknowledged-history',async page=>{
  await page.evaluate(()=>{
   window.studio.conversationHistory=true;
   const f=window.__test,prior=window.studio.invoke;
   const owner={id:'deepseek:inputs-chat',provider:'deepseek',threadId:'inputs-chat',name:'修订回看',updatedAt:1,projectId:null,taskId:null};
   const peer={...owner,id:'deepseek:other-chat',threadId:'other-chat',name:'另一个历史会话'};
   const receipt={provider:'deepseek',threadId:owner.threadId,turnId:'same-turn',requestId:'receipt-original',attemptId:'attempt-1',delivery:'acknowledged',adapter:'dsh',workflow:{taskId:'task-original',parameterRevision:4},executionObservation:{executionId:'execution-original',snapshotSha256:'c'.repeat(64),observedAt:5},resources:[],skills:[],files:[],inputs:[{kind:'text',bytes:5,sha256:'e'.repeat(64)}],tools:{scope:'dsh-guarded-names',count:2,sha256:'a'.repeat(64),names:['mcp__gpusampling__read_log','mcp__gpusampling__run_status']}};
   f.inputCalls=[];
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.list')return [owner,peer];
    if(method==='conversation.select')return data.new?{fresh:true}:data.id===owner.id?owner:peer;
    if(method==='conversation.activity.list')return [];
    if(method==='conversation.history.page')return {conversation:data.conversationId===owner.id?owner:peer,turns:[{id:'same-turn',status:'completed',items:[{id:'same-item',type:'agentMessage',text:data.conversationId===owner.id?'原流程答复':'其他答复'}]}],atLatest:true,before:null,bookmarks:[]};
    if(method==='conversation.history.inputs'){
     f.inputCalls.push({method,data});if(data.attemptId){
      if(data.conversationId!==owner.id||data.attemptId!==receipt.attemptId)return null;
      if(f.legacyInputTools){const {names,...tools}=receipt.tools;return {...receipt,tools};}
      return receipt;
     }
     return {conversationId:data.conversationId,entries:data.conversationId===owner.id&&data.turnIds.includes('same-turn')?[{attemptId:receipt.attemptId,turnId:'same-turn'}]:[],unlinked:[]};
    }
    if(method==='task.roadmap.evidence'){f.inputCalls.push({method,data});throw Error('隔离夹具的原服务已断开');}
    return prior(method,data);
   };
   localStorage.setItem('studio.conversation',owner.id);return window.renderTest('App');
  });
  const manifest=page.locator('.turn-input-manifest');await manifest.locator('summary').click();
  await manifest.getByText('适配器已确认',{exact:false}).waitFor();await manifest.getByText('task-original',{exact:false}).waitFor();
  assert.match(await manifest.innerText(),/参数修订 4/);await manifest.getByText('查看工具名称').click();await manifest.getByText('mcp__gpusampling__run_status',{exact:true}).waitFor();
  await manifest.getByText('查看原流程执行证据').click();
  await manifest.getByText('隔离夹具的原服务已断开',{exact:false}).waitFor();
  await page.screenshot({path:path.join(out,'scientific-turn-inputs.png')});
  const calls=await page.evaluate(()=>window.__test.inputCalls);assert.deepEqual(calls.filter(row=>row.method==='task.roadmap.evidence').map(row=>row.data),[{conversationId:'deepseek:inputs-chat',turnId:'same-turn'}]);
  await page.getByText('另一个历史会话',{exact:true}).first().click();await page.getByText('其他答复',{exact:true}).waitFor();assert.equal(await manifest.count(),0);
  await page.evaluate(()=>{window.__test.legacyInputTools=true;});
  await page.getByText('修订回看',{exact:true}).first().click();await page.getByText('原流程答复',{exact:true}).waitFor();await manifest.locator('summary').first().click();await manifest.getByText('receipt-original').waitFor();
  await manifest.getByText('此记录只含工具数量和摘要').waitFor();assert.equal(await manifest.getByText('查看工具名称').count(),0);
 });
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
   f.directoryStage='first';f.historyCalls=[];f.pageReceipts=[];f.historyFixture={a,b};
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
     if(owner.id===a.id&&f.deferRetryLatest){f.deferRetryLatest=false;return new Promise(resolve=>{f.finishLatest=()=>resolve(older(owner));});}
     if(owner.id===a.id&&f.failNextLatest){f.failNextLatest=false;return new Promise((_resolve,reject)=>{f.rejectLatest=()=>reject(Error('Latest page unavailable'));});}
     return older(owner);
    }
    if(method==='conversation.history.directory'){
     const turns=transcripts.get(owner.id);
     const end=data.before?Number(data.before.replace('directory:','')):turns.length;
     const first=Math.max(0,end-100);
     const value={entries:turns.slice(first,end).map(turn=>({turnId:turn.id,title:turn.items[0].content[0].text})),before:first?'directory:'+first:null};
     if(owner.id===a.id&&!data.before&&f.directoryStage)return new Promise((resolve,reject)=>{
      f.finishDirectory=()=>{if(f.directoryStage==='first'){f.directoryStage='retry';reject(Error('Synthetic directory read failed'));}else{f.directoryStage=null;resolve(value);}};
     });
     return value;
    }
    if(method==='conversation.history.locate'){
     const turns=transcripts.get(owner.id),index=turns.findIndex(turn=>turn.id===data.turnId);
     if(index<0)throw Error('Fixture history location not found: '+data.turnId);
     return older(owner,Math.min(turns.length,Math.max(index+16,30)));
    }
    if(method==='conversation.history.detail')return {...tools,result:{content:[{type:'text',text:'Saved tool receipt job-77099'}]}};
    if(method==='conversation.history.archive'){
     await new Promise(resolve=>{
      const gate=f.fsmGate={method,data,settled:false};
      f.finishArchive=()=>{gate.settled=true;resolve();};
     });
     owner.archived=data.archived;emit('studio/conversationUpdated',{conversation:{...owner},organizationOnly:true});return {...owner};
    }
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
  const pane='.chat-scroll',chatScroll=page.locator(pane);
  async function checkLocation(before,align){
   const selector='[data-located="true"]';
   await expectPaneLocation(page,pane,before,selector);
   const placement=await chatScroll.evaluate((node,selector)=>{
    const view=node.getBoundingClientRect(),row=node.querySelector(selector).getBoundingClientRect();
    const top=Math.max(0,view.top+node.clientTop),bottom=Math.min(innerHeight,view.top+node.clientTop+node.clientHeight);
    return {start:row.top-top,center:(row.top+row.bottom-top-bottom)/2,
     atEdge:node.scrollTop<=1||node.scrollHeight-node.clientHeight-node.scrollTop<=1};
   },selector);
   assert(placement.atEdge||Math.abs(placement[align])<=2,JSON.stringify({align,...placement}));
  }
  const composer=page.locator('.agent-panel .composer textarea');
  const earlier=page.getByRole('button',{name:'加载更早消息',exact:true});
  await row('turn-2000').waitFor();
  assert.equal(await page.locator('.message.agent[data-turn-id]').count(),30);
  assert.equal(await page.evaluate(()=>window.__test.pageReceipts[0].turns),30);
  const retryDirectory=directory.getByRole('button',{name:'重试读取对话目录'});
  await directory.and(page.locator('[aria-busy=true]')).waitFor();
  await captureTransition(page,{from:'chat.history.directoryLoading',to:'chat.history.directoryError',button:'回合目录读取失败',action:async()=>{
   await page.evaluate(()=>window.__test.finishDirectory());await retryDirectory.waitFor();
  }});
  await captureTransition(page,{from:'chat.history.directoryError',to:'chat.history.directoryLoading',button:'重试读取对话目录',action:async()=>{
   await retryDirectory.click();await directory.and(page.locator('[aria-busy=true]')).waitFor();
  }});
  await captureTransition(page,{from:'chat.history.directoryLoading',to:'chat.history.directory',button:'回合目录读取完成',action:async()=>{
   await page.evaluate(()=>window.__test.finishDirectory());await marker('turn-1').waitFor({state:'attached'});
   await directory.and(page.locator(':not([aria-busy=true])')).waitFor();
  }});
  await marker('turn-2000').waitFor();
  const tabStop=directory.locator('[data-directory-turn-id][tabindex="0"]');
  assert.equal(await tabStop.count(),1,'the turn directory has one tab stop');
  await captureTransition(page,{from:'chat.history.latest',to:'chat.history.directory',button:'聚焦对话目录',action:async()=>{
    await tabStop.focus();
  }});
  await page.keyboard.press('End');
  await focusOn('turn-2000');
  await captureTransition(page,{from:'chat.history.directory',to:'chat.history.directory',button:'方向键 / Home / End',action:async()=>{
    await page.keyboard.press('ArrowUp');
    await focusOn('turn-1999');
  }});
  await chatScroll.evaluate(node=>{node.scrollTop=0;});
  await page.getByRole('button',{name:/回到底部/}).waitFor();
  await captureTransition(page,{from:'chat.history.directory',to:'chat.history.scrolled',button:'定位当前页回合',action:async()=>{
    const before=await panePosition(page,pane);
    await page.keyboard.press('Enter');
    await located('turn-1999').waitFor();
    await checkLocation(before,'start');
  }});
  await focusOn('turn-1999');
  await outerScrollRoom(page,200);
  await chatScroll.evaluate(node=>{node.scrollTop=0;});
  const samePage=await panePosition(page,pane);
  await page.keyboard.press('Enter');
  await located('turn-1999').waitFor();
  await checkLocation(samePage,'start');await focusOn('turn-1999');
  await outerScrollRoom(page,null);
  assert.deepEqual(await page.evaluate(()=>window.__test.historyCalls.filter(call=>call.method==='conversation.history.locate')),[]);
  await chatScroll.evaluate(node=>{node.scrollTop=0;node.dispatchEvent(new Event('scroll'));});
  await captureTransition(page,{from:'chat.history.scrolled',to:'chat.history.paging',button:'加载更早消息',action:async()=>{
    await earlier.click();
    await page.waitForFunction(()=>!!window.__test.releaseOlder);
  }});
  // The reader can scroll down while this older page is in flight.
  const readingTurn='turn-1984';
  await row(readingTurn).evaluate(node=>{const log=node.closest('.chat-scroll');log.scrollTop+=node.getBoundingClientRect().top-log.getBoundingClientRect().top+20;});
  const top=()=>row(readingTurn).evaluate(node=>node.getBoundingClientRect().top-node.closest('.chat-scroll').getBoundingClientRect().top);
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
  await outerScrollRoom(page,200);
  // Set up focus before measuring; locator.click/press may first scroll ancestors.
  await marker('turn-1850').evaluate(node=>node.focus({preventScroll:true}));
  const olderPage=await panePosition(page,pane);
  await page.keyboard.press('Enter');
  await located('turn-1850').waitFor();
  await checkLocation(olderPage,'start');await focusOn('turn-1850');
  await outerScrollRoom(page,null);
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
  await captureTransition(page,{from:'chat.history.find',to:'chat.history.latest',button:'Escape',action:async()=>{
    await find.press('Escape');await find.waitFor({state:'detached'});
  }});
  assert.equal(await findTrigger.getAttribute('aria-expanded'),'false');
  assert.equal(await findTrigger.evaluate(node=>node===document.activeElement),true);
  await captureTransition(page,{from:'chat.history.latest',to:'chat.history.find',button:'在会话中查找',action:async()=>{
    await findTrigger.press('Enter');await find.waitFor();
  }});await find.fill('job-77099');
  const toolMatch=page.getByRole('button',{name:/温度扫描.*job-77099/});
  await toolMatch.evaluate(node=>node.focus({preventScroll:true}));
  await outerScrollRoom(page,80);
  const toolSearch=await panePosition(page,pane);
  await page.keyboard.press('Enter');
  const target=page.locator('[data-located="true"][data-item-id="job-details"]');
  await target.waitFor();
  assert.equal(await target.evaluate(node=>node.closest('details.tool-group')?.open),true);
  // Closing Find grows the transcript; its top edge is intentionally not fixed.
  await checkLocation(toolSearch,'center');
  assert.equal(await findTrigger.evaluate(node=>node===document.activeElement),true);
  await outerScrollRoom(page,null);
  await captureState(page,'chat.message.toolsOpen');
  await target.getByText('查看工具详情',{exact:true}).click();
  await target.locator('pre').filter({hasText:'Saved tool receipt job-77099'}).waitFor();
  await captureState(page,'chat.message.toolDetail');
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
  await captureTransition(page,{from:'chat.message.actions',to:'chat.message.selected',button:'划选消息文字',action:async()=>{
    await selectMessageText(page,body('turn-4'),excerpt);
    await addSelection.waitFor();
  }});
  const layouts=[await measureHistoryControls(page,directory,body('turn-4'),addSelection,'dark',excerpt)];
  await page.screenshot({path:path.join(out,'conversation-controls-wide-dark.png')});
  await page.setViewportSize(narrow);
  await sidebar.waitFor({state:'hidden'});
  const resized=await measureHistoryControls(page,directory,body('turn-4'),addSelection,'dark',excerpt);
  assert(Math.abs(resized.selection.left-layouts[0].selection.left)>100,'the selected text moves when the transcript layout changes');
  layouts.push(resized);
  await captureTransition(page,{from:'chat.message.selected',to:'chat.composer.draft',button:'添加到会话',action:async()=>{
    await addSelection.click();
    await addSelection.waitFor({state:'detached'});
  }});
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
  await captureTransition(page,{from:'chat.message.selected',to:'chat.message.actions',button:'Escape',action:async()=>{
    await page.keyboard.press('Escape');
    await addSelection.waitFor({state:'detached'});
  }});
  assert.equal(await composer.inputValue(),expectedDraft);
  await page.setViewportSize(wide);
  await sidebar.waitFor();
  const latest=page.getByTestId('agent-new-messages');
  await page.getByRole('button',{name:'回到最新记录',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:/回到最新记录|回到底部/}).count(),1);
  const previousTop=await chatScroll.evaluate(node=>node.scrollTop);
  await page.evaluate(()=>{window.__test.failNextLatest=true;});
  await captureTransition(page,{from:'chat.history.scrolled',to:'chat.history.paging',button:'回到最新记录',action:async()=>{
    await latest.press('Enter');
    await page.getByRole('button',{name:'正在读取最新记录…',exact:true}).waitFor();
  }});
  assert.equal(await latest.getAttribute('aria-busy'),'true');
  await captureTransition(page,{from:'chat.history.paging',to:'chat.history.navError',button:'分页回执失败',action:async()=>{
    await page.evaluate(()=>window.__test.rejectLatest());
    await page.getByRole('button',{name:'重试读取最新记录',exact:true}).waitFor();
  }});
  assert.equal(await chatScroll.evaluate(node=>node.scrollTop),previousTop);
  assert.equal(await row('turn-4').first().isVisible(),true);
  await page.evaluate(()=>{window.__test.deferRetryLatest=true;});
  await captureTransition(page,{from:'chat.history.navError',to:'chat.history.paging',button:'重试读取最新记录',action:async()=>{
   await latest.press('Enter');await page.getByRole('button',{name:'正在读取最新记录…',exact:true}).waitFor();
  }});
  await captureTransition(page,{from:'chat.history.paging',to:'chat.history.latest',button:'最新页回执成功',action:async()=>{
   await page.evaluate(()=>window.__test.finishLatest());await row('turn-2000').waitFor();
  }});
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
  await chatScroll.evaluate(node=>{node.scrollTop=0;});
  await page.getByRole('button',{name:/回到底部/}).waitFor();
  await findTrigger.press('Enter');await find.fill('350 K');
  const answer=page.getByRole('button',{name:/温度扫描.*350 K/});
  await answer.evaluate(node=>node.focus({preventScroll:true}));
  await outerScrollRoom(page,80);
  const answerSearch=await panePosition(page,pane);
  await page.keyboard.press('Enter');
  await row('turn-4').and(page.locator('[data-located="true"]')).waitFor();
  await checkLocation(answerSearch,'center');
  assert.equal(await findTrigger.evaluate(node=>node===document.activeElement),true);
  await outerScrollRoom(page,null);
  const menu=page.getByRole('button',{name:'会话菜单 · 温度扫描',exact:true});
  await menu.click();
  const archiveItem=page.getByRole('menuitem',{name:'归档会话',exact:true});
  const archivePending='归档请求已发出，尚未收到回执。操作菜单已收起，侧栏仍显示“温度扫描”，没有新增归档忙态。';
  await captureTransition(page,{from:'chat.menu.open',to:'chat.menu.archivePending',button:'归档会话',description:archivePending,action:async()=>{
   await archiveItem.click();await page.waitForFunction(()=>window.__test.fsmGate?.data.archived===true);
   await archiveItem.waitFor({state:'hidden'});assert(await menu.isVisible());
   await capturePendingCallback(page,{variant:'chat.menu.archivePending',method:'conversation.history.archive',data:{id:'deepseek:long-history',archived:true},description:archivePending});
  }});
  await captureTransition(page,{from:'chat.menu.archivePending',to:'chat.sidebar',button:'归档成功',action:async()=>{
   await page.evaluate(()=>window.__test.finishArchive());await menu.waitFor({state:'detached'});
  }});
  await page.getByTestId('open-conversation-search').click();
  const history=page.getByRole('dialog',{name:'搜索会话',exact:true});
  await history.getByRole('button',{name:'搜索聊天正文',exact:true}).click();
  await history.getByRole('searchbox',{name:'搜索聊天正文',exact:true}).fill('温区');
  const matches=history.getByRole('button',{name:/温度扫描.*已归档.*350 K/});await matches.waitFor();
  await captureState(page,'chat.history.searchResults');
  await matches.click();await history.waitFor({state:'detached'});
  await page.getByTestId('open-conversation-search').click();
  await history.getByText('已归档会话',{exact:true}).click();await captureState(page,'chat.history.archived');
  const restore=history.getByRole('button',{name:'恢复归档会话',exact:true});
  await captureTransition(page,{from:'chat.history.archived',to:'chat.menu.archivePending',button:'恢复归档会话',description:'恢复请求已发出，回执尚未返回，当前条目仍在归档分组。',action:async()=>{
   await restore.click();await page.waitForFunction(()=>window.__test.fsmGate?.data.archived===false&&!window.__test.fsmGate.settled);
   assert(await restore.isVisible());
  }});
  await captureTransition(page,{from:'chat.menu.archivePending',to:'chat.history.list',button:'归档或恢复成功',action:async()=>{
   await page.evaluate(()=>window.__test.finishArchive());await history.getByRole('button',{name:'会话菜单 · 温度扫描',exact:true}).waitFor();
  }});
  const historyTrigger=history.getByRole('button',{name:'会话菜单 · 温度扫描',exact:true});
  await captureTransition(page,{from:'chat.history.list',to:'chat.menu.open',button:'会话菜单',description:'点击弹窗内的会话行，菜单保持在搜索会话弹窗内。',action:async()=>{
   await historyTrigger.click();await history.getByRole('menu').waitFor();
  }});
  await captureTransition(page,{from:'chat.menu.open',to:'chat.history.list',button:'逃逸键、切焦点、外部点击／滚动',description:'第一次 Escape 仅关闭菜单，焦点回到弹窗内原会话的菜单按钮。',action:async()=>{
   await page.keyboard.press('Escape');await history.getByRole('menu').waitFor({state:'detached'});
   assert(await history.isVisible());assert(await historyTrigger.evaluate(button=>button===document.activeElement));
  }});
  await page.keyboard.press('Escape');
  await history.waitFor({state:'detached'});
  await menu.click();
  await page.getByRole('menuitem',{name:'删除对话 · 温度扫描',exact:true}).click();
  await page.getByRole('dialog',{name:'删除对话',exact:true}).getByRole('button',{name:'确认删除',exact:true}).click();
  await menu.waitFor({state:'detached'});
  await page.getByTestId('open-conversation-search').click();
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
