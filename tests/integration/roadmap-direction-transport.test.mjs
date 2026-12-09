// This drives the real transport adapters with synthetic protocol frames. It
// does not establish language quality, installed native support or credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {CodexBridge,PROTOCOL_VERSION} from '../../agent/providers/codex.mjs';
import {ConversationAgentHub} from '../../agent/providers/conversation-agent-hub.mjs';
import {codexRoadmapDirection} from '../../desktop/platform/codex-roadmap-direction.mjs';
import {createCodexSubscriptionRuntime} from '../../desktop/platform/codex-subscription-runtime.mjs';
import {codexRuntime} from '../../desktop/platform/codex-runtime.mjs';
import {ISOLATION_FEATURES} from '../../desktop/platform/codex-isolation.mjs';
import {DshBridge} from '../../agent/providers/dsh.mjs';
import {ApiModelBridge} from '../../agent/providers/api-model-bridge.mjs';
import {streamRoadmapDirection,DSH_CONTROL_METHOD} from '../../agent/providers/dsh-policy.mjs';
import {directionData,readRoadmapDirection,roadmapDirectionInstructions,roadmapDirectionSchema} from '../../agent/sessions/roadmap-direction.mjs';

const model='gpt-6.2-sol',effort='high',text='  用原图提交。\n科学设定 273.15 K。  ',data=directionData(text,true);
const answer=JSON.stringify({direction:'submit_original_existing_graph',allocation_evidence:[]});
const item={id:'result',type:'agentMessage',text:answer};
const externalMode='chatgptAuthTokens';
const loginUpdate={authMode:externalMode,planType:'pro'};
const loginCompleted={success:true,loginId:null,error:null,onboardingEntrypoint:null};
const handoffUpdate={...loginUpdate,reason:null};
const sameOwnerUpdate={...loginUpdate,reason:'workspaceRoutingReady'};
const emptyAccount={account:null,requiresOpenaiAuth:true};
const sameDisplayAccount={account:{type:'chatgpt',email:'same@example.invalid',planType:'pro',workspaceName:'Same name'},requiresOpenaiAuth:true,userId:'same-user-not-a-workspace'};
const routedAccount=(accountId='selected-account',policy='NO_CONSTRAINT')=>({...sameDisplayAccount,
 workspaceRouting:{backendOrigin:'https://chatgpt.com',accountRoutingOverride:policy,chatgptAccountId:accountId}});
