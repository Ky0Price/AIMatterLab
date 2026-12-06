import {forgetTurnInputManifests,turnInputHistory} from './turn-input-manifest.mjs';
import {createHash} from 'node:crypto';
import {conversationText,conversationTurnTitle,historyTextItem,keepToolReceipt,pendingToolResult} from '../../contracts/agent/conversation-history.mjs';
import {redactTranscriptText,sanitizeProtocolTranscript} from '../../contracts/agent/transcript-sanitizer.mjs';
import {titleReviewToolName} from '../../contracts/agent/conversation-title.mjs';
import {attachmentHeader,chatAttachmentRefs} from '../../contracts/agent/chat-attachments.mjs';
import {desktopNotificationTurns,nativeTurnTime,serviceHistory,serviceNotificationRows} from './wake-delivery.mjs';
import {recoveredSubmissionCards} from '../../backend/main/compute/managed-compute-attempts.mjs';

const pageSize=30, directoryPageSize=100, maxMatches=60;
const bookmarkKind='conversation-bookmarks';
const exactId=value=>typeof value==='string'&&value.length>0&&value.length<=240&&!/[\x00-\x1f]/.test(value);
const rowKey=({turnId,itemId})=>JSON.stringify([turnId,itemId??null]);
const sha=value=>createHash('sha256').update(value).digest('hex');
const unsupported=error=>error?.rpcResponse===true&&(error.rpcCode===-32601||/not supported|unsupported|unknown method|method not found/i.test(error.message));
const recordShape=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key));
const clip=(value,length)=>value.length>length?value.slice(0,length)+'…':value;
const visibleTool=item=>['mcpToolCall','webSearch','commandExecution','fileChange'].includes(item?.type)&&item.tool!==titleReviewToolName;
const terminalHistoryStatuses=new Set(['completed','failed','interrupted','cancelled','canceled']);

// Persist/return references to display identity, never provider paths or a whole thread.
function anchorRequest(value,extra=[]){
 if(!recordShape(value,['conversationId','turnId','itemId',...extra])||!exactId(value.conversationId)||!exactId(value.turnId)||value.itemId!==undefined&&!exactId(value.itemId))throw Error('Invalid history location');
 return {conversationId:value.conversationId,turnId:value.turnId,...value.itemId?{itemId:value.itemId}:{}};
}

export function stableHistoryTurns(turns){
 const seen=new Set(),reserved=new Set(turns.map(turn=>turn?.id));
 return turns.map((turn,index)=>{
  let id=turn?.id;
  if(!exactId(id)||seen.has(id)){
   id='legacy-turn:'+index;
   while(reserved.has(id))id=':'+id;
  }
  seen.add(id);
  const items=new Map(),reservedItems=new Set((turn?.items||[]).map(item=>item?.id));
  for(const [index,item] of (turn?.items||[]).entries()){
   if(!item||typeof item.type!=='string')continue;
   let itemId=item.id;
   if(!exactId(itemId)){
    itemId='legacy-item:'+index;
    while(reservedItems.has(itemId))itemId=':'+itemId;
   }
   items.set(itemId,{...items.get(itemId),...item,id:itemId});
  }
  return {...turn,id,items:[...items.values()]};
 });
}
function legacyAcpTurns(turns){
 return turns.flatMap(turn=>{
  if(turn.id!=='history'||turn.status)return [turn];
  const groups=[];
  for(const item of turn.items||[]){
   if(!groups.length||item.type==='userMessage'&&groups.at(-1).items.length)groups.push({id:'legacy-acp:'+groups.length,items:[]});
   groups.at(-1).items.push(item);
  }
  return groups;
 });
}

function mergeLiveItems(turn,live){
 const items=new Map(turn.items.map(item=>[item.id,item]));
 for(const item of live.items){
  const saved=items.get(item.id);
  // A stream can lag behind the provider's history read for the very same item.
  if(saved?.type==='agentMessage'&&typeof saved.text==='string'&&
     (item.type!=='agentMessage'||typeof item.text!=='string'||!item.text.startsWith(saved.text)))continue;
  if(saved?.type===item.type&&visibleTool(saved)&&keepToolReceipt(saved.status,item.status))continue;
  items.set(item.id,item);
 }
 const status=terminalHistoryStatuses.has(turn.status)?turn.status:live.status??turn.status;
 return {...turn,...live,status,items:[...items.values()]};
}

