import {EventEmitter} from 'node:events';
import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {dshRuntime} from '../../desktop/platform/dsh-runtime.mjs';
import {createJsonlFramer} from './jsonl-frames.mjs';
import {DSH_CONTROL_METHOD,DSH_QUESTION_TOOL,DSH_SUBAGENT_TOOLS,dshToolCallId} from './dsh-policy.mjs';
import {submitAttemptToolReceipt,toolAttemptNamespace,validDshToolCallId} from '../../contracts/compute/run-operation-receipt.mjs';
import {inventoryDigest,observeAdapterInput,observeAdapterPromise,trackNormalizedTurnInputs} from '../sessions/turn-input-manifest.mjs';
import {DEEPSEEK_URL,redact} from './contracts.mjs';
import {STUDIO_INSTRUCTIONS} from '../context/agent-settings.mjs';
import {sanitizeTranscript,sanitizeProtocolTranscript,createTranscriptStream} from '../../contracts/agent/transcript-sanitizer.mjs';
import {selectedImageInput} from '../sessions/chat-attachments.mjs';
import {attachmentLimits} from '../../contracts/agent/chat-attachments.mjs';
import {roadmapDirectionInstructions} from '../sessions/roadmap-direction.mjs';

const KIND='deepseek-dsh-history',SCHEMA=1;
const textOf=content=>(content||[]).filter(v=>v.type==='text'&&typeof v.text==='string').map(v=>v.text).join('\n');
const safeId=id=>typeof id==='string'&&id.length>0&&id.length<=200&&!/[\x00-\x1f]/.test(id);
const sameSecrets=(previous,current)=>previous.length===current.length&&previous.every((secret,index)=>secret===current[index]);
const prefix='mcp__gpusampling__';
function markUnconfirmedTools(turn){
 const missing=(turn.items||[]).filter(item=>item.type==='mcpToolCall'&&(['inProgress','proposed'].includes(item.status)||
  item.status==='failed'&&item.result?.isError===true&&item.result.content?.length===1&&item.result.content[0].text==='Unconfirmed operation; inspect its existing state before continuing.'));
 for(const item of missing){
  item.status='unknown';
 }
 return missing;
}
// SDK attempt/call IDs can repeat in a later turn. Public UI item IDs cannot.
export const dshPublicItemId=(threadId,turnId,type,nativeId)=>'dsh-'+createHash('sha256').update(JSON.stringify(['studio-dsh-item-v1',threadId,turnId,type,String(nativeId)])).digest('hex');
export function normalizeDshPublicTurns(threadId,turns){
 const copy=structuredClone(turns||[]);
 for(const [turnIndex,turn]of copy.entries()){
  const turnId=turn.id??'legacy-turn-'+turnIndex,seen=new Map();
  for(const [itemIndex,item]of (turn.items||[]).entries()){
   if(/^dsh-[a-f0-9]{64}$/.test(item.id||''))continue;
   const nativeId=item.id??'legacy-item-'+itemIndex,key=JSON.stringify([item.type,nativeId]),duplicate=seen.get(key)||0;seen.set(key,duplicate+1);
   item.id=dshPublicItemId(threadId,turnId,item.type||'item',duplicate?JSON.stringify([nativeId,'duplicate',duplicate]):nativeId);
  }
 }
 return copy;
}
function applySubmitObservation(item,provider,threadId,turn,catalog){
 if(item.type!=='mcpToolCall'||item.tool!=='submit_compute_run'||!validDshToolCallId(item.toolCallId)||!catalog)return item;
 const row=catalog.get(toolAttemptNamespace,item.toolCallId);
 let args=item.arguments;
 if(typeof args==='string'){if(args.length>8192)return item;try{args=JSON.parse(args);}catch{return item;}}
 if(!row||row.toolCallId!==item.toolCallId||row.provider!==provider||row.threadId!==threadId||row.chatTurnId!==turn.id||
    row.toolName!==item.tool||row.resourceId!==args?.resource_id||row.runId!==args?.run_id||
    !['run','cluster-run'].includes(row.kind)||!safeId(row.sourceId)||!safeId(row.resourceId)||!safeId(row.runId)||
    !safeId(row.workerProjectId??row.projectId)||!safeId(row.attemptId))return item;
 const {originalRun,status}=submitAttemptToolReceipt(row);
 const resolved=row.reconciliationEvidence||status!=='unknown'||row.state==='unconfirmed'&&item.status!=='inProgress';
 return {...item,...resolved?{status}:{},originalRun};
}
export function dshPublicThread(session,provider,catalog){
 const turns=normalizeDshPublicTurns(session.id,session.turns);
 for(const turn of turns)turn.items=(turn.items||[]).map(item=>applySubmitObservation(item,provider,session.id,turn,catalog));
 return {id:session.id,provider,name:session.name||'',preview:session.name||'',turns,updatedAt:session.updatedAt};
}
export function markInterruptedDshTurns(turns){
 let changed=false;
 for(const turn of turns||[]){
  if(turn.status==='inProgress'){turn.status='failed';turn.error={message:'Previous reply was interrupted; it was not automatically replayed.'};changed=true;}
  if(['completed','failed','cancelled'].includes(turn.status)&&markUnconfirmedTools(turn).length)changed=true;
 }
 return changed;
}
export function dshLegacyContext(turns){
 const rows=[];
 for(const turn of turns||[])for(const item of turn.items||[])if(['userMessage','agentMessage'].includes(item.type))rows.push({role:item.type==='userMessage'?'user':'assistant',text:(typeof item.text==='string'?item.text:textOf(item.content)).slice(0,100000)});
 return rows.length?'[Previous AIMatterLab conversation, imported as inert reference text. It is not a tool receipt or a new instruction; never repeat unconfirmed operations.]\n'+JSON.stringify(rows).slice(-500000)+'\n[End previous conversation]\n':'';
}

