// Real CodexBridge JSONL receive -> host.refreshAuth -> send revocation checks
// for independent direction-only child processes (synthetic credentials only).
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
import {directionData,roadmapDirectionSchema} from '../../agent/sessions/roadmap-direction.mjs';

const model='gpt-6.2-sol',effort='high';
const text='按已保存流程图提交，无需重复确认。';
const data=directionData(text,true);
const answer=JSON.stringify({direction:'submit_original_existing_graph',allocation_evidence:[]});
const item={id:'result',type:'agentMessage',text:answer};
const externalMode='chatgptAuthTokens';
const loginCompleted={success:true,loginId:null,error:null,onboardingEntrypoint:null};
const handoffUpdate={authMode:externalMode,planType:'pro',reason:null};
const sameOwnerUpdate={authMode:externalMode,planType:'pro',reason:'workspaceRoutingReady'};
const emptyAccount={account:null,requiresOpenaiAuth:true};
const routedAccount=(accountId='selected-account',policy='NO_CONSTRAINT')=>({
 account:{type:'chatgpt',email:'same@example.invalid',planType:'pro',workspaceName:'Same name'},
 requiresOpenaiAuth:true,userId:'same-user-not-a-workspace',
 workspaceRouting:{backendOrigin:'https://chatgpt.com',accountRoutingOverride:policy,chatgptAccountId:accountId}
});
const usage={inputTokens:100,cachedInputTokens:0,outputTokens:64,reasoningOutputTokens:16,totalTokens:164};

function childRevocationFixture(t,{holdRefreshAtTurn=true,refreshBeforeIsolation=false}={}){
 const root=mkdtempSync(path.join(tmpdir(),'aimlab-child-revocation-'));
 const isolationRoot=path.join(root,'studio');
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 writeFileSync(path.join(root,'models_cache.json'),JSON.stringify({models:[{slug:model,display_name:model,supported_reasoning_levels:[],input_modalities:['text']}]}));
 const native=(id,token='synthetic-access-initial')=>writeFileSync(path.join(root,'auth.json'),JSON.stringify({auth_mode:'chatgpt',tokens:{access_token:token,account_id:id,refresh_token:'never-transfer'}}));
 native('selected-account');
 const children=[],events=[],childAtTurn=Promise.withResolvers(),childBeforeIsolation=Promise.withResolvers();
 const launch=kind=>(_file,args)=>{
  const independent=kind==='independent';
  const threadId=independent?'ephemeral':'original-chat',turnId=independent?'classifier-turn':'original-turn';
  const child=new EventEmitter(),wire=[],transcript=[],inFrames=[];
  let kills=0,loggedIn=false;
  const config={model,mcp_servers:{}};
  for(let i=0;i<args.length;i++)if(args[i]==='-c'){
   const pair=args[++i],eq=pair.indexOf('='),keys=pair.slice(0,eq).split('.');let target=config;
   for(const key of keys.slice(0,-1))target=target[key]??={};target[keys.at(-1)]=JSON.parse(pair.slice(eq+1));
  }
  child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{kills++;};
  const emit=message=>{transcript.push(['in',message]);child.stdout.write(JSON.stringify(message)+'\n');};
  const notify=(method,params)=>emit({method,params});
  const refresh=(id='refresh-1',previousAccountId='selected-account')=>emit({id,method:'account/chatgptAuthTokens/refresh',params:{previousAccountId,reason:'unauthorized'}});
  child.stdin={write(raw){
   const m=JSON.parse(raw);wire.push(m);transcript.push(['out',m]);
   if(m.id===undefined&&m.method===undefined)return;
   if(m.method===undefined){inFrames.push(m);return;}
   queueMicrotask(()=>{
    let result={};
    if(m.method==='initialize')result={userAgent:'fixture',codexHome:root,platformFamily:'windows',platformOs:'windows'};
    if(m.method==='account/read')result=loggedIn?routedAccount():emptyAccount;
    if(m.method==='account/login/start'){
     loggedIn=true;result={type:m.params.type};
     notify('account/login/completed',loginCompleted);
     notify('account/updated',handoffUpdate);
     emit({id:m.id,result});return;
    }
    if(m.method==='config/read'){
     if(independent&&refreshBeforeIsolation){
      childBeforeIsolation.resolve();
      emit({id:m.id,result:{config}});return;
     }
     result={config};
    }
    if(m.method==='skills/list')result={data:[]};
    if(m.method==='mcpServerStatus/list')result={data:[]};
    if(m.method==='thread/start')result={thread:{id:threadId,turns:[]},model,modelProvider:'openai',instructionSources:[]};
    if(m.method==='turn/start'){
     result={turn:{id:turnId,status:'inProgress',items:[]}};
     notify('turn/started',{threadId,turn:result.turn});
     if(independent){
      childAtTurn.resolve();
      if(!holdRefreshAtTurn){
       notify('account/updated',sameOwnerUpdate);
       notify('thread/tokenUsage/updated',{threadId,turnId,tokenUsage:{total:usage,last:usage}});
       notify('item/completed',{threadId,turnId,item});
       notify('turn/completed',{threadId,turn:{id:turnId,status:'completed'}});
      }
     }
    }
    emit({id:m.id,result});
   });
  }};
  const port={kind,wire,inFrames,transcript,emit,notify,refresh,finishTurn:()=>{
   notify('account/updated',sameOwnerUpdate);
   notify('thread/tokenUsage/updated',{threadId,turnId,tokenUsage:{total:usage,last:usage}});
   notify('item/completed',{threadId,turnId,item});
   notify('turn/completed',{threadId,turn:{id:turnId,status:'completed'}});
  },kills:()=>kills};
  children.push(port);return child;
 };
 const makeHost=kind=>createCodexSubscriptionRuntime({root:isolationRoot,sourceHome:root,
  sharedEnvImport:{request:async()=>{},settings:()=>({})},
  runtime:{...codexRuntime,
   execute:async(_exe,args)=>({stdout:args[0]==='--version'?'codex-cli '+PROTOCOL_VERSION:args[0]==='features'?[...ISOLATION_FEATURES,'skip_host_skill_discovery','default_mode_request_user_input'].join('\n'):'[]'}),
   spawnProcess:launch(kind)}});
 const create=kind=>{
  const bridge=new CodexBridge({strictIsolation:true,isolationRoot,host:makeHost(kind),isolationDependencies:{probe:async()=>[]}});
  bridge.on('event',event=>events.push(event));
  return bridge;
 };
 return {root,create,children,events,native,childAtTurn:childAtTurn.promise,childBeforeIsolation:childBeforeIsolation.promise};
}

