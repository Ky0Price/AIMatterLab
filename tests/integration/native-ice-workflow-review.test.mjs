import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {runInNewContext} from 'node:vm';
import {workflowDraftToolName} from '../../contracts/agent/managed-compute-capabilities.mjs';
import {workspaceContextHeader} from '../../contracts/agent/user-message.mjs';
import {desktopComposerRpc} from '../../agent/sessions/roadmap-delegation.mjs';
import {constrainedRequest} from '../../desktop/platform/codex-isolation.mjs';
import {
 ICE_PROMPT,parseArgs,ipcAllowed,nativeRpcAllowed,mcpAllowed,codexProcessAllowed,firstSaveReceipt,
 correlateFirstSave,ownerFromProduction,summarizeInputManifest,summarizeDraft,candidateFor,localGuidanceRoutes,
 iceRendererEvidence,assertPersistedTemperatureEdit,codexRouteObserver,connectAndChoose,
} from '../../scripts/native-ice-workflow-review.mjs';

// Offline contract fixtures only. No Electron, CLI, account, network, real model,
// catalog database, worker or production profile is opened by these tests.
const provider='codex',model='gpt-6.2-sol',effort='high',threadId='owned-thread',taskId='owned-task',turnId='owned-turn';
const requestId='00000000-0000-4000-8000-000000000010';
const sha=v=>createHash('sha256').update(v).digest('hex');
const cwd=path.resolve('offline-context','workspace'),profile=path.resolve('offline-profile');
const owner={threadId,taskId,turnId},send={mode:'run',arm:{phase:'send'},owner,used:{subscription:true,uiThread:true,uiTurn:true,nativeTurn:true},cwd};
const probe={mode:'probe',arm:{phase:'connect'},used:{subscription:true},cwd};
const inspect={mode:'inspect',arm:{phase:'reopen'},owner:{...owner,completed:true},cwd};
const rpc=(method,params)=>({provider,method,params});
const turnParams={threadId,input:[{type:'text',text:ICE_PROMPT},{type:'text',text:workspaceContextHeader+'\nOffline context fixture'}],
 model,effort,planningMode:false,reviewMode:false,studioTurnRequestId:requestId};
const turn={...rpc('turn/start',turnParams),source:{kind:'composer-send'}};
const readQueue={provider,threadId,action:'read'};
const add=(state,patch)=>({...state,...patch});

test('harness invocation is explicit, has no external profile path, and only --run selects a send gesture',()=>{
 assert.deepEqual(parseArgs(['--probe']),{mode:'probe'});
 assert.deepEqual(parseArgs(['--run']),{mode:'run',gesture:'click'});
 assert.deepEqual(parseArgs(['--run','--enter']),{mode:'run',gesture:'Enter'});
 assert.deepEqual(parseArgs(['--inspect','run-YK3aa1']),{mode:'inspect',run:'run-YK3aa1'});
 assert.deepEqual(parseArgs(['--inspect','run-YK3aa1','--edit','low','low.temperature_K']),
  {mode:'inspect',run:'run-YK3aa1',edit:{step:'low',field:'low.temperature_K'}});
 for(const args of [[],['--run','--probe'],['--probe','--enter'],['--run','--profile','other'],['--inspect','../run-YK3aa1'],
  ['--inspect','run-YK3aa1/profile'],['--inspect','run-YK3aa1','--edit','low','__proto__.x'],['--inspect','run-YK3aa1','--enter']])assert.throws(()=>parseArgs(args),/Usage/);
});

test('normal catalog, account and independent import are observational; settings cannot grant authority or change cwd',()=>{
 const choice={requestId,mode:'none',useModelDefaults:false,useSystemProxy:false};
 assert(ipcAllowed('onboarding.progress',{page:'complete'},add(probe,{arm:{phase:'start'}})));
 assert(ipcAllowed('conversation.select',{new:true},add(probe,{arm:{phase:'new-chat'}})));
 assert(ipcAllowed('worker.restore',{scope:'global'},probe));
 assert(ipcAllowed('agent.connect',{provider,repairTools:false},probe));
 assert(ipcAllowed('agent.account',{provider},probe));
 assert(ipcAllowed('agent.rpc',rpc('model/list',{limit:100}),probe));
 assert(ipcAllowed('codex.envImport.decide',choice,probe));
 assert(ipcAllowed('settings',{agentProvider:provider},probe));
 for(const patch of [{mode:'proxy'},{mode:'full'},{mode:'cancel'},{useModelDefaults:true},{useSystemProxy:true},{apiKey:'not-a-key'}])
  assert(!ipcAllowed('codex.envImport.decide',{...choice,...patch},probe));
 for(const patch of [{agentProvider:'compatible'},{agentProvider:provider,cwd:'elsewhere'},{agentApprovalMode:'full'},
  {agentProvider:provider,userCacheDirectory:'elsewhere'}])assert(!ipcAllowed('settings',patch,probe));
 for(const action of ['agent.login','agent.testConnection','agent.configure','agent.disconnect','conversation.approvalMode.save',
  'compute.resource.activate','worker.request','compute.managed.publish','compute.terminalApproval.decide','ssh.auth.start','file.open',
  'task.create','task.roadmap.confirm','task.roadmap.run','task.nativeParameters.save','task.execute'])assert(!ipcAllowed(action,{},probe),action);
 assert(!ipcAllowed('agent.connect',{provider,repairTools:'managed'},probe));
 assert(!ipcAllowed('agent.account',{provider:'compatible'},probe));
 assert(!ipcAllowed('agent.rpc',rpc('thread/list',{}),probe));
 assert(!ipcAllowed('agent.rpc',rpc('thread/start',{model}),probe));
 assert.equal(ipcAllowed('agent.rpc',turn,probe),false);
 assert(!ipcAllowed('codex.envImport.decide',choice,inspect));
 assert(!ipcAllowed('settings',{agentProvider:provider},inspect));
});

