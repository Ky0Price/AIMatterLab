import {providerId} from '../providers/contracts.mjs';
import {scheduleOwnerId,parentlessScheduleProject} from '../../desktop/platform/schedule-owner.mjs';

const namespace='agent-service-notification';
const identifier=value=>typeof value==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(value);
const label=id=>`[AIMatterLab scheduled service notification ${id}]`;
const message=record=>({id:'service:'+record.id,type:'serviceMessage',text:record.text,createdAt:record.createdAt});
const notificationTurn=row=>({id:'service:'+row.id,status:'completed',items:[message(row)]});

export function serviceNotificationRows(catalog,provider,threadId){
 const indexed=typeof threadId==='string'&&threadId.isWellFormed()&&typeof provider==='string'&&provider.isWellFormed();
 const rows=(indexed?catalog.serviceNotificationsForConversation?.(provider,threadId):null)??catalog.list(namespace);
 return rows.filter(row=>row.provider===provider&&row.threadId===threadId);
}

// Desktop-only notices have no provider turn. A scheduled wake has its own
// matching user item in native history and stays attached to that turn.
export function desktopNotificationTurns(catalog,provider,threadId){
 return serviceNotificationRows(catalog,provider,threadId).filter(row=>!row.scheduleId)
  .map(notificationTurn).sort((a,b)=>b.items[0].createdAt-a.items[0].createdAt||a.id.localeCompare(b.id));
}

export function nativeTurnTime(turn){
 for(const seconds of [turn.startedAt,turn.completedAt])if(Number.isFinite(seconds))return seconds*1000;
 // Older Codex responses can omit startedAt on a UUIDv7 turn.
 if(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(turn.id))return parseInt(turn.id.slice(0,13).replace('-',''),16);
 return -Infinity;
}

/** Reconcile the local notification with any matching item in native history. */
export function serviceHistory(catalog,provider,threadId,turns=[],{appendUnmatched=true}={}){
 const rows=serviceNotificationRows(catalog,provider,threadId);
 if(!rows.length)return turns;
 const known=new Map(rows.map(row=>[row.id,row])),remaining=new Map(known);
 const history=turns.map(turn=>({
  ...turn,items:(turn.items||[]).flatMap(item=>{
   const text=item.type==='userMessage'&&item.content?.find(part=>part.type==='text')?.text;
   const id=typeof text==='string'&&/^\[AIMatterLab scheduled service notification ([A-Za-z0-9_.:-]{1,200})\]\n/.exec(text)?.[1];
   const row=id?known.get(id):item.type==='serviceMessage'&&typeof item.id==='string'&&item.id.startsWith('service:')?known.get(item.id.slice(8)):null;
   if(!row)return [item];
   if(!row.scheduleId)return [];
   return remaining.delete(row.id)?[message(row)]:[];
  })
 }));
 if(appendUnmatched){
  const pending=[...remaining.values()].sort((a,b)=>a.createdAt-b.createdAt||b.id.localeCompare(a.id));
  const result=[];let next=0;
  for(const turn of history){
   while(next<pending.length&&pending[next].createdAt<nativeTurnTime(turn))result.push(notificationTurn(pending[next++]));
   result.push(turn);
  }
  return [...result,...pending.slice(next).map(notificationTurn)];
 }
 return history;
}

/** Only the main-owned worker poller can admit a background model turn. */
export function createAgentWakeDelivery({catalog,agents,dispatch,canWake=()=>true,runProject=()=>null,now=Date.now}){
 return async function wake(delivery){
  const scope=delivery?.scope,provider=providerId(scope?.provider),threadId=scope?.threadId;
  if(!identifier(delivery?.id)||!identifier(delivery.scheduleId)||!identifier(threadId)||!identifier(scope.taskId)||!identifier(scope.projectId)||typeof delivery.text!=='string'||!delivery.text.trim()||Buffer.byteLength(delivery.text)>8192)throw Error('Invalid scheduled notification');
  if(catalog.get(namespace,delivery.id))return true;
  if(agents.isBusy(provider,threadId))return false;
  const ownsSchedule=()=>{
   const conversation=catalog.get('conversation',provider+':'+threadId);
   if(conversation?.provider!==provider||conversation.threadId!==threadId)return false;
   const task=conversation.taskId&&catalog.get('agent-task',conversation.taskId);
   if(conversation.taskId&&(!task||task.provider!==provider||task.threadId!==threadId))return false;
   const owner={provider,threadId,taskId:task?.id??null,projectId:task?.authoring?.projectId||task?.projectId||conversation.projectId||null};
   const expected=scope.runId?runProject(owner,delivery.sourceId,scope.runId)||owner.projectId:parentlessScheduleProject(owner);
   if(expected===scope.projectId&&scheduleOwnerId(owner)===scope.taskId)return true;
   if(!task?.conversationDraft)return false;
   const prior={provider,threadId,taskId:null,projectId:conversation.projectId||null};
   const priorProject=scope.runId?runProject(prior,delivery.sourceId,scope.runId)||prior.projectId:parentlessScheduleProject(prior);
   return priorProject===scope.projectId&&scheduleOwnerId(prior)===scope.taskId;
  };
  if(!ownsSchedule()||!await canWake(delivery))return 'discarded';
  return agents.runInConversation(provider,threadId,async()=>{
   if(catalog.get(namespace,delivery.id))return true;
   if(!await canWake(delivery)||!ownsSchedule())return 'discarded';
   const record={id:delivery.id,scheduleId:delivery.scheduleId,provider,threadId,taskId:scope.taskId,projectId:scope.projectId,text:delivery.text,createdAt:now(),status:'admitted'};
   // Persist admission before touching the provider. An uncertain transport
   // response must never cause the same scheduled model turn to run again.
   catalog.put(namespace,record.id,record);
   agents.emit('event',{method:'studio/serviceNotification',provider,params:{threadId,message:message(record)}});
   try{
    const input=[{type:'text',text:label(record.id)+'\n'+record.text+'\n\nThis is a scheduled service notification for the existing conversation. Review the authorized workflow as needed and report its current state.'}];
    const result=await dispatch({provider,method:'turn/start',params:{threadId,input}},{notification:record});
    if(typeof result?.turn?.id!=='string')throw Error('No scheduled reply receipt');
    catalog.put(namespace,record.id,{...record,status:'acknowledged',turnId:result.turn.id});
   }catch{
    catalog.put(namespace,record.id,{...record,status:'unconfirmed'});
   }
   return true;
  },{claimTurn:true,ifBusy:()=>false,origin:'service'});
 };
}