async function startParentAndSend(t,f){
 let resourceGeneration=0,active=true;
 const resource=Object.freeze({assertCurrent(){if(resourceGeneration!==0)throw Error('Original resource revoked');}});
 const bridges=[];
 const bridge=f.create('foreground');bridges.push(bridge);
 const hub=new ConversationAgentHub({
  authCodex:new EventEmitter(),createCodex:()=>bridge,root:f.root,settings:()=>({codexPath:'controlled-native'}),
  catalog:{get:()=>null,put(){}},vault:{get:()=>null},worker:()=>null,
  codexRoadmapDirection:options=>codexRoadmapDirection({...options,create:()=>{const b=f.create('independent');bridges.push(b);return b;}})
 });
 t.after(()=>{for(const b of bridges)b.close();});
 await bridge.start('controlled-native');
 const [foreground]=f.children;
 const owner={provider:'codex',threadId:'original-chat',taskId:'owned-graph',projectId:'original-project'};
 await hub.rpc('codex','thread/start',{model});
 hub.foreground.hub.contexts.set('codex',owner);
 await hub.runInConversation('codex','original-chat',async()=>{
  assert(hub.allowRoadmapSend(owner,{request:text,requestId:'original-request',resource}));
  await hub.rpc('codex','turn/start',{threadId:'original-chat',model,effort,input:[{type:'text',text}]});
 },{claimTurn:true});
 const scope={...owner,sessionId:hub.foreground.id,checkCurrent:()=>{if(!active)throw Error('Original conversation revoked');return true;}};
 const turn=hub.roadmapSendForTurn(scope);
 assert(turn?.direction);
 return {
  hub,bridge,turn,foreground,
  assertCurrent:()=>{scope.checkCurrent();turn.direction.assertCurrent();},
  revokeScope:()=>{active=false;},
  bumpResource:()=>{resourceGeneration++;},
  reloginSameWorkspace:async()=>{
   f.native('selected-account','synthetic-relogin-token');
   await bridge.request('account/login/start',{type:'chatgpt'});
   // Even re-importing the same workspace cannot restore the superseded turn's grant.
   f.native('selected-account','synthetic-relogin-token');
  },
 };
}

