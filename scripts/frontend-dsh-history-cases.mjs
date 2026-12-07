import assert from 'node:assert/strict';
import path from 'node:path';

export async function frontendDshHistoryCases({check,out}){
 await check('chat-recovered-original-run-retries-and-shows-confirmed-local-submission',async page=>{
  const attemptId='c267a640-76d4-45e6-ae39-650af1fcb1cd',id='recovered-submit-'+attemptId;
  await page.evaluate(async({id,attemptId})=>{
   const f=window.__test,invoke=window.studio.invoke;
   const chat={id:'deepseek:replacement',provider:'deepseek',threadId:'replacement',name:'Recovered chat',projectId:'project',taskId:null};
   const originalRun={runId:'local-run',resourceId:'wsl:local',kind:'run',projectId:'project',sourceId:'local-source',attemptId};
   f.recovered={reads:[],errors:[],opened:[],checked:false};
   f.settings.agentProvider='deepseek';window.studio.conversationHistory=true;
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.history.page')return {conversation:chat,turns:[],before:null,atLatest:true,bookmarks:[],recoveredSubmissions:[{
     id,type:'mcpToolCall',tool:'submit_compute_run',recoveredSubmission:true,status:f.recovered.checked?'submitted':'unknown',
     originalRun:{...originalRun,...f.recovered.checked?{runStatus:'running'}:{}}
    }]};
    if(method==='compute.managed.observeToolRun'){
     f.recovered.reads.push(data);
     if(f.recovered.reads.length===1)throw Error('Original worker temporarily unavailable');
     f.recovered.checked=true;
     return {state:'observed',runStatus:'running',observedSourceId:originalRun.sourceId};
    }
    return invoke(method,data);
   };
   f.renderRecovered=()=>window.renderTest('Agent',{width:620,planningMode:false,onPlanningModeChange(){},context:'{}',
    onError:error=>f.recovered.errors.push(error.message),selectedLocalConversation:chat,sessionSelection:{nonce:1,conversation:chat},
    onOpenOriginalRun:(runId,_ref,sourceId)=>f.recovered.opened.push({runId,sourceId})});
   return f.renderRecovered();
  },{id,attemptId});
  const card=page.locator('[data-message-id="'+id+'"]'), group=page.getByTestId('tool-group');
  const read=page.getByTestId('agent-open-original-run');
  await card.getByText('提交结果待核对',{exact:true}).waitFor();
  await read.click();
  await page.waitForFunction(()=>window.__test.recovered.errors.length===1);
  await card.getByText('提交结果待核对',{exact:true}).waitFor();
  await read.click();
  await page.waitForFunction(()=>window.__test.recovered.opened.length===1);
  if(!(await group.evaluate(node=>node.open)))await group.locator('summary').first().click();
  await card.getByText('原作业服务已确认提交',{exact:true}).waitFor();
  assert.equal(await card.getByText('调度作业号',{exact:true}).count(),0);
  const observed=await page.evaluate(()=>window.__test.recovered);
  assert.deepEqual(observed.reads,[{attemptId},{attemptId}]);
  assert.deepEqual(observed.opened,[{runId:'local-run',sourceId:'local-source'}]);
  await page.evaluate(async()=>{window.testRoot.render(null);await new Promise(resolve=>requestAnimationFrame(resolve));return window.__test.renderRecovered();});
  await group.waitFor();if(!(await group.evaluate(node=>node.open)))await group.locator('summary').first().click();
  await card.getByText('原作业服务已确认提交',{exact:true}).waitFor();
  await page.screenshot({path:path.join(out,'recovered-original-local-submission.png')});
 });
 await check('chat-stored-tool-receipt-and-detail-survive-late-start',async page=>{
  const item={id:'same-tool',type:'mcpToolCall',tool:'describe_engine',status:'completed'};
  const threadId='stored-receipt',turnId='stored-receipt-turn';
  await page.evaluate(async({item,threadId,turnId})=>{
   const f=window.__test,invoke=window.studio.invoke;
   const chat={id:'deepseek:'+threadId,provider:'deepseek',threadId,name:'Stored tool receipt',projectId:null,taskId:null};
   f.lateTool={detail:[]};f.settings.agentProvider='deepseek';window.studio.conversationHistory=true;
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.history.page')return {conversation:chat,before:null,atLatest:true,bookmarks:[],turns:[{
     id:turnId,status:'completed',items:[{...item,studioDetail:true}]
    }]};
    if(method==='conversation.history.detail'){
     f.lateTool.detail.push(data);
     return {...item,result:{content:[{type:'text',text:'Completed engine description'}]}};
    }
    return invoke(method,data);
   };
   return window.renderTest('Agent',{width:620,planningMode:false,onPlanningModeChange(){},context:'{}',onError(){},
    selectedLocalConversation:chat,sessionSelection:{nonce:1,conversation:chat}});
  },{item,threadId,turnId});
  const group=page.getByTestId('tool-group');
  await group.getByText('已完成 1',{exact:true}).waitFor();
  await group.locator('summary').first().click();
  await page.evaluate(async({item,threadId,turnId})=>{
   const event={provider:'deepseek',method:'item/started',params:{threadId,turnId,item:{...item,status:'inProgress'}}};
   for(const callback of window.__test.events)callback(event);
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  },{item,threadId,turnId});
  const card=page.locator('[data-message-id="'+item.id+'"]');
  await card.getByText('已完成',{exact:true}).waitFor();
  await card.getByText('查看工具详情',{exact:true}).click();
  await card.getByText(/Completed engine description/).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__test.lateTool.detail),[{conversationId:'deepseek:'+threadId,turnId,itemId:item.id}]);
 });
 await check('dsh-tool-receipts-live-and-restored',async page=>{
  const threadId='receipt-thread',turnId='receipt-turn',tool='submit_compute_run';
  const originalRun={runId:'run-one',resourceId:'ssh:A',kind:'cluster-run',projectId:'fixture-project',sourceId:'original-source',attemptId:'submit-one',toolCallId:'dsh-call-'+'1'.repeat(64)};
  const item=(id,status,extra={})=>({id,type:'mcpToolCall',server:'gpusampling',tool,status,...extra});
  const items=[item('unstarted','notStarted',{recoveryCode:'TOOL_NOT_STARTED'}),item('lost','unknown',{recoveryCode:'TOOL_OUTCOME_UNKNOWN',originalRun})];
  await page.evaluate(async({threadId,turnId,items})=>{
   const f=window.__test,invoke=window.studio.invoke;f.settings.agentProvider='deepseek';
   f.chat={id:'deepseek:'+threadId,provider:'deepseek',threadId,name:'Submission recovery'};f.turns=[{id:turnId,status:'failed',items}];
   localStorage.setItem('studio.conversation',f.chat.id);
   window.studio.invoke=async(method,data)=>{
    if(method==='compute.managed.observeToolRun'){f.originalRead=data;return {state:'observed',jobId:'314',observedSourceId:'verified-serving-source'};}
    if(method==='conversation.list')return [f.chat];
    if(method==='conversation.select'||method==='conversation.remember')return f.chat;
    if(method==='worker.restore')return {status:'disconnected',reason:'project_missing',conversationId:f.chat.id,checkedAt:1};
    if(method==='agent.rpc'&&['thread/read','thread/resume'].includes(data.method))return {thread:{id:threadId,turns:f.turns},model:'fixture-model'};
    return invoke(method,data);
   };
   return window.renderTest('App');
  },{threadId,turnId,items});
  const badge=(id,label)=>page.locator('[data-message-id="'+id+'"] .activity-heading').getByText(label,{exact:true});
  await badge('unstarted','未开始').waitFor();await badge('lost','待核对').waitFor();
  await page.getByTestId('agent-open-original-run').click();
  await page.waitForFunction(()=>!!window.__test.originalRead);
  assert.deepEqual(await page.evaluate(()=>window.__test.originalRead),{toolCallId:originalRun.toolCallId});
  const group=page.getByTestId('tool-group');
  if(!(await group.evaluate(el=>el.open)))await group.locator('summary').first().click();
  await badge('lost','已提交').waitFor();await page.getByText('314',{exact:true}).waitFor();
  const submitted=item('lost','submitted',{originalRun:{...originalRun,jobId:'314'}});
  await page.evaluate(({threadId,turnId,submitted})=>{
   window.__test.turns[0].items[1]=submitted;
   for(const fn of window.__test.events)fn({provider:'deepseek',method:'studio/toolReceipt',params:{threadId,turnId,item:submitted}});
  },{threadId,turnId,submitted});
  // The warning group may collapse once every uncertain operation is reconciled.
  if(!(await group.evaluate(el=>el.open)))await group.locator('summary').first().click();
  await badge('lost','已提交').waitFor();await page.getByText('314',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute'||c.data?.method==='turn/start').length),0);
  await page.evaluate(async()=>{window.testRoot.render(null);await new Promise(resolve=>requestAnimationFrame(resolve));return window.renderTest('App');});
  await group.waitFor();if(!(await group.evaluate(el=>el.open)))await group.locator('summary').first().click();
  await badge('unstarted','未开始').waitFor();await badge('lost','已提交').waitFor();
  await page.getByText('314',{exact:true}).waitFor();
  const conflicted=item('lost','unknown',{originalRun:{...originalRun,reconciliationEvidence:{conflict:'job_id_mismatch',job_ids:['314','315']}}});
  await page.evaluate(({threadId,turnId,conflicted})=>{
   window.__test.turns[0].items[1]=conflicted;
   for(const fn of window.__test.events)fn({provider:'deepseek',method:'studio/toolReceipt',params:{threadId,turnId,item:conflicted}});
  },{threadId,turnId,conflicted});
  await badge('lost','待核对').waitFor();await page.getByText('314, 315',{exact:true}).waitFor();
  await page.evaluate(async()=>{window.testRoot.render(null);await new Promise(resolve=>requestAnimationFrame(resolve));return window.renderTest('App');});
  await badge('lost','待核对').waitFor();await page.getByText('314, 315',{exact:true}).waitFor();
  await page.screenshot({path:path.join(out,'original-tool-receipts.png')});
  await page.evaluate(async()=>{
   const f=window.__test;
   window.testRoot.render(null);await new Promise(resolve=>requestAnimationFrame(resolve));
   return window.renderTest('Agent',{width:620,planningMode:false,onPlanningModeChange(){},context:'{}',onError(){},
    selectedLocalConversation:f.chat,sessionSelection:{nonce:1,conversation:f.chat},
    onOpenOriginalRun:(id,ref,verifiedSourceId)=>{f.openedOriginal={id,sourceId:ref.sourceId,verifiedSourceId};}});
  });
  await page.getByTestId('agent-open-original-run').click();
  await page.waitForFunction(()=>!!window.__test.openedOriginal);
  assert.deepEqual(await page.evaluate(()=>window.__test.openedOriginal),{id:'run-one',sourceId:originalRun.sourceId,verifiedSourceId:'verified-serving-source'});
 });
 await check('dsh-history-experience-repeated-sdk-id-preserves-two-turns-live-and-replay',async page=>{
  // Run the actual Node-side adapter against controlled SDK frames. The renderer
  // receives its real public events; no provider module enters the renderer.
  const {DshBridge,dshPublicItemId,normalizeDshPublicTurns}=await import('../agent/providers/dsh.mjs');
  const threadId='dsh-history-fixture',questions=['First repeated-id question','A short follow-up question'],texts=['First opening. First complete final summary stays intact.','Second partial reply becomes a complete final answer.'];
  const store=new Map(),bridge=new DshBridge({root:'.',catalog:{get:(kind,id)=>store.get(kind+':'+id),put:(kind,id,value)=>store.set(kind+':'+id,structuredClone(value))},credential:()=>({apiKey:'inert-fixture-never-used'}),worker:()=>null});
  const session={schemaVersion:1,harness:'dsh',id:threadId,nativeId:'synthetic-sdk-session',name:'Saved DeepSeek history',turns:[],updatedAt:1},events=[];bridge.sessions.set(threadId,session);bridge.on('event',event=>events.push(structuredClone(event)));
  const segments=[];
  for(let index=0;index<2;index++){
   const turn={id:'turn-'+index,status:'inProgress',items:[{id:'same-native-user-id',type:'userMessage',content:[{type:'text',text:questions[index]}]}]},active={turn,output:false};session.turns.push(turn);bridge.activeTurns.set(threadId,active);events.length=0;
   bridge.receive({method:'studio/dshText',params:{sessionId:session.nativeId,attemptId:'repeated-native-attempt',text:index?texts[index].slice(0,20):texts[index]}});const partial=structuredClone(events);events.length=0;
   bridge.sessionEvent({sessionId:session.nativeId,event:{type:'assistant/message',data:{stream:{attemptId:'repeated-native-attempt'},message:{id:'same-native-message-id',content:[{type:'text',text:texts[index]}]}}}});bridge.finish(session,active,'completed');segments.push({partial,completed:structuredClone(events)});
  }
  const legacy=questions.map((text,index)=>({id:'turn-'+index,status:'completed',items:[{id:'same-native-user-id',type:'userMessage',content:[{type:'text',text}]},{id:'repeated-native-attempt',type:'agentMessage',text:texts[index]}]})),original=structuredClone(legacy),replayed=normalizeDshPublicTurns(threadId,legacy);
  assert.deepEqual(legacy,original);const ids=[0,1].map(index=>dshPublicItemId(threadId,'turn-'+index,'agentMessage','repeated-native-attempt'));assert.notEqual(ids[0],ids[1]);assert.equal(segments[0].partial[0].params.itemId,ids[0]);assert.equal(segments[1].partial[0].params.itemId,ids[1]);assert.deepEqual(replayed.map(turn=>turn.items[1].id),ids);bridge.close();
  await page.evaluate(async({threadId,questions,texts,replayed})=>{
   const f=window.__test,original=window.studio.invoke;f.settings.agentProvider='deepseek';f.dshChat={id:'deepseek:'+threadId,provider:'deepseek',threadId,name:'Saved DeepSeek history',projectId:null,taskId:null};f.dshTurns=[];f.dshStarts=0;f.dshReplayed=replayed;localStorage.setItem('studio.conversation',f.dshChat.id);
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.list')return [f.dshChat];if(method==='conversation.select'||method==='conversation.remember')return f.dshChat;
    if(method==='worker.restore')return {status:'disconnected',reason:'project_missing',conversationId:f.dshChat.id,checkedAt:1};
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {model:'fixture-model',thread:{id:threadId,turns:f.dshTurns}};
    if(method==='agent.rpc'&&data.method==='turn/start'){f.calls.push({method,data});return {turn:{id:'turn-'+f.dshStarts++}};}
    return original(method,data);
   };return window.renderTest('App');
  },{threadId,questions,texts,replayed});
  const send=async(text,count)=>{await page.locator('.composer textarea').fill(text);await page.getByRole('button',{name:'发送',exact:true}).click();await page.waitForFunction(count=>window.__test.dshStarts===count,count);};
  const emit=async events=>page.evaluate(events=>{for(const event of events)window.__test.events.forEach(fn=>fn(event));},events);
  await page.locator('.composer textarea').waitFor();await page.waitForFunction(()=>document.querySelector('.agent-panel')?.textContent.includes('DeepSeek API'));await send(questions[0],1);await emit([...segments[0].partial,...segments[0].completed]);await page.locator('[data-message-id="'+ids[0]+'"]').getByText(texts[0],{exact:true}).waitFor();await send(questions[1],2);await emit(segments[1].partial);await page.locator('[data-message-id="'+ids[1]+'"]').waitFor();assert.equal(await page.locator('[data-message-id="'+ids[0]+'"] .message-text').innerText(),texts[0]);
  const chronological=async()=>page.locator('.chat-scroll .message .message-text').allTextContents();let visible=await chronological();assert(visible.indexOf(texts[0])<visible.indexOf(questions[1]));assert.equal(visible.filter(text=>text===texts[0]).length,1);await page.screenshot({path:path.join(out,'dsh-two-turn-partial-preserves-first-final.png'),timeout:20000});
  await emit(segments[1].completed);await page.locator('[data-message-id="'+ids[1]+'"]').getByText(texts[1],{exact:true}).waitFor();await page.locator('.composer textarea').fill('Keep my third unsent draft');
  await page.evaluate(async()=>{window.__test.dshTurns=window.__test.dshReplayed;window.testRoot.render(null);await new Promise(resolve=>requestAnimationFrame(resolve));return window.renderTest('App');});
  await page.locator('[data-message-id="'+ids[0]+'"]').waitFor();await page.locator('[data-message-id="'+ids[1]+'"]').waitFor();visible=await chronological();assert.deepEqual(visible,[questions[0],texts[0],questions[1],texts[1]]);assert.equal(await page.locator('.composer textarea').inputValue(),'Keep my third unsent draft');assert.equal(await page.evaluate(()=>window.__test.dshStarts),2);assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute').length),0);await page.screenshot({path:path.join(out,'dsh-two-turn-replayed-history.png')});
 });
}
