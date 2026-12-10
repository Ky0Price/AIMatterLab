import {AsyncLocalStorage} from 'node:async_hooks';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {AgentHub} from './agent-hub.mjs';
import {providerId} from './contracts.mjs';
import {providerContext} from '../tools/provider-scope.mjs';
import {serviceHistory,serviceNotificationRows} from '../sessions/wake-delivery.mjs';
import {API_PROVIDER_GROUPS} from '../../contracts/agent/model-profiles.mjs';
import {sanitizeProtocolTranscript} from '../../contracts/agent/transcript-sanitizer.mjs';
import {keepToolReceipt} from '../../contracts/agent/conversation-history.mjs';
import {readApiHistory} from './api-model-bridge.mjs';
import {dshPublicThread,markInterruptedDshTurns} from './dsh.mjs';
import {remember} from '../../backend/main/workspace/bounded-map.mjs';

const inertCodex=Object.freeze({close(){}});
const key=(provider,threadId)=>provider+':'+threadId;
const terminalTurn=turn=>['completed','failed','interrupted','cancelled','canceled'].includes(turn?.status);
const exactThreadId=value=>typeof value==='string'&&value.length>0&&value.length<=200&&!/[\x00-\x1f]/.test(value);
const liveItemTypes=new Set(['userMessage','agentMessage','mcpToolCall','commandExecution','fileChange','plan','contextCompaction','subagentActivity']);
const computeQuestionId='compute-resource';
const choiceFailure=code=>Object.assign(Error(code),{operationNotStarted:true});
const operationApprovalTimeout=120000;
const savedHistoryCacheMinTurns=300;
const savedHistoryCacheCharacters=256*1024;

function rememberLiveTurn(entry,event,params){
 const {turn,turnId,item,itemId,delta}=params,active=entry.liveTurn;
 if(event==='turn/started'&&exactThreadId(turn?.id))entry.liveTurn={...turn,items:[...(turn.items||[])]};
 else if(active&&event==='turn/completed'&&turn?.id===active.id)entry.liveTurn=mergeLiveTurn(active,turn);
 else if(active&&turnId===active.id){
  if(['item/started','item/completed'].includes(event)&&liveItemTypes.has(item?.type)&&exactThreadId(item.id)&&
     (event==='item/completed'||item.type!=='contextCompaction')){
   const index=active.items.findIndex(value=>value.id===item.id);
   if(index===-1)active.items.push(item);
   else if(!['mcpToolCall','commandExecution','fileChange'].includes(item.type)||!keepToolReceipt(active.items[index].status,item.status))
    active.items[index]={...active.items[index],...item};
  }else if(event==='item/agentMessage/delta'&&exactThreadId(itemId)&&typeof delta==='string'){
   const index=active.items.findIndex(value=>value.id===itemId),prior=active.items[index];
   if(prior?.type==='agentMessage')active.items[index]={...prior,text:((prior.text||'')+delta).slice(0,2*1024*1024)};
   else if(!prior)active.items.push({id:itemId,type:'agentMessage',text:delta});
  }
 }
}
function mergeLiveTurn(live,history){
 const items=new Map((history.items||[]).map(item=>[item.id,item]));
 for(const item of live.items){
  const current=items.get(item.id);
  if(!current||current.type==='agentMessage'&&typeof current.text==='string'&&typeof item.text==='string'&&item.text.startsWith(current.text))items.set(item.id,item);
 }
 return {...live,...history,items:[...items.values()]};
}

/** Each conversation owns a native transport with a fixed, revocable MCP lease. */
export class ConversationAgentHub extends EventEmitter{
 #savedHistoryPages=new Map();
 #savedHistoryRevision;
 constructor({authCodex,createCodex,runSession=(_identity,run)=>run(),dropSession=()=>{},initialProvider='codex',createHub=options=>new AgentHub(options),...options}){
  super();Object.assign(this,{options,createCodex,createHub,runSession,dropSession});
  this.scope=new AsyncLocalStorage();this.entries=new Map();this.byThread=new Map();
  this.resourceQuestions=new WeakMap();
  this.auth=createHub({...options,codex:authCodex,worker:()=>null,releaseWorker:()=>{}});
  this.auth.on('event',event=>this.emit('event',event));
  this.foreground=this.create(providerId(initialProvider),null);
 }
 updateInstructions(instructions){
  this.options.instructions=instructions;
  this.auth.updateInstructions(instructions);
  for(const entry of this.entries.values())entry.hub.updateInstructions(instructions);
 }
 get active(){return (this.scope.getStore()||this.foreground).provider;}
 get foregroundProvider(){return this.foreground.provider;}
 get root(){return this.auth.root;}
 get vault(){return this.auth.vault;}
 get modelProfiles(){return this.auth.modelProfiles;}
 get credentialRevisions(){return this.auth.credentialRevisions;}
 get loginStatus(){return this.auth.loginStatus;}
 get bridgeWorkers(){return (this.scope.getStore()||this.foreground).hub.bridgeWorkers;}

