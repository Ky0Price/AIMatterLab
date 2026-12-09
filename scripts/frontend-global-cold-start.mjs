// Real React + mock IPC only. Never opens the desktop or a real worker/provider.
import {startFixtureServer} from './fixtures/renderer-fixture-server.mjs';
import {loadPlaywright} from './fixtures/playwright.mjs';
import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';
const playwright=await loadPlaywright();
const root=process.cwd(),overlay=process.env.STUDIO_GLOBAL_SOURCE_ROOT?path.resolve(process.env.STUDIO_GLOBAL_SOURCE_ROOT):null,out=path.resolve(process.env.STUDIO_GLOBAL_OUTPUT||'validation/local/frontend-global-cold-start');await fs.mkdir(out,{recursive:true});
await fs.writeFile(path.join(out,'harness.html'),'<html><body><div id="root"></div><script type="module">import React from "react";import {createRoot} from "react-dom/client";import App from "/frontend/app/App.tsx";window.mount=()=>{window.root=createRoot(document.getElementById("root"));window.root.render(React.createElement(App));};window.unmount=()=>window.root.unmount();</script></body></html>');
const {server,base}=await startFixtureServer({configFile:false,root,cacheDir:path.join(out,'vite-cache'),plugins:overlay?[{name:'reviewed-source-overlay',enforce:'pre',async load(id){const relative=path.relative(root,id.split('?')[0]);if(!relative.startsWith('..')&&['frontend/app/App.tsx','frontend/api/studio.ts','frontend/api/worker.ts','frontend/ui/presentation/engines.ts','frontend/ui/presentation/paths.ts','frontend/ui/i18n.ts'].includes(relative.replaceAll('\\','/')))return fs.readFile(path.join(overlay,relative),'utf8');}}]:[],optimizeDeps:{entries:[path.join(out,'harness.html')],include:['react','react-dom/client','lucide-react']},server:{watch:{ignored:['**/.studio/**','**/.config/**','**/validation/**','**/release/**']}}});
let browser;try{browser=await playwright.chromium.launch({channel:process.env.STUDIO_BROWSER_CHANNEL||'msedge',headless:true});}catch(error){await server.close();throw error;}
const appVersion=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8')).version;
const results=[];
async function fixture(options={}){
 const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();
 await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());page.setDefaultTimeout(5000);page.on('pageerror',e=>console.error('Synthetic React page error',String(e)));
 await page.addInitScript(({cfg,appVersion})=>{
  const settings={distribution:'Fixture Ubuntu',workerRoot:'~/fixture',workerPort:8767,codexPath:'codex',cwd:'/fixture',skillRoots:[],theme:'dark',language:cfg.language||'zh-CN',agentProvider:'codex'};
  const project={id:'formal-project',name:'First unrelated formal project',policy:{engines:['pydyn.md'],gpus:[0],environments:['registered-env'],max_seconds:60,max_concurrent:1,input_roots:['/fixture']}};
  const run={id:'old-completed-run',name:'Original completed run',status:'succeeded',engine:'pydyn.md',project_id:project.id,environment_id:'registered-env',gpu:0,max_seconds:60,directory:'/fixture/run',validation:{status:'passed'},inputs:{'run.py':'/fixture/run.py'},command:[],parameters:{temperature:310},created_at:1,updated_at:1};
  const conversation={id:'codex:saved-owner',provider:'codex',threadId:'saved-owner',name:'Saved owner',projectId:project.id,taskId:cfg.owner==='task'||cfg.switchToTask?'saved-task':null};
  const task={id:'saved-task',provider:'codex',threadId:'saved-owner',name:'Original saved task',projectId:project.id,workflowVersion:2,parameterRevision:3,parameters:{engine:'pydyn.md',temperature:310},steps:[],artifacts:[],missingFields:[],review:{status:'not_run'},updatedAt:1,...conversation.taskId?{deployment:{workerBinding:{kind:'wsl',distribution:'Historical Ubuntu',root:'/fixture/history'}}}:{}};
  const profile={id:'fixture-ssh',version:7,kind:'ssh',name:'Saved SSH fixture',host:'ssh.fixture.invalid',username:'fixture',port:22,mode:'interactive',ssh_client:'ssh.exe'};
  const identity={sourceKind:'ssh',profileId:profile.id,profileVersion:profile.version,connectionId:'fixture-connection',sourceId:'a'.repeat(64),...cfg.serviceVersion==='missing'?{}:{serviceVersion:cfg.serviceVersion??'current'}};
  const test=window.__test={trace:[],events:[],bridgeReady:false,runsReads:0};
  test.publishSsh=()=>{test.bridgeReady=true;test.events.forEach(fn=>fn({method:'studio/workerConnected',params:{}}));};
  localStorage.setItem('studio.section','task:'+run.id);if(cfg.owner)localStorage.setItem('studio.conversation',conversation.id);else localStorage.removeItem('studio.conversation');
  window.studio={onEvent:fn=>{test.events.push(fn);return()=>{test.events=test.events.filter(f=>f!==fn);};},invoke:async(method,data)=>{
   test.trace.push({method,data,ready:test.bridgeReady});
   if(method==='diagnostics.frontendError')return {reference:appVersion+'@'+data.edgeId,recorded:true};
   if(method==='compute.managed.snapshot')return {resources:[],conversations:[],sources:[],notices:[]};
   if(method==='state')return {settings,threads:[],ssh:[]};
   if(method==='conversation.list')return cfg.owner||cfg.switchToTask?[conversation]:[];if(method==='conversation.select')return conversation;if(method==='conversation.groups'||method==='workflow.list')return [];
   if(method==='task.list')return conversation.taskId?[task]:[];
   if(method==='worker.status')return {status:test.bridgeReady?'connected':'disconnected',checkedAt:1,...identity};
   if(method==='worker.restore'){
    if(data.scope==='global')return new Promise(resolve=>{test.releaseRestore=(status,reason)=>{if(status==='connected')test.bridgeReady=true;resolve({status,reason,scope:'global',checkedAt:2,...identity});};});
    return {...data,status:'disconnected',reason:data.taskId?'local_compute_retired':'project_missing',checkedAt:2};
   }
   if(method==='compute.resource.status')return {schemaVersion:2,selectionId:null,kind:null,status:'none'};
   if(method==='compute.profiles.list')return {profiles:[profile,{id:'retired-local',version:1,kind:'wsl',name:'Retired local service',distribution:'Historical Ubuntu',root:'/fixture/history',port:8767}],defaults:{ssh_client:'ssh.exe'}};
   if(method==='compute.profiles.read'&&data.id===profile.id&&data.version===profile.version)return profile;
   if(['compute.sshConnection.list','sharedTerminal.list'].includes(method))return {connections:[],sessions:[]};
   if(method==='diagnostics.performance')return {};
   if(method==='agent.connect')return {tools:{status:'ready',count:1}};if(method==='agent.tools')return {status:'ready',count:1};if(method==='agent.account')return {account:{type:'chatgpt'}};
   if(method==='agent.rpc'){if(data.method==='model/list')return {data:[{model:'fixture-model',isDefault:true,supportedReasoningEfforts:[]}]};if(['thread/read','thread/resume'].includes(data.method))return {thread:{id:conversation.threadId,turns:[]},model:'fixture-model'};throw Error('Forbidden synthetic model operation '+data.method);}
   if(method==='conversation.remember')return {...conversation,projectId:data.projectId};
   if(method==='scientific.skills')return {schema_version:1,functions:[],sharing:{}};if(method==='skills.catalog'||method==='ssh.existing')return [];
   if(method==='worker.request'){
    if(!test.bridgeReady)throw Error('Premature synthetic worker read');const target=data.target;
    if(target==='/api/projects')return [project,{...project,id:'second-project',name:'Second unrelated project'}];
    if(target==='/api/environments')return [{id:'registered-env',name:'Registered environment',executables:{python:'/fixture/python'}}];
    if(target==='/api/runs'){test.runsReads++;if(test.holdRuns)return new Promise(resolve=>{test.releaseRuns=value=>resolve(value);});if(test.failRuns)throw Error('Synthetic read failure');return cfg.emptyRuns?[]:[run];}
    if(['/api/assets','/api/gpu','/api/cluster-runs','/api/clusters','/api/environments/drafts'].includes(target))return [];
    if(target==='/api/compute/readiness')return {environments:[],clusters:[]};if(target==='/api/runtime-guide')return {status:'not_run',environment_id:data.data.environment_id,engine:data.data.engine};
    if(target==='/api/run/log')return {offset:0,text:'Original saved log; no new execution'};
    throw Error('Forbidden synthetic worker operation '+data.method+' '+target);
   }
   throw Error('Unexpected synthetic IPC '+method);
  }};
 },{cfg:options,appVersion});
 await page.goto(base+'/'+path.relative(root,path.join(out,'harness.html')).replaceAll('\\','/'),{timeout:30000});await page.waitForFunction(()=>window.mount);await page.evaluate(()=>window.mount());await page.waitForTimeout(80);return{page,context};
}
function safe(calls){
 const blocked=new Set(['worker.connect','compute.setup','compute.sshConnection.open','compute.sshService.connect','sharedTerminal.open','task.create','task.deployment.prepare','task.execute','task.authoring.bindWorker']);
 assert.deepEqual(calls.filter(row=>blocked.has(row.method)||row.method.startsWith('compute.connection.')),[]);
 assert(calls.filter(row=>row.method==='conversation.remember').every(({data})=>data.provider==='codex'&&data.threadId==='saved-owner'&&data.projectId==='formal-project'),'resume may remember only the selected owner and its saved project');
 assert(!calls.some(row=>row.method==='agent.rpc'&&['turn/start','thread/start'].includes(row.data?.method)));
 assert(!calls.some(row=>row.method==='worker.request'&&(!row.ready||row.data.method!=='GET'&&row.data.target!=='/api/run/log')));
}
const trace=page=>page.evaluate(()=>window.__test.trace),record=page=>page.getByTestId('run-record-unavailable'),status=page=>page.getByTestId('current-compute-resource-status');
const waitRestore=page=>page.waitForFunction(()=>typeof window.__test.releaseRestore==='function');
const settle=(page,outcome='connected',reason)=>page.evaluate(([outcome,reason])=>window.__test.releaseRestore(outcome,reason),[outcome,reason]);
const afterPaint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const readCalls=calls=>calls.filter(row=>row.method==='worker.request');
async function check(name,fn,options={}){if(process.env.STUDIO_GLOBAL_TEST_FILTER&&!new RegExp(process.env.STUDIO_GLOBAL_TEST_FILTER).test(name))return;let f;try{f=await fixture(options);await fn(f.page);const calls=await trace(f.page);safe(calls);results.push({name,status:'passed',trace:calls});}catch(error){results.push({name,status:'failed',error:String(error),trace:f?await trace(f.page):[]});if(f)await f.page.screenshot({path:path.join(out,name+'.png'),fullPage:true});}finally{await f?.context.close();}}
try{
 for(const version of ['current','different','unconfirmed','missing','invalid'])await check('ssh-version-'+version+'-leaves-original-route-readable-without-update',async p=>{
  await waitRestore(p);await settle(p);await p.getByRole('heading',{name:'Original completed run',exact:true}).waitFor();
  const notice=p.getByTestId('worker-service-version');
  if(version==='current')assert.equal(await notice.count(),0);
  else{assert.equal(await notice.getAttribute('data-version'),version==='different'?'different':'unconfirmed');assert.equal(await notice.getAttribute('open'),null);await notice.locator('summary').click();const guidance=await notice.innerText();assert.match(guidance,/历史记录可继续读取/);assert.match(guidance,/原 SSH 连接/);assert.match(guidance,/兼容更新会接管已有作业/);assert.doesNotMatch(guidance,/本地 WSL|\/runtimes\/|token|8767/);}
  assert.doesNotMatch(await p.locator('.title-path').innerText(),/First unrelated|Second unrelated/);
  assert.equal(await p.evaluate(()=>localStorage.getItem('studio.conversation')),null);
  assert.deepEqual((await trace(p)).filter(c=>c.method==='worker.restore').map(c=>c.data),[{scope:'global'}]);
 },{serviceVersion:version});
 for(const [outcome,reason] of [['unknown',undefined],['disconnected','explicit_binding_missing'],['disconnected','local_compute_retired']])await check('global-'+(reason||outcome)+'-preserves-unconfirmed-route-without-reads',async p=>{
  await waitRestore(p);await record(p).waitFor();assert.equal(await record(p).getAttribute('data-observed'),'unconfirmed');
  await settle(p,outcome,reason);await afterPaint(p);
  assert.equal(await record(p).getAttribute('data-observed'),'unconfirmed');assert.equal(await p.getByText('找不到该页面',{exact:true}).count(),0);
  assert.equal(await p.evaluate(()=>localStorage.getItem('studio.section')),'task:old-completed-run');
  assert.deepEqual(readCalls(await trace(p)),[]);
  if(reason==='local_compute_retired'){
   assert.match(await status(p).innerText(),/本地 WSL 作业服务已移除/);
   await record(p).getByRole('button',{name:'恢复原作业服务'}).click();
   const chooser=p.getByTestId('compute-resource-manager');await chooser.getByText('Saved SSH fixture',{exact:true}).waitFor();
   assert.equal(await chooser.getByText('Retired local service',{exact:true}).count(),0);assert.equal(await chooser.getByTestId('compute-choice-local').count(),0);
   await p.keyboard.press('Escape');await chooser.waitFor({state:'detached'});assert.deepEqual(readCalls(await trace(p)),[]);
  }
 });
 await check('ssh-empty-list-does-not-claim-deletion',async p=>{
  await waitRestore(p);await settle(p);await p.waitForFunction(()=>document.querySelector('[data-testid="run-record-unavailable"]')?.dataset.observed==='current');
  assert.match(await record(p).innerText(),/当前连接未返回此记录/);assert.match(await record(p).innerText(),/不代表记录已被删除/);
 },{emptyRuns:true});
 await check('ssh-list-read-rejection-stays-unconfirmed',async p=>{
  await waitRestore(p);await p.evaluate(()=>{window.__test.failRuns=true;});await settle(p);await p.waitForFunction(()=>window.__test.runsReads>0);await afterPaint(p);assert.equal(await record(p).getAttribute('data-observed'),'unconfirmed');
 });
 for(const owner of ['chat','task'])await check('saved-'+owner+'-never-reads-through-global-fallback',async p=>{
  await p.waitForFunction(()=>window.__test.trace.some(row=>row.method==='worker.restore'));await afterPaint(p);
  const calls=await trace(p);const scoped=calls.filter(row=>row.method==='worker.restore');
  assert(scoped.length>0);assert(scoped.every(row=>owner==='task'?row.data.taskId==='saved-task':row.data.conversationId==='codex:saved-owner'));
  assert.deepEqual(readCalls(calls),[]);if(owner==='task')assert.match(await status(p).innerText(),/本地 WSL 作业服务已移除/);
 },{owner});
 await check('late-global-receipt-does-not-replace-the-selected-retired-task',async p=>{
  await waitRestore(p);await p.getByRole('button',{name:'Saved owner',exact:true}).first().click();
  await p.waitForFunction(()=>window.__test.trace.some(row=>row.method==='worker.restore'&&row.data.taskId==='saved-task'));
  await settle(p);await afterPaint(p);assert.match(await status(p).innerText(),/本地 WSL 作业服务已移除/);
  assert.equal(await p.evaluate(()=>localStorage.getItem('studio.section')),'agent-task:saved-task');assert.deepEqual(readCalls(await trace(p)),[]);
 },{switchToTask:true});
 await check('late-global-after-unmount-cannot-start-worker-reads',async p=>{
  await waitRestore(p);await p.evaluate(()=>window.unmount());await settle(p);await afterPaint(p);assert.deepEqual(readCalls(await trace(p)),[]);
 });
 await check('new-ssh-observation-must-read-before-showing-old-cached-run',async p=>{
  await waitRestore(p);await settle(p);await p.getByRole('heading',{name:'Original completed run',exact:true}).waitFor();
  await p.evaluate(()=>{window.__test.holdRuns=true;window.__test.publishSsh();});await p.waitForFunction(()=>typeof window.__test.releaseRuns==='function');
  assert.equal(await record(p).getAttribute('data-observed'),'unconfirmed');await p.evaluate(()=>window.__test.releaseRuns([]));
  await p.waitForFunction(()=>document.querySelector('[data-testid="run-record-unavailable"]')?.dataset.observed==='current');assert.equal(await p.getByRole('heading',{name:'Original completed run',exact:true}).count(),0);
 });
 await check('pending-and-empty-record-states-have-english-summaries',async p=>{
  await waitRestore(p);assert.match(await record(p).innerText(),/Run record awaiting verification/);await settle(p);
  await p.waitForFunction(()=>document.querySelector('[data-testid="run-record-unavailable"]')?.dataset.observed==='current');assert.match(await record(p).innerText(),/This connection did not return the record/);
 },{emptyRuns:true,language:'en'});
}finally{await browser.close();await server.close();await fs.writeFile(path.join(out,'results.json'),JSON.stringify({at:new Date().toISOString(),scope:'Actual React with synthetic IPC, no native or scientific claims',sourceRoot:overlay,passed:results.filter(v=>v.status==='passed').length,failed:results.filter(v=>v.status==='failed').length,results},null,2));}
console.log(JSON.stringify({passed:results.filter(v=>v.status==='passed').length,failed:results.filter(v=>v.status==='failed').length,output:out}));if(results.some(v=>v.status==='failed'))process.exitCode=1;
