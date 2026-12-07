import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {TaskRecords} from '../../agent/sessions/task-records.mjs';
import {ConversationAgentHub} from '../../agent/providers/conversation-agent-hub.mjs';
import {createConversationHistory,stableHistoryTurns} from '../../agent/sessions/conversation-history.mjs';
import {assertRpc} from '../../contracts/transport-policy.mjs';
import {constrainedRequest} from '../../desktop/platform/codex-isolation.mjs';
import {replayMessages} from '../../frontend/features/conversations/message-mapping.mjs';
import {attachmentHeader} from '../../contracts/agent/chat-attachments.mjs';
import {dshToolCallId} from '../../agent/providers/dsh-policy.mjs';
import {toolAttemptNamespace} from '../../contracts/compute/run-operation-receipt.mjs';
import {desktopNotificationTurns} from '../../agent/sessions/wake-delivery.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

function fixture(t,nativeRequest){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimatterlab-history-'));
 const catalog=new Catalog(root),events=[],records=new TaskRecords(catalog,event=>events.push(event));
 const denied=()=>{throw Error('Unexpected provider or compute side effect');};
 const authCodex=new EventEmitter();authCodex.close=()=>{};
 const agents=new ConversationAgentHub({catalog,root,authCodex,initialProvider:'deepseek',createCodex:denied,vault:{get:denied},settings:()=>({}),worker:denied,fetchApi:denied});
 const history=createConversationHistory({catalog,records,agents,nativeRequest:nativeRequest||denied});
 t.after(()=>{agents.close();catalog.db.close();fs.rmSync(root,{recursive:true,force:true});});
 return {root,catalog,records,agents,history,events};
}
const turns=(length,term=4)=>Array.from({length},(_,index)=>({
 id:'turn-'+(index+1),status:'completed',
 items:[
  {id:'old-user',type:'userMessage',content:[{type:'text',text:index===term?'用 350 K 温区比较复现实验':'Input '+(index+1)},{type:'text',text:'[AIMatterLab workspace context]\nprivate-project-secret'}]},
  {id:'old-answer',type:'agentMessage',text:index===term?'温度 350 K 已记录。':'Reply '+(index+1)},
  {id:'old-tool',type:'mcpToolCall',tool:'submit_cluster_run',status:'completed',result:{content:[{type:'text',text:JSON.stringify({job_id:index===term?'job-77099':'other-'+(index+1),diagnostic:'tool-output-hidden-'+('z'.repeat(1500))})}]}},
 ],
}));

test('legacy entries without an item ID cannot overwrite genuine items on the same turn',()=>{
 const [turn]=stableHistoryTurns([{items:[
  {type:'userMessage',text:'First message'},
  {id:'legacy-item:0',type:'agentMessage',text:'Second message'},
 ]}]);
 assert.deepEqual(turn.items.map(item=>item.text),['First message','Second message']);
 assert.notEqual(turn.items[0].id,turn.items[1].id);
});

test('native history lookup and search stop when the provider cycles through cursors',async t=>{
 const calls=[];
 const {records,history}=fixture(t,async(method,params)=>{
  calls.push(method);
  assert(calls.length<=6,'cursor cycle resulted in repeated reads');
  return {data:[],nextCursor:params.cursor==='first'?'second':'first'};
 });
 const chat=records.remember({provider:'codex',threadId:'cyclic-history'});
 await assert.rejects(history.locate({conversationId:chat.id,turnId:'missing'}),/Invalid provider history cursor/);
 assert.deepEqual(await history.search({conversationId:chat.id,query:'missing'}),{matches:[],unavailable:1});
 assert.deepEqual(calls,[...Array(3).fill('thread/turns/list'),...Array(3).fill('thread/items/list')]);
});

test('native conversation pages reject non-advancing cursors without losing valid history', async t => {
 let reply, requests;
 const {records,history}=fixture(t,async (method,params)=>{
  assert.equal(method,'thread/turns/list');
  requests.push(params.cursor);
  return reply;
 });
 await checkGenerated(async ({string,index})=>{
  const cursor=string('abcd0123-_',4,45);
  const chat=records.remember({provider:'codex',threadId:'paging-property-'+index});
  const first={id:'newest-'+index,status:'completed',items:[]};
  const older={id:'older-'+index,status:'completed',items:[]};
  requests=[];
  reply={data:[first],nextCursor:cursor};
  const newest=await history.page({conversationId:chat.id});
  assert.deepEqual(newest.turns,[first]);
  await assert.rejects(history.page({conversationId:chat.id,before:newest.before}),/Invalid provider history cursor/);
  reply={data:[older],nextCursor:null};
  const last=await history.page({conversationId:chat.id,before:newest.before});
  assert.deepEqual(last.turns,[older]);
  assert.equal(last.before,null);
  assert.deepEqual(requests,[undefined,cursor,cursor]);
 });
});