const usage={inputTokens:100,cachedInputTokens:0,outputTokens:86,reasoningOutputTokens:32,totalTokens:186};
function codexFixture(t,mode,{foregroundHandoff='before',childHandoff='before'}={}){
 const root=mkdtempSync(path.join(tmpdir(),'aimlab-direction-wire-')),isolationRoot=path.join(root,'studio');
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 writeFileSync(path.join(root,'models_cache.json'),JSON.stringify({models:[{slug:model,display_name:model,supported_reasoning_levels:[],input_modalities:['text'],base_instructions:'Ambient instructions must not leak'}]}));
 const native=(id,token='synthetic-access')=>writeFileSync(path.join(root,'auth.json'),JSON.stringify({auth_mode:'chatgpt',tokens:{access_token:token,account_id:id,refresh_token:'never-transfer'}}));
 native('selected-account');
 const children=[],events=[],atTurn=Promise.withResolvers(),independentReady=Promise.withResolvers(),foregroundReady=Promise.withResolvers();
 const launch=kind=>(_file,args,options)=>{
  const independent=kind==='independent',handoff=independent?childHandoff:foregroundHandoff;
   const threadId=independent?'ephemeral':'original-chat',turnId=independent?'classifier-turn':'original-turn';
  const child=new EventEmitter(),wire=[],transcript=[],loginAcked=Promise.withResolvers(),loggedRead=Promise.withResolvers();
   let kills=0,loggedIn=false;
   const heldReads=[];let heldReply=handoff==='hold readback',readback=routedAccount();
   const holdRead=()=>{heldReply=true;};
   const releaseRead=value=>{const request=heldReads.shift();assert(request);emit({id:request.id,result:value});};
   const setReadback=value=>{readback=value;};
  child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{kills++;};
  const frame=value=>JSON.stringify(value)+'\n';
   const emit=message=>{transcript.push(['in',message]);child.stdout.write(frame(message));};
  const notify=(method,params)=>emit({method,params});
   const completeLogin=(params=loginCompleted)=>notify('account/login/completed',params);
   const handoffNotices=()=>{
    // Real JSONL: notifications have no RPC id and can share a stdout chunk.
    const messages=[{method:'account/login/completed',params:loginCompleted},{method:'account/updated',params:handoffUpdate}];
    for(const message of messages)transcript.push(['in',message]);
    const bytes=messages.map(frame).join('');child.stdout.write(bytes.slice(0,19));child.stdout.write(bytes.slice(19));
   };
  const config={model,mcp_servers:{}};
  for(let i=0;i<args.length;i++)if(args[i]==='-c'){
   const pair=args[++i],eq=pair.indexOf('='),keys=pair.slice(0,eq).split('.');let target=config;
   for(const key of keys.slice(0,-1))target=target[key]??={};target[keys.at(-1)]=JSON.parse(pair.slice(eq+1));
  }
  if(independent){
   if(mode==='web enabled')config.web_search='live';
   if(mode==='persistent')config.history.persistence='save-all';
   if(mode==='foreign endpoint')config.chatgpt_base_url='https://different.invalid';
  }
  const update=params=>notify('account/updated',params);
  const refresh=previousAccountId=>emit({id:'refresh-request',method:'account/chatgptAuthTokens/refresh',params:{previousAccountId,reason:'unauthorized'}});
  child.stdin={write(raw){
   const m=JSON.parse(raw);wire.push(m);transcript.push(['out',m]);if(m.id===undefined||m.method===undefined)return;
   queueMicrotask(()=>{
    let result={};
    if(m.method==='initialize')result={userAgent:'fixture',codexHome:root,platformFamily:'windows',platformOs:'windows'};
    if(m.method==='account/read'){
      if(loggedIn){loggedRead.resolve();if(heldReply){heldReads.push(m);return;}}
      result=loggedIn?readback:independent&&mode==='other persisted workspace'?sameDisplayAccount:emptyAccount;
     }
    if(m.method==='account/login/start'){
     if(m.params.type!==externalMode){emit({id:m.id,result:{type:m.params.type,loginId:'other-login'}});return;}
      loggedIn=true;result={type:m.params.type};
      if(independent&&mode==='child missing proof')readback=sameDisplayAccount;
      if(independent&&mode==='child owner mismatch')readback=routedAccount('same-display-other-owner');
      if(independent&&mode==='child route mismatch')readback=routedAccount('selected-account','us');
     if(handoff==='legacy response')result={};
     if(handoff==='lone update')update(handoffUpdate);
      else if(handoff==='named')completeLogin({...loginCompleted,loginId:'other-login'});
      else if(handoff!=='held')handoffNotices();
      emit({id:m.id,result});loginAcked.resolve();return;
    }
    if(m.method==='config/read')result={config};
    if(m.method==='skills/list')result={data:[]};
    if(m.method==='mcpServerStatus/list')result={data:independent&&mode==='ambient tool'?[{name:'outside',tools:{read_file:{}}}]:[]};
    if(m.method==='thread/start'||m.method==='thread/resume')result={thread:{id:threadId,turns:[]},cwd:options.cwd,model,
     modelProvider:independent&&mode==='foreign provider'?'other':'openai',instructionSources:independent&&mode==='private source'?[path.join(root,'private.md')]:[]};
    if(m.method==='turn/steer')result={turnId:m.params.expectedTurnId};
    if(m.method==='turn/start'){
     result={turn:{id:turnId,status:'inProgress',items:[]}};
     notify('turn/started',{threadId,turn:result.turn});
     if(independent){
      atTurn.resolve();
      if(mode==='tool call')emit({id:999,method:'item/tool/call',params:{tool:'list_mcp_resources',threadId,turnId}});
      else if(mode==='rerouted')notify('model/rerouted',{threadId,turnId});
      else if(mode==='terminal error')notify('error',{threadId,turnId,willRetry:false,error:{message:'fatal',codexErrorInfo:null}});
      else if(mode==='misaligned retry error')notify('error',{threadId,turnId,willRetry:true,error:{message:'blocked',misalignment:{}}});
      else if(mode==='wrong turn retry error')notify('error',{threadId,turnId:'other-turn',willRetry:true,error:{message:'Reconnecting...',codexErrorInfo:null}});
      else if(mode==='excessive retry errors')for(let i=0;i<6;i++)notify('error',{threadId,turnId,willRetry:true,error:{message:'Reconnecting...',codexErrorInfo:null}});
      else if(mode==='over budget')notify('thread/tokenUsage/updated',{threadId,turnId,tokenUsage:{total:{...usage,outputTokens:99999},last:usage}});
      else if(mode!=='cancel'){
       if(mode==='transient retry error')notify('error',{threadId,turnId,willRetry:true,error:{message:'Reconnecting... 1/5',codexErrorInfo:null}});
       if(mode==='independent unknown update')update({...loginUpdate,reason:'unknown'});
       else if(mode==='independent login mode changed')update({...sameOwnerUpdate,authMode:'chatgpt'});
       else if(mode==='independent duplicate completion')completeLogin();
        else if(mode==='independent duplicate update')update(handoffUpdate);
        else update(sameOwnerUpdate);
       notify('thread/tokenUsage/updated',{threadId,turnId,tokenUsage:{total:usage,last:usage}});
       notify('item/completed',{threadId,turnId,item});
       notify('turn/completed',{threadId,turn:{id:turnId,status:'completed'}});
      }
     }
    }
    emit({id:m.id,result});
   });
  }};
  const port={kind,args,options,wire,transcript,emit,update,refresh,notify,completeLogin,handoffNotices,loginAcked:loginAcked.promise,
    loggedRead:loggedRead.promise,holdRead,releaseRead,setReadback,threadId,turnId,kills:()=>kills};
   children.push(port);(independent?independentReady:foregroundReady).resolve(port);return child;
 };
 const makeHost=kind=>createCodexSubscriptionRuntime({root:isolationRoot,sourceHome:root,
  sharedEnvImport:{request:async()=>{},settings:()=>({})},
  runtime:{...codexRuntime,
   resolveExecutable:async id=>kind==='independent'&&mode==='executable changed'?'other-cli':id,
   execute:async(_exe,args)=>({stdout:args[0]==='--version'?'codex-cli '+(kind==='independent'&&mode==='CLI upgraded'?'0.171.0-alpha.13.2':PROTOCOL_VERSION):
    args[0]==='features'?[...ISOLATION_FEATURES,'skip_host_skill_discovery','default_mode_request_user_input'].join('\n'):'[]'}),
   spawnProcess:launch(kind)}});
 const create=kind=>{
  const bridge=new CodexBridge({strictIsolation:true,isolationRoot,host:makeHost(kind),isolationDependencies:{probe:async()=>[]}});
  bridge.on('event',event=>events.push(event));return bridge;
 };
 return {root,create,children,events,native,atTurn:atTurn.promise,foregroundReady:foregroundReady.promise,independentReady:independentReady.promise};
}