 create(provider,threadId,{detached=false}={}){
  const id=randomUUID(),entry={id,provider,threadId,requests:new Map(),operationApprovals:new Map(),declinedOperations:new Set(),turnId:null,settledTurns:new Set(),preparing:false,closed:false,detached};
  const opts=this.options,context=()=>entry.hub.contexts.get(provider)||providerContext();
  const hub=this.createHub({...opts,codex:provider==='codex'?this.createCodex():inertCodex,sessionProfileId:id,
   worker:p=>p===provider&&!entry.detached?opts.worker?.(p,id,context()):null,releaseWorker:p=>{if(p===provider&&!entry.detached)opts.releaseWorker?.(p,id);},
   bindWorkerContext:(p,value,binding)=>opts.bindWorkerContext?.(p,value,{...binding,sessionId:id}),
   resourceScope:(p,method)=>entry.detached?null:opts.resourceScope?.(p,method,context(),id)});
  hub.active=provider;
  hub.on('event',event=>this.receive(entry,event));
  if(provider==='codex'){
   hub.codex.on?.('event',event=>{
    if(event.method==='studio/codexDisconnected'&&hub.isContextTransition(provider))return;
    this.receive(entry,event);
   });
   hub.codex.on?.('diagnostic',text=>this.receive(entry,{method:'studio/diagnostic',params:{text}}));
  }
  entry.hub=hub;this.entries.set(id,entry);
  if(threadId!==null)this.byThread.set(key(provider,threadId),entry);
  return entry;
 }

 questionScope(entry,threadId,turnId){
  const {provider}=entry,owner=entry.hub.contexts.get(provider);
  const checkCurrent=()=>!!owner&&!entry.closed&&entry.threadId===threadId&&entry.turnId===turnId&&
   owner.threadId===threadId&&entry.hub.contexts.get(provider)===owner;
  return {...owner,provider,threadId,sessionId:entry.id,checkCurrent};
 }
 bindQuestion(entry,event){
  const {threadId,turnId,questions}=event.params;
  if(!turnId||!Array.isArray(questions)||!this.options.bindResourceQuestion)return;
  const scope=this.questionScope(entry,threadId,turnId);
  if(!scope.checkCurrent())return;
  const bindings=[];
  for(const q of questions){
   if(!q||typeof q.id!=='string'||typeof q.question!=='string'||q.isSecret||q.multiSelect||!Array.isArray(q.options)||
    !q.options.length||!q.options.every(option=>typeof option?.label==='string'))continue;
   const confirm=this.options.bindResourceQuestion(scope,{question:q.question,labels:q.options.map(option=>option.label)});
   if(confirm)bindings.push({id:q.id,confirm});
  }
  // Several independent resource selections need separate actions and scopes.
  if(bindings.length===1)this.resourceQuestions.set(event,bindings[0]);
 }

 // One desktop picker can resolve overlapping acquisitions in the same reply.
 async requestComputeResource(scope,receipt,{access,signal,confirm,title}){
  if(scope?.isSubagent===true)throw choiceFailure('subagent_approval_denied');
  const entry=this.entries.get(scope.sessionId),turnId=entry?.turnId;
  if(!turnId||entry.turnOrigin!=='human')return receipt;
  const {threadId}=scope,owner=this.questionScope(entry,threadId,turnId);
  const current=()=>!signal?.aborted&&entry.provider===scope.provider&&scope.checkCurrent()===true&&owner.checkCurrent();
  if(!current())throw choiceFailure('managed_compute_choice_interrupted');
  let pending=entry.computeChoice;
  if(!pending){
   const id=randomUUID(),{promise,resolve}=Promise.withResolvers();
   const candidates=receipt.candidates,names=candidates.map(resource=>resource.name);
   const duplicateNames=new Set(names).size!==names.length;
   const options=new Map(candidates.map(resource=>[duplicateNames?`${resource.name} (${resource.resourceId})`:resource.name,resource.resourceId]));
   const finish=outcome=>{
    if(entry.computeChoice?.id!==id)return;
    entry.computeChoice=null;
    signal?.removeEventListener('abort',cancel);
    resolve(outcome);
    this.receive(entry,{method:'serverRequest/resolved',params:{threadId,requestId:id}});
   };
   const cancel=()=>finish({error:choiceFailure('managed_compute_choice_interrupted')});
   const submit=result=>{
    const values=result?.answers?.[computeQuestionId]?.answers;
    if(!Array.isArray(values)||values.length!==1||typeof values[0]!=='string'||!values[0].trim()||values[0].length>32768)
     throw Error('Submit one answer to the compute resource picker');
    if(!current()){cancel();return {};}
    const resourceId=options.get(values[0]),custom=resourceId?undefined:values[0].trim();
    try{
     const chosen=confirm({resourceId,custom});
     if(chosen)finish({resourceId:chosen});
     else if(custom)finish({custom});
     else finish({error:choiceFailure('managed_compute_choice_changed')});
    }catch(error){finish({error:error.staleProviderScope?choiceFailure('managed_compute_choice_interrupted'):error});}
    return {};
   };
   pending=entry.computeChoice={id,promise,submit,cancel};
   signal?.addEventListener('abort',cancel,{once:true});
   this.receive(entry,{id,method:'item/tool/requestUserInput',params:{threadId,turnId,questions:[{
    id:computeQuestionId,question:title,isOther:true,options:[...options.keys()].map(label=>({label}))
   }]}});
  }
  const {resourceId,custom,error}=await pending.promise;
  if(!current())throw choiceFailure('managed_compute_choice_interrupted');
  if(error)throw error;
  if(!resourceId)return {...receipt,user_answer:custom};
  const resource=receipt.candidates.find(candidate=>candidate.resourceId===resourceId);
  if(!resource)throw choiceFailure('managed_compute_no_eligible_resource');
  return {status:'target_selected',resource,retry:{resource_id:resourceId,...access?{access}:{}}};
 }