test('native history projection keeps a terminal turn and its full text during late live overlays', async t => {
 let persisted, live;
 const {records,agents,history}=fixture(t,async (method,params)=>{
  assert.equal(method,'thread/turns/list');
  assert.equal(params.threadId,live.threadId);
  return {data:[persisted],nextCursor:null};
 });
 agents.historySession=(provider,threadId)=>provider==='codex'&&threadId===live.threadId?{turn:live.turn}:null;
 await checkGenerated(async ({integer,pick,string,index})=>{
  const chat=records.remember({provider:'codex',threadId:'live-history-property-'+index});
  const text=string('abc中文123',8,40),prefixLength=integer(1,text.length-1);
  const answer={type:'agentMessage',id:'answer',text};
  const user={type:'userMessage',id:'user',content:[{type:'text',text:'Fixture question'}]};
  const status=pick(['completed','failed','interrupted','cancelled','canceled']);
  persisted={id:'turn-'+index,status,items:[user,answer]};
  live={threadId:chat.threadId,turn:{id:persisted.id,status:'inProgress',items:[{...answer,text:text.slice(0,prefixLength)}]}};
  const stale=await history.page({conversationId:chat.id});
  assert.equal(stale.turns[0].status,status);
  assert.deepEqual(stale.turns[0].items,[{id:user.id,type:user.type,content:user.content},{id:answer.id,type:answer.type,text}]);

  persisted={...persisted,status:'inProgress'};
  const extension=text+string('abc中文123',1,20);
  live.turn={...live.turn,status:'completed',items:[{...answer,text:extension}]};
  const newer=await history.page({conversationId:chat.id});
  assert.equal(newer.turns[0].status,'completed');
  assert.equal(newer.turns[0].items[1].text,extension);
  assert.equal(persisted.items[1].text,text);
 });
});

for(const source of ['native','native fallback','stored'])test(`a late live tool start cannot erase the ${source} tool receipt or its detail`,async t=>{
 const pending={id:'same-tool',type:'mcpToolCall',tool:'describe_engine',status:'inProgress'};
 const completed={...pending,status:'completed',result:{content:[{type:'text',text:'engine description'}]}};
 const saved={id:'same-turn',status:'completed',items:[completed]};
 const turn={...saved,status:'inProgress',items:[pending]};
 const provider=source==='stored'?'deepseek':'codex';
 const {records,agents,history}=fixture(t,async(method,params)=>{
  assert.equal(params.threadId,chat.threadId);
  if(method==='thread/turns/list')return {data:[saved],nextCursor:null};
  assert.equal(method,'thread/items/list');
  assert.equal(params.turnId,saved.id);
  if(source==='native fallback')throw Object.assign(Error('Method not supported'),{rpcResponse:true,rpcCode:-32601});
  return {data:[{turnId:saved.id,item:completed}],nextCursor:null};
 });
 const chat=records.remember({provider,threadId:'tool-history-'+source});
 agents.historySession=(p,id)=>p===provider&&id===chat.threadId?{turn}:null;
 agents.readLocalConversationHistory=async(p,id)=>({id,provider:p,turns:[saved]});
 const page=await history.page({conversationId:chat.id});
 assert.equal(page.turns[0].status,'completed');
 assert.equal(page.turns[0].items[0].status,'completed');
 assert.equal(page.turns[0].items[0].result,undefined);
 const anchor={conversationId:chat.id,turnId:saved.id,itemId:completed.id};
 const detail=await history.detail(anchor);
 assert.equal(detail.status,'completed');
 assert.deepEqual(detail.result,completed.result);
});

