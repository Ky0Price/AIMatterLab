import {EventEmitter} from 'node:events';
import {observeAdapterInput,observeAdapterPromise,trackNormalizedTurnInputs} from '../sessions/turn-input-manifest.mjs';
import {ATTACHMENT_FRAME_BYTES,createJsonlFramer} from './jsonl-frames.mjs';
import {randomUUID} from 'node:crypto';
import {CLI_VERSIONS} from './contracts.mjs';
import {isCodexVersion} from '../../contracts/agent/codex-version.mjs';
import {providerRuntime} from '../../desktop/platform/provider-runtime.mjs';
import {sanitizeTranscript,sanitizeProtocolTranscript,createTranscriptStream} from '../../contracts/agent/transcript-sanitizer.mjs';
import {SCIENTIFIC_TOOL_ACCESS} from '../tools/private-cv-access.mjs';
import {sharedTerminalToolAllowed} from '../tools/definition-scope.mjs';
import {userInterfaceGuideDefinition} from '../context/user-interface-guide.mjs';
import {frontendFsmToolNames} from '../tools/frontend-fsm.mjs';
import {managedComputeCapabilities,workflowDraftToolName} from '../../contracts/agent/managed-compute-capabilities.mjs';
import {projectSkillNames} from '../skills/project-skills.mjs';
import {conversationTitleTool} from '../sessions/conversation-title-reviews.mjs';
import {selectedImageInput} from '../sessions/chat-attachments.mjs';
const safeTool=/^(?:mcp__)?gpusampling(?:__|[.:/])([a-z_]+)$/;
const desktopToolNames=new Set([...managedComputeCapabilities.dshVisible,...Object.values(frontendFsmToolNames),
 ...projectSkillNames,userInterfaceGuideDefinition.name,conversationTitleTool.name,workflowDraftToolName]);