const subscription={account:{type:'chatgpt'},requiresOpenaiAuth:true};
const loginRequired={account:null,requiresOpenaiAuth:true};
const offered={data:[{model,supportedReasoningEfforts:[{reasoningEffort:effort}]}]};
function coldRouteFixture({readyAt=0,modelRow=true,highRow=true,matchingMenu=true,onPick=()=>{}}={}){
 const audit=[],used={},clicks=[],report={};let now=0,selected=false;
 const receipt=codexRouteObserver(used,(event,data)=>audit.push({event,...data}));
 const connect=()=>receipt('agent.connect');
 const account=()=>receipt('agent.account');
 const catalog=()=>receipt('agent.rpc','model/list');
 function locator(name,{shown=()=>true,enabled=()=>true,attrs=()=>({}),choose=()=>{}}={}){
  return {count:async()=>Number(shown()),isVisible:async()=>shown(),isEnabled:async()=>enabled(),
   getAttribute:async key=>attrs()[key]??null,filter(){return this;},first(){return this;},
   click:async()=>{assert(shown()&&enabled(),name);clicks.push(name);choose();}};
 }
 const locators={
  'agent-connect':locator('agent-connect'),
  'agent-login-required':locator('agent-login-required'), // passive hint may still be visible
  'composer-model':locator('composer-model',{enabled:()=>now>=readyAt,choose:onPick,
   attrs:()=>selected?{'data-model':model,'data-effort':effort}:{}}),
  'model-row':locator('model-row',{shown:()=>modelRow&&clicks.includes('composer-model'),attrs:()=>({'aria-controls':clicks.includes('model-row')?'effort-menu':null})}),
  'high-row':locator('high-row',{shown:()=>highRow&&clicks.includes('model-row'),choose:()=>{selected=true;}}),
 };
 const page={getByRole:name=>{assert(['dialog','button'].includes(name));return {filter:()=>({count:async()=>0})};},
  getByTestId:name=>name==='composer-model-menu'?{locator:selector=>{assert.equal(selector,`button[data-model="${model}"]`);return locators['model-row'];}}:
   name==='composer-effort'?{locator:selector=>{assert.equal(selector,`button[data-effort="${effort}"]`);return locators['high-row'];},
    getAttribute:async key=>{assert.equal(key,'id');return matchingMenu?'effort-menu':'other-menu';}}:locators[name]};
 function run(tick=()=>{}){
  return connectAndChoose(page,report,()=>audit,{timeoutMs:960,now:()=>now,pause:async ms=>{assert(ms>0);now+=ms;tick(now);}});
 }
 return {audit,used,clicks,report,connect,account,catalog,run,time:()=>now};
}

test('cold Connect waits for a post-Connect subscription receipt and enabled picker despite passive notice and out-of-order reads',async()=>{
 const f=coldRouteFixture({readyAt:720}),pending=f.connect(),passive=f.account(),publicList=f.catalog();
 f.account()(loginRequired);publicList(offered);
 await f.run(now=>{
  assert.deepEqual(f.clicks,['agent-connect']);
  if(now===240){pending({tools:{status:'ready'}});f.catalog()(offered);f.account()(loginRequired);}
  if(now===480){
   const older=f.account();f.account()(subscription);older(loginRequired);passive(loginRequired);
   assert.equal(f.used.subscription,true);
  }
 });
 assert.equal(f.time(),720);
 assert.deepEqual(f.clicks,['agent-connect','composer-model','model-row','high-row']);
 assert.deepEqual(f.report.catalog,{count:1,modelListed:true,highListed:true,modelResponse:'not_run',uiSelection:{model,effort},importPreference:'dialog-not-observed'});
});

test('explicit Connect loginRequired, cliRequired and rejection stop immediately, even if reads looked ready',async()=>{
 for(const [result,error,code] of [
  [{loginRequired:true,provider},undefined,'codex-connect-login-required'],
  [{cliRequired:{status:'missing'}},undefined,'codex-connect-cli-required'],
  [undefined,{code:'STUDIO_CODEX_START_FAILED'},'codex-connect-failed'],
 ]){
  const f=coldRouteFixture();f.connect()({});f.account()(subscription);f.catalog()(offered);
  f.connect()(result,error);f.account()(subscription);f.catalog()(offered);
  await assert.rejects(f.run(),{status:'blocked',code});
  assert.equal(f.time(),0);assert.equal(f.used.subscription,false);
  assert.deepEqual(f.clicks,['agent-connect']);
 }
});

test('public catalog cannot authorize a missing or invalidated subscription; expiry reports the observed reason',async()=>{
 for(const [account,code] of [[undefined,'codex-subscription-not-observed'],[loginRequired,'codex-subscription-login-required'],
  [{metadataUnavailable:true,account:{type:'chatgpt'}},'codex-subscription-not-observed'],
  [{phase:'signed_out',account:{type:'chatgpt'}},'codex-subscription-login-required']]){
  const f=coldRouteFixture(),connect=f.connect(),passive=f.account();connect({});
  passive(subscription);f.catalog()(offered);
  if(account!==undefined){f.account()(subscription);f.account()(account);}
  await assert.rejects(f.run(),{status:'blocked',code});
  assert.equal(f.time(),960);assert.notEqual(f.used.subscription,true);
  assert.deepEqual(f.clicks,['agent-connect']);assert.equal(f.report.catalog.modelResponse,'not_run');
 }
});