const requests=(child,method)=>child?.wire.filter(m=>m.method===method)??[];
const sends=child=>requests(child,'turn/start');
async function releaseDelayedHandoff(child){
 await child.loginAcked;
 // Let the receipt's continuation run independently of the later stdout data.
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(requests(child,'account/read').map(m=>m.params),[{refreshToken:false}]);
 assert.equal(requests(child,'thread/start').length+sends(child).length,0);
 child.handoffNotices();
}
function assertHandoffOrder(child,afterReceipt){
 const login=requests(child,'account/login/start');assert.equal(login.length,1);
 assert.equal(login[0].params.type,externalMode);
 const trace=child.transcript;
 const start=trace.findIndex(([side,m])=>side==='out'&&m===login[0]);
 const ack=trace.findIndex(([side,m])=>side==='in'&&m.id===login[0].id&&m.result?.type===externalMode);
 const completion=trace.findIndex(([side,m])=>side==='in'&&m.method==='account/login/completed');
 const update=trace.findIndex(([side,m])=>side==='in'&&m.method==='account/updated');
 const reads=trace.flatMap(([side,m],i)=>side==='out'&&m.method==='account/read'?[i]:[]);
 assert(reads[0]<start&&start<ack&&start<completion&&completion<update);
 assert(afterReceipt?ack<completion:update<ack);
 assert.equal(Object.hasOwn(trace[completion][1],'id'),false);assert.equal(Object.hasOwn(trace[update][1],'id'),false);
 assert(Math.max(update,ack)<reads[1]);
 const readback=trace.findIndex(([side,m])=>side==='in'&&m.id===trace[reads[1]][1].id);
 const thread=trace.findIndex(([side,m])=>side==='out'&&m.method==='thread/start');
 assert(reads[1]<readback&&(thread<0||readback<thread));
}
const independentModes=['success','transient retry error','tool call','rerouted','terminal error','misaligned retry error','wrong turn retry error','excessive retry errors','over budget','cancel','independent unknown update','independent login mode changed',
 'independent duplicate completion','independent duplicate update'];