 async requestOperationApproval(scope,{message,details,desktopRead},{signal}={}){
  if(scope?.isSubagent===true)throw choiceFailure('subagent_approval_denied');
  const entry=this.entries.get(scope.sessionId),turnId=entry?.turnId,{threadId}=scope;
  if(!turnId||entry.detached||entry.provider!==scope.provider)throw choiceFailure('operation_approval_interrupted');
  const owner=this.questionScope(entry,threadId,turnId);
  const current=()=>!signal?.aborted&&entry.interruptingTurn!==turnId&&owner.checkCurrent()&&scope.checkCurrent()===true;
  if(!current())throw choiceFailure('operation_approval_interrupted');
  const operation=JSON.stringify([message,details]);
  if(entry.declinedOperations.has(operation))throw choiceFailure('operation_declined_by_user');
  if([...entry.operationApprovals.values()].some(approval=>approval.operation===operation))throw choiceFailure('operation_approval_pending');

  const id=randomUUID(),{promise,resolve}=Promise.withResolvers();
  const finish=outcome=>{
   if(!entry.operationApprovals.delete(String(id)))return;
   clearTimeout(timer);
   signal?.removeEventListener('abort',cancel);
   resolve(outcome);
   this.receive(entry,{method:'serverRequest/resolved',params:{threadId,requestId:id}});
  };
  const cancel=()=>finish('operation_approval_interrupted');
  const submit=result=>{
   if(!['accept','decline','cancel'].includes(result.action)||
      result.action==='accept'&&(!result.content||Array.isArray(result.content)||typeof result.content!=='object'||Object.keys(result.content).length))throw Error('Invalid confirmation response');
   if(!current()){cancel();return {};}
   if(result.action==='decline')entry.declinedOperations.add(operation);
   if(result.action==='accept')this.options.recordOperationApproval?.(scope,{id,operation:message,
    resource:details.resource,paths:[details.source,details.directory,details.path].filter(value=>typeof value==='string'),desktopRead});
   finish(result.action==='accept'?'approved':result.action==='decline'?'operation_declined_by_user':'operation_approval_interrupted');
   return {};
  };
  const timer=setTimeout(()=>finish('operation_approval_expired'),operationApprovalTimeout);
  timer.unref?.();
  entry.operationApprovals.set(String(id),{operation,submit,cancel});
  signal?.addEventListener('abort',cancel,{once:true});
  const riskLevel=details?.risk_level==='high'?'high':'normal';
  this.receive(entry,{id,method:'mcpServer/elicitation/request',params:{
   threadId,turnId,serverName:'AIMatterLab',mode:'form',message,
   requestedSchema:{type:'object',properties:{},additionalProperties:false},
   _meta:{
    codex_approval_kind:'mcp_tool_call',
    risk_level:riskLevel,
    ...(details?.boundary_reason?{boundary_reason:details.boundary_reason}:{}),
    ...(details?.resolved_target||details?.path?{resolved_target:details.resolved_target??details.path}:{}),
    ...(details?.impact?{impact:details.impact}:{}),
    tool_params:details,
   },
  }});
  const outcome=await promise;
  if(!current())throw choiceFailure('operation_approval_interrupted');
  if(outcome!=='approved')throw choiceFailure(outcome);
  return true;
 }

 entry(provider,threadId){
  providerId(provider);
  if(threadId!==undefined&&threadId!==null&&!exactThreadId(threadId))throw Error('Invalid conversation identity');
  const current=this.scope.getStore();
  if(current?.provider===provider&&(threadId===undefined||threadId===current.threadId))return current;
  if(this.foreground.provider===provider&&(threadId===undefined||threadId===this.foreground.threadId))return this.foreground;
  if(threadId===undefined||threadId===null)return this.create(provider,null);
  if(this.auth.deleted(provider,threadId))throw Error('Conversation was deleted');
  return this.byThread.get(key(provider,threadId))||this.create(provider,threadId);
 }

 identity(entry){return {id:entry.id,provider:entry.provider,threadId:entry.threadId,isForeground:()=>this.foreground===entry};}
 sessionIdentity(provider,threadId){
  const entry=threadId===undefined?(this.scope.getStore()||this.foreground):this.byThread.get(key(provider,threadId));
  return entry?.provider===provider&&!entry.closed?this.identity(entry):null;
 }
 selectForeground(provider,threadId){
  providerId(provider);
  const previous=this.foreground;
  this.foreground=threadId===null?this.create(provider,null):this.entry(provider,threadId);
  this.retireDraft(previous);
  return this.identity(this.foreground);
 }
 retireDraft(entry){if(entry!==this.foreground&&entry.threadId===null&&!entry.operations&&!this.busy(entry))this.retire(entry);}
 retire(entry){
  if(entry.closed)return;
  entry.closed=true;this.entries.delete(entry.id);this.clearRoadmapSend(entry);
  entry.computeChoice?.cancel();
  for(const approval of entry.operationApprovals.values())approval.cancel();
  if(this.byThread.get(key(entry.provider,entry.threadId))===entry)this.byThread.delete(key(entry.provider,entry.threadId));
  entry.hub.close();this.dropSession(entry.id);
 }
 adopt(entry,threadId){
  if(!exactThreadId(threadId))throw Error('Invalid native conversation identity');
  const existing=this.byThread.get(key(entry.provider,threadId));
  if(existing&&existing!==entry)throw Error('Native conversation already belongs to another transport');
  if(entry.threadId&&entry.threadId!==threadId){this.clearRoadmapSend(entry);this.byThread.delete(key(entry.provider,entry.threadId));entry.liveTurn=null;entry.settledTurns.clear();}
  entry.threadId=threadId;this.byThread.set(key(entry.provider,threadId),entry);this.publishState(entry);
 }