test('post-Connect API-key and other account kinds block even when the exact model/high is in the public catalog',async()=>{
 for(const type of ['apiKey','amazonBedrock','gcp']){
  const f=coldRouteFixture();f.connect()({});f.catalog()(offered);f.account()({account:{type}});
  await assert.rejects(f.run(),{status:'blocked',code:'not-a-codex-subscription'});
  assert.equal(f.used.subscription,false);assert.deepEqual(f.clicks,['agent-connect']);
 }
});

test('the observed catalog, picker, model and its own high submenu must match; never chooses a fallback',async()=>{
 for(const [options,list,code,opened] of [
  [{},null,'codex-model-catalog-unavailable',[]],
  [{},{data:[{model,supportedReasoningEfforts:[{reasoningEffort:'medium'}]}, {model:'other',supportedReasoningEfforts:[{reasoningEffort:effort}]}]},'requested-model-or-effort-not-listed',[]],
  [{readyAt:1200},offered,'codex-model-picker-not-ready',[]],
  [{modelRow:false},offered,'requested-model-not-selectable',['composer-model']],
  [{highRow:false},offered,'high-not-selectable',['composer-model','model-row']],
  [{matchingMenu:false},offered,'high-not-selectable',['composer-model','model-row']],
 ]){
  const f=coldRouteFixture(options),connect=f.connect(),preConnectCatalog=f.catalog();connect({});
  f.account()(subscription);preConnectCatalog(offered);if(list)f.catalog()(list);
  await assert.rejects(f.run(),{status:'blocked',code});
  assert.deepEqual(f.clicks,['agent-connect',...opened]);assert.equal(f.report.catalog?.uiSelection,undefined);
 }
});

test('a newer failed account read revokes the send gate before high can be selected; an older positive reply cannot revive it',async()=>{
 const f=coldRouteFixture({onPick:()=>{
  const older=f.account();f.account()(undefined,{code:'STUDIO_CODEX_ACCOUNT_FAILED'});older(subscription);
 }});
 f.connect()({});f.catalog()(offered);f.account()(subscription);
 await assert.rejects(f.run(),{status:'blocked',code:'codex-subscription-not-observed'});
 assert.equal(f.used.subscription,false);
 const armed={...send,owner:undefined,used:f.used};
 assert(!ipcAllowed('agent.rpc',rpc('thread/start',{model}),armed));
 assert(!nativeRpcAllowed('thread/start',{cwd,model,sandbox:'read-only'}, {...armed,used:{...f.used,uiThread:true}}));
 assert.deepEqual(f.clicks,['agent-connect','composer-model','model-row']);
 assert.equal(f.report.catalog.uiSelection,undefined);
});

test('queue is action:read for the selected owner; inspect only permits its observed IDs and an exact opt-in numeric edit',()=>{
 assert(ipcAllowed('agent.queue',readQueue,send));assert(ipcAllowed('agent.queue',readQueue,inspect));
 assert(ipcAllowed('agent.queue',{...readQueue,pendingId:requestId},inspect));
 assert(!ipcAllowed('agent.queue',{...readQueue,pendingId:'../../outside'},inspect));
 assert(!ipcAllowed('agent.queue',readQueue,probe));
 for(const action of ['list','enqueue','remove','import','resume','steer'])assert(!ipcAllowed('agent.queue',{...readQueue,action},inspect));
 assert(!ipcAllowed('agent.queue',{...readQueue,threadId:'other'},inspect));
 assert(!ipcAllowed('agent.queue',{...readQueue,provider:'compatible'},inspect));
 assert(ipcAllowed('conversation.select',{id:'codex:'+threadId},inspect));
 assert(ipcAllowed('conversation.history.directory',{conversationId:'codex:'+threadId},inspect));
 assert(ipcAllowed('tools.workflows.context',{task_id:taskId},inspect));
 assert(ipcAllowed('task.read',{id:taskId},inspect));
 assert(ipcAllowed('agent.connect',{provider,threadId,repairTools:false},inspect));
 assert(ipcAllowed('agent.rpc',rpc('thread/resume',{threadId,excludeTurns:true}),inspect));
 assert(!ipcAllowed('agent.rpc',rpc('thread/resume',{threadId,path:'other.jsonl'}),inspect));
 assert(!ipcAllowed('agent.rpc',rpc('thread/resume',{threadId,serviceTier:'priority'}),inspect));
 assert(!ipcAllowed('conversation.select',{id:'codex:other'},inspect));
 assert(!ipcAllowed('conversation.select',{new:true},inspect));
 assert(!ipcAllowed('task.read',{id:'other'},inspect));
 assert(!ipcAllowed('task.input.read',{taskId,path:'anything'},inspect));
 assert(!ipcAllowed('agent.rpc',turn,inspect));
 const remember={provider,threadId,projectId:null,groupId:null,intent:ICE_PROMPT};
 assert(ipcAllowed('conversation.remember',remember,send));
 assert(!ipcAllowed('conversation.remember',{provider,threadId,name:'Overwrite'},inspect));
 assert(!ipcAllowed('conversation.remember',{...remember,planningMode:true},send));
 const arm={phase:'edit',edit:{field:'low.temperature_K',value:271,nonce:'edit-1'}},edit=add(inspect,{arm});
 const exact={id:taskId,changes:{'low.temperature_K':271}};
 assert(!ipcAllowed('task.edit',exact,inspect));assert(!ipcAllowed('task.edit',exact,add(probe,{arm})));
 assert(ipcAllowed('task.edit',exact,edit));
 for(const patch of [{id:'other'},{changes:{'low.temperature_K':272}},{changes:{'low.temperature_K':null}},
   {changes:{'low.temperature_K':271,'high.temperature_K':272}}])
  assert.equal(ipcAllowed('task.edit',{...exact,...patch},edit),false);
 assert(!ipcAllowed('task.edit',exact,add(edit,{used:{editNonces:new Set(['edit-1'])}})));
});

