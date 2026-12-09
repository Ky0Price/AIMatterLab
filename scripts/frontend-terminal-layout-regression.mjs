// Headless actual xterm/React layout with a synthetic owned SSH session only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';
const output=path.resolve(process.env.STUDIO_TERMINAL_LAYOUT_OUTPUT||'.studio/terminal-layout-browser');
const harness=path.relative(process.cwd(),path.join(output,'index.html')).split(path.sep).join('/');
if(path.isAbsolute(harness)||harness.startsWith('../'))throw Error('Terminal evidence must stay inside the workspace');
await fs.mkdir(output,{recursive:true});
await fs.writeFile(path.join(output,'index.html'),'<!doctype html><html><head><meta charset="UTF-8"></head><body><div id="root"></div><script type="module" src="./entry.jsx"></script></body></html>');
await fs.writeFile(path.join(output,'entry.jsx'),`
import '/frontend/app/style.css';import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import SharedTerminalPanel from '/frontend/features/terminal/SharedTerminalPanel.tsx';import {ConfirmProvider} from '/frontend/ui/ConfirmDialog.tsx';import {ToastProvider} from '/frontend/ui/Toast.tsx';
const reference={kind:'ssh-terminal',profileId:'synthetic-profile',profileVersion:1};
const session={sessionId:'synthetic-session',name:'合成 SSH 会话',kind:'ssh',mode:'interactive',owner:'human',ownerEpoch:1,alive:true,status:'running',sequence:1,resource:reference,serviceActive:true,serviceStatus:'connected'};
const resource={schemaVersion:1,selectionId:'synthetic-resource',...reference,sessionId:session.sessionId,status:'selected',operator:'human',processStatus:'running',alive:true,agentReady:false,authentication:'verified',managedRuns:true,workflowReady:true};
const fixture=window.fixture={events:new Set(),errors:[],calls:[],opened:true,delayStatus:false,service:{status:'connected',phase:'ready',sessionId:session.sessionId,profileId:reference.profileId,profileVersion:1,attemptId:'synthetic-attempt',terminalAccess:'reserved',workflowReady:true,revision:1,startedAt:Date.now()-5000,updatedAt:Date.now()}};
window.studio={onEvent:callback=>{fixture.events.add(callback);return()=>fixture.events.delete(callback)},invoke:async(method,data)=>{
 fixture.calls.push({method,data});if(method==='compute.resource.status'||method==='compute.resource.activate')return resource;
 if(method==='compute.sshConnection.list')return {connections:[]};
 if(method==='compute.sshService.status'){if(fixture.delayStatus)return new Promise(resolve=>fixture.releaseStatus=()=>resolve({...fixture.service}));return {...fixture.service}}
 if(method==='sharedTerminal.list')return {sessions:[session]};if(method==='sharedTerminal.read')return {...session,output:data.cursor?'':'SYNTHETIC SSH TERMINAL OUTPUT\\r\\n',cursor:1,dropped:false};if(method==='sharedTerminal.resize')return {accepted:true};if(method==='worker.request'&&data.target==='/api/clusters')return [];throw Error('Unexpected synthetic IPC '+method);
}};
const managed=location.search==='?managed';
const master={schemaVersion:2,connectionId:'fixture-master',profileId:'managed-profile',profileVersion:2,status:'authenticated',authentication:'verified',revision:1,capabilities:{multiplex:true},terminalSessionIds:['fixture-shell-a','fixture-shell-b'],serviceIds:[]};
const shells=master.terminalSessionIds.map((sessionId,index)=>({...session,sessionId,connectionId:master.connectionId,name:sessionId,owner:index?'human':'agent',ownerEpoch:index?1:7,serviceActive:false,resource:{kind:'ssh-connection',connectionId:master.connectionId,profileId:master.profileId,profileVersion:master.profileVersion}}));
if(managed)window.studio.invoke=async(method,data)=>{
 fixture.calls.push({method,data});
 if(method==='compute.sshConnection.list')return {connections:[master]};
 if(method==='sharedTerminal.list')return {sessions:shells};
 if(method==='sharedTerminal.read'){const shell=shells.find(item=>item.sessionId===data.sessionId);return {...shell,output:data.cursor?'':shell.sessionId+' output\\r\\n',cursor:1,dropped:false};}
 if(method==='sharedTerminal.resize')return {accepted:true};
 if(method==='compute.sshService.status')return {schemaVersion:2,status:'disconnected'};
 if(method==='compute.managed.snapshot')return {resources:[],conversations:[],sources:[]};
 throw Error('Unexpected managed fixture operation '+method);
};
function Dock(){const [visible,setVisible]=useState(true);
 return <main style={{padding:16}}><h2>默认 300px SSH 终端布局检查</h2>{managed&&<button onClick={()=>setVisible(!visible)}>Toggle fixture</button>}<div id="terminal-fixture" hidden={!visible} style={{height:300,border:'1px solid #666'}}><SharedTerminalPanel visible={visible} canShare provider="codex" resourceScope="synthetic-scope" request={managed?{nonce:'retired-local',kind:'local',mode:'interactive'}:undefined} onError={error=>fixture.errors.push(String(error))}/></div></main>;
}
createRoot(document.getElementById('root')).render(<ToastProvider><ConfirmProvider><Dock/></ConfirmProvider></ToastProvider>);
`);
const server=await createServer({configFile:false,plugins:[react()],cacheDir:path.join(output,'vite-cache'),server:{host:'127.0.0.1',port:0,watch:{ignored:['**/.studio/**','**/release/**','**/validation/**']}},optimizeDeps:{entries:[path.join(output,'index.html')]}});await server.listen();
let browser,page;const checks=[],errors=[];
try{
 browser=await chromium.launch({channel:process.env.STUDIO_BROWSER_CHANNEL||'msedge',headless:true});
 page=await browser.newPage({viewport:{width:1200,height:600}});
 page.setDefaultTimeout(10000);
 page.on('pageerror',error=>errors.push(String(error)));
 const fixtureTimeout=90000;
 await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/'+harness,{waitUntil:'domcontentloaded',timeout:fixtureTimeout});
 await page.getByTestId('shared-terminal-panel').waitFor({state:'attached',timeout:fixtureTimeout});
 await page.getByRole('tab',{name:'合成 SSH 会话 · syntheti',exact:true}).click();
 await page.getByTestId('ssh-service-phase').filter({hasText:/^作业服务已就绪$/}).waitFor();
 await page.locator('.shared-terminal-host .xterm').waitFor();
 const geometry=()=>page.evaluate(()=>{const bounds=selector=>{const rect=document.querySelector(selector).getBoundingClientRect();return {top:rect.top,bottom:rect.bottom,height:rect.height}};return {panel:bounds('.shared-terminal-panel'),host:bounds('.shared-terminal-host'),toolbar:bounds('.shared-terminal-toolbar'),caption:bounds('.shared-terminal-caption'),scrollHeight:document.querySelector('.shared-terminal-panel').scrollHeight}});
 async function checkGeometry(name){const value=await geometry();assert(value.host.height>=64,JSON.stringify(value));assert(value.toolbar.top>=value.panel.top-1&&value.toolbar.bottom<=value.panel.bottom+1,JSON.stringify(value));assert(value.caption.top>=value.panel.top-1&&value.caption.bottom<=value.panel.bottom+1,JSON.stringify(value));assert(value.host.bottom<=value.panel.bottom+1,JSON.stringify(value));for(const id of ['shared-terminal-disconnect','ssh-service-refresh']){const button=page.getByTestId(id);await button.scrollIntoViewIfNeeded();const box=await button.boundingBox(),panel=await page.getByTestId('shared-terminal-panel').boundingBox();assert(box.y>=panel.y-1&&box.y+box.height<=panel.y+panel.height+1,JSON.stringify({id,box,panel}));}checks.push({name,status:'passed',geometry:value});}
 await checkGeometry('connected-SSH-300px');await page.screenshot({path:path.join(output,'01-connected-300px.png')});
 await page.evaluate(()=>{window.fixture.service={...window.fixture.service,status:'connecting',phase:'transferring_worker',workflowReady:false,revision:2,phaseStartedAt:Date.now(),progress:{kind:'transfer',completedBytes:20,totalBytes:100}};for(const callback of window.fixture.events)callback({method:'studio/sshServiceChanged',params:{}})});await page.getByTestId('ssh-service-transfer').waitFor();await page.locator('.loading-feedback__spinner').waitFor();await page.waitForTimeout(200);await checkGeometry('connecting-transfer-feedback-300px');await page.screenshot({path:path.join(output,'02-connecting-300px.png')});
 await page.evaluate(()=>window.fixture.delayStatus=true);await page.getByTestId('ssh-service-refresh').click();await page.waitForFunction(()=>typeof window.fixture.releaseStatus==='function');assert.equal(await page.getByTestId('ssh-service-refresh').isDisabled(),true);await checkGeometry('delayed-status-read-300px');await page.screenshot({path:path.join(output,'03-delayed-status-300px.png')});await page.evaluate(()=>{window.fixture.delayStatus=false;window.fixture.releaseStatus()});await page.waitForFunction(()=>!document.querySelector('[data-testid="ssh-service-refresh"]').disabled);await page.setViewportSize({width:900,height:600});await page.evaluate(()=>{window.fixture.service={...window.fixture.service,status:'unknown',terminalAccess:'unknown',revision:3,error:{code:'python_response_timeout',phase:'waiting_python',python:[3,8,0],sqlite:[3,20,1]}};for(const callback of window.fixture.events)callback({method:'studio/sshServiceChanged',params:{}})});await page.getByTestId('ssh-service-unknown').waitFor();await checkGeometry('long-diagnostics-scroll-300px');assert(await page.getByTestId('ssh-service-status').evaluate(element=>element.scrollHeight>element.clientHeight));await page.screenshot({path:path.join(output,'04-long-diagnostics-300px.png')});assert.deepEqual(await page.evaluate(()=>window.fixture.errors),[]);assert.deepEqual(errors,[]);
 await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/'+harness+'?managed');
 const managedKey=id=>JSON.stringify(['managed','fixture-master','shell',id]);
 const select=async id=>{const item=page.getByRole('tab').filter({hasText:id==='fixture-shell-a'?/Agent/:/我的终端/});await item.click();assert.equal(await item.getAttribute('data-terminal-key'),managedKey(id));await page.waitForFunction(key=>Array.from(document.querySelectorAll('[role=tab]')).some(node=>node.dataset.terminalKey===key&&node.getAttribute('aria-selected')==='true'),managedKey(id));};
 await page.getByRole('tab').first().waitFor();
 assert.equal(await page.getByRole('combobox').count(),0);
 assert.equal(await page.getByRole('button',{name:'打开本地交互终端'}).count(),0);
 await select('fixture-shell-a');
 await page.waitForFunction(()=>window.fixture.calls.some(call=>call.method==='sharedTerminal.read'&&call.data.sessionId==='fixture-shell-a'&&call.data.cursor===1));
 await page.locator('.shared-terminal-host:visible .xterm').evaluate(el=>el.dataset.retained='A');
 await select('fixture-shell-b');
 await page.waitForFunction(()=>window.fixture.calls.some(call=>call.method==='sharedTerminal.read'&&call.data.sessionId==='fixture-shell-b'));
 await select('fixture-shell-a');
 assert.equal(await page.locator('.shared-terminal-host:visible .xterm').getAttribute('data-retained'),'A');
 await page.getByRole('button',{name:'Toggle fixture'}).click();
 await page.getByRole('tablist').waitFor({state:'hidden'});
 await page.getByRole('button',{name:'Toggle fixture'}).click();
 assert.equal(await page.locator('.shared-terminal-host:visible .xterm').getAttribute('data-retained'),'A');
 const observed=await page.evaluate(()=>window.fixture);
 assert.deepEqual(observed.errors,[]);assert.deepEqual(errors,[]);
 assert.deepEqual(observed.calls.filter(call=>!['compute.sshConnection.list','compute.managed.snapshot','compute.sshService.status','sharedTerminal.list','sharedTerminal.read','sharedTerminal.resize'].includes(call.method)),[]);
 assert(observed.calls.filter(call=>call.method==='sharedTerminal.read'&&call.data.sessionId==='fixture-shell-a').every(call=>call.data.ownerEpoch===7));
 checks.push({name:'managed-SSH-A-B-A-and-visibility-preserve-history-and-ownership',status:'passed'});
}catch(error){checks.push({name:'terminal-layout-run',status:'failed',error:String(error),stack:error.stack});await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});process.exitCode=1;}finally{await browser?.close();await server.close();await fs.writeFile(path.join(output,'results.json'),JSON.stringify({mode:'headless-'+(process.env.STUDIO_BROWSER_CHANNEL||'msedge'),scope:'Existing SSH session attached through the actual SharedTerminalPanel, xterm and CSS with synthetic SSH/service IPC. No remote connection or scientific execution.',checks,errors},null,2));}
console.log(JSON.stringify({output,checks},null,2));