function directoryEntry(turn){
 for(const item of turn.items){
  if(item.type!=='userMessage')continue;
  const title=conversationTurnTitle(conversationText(item));
  const content=Array.isArray(item.content)?item.content:[];
  if(title||content.some(part=>['image','localImage'].includes(part?.type))||chatAttachmentRefs(content).length)return {turnId:turn.id,title};
 }
}

function pageTurn(turn){
 const items=turn.items.flatMap(item=>{
  if(historyTextItem(item)){
   if(item.type==='userMessage'){
    const content=[{type:'text',text:conversationText(item)}],refs=chatAttachmentRefs(Array.isArray(item.content)?item.content:[]);
    if(refs.length)content.push({type:'text',text:attachmentHeader+'\n'+JSON.stringify(refs)+'\n'});
    return [{id:item.id,type:item.type,content,...exactId(item.clientUserMessageId)?{clientUserMessageId:item.clientUserMessageId}:{}}];
   }
   if(['agentMessage','serviceMessage'].includes(item.type))return [{id:item.id,type:item.type,text:conversationText(item)}];
   return [item];
  }
  if(!visibleTool(item))return [];
  // The tool card can describe its operation and status while its output stays
  // in the main process until the user expands the individual card.
  const {id,type,tool,status,query,command,exitCode}=item;
  return [{id,type,tool,status,query,command,exitCode,...item.recoveryCode?{recoveryCode:item.recoveryCode}:{},
   ...item.originalRun?{originalRun:item.originalRun}:{},studioDetail:true}];
 });
 return {id:turn.id,status:turn.status,items};
}

function toolReceiptText(item){
 if(item.type!=='mcpToolCall'||!visibleTool(item))return '';
 const ids=new Set();
 function read(value,depth=0){
  if(value==null||depth>6||ids.size>=20)return;
  if(typeof value==='string'&&value.length<32768){
   try{read(JSON.parse(value),depth+1);}catch{}
  }else if(Array.isArray(value)){
   for(const entry of value.slice(0,40))read(entry,depth+1);
  }else if(typeof value==='object'){
   for(const field of ['job_id','jobId','scheduler_job_id','schedulerJobId','slurm_job_id','run_id','runId']){
    const id=value[field];
    if(typeof id==='number'&&Number.isSafeInteger(id)||typeof id==='string'&&/^[\w.:-]{1,160}$/.test(id))ids.add(redactTranscriptText(id));
   }
   for(const key of ['content','structuredContent','result','data','text','run','job'])read(value[key],depth+1);
  }
 }
 read(item.result);
 return [...ids].join(' ');
}

function indexedRows(turns){
 return turns.flatMap(turn=>turn.items.flatMap(item=>{
  const text=conversationText(item)||toolReceiptText(item);
  return text.trim()?[{turnId:turn.id,itemId:item.id,text,folded:text.toLowerCase()}]:[];
 }));
}
function snippet(text,index=0){return (index>45?'…':'')+clip(text.slice(Math.max(0,index-45)),160).replace(/\s+/g,' ');}