test('approval is never granted; an exact owned pending request may be declined or its turn stopped',()=>{
 const s=add(send,{owner:{...owner,pendingRequest:7},arm:{phase:'halt'}}), reply=result=>({provider,threadId,id:7,result});
 for(const result of [{decision:'decline'},{action:'decline',content:null},{permissions:{},scope:'turn'}]){
  assert(ipcAllowed('agent.respond',reply(result),s));assert(!ipcAllowed('agent.respond',reply(result),inspect));
  assert(!ipcAllowed('agent.respond',{...reply(result),id:8},s));
 }
 for(const result of [{decision:'accept'},{decision:'acceptForSession'},{action:'accept',content:{}},{permissions:{network:true},scope:'turn'},{},
  {permissions:{},scope:'session'},{answers:{question:{answers:['yes']}}}])assert(!ipcAllowed('agent.respond',reply(result),s));
 assert(ipcAllowed('agent.rpc',rpc('turn/interrupt',{threadId,turnId}),s));
 assert(!ipcAllowed('agent.rpc',rpc('turn/interrupt',{threadId,turnId:'other'}),s));
});

const preload=readFileSync(new URL('../../desktop/preload.cjs',import.meta.url),'utf8');
function offlinePreload(){
 const listeners=new Map(),calls=[];let api;
 const window={addEventListener:(event,fn)=>listeners.set(event,[...(listeners.get(event)??[]),fn])};window.top=window;
 const input={value:ICE_PROMPT,dataset:{composerPaste:JSON.stringify({provider,threadId:null})},getAttribute:()=>null};
 const button={getAttribute:()=>null};
 const composer={querySelector:selector=>selector==='textarea[data-composer-paste]'?input:null};
 const closest=target=>selector=>selector==='.composer'?composer:selector==='[inert]'?null:target;
 input.closest=closest(input);button.closest=closest(button);
 runInNewContext(preload,{window,document:{hasFocus:()=>true,activeElement:input},setTimeout:()=>{},require:name=>{
  assert.equal(name,'electron');return {contextBridge:{exposeInMainWorld:(key,value)=>{assert.equal(key,'studio');api=value;}},
   ipcRenderer:{invoke:(channel,data)=>{assert.equal(channel,'studio:agent.rpc');calls.push(structuredClone(data));
    return Promise.resolve(data.method==='thread/start'?{thread:{id:threadId}}:undefined);}}};
 }});
 return {api,calls,gesture(type,isTrusted){
  for(const listener of listeners.get(type))listener({type,isTrusted,key:'Enter',target:type==='click'?button:input});
 }};
}

for(const gesture of ['click','keydown'])test(`first thread, then ordinary ${gesture} witness: production preload forwards provenance, not authority`,async()=>{
 for(const trusted of [true,false]){
  const {api,calls,gesture:fire}=offlinePreload();fire(gesture,trusted);api.reserveComposerSend(requestId);
  await api.invoke('agent.rpc',rpc('thread/start',{model,studioComposerRequestId:requestId}));
  assert.deepEqual(calls[0],rpc('thread/start',{model}),'private first-thread witness is not forwarded to main');
  const cold=add(send,{owner:undefined,used:{subscription:true}}),ready=add(send,{used:{subscription:true,uiThread:true,nativeThread:true}});
  assert(ipcAllowed('agent.rpc',calls[0],cold));assert(!ipcAllowed('agent.rpc',calls[0],ready));
  await api.invoke('agent.rpc',turn);
  assert.equal(ipcAllowed('agent.rpc',calls[1],ready),trusted);
  await api.invoke('agent.rpc',turn);
  assert(!ipcAllowed('agent.rpc',calls[2],ready),'preload witness is one use');
  if(!trusted)continue;
  let ordinary=0;
  desktopComposerRpc(calls[1],(value,context)=>{
   ordinary++;assert.deepEqual(value.params,turnParams);assert.equal(value.source,undefined);
   assert.deepEqual(context.composerSend,{request:ICE_PROMPT,requestId},'the witness has no action, resource, or submission grant');
  },()=>assert.fail('Production main did not capture the exact ordinary send'));
  assert.equal(ordinary,1);
  for(const source of [undefined,null,false,{},[],{kind:'programmatic'},{kind:'composer-send',extra:true}])
   assert.equal(ipcAllowed('agent.rpc',{...turn,source},ready),false);
  for(const patch of [{threadId:'other'},{model:'different'},{effort:'low'},{planningMode:true},{reviewMode:true},
   {studioTaskId:taskId},{studioAttachments:['file']},{input:[{type:'text',text:ICE_PROMPT+' modified'}]},
   {input:[turnParams.input[0],{type:'image',url:'file://outside'}]},{outputSchema:{}}])
   assert(!ipcAllowed('agent.rpc',{...turn,params:{...turnParams,...patch}},ready));
 }
});