const badChildHandoff=['legacy response','lone update','named','held'];
for(const mode of [...independentModes,...badChildHandoff,'web enabled','persistent','ambient tool','foreign provider','foreign endpoint','private source','executable changed','CLI upgraded','other persisted workspace'])test('Codex one-shot wire: '+mode,async t=>{
 const f=codexFixture(t,mode,{childHandoff:badChildHandoff.includes(mode)?mode:undefined}),controller=new AbortController(),foreground=f.create('foreground');
 t.after(()=>foreground.close());await foreground.start('controlled-native');
 const binding=foreground.host.captureDirectionAuth();assert(binding);
  if(mode==='held')t.mock.timers.enable({apis:['setTimeout']});
 const pending=codexRoadmapDirection({create:()=>f.create('independent'),executable:'controlled-native',installedVersion:PROTOCOL_VERSION,authBinding:binding,model,effort,data,signal:controller.signal,assertCurrent:()=>foreground.host.assertDirectionAuth(binding)});
 void pending.catch(()=>{});
 if(mode==='cancel'){await Promise.race([f.atTurn,pending]);controller.abort();}
  if(mode==='held'){
   const child=await f.independentReady;await child.loginAcked;
   child.completeLogin();await new Promise(resolve=>setImmediate(resolve));
   t.mock.timers.tick(3000);await assert.rejects(pending);child.update(handoffUpdate);
  }
 if(mode==='success'||mode==='transient retry error')assert.equal(await pending,answer);else await assert.rejects(pending);
 if(['terminal error','misaligned retry error'].includes(mode))
  assert(f.events.some(e=>e.method==='studio/codexDisconnected'&&e.params?.reason==='classifier_isolation_violation'));
 if(['transient retry error','wrong turn retry error','excessive retry errors'].includes(mode))
  assert(!f.events.some(e=>e.method==='studio/codexDisconnected'&&e.params?.reason==='classifier_isolation_violation'));
 const [original,child]=f.children;
  assert.equal(requests(original,'account/login/start').length,1);
  assert.equal(sends(original).length,0);
 const thread=child?.wire.find(r=>r.method==='thread/start'),[turn]=sends(child);
 if(thread){assert.equal(thread.params.ephemeral,true);assert.equal(thread.params.approvalPolicy,'never');assert.equal(thread.params.baseInstructions,roadmapDirectionInstructions);for(const field of ['web_search="disabled"','history.persistence="none"','features.shell_tool=false','features.unified_exec=false','features.multi_agent=false'])assert(child.args.includes(field));assert(!Object.hasOwn(thread.params,'dynamicTools'));}
 if(turn){assert.equal(turn.params.model,model);assert.equal(turn.params.effort,effort);assert.deepEqual(turn.params.input,[{type:'text',text:data,text_elements:[]}]);
  assert.deepEqual(turn.params.outputSchema,roadmapDirectionSchema);assert.equal(turn.params.approvalPolicy,'never');assert.deepEqual(turn.params.sandboxPolicy,{type:'readOnly',networkAccess:false});}
 assert.equal(sends(child).length,independentModes.includes(mode)?1:0);
 if(mode==='executable changed'||mode==='CLI upgraded')assert.equal(f.children.length,1);
 else{
  assert(!child.wire.some(r=>r.id===999));assert.equal(child.kills(),1);
  assert(!Object.hasOwn(child.options.env,'GSS_MCP_TOKEN'));
  assert.deepEqual(requests(child,'account/read').map(r=>r.params),
     Array.from({length:mode==='other persisted workspace'||badChildHandoff.includes(mode)?1:2},()=>({refreshToken:false})));
  const logins=child.wire.filter(r=>r.method==='account/login/start');
  assert.equal(logins.length,mode==='other persisted workspace'?0:1);
  if(logins.length)assert.equal(logins[0].params.chatgptAccountId,'selected-account');
   if(badChildHandoff.includes(mode))assert.equal(requests(child,'thread/start').length,0);
  assert(!JSON.stringify(child.wire).includes('never-transfer'));
 }
 assert(f.events.every(e=>!JSON.stringify(e).includes(text)&&!JSON.stringify(e).includes(answer)));
});

// Drive the original turn through CodexBridge's JSONL and the real hub. Only
// the transport is synthetic. The typed submit/once/confirm assertions live in
// roadmap-delegated-submit.test.mjs; running this closure does not submit jobs.
const reviewedChild=['review matched','child missing proof','child owner mismatch','child route mismatch','external changed during review'];
const reviewModes=[...reviewedChild,'foreground missing proof','foreground owner mismatch','foreground route mismatch',
 'late after logout','late after login','late after reroute','late after completion','late after steer','late after resource ABA','late after abort','late after timeout','repeated ambiguity'];