test('local DSH first page, stable before cursor, precise Chinese and job searches, deletion and reversible archive',async t=>{
 const {catalog,records,history,agents}=fixture(t),chat=records.remember({provider:'deepseek',threadId:'saved-dsh',projectId:'research',name:'温度扫描'});
 const other=records.remember({provider:'deepseek',threadId:'other-project',projectId:'separate',name:'另一项目'});
 const transcripts=turns(2000),save=(id,turns)=>catalog.put('deepseek-dsh-history',id,{id,provider:'deepseek',schemaVersion:1,harness:'dsh',turns});
 save(chat.threadId,transcripts);save(other.threadId,turns(4,0));
 const fullRead=agents.readLocalConversationHistory.bind(agents);
 agents.readLocalConversationHistory=()=>{throw Error('The initial and older DSH pages must not hydrate the whole transcript into main');};
 const started=performance.now(),first=await history.page({conversationId:chat.id}),elapsed=performance.now()-started;
 const bytes=Buffer.byteLength(JSON.stringify(first));
 t.diagnostic(JSON.stringify({fixture:'2000 turns, SQLite saved DSH',receivedTurns:first.turns.length,bytes,elapsedMs:Math.round(elapsed)}));
 assert.equal(first.turns.length,30);assert.equal(first.turns[0].id,'turn-1971');assert.equal(first.turns.at(-1).id,'turn-2000');
 assert(bytes<45000);assert.doesNotMatch(JSON.stringify(first),/tool-output-hidden|private-project-secret/);
 assert.equal(first.turns[0].items.at(-1).studioDetail,true);
 save(chat.threadId,[...transcripts,{id:'live-2001',status:'inProgress',items:[]}]);
 const older=await history.page({conversationId:chat.id,before:first.before});
 assert.equal(older.turns[0].id,'turn-1941');assert.equal(older.turns.at(-1).id,'turn-1970');
 agents.readLocalConversationHistory=fullRead;
 await assert.rejects(history.page({conversationId:other.id,before:first.before}),/Invalid history cursor/);
 const body=await history.search({projectId:'research',query:'350 K'});
 assert.equal(body.unavailable,0);assert.equal(body.matches.length,2);assert(body.matches.every(match=>match.conversationId===chat.id&&match.turnId==='turn-5'&&match.snippet.includes('350 K')));
 const job=await history.search({conversationId:chat.id,query:'job-77099'});
 assert.deepEqual(job.matches.map(({turnId,snippet})=>[turnId,snippet]),[['turn-5','job-77099']]);
 const {name,snippet,archived,...anchor}=job.matches[0];
 const found=await history.locate(anchor),item=await history.detail(anchor);
 assert(found.turns.find(turn=>turn.id===anchor.turnId).items.some(item=>item.id===anchor.itemId));
 assert.equal(item.studioDetail,undefined);assert.match(item.result.content[0].text,/job-77099/);
 assert.deepEqual(await history.search({projectId:'research',query:'private-project-secret'}),{matches:[],unavailable:0});
 assert.deepEqual(await history.search({projectId:'research',query:'tool-output-hidden'}),{matches:[],unavailable:0});
 const [bookmark]=await history.setBookmark({...anchor,bookmarked:true});
 assert.equal(bookmark.snippet,'job-77099');assert.deepEqual(await history.setBookmark({...anchor,bookmarked:false}),[]);
 assert.equal(history.archive({id:chat.id,archived:true}).archived,true);
 assert.equal((await history.search({projectId:'research',query:'job-77099'})).matches[0].archived,true);
 assert.equal(history.archive({id:chat.id,archived:false}).archived,false);
 records.remove(chat.id);history.forget(chat.id);
 assert.deepEqual(await history.search({projectId:'research',query:'350 K'}),{matches:[],unavailable:0});
 await assert.rejects(history.locate(anchor),/Unknown conversation/);
});

test('saved display pages refresh after receipt changes, remote catalog writes, and rollback',t=>{
 const {root,catalog,agents}=fixture(t),provider='deepseek',threadId='history-revisions';
 const toolCallId=dshToolCallId('fixture-native-session',1,1,'fixture-call');
 const older=Array.from({length:300},(_,index)=>({id:`old-${index}`,status:'completed',items:[]}));
 const row={id:threadId,provider,schemaVersion:1,harness:'dsh',turns:[...older,{id:'fixture-turn',status:'completed',items:[
  {id:'assistant',type:'agentMessage',text:'Original text'},
  {id:'tool',type:'mcpToolCall',tool:'submit_compute_run',status:'completed',toolCallId,arguments:{resource_id:'resource',run_id:'run'}},
 ]}]};
 const kind='deepseek-dsh-history';
 catalog.put(kind,threadId,row);
 const original=catalog.historyPage.bind(catalog);let physicalReads=0;
 catalog.historyPage=(...args)=>{physicalReads++;return original(...args);};
 const read=()=>agents.readSavedHistoryPage(provider,threadId,undefined,30).turns.at(-1).items;
 const first=read();first[0].text='Changed by caller';
 assert.equal(read()[0].text,'Original text');
 if(catalog.readRevision()!=null)assert.equal(physicalReads,1);

 catalog.put(toolAttemptNamespace,toolCallId,{toolCallId,provider,threadId,chatTurnId:'fixture-turn',toolName:'submit_compute_run',
  resourceId:'resource',runId:'run',kind:'cluster-run',sourceId:'worker-source',projectId:null,workerProjectId:'workflow-scope-'+'a'.repeat(48),attemptId:'attempt',state:'observed',jobId:'82'});
 assert.equal(read()[1].status,'submitted');
 assert.equal(read()[1].originalRun.jobId,'82');
 assert.equal(read()[1].originalRun.projectId,'workflow-scope-'+'a'.repeat(48));

 const writer=new Catalog(root);
 try{
  row.turns.at(-1).items[0].text='Updated by another connection';
  writer.put(kind,threadId,row);
  assert.equal(read()[0].text,'Updated by another connection');
 }finally{writer.db.close();}
 assert.throws(()=>catalog.transaction(()=>{
  row.turns.at(-1).items[0].text='Provisional text';catalog.put(kind,threadId,row);
  assert.equal(read()[0].text,'Provisional text');
  throw Error('rollback');
 }),/rollback/);
 assert.equal(read()[0].text,'Updated by another connection');
});