 /** Capture origin before asynchronous preparation. Nested calls inherit that origin. */
 runInConversation(provider,threadId,run,{claimTurn=false,ifBusy,origin='human'}={}){
  const entry=this.entry(provider,threadId);
  return this.runEntry(entry,run,{claimTurn,ifBusy,origin});
 }
 runEntry(entry,run,{claimTurn=false,ifBusy,origin='human'}={}){
  if(this.scope.getStore()===entry)return run();
  if(claimTurn&&this.busy(entry)){
   if(ifBusy)return ifBusy();
   throw Error('This conversation already has a reply in progress');
  }
  return this.scope.run(entry,()=>this.runSession(this.identity(entry),async()=>{
   entry.operations=(entry.operations||0)+1;
   if(claimTurn){entry.preparing=true;entry.turnOrigin=origin;entry.workflowDraftTurn=null;this.clearRoadmapSend(entry);entry.turnGeneration=(entry.turnGeneration||0)+1;this.publishState(entry);}
   try{return await run();}finally{
    entry.operations--;
    if(claimTurn){entry.preparing=false;if(!entry.turnId){entry.workflowDraftTurn=null;this.clearRoadmapSend(entry);}this.publishState(entry);}
    this.retireDraft(entry);
   }
  }));
 }
 runForScope(scope,run){
  if(scope?.sessionId===undefined)return run();
  const entry=this.entries.get(scope.sessionId);
  if(!entry||entry.provider!==scope.provider||scope.checkCurrent?.()!==true)throw Error('Invalid conversation tool scope');
  return this.scope.run(entry,run);
 }
 captureToolScope(scope){
  if(scope.sessionId===undefined)return scope;
  const entry=this.entries.get(scope.sessionId),generation=entry?.turnGeneration;
  return Object.freeze({...scope,checkCurrent:()=>!!entry&&!entry.closed&&entry.provider===scope.provider&&entry.turnGeneration===generation&&scope.checkCurrent()===true});
 }

 busy(entry){return !!(entry?.preparing||entry?.turnId||entry?.hub.contextBusy());}
 isBusy(provider,threadId){return this.busy(this.byThread.get(key(provider,threadId)));}
 activeTurn(provider,threadId){return this.byThread.get(key(provider,threadId))?.turnId??null;}
 allowWorkflowDraftForTurn(provider,threadId,request){
  const entry=this.scope.getStore();
  if(!entry||entry.closed||entry.provider!==provider||entry.threadId!==threadId||!entry.preparing||entry.turnOrigin!=='human'||entry.turnId||typeof request!=='string'||!request.trim())return;

  const draft={request};entry.workflowDraftTurn=draft;
  return ()=>{if(entry.workflowDraftTurn===draft)entry.workflowDraftTurn=null;};
 }
 workflowDraftTurn({provider,threadId,sessionId,checkCurrent}){
  if(checkCurrent?.()!==true)return null;
  const entry=this.entries.get(sessionId);
  return entry&&!entry.closed&&entry.provider===provider&&entry.threadId===threadId&&entry.turnOrigin==='human'&&entry.turnId&&entry.turnId!==entry.interruptingTurn?entry.workflowDraftTurn:null;
 }
 allowRoadmapSend(owner,admission){
  const entry=this.scope.getStore(),context=entry?.hub.contexts.get(owner.provider);
  if(!admission||!entry||entry.closed||entry.detached||!entry.preparing||entry.turnId||entry.turnOrigin!=='human'||
    entry.provider!==owner.provider||entry.threadId!==owner.threadId||context?.threadId!==owner.threadId||
    context?.taskId!==owner.taskId||context?.projectId!==owner.projectId)return;
  const send={...admission,owner:Object.freeze({...owner}),context,generation:entry.turnGeneration,run:new AbortController()};
  entry.roadmapSend=send;
  return ()=>{if(entry.roadmapSend===send)this.clearRoadmapSend(entry);};
 }
 clearRoadmapSend(entry){
   const send=entry.roadmapSend;entry.roadmapSend=null;
   send?.run.abort();send?.invalidateDirection?.();
 }
 roadmapSendForTurn(scope){
  const entry=this.entries.get(scope?.sessionId),send=entry?.roadmapSend;
  if(!send||scope.isSubagent||entry.closed||entry.detached||entry.provider!==scope.provider||entry.threadId!==scope.threadId||
     entry.turnOrigin!=='human'||!entry.turnId||entry.turnId!==send.turnId||entry.turnId===entry.interruptingTurn||entry.turnGeneration!==send.generation||
     entry.hub.contexts.get(scope.provider)!==send.context||scope.taskId!==send.owner.taskId||scope.projectId!==send.owner.projectId||scope.checkCurrent?.()!==true)return null;
  return Object.freeze({request:send.request,requestId:send.requestId,owner:send.owner,
   generation:send.generation,turnId:entry.turnId,resource:send.resource,revision:send.revision,signal:send.run.signal,
   checkResource:send.checkResource,direction:send.direction});
 }