for(const mode of ['startup notices after receipt','same owner','same-account refresh','unknown reason','persisted login','API key','native logout',
 'explicit logout','explicit login','duplicate login completion','foreign refresh','external workspace changed','rerouted',...reviewModes])test('original Codex turn binding: '+mode,async t=>{
 const delayed=mode==='startup notices after receipt';
  const f=codexFixture(t,mode,delayed?{foregroundHandoff:'held',childHandoff:'held'}:undefined),bridge=f.create('foreground');
  let calls=0,resourceGeneration=0;
 const resource=Object.freeze({assertCurrent(){if(resourceGeneration!==0)throw Error('Original resource revoked');}});
 const hub=new ConversationAgentHub({authCodex:new EventEmitter(),createCodex:()=>bridge,root:f.root,settings:()=>({codexPath:'controlled-native'}),
  catalog:{get:()=>null,put(){}},vault:{get:()=>null},worker:()=>null,
  codexRoadmapDirection:options=>{
    calls++;
    const work=codexRoadmapDirection({...options,create:()=>f.create('independent')});
    return delayed?Promise.all([work,f.independentReady.then(releaseDelayedHandoff)]).then(([value])=>value):work;
   }});
 t.after(()=>bridge.close());
 const started=bridge.start('controlled-native');
  if(delayed)await Promise.all([started,f.foregroundReady.then(releaseDelayedHandoff)]);else await started;
 const [wire]=f.children,{threadId,turnId}=wire,owner={provider:'codex',threadId,taskId:'owned-graph',projectId:'original-project'};
 assert.equal((await hub.rpc('codex','thread/start',{model})).thread.id,threadId);
 const entry=hub.foreground;entry.hub.contexts.set('codex',owner);
 const before=bridge.host.captureDirectionAuth();assert(before);assert(Object.isFrozen(before));assert.deepEqual(before,{});
 await hub.runInConversation('codex',threadId,async()=>{
  assert(hub.allowRoadmapSend(owner,{request:text,requestId:'original-request',resource}));
  await hub.rpc('codex','turn/start',{threadId,model,effort,input:[{type:'text',text}]});
 },{claimTurn:true});
 const scope={...owner,sessionId:entry.id,checkCurrent:()=>true},turn=hub.roadmapSendForTurn(scope);
 assert.equal(turn.turnId,turnId);assert.equal(turn.request,text);assert.equal(turn.requestId,'original-request');assert(turn.direction);
 const originalSelection=bridge.directionTurns.get(threadId);assert(originalSelection);turn.direction.assertCurrent();
 assert.equal(calls,0);assert.equal(requests(wire,'account/read').length,2);
  assertHandoffOrder(wire,delayed);
 assert.deepEqual(wire.wire.filter(m=>m.method==='account/login/start').map(m=>m.params.type),[externalMode]);
 const controller=new AbortController(),signal=AbortSignal.any([controller.signal,turn.signal]);
 const run=()=>turn.direction.run(data,{signal,assertCurrent:turn.direction.assertCurrent});
 if(mode==='same-account refresh'){
  f.native('selected-account','synthetic-renewed');wire.refresh('selected-account');
  assert.equal(wire.wire.find(m=>m.id==='refresh-request').result.accessToken,'synthetic-renewed');
 }
 if(reviewModes.includes(mode)){
  // Renderer-style results hide proof and cannot bless a pending binding.
  wire.setReadback(routedAccount());
  wire.update({...loginUpdate,chatgptAccountId:'selected-account',accessToken:'private-update-token'});
  assert.equal(bridge.host.captureDirectionAuth(),null);
  assert.throws(()=>bridge.host.assertDirectionAuth(before));
  assert.equal(bridge.directionTurns.get(threadId),originalSelection);
  assert.equal(requests(wire,'account/read').length,2);
  assert.equal(calls,0);assert.equal(f.children.length,1);
  assert.deepEqual(await hub.account('codex'),{requiresOpenaiAuth:true,account:sameDisplayAccount.account,provider:'codex',login:'chatgpt',modelAccess:'not_run'});
  wire.holdRead();wire.update(sameOwnerUpdate);
  assert.equal(bridge.host.captureDirectionAuth(),null);
  assert.equal(requests(wire,'initialize')[0].params.capabilities.experimentalApi,true);
  if(mode==='late after timeout')t.mock.timers.enable({apis:['setTimeout']});
  const result=run(),rejected=mode==='review matched'?null:assert.rejects(result);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(requests(wire,'account/read').map(m=>m.params),Array.from({length:4},()=>({refreshToken:false})));
  assert.equal(calls,0);assert.equal(f.children.length,1);assert.equal(sends(wire).length,1);
  const complete=()=>wire.notify('turn/completed',{threadId,turn:{id:turnId,status:'completed',items:[]}});
  if(mode==='late after logout')await bridge.request('account/logout',{});
  if(mode==='late after login')wire.notify('account/login/completed',{success:true,loginId:'another-login'});
  if(mode==='late after reroute')wire.notify('model/rerouted',{threadId,turnId});
  if(mode==='late after completion')complete();
  if(mode==='late after steer')await hub.rpc('codex','turn/steer',{threadId,expectedTurnId:turnId,input:[{type:'text',text:'只保留草稿。'}]});
  if(mode==='late after resource ABA')resourceGeneration+=2; // A→B→A keeps the label, not the grant.
  if(mode==='late after abort')controller.abort();
  if(mode==='repeated ambiguity')wire.update({...loginUpdate,reason:null});
  if(mode==='late after timeout'){
   t.mock.timers.tick(3000);await rejected;assert.equal(bridge.host.captureDirectionAuth(),null);
  }
  if(mode==='external changed during review')f.native('different-workspace');
  // The held RPC can answer even after cancellation, reset or a local timeout.
  const evidence=mode==='foreground missing proof'?sameDisplayAccount:mode==='foreground owner mismatch'?routedAccount('same-display-other-owner'):
    mode==='foreground route mismatch'?routedAccount('selected-account','us'):routedAccount();
  wire.releaseRead(evidence);
  if(rejected)await rejected;else assert.equal(await result,answer);
  const startedChild=reviewedChild.includes(mode);
  assert.equal(calls,startedChild?1:0);assert.equal(f.children.length,startedChild?2:1);
  const [,child]=f.children;
  assert.equal(sends(child).length,mode==='review matched'?1:0);
  if(child){
   assert.equal(requests(child,'thread/start').length,mode==='review matched'?1:0);
   assert.equal(requests(child,'account/login/start').length,mode==='external changed during review'?0:1);
   assert.deepEqual(requests(child,'account/read').map(m=>m.params),mode==='external changed during review'?[{refreshToken:false}]:[{refreshToken:false},{refreshToken:false}]);
  }
  if(mode==='review matched'){
   assert.equal(bridge.host.captureDirectionAuth(),before);assert.equal(bridge.directionTurns.get(threadId),originalSelection);
   assert.deepEqual(sends(child)[0].params.input,[{type:'text',text:data,text_elements:[]}]);
  }else if(!startedChild){
   wire.update(sameOwnerUpdate);
   assert.equal(bridge.host.captureDirectionAuth(),null);assert.equal(bridge.directionTurns.has(threadId),false);
  }
  await assert.rejects(run()); // A late same-owner reply or a successful review is not a second admission.
  assert.equal(requests(wire,'account/read').length,4);assert.equal(f.children.length,startedChild?2:1);
  assert.equal(requests(wire,'account/login/start').length,1);assert.equal(sends(wire).length,1);
  assert.equal(sends(wire)[0].params.input[0].text,text);
  complete();assert.equal(hub.roadmapSendForTurn(scope),null);
  assert(!JSON.stringify(f.events).match(/selected-account|same-display-other-owner|different-workspace|private-update-token|same-user-not-a-workspace|synthetic-access/));
  return;
 }
 if(mode==='unknown reason'){
   wire.setReadback(routedAccount());wire.update({...loginUpdate,reason:'unknown'});
   await assert.rejects(run()); // Even an otherwise matching readback cannot rescue explicit unknown.
  }
 if(mode==='persisted login')wire.update({...sameOwnerUpdate,authMode:'chatgpt'});
 if(mode==='API key')wire.update({...sameOwnerUpdate,authMode:'apikey'});
 if(mode==='native logout')wire.update({authMode:null,planType:null});
 if(mode==='explicit logout')await bridge.request('account/logout',{});
  if(mode==='explicit login'){
   await bridge.request('account/login/start',{type:'chatgpt'});
   wire.handoffNotices(); // Same-workspace display and replay cannot revive it.
   assert.deepEqual(requests(wire,'account/login/start').map(m=>m.params.type),[externalMode,'chatgpt']);
  }
  if(mode==='duplicate login completion')wire.handoffNotices();
 if(mode==='foreign refresh'){
  wire.refresh('foreign-account');assert(wire.wire.find(m=>m.id==='refresh-request').error);
 }
 if(mode==='external workspace changed')f.native('different-workspace');
 if(mode==='rerouted')wire.notify('model/rerouted',{threadId,turnId});
 // Later routing discovery cannot recreate a deleted selection or auth binding.
 wire.update(sameOwnerUpdate);
 const allowed=delayed||['same owner','same-account refresh'].includes(mode);
 if(allowed||mode==='external workspace changed'){
  assert.equal(bridge.directionTurns.get(threadId),originalSelection);
  assert.equal(bridge.host.captureDirectionAuth(),before);turn.direction.assertCurrent();
  const work=run();
  if(allowed){assert.equal(await work,answer);await assert.rejects(run(),/already interpreted/);}
   else await assert.rejects(work,/核对登录/);
  if(!allowed){
   f.native('selected-account');wire.update(sameOwnerUpdate);
   assert.equal(bridge.directionTurns.has(threadId),false);
   assert.throws(turn.direction.assertCurrent,{message:'Original Codex account changed'});
   assert.equal(bridge.host.captureDirectionAuth(),null);
  }
  assert.equal(calls,1);assert.equal(f.children.length,2);const [,child]=f.children;
  assert.equal(sends(child).length,allowed?1:0);
  assert.equal(requests(child,'account/login/start').length,allowed?1:0);
   if(allowed){assertHandoffOrder(child,delayed);assert.equal(requests(child,'account/read').length,2);}
 }else{
  assert.equal(bridge.directionTurns.has(threadId),false);
  const rerouted=mode==='rerouted';
  assert.throws(turn.direction.assertCurrent,{message:rerouted?'Original Codex model changed':'Original Codex account changed'});
  assert.equal(bridge.host.captureDirectionAuth(),rerouted?before:null);
  assert.equal(calls,0);assert.equal(f.children.length,1);
 }
 assert.equal(requests(wire,'account/read').length,2);
 assert.equal(sends(wire).length,1);assert.equal(sends(wire)[0].params.input[0].text,text);
 wire.notify('turn/completed',{threadId,turn:{id:turnId,status:'completed',items:[]}});
 assert.equal(bridge.directionTurns.has(threadId),false);assert.equal(hub.roadmapSendForTurn(scope),null);
 assert(!JSON.stringify(f.events).match(/selected-account|different-workspace|synthetic-access|synthetic-renewed/));
});