test('live DSH pages and directories preserve history cursors, credentials, and append races',async t=>{
 const {catalog,records,history,agents,root}=fixture(t);
 async function reference(run){
  const project=agents.readSavedHistoryPage;
  agents.readSavedHistoryPage=()=>null;
  try{return await run();}finally{agents.readSavedHistoryPage=project;}
 }
 for(const provider of ['deepseek','compatible']){
  const chat=records.remember({provider,threadId:`live-history-${provider}`,projectId:'scope'});
  const entry=agents.entry(provider,chat.threadId),bridge=entry.hub.ensureBridge(provider);
  const secret='previous credential sample';
  if(provider==='compatible')bridge.boundCredentials.set('old-profile',secret);
  else bridge.getCredential=()=>({apiKey:secret});
  const session={id:chat.threadId,provider,schemaVersion:1,harness:'dsh',nativeId:'fixture-native',turns:turns(145)};
  session.turns.at(-1).items[1].text='Answer '+secret;
  bridge.sessions.set(chat.threadId,session);
  const read=(method,extra={})=>history[method]({conversationId:chat.id,...extra});
  for(const method of ['page','directory']){
   const expected=await reference(()=>read(method)),actual=await read(method);
   assert.deepEqual(actual,expected);
   assert.doesNotMatch(JSON.stringify(actual),/previous credential sample/);
   assert(actual.before);
   const appended=turns(session.turns.length+1).at(-1);session.turns.push(appended);
   const older=await read(method,{before:actual.before});
   assert.deepEqual(older,await reference(()=>read(method,{before:actual.before})));
   assert.deepEqual(await read(method),await reference(()=>read(method)));
  }
  const page=await read('page'),old=session.turns.at(-1).items[1].text;
  page.turns.at(-1).items[1].text='mutated receipt';
  assert.equal(session.turns.at(-1).items[1].text,old);
  const last=session.turns.at(-1),toolCallId=dshToolCallId(provider+'-native',1,1,'tool');
  last.items.push({id:'submit',type:'mcpToolCall',tool:'submit_compute_run',status:'inProgress',toolCallId,arguments:{resource_id:'resource',run_id:'run'}});
  entry.liveTurn={id:last.id,status:'inProgress',items:[{id:'user-live',type:'userMessage',text:'Late editor state'}]};
  assert.deepEqual(await read('directory'),await reference(()=>read('directory')));
  assert.deepEqual(await read('page'),await reference(()=>read('page')));
  const publisher=new Catalog(root);
  try{
   const row={toolCallId,provider,threadId:'another-session',chatTurnId:last.id,toolName:'submit_compute_run',
    resourceId:'resource',runId:'run',kind:'cluster-run',sourceId:'worker-source',projectId:'scope',attemptId:'attempt',state:'observed',jobId:'45'};
   publisher.put(toolAttemptNamespace,toolCallId,row);
   assert.equal((await read('page')).turns.at(-1).items.at(-1).status,'inProgress');
   publisher.put(toolAttemptNamespace,toolCallId,{...row,threadId:chat.threadId});
   assert.equal((await read('page')).turns.at(-1).items.at(-1).originalRun.jobId,'45');
   assert.deepEqual(await read('page'),await reference(()=>read('page')));
  }finally{publisher.db.close();entry.liveTurn=undefined;}
  let fullReads=0;
  const full=agents.readLocalConversationHistory;
  agents.readLocalConversationHistory=(...args)=>{fullReads++;return full.call(agents,...args);};
  await read('page');await read('directory');assert.equal(fullReads,0);
  // Notifications, a stream whose turn has not arrived in the transcript, and
  // ambiguous IDs use the former full projection instead of shifting boundaries.
  entry.liveTurn={id:'pending-stream',status:'inProgress',items:[{id:'stream-answer',type:'agentMessage',text:'Partial'}]};
  assert.deepEqual(await read('page'),await reference(()=>read('page')));assert.equal(fullReads,2);
  entry.liveTurn=undefined;
  catalog.put('agent-service-notification',provider+'-note',{id:provider+'-note',provider,threadId:chat.threadId,createdAt:3,text:'Recorded notice'});
  assert.deepEqual(await read('directory'),await reference(()=>read('directory')));assert.equal(fullReads,4);
  catalog.remove('agent-service-notification',provider+'-note');
  session.turns.at(-1).id=session.turns[0].id;
  assert.deepEqual(await read('page'),await reference(()=>read('page')));assert.equal(fullReads,6);
  session.turns.at(-1).id=secret;
  assert.deepEqual(await read('page'),await reference(()=>read('page')));assert.equal(fullReads,8);
  await assert.rejects(read('page',{before:JSON.stringify([chat.id,'local','missing-turn'])}),/History changed/);
  agents.readLocalConversationHistory=full;
 }
});