export function toolName(value){const match=String(value||'').match(safeTool);return match?match[1]:String(value||'');}
export function toolResult(update){
 const texts=[];let artifact;
 const visit=(value,depth=0)=>{
  if(depth>8||value==null)return;
  if(typeof value==='string'){try{visit(JSON.parse(value),depth+1);}catch{texts.push(value);}return;}
  if(Array.isArray(value)){for(const item of value)visit(item,depth+1);return;}
  if(typeof value==='object'){
   if(value.id&&value.engine)artifact=value;
   if(value.type==='text'&&typeof value.text==='string')visit(value.text,depth+1);
   else for(const key of ['content','structuredContent','output','result','return_value','data','text'])if(key in value)visit(value[key],depth+1);
  }
 };
 visit(update.rawOutput);visit(update.content);
 if(artifact)return {content:[{type:'text',text:JSON.stringify(artifact)}]};
 return {content:[{type:'text',text:texts.join('\n')||JSON.stringify(update.rawOutput??update.content??update.status)}]};
}
function optionsOf(option){return (option?.options||[]).flatMap(value=>Array.isArray(value.options)?value.options:[value]);}
// Kimi 2.1.x sends AskUserQuestion through ACP form elicitation when available.
// Other tools' elicitation schemas keep the generic approval/form flow.
function kimiChoiceQuestions(params){
 const schema=params.requestedSchema;
 if(!params.toolCallId||schema?.type!=='object'||!schema.properties)return null;
 const fields=Object.entries(schema.properties),titles=String(params.message||'').split('\n');
 if(!fields.length||!Array.isArray(schema.required)||fields.length!==schema.required.length)return null;
 const questions=[];
 for(const [index,[id,field]] of fields.entries()){
  if(id!=='q'+index||!schema.required.includes(id))return null;
  const multiSelect=field?.type==='array'&&field.minItems===1;
  const options=multiSelect?field.items?.anyOf:field?.type==='string'&&field.oneOf;
  if(!Array.isArray(options)||!options.length||!options.every(option=>typeof option?.const==='string'&&option.const===option.title))return null;
  questions.push({id,question:titles.length===fields.length&&titles[index]||field.title||id,multiSelect,
   options:options.map(option=>({label:option.const,description:option.description}))});
 }
 return questions;
}
function currentTurn(session){if(!session.current){session.current={id:'history',items:[]};session.turns.push(session.current);}return session.current;}
export class AcpBridge extends EventEmitter{
 constructor(provider,{host=providerRuntime,probeTimeoutMs=15000,promptTimeoutMs=30*60*1000,strictVersion=false}={}){super();this.host=host;this.provider=provider;this.probeTimeoutMs=probeTimeoutMs;this.promptTimeoutMs=promptTimeoutMs;this.strictVersion=strictVersion;this.compatibility=null;this.pending=new Map();this.interactions=new Map();this.sessions=new Map();this.isolatedSessions=new Map();this.pendingStarts=new Map();this.next=1;this.activeTurns=new Map();this.lifecycle=0;this.cancelProbe=null;}
 secrets(){return [this.profile?.env?.OPENAI_API_KEY,this.profile?.env?.DASHSCOPE_API_KEY,this.worker?.tokens?.mcp];}
 clean(value){return sanitizeTranscript(value,this.secrets());}
 event(method,params,id){this.emit('event',sanitizeProtocolTranscript({method,params:{...params,provider:this.provider},provider:this.provider,...id!==undefined?{id}: {}},this.secrets()));}
 flushStreams(sessionId){for(const [key,entry]of this.streams||[]){if(entry.sessionId!==sessionId)continue;this.streams.delete(key);const text=entry.stream.push('',{final:true});if(text)this.update({sessionId,update:{...entry.update,content:{type:'text',text}}},{streamFinal:true});}}
 async start(executable,profile,worker){
  if(this.starting)return this.starting;
  if(this.process)return this.info;
  const starting=this._start(executable,profile,worker,this.lifecycle).finally(()=>{if(this.starting===starting)this.starting=null;});
  this.starting=starting;return starting;
 }
 async _start(executable,profile,worker,generation){
  if(this.process)return this.info;
  const assertCurrent=()=>{if(this.lifecycle!==generation)throw Error(this.provider+' startup was cancelled');};
  const version=await new Promise((resolve,reject)=>{
   const probe=this.host.spawnCli(executable,['--version'],{provider:this.provider,env:profile.env});let output='',settled=false;
   const onData=data=>{output+=data.toString();};
   const cleanup=()=>{clearTimeout(timer);probe.stdout?.removeListener?.('data',onData);probe.removeListener?.('exit',onExit);if(this.cancelProbe===cancel)this.cancelProbe=null;};
   const finish=(action,value)=>{if(settled)return;settled=true;cleanup();action(value);};
   const cancel=error=>{if(settled)return;finish(reject,error);try{probe.kill();}catch{}};
   const onError=error=>finish(reject,error);
   // spawn errors can arrive on nextTick after an immediate close/kill. Keep the
   // settle-safe error handler until ChildProcess close so cancellation cannot crash main.
   const onClose=()=>probe.removeListener('error',onError);
   const onExit=code=>{if(code!==0)finish(reject,Error('CLI version probe failed'));else finish(resolve,output.trim().split(/\s+/).at(-1));};
   const timer=setTimeout(()=>cancel(Error('CLI version probe timed out')),this.probeTimeoutMs);
   this.cancelProbe=cancel;
   probe.stdout.on('data',onData);probe.on('error',onError);probe.on('exit',onExit);probe.once('close',onClose);
  });
  assertCurrent();
  const baselineVersion=CLI_VERSIONS[this.provider];
  if(this.strictVersion&&version!==baselineVersion)throw Error(this.provider+' CLI version mismatch: expected '+baselineVersion+', got '+version);
  if(!isCodexVersion(version))throw Error(this.provider+' CLI version output was not recognized: '+String(version||'empty'));
  this.executable=executable;this.profile=profile;this.worker=worker;
  const child=this.host.spawnCli(executable,profile.args,{provider:this.provider,cwd:profile.cwd,env:profile.env});this.process=child;
  // A closed child stdin surfaces EPIPE asynchronously; without a listener the
  // main process would die on an unhandled 'error' event.
  if(typeof child.stdin?.on==='function')child.stdin.on('error',error=>{if(this.process===child)this.emit('diagnostic',this.provider+' stdin unavailable ('+String(error?.code||error)+'); reconnect explicitly.');});
  const diagnosticStream=createTranscriptStream(()=>this.secrets());
  child.stderr.on('data',data=>{if(this.process===child){const delta=diagnosticStream.push(data.toString());if(delta)this.emit('diagnostic',delta.slice(-4000));}});
  child.stderr.on('end',()=>{if(this.process===child){const tail=diagnosticStream.push('',{final:true});if(tail)this.emit('diagnostic',tail.slice(-4000));}});
  child.on('error',error=>{if(this.process===child)this.disconnect(error);});
  child.on('exit',(code,signal)=>{if(this.process===child)this.disconnect(Error(this.provider+' disconnected ('+(signal||code)+')'));});
  // readline buffered a whole line before the guard; the bounded framer never
  // retains more than the configured bound while rejecting oversized frames.
  const framer=createJsonlFramer({maxBytes:ATTACHMENT_FRAME_BYTES,
   onFrame:line=>{if(this.process!==child)return;try{this.receive(JSON.parse(line));}catch(error){this.disconnect(Error('Malformed '+this.provider+' ACP JSONL'));}},
   onOversize:bytes=>{if(this.process===child)this.disconnect(Error(this.provider+' ACP JSONL frame exceeded 1 MiB ('+bytes+' bytes)'));}});
  this.framer=framer;
  child.stdout.on('data',chunk=>{if(this.process===child)framer.feed(chunk);});
  try{
   const info=await this.raw('initialize',{protocolVersion:1,clientInfo:{name:'aimatterlab',version:this.host.version},clientCapabilities:{fs:{readTextFile:false,writeTextFile:false},terminal:false,elicitation:{form:{}},session:{configOptions:{boolean:{}}}}},30000);
   assertCurrent();if(this.process!==child)throw Error(this.provider+' startup was cancelled');
   if(info.protocolVersion!==1)throw Error('Unsupported ACP protocol version');
   const agentVersion=info.agentInfo?.version;
   // Kimi advertises product version; Qwen may advertise a separate kernel version.
   if(this.strictVersion&&this.provider==='kimi'&&agentVersion&&agentVersion!==CLI_VERSIONS.kimi)throw Error('Kimi CLI version mismatch: expected '+CLI_VERSIONS.kimi+', got '+agentVersion);
   const installedVersion=this.provider==='kimi'&&isCodexVersion(agentVersion)?agentVersion:version;
   const baselineMatch=installedVersion===baselineVersion;
   this.compatibility={
    provider:this.provider,baselineVersion,installedVersion,baselineMatch,status:'capabilities_verified',
    scope:'Verified ACP protocol v1 capability handshake',
    ...baselineMatch?{}:{versionWarning:{code:'STUDIO_CLI_VERSION_DIFFERENCE',severity:'warning'}},
   };
   this.info=info;return info;
  }catch(error){if(this.lifecycle===generation&&this.process===child)this.close();throw error;}
 }
 send(value){if(!this.process||this.process.stdin.destroyed)throw Error('Connect '+this.provider+' first');this.process.stdin.write(JSON.stringify({jsonrpc:'2.0',...value})+'\n');}
 raw(method,params={},timeout=120000,{onTimeout,onLateResponse}={}){
  const id=this.next++;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{const pending=this.pending.get(id);if(!pending)return;if(onLateResponse)pending.timedOut=true;else this.pending.delete(id);onTimeout?.();reject(Error(method+' timed out'));},timeout);
   this.pending.set(id,{resolve,reject,timer,onLateResponse});
   try{this.send({id,method,params});}catch(error){clearTimeout(timer);this.pending.delete(id);reject(error);}
  });
 }
 notify(method,params){this.send({method,params});}
 receive(message){
  if(message.method){
   if(message.id!==undefined){this.serverRequest(message);return;}
   if(message.method==='session/update')this.update(message.params);
   return;
  }
  const pending=this.pending.get(message.id);if(!pending)return;clearTimeout(pending.timer);this.pending.delete(message.id);
  if(pending.timedOut){pending.onLateResponse?.(message);return;}
  if(message.error){const error=Error(this.clean(message.error.message||'ACP request failed'));error.code=message.error.code;error.providerReplyRejected=true;error.data=this.clean(message.error.data);pending.reject(error);}else pending.resolve(message.result??{});
 }
 serverRequest(message){
  const {method,params:p={},id}=message;
  if(this.isolatedSessions.has(p.sessionId)){this.send({id,...method==='session/request_permission'?{result:{outcome:{outcome:'cancelled'}}}:{error:{code:-32000,message:'This conversation is awaiting its previous turn receipt'}}});return;}
  const turnId=this.activeTurns.get(p.sessionId);
  if(method==='session/request_permission'){
   const call=p.toolCall||{},name=call._meta?.toolName||call._meta?.claudeCode?.toolName||call.title;
   const server=call._meta?.serverId,normalized=toolName(name);
   const fromStudio=server==='gpusampling'||!server&&safeTool.test(String(name||''));
   const studioTool=fromStudio&&(Object.hasOwn(SCIENTIFIC_TOOL_ACCESS,normalized)||sharedTerminalToolAllowed(normalized)||desktopToolNames.has(normalized));
   const option=(p.options||[]).find(o=>o.kind==='allow_once');
   const publicWeb=['WebSearch','SearchWeb','FetchURL','web_search','web_fetch'].includes(name)&&!call._meta?.serverId&&call.kind!=='execute';
   if((studioTool||publicWeb)&&option){
    this.send({id,result:{outcome:{outcome:'selected',optionId:option.optionId}}});return;
   }
   // A question is the only non-MCP permission that can be shown to the user.
   if(/ask.?user.?question/i.test(String(name||''))&&call.kind!=='execute'){
    this.interactions.set(String(id),message);
    const prompt=call.content?.find(item=>item.type==='content'&&item.content?.type==='text')?.content.text;
    this.event('studio/question',{threadId:p.sessionId,turnId,message:prompt||call.title,questionOptions:p.options||[],rawInput:call.rawInput},id);return;
   }
   this.send({id,result:{outcome:{outcome:'cancelled'}}});
   this.event('studio/policyDenied',{threadId:p.sessionId,message:'Use the current authorized AIMatterLab tools; native file and shell tools are disabled.'});return;
  }
  if(method==='elicitation/create'&&(!p.mode||p.mode==='form')){
   const questions=this.provider==='kimi'&&kimiChoiceQuestions(p);
   this.interactions.set(String(id),{...message,questions});
   if(questions){
    this.event('item/tool/requestUserInput',{threadId:p.sessionId,turnId,questions,canDismiss:true},id);return;
   }
   this.event('mcpServer/elicitation/request',{threadId:p.sessionId,turnId,message:p.message,requestedSchema:p.requestedSchema},id);return;
  }
  this.send({id,error:{code:-32601,message:'AIMatterLab does not expose filesystem, terminal, or arbitrary client actions'}});
 }
 respond(id,result){
  const key=String(id),request=this.interactions.get(key);if(!request)throw Error('Request already resolved');
  if(request.method==='session/request_permission'){
   const option=request.params.options?.find(o=>o.optionId===result.optionId);
   this.send({id:request.id,result:{outcome:option?{outcome:'selected',optionId:option.optionId}:{outcome:'cancelled'}}});
  }else if(request.questions&&result?.action!=='cancel'){
   const content={};
   for(const question of request.questions){
    const values=result?.answers?.[question.id]?.answers;
    if(!Array.isArray(values)||!values.length||!question.multiSelect&&values.length!==1||
     !values.every(value=>question.options.some(option=>option.label===value)))throw Error('Select the offered Kimi question options');
    content[question.id]=question.multiSelect?question.options.map(option=>option.label).filter(label=>values.includes(label)):values[0];
   }
   this.send({id:request.id,result:{action:'accept',content}});
  }else{
   if(!['accept','decline','cancel'].includes(result.action))throw Error('Invalid elicitation response');
   this.send({id:request.id,result:{action:result.action,...result.action==='accept'?{content:result.content}:{}}});
  }
  this.interactions.delete(key);this.event('serverRequest/resolved',{requestId:id});
 }
 cancelInteractions(sessionId){for(const [key,request]of this.interactions){if(request.params?.sessionId!==sessionId)continue;try{this.send({id:request.id,result:request.method==='session/request_permission'?{outcome:{outcome:'cancelled'}}:{action:'cancel'}});}catch{}this.interactions.delete(key);this.event('serverRequest/resolved',{requestId:request.id});}}
 session(id){const session=this.sessions.get(id);if(!session)throw Error('Load this provider session first');return session;}
 update({sessionId,update:u}={}, {streamFinal=false}={}){
  if(!u||!sessionId)return;
  // ACP chunks have no reliable turn identity. Discard all updates from a
  // timed-out prompt until its real RPC terminal receipt has arrived.
  if(this.isolatedSessions.has(sessionId))return;
  if(['agent_message_chunk','user_message_chunk'].includes(u.sessionUpdate)&&u.content?.type!=='text')return;
  if(!streamFinal&&['agent_message_chunk','user_message_chunk'].includes(u.sessionUpdate)&&u.content?.type==='text'){
   const key=JSON.stringify([sessionId,this.sessions.get(sessionId)?.current?.id,u.sessionUpdate,u.messageId]);this.streams??=new Map();let entry=this.streams.get(key);if(!entry){entry={sessionId,update:u,stream:createTranscriptStream(()=>this.secrets())};this.streams.set(key,entry);}const text=entry.stream.push(u.content.text);if(!text)return;u={...u,content:{type:'text',text}};
  }
  u=sanitizeProtocolTranscript({method:'session/update',params:{sessionId,update:u}},this.secrets()).params.update;
  let session=this.sessions.get(sessionId);
  if(!session){session={id:sessionId,turns:[],tools:new Map(),configOptions:[],models:{}};this.sessions.set(sessionId,session);}
  const threadId=sessionId,type=u.sessionUpdate;
  if(type==='agent_message_chunk'||type==='user_message_chunk'){
   if(u.content?.type!=='text')return;
   const role=type==='agent_message_chunk'?'agentMessage':'userMessage',turn=currentTurn(session);
   const last=turn.items.at(-1),itemId=u.messageId||((last?.type===role)?last.id:randomUUID());
   let item=turn.items.find(v=>v.id===itemId);
   if(!item){item={id:itemId,type:role,text:'',content:[]};turn.items.push(item);}
   item.text+=u.content.text;
   if(role==='userMessage')item.content=[{type:'text',text:item.text}];
   if(!session.replaying&&role==='agentMessage')this.event('item/agentMessage/delta',{threadId,itemId,delta:u.content.text});
  }
  if(type==='tool_call'||type==='tool_call_update'){
   const previous=session.tools.get(u.toolCallId),merged={...previous,...u};
   merged.name=previous?.name||toolName(merged._meta?.toolName||merged._meta?.claudeCode?.toolName||merged.title);
   // Keep one canonical history item, including tool-only session/load replay.
   // Later updates remain attached to their original turn rather than the current one.
   const item=previous?.item||{id:u.toolCallId,type:'mcpToolCall'};
   if(!previous?.item)currentTurn(session).items.push(item);
   item.tool=merged.name;item.status=['completed','failed'].includes(merged.status)?merged.status:'inProgress';
   if(Object.hasOwn(merged,'rawInput'))item.arguments=merged.rawInput;
   if(['completed','failed'].includes(merged.status))item.result=toolResult(merged);
   merged.item=item;session.tools.set(u.toolCallId,merged);
   if(!previous&&!session.replaying)this.event('item/started',{threadId,item:{...item}});
   if(['completed','failed'].includes(u.status)&&!previous?.finished){
    merged.finished=true;
    if(!session.replaying)this.event('item/completed',{threadId,item:{...item}});
   }
  }
  if(type==='config_option_update'){session.configOptions=u.configOptions||[];this.event('studio/configUpdated',{threadId});}
  if(type==='current_model_update'){session.models.currentModelId=u.currentModelId;this.event('studio/configUpdated',{threadId});}
  if(type==='usage_update'){
   const used=u.used??u.contextTokens,total=u.size??u.maxContextTokens;
   if(Number.isFinite(used)||Number.isFinite(total))this.event('thread/tokenUsage/updated',{threadId,tokenUsage:{last:Number.isFinite(used)?{totalTokens:used}:null,modelContextWindow:Number.isFinite(total)?total:null}});
  }
  if(type==='session_info_update'&&u.title){session.name=u.title;this.event('studio/sessionInfo',{thread: this.thread(session)});}
 }
 mcpServers(){if(!this.worker)return [];if(!this.info.agentCapabilities?.mcpCapabilities?.http)throw Error('This CLI does not support the worker HTTP MCP transport');return [{type:'http',name:'gpusampling',url:this.worker.url+'/mcp',headers:[{name:'Authorization',value:'Bearer '+this.worker.tokens.mcp}]}];}
 thread(session){return sanitizeProtocolTranscript({id:session.id,provider:this.provider,cwd:this.profile.cwd,name:session.name,preview:session.turns.flatMap(t=>t.items).find(i=>i.type==='userMessage')?.text?.slice(0,80)||'',turns:session.turns},this.secrets());}
 async waitMcp(session){
  if(this.provider!=='qwen'||!this.worker)return;
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){
   const state=await this.raw('qwen/status/session/resources',{sessionId:session.id},10000);
   const mcp=state.mcp,server=mcp?.servers?.find(s=>s.name==='gpusampling');
   if(mcp?.discoveryState==='completed'){
    if(server?.mcpStatus!=='connected'||server.disabled)throw Error('Qwen could not connect to the scientific MCP service; no turn was started');
    return;
   }
   await new Promise(resolve=>setTimeout(resolve,150));
  }
  throw Error('Qwen scientific MCP discovery timed out; no turn was started');
 }
 async create(){
  const result=await this.raw('session/new',{cwd:this.profile.cwd,mcpServers:this.mcpServers()});
  const session=this.sessions.get(result.sessionId)||{id:result.sessionId,turns:[],tools:new Map()};
  Object.assign(session,{configOptions:result.configOptions||[],models:result.models||{},modes:result.modes});this.sessions.set(session.id,session);await this.waitMcp(session);this.current=session.id;
  this.event('thread/started',{thread:this.thread(session)});return session;
 }
 async ensure(){return this.current?this.session(this.current):this.create();}
 catalog(session){
  const option=session.configOptions?.find(o=>o.category==='model'||o.id==='model'),thought=session.configOptions?.find(o=>o.category==='thought_level');
  const values=optionsOf(option),fallback=session.models?.availableModels||[],current=option?.currentValue||session.models?.currentModelId;
  const inputModalities=this.supportsImages()?['text','image']:['text'];
  return {data:(values.length?values.map(v=>({id:v.value,model:v.value,displayName:v.name})):fallback.map(v=>({id:v.modelId,model:v.modelId,displayName:v.name}))).map(model=>({...model,isDefault:model.model===current,inputModalities,supportedReasoningEfforts:model.model===current?optionsOf(thought).map(o=>({reasoningEffort:o.value,description:o.name})):[],defaultReasoningEffort:model.model===current?thought?.currentValue:undefined}))};
 }
 supportsImages(){return this.info?.agentCapabilities?.promptCapabilities?.image===true;}
 async setChoice(session,category,value){
  if(!value)return;
  const option=session.configOptions?.find(o=>o.category===category||(category==='model'&&o.id==='model'));
  if(option&&optionsOf(option).some(o=>o.value===value)){
   if(option.currentValue===value)return;
   const result=await this.raw('session/set_config_option',{sessionId:session.id,configId:option.id,value});
   if(result.configOptions)session.configOptions=result.configOptions;
   return;
  }
  if(category==='model'&&session.models?.availableModels?.some(m=>m.modelId===value)){
   await this.raw('session/set_model',{sessionId:session.id,modelId:value});session.models.currentModelId=value;return;
  }
  throw Error('This provider/model does not support the selected '+category);
 }
 async request(method,params={},_timeout,{assertCurrent=()=>{}}={}){
  assertCurrent();
  if(method==='account/read')return {provider:this.provider,requiresOpenaiAuth:false,authMethods:this.info.authMethods||[],account:null};
  if(method==='model/list'){
   try{return this.catalog(await this.ensure());}catch(error){if(error.code===-32000)return {data:[],authRequired:true,message:error.message};throw error;}
  }
  if(method==='model/select'){const s=await this.ensure();await this.setChoice(s,'model',params.model);return this.catalog(s);}
  if(method==='thread/list')return {data:[...this.sessions.values()].map(s=>this.thread(s))};
  if(method==='thread/start'){
   const reusable=this.current&&this.current!==params.excludeThreadId&&this.session(this.current).turns.length===0;
   const s=reusable?this.session(this.current):await this.create();
   await this.setChoice(s,'model',params.model);this.current=s.id;
   return {thread:this.thread(s),model:this.catalog(s).data.find(m=>m.isDefault)?.model,reasoningEffort:s.configOptions?.find(o=>o.category==='thought_level')?.currentValue};
  }
  if(method==='thread/resume'){
   if(this.isolatedSessions.has(params.threadId))throw Error('The previous turn is still awaiting cancellation or its terminal receipt; use another conversation or explicitly reconnect. No message was replayed.');
   if(!this.info.agentCapabilities?.loadSession)throw Error('Session restoration is unsupported by this CLI');
   const s={id:params.threadId,turns:[],tools:new Map(),configOptions:[],models:{},replaying:true};this.sessions.set(s.id,s);
   try{const result=await this.raw('session/load',{sessionId:s.id,cwd:this.profile.cwd,mcpServers:this.mcpServers()});this.flushStreams(s.id);Object.assign(s,{configOptions:result.configOptions||[],models:result.models||{},replaying:false,current:null});await this.waitMcp(s);this.current=s.id;await this.setChoice(s,'model',params.model);return {thread:this.thread(s),model:this.catalog(s).data.find(m=>m.isDefault)?.model,reasoningEffort:s.configOptions?.find(o=>o.category==='thought_level')?.currentValue};}catch(error){this.sessions.delete(s.id);throw error;}
  }
  if(method==='thread/read')return {thread:this.thread(this.session(params.threadId))};
  if(method==='turn/interrupt'){const active=this.activeTurns.get(params.threadId)||this.isolatedSessions.get(params.threadId)?.turnId;if(params.turnId&&params.turnId!==active)throw Error('Turn no longer active');if(active)this.notify('session/cancel',{sessionId:params.threadId});return {};}
  if(method==='turn/start'){
   if(this.isolatedSessions.has(params.threadId))throw Error('The previous turn is still awaiting cancellation or its terminal receipt; use another conversation or explicitly reconnect. No message was replayed.');
   const s=this.session(params.threadId);if(this.activeTurns.has(s.id)||this.pendingStarts.has(s.id))throw Error('A turn is already active');
   const prompt=(params.input||[]).map(item=>{
    if(item?.type==='text'&&typeof item.text==='string')return {type:'text',text:this.clean(item.text)};
    const selected=item?.type==='image'&&selectedImageInput(item);
    if(!selected)throw Error('只能发送由当前对话选取的图片附件。');
    if(!this.supportsImages())throw Error('当前 Kimi 连接只接受文字。请移除图片后重试。');
    return {type:'image',mimeType:selected.mimeType,data:selected.data};
   });
   trackNormalizedTurnInputs(params.input,prompt);
   const startToken={},dispatchGeneration=this.lifecycle;this.pendingStarts.set(s.id,startToken);
   try{
   await this.setChoice(s,'model',params.model);await this.setChoice(s,'thought_level',params.effort);
   assertCurrent();
   if(this.lifecycle!==dispatchGeneration||this.sessions.get(s.id)!==s)throw Error('Provider conversation changed before prompt dispatch; no message was replayed');
   const id=randomUUID(),turn={id,status:'inProgress',items:[]};s.current=turn;s.turns.push(turn);
   const text=prompt.filter(item=>item.type==='text');
   const clientUserMessageId=params.clientUserMessageId;
   turn.items.push(this.clean({id:randomUUID(),type:'userMessage',
    ...typeof clientUserMessageId==='string'&&/^[A-Za-z0-9_-]{8,128}$/.test(clientUserMessageId)?{clientUserMessageId}:{},
    content:text,text:text.map(c=>c.text).join('\n')}));
   this.activeTurns.set(s.id,id);
   const generation=this.lifecycle,current=()=>generation===this.lifecycle&&this.sessions.get(s.id)===s;
   const releaseTurn=()=>{
    this.flushStreams(s.id);this.cancelInteractions(s.id);
    if(this.activeTurns.get(s.id)===id)this.activeTurns.delete(s.id);
    if(s.current===turn)s.current=null;
   };
   const observation=observeAdapterInput({threadId:s.id,turnId:id,adapter:'acp',input:prompt});
   const operation=this.raw('session/prompt',{sessionId:s.id,prompt},this.promptTimeoutMs,{onTimeout:()=>{
    if(!current())return;this.flushStreams(s.id);this.isolatedSessions.set(s.id,{turnId:id,reason:'prompt_timeout'});this.cancelInteractions(s.id);
    try{this.notify('session/cancel',{sessionId:s.id});}catch{}
   },onLateResponse:message=>{observation?.(message.error?'rejected':'acknowledged',id);if(current()&&this.isolatedSessions.get(s.id)?.turnId===id){this.isolatedSessions.delete(s.id);turn.cancellationPending=false;turn.lateReceipt=this.clean(message.error?{status:'failed',error:message.error}:{stopReason:message.result?.stopReason});this.event('studio/sessionReady',{threadId:s.id,turnId:id,message:'The previous turn receipt arrived. No message or job was replayed.'});}}});
   this.event('turn/started',{threadId:s.id,turn:{id}});
   observeAdapterPromise(operation,observation,id);
   operation.then(result=>{
    if(!current())return;releaseTurn();
    Object.assign(turn,{status:result.stopReason==='cancelled'?'cancelled':'completed',stopReason:result.stopReason});this.event('turn/completed',{threadId:s.id,turn:{id,status:turn.status,stopReason:result.stopReason,modelOutputReceived:turn.items.some(item=>item.type==='agentMessage'&&item.text.trim())}});
   }).catch(error=>{if(current()){releaseTurn();Object.assign(turn,{status:'failed',error:{message:this.clean(error.message)},...this.isolatedSessions.has(s.id)?{operationState:'unconfirmed',cancellationPending:true}:{}});this.event('turn/completed',{threadId:s.id,turn:{...turn,items:undefined}});}});
   return {turn:{id,status:'inProgress'}};
   }finally{if(this.pendingStarts.get(s.id)===startToken)this.pendingStarts.delete(s.id);}
  }
  throw Error('Unsupported '+this.provider+' operation: '+method);
 }
 disconnect(error){
  this.lifecycle++;this.cancelProbe?.(error);this.starting=null;this.info=null;
  for(const value of this.pending.values()){clearTimeout(value.timer);value.reject(error);}this.pending.clear();this.interactions.clear();
  const child=this.process;this.process=null;this.framer?.reset();this.framer=null;child?.kill();
  // The process that produced these sessions is gone; stale metadata must not
  // survive an explicit reconnect.
  this.sessions.clear();this.isolatedSessions.clear();this.pendingStarts.clear();this.streams?.clear();this.current=null;
  this.activeTurns.clear();this.event('studio/codexDisconnected',{reason:error.message});
 }
 close(){this.disconnect(Error(this.provider+' bridge closed'));}
}