for(const handoff of ['legacy response','lone update','completion only','no notices','named','error','rpc id','wrong order','duplicate pair','readback timeout','revoked','closed'])test('foreground startup proof fails closed: '+handoff,async t=>{
 const holdRead=handoff==='duplicate pair'||handoff==='readback timeout',mocked=handoff==='completion only'||handoff==='no notices'||handoff==='readback timeout';
 const f=codexFixture(t,'startup negative',{foregroundHandoff:holdRead?'hold readback':handoff==='legacy response'?handoff:'held'}),bridge=f.create('foreground');
 t.after(()=>bridge.close());
 if(mocked)t.mock.timers.enable({apis:['setTimeout']});
 const started=bridge.start('controlled-native'),closed=handoff==='closed'?assert.rejects(started):null;
 const child=await f.foregroundReady;await child.loginAcked;
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(sends(child).length,0);assert.equal(bridge.host.captureDirectionAuth(),null);
 if(handoff==='completion only')child.completeLogin();
 if(handoff==='lone update')child.update(handoffUpdate);
 if(handoff==='named')child.completeLogin({...loginCompleted,loginId:'another-login'});
 if(handoff==='error')child.completeLogin({...loginCompleted,error:'private-login-error'});
 if(handoff==='rpc id')child.emit({method:'account/login/completed',id:987,params:loginCompleted});
 if(handoff==='wrong order'){child.update(handoffUpdate);child.completeLogin();}
 if(handoff==='revoked'){
  bridge.host.accountOperation('account/logout');child.handoffNotices();
 }
 if(closed)bridge.close();
 if(holdRead){await child.loggedRead;if(handoff==='duplicate pair')child.handoffNotices();}
 if(mocked)t.mock.timers.tick(3000);
 if(handoff==='duplicate pair')child.releaseRead(routedAccount());
 if(closed)await closed;else await started;
 child.handoffNotices(); // Matching late frames cannot mint a new capability.
 if(handoff==='readback timeout')child.releaseRead(routedAccount());
 assert.equal(bridge.host.captureDirectionAuth(),null);
 assert.equal(requests(child,'account/read').length,holdRead?2:1);
 assert.deepEqual(requests(child,'account/login/start').map(m=>m.params.type),[externalMode]);
 if(closed){assert.equal(child.kills(),1);return;}
 const result=await bridge.request('thread/start',{model});
 await bridge.request('turn/start',{threadId:result.thread.id,model,effort,input:[{type:'text',text}]});
 assert.equal(sends(child).length,1);assert.equal(sends(child)[0].params.input[0].text,text);
 assert.equal(bridge.host.captureDirectionAuth(),null);assert.equal(f.children.length,1);
 assert(!JSON.stringify(f.events).includes('private-login-error'));
});