test('an existing history catalog remains readable while a writer prevents creating the optional notice index',t=>{
 const {root,catalog}=fixture(t),kind='agent-service-notification',threadId='target';
 catalog.put(kind,'kept',{id:'kept',provider:'deepseek',threadId,text:'Original notice',createdAt:1});
 catalog.put(kind,'unrelated',{id:'unrelated',provider:'qwen',threadId,text:'Other provider',createdAt:2});
 catalog.db.exec('DROP INDEX agent_service_notification_owner');
 const expected=catalog.transaction(()=>{
  const reader=new Catalog(root);
  try{
   assert.equal(reader.serviceNotificationsForConversation('deepseek',threadId),undefined);
   return desktopNotificationTurns(reader,'deepseek',threadId);
  }finally{reader.db.close();}
 });
 assert.deepEqual(expected.map(turn=>turn.id),['service:kept']);
 const reopened=new Catalog(root);
 try{
  assert.equal(reopened.serviceNotificationsForConversation('deepseek',threadId).length,1);
  assert.deepEqual(desktopNotificationTurns(reopened,'deepseek',threadId),expected);
 }finally{reopened.db.close();}
});

test('turn directory projects bounded user titles and reaches an older persisted turn by its history identity',async t=>{
 const {catalog,records,history,agents}=fixture(t);
 const chat=records.remember({provider:'deepseek',threadId:'directory',projectId:'research',name:'目录'});
 const other=records.remember({provider:'deepseek',threadId:'unrelated',projectId:'separate',name:'其他对话'});
 const source=turns(125);
 source[0].items[0].content[0].text='第一条问题\n\n在 350 K 使用 Bearer private-token';
 const file={id:'88462032-8c3a-4a3b-9382-c456990ad88d',name:'private-file-name.txt',kind:'text',mimeType:'text/plain',size:10};
 source[1].items[0].content=[{type:'text',text:attachmentHeader+'\n'+JSON.stringify([file])+'\nprivate-file-content'}];
 source[2].items[0].content=[{type:'text',text:'[AIMatterLab scheduled service notification notice]\nPrivate scheduled notice'}];
 source[124].items[0].content[0].text='X'.repeat(119)+'😀 text past limit';
 const save=()=>catalog.put('deepseek-dsh-history',chat.threadId,{id:chat.threadId,provider:'deepseek',schemaVersion:1,harness:'dsh',turns:source});
 save();
 const readLocal=agents.readLocalConversationHistory.bind(agents);
 agents.readLocalConversationHistory=()=>{throw Error('Directory pages must not hydrate the entire persisted transcript');};
 const latest=await history.directory({conversationId:chat.id});
 assert.equal(latest.entries.length,100);
 assert.deepEqual(latest.entries[0],{turnId:'turn-26',title:'Input 26'});
 assert.deepEqual(latest.entries.at(-1),{turnId:'turn-125',title:'X'.repeat(119)+'…'});
 assert.doesNotMatch(JSON.stringify(latest),/tool-output-hidden|private-project-secret|Reply/);
 source.push(turns(126).at(-1));save();
 await assert.rejects(history.directory({conversationId:other.id,before:latest.before}),/Invalid history cursor/);
 await assert.rejects(history.directory({conversationId:chat.id,before:latest.before,threadId:other.threadId}),/Invalid history directory request/);
 const older=await history.directory({conversationId:chat.id,before:latest.before});
 assert.equal(older.before,null);
 assert.deepEqual(older.entries.slice(0,3),[
  {turnId:'turn-1',title:'第一条问题 在 350 K 使用 Bearer [redacted]'},
  {turnId:'turn-2',title:''},
  {turnId:'turn-4',title:'Input 4'},
 ]);
 assert.equal(older.entries.at(-1).turnId,'turn-25');
 assert.doesNotMatch(JSON.stringify(older),/private-file|private-token|Private scheduled notice/);
 agents.readLocalConversationHistory=readLocal;
 const page=await history.page({conversationId:chat.id});
 const anchor={conversationId:chat.id,turnId:older.entries[0].turnId};
 assert(!page.turns.some(turn=>turn.id===anchor.turnId));
 assert((await history.locate(anchor)).turns.some(turn=>turn.id===anchor.turnId));
});

