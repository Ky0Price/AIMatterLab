// Shared harness for isolated renderer regressions.
import {browserFixtureScript} from './browser-fixture.mjs';
import {loadPlaywright} from './playwright.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {startFixtureServer} from './renderer-fixture-server.mjs';

export async function withFirstRendererError(page,run){
 let reject,firstError;
 const failure=new Promise((_,fail)=>{reject=fail;});
 const onError=error=>{if(!firstError){firstError=error;reject(error);}};
 page.on('pageerror',onError);
 try{
  const result=await Promise.race([failure,Promise.resolve().then(run)]);
  if(firstError)throw firstError;
  return result;
 }catch(error){throw firstError??error;}
 finally{page.off('pageerror',onError);}
}

export async function rendererRegression({out,scope,workspace=false}){
 const {chromium}=await loadPlaywright({explainMissing:true});
 await fs.mkdir(out,{recursive:true});
 await fs.writeFile(path.join(out,'harness.html'),`<html><body><div id="root"></div><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';import '/frontend/app/style.css';import '/frontend/features/workflows/task-flow.css';import {ConfirmProvider} from '/frontend/ui/ConfirmDialog.tsx';import {ToastProvider} from '/frontend/ui/Toast.tsx';
window.React=React;
const root=createRoot(document.getElementById('root'));
window.renderWithProviders=view=>root.render(React.createElement(ToastProvider,null,React.createElement(ConfirmProvider,null,view)));
window.testRoot={render:window.renderWithProviders,unmount:()=>root.unmount()};
const components={
 App:'/frontend/app/App.tsx',
 AgentTaskPage:'/frontend/features/workflows/AgentTaskPage.tsx',
 RunDetail:'/frontend/features/runs/RunDetail.tsx'
};
window.renderTest=async(name,props={})=>{
 const module=await import(/* @vite-ignore */ components[name]);
 const view=React.createElement(module.default||module[name],props);
 if(name==='App')root.render(view);else window.renderWithProviders(view);
};
</script></body></html>`);
 const harnessPath=path.join(out,'harness.html');
 const {server,base}=await startFixtureServer({cacheDir:path.join(out,'vite-cache'),optimizeDeps:{entries:[harnessPath]},
  server:{watch:{ignored:()=>true},hmr:false}});
 const route=path.relative(process.cwd(),harnessPath).split(path.sep).map(encodeURIComponent).join('/');
 const url=base+'/'+route;
 const browser=await chromium.launch({channel:process.env.STUDIO_BROWSER_CHANNEL||'msedge',headless:true}).catch(async error=>{
  await server.close();
  throw error;
 });
 const results=[];
 async function prepareFixture(page){
  page.setDefaultTimeout(5000);await page.addInitScript({content:browserFixtureScript(String.raw`
   if(method==='scientific.skills')return {schema_version:1,functions:[{id:'md.pydyn',title:'PyDyn MD',phase:'authoring',engines:['pydyn.md'],tools:[],status:'implemented_adapter_missing_project_skill',sources:['studio'],permission:'allowed',source_status:'registered'},{id:'analysis.wtmetad',title:'WTMetaD',phase:'analysis',engines:['pygas.reweight'],tools:[],status:'implemented',sources:['pygas'],permission:(test.settings.pygasSkillProviders||[]).includes(data.provider)?'allowed':'permission_required',source_status:'registered'}],sharing:{...test.settings.scientificSkillProviders||{},pygas:test.settings.pygasSkillProviders||[]},source_scope:'Only public allowlisted skills'};
    if(method==='conversation.list')return test.conversations||[];if(workspace&&method==='conversation.groups')return test.chatGroups||[];if(method==='task.list')return test.task?[test.task]:[];
    if(workspace&&method==='conversation.createGroup'){const group={id:'group-'+test.calls.length,name:data.name};test.chatGroups=[...(test.chatGroups||[]),group];return group;}
    if(method==='conversation.remember'){test.conversation={...(test.conversation||{}),id:data.provider+':'+data.threadId,provider:data.provider,threadId:data.threadId,name:data.name,projectId:data.projectId,taskId:test.task?.id||null};return test.conversation;}
    if(method==='conversation.select'){
     if(!workspace)return test.conversations.find(value=>value.id===data.id);
     if(data.new===true){test.conversation=null;return {fresh:true};}
     const selected=test.conversations?.find(value=>value.id===data.id);
     if(!selected)throw Error('Unknown fixture conversation');
     return test.conversation=selected;
    }
    if(workspace){
     if(method==='compute.resource.status')return {schemaVersion:2,kind:null,status:'none',selectionId:null};
     if(['compute.managed.snapshot','compute.managed.refresh'].includes(method))return {resources:[],conversations:[],sources:[],notices:[]};
     if(method==='compute.sshConnection.list')return {connections:[]};
     if(method==='compute.sshService.status')return {schemaVersion:2,status:'disconnected',workflowReady:false,serviceActive:false};
     if(method==='sharedTerminal.list')return {sessions:test.terminal?[test.terminal]:[]};
     if(method==='sharedTerminal.read'||method==='sharedTerminal.resize'){
      if(data.sessionId!==test.terminal?.sessionId||data.ownerEpoch!==test.terminal?.ownerEpoch)throw Error('Unexpected fixture terminal scope');
      if(method==='sharedTerminal.resize')return {accepted:true};
      test.terminalReads=(test.terminalReads||0)+1;
      return {...test.terminal,output:data.cursor?'':'FIXTURE TERMINAL > ',cursor:1,dropped:false};
     }
    }
    if(method==='task.edit'&&test.deferEdit)return new Promise(resolve=>test.finishEdit=()=>resolve({...test.task,parameters:{...test.task.parameters,...data.changes}}));
    if(workspace&&method==='task.pygas.importAsset'&&test.pickedFile)return {taskId:data.taskId,cancelled:false,asset:{path:test.pickedFile}};
    if(!workspace&&method==='worker.connect'){
     test.events.forEach(fn=>fn({method:'studio/workerConnected'}));return {};
    }
    if(workspace&&['worker.status','worker.restore'].includes(method))return {...data,checkedAt:1,...test.connected
     ?{status:'connected',sourceId:test.sourceId,serviceVersion:'current'}:{status:'disconnected'}};
    if(method==='agent.account')return {account:null,requiresOpenaiAuth:true,modelAccess:'not_run'};
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {thread:{id:data.params.threadId,name:'Saved fixture',turns:[]}};
    if(method==='worker.request'){
     if(test.offline||test.failedSources?.includes(data.target))throw Error('Fixture source unavailable');
     const {target}=data;
     if(test.responses?.[target])return test.responses[target](data);
     if(target==='/api/runs')return test.runs||[test.run];
     if(target==='/api/cluster-runs')return test.cluster?[test.cluster]:[];
    }
  `,workspace)});
  await page.goto(url,{timeout:30000});
  await page.waitForFunction(()=>typeof window.renderTest==='function');
 }
 async function check(name,fn){
  if(process.env.STUDIO_FRONTEND_FILTER&&!new RegExp(process.env.STUDIO_FRONTEND_FILTER).test(name))return;
  let context,page;
  try{
   context=await browser.newContext({viewport:{width:1440,height:1000}});
   page=await context.newPage();
   await withFirstRendererError(page,async()=>{await prepareFixture(page);await fn(page);});
   results.push({name,status:'passed'});
  }catch(error){
   const failure={name,status:'failed',error:String(error?.stack||error)};
   results.push(failure);
   if(page&&!page.isClosed()){
    try{await page.screenshot({path:path.join(out,name+'.png'),fullPage:true});}
    catch(captureError){failure.screenshotError=String(captureError);}
   }
  }finally{await context?.close();}
 }
 async function finish(){
  await fs.writeFile(path.join(out,'results.json'),JSON.stringify({scope,results},null,2));
  await browser.close();
  await server.close();
 }
 function report(){
  console.log(JSON.stringify(results,null,2));
  if(results.some(result=>result.status!=='passed'))process.exitCode=1;
 }
 return {check,finish,report};
}