test('native window evidence accepts an unreported Electron 44 preload only with the production binding, hashes and isolation',()=>{
 const mainBytes=readFileSync(new URL('../../desktop/main.mjs',import.meta.url)),preloadBytes=Buffer.from(preload);
 const identity={main:sha(mainBytes),preload:sha(preloadBytes)},configuredPreload=path.join(cwd,'desktop','preload.cjs');
 const paths={userData:profile,sessionData:path.join(profile,'session'),appData:path.join(profile,'app-data')};
 const renderer=pathToFileURL(path.join(cwd,'dist','index.html')).href;
 const preferences={contextIsolation:true,nodeIntegration:false,sandbox:true};
 const installed={paths,renderer,windowCount:1,preferences,sessionPreloads:[]};
 const evidence=overrides=>iceRendererEvidence({identity,mainBytes,preloadBytes,configuredPreload,paths,renderer,installed,...overrides});
 const omitted=evidence();
 assert.equal(omitted.preloadPathReportedByWebPreferences,null);
 assert.equal(omitted.preloadSha256,identity.preload);
 assert.equal(omitted.binding.expression,"path.join(here,'preload.cjs')");
 assert(!JSON.stringify(omitted).includes(profile));
 const withPreferences=patch=>evidence({installed:{...installed,preferences:{...preferences,...patch}}});
 assert.equal(withPreferences({preload:configuredPreload}).preloadPathReportedByWebPreferences,'desktop/preload.cjs');
 for(const patch of [{preload:path.join(cwd,'different','preload.cjs')},{preload:null},{preload:''},{preload:'preload.cjs'},
  {sandbox:false},{contextIsolation:false},{nodeIntegration:true}])assert.throws(()=>withPreferences(patch),{code:'native-preload-evidence-mismatch'});
 assert.throws(()=>evidence({installed:{...installed,sessionPreloads:[{filePath:configuredPreload}]}}),{code:'native-preload-evidence-mismatch'});
 assert.throws(()=>evidence({installed:{...installed,sessionPreloads:undefined}}),{code:'native-preload-evidence-mismatch'});
 assert.throws(()=>evidence({preloadBytes:Buffer.from('different bytes')}),{code:'native-preload-evidence-mismatch'});
 assert.throws(()=>evidence({mainBytes:Buffer.concat([mainBytes,Buffer.from('\n')])}),{code:'native-main-identity-mismatch'});
 const differentMain=Buffer.from(mainBytes.toString('utf8').replace("preload:path.join(here,'preload.cjs')","preload:path.join(here,'other.cjs')"));
 assert.throws(()=>evidence({mainBytes:differentMain,identity:{...identity,main:sha(differentMain)}}),{code:'native-preload-binding-unverified'});
 for(const patch of [{windowCount:2},{paths:{...paths,userData:path.join(cwd,'other-profile')}},{renderer:'about:blank'}])
  assert.throws(()=>evidence({installed:{...installed,...patch}}),{code:'native-window-identity-mismatch'});
});

test('native gate admits production isolation params unchanged and one turn only (no classifier, steering, replay or paid tier)',()=>{
 const isolation={cwd,config:{}},rawThread=constrainedRequest('thread/start',{model,cwd:profile,approvalPolicy:'on-request'},isolation);
 const cold=add(send,{owner:undefined,used:{uiThread:true,subscription:true}});
 assert.equal(rawThread.cwd,cwd);assert(nativeRpcAllowed('thread/start',rawThread,cold));
 assert(!nativeRpcAllowed('thread/start',{...rawThread,cwd:profile},cold));
 assert(!nativeRpcAllowed('thread/start',{...rawThread,serviceTier:'priority'},cold));
 assert(!nativeRpcAllowed('thread/start',{...rawThread,ephemeral:true,approvalPolicy:'never'},cold));
 assert(!nativeRpcAllowed('thread/start',rawThread,probe));
 const raw=constrainedRequest('turn/start',{threadId,model,effort,input:[...turnParams.input,{type:'text',text:'Ordinary product draft context'}]},isolation);
 const ready=add(send,{used:{uiTurn:true,nativeThread:true,subscription:true}}),unchanged=structuredClone(raw);
 assert(nativeRpcAllowed('turn/start',raw,ready));assert.deepEqual(raw,unchanged);
 for(const state of [probe,inspect,send,add(ready,{arm:{phase:'halt'}}),add(ready,{used:{uiTurn:true}}),
  add(ready,{owner:{...owner,disconnected:true}})])assert(!nativeRpcAllowed('turn/start',raw,state));
 for(const patch of [{threadId:'other'},{model:'other'},{effort:'low'},{cwd:profile},{serviceTierForTurn:'priority'},
  {sandboxPolicy:{type:'readOnly',networkAccess:true}},{approvalPolicy:'on-failure'},{outputSchema:{type:'object'}},
  {input:[{type:'text',text:'classify whether to submit'}]}, {input:[...raw.input,{type:'image'}]}])
  assert(!nativeRpcAllowed('turn/start',{...raw,...patch},ready));
 assert(!nativeRpcAllowed('turn/steer',raw,ready));
 assert(nativeRpcAllowed('thread/resume',constrainedRequest('thread/resume',{threadId,excludeTurns:true},isolation),inspect));
 assert(nativeRpcAllowed('thread/items/list',{threadId,turnId,limit:10},inspect));
 assert(!nativeRpcAllowed('thread/read',{threadId:'other'},inspect));
 assert(nativeRpcAllowed('account/read',{refreshToken:false},probe));
 assert(!nativeRpcAllowed('account/read',{refreshToken:true},probe));
 for(const state of [probe,inspect]){
  assert(nativeRpcAllowed('account/login/start',{type:'chatgptAuthTokens'},state),'product-only handoff, no interactive login');
  for(const type of ['chatgpt','chatgptDeviceCode','apiKey'])assert(!nativeRpcAllowed('account/login/start',{type},state));
  assert(!nativeRpcAllowed('account/logout',{},state));
 }
});

