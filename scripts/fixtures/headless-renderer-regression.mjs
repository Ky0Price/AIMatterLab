// Shared harness for isolated shell and RunDetail renderer regressions.
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
const {chromium}=await import('playwright').catch(async cause=>{
 const module=process.env.STUDIO_PLAYWRIGHT_MODULE||path.resolve(path.dirname(process.execPath),'../node_modules/playwright/index.mjs');
 try{return await import(pathToFileURL(module).href);}
 catch{throw Error('Playwright is required for renderer checks. Set STUDIO_PLAYWRIGHT_MODULE to its index.mjs path.',{cause});}
});

export async function rendererRegression({out,scope,workspace=false}){
 await fs.mkdir(out,{recursive:true});
 await fs.writeFile(path.join(out,'harness.html'),`<html><body><div id="root"></div><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';import '/frontend/app/style.css';import '/frontend/features/workflows/task-flow.css';import {ConfirmProvider} from '/frontend/ui/ConfirmDialog.tsx';import {ToastProvider} from '/frontend/ui/Toast.tsx';
window.React=React;window.testRoot=createRoot(document.getElementById('root'));
window.renderWithProviders=view=>window.testRoot.render(React.createElement(ToastProvider,null,React.createElement(ConfirmProvider,null,view)));
const components={
 App:'/frontend/app/App.tsx',
 AgentTaskPage:'/frontend/features/workflows/AgentTaskPage.tsx',
 RunDetail:'/frontend/features/runs/RunDetail.tsx'
};
window.renderTest=async(name,props={})=>{
 const module=await import(/* @vite-ignore */ components[name]);
 const view=React.createElement(module.default||module[name],props);
 if(name==='App')window.testRoot.render(view);else window.renderWithProviders(view);
};
</script></body></html>`);
 const harnessPath=path.join(out,'harness.html');
 const server=await createServer({cacheDir:path.join(out,'vite-cache'),optimizeDeps:{entries:[harnessPath]},
  server:{port:0,strictPort:false,host:'127.0.0.1',watch:{ignored:()=>true},hmr:false}});
 await server.listen();
 const route=path.relative(process.cwd(),harnessPath).split(path.sep).map(encodeURIComponent).join('/');
 const url=`http://127.0.0.1:${server.httpServer.address().port}/${route}`;
 const browser=await chromium.launch({channel:process.env.STUDIO_BROWSER_CHANNEL||'msedge',headless:true}).catch(async error=>{
  await server.close();
  throw error;
 });
 const results=[];
 async function fixture(){
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();
  page.setDefaultTimeout(5000);await page.addInitScript(workspace=>{
   const settings={distribution:'Ubuntu',workerRoot:'fixture',workerPort:8767,codexPath:'codex',cwd:'/fixture',skillRoots:[],theme:'dark',language:'zh-CN',agentProvider:'codex'};
   const environment={id:'env',name:'Fixture environment',executables:{python:'/fixture/python'}};
   const project={id:'project',name:'Fixture project',policy:{engines:['pydyn.md'],gpus:[0],max_seconds:3600,max_concurrent:1,input_roots:['/fixture'],environments:['env']}};
   const run={id:'run',name:'Fixture run',engine:'pydyn.md',project_id:'project',environment_id:'env',status:'draft',gpu:0,max_seconds:60,directory:'/fixture/run',validation:{status:'not_run'},created_at:1,updated_at:1,command:[],parameters:{temperature:300},inputs:{'run.py':'/fixture/run.py'}};
   const test=window.__test={settings,environment,project,run,events:[],calls:[],offline:false};
   window.studio={onEvent:fn=>{test.events.push(fn);return()=>{test.events=test.events.filter(x=>x!==fn);};},invoke:async(method,data)=>{
    test.calls.push({method,data});
    if(method==='scientific.skills')return {schema_version:1,functions:[{id:'md.pydyn',title:'PyDyn MD',phase:'authoring',engines:['pydyn.md'],tools:[],status:'implemented_adapter_missing_project_skill',sources:['studio'],permission:'allowed',source_status:'registered'},{id:'analysis.wtmetad',title:'WTMetaD',phase:'analysis',engines:['pygas.reweight'],tools:[],status:'implemented',sources:['pygas'],permission:(test.settings.pygasSkillProviders||[]).includes(data.provider)?'allowed':'permission_required',source_status:'registered'}],sharing:{...test.settings.scientificSkillProviders||{},pygas:test.settings.pygasSkillProviders||[]},source_scope:'Only public allowlisted skills'};
    if(method==='skills.catalog')return [{name:'Fixture public skill',path:'/fixture/skills/public/SKILL.md',description:'Synthetic explicitly selected public skill'}];
    if(method==='state')return {settings:test.settings,threads:[],ssh:[]};
    if(method==='conversation.list')return test.conversations||[];if(workspace&&method==='conversation.groups')return test.chatGroups||[];if(method==='task.list')return test.task?[test.task]:[];if(['workflow.list','ssh.existing'].includes(method))return [];
    if(workspace&&method==='conversation.createGroup'){const group={id:'group-'+test.calls.length,name:data.name};test.chatGroups=[...(test.chatGroups||[]),group];return group;}
    if(method==='conversation.remember'){test.conversation={...(test.conversation||{}),id:data.provider+':'+data.threadId,provider:data.provider,threadId:data.threadId,name:data.name,projectId:data.projectId,taskId:test.task?.id||null};return test.conversation;}
    if(method==='conversation.select')return test.conversations.find(value=>value.id===data.id);
    if(workspace){
     if(method==='compute.resource.status')return {schemaVersion:1,kind:'none',selectionId:null};
     if(method==='compute.sshService.status')return {schemaVersion:2,status:'disconnected',workflowReady:false,serviceActive:false};
     if(method==='sharedTerminal.open'){
      if(data.kind!=='local'||data.mode!=='interactive')throw Error('Unexpected fixture terminal target');
      test.terminal={sessionId:'fixture-terminal',name:'Fixture terminal',kind:'local',mode:'interactive',owner:'human',ownerEpoch:1,alive:true,status:'running',sequence:0};
      return test.terminal;
     }
     if(method==='sharedTerminal.list')return {sessions:test.terminal?[test.terminal]:[]};
     if(method==='sharedTerminal.read'){
      if(data.sessionId!==test.terminal?.sessionId||data.ownerEpoch!==test.terminal?.ownerEpoch)throw Error('Unexpected fixture terminal scope');
      return {...test.terminal,output:data.cursor?'':'FIXTURE TERMINAL > ',cursor:1,dropped:false};
     }
     if(method==='sharedTerminal.resize')return {accepted:true};
    }
    if(method==='task.edit'&&test.deferEdit)return new Promise(resolve=>test.finishEdit=()=>resolve({...test.task,parameters:{...test.task.parameters,...data.changes}}));
    if(method==='task.create'){if(!test.task||data.newWorkflow)test.task={id:'task-'+test.calls.length,provider:data.provider,threadId:data.threadId,parameters:{},artifacts:[],updatedAt:1};test.conversation.taskId=test.task.id;return test.task;}
    if(method==='task.pygas.read')return {taskId:data.taskId,composition:null,graph:null,assets:[],catalog:{schema_version:1,status:'passed',source:{files:{}},catalog:{cv:[],bias:[],switch:[],neighbor:[]}}};
    if(workspace&&method==='task.pygas.importAsset'&&test.pickedFile)return {taskId:data.taskId,cancelled:false,asset:{path:test.pickedFile}};
    if(method==='task.read')return test.task;
    if(method==='task.edit'){const current=structuredClone(test.task||{id:data.id,parameters:{},updatedAt:1});for(const [key,value] of Object.entries(data.changes)){const parts=key.split('.');let node=current.parameters;for(const part of parts.slice(0,-1))node=node[part]||(node[part]={});node[parts.at(-1)]=value;}current.updatedAt++;test.task=current;return current;}
    if(method==='task.execute')return {...test.run,status:'queued'};
    if(method==='settings'){test.settings={...test.settings,...data};return test.settings;}
    if(method==='worker.connect'){
     if(workspace){test.connected=true;test.workerStatus={status:'connected',checkedAt:1};}
     test.events.forEach(fn=>fn({method:'studio/workerConnected'}));return {};
    }
    if(workspace&&method==='worker.status')return test.workerStatus||{status:test.connected?'connected':'disconnected',checkedAt:1};
    if(workspace&&method==='worker.restore')return {...data,status:test.connected?'connected':'disconnected',checkedAt:1};
    if(['agent.connect','agent.tools'].includes(method))return method==='agent.tools'?{status:'ready',count:26}:{tools:{status:'ready',count:26}};
    if(['agent.disconnect','agent.login.cancel'].includes(method))return {};
    if(method==='agent.account')return {account:null,requiresOpenaiAuth:true,modelAccess:'not_run'};
    if(method==='agent.rpc'){
     if(data.method==='model/list')return {data:[{model:'fixture-model',isDefault:true,supportedReasoningEfforts:[]}]};
     if(['thread/resume','thread/read'].includes(data.method))return {thread:{id:data.params.threadId,name:'Saved fixture',turns:[]}};if(data.method==='thread/list')return {data:[]};if(data.method==='thread/start')return {thread:{id:'fixture-thread'}};
     if(data.method==='turn/start')return {turn:{id:'fixture-turn'}};return {};
    }
    if(method!=='worker.request')throw Error('Unexpected fixture IPC: '+method);
    if(test.offline||test.failedSources?.includes(data.target))throw Error('Fixture source unavailable');const {target}=data;if(test.responses?.[target])return test.responses[target](data);
    if(target==='/api/projects')return [test.project];if(target==='/api/environments')return [test.environment];
    if(target==='/api/runs')return test.runs||[test.run];if(target==='/api/cluster-runs')return test.cluster?[test.cluster]:[];if(['/api/assets','/api/gpu','/api/clusters','/api/cluster-runs'].includes(target))return [];
    if(target==='/api/run/status')return test.run;if(target==='/api/run/log')return {offset:0,text:''};
    if(target==='/api/cluster/status')return {...test.run,cluster:{scheduler:'slurm'},cluster_id:'cluster',resources:{cpus:1},snapshots:[{name:'run.py'}],script:'# fixture',scientific_validation:{status:'not_run'}};
    if(target==='/api/run/input')return {editable:true,text:'print("fixture")',sha256:'fixture'};
    throw Error('Unexpected fixture route: '+target);
   }};
  },workspace);
  await page.goto(url,{timeout:30000});
  await page.waitForFunction(()=>window.renderTest);
  return {page,context};
 }
 async function check(name,fn){
  if(process.env.STUDIO_FRONTEND_FILTER&&!new RegExp(process.env.STUDIO_FRONTEND_FILTER).test(name))return;
  const {page,context}=await fixture();
  try{
   await fn(page);
   results.push({name,status:'passed'});
  }catch(error){
   results.push({name,status:'failed',error:String(workspace?(error?.stack||error):error)});
   await page.screenshot({path:path.join(out,name+'.png'),fullPage:true});
  }finally{await context.close();}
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
