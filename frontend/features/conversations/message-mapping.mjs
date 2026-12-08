import {chatAttachmentRefs} from '../../../contracts/agent/chat-attachments.mjs';
import {visibleUserText} from '../../../contracts/agent/user-message.mjs';
import {titleReviewToolName} from '../../../contracts/agent/conversation-title.mjs';
import {keepToolReceipt} from '../../../contracts/agent/conversation-history.mjs';
import {toolActivity} from './tool-activity.mjs';

// Both replay and live events use the same item projection. Completion events can
// arrive without a start event, and replace the same item rather than adding it.
export function messageForItem(item){
 if(!item||typeof item.id!=='string')return null;
 if(item.type==='userMessage'){
  const clientUserMessageId=typeof item.clientUserMessageId==='string'?item.clientUserMessageId:undefined;
  const files=chatAttachmentRefs(item.content||[]);
  return {id:clientUserMessageId||item.id,role:'user',text:visibleUserText(item.content||[]),...(clientUserMessageId?{clientUserMessageId}:{}),...files.length?{files}:{}};
 }
 if(item.type==='serviceMessage')return {id:item.id,role:'service',text:item.text||''};
 if(item.type==='contextCompaction')return {id:item.id,role:'compaction',text:'已压缩对话上下文'};
 if(item.type==='plan'&&typeof item.text==='string'&&item.text.trim())return {id:item.id,role:'plan',text:item.text};
 if(item.type==='agentMessage')return {id:item.id,role:'agent',text:item.text||''};
 if(item.type==='mcpToolCall'&&item.tool===titleReviewToolName)return null;
 if(item.type==='mcpToolCall'){
  const toolName=item.recoveredSubmission?'recovered_submission':item.tool;
  return {id:item.id,role:'tool',text:toolName||'工具',toolName,activity:toolActivity(item)};
 }
 if(item.type==='webSearch'){
  const action=item.action||{},state=item.error||item.status==='failed'?'failed':item.status==='inProgress'?'running':'completed';
  const details=[item.query,action.query,...(Array.isArray(action.queries)?action.queries:[]),action.url,action.pattern].filter(value=>typeof value==='string'&&value);
  return {id:item.id,role:'tool',text:'网页检索',toolName:'webSearch',activity:{state,summary:'网页检索',details:[...new Set(details)].join('\n')}};
 }
 if(item.type==='commandExecution'){
  const failed=item.status==='failed'||item.error!=null||Number.isInteger(item.exitCode)&&item.exitCode!==0;
  const state=failed?'failed':item.status==='completed'?'completed':'running';
  const details=[item.command,item.cwd&&'cwd: '+item.cwd,item.aggregatedOutput||item.output,Number.isInteger(item.exitCode)&&'exit: '+item.exitCode,item.error&&JSON.stringify(item.error)].filter(value=>value!==undefined&&value!==false&&value!==null&&value!=='').join('\n');
  return {id:item.id,role:'tool',text:item.command||'执行命令',toolName:'commandExecution',activity:{state,summary:state==='failed'?'命令执行失败':state==='completed'?'命令执行完成':'正在执行命令',details}};
 }
 if(item.type==='fileChange'){
  const changes=Array.isArray(item.changes)?item.changes:[],state=item.status==='failed'||item.error?'failed':item.status==='completed'?'completed':'running';
  return {id:item.id,role:'tool',text:'文件变更',toolName:'fileChange',activity:{state,summary:state==='failed'?'文件修改失败':state==='completed'?'文件修改完成':'正在修改文件',details:changes.map(change=>[change.kind?.type||change.kind,change.path,change.diff].filter(value=>typeof value==='string'&&value).join('\n')).join('\n\n')||JSON.stringify(item.error||{},null,2)}};
 }
 if(item.type==='subagentActivity'){
  const state=item.status==='completed'?'completed':item.status==='failed'?'failed':'running';
  const summary=state==='completed'?'子代理已完成':state==='failed'?'子代理执行失败':'子代理协作中';
  const details=[item.childSessionId&&'session: '+item.childSessionId,item.provider&&'provider: '+item.provider,item.stopReason&&'stop: '+item.stopReason,item.summary].filter(value=>typeof value==='string'&&value).join('\n');
  return {id:item.id,role:'tool',text:'子代理协作',toolName:'subagent',activity:{state,summary,details}};
 }
 return null;
}

export const messageKey=message=>message.clientUserMessageId|| (message.turnId?JSON.stringify([message.turnId,message.itemId||message.id]):message.id);
export const keepToolMessageReceipt=(saved,incoming)=>saved?.role==='tool'&&incoming?.role==='tool'&&
 saved.toolName===incoming.toolName&&keepToolReceipt(saved.activity?.state,incoming.activity?.state);

function located(message,turnId,item){
 if(message&&typeof turnId==='string')return {...message,turnId,itemId:item.id,...item.studioDetail?{deferredDetail:true}:{}};
 return message;
}

export function upsertItemMessage(messages,item,turnId){
 const message=located(messageForItem(item),turnId,item);if(!message)return messages;
 const matches=value=>messageKey(value)===messageKey(message)||!value.turnId&&value.id===message.id;
 return messages.some(matches)?messages.map(value=>matches(value)&&!keepToolMessageReceipt(value,message)?message:value):[...messages,message];
}

function deltaMessage({id,delta,turnId},previous){
 const location=turnId?{turnId,itemId:id}:{};
 return previous?{...previous,text:previous.text+delta,...location}:{id,role:'agent',text:delta,...location};
}

const acceptsDelta=(message,{turnId})=>!turnId||!message.turnId||message.turnId===turnId;

export function appendMessageDeltas(messages,batch){
 if(!batch.length)return messages;
 if(batch.length===1){
  const entry=batch[0],position=messages.findIndex(message=>message.id===entry.id&&acceptsDelta(message,entry));
  if(position<0)return [...messages,deltaMessage(entry)];
  const previous=messages[position],next=messages.slice();
  for(let at=position;at>=0;at=messages.indexOf(previous,at+1))next[at]=deltaMessage(entry,previous);
  return next;
 }
 const next=messages.slice(),byId=new Map(batch.map(({id})=>[id,[]]));
 next.forEach(({id},position)=>byId.get(id)?.push(position));
 for(const entry of batch){
  const positions=byId.get(entry.id),position=positions.find(at=>acceptsDelta(next[at],entry));
  if(position===undefined){positions.push(next.length);next.push(deltaMessage(entry));continue;}
  const previous=next[position];
  // The earliest compatible row owns the delta, including IDs reused in other turns.
  for(const at of positions)if(next[at]===previous)next[at]=deltaMessage(entry,previous);
 }
 return next;
}

export function replayMessages(turns=[]){const messages=[],indices=new Map();for(const turn of turns)for(const item of turn.items||[]){const message=located(messageForItem(item),turn.id,item);if(!message)continue;const key=messageKey(message),index=indices.get(key);if(index===undefined){indices.set(key,messages.length);messages.push(message);}else messages[index]=message;}return messages;}