test('process guard preserves only isolated product Codex transport and bounded discovery',()=>{
 const file=process.platform==='win32'?'codex.exe':'codex';
 const env='CODEX_HOME='+path.join(profile,'provider-contexts','codex','subscription-home');
 const isolatedCwd=path.join(profile,'provider-contexts','codex','context-1','workspace');
 const spec=(args,overrides={})=>({file,cwd:isolatedCwd,args:[file,...args],envPairs:[env],...overrides});
 assert(codexProcessAllowed(spec(['--version'],{cwd:undefined}),profile,'connect'));
 for(const args of [['features','list'],['mcp','list','--json'],['debug','models','--bundled'],
  ['app-server','--listen','stdio://','-c','web_search="live"','-c','features.shell_tool=false']])assert(codexProcessAllowed(spec(args),profile,'reopen'));
 for(const args of [['exec','only a classifier'],['login'],['app-server','--listen','ws://127.0.0.1:4000'],
  ['app-server','--listen','stdio://','--profile','ambient'],['mcp','list','--json','extra']])assert(!codexProcessAllowed(spec(args),profile,'send'));
 const args=['app-server','--listen','stdio://'];
 assert(!codexProcessAllowed(spec(args,{cwd}),profile,'connect'));
 assert(!codexProcessAllowed(spec(args,{envPairs:[]}),profile,'connect'));
 assert(!codexProcessAllowed(spec(args,{file:'ssh.exe',args:['ssh.exe',...args]}),profile,'connect'));
 assert(!codexProcessAllowed(spec(args),profile,'halt'));
});