 bindRoadmapDirection(entry,turnId){
  const send=entry.roadmapSend;if(!send||Object.hasOwn(send,'direction')||entry.turnId!==turnId)return;
  send.turnId=turnId;
  try{send.direction=this.roadmapDirectionTransport(entry,send);}catch{send.direction=null;}
 }
 roadmapDirectionTransport(entry,send){
  const {provider,threadId,turnId}=entry,bridge=entry.hub.bridge(provider),child=bridge?.process;
  if(!child)return null;
  const attached=()=>{
   if(send.run.signal.aborted||entry.closed||entry.provider!==provider||entry.threadId!==threadId||entry.hub.bridge(provider)!==bridge||bridge.process!==child||entry.turnId!==turnId)
    throw Error('Original provider turn changed');
  };
  if(provider==='codex'){
   const {host}=bridge,selection=bridge.directionTurns?.get(threadId),authBinding=host?.captureDirectionAuth?.();
   if(selection?.modelProvider!=='openai'||!selection.model||!selection.effort||!authBinding||!this.options.codexRoadmapDirection)return null;
   const {executable,lifecycle,contextKey,compatibility}=bridge,installedVersion=compatibility?.installedVersion;
   // Only the typed submit enters review; later ambiguity invalidates it.
    let used=false;
    const invalidate=()=>bridge.invalidateDirectionSelection?.(threadId,selection);
    send.invalidateDirection=invalidate;
    const assertCurrent=()=>{
     try{
      attached();
      if(entry.roadmapSend!==send||entry.turnGeneration!==send.generation||entry.hub.contexts.get(provider)!==send.context)
       throw Error('Original provider turn changed');
      if(bridge.host!==host)throw Error('Original Codex account changed');
      host.assertDirectionAuth(authBinding,used?undefined:selection);
      if(bridge.directionTurns.get(threadId)!==selection||bridge.executable!==executable||bridge.lifecycle!==lifecycle||
         bridge.contextKey!==contextKey||bridge.compatibility?.installedVersion!==installedVersion)
       throw Error('Original Codex model changed');
      send.checkResource?.();send.resource?.assertCurrent();
     }catch(error){invalidate();throw error;}
    };
   return {assertCurrent,run:async(data,{signal,assertCurrent:check})=>{
     if(used)throw Error('Original Codex turn was already interpreted');
     const current=()=>{signal.throwIfAborted();assertCurrent();check();};
     try{
      current();
      await bridge.recheckDirectionAuth?.(authBinding,selection,current,signal);
      if(used)throw Error('Original Codex turn was already interpreted');
      used=true;current();
     }catch(error){invalidate();throw error;}
     return this.options.codexRoadmapDirection({executable,installedVersion,authBinding,...selection,data,signal,assertCurrent:current});
    }};
  }
  return bridge.captureRoadmapDirection?.(threadId,turnId,attached)??null;
 }
 turnOrigin(provider,threadId){return this.byThread.get(key(provider,threadId))?.turnOrigin;}
 contextBusy(){return [...this.entries.values()].some(entry=>this.busy(entry));}
 assertContextIdle(){
  const origin=this.scope.getStore();
  if(origin?origin.turnId||origin.hub.contextBusy():this.contextBusy())throw Error('Stop the current reply before changing its connection or authorization');
 }
 turnState(entry){return {provider:entry.provider,threadId:entry.threadId,busy:this.busy(entry),turnId:entry.turnId,phase:entry.turnId?'working':entry.preparing?'preparing':'idle'};}
 turnStates(){return [...this.byThread.values()].filter(entry=>this.busy(entry)).map(entry=>this.turnState(entry));}
 publishState(entry){
  if(!entry.threadId||entry.closed)return;
  const state=this.turnState(entry),stamp=JSON.stringify(state);
  if(stamp!==entry.stateStamp){entry.stateStamp=stamp;this.emit('event',{method:'studio/agentTurnState',provider:entry.provider,params:state});}
 }
 receive(entry,event){
  if(entry.closed)return;
  const params=event.params||{},threadId=params.threadId||params.thread?.id||entry.threadId;
  if(threadId&&entry.threadId&&threadId!==entry.threadId&&!(entry.replacing&&event.method==='thread/started'))return;
  const started=event.method==='turn/started',completed=event.method==='turn/completed',turnId=params.turn?.id;
  if(started&&(!exactThreadId(turnId)||entry.settledTurns.has(turnId)||entry.turnId&&entry.turnId!==turnId))return;
  if(completed&&(!exactThreadId(turnId)||turnId!==entry.turnId))return;
  if(params.turnId&&params.turnId!==entry.turnId&&(event.id!==undefined||event.method.startsWith('item/')||event.method==='error'))return;
  rememberLiveTurn(entry,event.method,params);
  const tagged={...event,provider:entry.provider,params:{...params,...threadId?{threadId}:{}}};
  if(event.method==='studio/accountUpdated'&&entry.hub.loginStatus[entry.provider]?.modelAccess==='passed')this.auth.loginStatus[entry.provider]={...this.auth.loginStatus[entry.provider],modelAccess:'passed'};
  if(started){entry.turnId=turnId;this.bindRoadmapDirection(entry,turnId);}
  if(completed){
   entry.settledTurns.add(turnId);
   entry.turnId=null;entry.workflowDraftTurn=null;this.clearRoadmapSend(entry);
   entry.computeChoice?.cancel();
   for(const approval of entry.operationApprovals.values())approval.cancel();
   entry.declinedOperations.clear();
   entry.requests.clear();
   if(entry.provider==='kimi'){
    const bridge=entry.hub.bridge('kimi'),session=bridge?.sessions?.get(threadId);
    if(session)this.rememberKimiHistory(bridge.thread(session),turnId);
   }
   tagged.params.studioTurnBusy=this.busy(entry);
  }
  if(event.method==='studio/codexDisconnected'){
   entry.turnId=null;entry.workflowDraftTurn=null;this.clearRoadmapSend(entry);entry.computeChoice?.cancel();
   for(const approval of entry.operationApprovals.values())approval.cancel();
   entry.declinedOperations.clear();entry.requests.clear();
  }
  if(event.id!==undefined&&threadId){
   entry.requests.set(String(event.id),tagged);
   if(event.method==='item/tool/requestUserInput'&&entry.computeChoice?.id!==event.id)this.bindQuestion(entry,tagged);
  }
  if(event.method==='serverRequest/resolved')entry.requests.delete(String(params.requestId));
  this.emit('event',tagged);this.publishState(entry);
 }