test('native Codex uses the real cursor sequence and bounded exact fork while source keeps later turns',async t=>{
 const source=turns(2000),calls=[],known=new Map([['source',source]]);
 const {records,history,catalog}=fixture(t,async(method,params)=>{
  calls.push({method,params});
  const items=known.get(params.threadId);assert(items,'native request host is scoped to a known thread');
  if(method==='thread/turns/list'){
   const end=params.cursor?items.findIndex(turn=>turn.id===params.cursor):items.length;
   const start=Math.max(0,end-params.limit);
   return {data:items.slice(start,end).reverse(),nextCursor:start?items[start].id:null};
  }
  if(method==='thread/fork'){
   const count=items.findIndex(turn=>turn.id===params.lastTurnId)+1;
   known.set('new-branch',items.slice(0,count));return {thread:{id:'new-branch',forkedFromId:'source'}};
  }
  throw Error('Unexpected native request '+method);
 });
 const chat=records.remember({provider:'codex',threadId:'source',projectId:'research',name:'原实验',taskId:'original-task'});
 const first=await history.page({conversationId:chat.id});
 assert.equal(first.turns.length,30);assert.equal(calls.length,1);assert.deepEqual(calls[0].params,{threadId:'source',limit:30,sortDirection:'desc',itemsView:'summary'});
 source.push({id:'turn-2001',status:'inProgress',items:[]});
 const older=await history.page({conversationId:chat.id,before:first.before});
 assert.equal(older.turns.at(-1).id,'turn-1970');
 const output=await history.branch({conversationId:chat.id,turnId:'turn-4',itemId:'old-answer'});
 assert.deepEqual(calls.find(call=>call.method==='thread/fork')?.params,{threadId:'source',lastTurnId:'turn-4',excludeTurns:true});
 assert.deepEqual(known.get('new-branch').map(turn=>turn.id),['turn-1','turn-2','turn-3','turn-4']);assert.equal(source[4].id,'turn-5');
 assert.deepEqual(output.conversation.source,{conversationId:chat.id,turnId:'turn-4',itemId:'old-answer',name:chat.name,kind:'fork'});
 assert.equal(output.conversation.projectId,null);assert.equal(output.conversation.taskId,null);assert.equal(records.conversation('codex','source').taskId,'original-task');
 assert.equal(catalog.list('agent-service-notification').length,0);
 const directory=await history.directory({conversationId:chat.id});
 assert.equal(calls.at(-1).params.itemsView,'summary');assert.equal(calls.at(-1).params.limit,100);
 assert.equal(directory.entries[0].turnId,'turn-1902');
 assert.equal(directory.entries.at(-1).turnId,'turn-2000','empty active turns have no user title yet');
 const priorDirectory=await history.directory({conversationId:chat.id,before:directory.before});
 assert.equal(calls.at(-1).params.cursor,'turn-1902');
 assert.equal(priorDirectory.entries.at(-1).turnId,'turn-1901');
 assert.doesNotMatch(JSON.stringify(directory),/tool-output-hidden|private-project-secret|Reply/);
 assert(calls.every(call=>['thread/turns/list','thread/fork'].includes(call.method)));
});