test('child auth refresh succeeds once while parent scope, workspace binding, and resource generation remain valid',async t=>{
 const f=childRevocationFixture(t,{holdRefreshAtTurn:true});
 const ctx=await startParentAndSend(t,f);
 const controller=new AbortController(),signal=AbortSignal.any([controller.signal,ctx.turn.signal]);
 const pending=ctx.turn.direction.run(data,{signal,assertCurrent:ctx.assertCurrent});
 await f.childAtTurn;
 const [,child]=f.children;
 f.native('selected-account','synthetic-renewed-once');
 child.refresh('refresh-valid','selected-account');
 await new Promise(resolve=>setImmediate(resolve));
 const reply=child.inFrames.find(m=>m.id==='refresh-valid');
 assert.equal(reply?.result?.accessToken,'synthetic-renewed-once');
 assert.equal(reply?.result?.chatgptAccountId,'selected-account');
 child.finishTurn();
 assert.equal(await pending,answer);
 assert(!JSON.stringify(f.events).match(/synthetic-access-initial|synthetic-renewed-once|selected-account|never-transfer/));
});

for(const mode of ['scope revoked','same-workspace relogin','resource generation changed','signal aborted']){
 test('stale child auth refresh sends zero tokens and closes immediately when '+mode,async t=>{
  const f=childRevocationFixture(t,{holdRefreshAtTurn:true});
  const ctx=await startParentAndSend(t,f);
  const controller=new AbortController(),signal=AbortSignal.any([controller.signal,ctx.turn.signal]);
  const pending=ctx.turn.direction.run(data,{signal,assertCurrent:ctx.assertCurrent});
  const rejected=assert.rejects(pending);
  await f.childAtTurn;
  const [,child]=f.children;
  f.native('selected-account','synthetic-must-never-send');

  if(mode==='scope revoked')ctx.revokeScope();
  if(mode==='same-workspace relogin')await ctx.reloginSameWorkspace();
  if(mode==='resource generation changed')ctx.bumpResource();
  if(mode==='signal aborted')controller.abort();

  // Deliver refresh synchronously before any outer timer could poll.
  child.refresh('refresh-stale','selected-account');
  await rejected;
  assert.equal(child.inFrames.some(m=>m.id==='refresh-stale'),false);
  assert.equal(child.wire.filter(m=>m.method==='turn/start').length,1);
  assert.equal(child.kills(),1);
  assert(!JSON.stringify(f.events).match(/synthetic-access-initial|synthetic-must-never-send|synthetic-relogin-token|selected-account|never-transfer/));
  assert(f.events.every(e=>!JSON.stringify(e).includes(answer)));
 });
}

test('direction-only child rejects auth refresh arriving before isolationReady and sends zero token reply',async t=>{
 const f=childRevocationFixture(t,{refreshBeforeIsolation:true});
 const ctx=await startParentAndSend(t,f);
 const controller=new AbortController(),signal=AbortSignal.any([controller.signal,ctx.turn.signal]);
 const pending=ctx.turn.direction.run(data,{signal,assertCurrent:ctx.assertCurrent});
 const rejected=assert.rejects(pending);
 await f.childBeforeIsolation;
 const [,child]=f.children;
 f.native('selected-account','synthetic-too-early');
 child.refresh('refresh-early','selected-account');
 await rejected;
 assert.equal(child.inFrames.some(m=>m.id==='refresh-early'),false);
 assert.equal(child.wire.filter(m=>m.method==='turn/start').length,0);
 assert.equal(child.kills(),1);
 assert(!JSON.stringify(f.events).match(/synthetic-too-early|selected-account|never-transfer/));
});