 bridge(provider,threadId){return (threadId!==undefined?this.byThread.get(key(provider,threadId)):this.scope.getStore()||this.foreground)?.hub.bridge(provider);}
 prepareApiTurnModel(provider,params){return this.entry(provider,params.threadId).hub.ensureBridge(provider).prepareTurnModel(params);}
 toolConnection(provider,threadId){return (threadId!==undefined?this.byThread.get(key(provider,threadId)):this.scope.getStore()||this.foreground)?.hub.bridgeWorkers.get(provider);}
 preferences(provider){return this.auth.preferences(provider);}
 path(provider){return this.auth.path(provider);}
 threads(provider){return this.auth.threads(provider);}
 codexThreadState(threadId){return this.auth.codexThreadState(threadId);}
 threadReady(threadId){return this.byThread.get(key('codex',threadId))?.hub.threadReady(threadId)===true;}

 historySession(provider,threadId){
  const entry=this.byThread.get(key(provider,threadId));
  if(!entry||entry.closed)return null;
  const {phase,provider:ignored,...state}=this.turnState(entry);
  return {...state,turn:entry.liveTurn,requests:[...entry.requests.values()]};
 }
 rememberKimiHistory(thread,completedTurnId){
  const {catalog}=this.options,threadId=thread.id;
  if(this.auth.deleted('kimi',threadId))return;
  const previous=catalog.get('kimi-history',threadId);
  const latest=completedTurnId&&thread.turns?.find(turn=>turn.id===completedTurnId);
  if(previous&&!latest)return;
  const turns=previous?[...previous.turns.filter(turn=>turn.id!==completedTurnId),latest]:thread.turns||[];
  catalog.put('kimi-history',threadId,{id:threadId,provider:'kimi',turns});
 }
 readSavedHistoryPage(provider,threadId,before,limit){
  const {catalog}=this.options,bridge=this.bridge(provider,threadId);
  if(bridge?.sessions?.has(threadId)){
   // Scheduled notes can be embedded in a different turn and need a complete
   // projection. The live fast path only handles an unmodified turn sequence.
   if(bridge.provider!==provider||!bridge.readLiveHistoryPage||serviceNotificationRows(catalog,provider,threadId).length)return null;
   return bridge.readLiveHistoryPage(threadId,before,limit,this.historySession(provider,threadId)?.turn);
  }
  const kind=API_PROVIDER_GROUPS.includes(provider)?'api-dsh-history':provider==='deepseek'?'deepseek-dsh-history':null;
  if(!kind)return null;
  // Worker receipts can change the displayed tool state without editing the
  // transcript itself. Use the revision of the whole local catalog.
  const revision=catalog.readRevision?.();
  if(revision!==this.#savedHistoryRevision){
   this.#savedHistoryPages.clear();
   this.#savedHistoryRevision=revision;
  }
  const cacheKey=JSON.stringify([provider,threadId,before,limit]);
  const cached=revision!=null&&this.#savedHistoryPages.get(cacheKey);
  if(cached)return structuredClone(cached);
  const page=catalog.historyPage?.(kind,threadId,before,limit);
  if(!page||page.metadata.threadId!==threadId||page.metadata.harness!=='dsh'||page.metadata.schemaVersion!==1||
     page.metadata.provider!==provider&&!(provider==='deepseek'&&page.metadata.provider===null))return null;
  const {turns}=sanitizeProtocolTranscript(dshPublicThread({id:threadId,turns:page.turns},provider,catalog));
  markInterruptedDshTurns(turns);
  const result={turns,hasEarlier:page.hasEarlier};
  if(revision!=null&&page.metadata.length>=savedHistoryCacheMinTurns&&page.sourceCharacters<=savedHistoryCacheCharacters&&
     JSON.stringify(result).length<=savedHistoryCacheCharacters&&revision===catalog.readRevision()){
   remember(this.#savedHistoryPages,cacheKey,structuredClone(result),{max:8});
  }
  return result;
 }
 async readLocalConversationHistory(provider,threadId){
  const {catalog}=this.options,bridge=this.bridge(provider,threadId);
  if(API_PROVIDER_GROUPS.includes(provider))return (bridge?.readHistory?.(threadId)??readApiHistory(catalog,provider,threadId)).thread;
  if(provider==='deepseek'){
   const live=bridge?.sessions?.get(threadId),native=live||catalog.get('deepseek-dsh-history',threadId);
   if(native&&(native.schemaVersion!==1||native.harness!=='dsh'||native.id!==threadId))throw Error('Unsupported DeepSeek Harness history');
   const saved=native||catalog.get('deepseek-history',threadId);
   if(!saved||saved.id!==undefined&&saved.id!==threadId||saved.provider!==undefined&&saved.provider!==provider)throw Error('DeepSeek conversation history is unavailable');
   const thread=live?bridge.publicThread(live):sanitizeProtocolTranscript(dshPublicThread({...saved,id:threadId},provider,catalog));
   if(!live)markInterruptedDshTurns(thread.turns);
   return thread;
  }
  const live=bridge?.sessions?.get(threadId),saved=catalog.get('kimi-history',threadId);
  if(saved?.id===threadId&&saved.provider===provider)return saved;
  if(live)return bridge.thread(live);
  throw Error('Open this conversation once to load its provider history');
 }
 async startPlainDiscussion(provider){
  const entry=this.create(provider,null,{detached:true});
  return this.runEntry(entry,async()=>{
   let result;
   if(API_PROVIDER_GROUPS.includes(provider)){
    // API conversations can allocate a local identity before any process starts.
    result=await entry.hub.ensureBridge(provider).request('thread/start',{});
   }else{
    await entry.hub.connect(provider,{checkLogin:true});
    result=await entry.hub.rpc(provider,'thread/start',{});
   }
   if(!result?.thread?.id)throw Error('Provider did not create a discussion');
   this.adopt(entry,result.thread.id);entry.detached=false;
   return result.thread;
  });
 }

 selectContext(provider,value={}){
  const context=providerContext(value),origin=this.scope.getStore(),entry=origin?.provider===provider?origin:this.entry(provider,context.threadId);
  if(origin&&context.threadId&&context.threadId!==entry.threadId)throw Error('Trusted provider binding belongs to another conversation');
  return this.withEntry(entry,()=>{
   entry.replacing=context.threadId===null&&!!entry.threadId;
   return entry.hub.selectContext(provider,context);
  });
 }
 withEntry(entry,run){
  if(this.scope.getStore()===entry)return run();
  return this.runEntry(entry,run);
 }
 connect(provider,{threadId,...options}={}){
  if(threadId===undefined&&!this.scope.getStore()&&provider!==this.foreground.provider)this.selectForeground(provider,null);
  const entry=this.entry(provider,threadId);
  return this.withEntry(entry,async()=>{
   const bridge=entry.hub.bridge(provider);
   if(this.busy(entry)&&bridge?.process){if(entry.threadId&&API_PROVIDER_GROUPS.includes(provider))bridge.boundModel({threadId:entry.threadId});options.assertCurrent?.();return bridge.starting||bridge.info;}
   return entry.hub.connect(provider,{...options,threadId:entry.threadId});
  });
 }
 async readActive(provider,threadId,method,params){
  const entry=this.byThread.get(key(provider,threadId));
  if(!entry||entry.closed)throw Error('Conversation transport is unavailable');
  if(this.auth.deleted(provider,threadId))throw Error('Conversation was deleted');
  if(method==='thread/resume'&&API_PROVIDER_GROUPS.includes(provider)){
   const bridge=entry.hub.ensureBridge(provider),{session}=bridge.boundModel(params);
   return {...bridge.readHistory(threadId),model:session.model,reasoningEffort:session.effort};
  }
  const bridge=entry.hub.bridge(provider),thread=async()=>{
   if(bridge?.process){
    try{const result=await bridge.request('thread/read',{threadId,includeTurns:params.excludeTurns!==true});if(result?.thread?.id===threadId)return result;}
    catch(error){if(!this.busy(entry))throw error;}
   }
   const saved=this.options.catalog.get('thread',threadId);
   if(saved?.id===threadId&&provider==='codex')return {thread:saved};
   return {thread:{id:threadId,...this.options.catalog.get('agent-thread',key(provider,threadId)),turns:[]}};
  };
  const result=await thread();
  if(method==='thread/resume'){
   const session=bridge?.sessions?.get(threadId),model=bridge?.threadModels?.get(threadId)||session?.model||bridge?.model||params.model;
   return {...result,model,reasoningEffort:session?.effort};
  }
  return this.decorateRead(entry,result);
 }
 decorateRead(entry,result){
  const native=result.thread?.turns||[],live=entry.liveTurn,index=live?native.findIndex(turn=>turn.id===live.id):-1;
  const turns=live&&index>=0?native.map((turn,item)=>item===index?mergeLiveTurn(live,turn):turn):live?[...native,live]:native;
  const history=serviceHistory(this.options.catalog,entry.provider,entry.threadId,turns);
  const thread=result.thread?{...result.thread,turns:history}:result.thread;
  return {...result,thread:API_PROVIDER_GROUPS.includes(entry.provider)?sanitizeProtocolTranscript(thread):thread,studioSession:{...this.turnState(entry),requests:[...entry.requests.values()]}};
 }
 rpc(provider,method,params={},{assertCurrent=()=>{}}={}){
  if(method.startsWith('account/'))return this.accountRpc(provider,method,params);
  const entry=this.entry(provider,params.threadId);
  return this.withEntry(entry,async()=>{
   assertCurrent();
   if(entry.closed||params.threadId&&this.auth.deleted(provider,params.threadId))throw Error('Conversation was deleted');
   const hub=entry.hub;
   if(method==='thread/read'&&API_PROVIDER_GROUPS.includes(provider)){
    const result=await hub.rpc(provider,method,params);
    if(entry.closed||this.auth.deleted(provider,params.threadId))throw Error('Conversation was deleted');
    return this.decorateRead(entry,result);
   }
   if(method==='model/select'&&entry.roadmapSend&&entry.turnId)this.clearRoadmapSend(entry);
    if(method==='turn/interrupt'||method==='turn/steer'){
    const turnId=method==='turn/interrupt'?params.turnId:params.expectedTurnId;
    if(!turnId||turnId!==entry.turnId)throw Error('The specified reply is no longer active in this conversation');
    // Steering changes the original instruction; no old submission can survive it.
    this.clearRoadmapSend(entry);
    if(method==='turn/interrupt'){
     entry.interruptingTurn=turnId;
     for(const approval of entry.operationApprovals.values())approval.cancel();
    }
   }
   if(['thread/read','thread/resume'].includes(method)&&this.busy(entry)&&params.threadId)return this.readActive(provider,params.threadId,method,params);
   if(!hub.bridge(provider)?.process&&!hub.bridge(provider)?.starting){
    if(!['thread/read','thread/resume','turn/start','model/list','thread/start'].includes(method))throw Error('Connect '+provider+' first');
    const connected=await hub.connect(provider,{checkLogin:true,threadId:entry.threadId,model:params.model});
    assertCurrent();
    if(connected?.loginRequired||connected?.authRequired)throw Error('Provider authentication is required');
   }
   const result=await hub.rpc(provider,method,params,{assertCurrent});
   if(method==='thread/start'&&result.thread?.id)this.adopt(entry,result.thread.id);
   if(provider==='kimi'&&['thread/start','thread/resume'].includes(method)&&result.thread)this.rememberKimiHistory(result.thread);
   if(method==='turn/start'&&result.turn?.id&&!entry.settledTurns.has(result.turn.id)&&!terminalTurn(result.turn)){
    entry.turnId=result.turn.id;this.bindRoadmapDirection(entry,result.turn.id);this.publishState(entry);
   }
   if(method==='thread/read')return this.decorateRead(entry,result);
   return result;
  });
 }
 async accountRpc(provider,method,params){
  if(method==='account/read')return this.account(provider);
  if(method==='account/logout')return this.logout(provider);
  if(method==='account/login/start')return this.login(provider,params);
  if(method==='account/login/cancel')return this.cancelCodexLogin(params.loginId);
  if(provider!=='codex')throw Error('Unsupported provider account operation');
  await this.auth.startCodexAuthentication();return this.auth.codex.request(method,params);
 }
 respond(provider,threadId,id,result){
  const entry=this.byThread.get(key(provider,threadId));
  const request=entry?.requests.get(String(id));
  if(!request)throw Error('Agent request no longer belongs to this conversation');
  if(entry.computeChoice?.id===id)return entry.computeChoice.submit(result);
  const approval=entry.operationApprovals.get(String(id));
  if(approval)return approval.submit(result);
  const binding=this.resourceQuestions.get(request),answer=binding&&result?.answers?.[binding.id]?.answers;
  const value=entry.hub.respond(provider,id,result);
  entry.requests.delete(String(id));
  if(binding&&Array.isArray(answer)&&answer.length===1)binding.confirm(answer[0]);
  return value;
 }
 account(provider){
  const entry=this.scope.getStore()||this.foreground,bridge=entry?.hub.codex;
  // A reused ChatGPT subscription can be held in the conversation process only.
  const phase=this.auth.loginStatus?.codex?.phase;
  if(provider==='codex'&&entry?.provider==='codex'&&bridge?.process&&bridge.isolationReady&&!bridge.isolation?.authenticationOnly&&
     (!phase||(['cancelled','failed'].includes(phase)&&bridge.host?.usingNativeLogin?.())))return entry.hub.account(provider);
  return this.auth.account(provider);
 }
 async login(provider,value){
  this.assertProviderIdle(provider);
  const result=await this.auth.login(provider,value);
  if(['deepseek','qwen','compatible'].includes(provider))this.resetProvider(provider);
  return result;
 }
 async logout(provider){this.assertProviderIdle(provider);this.resetProvider(provider);return this.auth.logout(provider);}
 cancelLogin(provider){return this.auth.cancelLogin(provider);}
 cancelCodexLogin(id){return this.auth.cancelCodexLogin(id);}
 testConnection(provider){return this.auth.testConnection(provider);}
 createApiBridge(provider,options){return this.auth.createApiBridge(provider,options);}
 assertProviderIdle(provider){if([...this.entries.values()].some(entry=>entry.provider===provider&&this.busy(entry)))throw Error('Stop this provider’s active replies before changing its credentials');}
 resetProvider(provider,{clearModels=false}={}){
  for(const entry of this.entries.values()){
   if(entry.provider!==provider)continue;
   entry.hub.disconnect(provider);
   const bridge=entry.hub.bridge(provider);
   if(clearModels&&bridge){bridge.sessions?.clear();bridge.model=undefined;bridge.modelInfos=[];}
  }
 }
 configure(provider,preferences,threadId,model){
  const entry=this.entry(provider,threadId);
  return this.withEntry(entry,()=>entry.hub.configure(provider,preferences,threadId,model));
 }
 disconnect(provider,threadId){
  const entry=threadId!==undefined?this.byThread.get(key(provider,threadId)):(this.scope.getStore()||this.foreground);
  if(entry?.provider!==provider)return;
  if(this.busy(entry))throw Error('Stop this conversation’s reply before disconnecting its provider');
  entry.hub.disconnect(provider);
 }
 forget(provider,threadId){
  const entry=this.byThread.get(key(provider,threadId));
  if(!entry)return;
  if(entry===this.foreground)this.foreground=this.create(provider,null);
  this.retire(entry);
 }
 close(){
  const provider=this.foreground.provider;
  this.#savedHistoryPages.clear();
  for(const entry of this.entries.values())this.retire(entry);
  this.auth.close();this.foreground=this.create(provider,null);
 }
}