test('Codex paginates desktop notices in event order, survives a concurrent append, and restores a notice bookmark',async t=>{
 const source=turns(61).map((turn,index)=>({...turn,startedAt:1000+index}));
 const {records,catalog,history}=fixture(t,async(method,params)=>{
  if(method==='thread/items/list')return {data:[],nextCursor:null};
  assert.equal(method,'thread/turns/list');
  const end=params.cursor?source.findIndex(turn=>turn.id===params.cursor):source.length;
  const start=Math.max(0,end-params.limit);
  return {data:source.slice(start,end).reverse(),nextCursor:start?source[start].id:null};
 });
 const chat=records.remember({provider:'codex',threadId:'notices'}),conversationId=chat.id;
 function add(id,time){
  catalog.put('agent-service-notification',id,{id,provider:'codex',threadId:chat.threadId,text:'Run notice '+id,createdAt:time});
 }
 add('earliest',999000);add('middle',1030000);add('latest',1061000);
 source[7].items.push({type:'serviceMessage',id:'service:middle',text:'Run notice middle'});
 for(let index=0;index<34;index++)add('burst-'+index,1040500+index);
 // A native scheduled wake is shown at its native turn, never as a second local row.
 const wake={id:'wake',scheduleId:'scheduled',provider:'codex',threadId:chat.threadId,text:'Scheduled event',createdAt:1031000};
 catalog.put('agent-service-notification',wake.id,wake);
 source[31].items=[{type:'userMessage',id:'native-wake',content:[{type:'text',text:'[AIMatterLab scheduled service notification wake]\nhello'}]}];
 const initial=await history.page({conversationId});
 assert.equal(initial.turns.length,30);assert.equal(initial.turns.at(-1).id,'service:latest');
 source.push({id:'turn-62',startedAt:1062,status:'completed',items:[]});add('new',1063000);
 let page=initial,all=page.turns;
 while(page.before){
  page=await history.page({conversationId,before:page.before});
  assert(page.turns.length<=30);all=[...page.turns,...all];
 }
 const ids=all.map(turn=>turn.id);
 assert.equal(ids.length,98);assert.equal(new Set(ids).size,ids.length);
 assert.equal(ids[0],'service:earliest');assert.equal(ids.at(-1),'service:latest');
 assert.equal(ids[ids.indexOf('turn-31')+1],'service:middle');
 assert.equal(all.flatMap(turn=>turn.items).filter(item=>item.id==='service:middle').length,1);
 assert.equal(ids[ids.indexOf('turn-41')+1],'service:burst-0');
 assert.equal(ids[ids.indexOf('service:burst-33')+1],'turn-42');
 assert.deepEqual(all.find(turn=>turn.id==='turn-32').items,[{id:'service:wake',type:'serviceMessage',text:'Scheduled event'}]);
 assert(!ids.includes('turn-62')&&!ids.includes('service:new'));
 const match=(await history.search({conversationId,query:'Run notice middle'})).matches[0];
 const anchor={conversationId,turnId:match.turnId,itemId:match.itemId};
 assert((await history.locate(anchor)).turns.some(turn=>turn.id===anchor.turnId));
 assert.equal((await history.setBookmark({...anchor,bookmarked:true}))[0].snippet,'Run notice middle');
 await assert.rejects(history.branch(anchor),/Select a user message/);
});

test('Codex queue reconciliation reads one native item per frame and needs an exact client ID and a terminal turn',async t=>{
 const calls=[],clientId='queued-attachment-id',threadId='photo-thread';
 const items=[
  {turnId:'unrelated',item:{id:'other-user',type:'userMessage',clientId:'different-id',content:[{type:'text',text:'Same caption'}]}},
  {turnId:'with-image',item:{id:'native-user',type:'userMessage',clientId,content:[{type:'text',text:'Same caption'},{type:'image',url:'data:image/png;base64,aW1hZ2U='}]}},
 ];
 let status='inProgress';
 const {records,history}=fixture(t,async(method,params)=>{
  calls.push({method,params});
  assert.equal(params.threadId,threadId);
  if(method==='thread/items/list'){
   assert.equal(params.limit,1);
   assert.equal(params.sortDirection,'desc');
   return {data:[params.cursor?items[1]:items[0]],nextCursor:params.cursor?null:'second-item'};
  }
  assert.equal(method,'thread/turns/list');
  assert.equal(params.itemsView,'notLoaded');
  return {data:[{id:'with-image',status,items:[]}],nextCursor:null};
 });
 records.remember({provider:'codex',threadId,name:'Synthetic illustration'});
 await assert.rejects(history.confirmDelivery({threadId:'unknown'},clientId),/Unknown conversation/);
 assert.equal(calls.length,0);
 assert.equal(await history.confirmDelivery({threadId},clientId),null);
 status='completed';
 assert.equal(await history.confirmDelivery({threadId},'no-matching-id'),null);
 assert.equal(await history.confirmDelivery({threadId},clientId),'with-image');
 assert.deepEqual(calls.map(call=>call.method),[
  'thread/items/list','thread/items/list','thread/turns/list',
  'thread/items/list','thread/items/list',
  'thread/items/list','thread/items/list','thread/turns/list',
 ]);
});