export function createConversationHistory({catalog,records,agents,nativeRequest,restoreTitle}){
 const indices=new Map(),revisions=new Map(),localFallback=new Set(),forks=new Map();
 function inputs(value){return turnInputHistory(catalog,conversation(value?.conversationId),value);}
 function conversation(id){
  if(!exactId(id))throw Error('Invalid conversation');
  const value=catalog.get('conversation',id);
  if(!value||records.deleted(value.provider,value.threadId)||value.id!==value.provider+':'+value.threadId)throw Error('Unknown conversation');
  return value;
 }
 function assertUnchanged(value){
  const current=conversation(value.id);
  if(current.projectId!==value.projectId)throw Error('Conversation project changed');
  return current;
 }
 function invalidate(id){indices.delete(id);revisions.set(id,(revisions.get(id)||0)+1);}
 function forget(id){
  indices.delete(id);revisions.delete(id);localFallback.delete(id);
  const separator=id.indexOf(':');
  if(separator>0&&catalog.get('deleted-conversation',id))forgetTurnInputManifests(catalog,id.slice(0,separator),id.slice(separator+1));
 }
 function observe(event){
  const {provider,method,params={}}=event;
  if(provider&&params.threadId&&['turn/completed','studio/serviceNotification','studio/conversationContextChanged'].includes(method))invalidate(provider+':'+params.threadId);
 }
 function bookmarks(id){return catalog.get(bookmarkKind,id)?.items||[];}
 async function localTurns(owner){
  const {provider,threadId}=owner;
  let thread;
  if(provider==='codex'){
   const state=agents.codexThreadState(threadId),saved=catalog.get('thread',threadId);
   if(state?.state==='empty')thread=saved||{id:threadId,turns:[]};
   else try{thread=(await nativeRequest('thread/read',{threadId,includeTurns:true})).thread;}catch(error){
    if(!saved?.turns?.length)throw error;
    thread=saved;
   }
  }else thread=await agents.readLocalConversationHistory(provider,threadId);
  if(thread?.id!==threadId||thread.provider&&thread.provider!==provider)throw Error('History belongs to a different conversation');
  const live=agents.historySession(provider,threadId);
  const turns=provider==='kimi'?legacyAcpTurns(thread.turns||[]):[...(thread.turns||[])];
  if(live?.turn&&!turns.some(turn=>turn.id===live.turn.id))turns.push(live.turn);
  assertUnchanged(owner);
  return stableHistoryTurns(serviceHistory(catalog,provider,threadId,turns));
 }
 async function nativeList(method,params){
  let limit=params.limit;
  for(;;){
   try{return {limit,response:await nativeRequest(method,{...params,limit})};}
   catch(error){
    if(error?.code!=='STUDIO_CODEX_OVERSIZED_FRAME'||limit<=1)throw error;
    // Keep the same provider cursor so reducing a page cannot skip entries.
    limit=Math.floor(limit/2);
   }
  }
 }
 async function nativePage(owner,cursor,itemsView='summary',limitRequested=pageSize){
  const {threadId}=owner;
  const {response,limit}=await nativeList('thread/turns/list',{threadId,limit:limitRequested,sortDirection:'desc',itemsView,...cursor?{cursor}:{}});
  if(!Array.isArray(response?.data)||response.data.length>limit||response.data.some(turn=>!exactId(turn?.id))||response.nextCursor!=null&&typeof response.nextCursor!=='string')throw Error('Invalid provider history page');
  if(cursor&&response.nextCursor===cursor)throw Error('Invalid provider history cursor');
  assertUnchanged(owner);
  return {turns:stableHistoryTurns(response.data.slice().reverse()),cursor:response.nextCursor||null};
 }
 function nativeEnabled(owner){return owner.provider==='codex'&&!localFallback.has(owner.id)&&agents.codexThreadState(owner.threadId)?.state!=='empty';}
 async function mode(owner,run,fallback){
  if(nativeEnabled(owner)){
   try{return await run();}catch(error){if(!unsupported(error))throw error;localFallback.add(owner.id);}
  }
  return fallback();
 }
 function cursorFor(owner,kind,value){return value?JSON.stringify([owner.id,kind,value]):null;}
 function readCursor(owner,value){
  if(value==null)return {};
  if(typeof value!=='string'||value.length>4096)throw Error('Invalid history cursor');
  let cursor;try{cursor=JSON.parse(value);}catch{throw Error('Invalid history cursor');}
  if(!Array.isArray(cursor)||cursor.length!==3||cursor[0]!==owner.id)throw Error('Invalid history cursor');
  if(cursor[1]==='timeline'){
   const state=cursor[2];
   if(!Array.isArray(state)||state.length!==3||!state.every(id=>id===null||typeof id==='string'&&id.length>0))throw Error('Invalid history cursor');
   return {kind:'timeline',value:state};
  }
  if(!['local','native'].includes(cursor[1])||typeof cursor[2]!=='string'||!cursor[2])throw Error('Invalid history cursor');
  return {kind:cursor[1],value:cursor[2]};
 }
 function present(owner,turns,before,atLatest,live){
  const {thread:ignored,turn,...session}=live||{};
  const append=atLatest&&turn&&!turns.some(row=>row.id===turn.id);
  const conversation=assertUnchanged(owner);
  const recoveredSubmissions=atLatest?recoveredSubmissionCards(catalog,conversation):[];
  if(atLatest)restoreTitle?.(owner.provider,{id:owner.threadId,turns});
  return {conversation,turns:turns.map(pageTurn),before,atLatest,bookmarks:bookmarks(owner.id),...live?{studioSession:session}:{},
   ...append?{liveTurn:pageTurn(turn)}:{},...recoveredSubmissions.length?{recoveredSubmissions}:{}};
 }
 // A local before cursor is the next page's exclusive newest boundary. A
 // subsequent append leaves its position unchanged even while a turn streams.
 function localPage(owner,turns,end,atLatest){
  const start=Math.max(0,end-pageSize),before=start?cursorFor(owner,'local',turns[start].id):null;
  return present(owner,turns.slice(start,end),before,atLatest,agents.historySession(owner.provider,owner.threadId));
 }
 function savedPage(owner,before){
  const {provider,threadId}=owner;
  // A scheduled note can be materialized under a different native item ID.
  // Its compatibility projection needs the complete local transcript.
  if(serviceNotificationRows(catalog,provider,threadId).length)return null;
  const value=agents.readSavedHistoryPage?.(provider,threadId,before,pageSize);
  if(!value)return null;
  const turns=stableHistoryTurns(value.turns),older=value.hasEarlier?cursorFor(owner,'local',turns[0]?.id):null;
  return present(owner,turns,older,!before,agents.historySession(provider,threadId));
 }
 function nativeTurns(owner,value){
  const {provider,threadId}=owner,live=agents.historySession(provider,threadId);
  const merged=value.turns.map(turn=>turn.id===live?.turn?.id?mergeLiveItems(turn,live.turn):turn);
  return serviceHistory(catalog,provider,threadId,merged,{appendUnmatched:false});
 }
 function nativeDisplay(owner,value,previous){
  return present(owner,nativeTurns(owner,value),cursorFor(owner,'native',value.cursor),!previous,agents.historySession(owner.provider,owner.threadId));
 }
 async function timelinePage(owner,notes,state){
  let [start,turnId,noteId]=state??[null,null,notes[0]?.id??null];
  let raw,turns=[];
  // Resume at the first unconsumed identity. An append can shift a raw
  // provider page, including the latest page whose cursor is null.
  const visited=new Set();
  if(!state||start||turnId){
   do{
    if(visited.has(start))throw Error('Invalid provider history cursor');
    visited.add(start);
    raw=await nativePage(owner,start);
    turns=nativeTurns(owner,raw).reverse();
    if(!turnId)break;
    const index=turns.findIndex(turn=>turn.id===turnId);
    if(index>=0){turns=turns.slice(index);break;}
    if(!raw.cursor)throw Error('History changed; reopen the latest page');
    start=raw.cursor;
   }while(true);
  }
  let n=noteId===null?notes.length:notes.findIndex(note=>note.id===noteId),i=0;
  if(n<0)throw Error('History changed; reopen the latest page');
  const page=[];
  while(page.length<pageSize){
   // A later provider page may precede the remaining notes.
   if(!turns[i]&&raw?.cursor)break;
   if(notes[n]&&(!turns[i]||notes[n].items[0].createdAt>=nativeTurnTime(turns[i])))page.push(notes[n++]);
   else if(turns[i])page.push(turns[i++]);
   else break;
  }
  const pending=turns[i]?.id??null,cursor=pending?start:raw?.cursor??null,nextNote=notes[n]?.id??null;
  const before=pending||cursor||nextNote?cursorFor(owner,'timeline',[cursor,pending,nextNote]):null;
  return present(owner,page.reverse(),before,!state,agents.historySession(owner.provider,owner.threadId));
 }
 async function page(value){
  if(!recordShape(value,['conversationId','before']))throw Error('Invalid history page request');
  const owner=conversation(value.conversationId),cursor=readCursor(owner,value.before);
  if(cursor.kind!=='local')return mode(owner,async()=>{
   const notes=desktopNotificationTurns(catalog,owner.provider,owner.threadId);
   if(cursor.kind==='timeline'||!cursor.kind&&notes.length)return timelinePage(owner,notes,cursor.value);
   return nativeDisplay(owner,await nativePage(owner,cursor.value),cursor.value);
  },async()=>{
   if(cursor.kind)throw Error('History changed; reopen the latest page');
   const saved=savedPage(owner);
   if(saved)return saved;
   const turns=await localTurns(owner);
   return localPage(owner,turns,turns.length,true);
  });
  const saved=savedPage(owner,cursor.value);
  if(saved)return saved;
  const turns=await localTurns(owner),end=turns.findIndex(turn=>turn.id===cursor.value);
  if(end<0)throw Error('History changed; reopen the latest page');
  return localPage(owner,turns,end,false);
 }
 function presentDirectory(owner,turns,before,atLatest){
  assertUnchanged(owner);
  const live=atLatest?agents.historySession(owner.provider,owner.threadId)?.turn:undefined;
  const entries=turns.map(turn=>directoryEntry(turn.id===live?.id?mergeLiveItems(turn,live):turn)).filter(Boolean);
  if(live&&!turns.some(turn=>turn.id===live.id)){
   const entry=directoryEntry(live);
   if(entry)entries.push(entry);
  }
  return {entries,before};
 }
 async function directory(value){
  if(!recordShape(value,['conversationId','before']))throw Error('Invalid history directory request');
  const owner=conversation(value.conversationId),cursor=readCursor(owner,value.before);
  if(cursor.kind==='timeline')throw Error('Invalid history directory cursor');
  const local=async()=>{
   if(cursor.kind==='native')throw Error('History changed; reopen the directory');
   const saved=agents.readSavedHistoryPage?.(owner.provider,owner.threadId,cursor.value,directoryPageSize);
   if(saved){
    const turns=stableHistoryTurns(saved.turns),before=saved.hasEarlier?cursorFor(owner,'local',turns[0]?.id):null;
    return presentDirectory(owner,turns,before,!cursor.value);
   }
   const turns=await localTurns(owner),end=cursor.value?turns.findIndex(turn=>turn.id===cursor.value):turns.length;
   if(end<0)throw Error('History changed; reopen the directory');
   const start=Math.max(0,end-directoryPageSize),before=start?cursorFor(owner,'local',turns[start].id):null;
   return presentDirectory(owner,turns.slice(start,end),before,!cursor.value);
  };
  if(cursor.kind==='local')return local();
  return mode(owner,async()=>{
   const page=await nativePage(owner,cursor.value,'summary',directoryPageSize);
   return presentDirectory(owner,page.turns,cursorFor(owner,'native',page.cursor),!cursor.value);
  },local);
 }
 async function nativeFind(owner,turnId,itemsView='summary'){
  let cursor,atLatest=true;
  const visited=new Set();
  do{
   const value=await nativePage(owner,cursor,itemsView);
   if(value.turns.some(turn=>turn.id===turnId))return {...value,atLatest};
   if(value.cursor&&visited.has(value.cursor))throw Error('Invalid provider history cursor');
   visited.add(value.cursor);
   cursor=value.cursor;atLatest=false;
  }while(cursor);
  return null;
 }
 function liveTurn(owner,turnId){const turn=agents.historySession(owner.provider,owner.threadId)?.turn;return turn?.id===turnId?stableHistoryTurns([turn])[0]:null;}
 async function locate(value){
  const anchor=anchorRequest(value),owner=conversation(anchor.conversationId),live=liveTurn(owner,anchor.turnId);
  if(live?.items.some(item=>!anchor.itemId||item.id===anchor.itemId))return page({conversationId:owner.id});
  return mode(owner,async()=>{
   const notes=desktopNotificationTurns(catalog,owner.provider,owner.threadId);
   if(notes.length){
    let state;
    const visited=new Set();
    do{
     const found=await timelinePage(owner,notes,state);
     if(found.turns.some(turn=>turn.id===anchor.turnId))return found;
     if(!found.before)break;
     if(visited.has(found.before))throw Error('Invalid provider history cursor');
     visited.add(found.before);
     state=readCursor(owner,found.before).value;
    }while(state);
    throw Error('This history location is no longer available');
   }
   const found=await nativeFind(owner,anchor.turnId);
   if(!found)throw Error('This history location is no longer available');
   return nativeDisplay(owner,found,!found.atLatest);
  },async()=>{
   const turns=await localTurns(owner),index=turns.findIndex(turn=>turn.id===anchor.turnId);
   if(index<0)throw Error('This history location is no longer available');
   const end=Math.min(turns.length,Math.max(index+16,pageSize));
   return localPage(owner,turns,end,end===turns.length);
  });
 }
 async function nativeItems(owner,turnId,onItem,{limit=25,sortDirection='asc'}={}){
  let cursor;
  const visited=new Set();
  do{
   const result=await nativeList('thread/items/list',{threadId:owner.threadId,...turnId?{turnId}:{},limit,sortDirection,...cursor?{cursor}:{}});
   const {response}=result;limit=result.limit;
   if(!Array.isArray(response?.data)||response.data.length>limit||response.data.some(entry=>!exactId(entry.turnId)||turnId&&entry.turnId!==turnId||!entry.item))throw Error('Invalid provider history items');
   assertUnchanged(owner);
   for(const entry of response.data)if(onItem(entry)===false)return true;
   if(response.nextCursor!=null&&(typeof response.nextCursor!=='string'||visited.has(response.nextCursor)))throw Error('Invalid provider item cursor');
   visited.add(response.nextCursor);
   cursor=response.nextCursor;
  }while(cursor);
  return false;
 }
 async function confirmDelivery({threadId},clientId){
  const owner=conversation('codex:'+threadId);
  const matches=item=>item?.type==='userMessage'&&(item.clientId===clientId||item.clientUserMessageId===clientId||item.id===clientId);
  const terminal=turn=>['completed','failed','interrupted'].includes(turn?.status);
  if(nativeEnabled(owner))try{
   let turnId;
   // A native user item can echo a full turn's image budget. Fetch at most
   // one item per frame, then verify its turn status without loading items.
   await nativeItems(owner,null,entry=>{
    if(!matches(entry.item))return;
    turnId=entry.turnId;
    return false;
   },{limit:1,sortDirection:'desc'});
   if(!turnId)return null;
   const found=await nativeFind(owner,turnId,'notLoaded');
   return terminal(found?.turns.find(turn=>turn.id===turnId))?turnId:null;
  }catch(error){if(!unsupported(error))throw error;}
  const found=(await localTurns(owner)).find(turn=>!turn.id.startsWith('legacy-turn:')&&terminal(turn)&&turn.items.some(matches));
  return found?.id??null;
 }
 async function exactTurn(owner,turnId,{full=false,readSaved=false}={}){
  if(turnId.startsWith('service:')){
   const note=desktopNotificationTurns(catalog,owner.provider,owner.threadId).find(turn=>turn.id===turnId);
   if(note)return note;
  }
  const live=liveTurn(owner,turnId);
  if(live?.status==='inProgress'&&!readSaved)return live;
  return mode(owner,async()=>{
   const found=await nativeFind(owner,turnId,full?'full':'summary');
   return found?.turns.find(turn=>turn.id===turnId)||live;
  },async()=> (await localTurns(owner)).find(turn=>turn.id===turnId)||live);
 }
 async function detail(value){
  const anchor=anchorRequest(value),owner=conversation(anchor.conversationId);
  if(!anchor.itemId)throw Error('Choose a tool history entry');
  const liveItem=()=>liveTurn(owner,anchor.turnId)?.items.find(item=>item.id===anchor.itemId);
  const initial=liveItem();
  let saved;
  if(!initial||pendingToolResult(initial.status)){
   let fallback=true;
   if(nativeEnabled(owner))try{
    await nativeItems(owner,anchor.turnId,entry=>{if(entry.item.id!==anchor.itemId)return;saved=entry.item;return false;});
    fallback=!initial&&!saved;
   }catch(error){
    if(!unsupported(error)&&!initial)throw error;
    fallback=unsupported(error);
   }
   if(!saved&&fallback)try{
    saved=(await exactTurn(owner,anchor.turnId,{full:true,readSaved:true}))?.items.find(item=>item.id===anchor.itemId);
   }catch(error){if(!initial)throw error;}
  }
  const live=liveItem()||initial,item=live&&!(saved?.type===live.type&&keepToolReceipt(saved.status,live.status))?live:saved;
  if(!visibleTool(item))throw Error('This tool entry is no longer available');
  assertUnchanged(owner);
  return sanitizeProtocolTranscript({turn:{id:anchor.turnId,items:[item]}}).turn.items[0];
 }
 async function freshIndex(owner){
  if(nativeEnabled(owner)){
   const all=[],notes=desktopNotificationTurns(catalog,owner.provider,owner.threadId),noteIds=new Set(notes.map(turn=>turn.id));
   try{await nativeItems(owner,null,({turnId,item})=>{
    if(item.type!=='serviceMessage'||!noteIds.has(item.id))all.push(...indexedRows([{id:turnId,items:[item]}]));
   });
    return [...indexedRows(notes),...all.reverse()];}
   catch(error){if(!unsupported(error))throw error;}
  }
  return indexedRows(await localTurns(owner)).reverse();
 }
 function index(owner){
  const stamp=revisions.get(owner.id)||0,cached=indices.get(owner.id);
  if(cached?.stamp===stamp&&cached.projectId===owner.projectId)return cached.result;
  const result=freshIndex(owner).catch(error=>{if(indices.get(owner.id)?.result===result)indices.delete(owner.id);throw error;});
  indices.set(owner.id,{stamp,projectId:owner.projectId,result});
  return result;
 }
 async function search(value){
  if(!recordShape(value,['query','conversationId','projectId'])||typeof value.query!=='string'||value.query.length>250||value.projectId!=null&&!exactId(value.projectId)||value.conversationId!==undefined&&value.projectId!==undefined)throw Error('Invalid conversation search');
  const query=value.query.trim().toLowerCase();
  if(!query)return {matches:[],unavailable:0};
  if(value.conversationId===undefined&&!Object.hasOwn(value,'projectId'))throw Error('Choose a conversation or project');
  const scope=value.conversationId!==undefined?[conversation(value.conversationId)]:records.conversations().filter(chat=>(chat.projectId??null)===value.projectId);
  const matches=[];let unavailable=0;
  for(const owner of scope){
   if(matches.length>=maxMatches)break;
   try{
    const rows=await index(owner),current=assertUnchanged(owner);
    for(const row of rows){
     const index=row.folded.indexOf(query);if(index<0)continue;
     matches.push({conversationId:owner.id,turnId:row.turnId,itemId:row.itemId,name:current.name,snippet:snippet(row.text,index),archived:current.archived===true});
     if(matches.length>=maxMatches)break;
    }
   }catch{unavailable++;}
  }
  return {matches:matches.filter(match=>{try{const current=conversation(match.conversationId);return value.conversationId!==undefined||(current.projectId??null)===value.projectId;}catch{return false;}}),unavailable};
 }
 async function setBookmark(value){
  const anchor=anchorRequest(value,['bookmarked']),owner=conversation(anchor.conversationId);
  if(typeof value.bookmarked!=='boolean')throw Error('Invalid bookmark action');
  let itemText='';
  if(value.bookmarked){
   const turn=await exactTurn(owner,anchor.turnId),item=anchor.itemId?turn?.items.find(item=>item.id===anchor.itemId):turn?.items.find(item=>conversationText(item));
   if(!turn||anchor.itemId&&!item)throw Error('This history location is no longer available');
   itemText=snippet(conversationText(item)||toolReceiptText(item));
  }
  assertUnchanged(owner);
  const items=bookmarks(owner.id).filter(item=>rowKey(item)!==rowKey(anchor));
  if(value.bookmarked)items.push({...anchor,snippet:itemText});
  catalog.put(bookmarkKind,owner.id,{items});
  return items;
 }
 function archive(value){
  if(!recordShape(value,['id','archived'])||typeof value.archived!=='boolean')throw Error('Invalid archive action');
  const previous=conversation(value.id),next={...previous,archived:value.archived};
  catalog.put('conversation',next.id,next);
  records.publish({method:'studio/conversationUpdated',provider:next.provider,params:{conversation:next,organizationOnly:true}});
  return next;
 }
 function preview(owner,anchor,turn){
  const items=anchor.itemId?turn.items.filter(item=>item.id===anchor.itemId):turn.items;
  const excerpt=clip(items.filter(item=>['userMessage','agentMessage'].includes(item.type)).map(item=>conversationText(item)).filter(text=>text.trim()).join('\n\n'),8000);
  if(!excerpt)throw Error('Select a user message or reply with text');
  return {source:{...anchor,name:owner.name,kind:'excerpt'},excerpt,revision:sha(JSON.stringify([anchor,excerpt]))};
 }
 async function branch(value){
  const anchor=anchorRequest(value,['revision']),owner=conversation(anchor.conversationId);
  if(value.revision!==undefined&&(typeof value.revision!=='string'||!/^[a-f0-9]{64}$/.test(value.revision)))throw Error('Invalid excerpt approval');
  const key=JSON.stringify([owner.id,rowKey(anchor)]);
  if(forks.has(key))return forks.get(key);
  const work=(async()=>{
   const turn=await exactTurn(owner,anchor.turnId);
   if(!turn||anchor.itemId&&!turn.items.some(item=>item.id===anchor.itemId))throw Error('This history location is no longer available');
   if(turn.id.startsWith('service:')&&turn.items.every(item=>item.type==='serviceMessage'))throw Error('Select a user message or reply with text');
   if(turn.status==='inProgress')throw Error('Wait until this reply reaches a terminal state');
   let thread,excerpt,kind='fork';
   if(value.revision===undefined&&nativeEnabled(owner)&&!turn.id.startsWith('legacy-turn:')){
    try{
     const result=await nativeRequest('thread/fork',{threadId:owner.threadId,lastTurnId:turn.id,excludeTurns:true});
     thread=result?.thread;
     if(!exactId(thread?.id)||thread.id===owner.threadId||thread.forkedFromId!==owner.threadId)throw Error('Provider returned an invalid fork identity');
    }catch(error){if(!unsupported(error))throw error;}
    if(thread){
     const boundary=await nativeRequest('thread/turns/list',{threadId:thread.id,limit:1,sortDirection:'desc',itemsView:'notLoaded'});
     if(boundary?.data?.length!==1||boundary.data[0].id!==turn.id)throw Error('The provider did not verify the selected fork boundary');
    }
   }
   if(!thread){
    const selection=preview(owner,anchor,turn);
    if(value.revision!==selection.revision)return {preview:selection};
    kind='excerpt';excerpt=selection.excerpt;
    assertUnchanged(owner);
    thread=await agents.startPlainDiscussion(owner.provider);
   }
   const parent=assertUnchanged(owner),threadId=thread?.id;
   if(!exactId(threadId)||threadId===owner.threadId||thread.provider&&thread.provider!==owner.provider||records.conversation(owner.provider,threadId)||records.deleted(owner.provider,threadId))throw Error('Provider did not create a new conversation');
   const created={id:owner.provider+':'+threadId,provider:owner.provider,threadId,name:clip(parent.name,72)+' · '+(kind==='fork'?'分支':'讨论'),titleVersion:1,titleSource:'manual',projectId:null,taskId:null,groupId:null,updatedAt:Date.now(),source:{...anchor,name:parent.name,kind}};
   const draft=excerpt?'[Reference excerpt from '+parent.name+']\n'+excerpt.split('\n').map(line=>'> '+line).join('\n')+'\n\n':undefined;
   catalog.put('conversation',created.id,created);
   if(kind==='fork')catalog.put('agent-thread',created.id,{id:threadId,provider:'codex',name:created.name});
   records.publish({method:'studio/conversationUpdated',provider:owner.provider,params:{conversation:created}});
   return {conversation:created,...draft?{draft}:{}};
  })();
  forks.set(key,work);
  try{return await work;}finally{forks.delete(key);}
 }
 return {page,directory,locate,detail,inputs,search,archive,setBookmark,branch,observe,forget,confirmDelivery};
}