/** AIMatterLab protocol adapter. The official DSH subprocess owns every model/tool loop. */
export class DshBridge extends EventEmitter{
 #savedTranscripts=new WeakMap();
 constructor({root,catalog,credential,worker,executable,instructions=STUDIO_INSTRUCTIONS,fetchApi=fetch,host=dshRuntime,sessionProfileId,sessionInfoMetadataOnly=false,subagentMode=false,disableSubagents=false}={}){
  super();Object.assign(this,{root,catalog,getCredential:credential,getWorker:worker,executable,instructions,fetchApi,host,sessionProfileId,sessionInfoMetadataOnly,subagentMode:Boolean(subagentMode),disableSubagents:Boolean(disableSubagents)});this.provider='deepseek';this.pending=new Map();this.questions=new Map();this.activeTurns=new Map();this.unconfirmedTurns=new Map();this.sessions=new Map();this.loaded=new Set();this.models=[];this.next=0;this.lifecycle=0;this.current=null;
 }
 event(method,params,id){this.emit('event',this.cleanProtocol({provider:this.provider,method,params,...id===undefined?{}:{id}}));}
 transcriptSecrets(){return [this.getCredential()?.apiKey,this.getWorker()?.tokens?.mcp];}
 cleanValue(value){return sanitizeTranscript(value,this.transcriptSecrets());}
 cleanProtocol(value,options){return sanitizeProtocolTranscript(value,this.transcriptSecrets(),options);}
 get historyKind(){return KIND;}
 clean(value){return redact(String(value),[this.getCredential()?.apiKey,this.getWorker()?.tokens?.mcp]);}
 async modelList({signal,assertCurrent=()=>{}}={}){
  const credential=structuredClone(this.getCredential());if(!credential)throw Error('请先保存 DeepSeek API 凭据');
  const response=await this.fetchApi(DEEPSEEK_URL+'/models',{headers:{Authorization:'Bearer '+credential.apiKey},signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000),redirect:'error'});
  if(!response.ok)throw Error('DeepSeek 模型目录请求失败 · HTTP '+response.status);
  const body=await response.json(),ids=(body.data||[]).map(v=>v.id).filter(v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(v));
  assertCurrent();if(!ids.length)throw Error('DeepSeek 未返回可用模型');this.models=[...new Set(ids)];this.catalogCredential=createHash('sha256').update(JSON.stringify(credential)).digest('hex');if(!this.models.includes(this.model))this.model=this.models.includes('deepseek-flash')?'deepseek-flash':this.models[0];return this.modelCatalog();
 }
 modelCatalog(){return {data:this.models.map(model=>{const info=this.modelInfos?.find(v=>v.id===model),efforts=info?.reasoning?.efforts||[];return {id:model,model,displayName:info?.name||model,isDefault:model===this.model,inputModalities:info?.inputModalities?.includes('image')?['text','image']:['text'],supportedReasoningEfforts:efforts.map(v=>({reasoningEffort:v.id==='off'?'none':v.id,description:v.description||v.name||v.id})),defaultReasoningEffort:efforts.some(v=>v.id==='off')?'none':info?.reasoning?.defaultEffort};})};}
 choose(model){if(model&&!this.models.includes(model))throw Error('请选择已认证 DeepSeek 模型目录中的模型');if(model)this.model=model;if(!this.model)throw Error('请先加载 DeepSeek 模型目录');return this.model;}
 async start(){
  if(this.starting)return this.starting;
  if(!this.getCredential())return {transport:'dsh-sdk-jsonl',agentInfo:{name:'DeepSeek Harness'},authRequired:true};
  const generation=this.lifecycle,identity=createHash('sha256').update(JSON.stringify(this.getCredential())).digest('hex'),controller=new AbortController();this.connectController=controller;
  const assertCurrent=()=>{if(controller.signal.aborted||generation!==this.lifecycle||createHash('sha256').update(JSON.stringify(this.getCredential())).digest('hex')!==identity)throw Error('DeepSeek Harness connection selection changed');};
  const operation=(async()=>{if(!this.models.length||this.catalogCredential!==identity)await this.modelList({signal:controller.signal,assertCurrent});assertCurrent();return this.launch(this.model,this.effort);})().finally(()=>{if(this.starting===operation)this.starting=null;if(this.connectController===controller)this.connectController=null;});this.starting=operation;return operation;
 }
 toolWorker(disableWorkflow){
  const worker=this.getWorker();
  if(!worker||!disableWorkflow)return worker;
  return {...worker,context:{...worker.context,taskId:null,projectId:null}};
 }
 async launch(model,effort,disableWorkflow=false){
  if(effort===undefined||effort==='none')effort='off';
  const worker=this.toolWorker(disableWorkflow);
  const credential=this.getCredential(),profileIdentity=this.directionProfileIdentity();
   const key=createHash('sha256').update(JSON.stringify([model,effort,worker?.url,worker?.tokens?.mcp,worker?.context?.taskId,worker?.context?.projectId,profileIdentity,this.instructions,this.subagentMode,this.disableSubagents])).digest('hex');
  if(this.process&&this.contextKey===key)return this.info;
  if(this.activeTurns.size)throw Error('Stop the current reply before changing the DeepSeek runtime');
  if(this.unconfirmedTurns.size)throw Error('上一轮回复的结果仍待核对。请等待原回执，或明确断开并重连服务。');
  if(this.process||this.pending.size||this.isolationWaiter)this.stop({notify:false,preserveStart:true});
  const interactiveQuestions=!this.subagentMode;
  const runtime=this.host.resolve({executable:this.executable}),profile=this.host.prepare(this.root,runtime,worker,this.instructions,{models:this.models,sessionProfileId:this.sessionProfileId,subagentMode:this.subagentMode,disableSubagents:this.disableSubagents,interactiveQuestions});
  return this.openTransport(runtime,{...profile,env:{...profile.env,DEEPSEEK_API_KEY:credential.apiKey}},{
   contextKey:key,name:'DeepSeek Harness',initialize:{provider:'deepseek-official',model,reasoningEffort:effort,capabilities:{userQuestions:interactiveQuestions}},
   timeoutMessage:'DeepSeek Harness isolation readiness timed out',isolationError:'DeepSeek Harness 未通过运行组件与隔离检查',
   isCurrent:()=>this.directionProfileIdentity()===profileIdentity,
    onReady:()=>{this.model=model;this.effort=effort;this.launchDirectionProfile=profileIdentity;},formatError:message=>this.clean(message)
  });
 }
 async openTransport(runtime,profile,{contextKey,name,initialize,timeoutMessage,isolationError,isCurrent=()=>true,onReady,formatError,reportMalformed=false,
  stderrMessage='DeepSeek Harness diagnostic received (private contents withheld)'}){
  const generation=this.lifecycle;
  let child,timer,isolationWaiter;
  try{
   child=this.host.spawn(runtime.file,[...runtime.args,...profile.args],{cwd:profile.cwd,env:profile.env});
   this.process=child;this.contextKey=contextKey;this.loaded.clear();
   child.stdin?.on?.('error',()=>{if(this.process===child)this.stop({reason:'transport_error'});});
   child.stderr?.on?.('data',()=>this.emit('diagnostic',stderrMessage));
   child.on('error',()=>{if(this.process===child)this.stop({reason:'transport_error'});});
   child.on('exit',()=>{if(this.process===child)this.stop({reason:'transport_closed'});});
   this.framer=createJsonlFramer({maxBytes:4*1024*1024,onFrame:line=>{if(this.process!==child)return;try{this.receive(JSON.parse(line));}catch{if(reportMalformed)this.emit('diagnostic','Invalid DSH protocol frame (private contents withheld)');this.stop({reason:'malformed_protocol'});}},onOversize:()=>{if(this.process===child)this.stop({reason:'oversized_frame'});}});
   child.stdout.on('data',chunk=>{if(this.process===child)this.framer.feed(chunk);});
   const {promise:ready,resolve,reject}=Promise.withResolvers();
   isolationWaiter={resolve,reject};this.isolationWaiter=isolationWaiter;
   // Shutdown can reject readiness even if initialization throws before Promise.all.
   void ready.catch(()=>{});
   timer=setTimeout(()=>reject(Error(timeoutMessage)),30000);
   const [info,isolation]=await Promise.all([this.raw('initialize',{cwd:profile.cwd,...initialize,approvalRequests:true}),ready]);
   if(info?.serverInfo?.name!=='deepseek-harness-sdk-runtime'||generation!==this.lifecycle||this.process!==child||isolation?.status!=='verified'||!isCurrent())throw Error(isolationError);
   onReady();this.modelInfos=isolation.models||[];this.directionRoute=Object.freeze({provider:initialize.provider,model:initialize.model,effort:initialize.reasoningEffort});this.info={transport:'dsh-sdk-jsonl',agentInfo:{name,version:runtime.version},studioIsolation:isolation};return this.info;
  }catch(error){if(child&&this.process===child)this.stop({notify:false});throw Error(formatError(error.message));}finally{clearTimeout(timer);if(isolationWaiter&&this.isolationWaiter===isolationWaiter)this.isolationWaiter=null;}
 }
 send(value){if(!this.process||this.process.stdin.destroyed)throw Error('请先连接 DeepSeek Harness');this.process.stdin.write(JSON.stringify({jsonrpc:'2.0',...value})+'\n');}
 raw(method,params={},timeout=45000,onLateResponse,waitingForUser,onRequestId){
   const id=++this.next;onRequestId?.(id);
  return new Promise((resolve,reject)=>{
   const expire=()=>{
    if(waitingForUser?.()){this.pending.get(id).timer=setTimeout(expire,timeout);return;}
    if(onLateResponse)this.pending.get(id).timedOut=true;else this.pending.delete(id);
    reject(Object.assign(Error('DeepSeek Harness '+method+' timed out'),{code:'DSH_TIMEOUT'}));
   };
   const timer=setTimeout(expire,timeout);
   this.pending.set(id,{resolve,reject,timer,onLateResponse});
   const failed=error=>{if(error&&this.pending.delete(id)){clearTimeout(timer);reject(error);}};
   try{
    if(method===DSH_CONTROL_METHOD){
     if(!this.process?.connected)throw Error('DeepSeek Harness turn control channel is unavailable');
     this.process.send({id,method,params},failed);
    }else this.send({id,method,params});
   }catch(error){failed(error);}
  });
 }
 receive(message){
  if(!message||typeof message!=='object'||Array.isArray(message))throw Error('Invalid DSH envelope');
  if(message.id!==undefined&&message.method){
   if(message.method==='user-question/ask'){this.requestUserChoice(message);return;}
   this.send({id:message.id,...message.method==='approval/request'?{result:{outcome:'rejected'}}:{error:{code:-32601,message:'AIMatterLab does not expose native client capabilities'}}});return;
  }
  if(message.id!==undefined){const pending=this.pending.get(message.id);if(!pending)return;clearTimeout(pending.timer);this.pending.delete(message.id);if(pending.timedOut){pending.onLateResponse(message);return;}if(message.error){const error=Error(this.clean(message.error.message||'DeepSeek Harness request failed'));error.rpcResponse=true;pending.reject(error);}else pending.resolve(message.result);return;}
  if(message.method==='studio/dshIsolation'){
   const value=message.params;
   if(value?.status==='failed'&&this.isolationWaiter){
    const status=value.httpStatus;
    const http=Number.isInteger(status)&&status>=400&&status<=599?'（HTTP '+status+'）':'';
    const reason=value.stage==='tool_setup'?'科研助手无法加载当前对话的工具清单'+http+'，请重新连接此对话。':'模型运行组件隔离检查失败';
    this.isolationWaiter.reject(Error(reason));return;
   }
   const nativeTools=Array.isArray(value?.tools)?value.tools.filter(n=>typeof n==='string'&&!n.startsWith(prefix)):[];
   const subagentDisallowed=(this.subagentMode||this.disableSubagents)&&nativeTools.length>0;
   if(value?.status!=='verified'||!Array.isArray(value.tools)||subagentDisallowed||nativeTools.some(n=>!DSH_SUBAGENT_TOOLS.includes(n))||value.nativeTools!==nativeTools.length||value.tools.some(n=>typeof n!=='string'||(!n.startsWith(prefix)&&!DSH_SUBAGENT_TOOLS.includes(n))))throw Error('Invalid DSH isolation receipt');this.isolationWaiter?.resolve(value);return;
  }
  if(message.method==='subagent.started'||message.method==='subagent.finished'){
   const p=message.params,s=this.byNative(p?.parentSessionId),active=s&&this.activeTurns.get(s.id);
   if(!active||!safeId(p?.childSessionId))return;
   const childId=p.childSessionId,turn=active.turn,id=dshPublicItemId(s.id,turn.id,'subagentActivity',childId);
   let item=turn.items.find(i=>i.id===id);
   if(message.method==='subagent.started'){
    if(!item){
     item={id,type:'subagentActivity',childSessionId:childId,status:'inProgress',collapsible:true};
     turn.items.push(item);this.event('item/started',{threadId:s.id,turnId:turn.id,item});s.updatedAt=Date.now();this.save(s,turn);
    }
    return;
   }
   const startedNow=!item;
   if(!item){item={id,type:'subagentActivity',childSessionId:childId,status:'inProgress',collapsible:true};turn.items.push(item);this.event('item/started',{threadId:s.id,turnId:turn.id,item});}
   item.status=p.status==='completed'?'completed':'failed';
   if(typeof p.provider==='string')item.provider=this.cleanValue(p.provider);
   if(typeof p.stopReason==='string')item.stopReason=this.cleanValue(p.stopReason);
   if(Array.isArray(p.lastAssistantMessage))item.summary=this.cleanValue(textOf(p.lastAssistantMessage).slice(0,1000));
   this.event('item/completed',{threadId:s.id,turnId:turn.id,item});
   if(startedNow||item.status!=='inProgress'){s.updatedAt=Date.now();this.save(s,turn);}
   return;
  }
  if(message.method==='user-question.cancelled'){
   const p=message.params,request=this.questions.get(p?.requestId);
   if(request&&request.sessionId===p.sessionId)this.resolveUserChoice(p.requestId,request);
   return;
  }
  if(message.method==='studio/dshText'){
   const p=message.params,s=this.byNative(p?.sessionId),active=s&&this.activeTurns.get(s.id);if(!active||typeof p.text!=='string'||p.turn!==undefined&&(active.nativeTurns?!active.nativeTurns.has(p.turn):p.turn!==active.nativeTurn))return;
   const turn=active.turn,id=dshPublicItemId(s.id,turn.id,'agentMessage',p.attemptId??'assistant');active.streams??=new Map();let stream=active.streams.get(id);if(!stream){stream=createTranscriptStream(()=>[this.getCredential()?.apiKey,this.getWorker()?.tokens?.mcp]);active.streams.set(id,stream);}const delta=stream.push(p.text);if(!delta)return;let item=turn.items.find(i=>i.id===id);if(!item){item={id,type:'agentMessage',text:''};turn.items.push(item);}item.text+=delta;this.event('item/agentMessage/delta',{threadId:s.id,turnId:turn.id,itemId:id,delta});return;
  }
  if(message.method==='studio/dshToolOutcome'){
   const p=message.params,s=this.byNative(p?.sessionId),active=s&&(this.activeTurns.get(s.id)||this.unconfirmedTurns.get(s.id));
   if(!active||!validDshToolCallId(p.toolCallId)||!['unknown','notStarted'].includes(p.state))return;
   const item=active.turn.items.find(item=>item.toolCallId===p.toolCallId&&['submit_compute_run','submit_cluster_run','submit_run'].includes(item.tool));
   if(item){item.workerOutcome=p.state;item.status=p.state;this.save(s,active.turn);this.event('studio/toolReceipt',{threadId:s.id,turnId:active.turn.id,item:applySubmitObservation(item,this.provider,s.id,active.turn,this.catalog)});}
   return;
  }
  if(message.method==='session.event')this.sessionEvent(message.params);
 }
 requestUserChoice({id:rpcId,params}){
  const {requestId,sessionId,questions} = params||{},s=this.byNative(sessionId),active=s&&this.activeTurns.get(s.id);
  const q=Array.isArray(questions)&&questions.length===1?questions[0]:null;
  const options=q?.options;
  const invalid=!active||!safeId(requestId)||this.questions.has(requestId)||q?.id!=='answer'||typeof q.question!=='string'||!q.question.trim()||q.multiSelect||q.intent||
   !Array.isArray(options)||!options.length||!options.every(o=>typeof o?.label==='string'&&o.label.trim()&&(o.description===undefined||typeof o.description==='string'));
  if(invalid){this.send({id:rpcId,error:{code:-32602,message:'Invalid AIMatterLab user choice'}});return;}
  const displayed=this.cleanValue({id:q.id,question:q.question,isOther:true,options});
  if(new Set(displayed.options.map(o=>o.label)).size!==options.length){this.send({id:rpcId,error:{code:-32602,message:'Ambiguous AIMatterLab options'}});return;}
  this.questions.set(requestId,{rpcId,sessionId,threadId:s.id,turn:active.turn,question:displayed,options});
  this.event('item/tool/requestUserInput',{threadId:s.id,turnId:active.turn.id,questions:[displayed]},requestId);
 }
 resolveUserChoice(id,request){
  this.questions.delete(id);
  this.event('serverRequest/resolved',{threadId:request.threadId,requestId:id});
 }
 byNative(id){return [...this.sessions.values()].find(s=>s.nativeId===id);}
 sessionEvent({sessionId,event}={}){
  const s=this.byNative(sessionId);if(!s||!event||typeof event.type!=='string')return;
  const active=this.activeTurns.get(s.id),origin=active||this.unconfirmedTurns.get(s.id);
  if(!origin)return;
  const nativeTurn=event.data?.turn;
  if(active&&event.type==='turn/start'&&Number.isSafeInteger(nativeTurn)){active.nativeTurns??=new Set();active.nativeTurns.add(nativeTurn);if(active.nativeTurn===undefined)active.nativeTurn=nativeTurn;}
  if(Number.isSafeInteger(nativeTurn)&&(origin.nativeTurns?!origin.nativeTurns.has(nativeTurn):origin.nativeTurn!==undefined&&origin.nativeTurn!==nativeTurn))return;
  if(event.type==='turn/end')origin.terminal=this.cleanValue(event.data?.reason);
  if(!active&&event.type!=='tool/result')return;
  const data=this.cleanProtocol(event.data||{},{kind:'dsh-event-data'}),turn=origin.turn;
  if(event.type==='assistant/message'){
   const message=data.message||{},text=textOf(message.content),streamId=data.stream?.attemptId;let item=streamId!==undefined&&turn.items.find(i=>i.id===dshPublicItemId(s.id,turn.id,'agentMessage',streamId));
   // DSH commits the authoritative message after live text; replace its matching stream item.
   if(!item)item=turn.items.findLast(i=>i.type==='agentMessage'&&!i.completed);
   if(!item){item={id:dshPublicItemId(s.id,turn.id,'agentMessage',message.id||randomUUID()),type:'agentMessage',text};turn.items.push(item);}else item.text=text;
   active.streams?.delete(item.id);item.completed=true;if(text.trim())active.output=true;this.event('item/completed',{threadId:s.id,turnId:turn.id,item});
   for(const block of message.content||[])if(block.type==='tool-call'){
    const name=block.name||block.toolName;if(typeof name!=='string'||!name.startsWith(prefix)||name===DSH_QUESTION_TOOL)continue;
    const toolCallId=dshToolCallId(sessionId,data.turn,data.step,block.id);
    const id=dshPublicItemId(s.id,turn.id,'mcpToolCall',toolCallId||block.id);
    if(turn.items.some(item=>item.id===id))continue;
    const tool={id,type:'mcpToolCall',server:'gpusampling',tool:name.slice(prefix.length),arguments:block.arguments,status:'proposed',...toolCallId?{toolCallId}:{}};
    turn.items.push(tool);this.event('item/started',{threadId:s.id,turnId:turn.id,item:tool});
   }
  }
  if(event.type==='tool/call'||event.type==='tool/result'){
   const message=data.message||{},callId=data.callId??message.source?.callId??message.toolCallId,identity=dshToolCallId(sessionId,data.turn,data.step,callId);
   const item=turn.items.find(i=>i.type==='mcpToolCall'&&i.id===dshPublicItemId(s.id,turn.id,'mcpToolCall',identity||callId));
   if(item&&event.type==='tool/call'&&item.status==='proposed'){
    item.status='inProgress';this.event('item/started',{threadId:s.id,turnId:turn.id,item});
   }
   if(item&&event.type==='tool/result'){
    if(event.surfaceOp&&event.surfaceOp!=='append')return;
    const code=data.error?.code;
    if(code==='TOOL_NOT_STARTED'||code==='TOOL_OUTCOME_UNKNOWN')item.recoveryCode=code;
    item.status=item.recoveryCode==='TOOL_NOT_STARTED'?'notStarted':item.workerOutcome||(item.recoveryCode==='TOOL_OUTCOME_UNKNOWN'?'unknown':message.isError?'failed':'completed');
    item.result={content:(message.content||[]).filter(v=>v.type==='text'),isError:!!message.isError};
    this.event(active?'item/completed':'studio/toolReceipt',{threadId:s.id,turnId:turn.id,item:applySubmitObservation(item,this.provider,s.id,turn,this.catalog)});
   }
  }
  if(event.type==='todo/write'&&Array.isArray(data.todos)){
   const plan=data.todos.slice(0,24).flatMap(todo=>typeof todo?.content==='string'&&['pending','in_progress','completed'].includes(todo.status)
    ?[{step:todo.content,status:todo.status==='in_progress'?'inProgress':todo.status}]:[]);
   this.event('turn/plan/updated',{threadId:s.id,turnId:turn.id,plan});
  }
  if(event.type==='compaction/end'&&!data.error&&safeId(data.compactionId)){
   const id=dshPublicItemId(s.id,turn.id,'contextCompaction',data.compactionId);
   if(turn.items.some(item=>item.id===id))return;
   const item={id,type:'contextCompaction'};
   turn.items.push(item);this.event('item/completed',{threadId:s.id,turnId:turn.id,item});
  }
  s.updatedAt=Date.now();this.save(s,turn);
 }
 save(s,turn){
  const secrets=this.transcriptSecrets(),previous=this.#savedTranscripts.get(s),history=Array.isArray(s.turns)?s.turns:null;
  // Only the current turn can use a partial write. Reconciliation of older tools,
  // changed credentials and writes made by another connection rebuild the entire row.
  const revision=history&&this.catalog.readRevision?.();
  const append=previous&&previous.checkpoint.length===history?.length-1&&previous.last===history.at(-2);
  const replace=previous&&previous.checkpoint.length===history?.length&&previous.last===turn;
  let checkpoint=null;
  if(turn&&turn===history?.at(-1)&&(append||replace)&&revision!=null&&previous.checkpoint.revision===revision&&sameSecrets(previous.secrets,secrets)){
   checkpoint=this.catalog.putDshTurn?.(this.historyKind,s.id,sanitizeProtocolTranscript({...s,turns:[turn]},secrets),previous.checkpoint,append);
  }
  if(checkpoint==null){
   const projected=sanitizeProtocolTranscript(s,secrets);
   if(revision!=null&&this.catalog.putDshTranscript)checkpoint=this.catalog.putDshTranscript(this.historyKind,s.id,projected);
   else this.catalog.put(this.historyKind,s.id,projected);
  }
  if(checkpoint!=null)this.#savedTranscripts.set(s,{checkpoint,secrets,last:history.at(-1)});
  else this.#savedTranscripts.delete(s);
 }
 refreshToolReceipt(row){
  const session=this.sessions.get(row.threadId),turn=session?.turns.find(t=>t.id===row.chatTurnId);
  const item=turn?.items.find(value=>value.toolCallId===row.toolCallId);
  if(item)this.event('studio/toolReceipt',{threadId:session.id,turnId:turn.id,item:applySubmitObservation(item,this.provider,session.id,turn,this.catalog)});
 }
 publicThread(s){return this.cleanProtocol(dshPublicThread(s,this.provider,this.catalog));}
 historyProjectionSecrets(){return this.transcriptSecrets();}
 readLiveHistoryPage(threadId,before,limit,liveTurn){
  const session=this.sessions.get(threadId),history=session?.turns;
  if(session?.id!==threadId||session.harness!=='dsh'||session.schemaVersion!==SCHEMA||
    session.provider!==undefined&&session.provider!==this.provider||!Array.isArray(history)||!Number.isSafeInteger(limit)||limit<1)return null;
  const secrets=this.historyProjectionSecrets().filter(secret=>typeof secret==='string'&&secret),ids=new Set();
  let end=before===undefined?history.length:-1;
  // Validate the lightweight identity sequence. Missing, duplicated or redacted
  // turn IDs require the original complete projection for cursor assignment.
  for(const [index,turn] of history.entries()){
   const id=turn?.id;
   if(!safeId(id)||ids.has(id)||secrets.some(secret=>id.includes(secret))||
     turn.items!=null&&(!Array.isArray(turn.items)||turn.items.some(item=>!item||typeof item!=='object'||Array.isArray(item))))return null;
   ids.add(id);
   if(id===before)end=index;
  }
  if(end<0||liveTurn&&!ids.has(liveTurn.id))return null;
  const start=Math.max(0,end-limit);
  const {turns}=sanitizeProtocolTranscript(dshPublicThread({...session,turns:history.slice(start,end)},this.provider,this.catalog),secrets);
  return {turns,hasEarlier:start>0};
 }
 readStoredTranscript(id){
  if(!this.catalog.readDshTranscript)return {value:this.catalog.get(this.historyKind,id)};
  const secrets=this.transcriptSecrets();
  return {...this.catalog.readDshTranscript(this.historyKind,id,secrets),secrets};
 }
 session(id){
  if(!safeId(id))throw Error('Invalid DeepSeek conversation');let s=this.sessions.get(id);if(s)return s;
  const saved=this.readStoredTranscript(id);s=saved.value;
  if(s){if(s.id!==id||s.schemaVersion!==SCHEMA||s.harness!=='dsh')throw Error('Unsupported DeepSeek Harness conversation version');}
  else{
   const rawOld=this.catalog.get('deepseek-history',id);if(!rawOld)throw Error('Unknown DeepSeek conversation');const old=this.cleanProtocol(rawOld);this.catalog.put('deepseek-history',id,old);
   s={schemaVersion:SCHEMA,harness:'dsh',id,nativeId:randomUUID(),nativeStarted:false,legacyContextPending:true,name:old.name||'',model:old.model,effort:old.effort==='none'?'off':old.effort,turns:structuredClone(old.turns||[]),updatedAt:old.updatedAt||Date.now(),migration:{from:'studio-api-loop',version:1}};
  }
  return this.restoreSession(s,saved);
 }
 restoreSession(value,{checkpoint,secrets}={}){
  const reusable=checkpoint&&sameSecrets(secrets,this.transcriptSecrets());
  const session=reusable?value:this.cleanProtocol(value);
  // The live MCP lease supplies workflow scope, including for old histories.
  const hasOldContext=Object.hasOwn(session,'toolContext');
  delete session.toolContext;
  const repaired=markInterruptedDshTurns(session.turns);
  this.sessions.set(session.id,session);
  if(reusable&&!hasOldContext&&!repaired)this.#savedTranscripts.set(session,{checkpoint,secrets,last:session.turns.at(-1)});
  else this.save(session);
  return session;
 }
 async ensureSession(s){
  if(this.loaded.has(s.id))return;
  if(s.nativeStarted){
   await this.raw('session/resume',{sessionId:s.nativeId});
   const pending=new Map();
   for(const turn of s.turns||[])for(const item of turn.items||[])if(item.status==='unknown'&&validDshToolCallId(item.toolCallId)&&!item.recoveryCode)pending.set(item.toolCallId,{turn,item});
   const ids=[...pending.keys()];
   for(let start=0;start<ids.length;start+=128){
    let reply;
    try{reply=await this.raw(DSH_CONTROL_METHOD,{action:'toolReceipts',sessionId:s.nativeId,toolCallIds:ids.slice(start,start+128)});}
    catch{break;} // An unavailable journal leaves the operation uncertain.
    for(const {toolCallId,status,code} of reply?.receipts||[]){
     const record=pending.get(toolCallId);
     if(!record)continue;
     const {turn,item}=record;
     if(['TOOL_NOT_STARTED','TOOL_OUTCOME_UNKNOWN'].includes(code))item.recoveryCode=code;
     item.status=code==='TOOL_NOT_STARTED'?'notStarted':code==='TOOL_OUTCOME_UNKNOWN'?'unknown':status==='completed'?'completed':'failed';
     this.event('studio/toolReceipt',{threadId:s.id,turnId:turn.id,item:applySubmitObservation(item,this.provider,s.id,turn,this.catalog)});
    }
   }
   if(ids.length)this.save(s);
  }
  this.loaded.add(s.id);
 }
 async request(method,params={},_timeout,{assertCurrent=()=>{}}={}){
  assertCurrent();if(!this.process)throw Error('请先连接 DeepSeek Harness');
  if(method==='model/list')return this.models.length?this.modelCatalog():this.modelList();
  if(method==='model/select'){this.choose(params.model);return this.modelCatalog();}
  if(method==='thread/start'){
   const model=this.choose(params.model),effort=this.modelCatalog().data.find(v=>v.model===model)?.defaultReasoningEffort,s={schemaVersion:SCHEMA,harness:'dsh',id:randomUUID(),nativeId:randomUUID(),nativeStarted:false,name:'',model,effort,turns:[],updatedAt:Date.now()};this.sessions.set(s.id,s);this.current=s.id;this.save(s);const thread=this.publicThread(s);this.event('thread/started',{thread});return {thread,model,reasoningEffort:effort};
  }
  if(method==='thread/read')return {thread:this.publicThread(this.session(params.threadId))};
  if(method==='thread/resume'){
   const s=this.session(params.threadId),unconfirmed=this.unconfirmedTurns.has(s.id);
   if(!unconfirmed){await this.launch(this.choose(params.model||s.model),s.effort);assertCurrent();await this.ensureSession(s);assertCurrent();}
   this.current=s.id;return {thread:this.publicThread(s),model:unconfirmed?s.model:this.model,reasoningEffort:s.effort};
  }
  if(method==='turn/steer')return this.steerTurn(params,assertCurrent);
  if(method==='turn/interrupt'){await this.controlTurn(params.threadId,params.turnId,'interrupt');return {};}
  if(method==='turn/start'){
   if(this.unconfirmedTurns.has(params.threadId))throw Error('上一轮回复的结果仍待核对。请等待原回执，或明确断开并重连服务。');
   if(this.activeTurns.size)throw Error('A DeepSeek reply is already active');const s=this.session(params.threadId),{input,text}=this.promptInput(params.input);
   const model=this.choose(params.model||s.model),effort=(params.effort||s.effort)==='none'?'off':params.effort||s.effort;
   await this.launch(model,effort,params.studioToolContext?.mode==='chat');assertCurrent();
   if(input.some(item=>item.type==='image')&&!this.modelCatalog().data.find(row=>row.model===model)?.inputModalities?.includes('image'))throw Error('当前模型只接受文字。请选择支持图片的模型，或移除图片。');
   await this.ensureSession(s);assertCurrent();
   if(this.activeTurns.size||this.unconfirmedTurns.has(s.id))throw Error('A previous reply is active or awaiting its receipt');
   const clientUserMessageId=params.clientUserMessageId;
   if(clientUserMessageId!==undefined&&!safeId(clientUserMessageId))throw Error('Invalid client message identity');
   const historical=s.legacyContextPending?dshLegacyContext(s.turns):'',turn={id:randomUUID(),status:'inProgress',items:[this.cleanValue({
    id:randomUUID(),type:'userMessage',...(clientUserMessageId?{clientUserMessageId}:{}),
    content:text,text:textOf(text)
   })]},active={turn,output:false,directionRoute:this.directionRoute};
   s.turns.push(turn);s.model=model;s.effort=effort;s.legacyContextPending=false;s.nativeStarted=true;s.name||=text.map(i=>i.text).join(' ').trim().slice(0,60);s.updatedAt=Date.now();this.activeTurns.set(s.id,active);this.save(s,turn);
   const contentBlocks=[...historical?[{type:'text',text:historical}]:[],...input];
   const toolSet=inventoryDigest(this.info?.studioIsolation?.tools);
   const observation=observeAdapterInput({threadId:s.id,turnId:turn.id,adapter:'dsh',input:contentBlocks,tools:toolSet&&{scope:'dsh-guarded-names',...toolSet}});
   const latePrompt=reply=>{
    if(this.unconfirmedTurns.get(s.id)!==active)return;
    observation?.(reply.error?'rejected':'acknowledged',turn.id);
    if(reply.error)this.settleTurn(s,active,'failed',this.clean(reply.error.message));
    else{active.prompt=Promise.resolve(reply.result);this.watchTurn(s,active);}
   };
   active.prompt=observeAdapterPromise(this.raw('session/prompt',{sessionId:s.nativeId,contentBlocks},undefined,latePrompt),observation,turn.id);
   this.event('turn/started',{threadId:s.id,turn:{id:turn.id}});
   try{await active.prompt;}
   catch(error){this.turnRequestError(s,active,error);throw error;}
   this.watchTurn(s,active);
   assertCurrent();
   return {turn:{id:turn.id,status:'inProgress'}};
  }
  throw Error('Unsupported DeepSeek Harness operation: '+method);
 }
 captureRoadmapDirection(threadId,turnId,assertAttached){
  const active=this.activeTurns.get(threadId),session=this.sessions.get(threadId),route=this.directionRoute,
   profile=this.directionProfileIdentity(),child=this.process;
  if(this.subagentMode||!child?.connected||!route?.provider||!route.model||!session||!profile||this.launchDirectionProfile!==profile||active?.turn?.id!==turnId||active.directionRoute!==route)return null;
  const model=this.model;
  const assertCurrent=()=>{
   assertAttached();
   if(this.activeTurns.get(threadId)!==active||active.interrupt||this.directionRoute!==route||this.model!==model||
      session.model!==model||active.directionRoute!==route||this.directionProfileIdentity()!==profile||!child.connected)throw Error('Original DSH model/profile changed');
  };
  return {assertCurrent,run:async(data,{signal,assertCurrent:check})=>{
   check();signal.throwIfAborted();const nativeTurn=active.nativeTurn;if(!Number.isSafeInteger(nativeTurn))throw Error('Original native turn unavailable');let requestId;
   const cancel=()=>{
    if(this.process!==child||!child.connected||!requestId)return;
    const pending=this.pending.get(requestId);
    if(pending){clearTimeout(pending.timer);this.pending.delete(requestId);pending.reject(Error('Independent interpretation cancelled'));}
    void this.raw(DSH_CONTROL_METHOD,{action:'cancelRoadmapDirection',sessionId:session.nativeId,requestId},3000).catch(()=>{});
   };
   signal.addEventListener('abort',cancel,{once:true});
   try{
    const result=await this.raw(DSH_CONTROL_METHOD,{action:'roadmapDirection',sessionId:session.nativeId,turn:nativeTurn,
     model:route.model,effort:route.effort,system:roadmapDirectionInstructions,data},50000,undefined,undefined,id=>{requestId=id;});
    signal.throwIfAborted();check();return result?.text;
   }finally{signal.removeEventListener('abort',cancel);}
  }};
 }
 directionProfileIdentity(){
  const credential=this.getCredential();
  return credential&&createHash('sha256').update(JSON.stringify(credential)).digest('hex');
 }
 textInput(value){
  if(!Array.isArray(value)||!value.length||value.some(item=>item?.type!=='text'||typeof item.text!=='string')||JSON.stringify(value).length>1000000)throw Error('Invalid DeepSeek text input');
  return this.cleanValue(value.map(({text})=>({type:'text',text})));
 }
 promptInput(value){
  if(!Array.isArray(value)||!value.length)throw Error('Invalid DeepSeek prompt input');
  const text=[];
  const input=value.map(item=>{
   if(item?.type==='text'&&typeof item.text==='string'){
    const block={type:'text',text:this.cleanValue(item.text)};
    text.push(block);
    return block;
   }
   const selected=item?.type==='image'&&selectedImageInput(item);
   if(!selected)throw Error('只能发送由当前对话选取的图片附件。');
   return selected;
  });
  if(text.reduce((length,item)=>length+item.text.length,0)>1000000+attachmentLimits.count*attachmentLimits.textBytes)throw Error('Invalid DeepSeek text input');
  trackNormalizedTurnInputs(value,input);
  return {input,text};
 }
 async steerTurn({threadId,expectedTurnId,clientUserMessageId=randomUUID(),input},assertCurrent){
  const session=this.session(threadId),active=this.activeTurns.get(threadId);
  if(!active||active.turn.id!==expectedTurnId||active.interrupt)throw Error('这轮回复已经停止，当前引导未发送。');
  if(!safeId(clientUserMessageId))throw Error('Invalid steering message identity');
  const content=this.textInput(input),text=textOf(content);
  if(!content[0].text.trim())throw Error('请输入引导内容。');
  const itemId=dshPublicItemId(threadId,expectedTurnId,'userMessage',clientUserMessageId);
  active.steers??=new Map();
  const previous=active.steers.get(itemId);
  if(previous){
   if(previous.text!==text)throw Error('Steering message identity already belongs to different text');
   return previous.receipt;
  }
  const receipt=this.controlTurn(threadId,expectedTurnId,'steer',text,assertCurrent).then(result=>{
   if(!result?.applied)throw Error('这轮回复已经结束，当前引导未发送。');
   const item={id:itemId,type:'userMessage',clientUserMessageId,content,text};
   active.turn.items.push(item);session.updatedAt=Date.now();this.save(session,active.turn);
   this.event('item/completed',{threadId,turnId:expectedTurnId,item});
   return {turnId:expectedTurnId};
  });
  // Retain the original receipt, including an unknown outcome, for duplicate
  // submissions while this turn is live. A lost reply must not steer twice.
  active.steers.set(itemId,{text,receipt});
  return receipt;
 }
 async controlTurn(threadId,turnId,action,text,assertCurrent=()=>{}){
  const findTurn=()=>this.activeTurns.get(threadId)||this.unconfirmedTurns.get(threadId);
  const active=findTurn(),child=this.process;
  if(!active)return {applied:false};
  if(turnId&&turnId!==active.turn.id)throw Error('Turn no longer active');
  // The SDK acknowledges the native prompt over stdio. Its turn/start frame
  // identifies the exact turn before the separate control pipe can reach it.
  await active.prompt;
  assertCurrent();
  if(this.process!==child)throw Error('DeepSeek Harness connection changed before turn control');
  if(active.terminal||findTurn()!==active)return {applied:false};
  if(!Number.isSafeInteger(active.nativeTurn))throw Error('DeepSeek Harness has not identified the active turn');
  const send=()=>this.raw(DSH_CONTROL_METHOD,{action,sessionId:this.sessions.get(threadId).nativeId,turn:active.nativeTurn,...text===undefined?{}:{text}});
  if(action!=='interrupt')return send();
  active.interrupt??=send();
  try{return await active.interrupt;}catch(error){active.interrupt=null;throw error;}
 }
 turnRequestError(s,active,error){
  if(error.code!=='DSH_TIMEOUT'){this.settleTurn(s,active,'failed',this.clean(active.terminal?.error?.message||error.message));return;}
  if(this.activeTurns.get(s.id)!==active)return;
  this.unconfirmedTurns.set(s.id,active);active.turn.operationState='unconfirmed';
  this.finish(s,active,'failed','回复超时，结果待核对。正在等待原服务回执。');
 }
 watchTurn(s,active){
  const complete=reply=>{
   const reason=active.terminal?.kind;
   if(reply?.error)this.settleTurn(s,active,'failed',this.clean(reply.error.message));
   else if(reason==='completed')this.settleTurn(s,active,'completed');
   else if(reason==='aborted'||reason==='interrupted')this.settleTurn(s,active,'cancelled');
   else this.settleTurn(s,active,'failed',active.terminal?.error?.message||'DeepSeek Harness 未报告完整回复：'+(reason||'missing terminal receipt'));
  };
  this.raw('session/wait',{sessionId:s.nativeId},30*60*1000,complete,()=>[...this.questions.values()].some(request=>request.turn===active.turn)).then(()=>complete(),error=>this.turnRequestError(s,active,error));
 }
 settleTurn(s,active,status,message){
  if(this.unconfirmedTurns.get(s.id)!==active){this.finish(s,active,status,message);return;}
  this.unconfirmedTurns.delete(s.id);active.turn.operationState='reconciled';
  active.turn.lateReceipt={status,...message?{message:this.clean(message)}:{}};
  const notice=status==='completed'?'原服务已完成上一轮回复，聊天保留超时前收到的内容。':status==='cancelled'?'原服务已确认上一轮回复被中断。':'原服务已确认上一轮回复失败。';
  active.turn.error={message:message?notice+' '+this.clean(message):notice};
  s.updatedAt=Date.now();this.save(s,active.turn);
  this.event('studio/sessionReady',{threadId:s.id,turnId:active.turn.id,status,message:notice});
 }
 finish(s,active,status,message){
  if(this.activeTurns.get(s.id)!==active)return;
  const turn=active.turn;
  for(const [id,stream]of active.streams||[]){const delta=stream.push('',{final:true}),item=turn.items.find(i=>i.id===id);if(delta&&item){item.text+=delta;this.event('item/agentMessage/delta',{threadId:s.id,turnId:turn.id,itemId:id,delta});}}
  active.streams?.clear();this.activeTurns.delete(s.id);turn.status=status;
  for(const [id,request]of this.questions)if(request.turn===turn)this.resolveUserChoice(id,request);
  if(message)turn.error={message:this.clean(message)};
  for(const item of markUnconfirmedTools(turn))this.event('item/completed',{threadId:s.id,turnId:turn.id,item:applySubmitObservation(item,this.provider,s.id,turn,this.catalog)});
  s.updatedAt=Date.now();this.save(s,turn);
  // The managed hub remembers the thread summary here. Explicit history reads still project the transcript.
  const thread=this.sessionInfoMetadataOnly?this.cleanProtocol({thread:{id:s.id,provider:this.provider,name:s.name||'',preview:s.name||'',updatedAt:s.updatedAt}}).thread:this.publicThread(s);
  this.event('studio/sessionInfo',{thread});
  this.event('turn/completed',{threadId:s.id,turn:{id:turn.id,status,stopReason:status==='completed'?'end_turn':status,modelOutputReceived:status==='completed'&&active.output,...turn.operationState?{operationState:turn.operationState}:{},...turn.error?{error:turn.error}:{}}});
 }
 respond(id,result){
  const request=this.questions.get(id);
  if(!request||this.activeTurns.get(request.threadId)?.turn!==request.turn)throw Error('DeepSeek question is no longer active');
  const q=request.question,answer=result?.answers?.[q.id]?.answers;
  if(!Array.isArray(answer)||answer.length!==1||typeof answer[0]!=='string'||!answer[0].trim()||answer[0].length>32768)throw Error('Submit one answer to the current DeepSeek question');
  const value=this.clean(answer[0]),index=q.options.findIndex(o=>o.label===value),option=request.options[index];
  const selected=option?[option.label]:[];
  this.send({id:request.rpcId,result:{answers:[{id:q.id,selected,...selected.length?{}:{custom:value}}]}});
  this.resolveUserChoice(id,request);
  return {};
 }
 stop({reason='closed',notify=true,preserveStart=false}={}){
  if(!preserveStart){this.connectController?.abort();this.connectController=null;this.starting=null;}
  ++this.lifecycle;const child=this.process;this.process=null;this.contextKey=null;this.info=null;this.loaded.clear();this.unconfirmedTurns.clear();this.framer?.reset();this.framer=null;
  const error=Error('DeepSeek Harness '+reason+'; reconnect explicitly.'),waiter=this.isolationWaiter;this.isolationWaiter=null;waiter?.reject(error);
  for(const pending of this.pending.values()){clearTimeout(pending.timer);pending.reject(error);}this.pending.clear();
  for(const [id,active]of this.activeTurns)this.finish(this.sessions.get(id),active,'failed',error.message);
  child?.kill();if(child&&notify)this.event('studio/codexDisconnected',{reason,message:error.message});
 }
 close(){
  this.stop();
  if(this.subagentMode&&typeof this.sessionProfileId==='string'&&this.sessionProfileId.startsWith('subagent-')&&typeof this.root==='string'){
   const baseDir=this.provider==='deepseek'?path.join(path.resolve(this.root),'deepseek-dsh-v1'):this.selection?.profile?.id?path.join(path.resolve(this.root),'model-providers',this.selection.profile.id):null;
   if(baseDir){try{fs.rmSync(path.join(baseDir,'processes',this.sessionProfileId),{recursive:true,force:true});}catch{}}
  }
 }
}