test('oversized Codex history pages resume using the same anchor without skipping older turns',async t=>{
 const source=turns(10),calls=[];
 const {records,history}=fixture(t,async(method,params)=>{
  calls.push({method,params});
  assert.equal(params.threadId,'image-heavy-thread');
  assert.equal(method,'thread/turns/list');
  if(params.limit>3)throw Object.assign(Error('Fixture large image frame'),{code:'STUDIO_CODEX_OVERSIZED_FRAME'});
  const end=params.cursor?source.findIndex(turn=>turn.id===params.cursor):source.length,start=Math.max(0,end-params.limit);
  return {data:source.slice(start,end).reverse(),nextCursor:start?source[start].id:null};
 });
 const chat=records.remember({provider:'codex',threadId:'image-heavy-thread',name:'Several figures'});
 const newest=await history.page({conversationId:chat.id});
 assert.deepEqual(newest.turns.map(turn=>turn.id),['turn-8','turn-9','turn-10']);
 const older=await history.page({conversationId:chat.id,before:newest.before});
 assert.deepEqual(older.turns.map(turn=>turn.id),['turn-5','turn-6','turn-7']);
 assert(calls.slice(0,4).every(call=>call.params.cursor===undefined));
 assert(calls.slice(4).every(call=>call.params.cursor==='turn-8'));
});

test('legacy Codex declines unsupported pages and requires confirmation for an edited excerpt before starting a fresh local discussion',async t=>{
 const legacy=turns(6);legacy[3].items[0].content.push({type:'text',text:attachmentHeader+'\n[]\nFile body sentinel'});
 const seen=[];
 const {records,history,agents}=fixture(t,async(method,params)=>{
  seen.push(method);
  if(method==='thread/turns/list')throw Object.assign(Error('Pagination unavailable'),{rpcResponse:true,rpcCode:-32601});
  assert.equal(method,'thread/read');return {thread:{id:params.threadId,turns:legacy}};
 });
 agents.startPlainDiscussion=async provider=>{assert.equal(provider,'codex');seen.push('detached-thread/start');return {id:'fresh-id'};};
 const chat=records.remember({provider:'codex',threadId:'old-id',name:'旧对话'}),anchor={conversationId:chat.id,turnId:'turn-4',itemId:'old-user'};
 const page=await history.page({conversationId:chat.id});
 assert.equal(page.turns.length,6);
 assert.equal(replayMessages(page.turns).filter(item=>item.id==='old-user').length,6,'same legacy item IDs across turns preserve row identity');
 const {preview}=await history.branch(anchor);
 assert.equal(preview.excerpt,'Input 4');assert(!seen.includes('detached-thread/start'));
 legacy[3].items[0].content[0].text='Updated visible excerpt';
 const {preview:updated}=await history.branch({...anchor,revision:preview.revision});
 assert.equal(updated.excerpt,'Updated visible excerpt');assert(!seen.includes('detached-thread/start'));
 const result=await history.branch({...anchor,revision:updated.revision});
 assert.match(result.draft,/Updated visible excerpt/);assert.doesNotMatch(result.draft,/File body sentinel|Input 5|private-project-secret/);
 assert.equal(result.conversation.source.kind,'excerpt');assert.equal(seen.filter(method=>method==='detached-thread/start').length,1);
});

test('bounded native fork is available only to the worker-free main transport',()=>{
 const params={threadId:'source',lastTurnId:'turn-4',excludeTurns:true},isolation={historyOnly:true,cwd:'owned',config:{},worker:null};
 for(const method of ['thread/fork','thread/turns/list','thread/items/list'])assert.throws(()=>assertRpc(method),/Unsupported/);
 assert.equal(constrainedRequest('thread/fork',params,isolation).sandbox,'read-only');
 assert.throws(()=>constrainedRequest('thread/fork',{...params,path:'unowned'},isolation),/Unknown/);
 assert.throws(()=>constrainedRequest('thread/fork',{...params,lastTurnId:null},isolation),/specific stored turn/);
 assert.throws(()=>constrainedRequest('thread/fork',params,{...isolation,worker:{}}),/worker-free/);
 assert.throws(()=>constrainedRequest('turn/start',{threadId:'branch'},isolation),/only available/);
});