function oneShot(chunks){
 const calls=[];return {calls,llm:{async prepareCall(config,signal){calls.push(config);assert(signal instanceof AbortSignal);return {config,async *stream(request){calls.push(request);for(const value of chunks)yield value;}};}}};
}
const chunks=[{type:'block-start',blockType:'text'},{type:'text-delta',text:answer},{type:'block-end',block:{type:'text'}},{type:'usage',usage:{outputTokens:32}},{type:'finish',reason:{kind:'stop'}}];
test('DSH uses the registered one-shot adapter, without a tool set, session identity, persistence or agent loop',async()=>{
 const f=oneShot(chunks),signal=new AbortController().signal;
 assert.equal(await streamRoadmapDirection(f.llm,{provider:'studio-api-original',model,effort,system:roadmapDirectionInstructions,data,signal}),answer);
 assert.deepEqual(f.calls,[{provider:'studio-api-original',model,reasoningEffort:effort,maxTokens:1536},{provider:'studio-api-original',model,reasoningEffort:effort,maxTokens:1536,
  system:roadmapDirectionInstructions,messages:[{role:'user',content:[{type:'text',text:data}]}],signal}]);
 for(const unexpected of [{type:'tool-call-delta',name:'submit_calculation_workflow'},{type:'finish',reason:{kind:'max-tokens'}},{type:'usage',usage:{outputTokens:2000}}]){
  const bad=oneShot([unexpected,...chunks]);await assert.rejects(streamRoadmapDirection(bad.llm,{provider:'studio-api-original',model,system:roadmapDirectionInstructions,data,signal}));
 }
});