test('authenticated MCP permits local guidance and one first save, never files, terminal, compute, jobs or extra approvals',()=>{
 const scope={provider,threadId,sessionId:'owned-session'},active=add(send,{owner:{threadId,turnId},scope,bundledRoutes:localGuidanceRoutes()});
 const call=(name,args={})=>({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
 assert(mcpAllowed({jsonrpc:'2.0',id:1,method:'tools/list'},probe));
 const save=call(workflowDraftToolName);
 assert(mcpAllowed(save,active));assert(!mcpAllowed(save,probe));assert(!mcpAllowed(save,inspect));
 for(const patch of [{owner},{owner:{threadId,turnId,completed:true}},{owner:{threadId,turnId,pendingRequest:1}},
  {owner:{threadId,turnId,rerouted:true}},{owner:{threadId,turnId,disconnected:true}},{owner:{threadId}},
  {scope:{...scope,isSubagent:true}},{scope:{...scope,threadId:'wrong'}},
  {scope:{...scope,taskId}},{scope:{provider,threadId}},{used:{nativeTurn:true,saveInFlight:true}}])assert(!mcpAllowed(save,add(active,patch)));
 for(const body of [call('scientific_skill_catalog'),call('lookup_user_interface_guide',{query:'流程图'}),call('search_software_docs',{sources:'bundled'}),
  call('inspect_workflow_presets',{}),call('inspect_workflow_presets',{engine:'gpumd.md'}),
  call('read_scientific_skill',{function_id:'workflow.roadmap'}),call('read_scientific_skill',{function_id:'workflow.roadmap',document_id:'studio-workflow-roadmap/SKILL.md'}),
  call('read_scientific_skill',{function_id:'md.gpumd',document_id:'studio-md-workflow/references/gpumd.json'})])
  assert(mcpAllowed(body,active));
 for(const body of [call('search_software_docs',{sources:'public'}),call('read_scientific_skill',{function_id:'workflow.roadmap',document_id:'../../auth.json'}),
  call('read_scientific_skill',{function_id:'selected.managed'}),...['edit_workflow_preset','reset_workflow_preset','present_task','submit_calculation_workflow','submit_compute_run','submit_run',
  'read_queue_billing','acquire_compute_resource','write_shared_terminal','read_project_input','read_run_input','list_desktop_files','delegate_subagent',
  'review_conversation_title','read_software_docs','approve_operation'].map(name=>call(name))])assert(!mcpAllowed(body,active),body.params.name);
});

test('first save and turn manifest require correlated genuine receipt fields; no text claim or wrong owner qualifies',()=>{
 const v={status:'draft',kind:'task-parameters',id:taskId,task_id:taskId,parameter_revision:1,has_roadmap:true};
 const response=(value,isError=false)=>({isError,content:[{type:'text',text:JSON.stringify(value)}]});
 assert.deepEqual(firstSaveReceipt(response(v)),v);
 for(const r of [response(v,true),response({...v,status:'existing'}),response({...v,task_id:'other'}),response({...v,parameter_revision:'1'}),
  response({message:'saved'}),response({...v,has_roadmap:'yes'}),response({...v,parameter_revision:0}),null])assert(!firstSaveReceipt(r));
 const thread=sha(threadId),turn=sha(turnId),completed={thread,turn,status:'completed'};
 const dispatch={event:'tool-dispatch',name:workflowDraftToolName,thread,turn,sequence:1};
 const save={...dispatch,event:'first-save',task:sha(taskId),revision:1};
 assert.equal(correlateFirstSave([dispatch,save],completed),save);
 assert.equal(correlateFirstSave([dispatch,save],{...completed,hasError:true}),null);
 assert.equal(correlateFirstSave([dispatch,save],{...completed,status:'interrupted'}),null);
 for(const entries of [[save],[dispatch,save,save],[dispatch,{...save,turn:'wrong'}],[dispatch,{...save,sequence:2}],
  [{...dispatch,name:'present_task'},{...save,name:'present_task'}]])assert.equal(correlateFirstSave(entries,completed),null);
 const conversation={provider,id:'codex:'+threadId,threadId,taskId},task={provider,id:taskId,threadId,workflowVersion:2,conversationDraft:true};
 assert.deepEqual(ownerFromProduction({conversation,task},save),{taskId,threadId});
 assert.equal(ownerFromProduction({conversation,task:{...task,threadId:'other'}},save),null);
 const inputs=[{kind:'text',bytes:Buffer.byteLength(ICE_PROMPT),sha256:sha(ICE_PROMPT)}];
 const row={provider,threadId,turnId,requestId,adapter:'codex',delivery:'acknowledged',createdAt:1,inputs};
 assert.deepEqual(summarizeInputManifest(row,completed,sha(requestId)),{delivery:'acknowledged',adapter:'codex',at:'1970-01-01T00:00:00.001Z',inputs});
 for(const patch of [{adapter:'proxy'},{turnId:'other'},{requestId:'other'},{delivery:'unconfirmed'},{workflow:{taskId}},
  {resources:[{id:'remote'}]},{inputs:[...inputs,{kind:'image'}]}])assert.equal(summarizeInputManifest({...row,...patch},completed,sha(requestId)),null);
});

function savedFixture(){
 // Synthetic data tests *receipt projection*, never presented as model or scientific evidence.
 const low='low',high='high',key=id=>id+'.temperature_K',bind=(port,resource)=>({port,resource});
 const sweeps=[low,high].map(id=>({id,tool:'gpumd.md',label:id,parameter_field:id,
  inputs:[bind('coexistence','interface')],outputs:[bind('trend',id+'-trend')]}));
 const roadmap={schema_version:1,resources:['potential','interface','low-trend','high-trend','bracket'].map(id=>({id,label:id})),
  inputs:['potential'],outputs:['bracket'],steps:[{id:'build',tool:'structure.build',label:'Phase preparation',
   inputs:[bind('model','potential')],outputs:[bind('structure','interface')]},...sweeps,
   {id:'bracket',tool:'analysis.custom',label:'Compare trends',inputs:[bind('low','low-trend'),bind('high','high-trend')],outputs:[bind('report','bracket')]}],
  display_groups:[{id:'temperature-sweep',label:'Temperature sweep',members:[low,high],primary:[low,high].map(step_id=>({
   kind:'field',step_id,field:key(step_id),label:'Temperature'}))}]};
 const steps=sweeps.map(({id,tool})=>({id,tool,title:id,fields:[{key:key(id),label:'Temperature',unit:'K',type:'number',required:true}]}));
 return {id:taskId,provider,threadId,workflowVersion:2,conversationDraft:true,workspaceChoice:'pending',
  request:ICE_PROMPT,parameterRevision:1,roadmap,steps,parameters:{low:{temperature_K:270},high:{temperature_K:275}}};
}

test('saved graph summary records true dependencies, independent values and missing evidence without asserting physics',()=>{
 const task=savedFixture(),before=structuredClone(task),report=summarizeDraft(task);
 assert.deepEqual(task,before);assert.deepEqual(report.missing,[]);assert.equal(report.status,'structurally-observed');
 assert.equal(report.scientificReview,'needs-human-review');
 assert.deepEqual(report.roots.map(r=>[r.resource,r.valueDeclared,r.consumers[0].step]),[['potential',false,'build']]);
 assert.deepEqual(report.edges.find(e=>e.resource==='interface'),{resource:'interface',producer:{step:'build',port:'structure'},
  consumers:[{step:'low',port:'coexistence'},{step:'high',port:'coexistence'}]});
 assert.deepEqual(report.outputs,[{resource:'bracket',producer:{step:'bracket',port:'report'}}]);
 assert.deepEqual(report.temperatureCandidates.map(row=>[row.step,row.value]),[['low',270],['high',275]]);
 assert.equal(report.grouping.status,'observed');
 assert.equal(candidateFor(task).group,'temperature-sweep');
 assert.equal(candidateFor(task).field,'low.temperature_K');assert.equal(candidateFor(task,{step:'high',field:'high.temperature_K'}).value,275);
 assert.equal(candidateFor(task,{step:'low',field:'high.temperature_K'}),null);
 task.parameters.high.temperature_K=271;assert.equal(candidateFor(task).next,269);
 task.parameters.high.temperature_K=275;task.parameters.low.temperature_K=275;
 assert(summarizeDraft(task).missing.includes('multiple-independent-editable-saved-temperature-points'));
 assert.equal(candidateFor(task),null);
 task.roadmap.steps[0].outputs=[];
 assert(summarizeDraft(task).gaps.some(gap=>gap.resource==='interface'&&gap.reason==='consumed-without-producer-or-initial-input'));
 task.roadmap.steps[0].inputs[0].resource='not-declared';
 assert(summarizeDraft(task).missing.includes('valid-roadmap'));
 assert.equal(candidateFor(task),null);
});

test('ungrouped or partially grouped drafts use exact saved invocation fields without creating a group',()=>{
 const task=savedFixture();delete task.roadmap.display_groups;
 Object.assign(task.steps[1].fields[0],{key:'high.setpoint',label:'Setpoint',type:'integer'});task.parameters.high={setpoint:275};
 const before=structuredClone(task),report=summarizeDraft(task),candidate=candidateFor(task,{step:'high',field:'high.setpoint'});
 assert.deepEqual(report.missing,[]);assert.deepEqual(report.groups,[]);assert.equal(report.grouping.status,'not_applicable');
 assert.deepEqual(report.temperatureCandidates.map(({group,step,value})=>[group,step,value]),[[null,'low',270],[null,'high',275]]);
 assert.deepEqual(candidate,{group:null,step:'high',field:'high.setpoint',unit:'K',value:275,next:276,
  other:[{step:'low',key:'low.temperature_K',unit:'K',value:270}],groupSiblings:[]});
 assert.deepEqual(task,before);
 const partial=savedFixture();partial.roadmap.display_groups[0].primary.pop();
 assert.equal(summarizeDraft(partial).grouping.status,'no-suitable-temperature-group');
 assert.deepEqual(summarizeDraft(partial).missing,[]);
 assert.equal(candidateFor(partial).group,null);
});

test('single-invocation fallback requires private, declared, genuinely distinct saved temperatures',()=>{
 for(const patch of [
  task=>{task.parameters.high.temperature_K=270;},
  task=>{task.parameters.high.temperature_K='275';},
  task=>{task.steps[1].fields[0].type='text';},
  task=>{task.steps[1].fields[0].reference_only=true;},
  task=>{task.steps[1].fields[0].type='integer';task.parameters.high.temperature_K=275.1;},
  task=>{delete task.parameters.high.temperature_K;Object.assign(task.steps[1].fields[0],{default:275,default_source:'offline default'});},
  task=>{task.parameters['high.temperature_K']=275;},
  task=>{task.steps[1].tool='analysis.custom';},
  task=>{task.steps[1].id='not-in-graph';},
  task=>{delete task.roadmap.steps.find(s=>s.id==='high').parameter_field;},
  task=>{task.roadmap.steps.find(s=>s.id==='build').parameter_field='high';},
  task=>{task.roadmap.resources[0].field='high.temperature_K';},
  task=>{task.steps[0].fields.push({key:'high.temperature_K',type:'number',unit:'K',label:'Shared temperature'});},
  task=>{task.roadmap.tool_group={id:'registered',version:'f'.repeat(64)};},
  task=>{task.steps[1].fields=[{key:'high.pressure',label:'Pressure',unit:'bar',type:'number'}];task.parameters.high={pressure:1};},
 ]){
  const task=savedFixture();delete task.roadmap.display_groups;patch(task);
  assert.equal(candidateFor(task),null);
  assert(summarizeDraft(task).missing.includes('multiple-independent-editable-saved-temperature-points'));
 }
 const task=savedFixture();
 task.steps[0].fields.push({key:'low.pressure',label:'Pressure',unit:'bar',type:'number'});task.parameters.low.pressure=1;
 assert.equal(candidateFor(task,{step:'low',field:'low.pressure'}),null,'an explicit locator does not authorize a non-temperature edit');
});

test('round-trip proof refuses a restored T or any change to a sibling, unrelated parameter, request or graph edge',()=>{
 const before=savedFixture();
 before.parameters.low.pressure=1;before.manualEdits={'high.temperature_K':1};
 const candidate=candidateFor(before),final=structuredClone(before);
 final.parameterRevision++;
 final.parameters.low.temperature_K=candidate.next;
 final.manualEdits[candidate.field]=final.parameterRevision;
 assert.deepEqual(assertPersistedTemperatureEdit(before,final,structuredClone(final),candidate),{
  before:270,final:271,afterRestart:271,revisions:{before:1,final:2,afterRestart:2},otherParametersUnchanged:true,roadmapUnchanged:true,
 });
 assert.throws(()=>assertPersistedTemperatureEdit(before,final,final,{...candidate,next:candidate.value}),/must differ/);
 for(const corrupt of [
  task=>{task.parameters.low.temperature_K=candidate.value;},
  task=>{task.parameters.high.temperature_K++;},
  task=>{task.parameters.low.pressure++;},
  task=>{task.roadmap.steps.find(step=>step.id==='high').inputs[0].resource='potential';},
  task=>{task.roadmap.steps.find(step=>step.id==='bracket').depends_on=['high'];},
  task=>{task.manualEdits['high.temperature_K']++;},
  task=>{task.request+=' changed';},
  task=>{task.threadId='other-thread';},
  task=>{task.artifacts=[{kind:'run',id:'unexpected-job'}];},
 ]){
  const invalid=structuredClone(final);corrupt(invalid);
  assert.throws(()=>assertPersistedTemperatureEdit(before,invalid,final,candidate));
  assert.throws(()=>assertPersistedTemperatureEdit(before,final,invalid,candidate));
 }
});