test('general API DSH bridge uses only parent IPC, original route/model/profile and cancels that request',async()=>{
 const calls=[];let profile='original';const bridge=new ApiModelBridge({provider:'compatible',profiles:{identity:()=>profile},credential:()=>null,worker:()=>assert.fail('no worker may be accessed')});
 bridge.selection={profile:{id:'original'}};bridge.launchProfileId='original';bridge.launchDirectionProfile=bridge.launchIdentity=profile;
 bridge.model='api:original:'+model;bridge.directionRoute={provider:'studio-api-original',model,effort};bridge.sessions.set('chat',{nativeId:'native',model:bridge.model});
 bridge.activeTurns.set('chat',{turn:{id:'live'},nativeTurn:4,directionRoute:bridge.directionRoute});
 bridge.process={connected:true,send(message){calls.push(message);if(message.params.action==='cancelRoadmapDirection')queueMicrotask(()=>bridge.receive({id:message.id,result:{cancelled:true}}));}};
 assert(bridge instanceof DshBridge);
 const route=bridge.captureRoadmapDirection('chat','live',()=>{}),abort=new AbortController();
 const result=route.run(data,{signal:abort.signal,assertCurrent:route.assertCurrent});abort.abort();await assert.rejects(result);
 assert.deepEqual(calls.map(m=>m.method),[DSH_CONTROL_METHOD,DSH_CONTROL_METHOD]);
 assert.deepEqual(calls[0].params,{action:'roadmapDirection',sessionId:'native',turn:4,model,effort,system:roadmapDirectionInstructions,data});
 assert.equal(calls[1].params.requestId,calls[0].id);
 profile='changed';assert.throws(route.assertCurrent);assert.equal(bridge.captureRoadmapDirection('chat','live',()=>{}),null);
});

test('strict local JSON rejects extra fields, wrong graph, bad excerpts and omitted typed limits',()=>{
 assert.equal(readRoadmapDirection(answer,text,true).state,'interpreted');
 assert.equal(readRoadmapDirection(answer,text,false).state,'unavailable');
 assert.equal(readRoadmapDirection(answer,'max_seconds=601',true).state,'allocation_unresolved');
 assert.equal(readRoadmapDirection(answer.replace('[]','["max_seconds=6"]'),'max_seconds=601',true).state,'allocation_unresolved');
 assert.equal(readRoadmapDirection(answer.replace('[]','["max_seconds=601"]'),'max_seconds=601',true).userAllocation.max_seconds,601);
 assert.equal(readRoadmapDirection(answer.replace('[]','[],"approved":true'),text,true).state,'unavailable');
 assert.equal(readRoadmapDirection(answer.replace('{','{"direction":"plan_or_no_submit",'),text,true).state,'unavailable');
});
