import {selectFixtureConversation} from './fixtures/frontend-conversation.mjs';
// Isolated browser renderer checks. No real worker/provider/SSH or science jobs.
import {browserFixtureScript} from './fixtures/browser-fixture.mjs';
import {loadPlaywright} from './fixtures/playwright.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'vite';
import {requireLaunchContext} from './desktop-launch.mjs';
import {frontendReviewCases} from './frontend-review-cases.mjs';
import {frontendDesignCases} from './frontend-design-cases.mjs';
import {settingsNavigationCases} from './fsm/settings-navigation-cases.mjs';
import {faultChatCases} from './fsm/fault-chat-cases.mjs';
import {faultWorkCases} from './fsm/fault-work-cases.mjs';
import {faultOpsCases} from './fsm/fault-ops-cases.mjs';
import {faultTerminalCases} from './fsm/fault-terminal-cases.mjs';
import {faultSshWorkspaceCases} from './fsm/fault-ssh-workspace-cases.mjs';
import {faultSshIdentityCases} from './fsm/fault-ssh-identity-cases.mjs';
import {captureState,captureTransition,finishCaptures,registerNativeCapture} from './fsm/capture.mjs';
import {shellFsmCases} from './fsm/shell-cases.mjs';
import {sidebarFsmCases} from './fsm/sidebar-cases.mjs';
import {captureTaskViews} from './fsm/task-view-observations.mjs';
import {frontendAppearanceCases} from './frontend-appearance-cases.mjs';
import {frontendClusterOnboardingCases} from './frontend-cluster-onboarding-cases.mjs';
import {frontendVisualizationExperienceCases} from './frontend-visualization-experience-cases.mjs';
import {frontendPygasConnectionCases} from './frontend-pygas-connection-cases.mjs';
import {frontendSettingsExperienceCases} from './frontend-settings-experience-cases.mjs';
import {frontendCustomFsmCases} from './frontend-custom-fsm-cases.mjs';
import {customFsmRouteCases} from './fsm/custom-fsm-route-cases.mjs';
import {skillLibraryCases} from './fsm/skill-library-cases.mjs';
import {frontendModelProviderCases} from './frontend-model-provider-cases.mjs';
import {frontendNoticeSeverityCases} from './frontend-notice-severity-cases.mjs';
import {frontendChatExperienceCases} from './frontend-chat-experience-cases.mjs';
import {frontendWorkspaceFlowCases} from './frontend-workspace-flow-cases.mjs';
import {frontendConversationHistoryCases} from './frontend-conversation-history-cases.mjs';
import {frontendChatFileCases} from './frontend-chat-file-cases.mjs';
import {frontendConversationActivityCases} from './frontend-conversation-activity-cases.mjs';
import {frontendChatEvidenceCases} from './frontend-chat-evidence-cases.mjs';
import {frontendWorkflowExperienceCases} from './frontend-workflow-experience-cases.mjs';
import {frontendInvocationEditorCases} from './frontend-invocation-editor-cases.mjs';
import {frontendRoadmapHistorySourceCases} from './frontend-roadmap-history-source-cases.mjs';
import {frontendIndependentScienceCases} from './frontend-independent-science-cases.mjs';
import {frontendLayoutExperienceCases} from './frontend-layout-experience-cases.mjs';
import {nativeWindowCases} from './fsm/native-window-cases.mjs';
import {frontendJobsExperienceCases} from './frontend-jobs-experience-cases.mjs';
import {frontendPlanExperienceCases} from './frontend-plan-experience-cases.mjs';
import {frontendUiFollowupCases} from './frontend-ui-followup-cases.mjs';
import {frontendTerminalRecoveryCases} from './frontend-terminal-recovery-cases.mjs';
import {frontendContinuousWorkCases} from './frontend-continuous-work-cases.mjs';
import {frontendSshReloginCases} from './frontend-ssh-relogin-cases.mjs';
import {frontendSelectedServiceRecordCases} from './frontend-selected-service-record-cases.mjs';
import {frontendDshHistoryCases} from './frontend-dsh-history-cases.mjs';
import {frontendManagedToolCases} from './frontend-managed-tool-cases.mjs';
import {frontendTerminalReadObservationCases} from './frontend-terminal-read-observation-cases.mjs';
import {frontendClusterObservationCases} from './frontend-cluster-observation-cases.mjs';
import {frontendClusterEnvironmentCases} from './frontend-cluster-environment-cases.mjs';
import {frontendWorkerUpgradeCases} from './frontend-worker-upgrade-cases.mjs';
import {workspaceMigrationCases} from './frontend-resource-console-cases.mjs';
import {frontendOriginalWorkerUpdateCases} from './frontend-original-worker-update-cases.mjs';
import {frontendCompletionCases} from './frontend-completion-cases.mjs';
const {chromium,_electron}=await loadPlaywright({explainMissing:true});
const native=process.env.STUDIO_FRONTEND_NATIVE==='1';
const nativeHidden=process.env.STUDIO_FRONTEND_NATIVE_HIDDEN==='1';
const nativeReuse=process.env.STUDIO_FRONTEND_NATIVE_REUSE==='1';
const shardSetting=process.env.STUDIO_FRONTEND_SHARD;
const shard=shardSetting?.match(/^([1-9]\d*)\/([1-9]\d*)$/);
if(shardSetting&&(!shard||Number(shard[1])>Number(shard[2])||Number(shard[2])>32))throw Error('STUDIO_FRONTEND_SHARD must be a one-based index/count, up to 32 shards');
let registeredCases=0;
if(native)requireLaunchContext();
const out=path.resolve(process.env.STUDIO_FRONTEND_OUTPUT||'validation/local/frontend-regression');
const relativeHarness=path.relative(process.cwd(),path.join(out,'harness.html'));
const harnessPath=relativeHarness.split(path.sep).join('/');
if(path.isAbsolute(relativeHarness)||harnessPath.startsWith('../'))throw Error('Frontend evidence must stay inside the workspace');
await fs.mkdir(out,{recursive:true});
const nativeUpgradeIpc=native&&process.env.STUDIO_FRONTEND_NATIVE_UPGRADE_IPC==='1';
const nativeUpgradeMethods=JSON.stringify(['compute.resource.activate','compute.sshService.reviewUpdate','compute.sshService.connect','compute.managed.reviewServiceUpdate','compute.managed.updateService',
 'compute.resourceWorkspace.preview','compute.resourceWorkspace.reviewMigration','compute.resourceWorkspace.migrate','compute.resourceWorkspace.migrationHistory']);
if(nativeUpgradeIpc)await fs.writeFile(path.join(out,'native-upgrade-preload.cjs'),`const {contextBridge,ipcRenderer}=require('electron');
const methods=new Set(${nativeUpgradeMethods});
contextBridge.exposeInMainWorld('__nativeUpgradeFixture',{invoke:(method,data)=>{
 if(!methods.has(method))throw Error('Unexpected native upgrade fixture route');
 return ipcRenderer.invoke('studio:'+method,data);
}});`);
if(native)await fs.writeFile(path.join(out,'native-main.cjs'),`const {app,BrowserWindow,ipcMain}=require('electron');
const path=require('node:path');
app.setPath('userData',process.env.STUDIO_FRONTEND_NATIVE_PROFILE);
let fixture=0;
const fixtureWindows=new Set();
const upgradeIpc=${nativeUpgradeIpc};
if(upgradeIpc)for(const method of ${nativeUpgradeMethods})ipcMain.handle('studio:'+method,(event,data)=>{
 const owner=BrowserWindow.fromWebContents(event.sender);
 if(!fixtureWindows.has(owner)||event.senderFrame!==event.sender.mainFrame)throw Error('Unexpected upgrade fixture sender');
 owner.upgradeIpcRequests.push({method,data});
 return true;
});
app.on('open-fixture',async()=>{await app.whenReady();const window=new BrowserWindow({show:process.env.STUDIO_FRONTEND_NATIVE_HIDDEN!=='1',width:1440,height:1000,useContentSize:true,title:'AIMatterLab frontend regression - isolated fixtures',webPreferences:{partition:'isolated-fixture-'+(++fixture),backgroundThrottling:false,sandbox:true,contextIsolation:true,nodeIntegration:false,...upgradeIpc&&{preload:path.join(__dirname,'native-upgrade-preload.cjs')}}});window.upgradeIpcRequests=[];fixtureWindows.add(window);window.once('closed',()=>fixtureWindows.delete(window));window.webContents.setWindowOpenHandler(()=>({action:'deny'}));window.webContents.session.setPermissionRequestHandler((_w,_p,callback)=>callback(false));window.loadURL('data:text/html,<title>AIMatterLab renderer fixture</title>');});
app.on('window-all-closed',()=>{if(process.env.STUDIO_FRONTEND_NATIVE_REUSE!=='1')app.quit();});`);
await fs.writeFile(path.join(out,'harness.html'),`<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script type="module">
import '/frontend/app/style.css';import '/frontend/features/workflows/task-flow.css';import React from 'react';import {createRoot} from 'react-dom/client';import {ConfirmProvider} from '/frontend/ui/ConfirmDialog.tsx';import {ToastProvider} from '/frontend/ui/Toast.tsx';import * as echarts from 'echarts';
window.testChart=host=>echarts.getInstanceByDom(host);
import {conversationTitle} from '/contracts/agent/conversation-title.mjs';window.titleForIntent=conversationTitle;
window.React=React;
const root=createRoot(document.getElementById('root'));
window.renderWithProviders=view=>root.render(React.createElement(ToastProvider,null,React.createElement(ConfirmProvider,null,view)));
window.testRoot={render:window.renderWithProviders,unmount:()=>root.unmount()};
window.renderTest=async(name,props={})=>{const m=await import(/* @vite-ignore */ {"main":"/frontend/app/main.tsx","App":"/frontend/app/App.tsx","Dialogs":"/frontend/ui/Dialogs.tsx","Tooltip":"/frontend/ui/Tooltip.tsx","PaneDivider":"/frontend/ui/PaneDivider.tsx","ModuleIcon":"/frontend/ui/ModuleIcon.tsx","ParameterFields":"/frontend/ui/ParameterFields.tsx","ViewBoundary":"/frontend/ui/ViewBoundary.tsx","widgets":"/frontend/ui/widgets.tsx","Agent":"/frontend/features/conversations/Agent.tsx","ConversationCommands":"/frontend/features/conversations/ConversationCommands.tsx","MessageText":"/frontend/features/conversations/MessageText.tsx","MagusResourceJobs":"/frontend/features/tools/MagusResourceJobs.tsx","ToolActivity":"/frontend/features/conversations/ToolActivity.tsx","AccountCenter":"/frontend/features/settings/AccountCenter.tsx","ProviderLogin":"/frontend/features/settings/ProviderLogin.tsx","SettingsPage":"/frontend/features/settings/SettingsPage.tsx","ComputeConnectionChooser":"/frontend/features/compute/ComputeConnectionChooser.tsx","ComputeEnvironments":"/frontend/features/compute/ComputeEnvironments.tsx","ProjectAuthorizationForm":"/frontend/features/compute/ProjectAuthorizationForm.tsx","QueueChoices":"/frontend/features/compute/QueueChoices.tsx","ClusterPage":"/frontend/features/cluster/ClusterPage.tsx","ClusterRunPage":"/frontend/features/cluster/ClusterRunPage.tsx","ClusterQueueSettings":"/frontend/features/cluster/ClusterQueueSettings.tsx","ClusterResults":"/frontend/features/cluster/ClusterResults.tsx","SshConnectionGuide":"/frontend/features/cluster/SshConnectionGuide.tsx","AgentTaskPage":"/frontend/features/workflows/AgentTaskPage.tsx","Workflows":"/frontend/features/workflows/Workflows.tsx","DeploymentPanel":"/frontend/features/workflows/DeploymentPanel.tsx","TaskStageEditor":"/frontend/features/workflows/TaskStageEditor.tsx","ConsumerArtifactPicker":"/frontend/features/workflows/ConsumerArtifactPicker.tsx","ConsumerStageEditor":"/frontend/features/workflows/ConsumerStageEditor.tsx","ConsumerTargetReview":"/frontend/features/workflows/ConsumerTargetReview.tsx","RoadmapExecutionPanel":"/frontend/features/workflows/RoadmapExecutionPanel.tsx","LocalInputReview":"/frontend/features/workflows/LocalInputReview.tsx","WorkspacePanel":"/frontend/features/workflows/WorkspacePanel.tsx","PygasComposer":"/frontend/features/pygas/PygasComposer.tsx","PygasFrameworkControls":"/frontend/features/pygas/PygasFrameworkControls.tsx","PygasSettings":"/frontend/features/pygas/PygasSettings.tsx","PygasStructuredValue":"/frontend/features/pygas/PygasStructuredValue.tsx","PygasTaskComposer":"/frontend/features/pygas/PygasTaskComposer.tsx","CustomCvLibrary":"/frontend/features/custom-cv/CustomCvLibrary.tsx","CustomCvNumericScope":"/frontend/features/custom-cv/CustomCvNumericScope.tsx","CustomCvTaskController":"/frontend/features/custom-cv/CustomCvTaskController.tsx","CustomCvWorkbench":"/frontend/features/custom-cv/CustomCvWorkbench.tsx","JobsPage":"/frontend/features/runs/JobsPage.tsx","RunDetail":"/frontend/features/runs/RunDetail.tsx","RunReview":"/frontend/features/runs/RunReview.tsx","MaterialsProject":"/frontend/features/assets/MaterialsProject.tsx","StructureBuilder":"/frontend/features/assets/StructureBuilder.tsx","SkillsWorkbench":"/frontend/features/tools/SkillsWorkbench.tsx","DiagnosticNotice":"/frontend/features/diagnostics/DiagnosticNotice.tsx","WorkbenchImageCommand":"/frontend/features/diagnostics/WorkbenchImageCommand.tsx","SharedTerminalPanel":"/frontend/features/terminal/SharedTerminalPanel.tsx"}[name]);const view=React.createElement(m.default||m[name],props);if(name==='App')root.render(view);else window.renderWithProviders(view);};
</script></body></html>`);
// A regression session renders one revision. Watching the repository also walks
// large package stores and desktop profiles while the first window is opening.
// Opt-in trace for the divider measurement. The normal renderer and production bundle load App unchanged.
const traceAppRender={
 name:'fixture-count-app-renders',enforce:'pre',
 transform(source,id){
  if(!id.endsWith('/frontend/app/App.tsx?count-app-renders'))return;
  const entry='export function App(){';
  assert(source.includes(entry),'App render counter needs the current component entry');
  return source.replace(entry,entry+'window.__test.appRenders++;window.__test.lastAppRender=performance.now();');
 }
};
const server=await createServer({plugins:[traceAppRender],cacheDir:path.join(out,'vite-cache'),optimizeDeps:{entries:[path.resolve(out,'harness.html'),path.resolve('frontend/app/App.tsx')]},server:{port:0,strictPort:false,host:'127.0.0.1',watch:null,hmr:false}});await server.listen();
const base=`http://127.0.0.1:${server.httpServer.address().port}`;
const nativeApplications=new Set();
const nativeStartupRetries=[];
let reusableApplication;
async function launchNative(){
 const profile=await fs.mkdtemp(path.join(out,'native-profile-'));
 const application=await _electron.launch({args:[path.join(out,'native-main.cjs')],env:{...process.env,STUDIO_FRONTEND_NATIVE_PROFILE:profile},timeout:30000});
 nativeApplications.add(application);
 application.on('close',()=>{nativeApplications.delete(application);if(reusableApplication===application)reusableApplication=undefined;});
 return application;
}
async function openNativeFixture(retry=true){
 const application=nativeReuse?(reusableApplication??=await launchNative()):await launchNative();
 const close=()=>nativeReuse
  ?application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(window=>window.destroy()))
  :application.close();
 try{
  // Attach the driver before creating a renderer, even on a cold Vite startup.
  const [page]=await Promise.all([
   application.waitForEvent('window',{timeout:20000}),
   application.evaluate(async({app})=>{
    await app.whenReady();
    if(!app.emit('open-fixture'))throw Error('Native fixture launcher is not registered');
   }),
  ]);
  // Ordinary interaction cases start in the wide layout, including on small
  // virtual desktops. System-window cases must observe the real OS bounds.
  if(process.env.STUDIO_FSM_NATIVE_WINDOWS!=='1')await page.setViewportSize({width:1440,height:1000});
  return {newPage:async()=>page,close,application};
 }catch(error){
  const recoverable=retry&&/waiting for event "window"|Target page, context or browser has been closed/.test(String(error));
  if(recoverable){
   const windows=await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length).catch(()=>null);
   nativeStartupRetries.push({error:String(error),windows});
  }
  if(reusableApplication===application)reusableApplication=undefined;
  await application.close().catch(()=>{});
  if(recoverable)return openNativeFixture(false);
  throw error;
 }
}
let browser;try{browser=native?{newContext:()=>openNativeFixture(),close:async()=>{await Promise.allSettled([...nativeApplications].map(application=>application.close()));nativeApplications.clear();}}:await chromium.launch({channel:process.env.STUDIO_BROWSER_CHANNEL||'msedge',headless:true});}catch(error){await server.close();throw error;}
const results=[];
async function fixture(){
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 try{
 const page=await context.newPage();
 if(native&&nativeHidden&&process.env.STUDIO_FSM_CAPTURE==='1'){
  const windowHandle=await context.application.browserWindow(page);
  registerNativeCapture(page,async()=>Buffer.from(await windowHandle.evaluate(async window=>{
   const contents=window.webContents,options={stayAwake:true,stayHidden:true};
   await contents.capturePage(undefined,options);
   contents.invalidate();
   await new Promise(resolve=>setTimeout(resolve,100));
   return (await contents.capturePage(undefined,options)).toJPEG(73).toString('base64');
  }),'base64'),{conditionFrames:true});
 }
 const errors=[];page.on('pageerror',error=>{errors.push(String(error));console.error('Renderer error:',error.stack||String(error));});
 // Native shards share the Windows compositor. Keep the actionability wait
 // separate from scenarios that assert an explicit response-time deadline.
 page.setDefaultTimeout(native&&shard?12500:5000);await page.addInitScript({content:browserFixtureScript(String.raw`
   if(method==='scientific.skills'){
    const shared=(test.settings.pygasSkillProviders||[]).includes(data.provider);
    return {schema_version:1,functions:[
     {id:'md.pydyn',title:'PyDyn MD',phase:'authoring',engines:['pydyn.md'],tools:[],status:'implemented_adapter_missing_project_skill',sources:['studio'],permission:'allowed',source_status:'registered'},
     {id:'analysis.wtmetad',title:'WTMetaD',phase:'analysis',engines:['pygas.reweight'],tools:[],status:'implemented',sources:shared?['pygas','studio']:['studio'],permission:'allowed',source_status:'registered'},
     {id:'analysis.opes',title:'OPES',phase:'analysis',engines:['pygas.opes-reweight'],tools:[],status:'implemented',sources:['pygas','studio'],permission:shared?'allowed':'permission_required',source_status:'registered'}
    ],sharing:{...test.settings.scientificSkillProviders||{},pygas:test.settings.pygasSkillProviders||[]},source_scope:'Only public allowlisted skills'};
   }
    if(['codex.envImport.pending','compute.managed.snapshot','updates.status','conversation.activity.list'].includes(method)){
      if(data&&Object.keys(data).length)throw Error('Unexpected startup query parameters');
      if(method==='codex.envImport.pending')return null;
      if(method==='compute.managed.snapshot')return {resources:[],conversations:[],sources:[],notices:[]};
      if(method==='updates.status')return {phase:'disabled',currentVersion:'local-fixture',sequence:0};
      return [];
    }
    if(method==='conversation.groups')return test.chatGroups||[];
   if(method==='conversation.createGroup'){const group={id:'group-'+test.calls.length,name:data.name};test.chatGroups=[...(test.chatGroups||[]),group];return group;}
   if(method==='conversation.organize'){const c={...test.conversation,...data};test.conversation=c;test.events.forEach(fn=>fn({method:'studio/conversationUpdated',params:{conversation:c}}));return c;}
   if(method==='workspace.list')return {status:'ready',taskId:data.taskId,workspaces:[]};
   if(method==='frontendFsm.read')return {revision:0,baseRevision:'renderer-fixture',previousBaseRevision:null,catalog:{nodes:[],actions:[],placements:[],buttons:[],draft:null},nodes:[],edges:[],buttons:[],issues:[]};
   if(method==='task.deployment.context'){const projects=test.deploymentProjects||window.props?.projects||[test.project],environments=window.props?.environments||[test.environment],clusters=await window.studio.invoke('worker.request',{method:'GET',target:'/api/clusters'});return {taskId:data.taskId,worker:{distribution:'Ubuntu',root:'/synthetic-worker'},projects,environments,clusters};}
   if(method==='task.deployment.draft'){const current=test.task||window.props?.task;if(!current)throw Error('Synthetic task missing');const revision=current.deploymentDraft?.revision||0;if(data.expectedRevision!==revision)throw Error('Synthetic deployment conflict');test.task={...current,deploymentDraft:{revision:revision+1,config:data.value,lastMutationId:data.mutationId,workerBinding:{distribution:'Ubuntu',root:'/synthetic-worker'}}};return test.task;}
   if(method==='task.deployment.open'){const task=test.task||window.props?.task;if(!task||task.id!==data.taskId)throw Error('Synthetic workflow mismatch');return {task,conversation:{id:task.provider+':'+task.threadId,provider:task.provider||'codex',threadId:task.threadId||'fixture-thread',name:task.name,projectId:task.projectId,taskId:task.id}};}
   if(['task.list','conversation.list'].includes(method))return [];
   if(method==='conversation.remember'){test.conversation={...(test.conversation||{}),id:data.provider+':'+data.threadId,provider:data.provider,threadId:data.threadId,name:data.name||window.titleForIntent(data.intent),projectId:data.projectId,taskId:test.task?.id||null};return test.conversation;}
   if(method==='conversation.select')return test.conversation;
   if(method==='agent.queue'&&data.action==='read')return {queue:{provider:data.provider,threadId:data.threadId,revision:0,items:[],after:null,pause:null}};
   if(method==='worker.connect'){test.workerStatus={status:'connected',checkedAt:Date.now()};test.events.forEach(fn=>fn({method:'studio/workerConnected'}));return {};}
   if(method==='worker.status')return test.workerStatus||JSON.parse(localStorage.getItem('__fixture.workerStatus')||'null')||{status:'disconnected',checkedAt:1};
   if(method==='worker.restore')return {...data,status:'connected',checkedAt:1};
   if(method==='agent.account')return {account:{type:'chatgpt'},credentialStored:true,requiresOpenaiAuth:true,modelAccess:'not_run'};
   if(method==='worker.request'){
    if(test.offline)throw Error('Fixture disconnection');
    const {target}=data;
    if(test.responses?.[target])return test.responses[target](data);
    if(target==='/api/runtime-guide')return {status:'not_run',environment_id:data.data.environment_id,engine:data.data.engine};
   }
 `)});
 const coldStart=results.length===0;
 await page.goto(base+'/'+harnessPath,{timeout:coldStart?120000:30000,waitUntil:coldStart?'domcontentloaded':'load'});
 await page.waitForFunction(()=>typeof window.renderTest==='function');
 return {page,context,errors};
 }catch(error){await context.close();throw error;}
}
async function connectWorker(p){await p.evaluate(()=>window.studio.invoke('worker.connect'));}
async function revealWorkspace(p){const button=p.getByTestId('show-workspace');if(await button.count())await button.first().click();}
async function openSkills(p,{keyboard=false}={}){
 await p.locator('nav').getByTestId('navigate-home').click();
 const management=p.getByTestId('tool-directory-resources');
 await management.waitFor();
 if(await management.getAttribute('open')===null)await management.locator('summary').click();
 const entry=management.getByRole('button',{name:/技能库|Skills/});
 if(keyboard){
  await entry.focus();
  assert.equal(await entry.evaluate(node=>node===document.activeElement),true);
  await entry.press('Enter');
 }else await entry.click();
}
async function chooseLayout(p,id){const menu=p.locator('.workspace-layout-menu');if(!await menu.evaluate(node=>node.open))await menu.locator('summary').click();await p.getByTestId(id).click();}
async function openAgentOptions(p){const toggle=p.getByTestId('agent-options');if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();}
async function chooseComposerModel(page,model,effort){
 await page.getByTestId('composer-model').click();
 await page.getByTestId('composer-model-menu').locator(`button[data-model="${model}"]`).click();
 if(effort!==undefined)await page.getByTestId('composer-effort').locator(`button[data-effort="${effort}"]`).click();
 await page.waitForFunction(({model,effort})=>{
  const trigger=document.querySelector('[data-testid="composer-model"]');
  return trigger?.dataset.model===model&&(effort===undefined||trigger.dataset.effort===effort)&&trigger.getAttribute('aria-expanded')!=='true';
 },{model,effort});
}
async function check(name,fn){
 const index=registeredCases++;
 if(shard&&index%Number(shard[2])!==Number(shard[1])-1)return;
 if(process.env.STUDIO_FRONTEND_FILTER&&!new RegExp(process.env.STUDIO_FRONTEND_FILTER).test(name))return;
 let page,context;
 try{
  let errors;({page,context,errors}=await fixture());await fn(page,context);
  if(name.startsWith('design-')||name.startsWith('review-fixes-')||name.includes('experience-')||/shared-terminal-last-row|app-cold-start-three-pane-strict-mode-terminal-handoff/.test(name))assert.deepEqual(errors,[],'no uncaught renderer errors');
  let isolation;
  if(native){
   isolation=await context.application.evaluate(({BrowserWindow})=>{const preferences=BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();return {sandbox:preferences.sandbox,contextIsolation:preferences.contextIsolation,nodeIntegration:preferences.nodeIntegration};});
   assert.deepEqual(isolation,{sandbox:true,contextIsolation:true,nodeIntegration:false});
   if(nativeHidden)assert.equal(await context.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),false,'native test window remains hidden');
   assert.deepEqual(await page.evaluate(()=>({node:typeof window.require,process:typeof window.process})),{node:'undefined',process:'undefined'});
  }
  await captureTaskViews(page,name);
  await finishCaptures(page,name,native?'electron-fixture':'browser-fixture');
  results.push({name,status:'passed',...isolation?{isolation}:{}});
 }catch(error){
  const failure={name,status:'failed',error:String(error&&error.stack||error)};
  results.push(failure);
  if(page&&!page.isClosed()){
   try{await page.screenshot({path:path.join(out,name+'.png'),fullPage:true});}
   catch(captureError){failure.screenshotError=String(captureError);}
  }
 }finally{await context?.close();}
}
async function renderGatedWorkerStartup(p){
 await p.evaluate(()=>{
  const test=window.__test,original=window.studio.invoke,conversation={id:'codex:gated-startup',provider:'codex',threadId:'gated-startup',name:'Saved startup conversation',projectId:'project',taskId:'gated-startup-flow'};
  test.task={id:conversation.taskId,provider:'codex',threadId:conversation.threadId,projectId:'project',name:'Saved 310 K startup flow',workflowVersion:2,parameters:{engine:'pydyn.md',temperature:310},parameterRevision:3,steps:[],artifacts:[],missingFields:[],review:{status:'not_run'},updatedAt:1,workspaceChoice:'draft',deploymentDraft:{revision:1,workerBinding:{distribution:'Ubuntu',root:'/synthetic-worker'},config:{target:'local',projectId:'project',targetId:'env',inputSource:'local',directoryName:'saved',gpu:0,maxSeconds:60,resources:{cpus:1,gpus:1,memory_mb:1024,queue:'',account:''}}}};
  localStorage.setItem('studio.conversation',conversation.id);localStorage.setItem('studio.section','deployment:'+conversation.taskId);
  test.startupStage='settings';test.prematureWorkerReads=[];test.startupTrace=[];test.restoreCount=0;
  let stateOpen=false;const stateWaiters=[];
  test.releaseStartupState=()=>{stateOpen=true;for(const resolve of stateWaiters.splice(0))resolve({settings:test.settings});};
  window.studio.invoke=async(method,data)=>{
   test.startupTrace.push({method,target:data?.target,rpcMethod:data?.method,stage:test.startupStage});
   if(method==='state'){if(stateOpen)return {settings:test.settings};return new Promise(resolve=>stateWaiters.push(resolve));}
   if(method==='conversation.list')return [conversation];
   if(method==='conversation.select'){test.conversation=conversation;return conversation;}
   if(method==='task.list')return [test.task];
   if(method==='worker.restore'){test.restoreCount++;test.startupStage='restoring';return new Promise(resolve=>{test.releaseStartupRestore=status=>{test.startupStage=status==='connected'?'ready':'offline';resolve({status,taskId:data.taskId,checkedAt:2});};});}
   if(method==='worker.status')return {status:test.startupStage==='ready'?'connected':'disconnected',checkedAt:2};
   if(['worker.request','workspace.list','task.deployment.context'].includes(method)&&test.startupStage!=='ready'){test.prematureWorkerReads.push({method,target:data?.target,stage:test.startupStage});throw Error('Worker-dependent request arrived before verified restore');}
   if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method)){test.resumedStartupThread=data.params.threadId;return {thread:{id:data.params.threadId,turns:[]},model:'fixture-model'};}
   return original(method,data);
  };
  return window.renderTest('App');
 });
}
try{
 await frontendWorkspaceFlowCases({check,out});
 await frontendAppearanceCases({check,out});
 await frontendCompletionCases({check,connectWorker,out});
 await check('aimatterlab-brand-native-experience',async p=>{
  await p.evaluate(()=>window.renderTest('App'));
  await p.locator('.titlebar .brand strong').waitFor();
  assert.equal(await p.locator('.titlebar .brand strong').innerText(),'AIMatterLab');
  assert.equal(await p.locator('.sidebar-title .quick-search').count(),0);
  await p.screenshot({path:path.join(out,'aimatterlab-workspace.png')});
  for(const language of ['zh-CN','en']){
   await p.evaluate(async language=>{const i18n=await import('/frontend/ui/i18n.ts');i18n.setLanguage(language);return window.renderTest('SettingsPage',{settings:{...window.__test.settings,language},onChange:()=>{},onClose:()=>{},onError:error=>{throw error;}});},language);
   await p.locator('.font-preview').waitFor();assert.match(await p.locator('.font-preview').innerText(),/AIMatterLab/);
   await p.screenshot({path:path.join(out,'aimatterlab-settings-'+language+'.png')});
  }
 });
 await frontendWorkerUpgradeCases({check,out});
 await workspaceMigrationCases({check,out});
 await frontendOriginalWorkerUpdateCases({check,out});
 await frontendTerminalReadObservationCases({check,out});
 await frontendClusterObservationCases({check,out});
 await frontendClusterEnvironmentCases({check,out});
 await frontendDshHistoryCases({check,out});
 await frontendManagedToolCases({check,out});
 await frontendSelectedServiceRecordCases({check,out});
 await frontendSshReloginCases({check,out});
 await frontendContinuousWorkCases({check,out});
 await frontendUiFollowupCases({check,out});
 await frontendPlanExperienceCases({check,out});
 await check('design-button-surfaces-and-keyboard-feedback',async page=>{
  await page.setViewportSize({width:1440,height:960});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(()=>window.renderTest('App'));
  const controls=[page.locator('.workspace-layout-menu > summary'),page.getByTestId('new-conversation').filter({visible:true}).first()];
  const surface=node=>{const s=getComputedStyle(node);return [s.backgroundColor,s.backgroundImage,s.borderColor].join('|');};
  for(const theme of ['dark','light']){
   await page.evaluate(value=>{document.documentElement.dataset.theme=value;},theme);
   for(const control of controls){
    await control.waitFor();await page.mouse.move(0,0);
    const rest=await control.evaluate(surface);
    const hasSurface=await control.evaluate(node=>{const s=getComputedStyle(node);return s.backgroundImage!=='none'||s.backgroundColor!=='rgba(0, 0, 0, 0)';});
    assert.ok(hasSurface,'button or disclosure is identifiable at rest: '+rest);
    await control.hover();const hover=await control.evaluate(surface);
    await page.mouse.down();
    try{
     assert.ok(await control.evaluate(node=>node.matches(':active')),'physical press reaches the control');
     assert.notEqual(await control.evaluate(surface),hover,'press feedback without relying on motion');
     assert.notEqual(hover,rest,'hover feedback');
    }finally{await page.mouse.move(0,0);await page.mouse.up();}
    await page.keyboard.press('Tab');await control.focus();
    assert.ok(await control.evaluate(node=>node.matches(':focus-visible')&&getComputedStyle(node).outlineStyle!=='none'),'visible keyboard focus');
   }
  }
 });
 await frontendDesignCases({check,out});
 if(process.env.STUDIO_FSM_CAPTURE==='1')await settingsNavigationCases({check});
 if(process.env.STUDIO_FSM_CAPTURE==='1')await shellFsmCases({check,out});
 if(process.env.STUDIO_FSM_CAPTURE==='1')await sidebarFsmCases({check});
 await frontendReviewCases({check,out});
 await frontendClusterOnboardingCases({check,out});
 await frontendVisualizationExperienceCases({check,out});
 await frontendPygasConnectionCases({check,out});
 await frontendSettingsExperienceCases({check,out});
 await frontendCustomFsmCases({check,out});
 await customFsmRouteCases({check});
 await faultChatCases({check,out});
 await faultWorkCases({check,out});
 await faultOpsCases({check,out});
 await faultTerminalCases({check,out});
 await faultSshWorkspaceCases({check,out});
 await faultSshIdentityCases({check,out});
 await skillLibraryCases({check});
 await check('ssh-linux-client-inventory-visible-feedback-retry',async page=>{
  await page.evaluate(()=>{
   const fixture=window.__test;
   window.studio.invoke=async(method)=>{
    if(method==='compute.profiles.list')return {profiles:[],defaults:{ssh_client:'ssh.exe'}};
    if(method==='compute.profiles.inventory')return new Promise((resolve,reject)=>{fixture.finish=resolve;fixture.fail=reject;});
    throw Error('Unexpected WSL inventory action');
   };
   return window.renderTest('ComputeConnectionChooser',{onSsh(){throw Error('No login for inventory');},onClose(){}});
  });
  const chooser=page.getByTestId('compute-resource-manager');
   await chooser.getByTestId('compute-choice-ssh').click();
   assert.equal(await chooser.getByTestId('compute-choice-local').count(),0);
   await chooser.getByText('登录客户端设置',{exact:true}).click();
   await chooser.getByTestId('compute-profile-use-linux-client').click();
  const field=chooser.getByTestId('compute-profile-ssh-distribution');
  await page.getByText('正在查找已安装的 WSL 发行版',{exact:true}).waitFor();
  await field.fill('My Linux');await page.evaluate(()=>window.__test.fail(Error('Fixture timeout')));
  await page.getByRole('alert').filter({hasText:'可以手动填写'}).waitFor();
  await page.getByRole('button',{name:'重新检测'}).click();await page.evaluate(()=>window.__test.finish({distributions:['Other Linux']}));
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('#compute-ssh-distributions option')).some(option=>option.value==='Other Linux'));
  assert.equal(await field.inputValue(),'My Linux');
 });
 await frontendModelProviderCases({check,out,chooseComposerModel});
 await frontendNoticeSeverityCases({check,out});
 await frontendChatExperienceCases({check,out});
 await frontendConversationHistoryCases({check,out});
 await frontendChatFileCases({check,out});
 await frontendConversationActivityCases({check,out});
 await frontendChatEvidenceCases({check,out});
 await frontendWorkflowExperienceCases({check,out});
 await frontendInvocationEditorCases({check});
 await frontendRoadmapHistorySourceCases({check});
 await frontendLayoutExperienceCases({check,out});
 if(native&&!nativeHidden&&process.platform==='win32'&&process.env.STUDIO_FSM_NATIVE_WINDOWS==='1')await nativeWindowCases({check,out});
 await frontendJobsExperienceCases({check,out});
 await frontendIndependentScienceCases({check});
  await frontendTerminalRecoveryCases({check,out});
 await check('shared-terminal-last-row-stays-above-caption-after-resize-and-font-change',async p=>{
  await p.evaluate(async()=>{
   const {default:Panel}=await import('/frontend/features/terminal/SharedTerminalPanel.tsx');
   const session={sessionId:'geometry-terminal',name:'Geometry terminal',kind:'ssh',mode:'interactive',owner:'human',ownerEpoch:1,alive:true,status:'running',sequence:0};
   const test=window.__test,original=window.studio.invoke;test.terminalGeometryErrors=[];test.terminalGeometryReads=0;
   window.studio.invoke=async(method,data)=>{
    if(method==='sharedTerminal.open')return session;
    if(method==='sharedTerminal.list')return {sessions:[session]};
    if(method==='sharedTerminal.read')return {...session,output:test.terminalGeometryReads++?'':Array.from({length:80},(_,i)=>'OUTPUT '+i+'\r\n').join('')+'LAST PROMPT> ',cursor:1,dropped:false};
    if(method==='sharedTerminal.resize')return {accepted:true};
    if(method==='compute.sshService.status')return {schemaVersion:2,status:'disconnected',workflowReady:false,serviceActive:false};
    if(method==='compute.resource.status')return {schemaVersion:1,selectionId:null,kind:null,profileId:null,profileVersion:null,sessionId:null,status:'none',operator:'unknown',processStatus:'unknown',alive:null,agentReady:false,reason:null,authentication:'not_observed',managedRuns:false};
    return original(method,data);
   };
   const element=document.getElementById('root');element.style.width='720px';element.style.height='260px';element.style.overflow='hidden';
   window.renderTerminalGeometry=(visible=true)=>window.renderWithProviders(window.React.createElement(Panel,{visible,request:{nonce:'geometry-open',kind:'ssh',mode:'interactive'},canShare:true,onError:e=>test.terminalGeometryErrors.push(String(e))}));
   window.renderTerminalGeometry();
  });
  await p.locator('.shared-terminal-host .xterm-screen').waitFor();
  await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='sharedTerminal.resize')||window.__test.terminalGeometryReads>0);
  const measurements=[],geometry=()=>p.evaluate(()=>{const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height};};return {panel:rect('.shared-terminal-panel'),host:rect('.shared-terminal-host'),screen:rect('.xterm-screen'),caption:rect('.shared-terminal-caption'),root:rect('#root'),errors:window.__test.terminalGeometryErrors};});
  for(const [height,font,width]of [[260,13,720],[190,13,720],[320,22,520],[240,18,720]]){
   await p.evaluate(({height,font,width})=>{const element=document.getElementById('root');element.style.height=height+'px';element.style.width=width+'px';document.documentElement.style.setProperty('--terminal-font-size',String(font));window.dispatchEvent(new Event('studio:appearance'));},{height,font,width});
   await p.waitForFunction(()=>{const screen=document.querySelector('.xterm-screen'),caption=document.querySelector('.shared-terminal-caption');return screen&&caption&&screen.getBoundingClientRect().bottom<=caption.getBoundingClientRect().top+1;});
   const value=await geometry();measurements.push({height,font,width,...value});
   assert(value.screen.bottom<=value.caption.top+1,JSON.stringify({height,font,width,...value}));
   assert(value.caption.bottom<=value.root.bottom+1,JSON.stringify({height,font,width,...value}));
   assert.deepEqual(value.errors,[]);
  }
  const host=await p.locator('.shared-terminal-host').elementHandle();await p.evaluate(()=>{document.getElementById('root').style.display='none';window.renderTerminalGeometry(false);});await p.waitForTimeout(50);
  await p.evaluate(()=>{document.getElementById('root').style.display='';window.renderTerminalGeometry(true);});await p.waitForTimeout(120);
  assert.equal(await host.evaluate(node=>node===document.querySelector('.shared-terminal-host')),true,'terminal host must survive visibility changes');const restored=await geometry();assert(restored.screen.bottom<=restored.caption.top+1,JSON.stringify(restored));
  await fs.writeFile(path.join(out,'shared-terminal-last-row-geometry.json'),JSON.stringify({scope:'Real browser component and xterm geometry with synthetic IPC; not native or SSH acceptance',measurements,restored},null,2));
  await p.screenshot({path:path.join(out,'shared-terminal-last-row-visible.png')});
 });
 for(const [name,guided,repairDraft] of [
  ['app-cold-start-three-pane-strict-mode-terminal-handoff',false,false],
  ['interaction-experience-guided-ssh',true,false],
  ['ssh-service-repair-draft-experience',false,true],
 ])await check(name,async p=>{
  if(!guided)await p.setViewportSize({width:1240,height:800});
  await p.evaluate(async ({guided,repairDraft})=>{
   const test=window.__test,original=window.studio.invoke,profile={id:'fixture-ssh',version:1,kind:'ssh',name:'Fixture SSH',host:'fixture.invalid',username:'fixture',port:22,ssh_client:'ssh',mode:'interactive'};
   if(!guided)Object.assign(test.settings,{fontSize:24,minimumFontSize:18,chatFontSize:24});
   const target={connectionId:'fixture-connection',profileId:profile.id,profileVersion:profile.version};
   const session={connectionId:target.connectionId,sessionId:'fixture-terminal',name:profile.name,kind:'ssh',mode:'interactive',
    owner:'human',ownerEpoch:1,humanInputSequence:0,alive:true,status:'running',sequence:0,resource:{kind:'ssh-connection',...target}};
   const root='/home/fixture/AIMatterLab';
   const preview={...target,schemaVersion:2,resourceName:profile.name,root,account:'fixture',hostname:'fixture-host',
    directories:[root+'/workfile',root+'/software'],status:'confirmation_required',confirmationId:'fixture-review'};
   let connection=null,publication=null,confirmed=false,authInput='';
   const matchesTarget=data=>Object.keys(target).every(key=>data[key]===target[key]);
   window.studio.invoke=async(method,data)=>{
    if(guided&&method==='state')return {...await original(method,data),setupGuide:{page:'compute',directory:'fixture',directoryKind:'profile'}};
    if(method==='compute.profiles.list')return {profiles:[profile],defaults:{distribution:'Ubuntu',root:'~/fixture',port:8767,ssh_client:'ssh'}};
    if(method==='compute.profiles.read')return profile;
    if(method==='compute.sshConnection.list')return {connections:connection?[connection]:[]};
    if(method==='compute.sshConnection.open'){
     test.calls.push({method,data});
     connection={...target,schemaVersion:2,loginRequestId:data.requestId,status:'authenticating',authentication:'pending',
      capabilities:{multiplex:true,...guided?{manualHandoff:true}:{}},terminalSessionIds:[],serviceIds:[],revision:1};
     return connection;
    }
    if(method==='compute.sshConnection.completeLogin'||method==='compute.sshConnection.loginStatus'){
     test.calls.push({method,data});
     if(data.connectionId!==connection?.connectionId||data.requestId!==connection?.loginRequestId)throw Error('ssh_request_changed');
     if(guided||authInput!=='42\r')return {connection,login:{status:'waiting_authentication'}};
     connection={...connection,status:'authenticated',authentication:'verified',terminalSessionIds:[session.sessionId],revision:2};
     return {connection,shell:session,login:{status:'complete'}};
    }
    if(method==='compute.sshConnection.authRead')return {connectionId:connection.connectionId,state:connection,output:data.cursor?'':'Fixture authentication> ',cursor:1,dropped:false};
    if(method==='compute.sshConnection.authInput'){test.calls.push({method,data});authInput+=data.data;return {accepted:true};}
    if(method==='compute.sshConnection.authResize')return {resized:true};
    if(method==='compute.sshService.status')return {schemaVersion:2,status:'disconnected',workflowReady:false,serviceActive:false};
    if(method==='compute.resource.status')return {schemaVersion:2,selectionId:null,kind:null,status:'none'};
    if(method==='compute.managed.snapshot')return {resources:publication?[publication]:[],conversations:[],sources:[]};
    if(method==='compute.managed.serviceStatus'){
     test.calls.push({method,data});
     if(!publication||!matchesTarget(data))throw Error('managed_compute_resource_unavailable');
     return {...target,schemaVersion:2,status:repairDraft?'failed':'idle',operator:'human',workflowReady:false,serviceActive:false,
      ...repairDraft?{error:{code:'sqlite_unavailable'}}:{}};
    }
    if(['compute.resourceWorkspace.preview','compute.resourceWorkspace.confirm','compute.managed.publish'].includes(method)){
     test.calls.push({method,data});
     if(connection?.authentication!=='verified'||!matchesTarget(data))throw Error('ssh_connection_changed');
     if(method==='compute.resourceWorkspace.preview')return preview;
     if(method==='compute.resourceWorkspace.confirm'){
      if(data.confirmationId!==preview.confirmationId)throw Error('Unexpected workspace confirmation');
      confirmed=true;
      return {...preview,status:'confirmed',confirmationId:undefined};
     }
     if(!confirmed)throw Error('Workspace confirmation is required before publication');
     publication={...target,kind:'ssh',resourceId:'ssh:'+profile.id,name:profile.name,serviceStatus:'idle',terminalReady:true};
     test.events.forEach(notify=>notify({method:'studio/managedActivity'}));
     return publication;
    }
    if(method==='sharedTerminal.list')return {sessions:connection?.authentication==='verified'?[session]:[]};
    if(method==='sharedTerminal.read')return {...session,output:data.cursor?'':'Fixture login complete\r\nLAST PROMPT> ',cursor:1,dropped:false};
    if(method==='sharedTerminal.resize')return {accepted:true};
    if(method==='sharedTerminal.input'){
     test.calls.push({method,data});
     if(data.sessionId!==session.sessionId||data.ownerEpoch!==session.ownerEpoch||data.inputSequence!==session.humanInputSequence+1)throw Error('ssh_control_identity_changed');
     session.humanInputSequence=data.inputSequence;
     return {accepted:true,inputSequence:data.inputSequence};
    }
    if(method==='conversation.select'&&data.new){test.calls.push({method,data});return {fresh:true};}
    return original(method,data);
   };
   const App=(await import('/frontend/app/App.tsx')).default;
   window.testRoot.render(React.createElement(React.StrictMode,null,React.createElement(App)));
  },{guided,repairDraft});
  if(guided){
   const guide=p.getByTestId('setup-assistant'),spot=p.getByTestId('guide-spotlight');
   await guide.getByRole('button',{name:/远程集群/}).click();
   await guide.getByRole('button',{name:'配置 SSH 连接',exact:true}).click();
   const login=p.getByTestId('saved-compute-profile').getByRole('button',{name:'交互式登录',exact:true});
   await login.waitFor();
   // Capturing a hidden native window gives the spotlight a frame to measure its target.
   if(nativeHidden)await p.screenshot();
   await p.waitForFunction(()=>document.querySelector('[data-testid="guide-spotlight"]')?.dataset.target==='saved-ssh',undefined,{polling:50});
   assert.match(await spot.innerText(),/从这里登录已保存的远程资源/);
   await p.screenshot({path:path.join(out,'guided-ssh-chooser.png')});
   await login.focus();
   await p.keyboard.press('Escape');
   await spot.waitFor({state:'detached'});
   await login.click();
   await p.getByRole('region',{name:'SSH 登录终端',exact:true}).waitFor();
   if(nativeHidden)await p.screenshot();
   await p.waitForFunction(()=>document.querySelector('[data-testid="guide-spotlight"]')?.dataset.target==='ssh-terminal',undefined,{polling:50});
   assert.equal(await spot.getAttribute('data-step'),'ssh-login');
   assert.match(await spot.innerText(),/在此终端完成登录/);
   assert.equal(await p.getByTestId('ssh-publish-resource').isEnabled(),true);
   assert.equal(await p.getByTestId('ssh-publish-resource').getAttribute('data-guide-target'),null);
   await p.screenshot({path:path.join(out,'guided-ssh-login.png')});
   await spot.getByRole('button',{name:'关闭提示'}).click();
   await p.getByTestId('setup-lesson').click();await guide.waitFor();
   const calls=await p.evaluate(()=>window.__test.calls);
   assert.equal(calls.filter(c=>c.method==='compute.sshConnection.open').length,1);
   assert.equal(calls.filter(c=>['sharedTerminal.input','compute.sshConnection.authInput','task.execute'].includes(c.method)).length,0);
   return;
  }
  await p.locator('.home-page').waitFor();assert.equal(await p.locator('.sidebar').isVisible(),true);assert.equal(await p.locator('.agent-panel').isVisible(),true);
  await p.waitForFunction(()=>parseFloat(getComputedStyle(document.documentElement).fontSize)===24);
  await p.waitForFunction(()=>window.__test.calls.some(call=>call.method==='worker.request'&&call.data.target==='/api/runs'));
  await p.getByTestId('new-conversation').click();
  if(!repairDraft)await p.locator('.composer textarea').fill('Keep these unsent cluster instructions');
  await p.getByTestId('unified-compute-entry').click();await p.getByTestId('saved-compute-profile').getByRole('button',{name:'交互式登录',exact:true}).click();
  const auth=p.getByRole('region',{name:'SSH 登录终端',exact:true});
  await auth.locator('.xterm-rows').getByText('Fixture authentication>',{exact:false}).waitFor();
  await auth.locator('.xterm-helper-textarea').focus();await p.keyboard.type('42');await p.keyboard.press('Enter');
  const terminal=p.getByRole('region',{name:'SSH 终端',exact:true});
  await terminal.locator('.xterm-screen').waitFor();
  assert.equal(await p.locator('.agent-panel').isVisible(),true);
  assert.equal(await p.locator('.main-column').isVisible(),true);
  const host=await terminal.elementHandle();
  assert.equal(await p.getByTestId('ssh-publish-resource').getAttribute('data-guide-target'),'ssh-handoff');
  await p.getByTestId('ssh-publish-resource').click();
  const review=p.getByTestId('resource-workspace-review');
  await review.waitFor();
  assert.match(await review.innerText(),/fixture@fixture-host/);
  assert.equal(await review.getByTestId('resource-workspace-resolved').innerText(),'/home/fixture/AIMatterLab');
  assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>call.method==='compute.managed.publish')),false);
  await review.getByTestId('resource-workspace-confirm').click();
  await review.waitFor({state:'hidden'});
  await p.getByTestId('ssh-managed-status').waitFor();
  if(repairDraft){
   const help=p.getByTestId('ssh-service-agent-help');
   assert.equal(await help.innerText(),'让 Agent 配置');
   await help.click();
   const composer=p.locator('.composer');
   await composer.locator('.skill-chip').getByText('仅下条消息 · 集群连接与环境配置',{exact:true}).waitFor();
   const draft=await composer.locator('textarea').inputValue();
   assert.match(draft,/Fixture SSH.*fixture-ssh.*fixture-connection.*cluster\.connection-setup.*environment\.probe/);
   const turnStarts=()=>p.evaluate(()=>window.__test.calls.filter(call=>call.method==='agent.rpc'&&call.data.method==='turn/start').map(call=>call.data.params));
   assert.deepEqual(await turnStarts(),[]);
   const connect=p.getByTestId('agent-connect');
   if(await connect.isVisible())await connect.click();
   await composer.getByRole('button',{name:'发送',exact:true}).click();
   await p.waitForFunction(()=>window.__test.calls.some(call=>call.method==='agent.rpc'&&call.data.method==='turn/start'));
   const sent=await turnStarts();
   assert.equal(sent.length,1);
   assert.equal(sent[0].studioSkillId,'cluster.connection-setup');
   assert.equal(sent[0].input[0].text,draft);
   return;
  }
  assert.equal(await p.locator('.composer textarea').inputValue(),'Keep these unsent cluster instructions');
  assert.equal(await host.evaluate(node=>node.isConnected&&node===document.querySelector('[data-guide-target="ssh-shell"]')),true);
  await chooseLayout(p,'priority-chat');assert.equal(await p.locator('.main-column').isVisible(),true);assert.equal(await p.locator('.agent-panel').isVisible(),true);
  assert.equal(await host.evaluate(node=>node.isConnected&&node===document.querySelector('[data-guide-target="ssh-shell"]')),true);
  await terminal.locator('.xterm-helper-textarea').press('x');
  await p.waitForFunction(()=>window.__test.calls.some(call=>call.method==='sharedTerminal.input'));
  const calls=await p.evaluate(()=>window.__test.calls);
  const requestId=calls.find(call=>call.method==='compute.sshConnection.open')?.data.requestId;
  assert.equal(typeof requestId,'string');
  const ref={connectionId:'fixture-connection',profileId:'fixture-ssh',profileVersion:1};
  assert.deepEqual(calls.filter(call=>call.method==='compute.sshConnection.open').map(call=>call.data),[{profileId:ref.profileId,profileVersion:ref.profileVersion,requestId}]);
  const login=calls.filter(call=>['compute.sshConnection.loginStatus','compute.sshConnection.completeLogin'].includes(call.method));
  assert.ok(login.length>0);
  assert.ok(login.every(call=>call.data.connectionId===ref.connectionId&&call.data.requestId===requestId));
  assert.deepEqual(calls.filter(call=>call.method.startsWith('compute.resourceWorkspace.')||call.method==='compute.managed.publish'),[
   {method:'compute.resourceWorkspace.preview',data:ref},
   {method:'compute.resourceWorkspace.confirm',data:{...ref,confirmationId:'fixture-review'}},
   {method:'compute.managed.publish',data:ref}
  ]);
  const input=calls.filter(call=>call.method==='sharedTerminal.input').map(call=>call.data);
  assert.deepEqual(input.map(({requestId,...receipt})=>receipt),[{sessionId:'fixture-terminal',ownerEpoch:1,data:'x',inputSequence:1}]);
  assert.equal(typeof input[0].requestId,'string');
  assert.equal(calls.filter(call=>call.method==='compute.sshConnection.authInput').map(call=>call.data.data).join(''),'42\r');
  const unwanted=['task.execute','compute.sshService.owner','compute.resource.activate','compute.sshService.connect','compute.managed.configureService','compute.managed.updateService',
   'compute.managed.useForWorkflow','compute.sshConnection.openShell','sharedTerminal.open','sharedTerminal.owner'];
  assert.deepEqual(calls.filter(call=>unwanted.includes(call.method)),[]);
  assert.deepEqual(calls.filter(call=>call.method==='agent.rpc'&&['thread/start','thread/read','thread/resume','turn/start'].includes(call.data.method)),[]);
  assert.deepEqual(calls.filter(call=>call.method==='conversation.select').map(call=>call.data.new),[true]);
  await p.screenshot({path:path.join(out,'app-three-pane-terminal-handoff.png')});
 });
 await check('settings-save-revision-and-close-pending',async p=>{
  await p.evaluate(()=>{const test=window.__test,original=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='settings'){const persisted={...test.settings,...data};test.settings=persisted;return new Promise(resolve=>test.releaseSettingsSave=()=>resolve(persisted));}return original(method,data);};return window.renderTest('App');});
  await p.getByRole('button',{name:'设置',exact:true}).click();const dialog=p.getByRole('dialog',{name:'工作台设置'}),theme=dialog.locator('.settings-content select').first();
  await theme.selectOption('light');await dialog.getByRole('button',{name:'保存设置',exact:true}).click();await p.waitForFunction(()=>typeof window.__test.releaseSettingsSave==='function');
  await theme.selectOption('dark');assert.equal(await dialog.getByRole('button',{name:'关闭',exact:true}).first().isDisabled(),true);
  await p.keyboard.press('Escape');assert.equal(await dialog.isVisible(),true);await p.evaluate(()=>window.__test.releaseSettingsSave());
  await dialog.getByRole('button',{name:'保存设置',exact:true}).waitFor();assert.equal(await theme.inputValue(),'dark');
  await dialog.getByRole('button',{name:'关闭',exact:true}).last().click();await p.getByRole('button',{name:'设置',exact:true}).click();
  assert.equal(await p.getByRole('dialog',{name:'工作台设置'}).locator('.settings-content select').first().inputValue(),'light');
  assert.equal(await p.evaluate(()=>window.__test.settings.theme),'light');
 });
 for(const navigation of ['rail','palette'])await check('app-toolbar-and-primary-navigation-persist-across-routes-'+navigation,async p=>{
  await p.setViewportSize({width:760,height:800});
  await p.evaluate(()=>{
   const test=window.__test,original=window.studio.invoke,conversation={id:'codex:route-owner',provider:'codex',threadId:'route-owner',name:'Saved route flow',projectId:'project',taskId:'route-flow'};
   test.task={id:conversation.taskId,provider:'codex',threadId:conversation.threadId,projectId:'project',name:conversation.name,workflowVersion:2,workspaceChoice:'draft',authoring:{projectId:'project',environmentId:'env',inputRoot:'/fixture/inputs',workerBinding:{distribution:'Ubuntu',root:'/synthetic-worker',port:8767}},parameters:{engine:'pydyn.md',temperature:310,files:[]},parameterRevision:3,steps:[{id:'science',title:'Saved science',fields:[{key:'temperature',label:'Temperature',type:'number',required:true}]}],artifacts:[],review:{status:'not_run'},missingFields:[],updatedAt:1};
   test.routeOriginalTask=JSON.stringify(test.task);test.conversation=conversation;localStorage.setItem('studio.conversation',conversation.id);localStorage.setItem('studio.section','agent-task:'+conversation.taskId);
   window.studio.invoke=async(method,data)=>{if(method==='conversation.list')return [conversation];if(method==='conversation.select'||method==='conversation.remember'){test.conversation=conversation;return conversation;}if(method==='task.list')return [test.task];if(method==='worker.status')return {status:'connected',checkedAt:1};if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {thread:{id:data.params.threadId,turns:[]},model:'fixture-model'};if(method==='worker.request'&&data.target==='/api/compute/readiness')return {environments:[],clusters:[]};if(method==='worker.request'&&data.target==='/api/environments/drafts')return [];if(method==='worker.request'&&data.target==='/api/runtime-guide')return {status:'not_run',environment_id:data.data.environment_id,engine:data.data.engine};return original(method,data);};return window.renderTest('App');
  });
  await p.setViewportSize({width:800,height:800});await p.getByTestId('workspace-modebar').waitFor();await p.getByTestId('visual-flow').filter({visible:true}).waitFor();
  const route=expected=>p.waitForFunction(expected=>localStorage.getItem('studio.section')===expected,expected);
  const rail=id=>p.locator('nav.navigation-rail').getByTestId('navigate-'+id).click();
  const commands=p.locator('.command-list');
  const palette=async(queryText,label,destination=queryText)=>{
   await p.keyboard.press('Control+k');
   await p.getByRole('textbox',{name:'搜索页面、引擎或任务…',exact:true}).fill(queryText);
   const entry=commands.getByRole('button',{name:label,exact:true});await entry.waitFor();
   if(queryText==='tools')assert.equal(await commands.getByRole('button',{name:'工具与资源',exact:true}).count(),0);
   await entry.click();await route(destination);
  };
  if(navigation==='rail')await rail('runs');else await palette('runs','运行记录');
  await p.getByTestId('jobs-page').waitFor();assert.equal(await p.getByTestId('workspace-modebar').count(),1);assert.equal(await p.getByTestId('navigate-home').getAttribute('aria-current'),null);
  await p.locator('.job-record-open').first().click();await route('task:run');assert.equal(await p.getByTestId('workspace-modebar').count(),1);
  await palette('tools','工作区','home');
  const directory=p.getByTestId('tools-directory');
  await directory.getByRole('heading',{name:'工具与资源',exact:true}).waitFor();
  await directory.getByTestId('open-tool-viewer').waitFor();
  assert.equal(await p.getByTestId('navigate-home').getAttribute('aria-current'),'page');
  assert.equal(await p.getByTestId('workspace-modebar').count(),1);
  assert.equal(await p.evaluate(()=>localStorage.getItem('studio.conversation')),'codex:route-owner');
  await p.getByTestId('workspace-modebar').getByText('Saved route flow',{exact:true}).waitFor();
  for(const [id,label]of [['skills','技能库'],['environments','计算环境'],['assets','数据资产'],['training','模型与训练'],['ssh','SSH 集群']]){await palette(id,label);assert.equal(await p.getByTestId('workspace-modebar').count(),1,id);}
  await p.keyboard.press('Control+k');await p.getByRole('textbox',{name:'搜索页面、引擎或任务…',exact:true}).fill('历史');await p.locator('.command-list').getByRole('button',{name:'搜索会话',exact:true}).click();const names=await p.locator('.conversation-item').allTextContents();assert(names.some(name=>name.includes('Saved route flow')),JSON.stringify(names));await p.getByRole('dialog',{name:'搜索会话',exact:true}).locator('.conversation-item').filter({hasText:'Saved route flow'}).click();await p.getByTestId('workspace-modebar').waitFor();await p.waitForFunction(()=>localStorage.getItem('studio.section')==='agent-task:route-flow');if(await p.getByTestId('show-workspace').count())assert.equal(await p.getByTestId('show-workspace').innerText(),'工作区');else{assert.equal(await p.locator('.main-column').isVisible(),true);assert.equal(await p.locator('.agent-panel').isVisible(),true);}
  if(navigation==='rail'){await rail('home');await route('home');}else await palette('home','工作区');
  await directory.waitFor();
  await p.getByRole('button',{name:'打开当前计算流程 · Saved route flow',exact:true}).click();await p.getByTestId('workspace-modebar').waitFor();await p.setViewportSize({width:1280,height:900});await route('agent-task:route-flow');await p.locator('.workspace-layout-menu>summary').click();await p.getByTestId('priority-chat').waitFor();await p.getByTestId('priority-workflow').waitFor();
  const state=await p.evaluate(()=>({task:JSON.stringify(window.__test.task),original:window.__test.routeOriginalTask,
   conversation:window.__test.conversation,selected:localStorage.getItem('studio.conversation'),calls:window.__test.calls}));
  assert.equal(state.task,state.original);assert.equal(state.selected,'codex:route-owner');assert.equal(state.conversation.taskId,'route-flow');
  assert.equal(state.conversation.threadId,'route-owner');assert.equal(state.conversation.projectId,'project');
  assert.deepEqual(state.calls.filter(c=>['task.create','task.execute','task.deployment.prepare','task.roadmap.confirm'].includes(c.method)||
   c.method==='agent.rpc'&&c.data.method==='turn/start'||
   c.method==='worker.request'&&['/api/probe','/api/runs/prepare','/api/run/submit','/api/cluster/submit'].includes(c.data.target)),[]);
 });
 await check('startup-legacy-authoring-draft-keeps-same-flow-without-rebinding',async p=>{
  await p.evaluate(()=>{
   const test=window.__test,original=window.studio.invoke,conversation={id:'codex:legacy-b-flow',provider:'codex',threadId:'legacy-b-flow',name:'Saved legacy NEP draft',projectId:'project',taskId:'legacy-b-flow'};
   test.legacyTrace=[];
   test.task={id:conversation.taskId,provider:'codex',threadId:conversation.threadId,projectId:'project',name:conversation.name,workflowVersion:2,workspaceChoice:'draft',authoring:{projectId:'project',environmentId:'env',inputRoot:'/fixture/inputs'},parameters:{engine:'pydyn.md',temperature:310,files:[]},parameterRevision:1,steps:[{id:'science',title:'基础科学参数',fields:[{key:'temperature',label:'温度',type:'number',required:true}]}],artifacts:[],review:{status:'not_run'}};
   test.originalLegacyScience=JSON.stringify(test.task.parameters);
   localStorage.setItem('studio.conversation',conversation.id);localStorage.setItem('studio.section','agent-task:'+conversation.taskId);
   localStorage.setItem('studio.composer.v1.'+JSON.stringify(['codex','thread',conversation.threadId]),JSON.stringify({version:1,text:'Keep the exact legacy-flow unsent draft'}));
   window.studio.invoke=async(method,data)=>{
    test.legacyTrace.push({method,target:data?.target,rpcMethod:data?.method});
    if(method==='conversation.list')return [conversation];if(method==='conversation.select'){test.conversation=conversation;return conversation;}if(method==='task.list')return [test.task];
    if(method==='worker.status')return {status:'connected',checkedAt:1};if(method==='worker.restore')return {...data,status:'disconnected',reason:'binding_missing',checkedAt:1};
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {thread:{id:data.params.threadId,turns:[]},model:'fixture-model'};
    return original(method,data);
   };return window.renderTest('App');
  });
  const offline=p.getByTestId('workflow-offline');await offline.waitFor();assert.match(await offline.innerText(),/缺少已核对的原作业服务/);
  assert.equal(await offline.getByRole('button').count(),0);
  const module=p.locator('[data-task-step="science"]');await module.getByTestId('module-field-preview').getByRole('button',{name:/温度/}).click();
  assert.equal(await module.locator('[data-field="temperature"] input').inputValue(),'310');
  assert.match(await p.getByTestId('agent-task-page').innerText(),/Saved legacy NEP draft/);assert.equal(await p.locator('.composer textarea').inputValue(),'Keep the exact legacy-flow unsent draft');
  const snapshot=await p.evaluate(()=>({calls:window.__test.legacyTrace,science:JSON.stringify(window.__test.task.parameters),original:window.__test.originalLegacyScience,id:window.__test.task.id,revision:window.__test.task.parameterRevision,projectId:window.__test.conversation.projectId}));
  assert.equal(snapshot.id,'legacy-b-flow');assert.equal(snapshot.revision,1);assert.equal(snapshot.projectId,'project');assert.equal(snapshot.science,snapshot.original);
  assert(!snapshot.calls.some(call=>['worker.connect','compute.connection.connect','task.authoring.bindWorker'].includes(call.method)));
  assert(!snapshot.calls.some(call=>['workspace.list','task.deployment.context'].includes(call.method)||call.method==='worker.request'&&['/api/workspace/read','/api/run/submit'].includes(call.target)));
  assert(!snapshot.calls.some(call=>['task.create','task.deployment.prepare','task.execute'].includes(call.method)||call.method==='agent.rpc'&&call.rpcMethod==='turn/start'));
 });
 for(const outcome of ['connected','disconnected','unknown'])await check('startup-saved-chat-restores-same-project-and-unsent-draft-'+outcome,async p=>{
  await p.evaluate(()=>{
   const test=window.__test,original=window.studio.invoke,conversation={id:'codex:saved-preview',provider:'codex',threadId:'saved-preview',name:'Saved NEP preview',projectId:'project',taskId:null};
   test.startupChat=conversation;test.chatTrace=[];test.chatReady=false;test.task=undefined;
   test.responses={'/api/projects':()=>[{...test.project,id:'unrelated-first',name:'Unrelated first project'},test.project]};
   localStorage.setItem('studio.conversation',conversation.id);localStorage.setItem('studio.section','home');
   localStorage.setItem('studio.composer.v1.'+JSON.stringify(['codex','thread',conversation.threadId]),JSON.stringify({version:1,text:'Keep the exact unsent NEP preview draft'}));
   window.studio.invoke=async(method,data)=>{
    test.chatTrace.push({method,target:data?.target,rpcMethod:data?.method,data,ready:test.chatReady});
    if(method==='conversation.list')return [conversation];if(method==='conversation.select'){test.conversation=conversation;return conversation;}
    if(method==='task.list')return [];
    if(method==='conversation.remember')return conversation;
    if(method==='worker.restore')return new Promise(resolve=>test.releaseChatRestore=status=>{test.chatReady=status==='connected';resolve({...data,status,checkedAt:2,...status==='connected'?{sourceKind:'ssh',sourceId:'a'.repeat(64),connectionId:'saved-login',profileId:'saved-site',profileVersion:2,serviceVersion:'current'}:{}});});
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method)){test.resumedChat=data.params.threadId;return {thread:{id:data.params.threadId,name:conversation.name,turns:[]},model:'fixture-model'};}
    return original(method,data);
   };return window.renderTest('App');
  });
  await p.waitForFunction(()=>typeof window.__test.releaseChatRestore==='function');await p.waitForTimeout(50);
  assert.equal(await p.evaluate(()=>window.__test.chatTrace.some(call=>call.method==='worker.request')),false);
  assert.deepEqual(await p.evaluate(()=>window.__test.chatTrace.find(call=>call.method==='worker.restore').data),{conversationId:'codex:saved-preview'});
  await p.evaluate(status=>window.__test.releaseChatRestore(status),outcome);await p.waitForFunction(()=>window.__test.resumedChat==='saved-preview');
  assert.equal(await p.locator('.composer textarea').inputValue(),'Keep the exact unsent NEP preview draft');
  assert.equal(await p.getByTestId('agent-task-page').count(),0);assert.equal(await p.evaluate(()=>window.__test.conversation.projectId),'project');
  const calls=await p.evaluate(()=>window.__test.chatTrace);assert(!calls.some(call=>['worker.connect','compute.setup','task.create','task.deployment.prepare','task.execute'].includes(call.method)||call.method==='agent.rpc'&&call.rpcMethod==='turn/start'));
  if(outcome==='connected'){await p.waitForFunction(()=>document.querySelector('.statusbar')?.textContent.includes('作业服务已连接'));assert.match(await p.locator('.title-path').innerText(),/Saved NEP preview/);assert.doesNotMatch(await p.locator('.title-path').innerText(),/Unrelated first/);}
  else{assert(!calls.some(call=>call.method==='worker.request'));assert.equal(await p.locator('.composer textarea').isVisible(),true);}
 });
 await check('startup-unassigned-chat-explicit-ssh-use-keeps-project-unassigned',async p=>{
  await p.evaluate(()=>{
   const f=window.__test,original=window.studio.invoke;
   const conversation={id:'codex:unassigned',provider:'codex',threadId:'unassigned',name:'Unassigned chat',projectId:null,taskId:null};
   const exact={connectionId:'fixture-existing-login',profileId:'fixture-ssh',profileVersion:2};
   const observed={...exact,status:'connected',sourceKind:'ssh',sourceId:'a'.repeat(64),serviceVersion:'current',checkedAt:1};
   const resource={...exact,kind:'ssh-connection',schemaVersion:2,status:'selected',alive:true,authentication:'verified',workflowReady:true,
    name:'Existing fixture SSH service',selectionId:'fixture-selection',capabilities:{service:{status:'connected',workflowReady:true},terminal:{status:'closed'}}};
   const device={...exact,key:'fixture-existing-login',name:resource.name,kind:'ssh',current:true,mode:'interactive',target:'fixture.invalid:22',managedId:'ssh:fixture-ssh',
    master:{status:'online',checkedAt:1},service:{kind:'private',status:'online',checkedAt:1},terminals:[],channels:[],projectPolicies:[],capacity:null};
   f.task=undefined;f.workerTrace=[];
   localStorage.setItem('studio.conversation',conversation.id);localStorage.setItem('studio.section','home');
   window.studio.invoke=async(method,data)=>{
    f.workerTrace.push({method,data});
    if(method==='conversation.list')return [conversation];
    if(method==='conversation.select'){f.conversation=conversation;return conversation;}
    if(method==='task.list')return [];
    if(method==='worker.restore')return {...data,status:'disconnected',reason:'conversation_service_unbound',checkedAt:1};
    if(method==='worker.status')return observed;
    if(method==='compute.console.snapshot'||method==='compute.console.refresh')return {resources:[device],standalone:[],projects:[],observation:'complete',checkedAt:1};
    if(method==='compute.resource.status')return f.workflowUse?resource:{status:'none'};
    if(method==='compute.managed.useForWorkflow'){
     if(JSON.stringify([data.connectionId,data.profileId,data.profileVersion])!==JSON.stringify(Object.values(exact)))throw Error('Unexpected SSH service identity');
     f.workflowUse=data;return {...exact,status:'connected',workflowReady:true};
    }
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method)){f.unassignedResumed=true;return {thread:{id:data.params.threadId,turns:[]},model:'fixture-model'};}
    return original(method,data);
   };
   return window.renderTest('App');
  });
  await p.waitForFunction(()=>window.__test.unassignedResumed);
  await p.getByTestId('current-compute-resource-status').getByText(/此会话尚未关联作业服务/).waitFor();
  const before=await p.evaluate(()=>window.__test.workerTrace);
  assert(!before.some(call=>['worker.request','compute.managed.useForWorkflow'].includes(call.method)));
  await p.getByTestId('navigate-compute-resources').click();
  await p.getByTestId('compute-console-use-workflow').click();
  await p.waitForFunction(()=>window.__test.workerTrace.some(call=>call.method==='worker.request'&&call.data?.target==='/api/projects'));
  const after=await p.evaluate(()=>({conversation:window.__test.conversation,calls:window.__test.workerTrace}));
  assert.equal(after.conversation.projectId,null);assert.doesNotMatch(await p.locator('.title-path').innerText(),/Fixture project/);
  assert.equal(await p.getByTestId('new-project').count(),0);
  assert.deepEqual(after.calls.filter(call=>call.method==='compute.managed.useForWorkflow').map(call=>call.data),[{connectionId:'fixture-existing-login',profileId:'fixture-ssh',profileVersion:2}]);
  assert(!after.calls.some(call=>['worker.connect','compute.sshConnection.open','task.create','task.deployment.prepare','task.execute','agent.bindProject'].includes(call.method)||
   call.method==='worker.request'&&call.data?.method!=='GET'||call.method==='agent.rpc'&&call.data?.method==='turn/start'));
 });
 for(const outcome of ['connected','disconnected','unknown'])await check('startup-saved-flow-gates-worker-reads-'+outcome,async p=>{
  await renderGatedWorkerStartup(p);await p.waitForFunction(()=>typeof window.__test.releaseStartupState==='function');await p.waitForTimeout(80);
  assert.deepEqual(await p.evaluate(()=>window.__test.prematureWorkerReads),[]);assert.equal(await p.evaluate(()=>window.__test.restoreCount),0);
  await p.evaluate(()=>window.__test.releaseStartupState());await p.waitForFunction(()=>typeof window.__test.releaseStartupRestore==='function');await p.waitForTimeout(80);
  assert.deepEqual(await p.evaluate(()=>window.__test.prematureWorkerReads),[]);assert.equal(await p.evaluate(()=>window.__test.restoreCount),1);
  await p.evaluate(status=>window.__test.releaseStartupRestore(status),outcome);await p.waitForFunction(()=>window.__test.resumedStartupThread==='gated-startup');
  await p.getByTestId('agent-task-page').waitFor();assert.match(await p.getByTestId('agent-task-page').innerText(),/Saved 310 K startup flow/);
  assert.deepEqual(await p.evaluate(()=>window.__test.prematureWorkerReads),[]);
  const calls=await p.evaluate(()=>window.__test.startupTrace);assert(!calls.some(call=>['worker.connect','compute.setup','task.execute','task.deployment.prepare'].includes(call.method)));assert(!calls.some(call=>call.method==='agent.rpc'&&call.rpcMethod==='turn/start'));
  if(outcome==='connected'){await p.waitForFunction(()=>document.querySelector('.statusbar')?.textContent.includes('作业服务已连接'));assert(calls.some(call=>call.method==='worker.request'&&call.target==='/api/runs'));assert.equal(await p.getByTestId('global-diagnostic-toast').count(),0);}
  else{assert(!calls.some(call=>call.method==='worker.request'));assert.equal(await p.locator('.composer textarea').isVisible(),true);assert.equal(await p.getByTestId('toggle-bottom-panel').getAttribute('aria-controls'),'workspace-terminal');assert.equal(await p.getByTestId('toggle-bottom-panel').getAttribute('aria-expanded'),'false');}
 });
 await check('worker-reload-hydrates-existing-connection-without-bootstrap',async p=>{
  await p.evaluate(()=>{localStorage.setItem('__fixture.workerStatus',JSON.stringify({status:'connected',checkedAt:1}));localStorage.setItem('studio.bottomExpanded','true');return window.renderTest('App');});
  await p.waitForFunction(()=>document.querySelector('.statusbar')?.textContent.includes('作业服务已连接'));
  assert.equal(await p.getByTestId('toggle-bottom-panel').getAttribute('aria-expanded'),'false');
  const initialCalls=await p.evaluate(()=>window.__test.calls);assert.deepEqual(initialCalls.filter(c=>c.method==='worker.restore').map(c=>c.data),[{scope:'global'}]);assert(!initialCalls.some(c=>c.method==='worker.status'));assert(initialCalls.findIndex(c=>c.method==='worker.restore')<initialCalls.findIndex(c=>c.method==='worker.request'&&c.data.target==='/api/runs'));
  await p.reload();await p.waitForFunction(()=>window.renderTest);await p.evaluate(()=>window.renderTest('App'));
  await p.waitForFunction(()=>document.querySelector('.statusbar')?.textContent.includes('作业服务已连接'));
  assert.equal(await p.getByTestId('toggle-bottom-panel').getAttribute('aria-expanded'),'false');
  const calls=await p.evaluate(()=>window.__test.calls);assert.deepEqual(calls.filter(c=>c.method==='worker.restore').map(c=>c.data),[{scope:'global'}]);assert(!calls.some(c=>c.method==='worker.status'));assert(calls.some(c=>c.method==='worker.request'&&c.data.target==='/api/runs'));assert(calls.findIndex(c=>c.method==='worker.restore')<calls.findIndex(c=>c.method==='worker.request'&&c.data.target==='/api/runs'));assert(!calls.some(c=>['worker.connect','agent.connect','compute.setup','task.execute'].includes(c.method)));
 });
 await check('worker-hydration-keeps-terminal-collapsed-on-read-failure',async p=>{
  await p.evaluate(()=>{window.__test.workerStatus={status:'connected',checkedAt:1};window.__test.offline=true;return window.renderTest('App');});
  await p.waitForFunction(()=>document.querySelector('.statusbar')?.textContent.includes('连接中断 · 状态未知'));
  assert.equal(await p.getByTestId('toggle-bottom-panel').getAttribute('aria-controls'),'workspace-terminal');assert.equal(await p.getByTestId('toggle-bottom-panel').getAttribute('aria-expanded'),'false');
  assert(!await p.evaluate(()=>window.__test.calls.some(c=>c.method==='worker.connect'||c.method==='task.execute')));
 });
 await check('saved-plain-chat-opens-composer-after-workflow-and-preserves-both-drafts',async p=>{
  await p.evaluate(()=>{
   const original=window.studio.invoke,conversations=[{id:'codex:flow-chat',provider:'codex',threadId:'flow-chat',name:'Flow chat',taskId:'saved-flow',projectId:'project'},{id:'codex:plain-chat',provider:'codex',threadId:'plain-chat',name:'Plain chat',projectId:null,taskId:null}];
   window.__test.task={id:'saved-flow',provider:'codex',threadId:'flow-chat',projectId:'project',name:'Workflow fixture',workflowVersion:2,parameters:{temperature:310},steps:[{id:'conditions',title:'Conditions',fields:[{key:'temperature',label:'Temperature',type:'number',required:true}]}],missingFields:[],parameterRevision:3,review:{status:'not_run'},artifacts:[],updatedAt:1};
   localStorage.setItem('studio.conversation','codex:flow-chat');localStorage.setItem('studio.section','agent-task:saved-flow');
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.list')return conversations;
    if(method==='conversation.select')return conversations.find(c=>c.id===data.id);
    if(method==='conversation.remember')return conversations.find(c=>c.threadId===data.threadId);
    if(method==='task.list')return [window.__test.task];
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method)){window.__test.selectedThread=data.params.threadId;return {thread:{id:data.params.threadId,turns:[]}};}
    return original(method,data);
   };return window.renderTest('App');
  });
  await p.waitForFunction(()=>window.__test.selectedThread==='flow-chat');await p.locator('.composer textarea').fill('Keep workflow draft');
  await p.locator('.conversation-item').filter({hasText:'Plain chat'}).click();await p.waitForFunction(()=>window.__test.selectedThread==='plain-chat');
  await p.locator('.composer textarea').waitFor({state:'visible'});assert.equal(await p.locator('.composer textarea').inputValue(),'');await p.locator('.composer textarea').fill('Keep plain chat draft');
  await p.locator('.conversation-item').filter({hasText:'Flow chat'}).click();await p.waitForFunction(()=>window.__test.selectedThread==='flow-chat');assert.equal(await p.locator('.composer textarea').inputValue(),'Keep workflow draft');assert.match(await p.getByTestId('agent-task-page').innerText(),/310/);
  await p.locator('.conversation-item').filter({hasText:'Plain chat'}).click();await p.waitForFunction(()=>window.__test.selectedThread==='plain-chat');await p.locator('.composer textarea').waitFor({state:'visible'});assert.equal(await p.locator('.composer textarea').inputValue(),'Keep plain chat draft');
  assert(!await p.evaluate(()=>window.__test.calls.some(c=>c.method==='task.execute'||c.method==='agent.rpc'&&c.data.method==='turn/start')));
 });
 await check('navigation-rail-new-conversation-and-single-preview',async p=>{
  await p.evaluate(()=>window.renderTest('App'));assert.equal(await p.getByTestId('new-computation').count(),0);await p.getByTestId('new-conversation').click();assert.equal(await p.getByTestId('agent-planning-mode').isChecked(),false);await openSkills(p);await openSkills(p);await p.locator('nav').getByTestId('navigate-home').click();await p.getByTestId('navigate-runs').click();await p.getByTestId('jobs-page').waitFor();assert.equal(await p.locator('.workspace-current-title').count(),1);assert.equal(await p.getByTestId('navigate-runs').getAttribute('aria-current'),'page');await p.getByTestId('navigate-home').click();assert.equal(await p.getByTestId('new-conversation').isVisible(),true);
 });
 await check('navigation-new-conversation-and-search-from-runs',async p=>{
  await p.evaluate(()=>window.renderTest('App'));
  await p.getByTestId('navigate-runs').click();
  await p.getByTestId('jobs-page').waitFor();
  assert.equal(await p.getByTestId('new-computation').count(),0);const create=p.getByTestId('new-conversation');
  assert.equal(await create.count(),1);
  await p.getByRole('button',{name:'收起导航',exact:true}).click();
  await p.locator('.navigation-rail').getByTestId('new-conversation').waitFor();
  assert.equal(await create.count(),1);
  await p.getByRole('button',{name:'展开导航',exact:true}).click();
  await p.setViewportSize({width:800,height:800});
  await p.locator('.navigation-rail').getByTestId('new-conversation').waitFor();
  assert.equal(await create.count(),1);

  assert.equal(await p.getByTestId('open-project-selector').count(),0);
  const history=p.locator('.navigation-rail').getByTestId('open-conversation-search');
  await history.hover();
  const tooltip=p.getByRole('tooltip').filter({hasText:/^搜索会话 · Ctrl\+B$/});
  await tooltip.waitFor();
  assert.equal(await history.getAttribute('aria-describedby'),await tooltip.getAttribute('id'));
  assert((await tooltip.boundingBox()).x>=(await history.boundingBox()).x+(await history.boundingBox()).width);
  await create.click();
  await p.getByTestId('agent-planning-mode').waitFor();
  assert.equal(await p.getByTestId('agent-planning-mode').isChecked(),false);
  assert(!await p.evaluate(()=>window.__test.calls.some(call=>call.method==='task.execute'||call.method==='agent.rpc'&&call.data.method==='turn/start')));
 });
 await check('pane-dividers-wide-both-layouts-and-sidebar',async p=>{
  await p.evaluate(()=>window.renderTest('App'));await openSkills(p);assert.equal(await p.getByTestId('workspace-modebar').count(),1);const divider=p.getByRole('separator',{name:'调整对话与内容比例',exact:true});await divider.press('End');const maximum=Number(await divider.getAttribute('aria-valuemax'));await p.waitForFunction(maximum=>Math.abs(document.querySelector('.agent-panel').getBoundingClientRect().width-maximum)<=1,maximum);assert((await p.locator('.main-column').boundingBox()).width>=280);await p.getByTestId('navigate-home').click();const sidebar=p.getByRole('separator',{name:'调整会话列表宽度',exact:true});await sidebar.press('End');assert.equal(await p.evaluate(()=>Math.round(document.querySelector('.sidebar').getBoundingClientRect().width)),420);await sidebar.press('Home');assert.equal(await p.evaluate(()=>Math.round(document.querySelector('.sidebar').getBoundingClientRect().width)),170);await p.screenshot({path:path.join(out,'navigation-wide-layout.png')});
 });
  await check('pane-dividers-center-layout-conversation-workspace',async p=>{
   await p.evaluate(()=>{const test=window.__test,original=window.studio.invoke,conversation={id:'codex:pane-flow',provider:'codex',threadId:'pane-flow',name:'Pane flow',projectId:'project',taskId:'pane-task'};test.task={id:'pane-task',provider:'codex',threadId:'pane-flow',name:'Pane flow',workflowVersion:2,projectId:'project',parameters:{engine:'pydyn.md',temperature:300},parameterRevision:1,steps:[],artifacts:[],review:{status:'not_run'},updatedAt:1};test.conversation=conversation;localStorage.setItem('studio.conversation',conversation.id);localStorage.setItem('studio.section','agent-task:pane-task');window.studio.invoke=async(method,data)=>{if(method==='conversation.list')return [conversation];if(method==='conversation.select'||method==='conversation.remember'){test.conversation=conversation;return conversation;}if(method==='task.list')return [test.task];if(method==='worker.status')return {status:'connected',checkedAt:1};if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {thread:{id:data.params.threadId,turns:[]},model:'fixture-model'};if(method==='worker.request'&&data.target==='/api/run/status')return test.run;return original(method,data);};return window.renderTest('App');});
   await p.getByTestId('agent-task-page').waitFor();const divider=p.getByRole('separator',{name:'调整对话与内容比例',exact:true});await chooseLayout(p,'priority-chat');await divider.press('End');await p.waitForFunction(()=>document.querySelector('.agent-panel').getBoundingClientRect().width>550);assert((await p.locator('.agent-panel').boundingBox()).x<(await p.locator('.main-column').boundingBox()).x);await openSkills(p);assert.equal(await p.getByTestId('workspace-modebar').count(),1);
  });
 await check('chat-project-creation-organizes-first-message-without-compute-grants',async p=>{
  await p.evaluate(()=>window.renderTest('App'));await p.getByRole('button',{name:'新建会话分组',exact:true}).click();await p.getByLabel('会话分组名称',{exact:true}).fill('Transport');await p.getByRole('button',{name:'创建分组',exact:true}).click();await p.getByRole('button',{name:'在分组中新建对话 · Transport',exact:true}).waitFor();await p.getByTestId('agent-connect').click();await p.locator('.composer textarea').fill('hello');await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='conversation.remember'));const calls=await p.evaluate(()=>window.__test.calls);assert.equal(calls.find(c=>c.method==='conversation.remember').data.groupId,await p.evaluate(()=>window.__test.chatGroups[0].id));assert(!calls.some(c=>c.method==='worker.request'&&c.data.method==='POST'&&c.data.target==='/api/projects'));
 });
 await check('compact-modules-limit-visible-fields-and-reveal-missing-field',async p=>{
  await p.evaluate(()=>{
   window.openCompactModule=(missing=false)=>{
    const id=missing?'compact-missing':'compact-complete';
    return window.renderTest('AgentTaskPage',{
     key:id,
     task:{id,name:'Compact',provider:'codex',threadId:'thread',
      parameters:Object.fromEntries(Array.from({length:missing?9:10},(_,i)=>['value'+i,i])),
      steps:[{id:'module',title:'Parameters',fields:Array.from({length:10},(_,i)=>({key:'value'+i,label:'Parameter '+i,type:'number',required:true}))}],
      parameterRevision:1,review:{status:'not_run'},artifacts:[]},
     worker:false,environments:[],theme:'dark',onRefresh(){},onError:e=>{throw e;},onRun(){},onCluster(){},onSetup(){},onReview(){},onReplace(){},onAgent(){}
    });
   };
   return window.openCompactModule();
  });
  const heading=p.locator('.visual-step-heading'),visible=p.locator('[data-field]:visible'),details=p.locator('.advanced-field-group'),preview=p.getByTestId('module-field-preview');
  await preview.waitFor();
  assert.equal(await preview.getByRole('button').count(),3);
  assert.equal(await visible.count(),0);
  await heading.click();
  await details.locator(':scope > summary').waitFor();
  assert.equal(await details.evaluate(node=>node.open),false);
  assert.equal(await visible.count(),3);
  await details.locator(':scope > summary').click();
  await p.locator('[data-field=value9] input').waitFor();
  assert.equal(await visible.count(),10);
  await p.evaluate(()=>window.openCompactModule(true));
  const locate=p.getByRole('button',{name:'定位模块缺项 · Parameters',exact:true});
  await locate.waitFor();
  assert.equal(await heading.getAttribute('aria-expanded'),'false');
  assert.equal(await visible.count(),0);
  await heading.click();
  assert.equal(await p.locator('[data-field=value9] input').isVisible(),false);
  assert.equal(await details.evaluate(node=>node.open),false);
  await locate.click();
  await p.locator('[data-field=value9] input').waitFor();
  assert.equal(await details.evaluate(node=>node.open),true);
  await p.waitForFunction(()=>document.activeElement?.closest('[data-field]')?.dataset.field==='value9');
  assert.equal(await p.locator('[data-field=value9] input').inputValue(),'');
 });
 await check('custom-api-manual-model-and-effort-without-discovery',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='models.profiles.list'?[]:method==='models.profiles.save'?(window.__test.custom=data,{...data.profile,revision:1,credentialStored:true}):original(method,data);return window.renderTest('ProviderLogin',{provider:'compatible',onClose:()=>{},onConfigured:()=>{},onError:e=>{throw e;}});});await p.getByTestId('add-api-provider').click();await p.getByTestId('provider-base-url').fill('https://fixture.example/v1');await p.getByTestId('api-model-id-0').fill('manual/vendor-model');await p.getByTestId('provider-api-key').fill('fixture-key');await p.getByTestId('api-model-0').locator('summary').click();await p.getByLabel('配置此模型的推理等级',{exact:true}).check();await p.getByLabel('high API 参数值',{exact:true}).fill('custom_high');await p.getByTestId('save-api-provider').click();await p.waitForFunction(()=>window.__test.custom);assert.equal(await p.evaluate(()=>window.__test.custom.profile.models[0].reasoningEfforts.high),'custom_high');assert.equal(await p.evaluate(()=>window.__test.custom.profile.models[0].id),'manual/vendor-model');assert.equal(await p.getByTestId('provider-api-key').inputValue(),'');
 });
 await check('workspace-choice-is-explicit-and-creates-only-the-selected-import-mode',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='workspace.create'){window.__test.workspaceCreated=data;return {};}return original(method,data);};return window.renderTest('WorkspacePanel',{task:{id:'workspace-test',workspaceChoice:'pending',parameters:{files:[]},authoring:{pendingInputs:['/synthetic/structure.xyz']}},worker:true,busy:false,onRefresh:()=>{},onError:e=>{throw e;}});});await p.getByTestId('workspace-choice').waitFor();assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='workspace.import'||c.method==='workspace.create')),false);await captureTransition(p,{from:'work.workspace',to:'work.workspace',button:'新建工作区 / 工作区名称、目录、导入方式',action:async()=>{
   await p.getByRole('button',{name:'新建工作区',exact:true}).click();
   await p.getByLabel('工作区名称',{exact:true}).fill('Named workspace');
   await p.getByLabel('资产导入方式',{exact:true}).selectOption('link');
  }});
  await captureTransition(p,{from:'work.workspace',to:'work.workspace',button:'创建并使用工作区 / 使用此工作区',action:async()=>{
   await p.getByRole('button',{name:'创建并使用工作区',exact:true}).click();
   await p.waitForFunction(()=>window.__test.workspaceCreated);
  }});
  const request=await p.evaluate(()=>window.__test.workspaceCreated);assert.equal(request.taskId,'workspace-test');assert.equal(request.name,'Named workspace');assert.equal(request.mode,'link');assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='task.execute')),false);
 });
 await check('workspace-existing-selection-and-draft-option-are-explicit',async p=>{
await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='workspace.list')return {status:'ready',taskId:data.taskId,workspaces:[{id:'workspace-existing',name:'Existing workspace'}]};if(['workspace.select','workspace.keepDraft'].includes(method)){window.__test.workspaceAction={method,data};return {};}return original(method,data);};return window.renderTest('WorkspacePanel',{task:{id:'select-test',workspaceChoice:'pending',parameters:{}},worker:true,busy:false,onRefresh:()=>{},onError:e=>{throw e;}});});await p.getByTestId('workspace-choice').locator('summary').filter({hasText:'选择工作区'}).focus();await p.getByRole('tooltip').filter({hasText:'可先将指定的输入复制到当前草稿，也可以选择一个工作区保存副本。'}).waitFor();await p.getByLabel('已有工作区',{exact:true}).selectOption('workspace-existing');await p.getByRole('button',{name:'使用此工作区',exact:true}).click();await p.waitForFunction(()=>window.__test.workspaceAction);assert.deepEqual(await p.evaluate(()=>window.__test.workspaceAction),{method:'workspace.select',data:{taskId:'select-test',workspaceId:'workspace-existing'}});await p.getByRole('button',{name:'沿用草稿目录',exact:true}).click();await p.waitForFunction(()=>window.__test.workspaceAction.method==='workspace.keepDraft');
 });
 await check('workspace-external-input-copy-receipt-in-draft',async p=>{
  const source='~/input/structures/model.xyz',destination='/worker/projects/draft/inputs/import-'+'b'.repeat(64)+'/model.xyz',sha='a'.repeat(64);
  await p.evaluate(({source,destination,sha})=>window.renderTest('WorkspacePanel',{
   task:{id:'input-copy-test',workspaceChoice:'pending',parameters:{},authoring:{imports:[{status:'passed',name:'model.xyz',source,path:destination,mode:'copy',sha256:sha}]}},
   worker:false,busy:false,onRefresh:()=>{},onError:e=>{throw e;},
  }),{source,destination,sha});
  await p.getByTestId('workspace-saved-imports').locator('summary').first().click();
  const receipt=p.getByTestId('workspace-copy-receipt');await receipt.locator('summary').click();
  for(const value of [source,destination,'SHA256 '+sha])await receipt.getByText(value,{exact:true}).waitFor({state:'visible'});
  assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>['workspace.import','workspace.create','task.execute'].includes(c.method))),false);
 });
 await check('workspace-ssh-source-uses-a-remote-path',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>{
   if(method==='workspace.import'){window.__test.remoteImport=data;return {};}return original(method,data);
  };return window.renderTest('WorkspacePanel',{task:{id:'ssh-inputs',workspaceChoice:'workspace',parameters:{},workspace:{id:'named',name:'Named',root:'/worker/inputs',asset_mode:'copy',workerBinding:{kind:'ssh'}}},worker:true,busy:false,onRefresh:()=>{},onError:e=>{throw e;}});});
  await p.getByText('管理工作区文件',{exact:true}).click();
  assert.equal(await p.getByRole('button',{name:'选择并导入文件'}).count(),0);
  await p.getByLabel('输入当前计算资源上的文件路径',{exact:true}).fill('~/external/model.xyz');
  await p.getByRole('button',{name:'导入此文件',exact:true}).click();await p.waitForFunction(()=>window.__test.remoteImport);
  assert.equal(await p.evaluate(()=>window.__test.remoteImport.source),'~/external/model.xyz');
 });
 await check('cluster-base-workspace-is-configured-in-advanced-connection-options',async p=>{
  await p.evaluate(()=>{
   const profile={id:'base-profile',version:1,kind:'ssh',name:'Fixture cluster',host:'fixture.invalid',username:'fixture',port:22,ssh_client:'/usr/bin/ssh',distribution:'Ubuntu',mode:'interactive'};
   const resource={kind:'ssh-connection',status:'selected',selectionId:'selected',connectionId:'base-connection',profileId:profile.id,profileVersion:1,authentication:'verified',workflowReady:true};
   const original=window.studio.invoke;
   window.studio.invoke=async(method,data)=>{
    if(method==='compute.profiles.list')return {profiles:[profile],defaults:{distribution:'Ubuntu',root:'/worker',port:8767,ssh_client:'/usr/bin/ssh'}};
    if(method==='compute.profiles.inventory')return {distributions:['Ubuntu']};
    if(method==='compute.workspace.setup'){
     (window.__test.baseRequests??=[]).push(data);
     if(data.action==='inspect')return {status:'unconfigured',suggested:{name:'基础工作区',directory:'base'}};
     return {status:'ready',workspace:{id:'workspace-'+data.directory,name:data.name,root:'/worker/projects/workspace-'+data.directory+'/inputs',directories:[],asset_mode:'copy'}};
    }
    return original(method,data);
   };
   return window.renderTest('ComputeConnectionChooser',{initialEdit:{profileId:profile.id,profileVersion:1,nonce:'base'},activeResource:resource,onLocal:()=>{},onSsh:()=>{},onClose:()=>{}});
  });
  const advanced=p.getByTestId('compute-base-workspace-advanced');await advanced.waitFor();assert.equal(await advanced.evaluate(e=>e.open),false);
  await advanced.locator('summary').click();await p.getByLabel('基础工作区名称',{exact:true}).fill('Research inputs');await p.getByLabel('基础工作区目录名',{exact:true}).fill('research');
  assert.equal(await p.evaluate(()=>window.__test.baseRequests.some(r=>r.action==='ensure')),false);
  await p.getByRole('button',{name:'设为基础工作区',exact:true}).click();await p.getByTestId('base-workspace-ready').getByText('/worker/projects/workspace-research/inputs',{exact:true}).waitFor();
  assert.deepEqual(await p.evaluate(()=>window.__test.baseRequests.at(-1)),{connectionId:'base-connection',profileId:'base-profile',profileVersion:1,action:'ensure',name:'Research inputs',directory:'research'});
 });
 await check('accounts-global-entry-keeps-login-out-of-conversation-and-project-binding',async p=>{
  await p.evaluate(()=>{localStorage.setItem('studio.section','home');const original=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='agent.login'){window.__test.login=data;return {credentialStored:true,phase:'configured',modelAccess:'not_run'};}return original(method,data);};return window.renderTest('App');});
  await revealWorkspace(p);
  const entry=p.locator('.home-actions').getByRole('button',{name:'账号与 API',exact:true});
  await entry.waitFor();assert.equal(await entry.getAttribute('data-testid'),'open-accounts');
  await entry.click();
  const dialog=p.getByRole('dialog',{name:'账号与 API',exact:true});
  await dialog.getByTestId('account-center').waitFor();
  await dialog.getByRole('button',{name:'DeepSeek API',exact:true}).click();
  const key=dialog.getByTestId('deepseek-api-key');await key.fill('sk-fixture-global-only');
  await dialog.getByRole('button',{name:'保存凭据并连接',exact:true}).click();
  await p.waitForFunction(()=>window.__test.login?.provider==='deepseek');
  assert.equal(await p.getByTestId('agent-provider').inputValue(),'codex');
  assert.equal(await p.evaluate(()=>window.__test.calls.filter(c=>['conversation.remember','conversation.select','agent.bindProject','task.create'].includes(c.method)).length),0);
  await p.waitForFunction(()=>document.querySelector('[data-testid=deepseek-api-key]')?.value==='');
 });
 await check('local-compute-purpose-original-preflight-retry',async p=>{
  await p.evaluate(()=>{
   const original=window.studio.invoke, f=window.__test;
   window.studio.invoke=async(method,data)=>{
    if(method==='task.roadmap.list')return [];
    if(method==='task.roadmap.preview')return {snapshot_sha256:'a'.repeat(64),retry_receipt:'b'.repeat(64),
     snapshot:{task_id:'t',original_request:'Local job',target:{max_seconds:10,environment_id:'env'},initial:{},steps:[],goals:[]}};
    if(method==='task.roadmap.confirm'){f.retried=data;return null;}
    return original(method,data);
   };
   return window.renderTest('RoadmapExecutionPanel',{taskId:'t',revision:'rev',connected:true,disabled:false,configured:true,nodes:[],environments:[],onRun(){}});
  });
  await p.getByTestId('roadmap-execution').locator('summary').first().click();
  await p.getByTestId('roadmap-preview').click();
  await p.getByRole('button',{name:'重新检查并提交原草稿'}).click();
  assert.deepEqual(await p.evaluate(()=>window.__test.retried),{taskId:'t',snapshotSha256:'a'.repeat(64),environments:{},retryReceipt:'b'.repeat(64)});
 });
 await check('project-job-service-policy-and-current-ssh-deployment',async p=>{
  await p.evaluate(()=>window.renderTest('ProjectAuthorizationForm',{
   initialSpec:{name:'Compute',policy:{engines:['gpumd.md'],gpus:[0],max_seconds:60,max_concurrent:2,input_roots:['/input'],environments:['env']}},
   environments:[window.__test.environment],onSubmit:async spec=>{window.__test.savedLocalPolicy=spec;}
  }));
  await p.getByLabel('作业服务算力用途',{exact:true}).selectOption('compute');
  await p.getByLabel('作业服务 CPU 上限',{exact:true}).fill('3');
  await p.getByLabel('作业服务内存上限 · MiB',{exact:true}).fill('3072');
  await p.getByTestId('save-project-authorization').click();
  await p.waitForFunction(()=>window.__test.savedLocalPolicy);
  assert.deepEqual(await p.evaluate(()=>window.__test.savedLocalPolicy.policy.local_compute),{purpose:'compute',cpus:3,memory_mb:3072});
  await p.evaluate(()=>{
   const fixture=window.__test,original=window.studio.invoke;
   fixture.task={id:'ssh-policy',name:'SSH service policy',workflowVersion:2,parameters:{engine:'gpumd.md'},parameterRevision:1,
    deployment:{revision:1,config:{target:'local',projectId:'',targetId:'env',inputSource:'local',directoryName:'ssh-draft',
     maxSeconds:30,gpu:0,resources:{cpus:1,gpus:0,memory_mb:128,queue:'',account:''}}}};
   fixture.deploymentProjects=[{id:'formal',...fixture.savedLocalPolicy}];
   window.studio.invoke=async(method,data)=>{
    if(method==='task.deployment.save'){
     fixture.savedSshDeployment=data;
     fixture.task={...fixture.task,deployment:{...fixture.task.deployment,revision:2,config:data.value}};
     return fixture.task;
    }
    return original(method,data);
   };
   return window.renderTest('DeploymentPanel',{task:fixture.task,worker:true,environments:[fixture.environment],onTask(){},onRun(){},onError(e){throw e;},onRefresh(){}});
  });
  const location=p.getByLabel('计算位置',{exact:true});
  await location.waitFor();
  assert.equal(await location.inputValue(),'local');
  assert.equal(await location.locator('option:checked').innerText(),'当前 SSH 服务器');
  assert.equal(await p.getByLabel('输入来源',{exact:true}).locator('option:checked').innerText(),'当前服务器已登记输入');
  for(const name of ['本地算力用途','作业服务算力用途','cpus','memory_mb'])assert.equal(await p.getByLabel(name,{exact:true}).count(),0);
  await p.getByLabel('部署时长',{exact:true}).fill('45');
  await p.getByTestId('deployment-more-actions').locator('summary').click();
  await p.getByTestId('save-deployment').click();
  await p.waitForFunction(()=>window.__test.savedSshDeployment);
  const {taskId,value:saved}=await p.evaluate(()=>window.__test.savedSshDeployment);
  assert.equal(taskId,'ssh-policy');
  assert.equal(saved.target,'local');assert.equal(saved.targetId,'env');assert.equal(saved.projectId,'');assert.equal(saved.maxSeconds,45);
  assert.equal(saved.localPurpose,undefined);
  assert.deepEqual(saved.resources,{cpus:1,gpus:0,memory_mb:128,queue:'',account:''},'project policy is not copied into the deployment');
  const calls=await p.evaluate(()=>window.__test.calls);
  assert(!calls.some(call=>['task.deployment.createProject','task.deployment.prepare','task.execute','worker.connect'].includes(call.method)));
 });
 await check('accounts-missing-credentials-point-to-global-login-and-preserve-unsent-input',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='agent.account'?{credentialStored:false,modelAccess:'not_run'}:original(method,data);return window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>window.__test.error=String(e),onOpenAccounts:provider=>window.__test.openAccount=provider});});
  await openAgentOptions(p);await p.getByTestId('agent-provider').selectOption('deepseek');
  const composer=p.locator('.composer textarea');await composer.fill('保留此输入');
  await p.getByTestId('agent-connect').click();
  const notice=p.getByTestId('agent-login-required');
  await notice.getByText('请在“账号与 API”中登录或配置此服务商。',{exact:true}).waitFor();
  await notice.getByRole('button',{name:'打开账号与 API',exact:true}).click();
  assert.equal(await p.evaluate(()=>window.__test.openAccount),'deepseek');
  assert.equal(await composer.inputValue(),'保留此输入');
  assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='task.create'||c.method==='agent.login')),false);
 });
 await check('accounts-compatible-api-is-explicit-password-input-without-automatic-guide-sharing',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='models.profiles.list'?[]:method==='models.profiles.save'?(window.__test.login=data,{...data.profile,revision:1,credentialStored:true}):original(method,data);return window.renderTest('ProviderLogin',{provider:'compatible',onClose:()=>{},onConfigured:()=>{},onError:e=>{throw e;}});});await p.getByTestId('add-api-provider').click();await p.getByTestId('provider-base-url').fill('https://gateway.example/v1');await p.getByTestId('api-model-id-0').fill('registered-model');assert.equal(await p.getByTestId('provider-api-key').getAttribute('type'),'password');await p.getByTestId('provider-api-key').fill('fixture-api-secret');assert.equal(await p.getByTestId('provider-public-guides').isChecked(),false);await p.getByTestId('save-api-provider').click();await p.waitForFunction(()=>window.__test.login);const value=await p.evaluate(()=>window.__test.login);assert.equal(value.profile.provider,'compatible');assert.equal(value.profile.baseUrl,'https://gateway.example/v1');assert.equal(value.profile.sharePublicGuides,false);assert.equal(await p.getByTestId('provider-api-key').inputValue(),'');
 });
 await check('deployment-unreviewed-configuration-remains-actionable-without-implicit-preparation',async p=>{
  await p.evaluate(()=>window.renderTest('AgentTaskPage',{task:{id:'configure-first',name:'Configure first',workflowVersion:2,provider:'codex',threadId:'thread',parameters:{engine:'pydyn.md',files:[]},steps:[],parameterRevision:1,review:{status:'not_run'},artifacts:[]},worker:true,environments:[],theme:'dark',onRefresh:()=>{},onError:e=>window.__test.error=String(e),onRun:()=>{},onCluster:()=>{},onSetup:()=>{},onReview:()=>{},onReplace:()=>{},onAgent:()=>{},onDeploy:id=>window.__test.openedDeployment=id}));await p.getByTestId('workflow-run-entry').locator(':scope > summary').click();await p.getByTestId('open-deployment').waitFor();assert.equal(await p.getByTestId('open-deployment').isDisabled(),false);assert.match(await p.getByTestId('deployment-readiness').innerText(),/尚未复核.*可直接运行/);await p.getByTestId('open-deployment').click();assert.equal(await p.evaluate(()=>window.__test.openedDeployment),'configure-first');
  await p.evaluate(()=>{window.__test.task={id:'configure-first',workflowVersion:2,parameters:{engine:'pydyn.md'},parameterRevision:1,review:{status:'not_run'},deployment:{revision:1,config:{target:'local',projectId:'project',targetId:'env',directoryName:'safe',maxSeconds:60,gpu:0,inputSource:'local',resources:{cpus:1,gpus:1,memory_mb:1024,queue:'',account:''}}}};return window.renderTest('DeploymentPanel',{task:window.__test.task,worker:true,projects:[window.__test.project],environments:[window.__test.environment],onTask:()=>{},onRun:()=>{},onError:e=>{throw e;},onRefresh:()=>{}});});await p.waitForFunction(()=>!document.querySelector('[aria-label="部署时长"]').disabled);await p.getByLabel('部署时长',{exact:true}).fill('100');assert.equal(await p.getByTestId('prepare-deployment').isEnabled(),true);assert.equal(await p.getByTestId('execute-deployment').isEnabled(),true);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='task.deployment.prepare'||c.method==='task.execute')),false);
 });
 await check('workflow-file-summaries-hide-paths-and-render-one-file-card-per-input',async p=>{
  await p.evaluate(()=>window.renderTest('AgentTaskPage',{task:{id:'file-summary',workflowVersion:2,name:'Files',provider:'codex',threadId:'thread',parameters:{files:['/home/test/inputs/model.xyz','/home/test/inputs/nep.txt','/home/test/inputs/run.in']},steps:[{id:'inputs',title:'运行参数与文件',fields:[{key:'files',label:'输入文件',type:'list',required:true}]}],parameterRevision:1,review:{status:'not_run'},artifacts:[]},worker:true,environments:[],theme:'dark',onRefresh:()=>{},onError:e=>{throw e;},onRun:()=>{},onCluster:()=>{},onSetup:()=>{},onReview:()=>{},onReplace:()=>{},onAgent:()=>{}}));const preview=p.getByTestId('module-field-preview').getByRole('button');await preview.waitFor();assert(!(await preview.innerText()).includes('/home/'));assert.match(await preview.innerText(),/3.*文件/);await p.locator('.visual-step-heading').click();assert.equal(await p.locator('[data-field="files"] .parameter-file').count(),3);assert.equal(await p.locator('[data-field="files"] .parameter-file strong').first().innerText(),'model.xyz');assert.equal(await p.locator('[data-field="files"] input:visible').count(),0);
 });
 await check('deployment-loading-is-not-a-missing-project-and-keeps-workflow-binding',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='task.deployment.context'?new Promise(resolve=>window.__test.finishCatalog=()=>resolve({taskId:data.taskId,projects:[window.__test.project],environments:[window.__test.environment],clusters:[]})):original(method,data);window.__test.task={id:'loading',name:'Saved workflow',workflowVersion:2,parameters:{engine:'pydyn.md'},parameterRevision:1,review:{status:'ready',parameterRevision:1},deployment:{revision:1,config:{target:'local',projectId:'project',targetId:'env',inputSource:'local',directoryName:'saved',maxSeconds:60,gpu:0,resources:{cpus:1,gpus:1,memory_mb:1024,queue:'',account:''}}}};return window.renderTest('DeploymentPanel',{task:window.__test.task,worker:true,projects:[],environments:[],onTask:()=>{},onRun:()=>{},onError:e=>{throw e;},onRefresh:()=>{}});});
  const state=p.getByTestId('deployment-context-state'),target=p.getByLabel('部署环境',{exact:true});
  await state.getByText('正在读取此流程的计算资源…',{exact:true}).waitFor();
  assert.match(await p.locator('.deployment-page .page-heading').innerText(),/Saved workflow/);
  assert.equal(await target.inputValue(),'env');
  assert.equal(await target.isDisabled(),true);
  assert.equal(await p.getByTestId('prepare-deployment').isDisabled(),true);
  assert.equal(await p.getByTestId('execute-deployment').isDisabled(),true);
  assert.equal(await p.getByText('请选择或创建计算项目',{exact:false}).count(),0);
  await p.waitForFunction(()=>typeof window.__test.finishCatalog==='function');
  await p.evaluate(()=>window.__test.finishCatalog());
  await state.waitFor({state:'detached'});
  assert.equal(await target.inputValue(),'env');
  assert.equal(await target.locator('option:checked').innerText(),'Fixture environment');
  assert.equal(await p.getByLabel('工作目录名',{exact:true}).inputValue(),'saved');
  assert.equal(await p.getByTestId('prepare-deployment').isEnabled(),true);
  assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>['task.deployment.draft','task.deployment.save','task.deployment.prepare','task.execute'].includes(call.method))),false);
 });
 await check('deployment-autosaves-edits-and-restores-local-settings-after-remount-without-preparing',async p=>{
  await p.evaluate(()=>{window.__test.task={id:'durable',name:'Durable workflow',workflowVersion:2,parameters:{engine:'pydyn.md'},parameterRevision:1,review:{status:'ready',parameterRevision:1},deployment:{revision:1,config:{target:'local',projectId:'project',targetId:'env',inputSource:'local',directoryName:'saved',maxSeconds:60,gpu:0,resources:{cpus:1,gpus:1,memory_mb:1024,queue:'',account:''}}}};window.props={task:window.__test.task,worker:true,projects:[window.__test.project],environments:[window.__test.environment],onTask:()=>{},onRun:()=>{},onError:e=>window.__test.error=String(e),onRefresh:()=>window.renderTest('DeploymentPanel',{...window.props,task:window.__test.task})};return window.renderTest('DeploymentPanel',window.props);});
  await p.waitForFunction(()=>!document.querySelector('[data-testid=prepare-deployment]')?.disabled);await p.getByLabel('部署时长',{exact:true}).fill('240');await p.waitForFunction(()=>window.__test.task.deploymentDraft?.config.maxSeconds===240);await p.getByLabel('工作目录名',{exact:true}).fill('recovered-settings');await p.waitForFunction(()=>window.__test.task.deploymentDraft?.config.directoryName==='recovered-settings');await p.evaluate(()=>window.testRoot.render(React.createElement('div',null,'Another view')));await p.locator('[data-testid=deployment-page]').waitFor({state:'detached'});await p.evaluate(()=>window.renderTest('DeploymentPanel',{...window.props,task:window.__test.task}));await p.getByLabel('部署时长',{exact:true}).waitFor();assert.equal(await p.getByLabel('部署时长',{exact:true}).inputValue(),'240');assert.equal(await p.getByLabel('工作目录名',{exact:true}).inputValue(),'recovered-settings');const calls=await p.evaluate(()=>window.__test.calls);assert(calls.some(call=>call.method==='task.deployment.draft'));assert(!calls.some(call=>['task.deployment.prepare','task.execute','task.deployment.save'].includes(call.method)));
 });
 await check('deployment-offline-recovery-is-local-to-the-current-workflow',async p=>{
  await p.evaluate(()=>{window.__test.task={id:'offline-bound',name:'Offline bound workflow',workflowVersion:2,parameters:{engine:'pydyn.md'},review:{status:'ready',parameterRevision:1},parameterRevision:1};window.props={task:window.__test.task,worker:false,projects:[],environments:[],onTask:()=>{},onRun:()=>{},onRefresh:()=>{},onError:e=>window.__test.error=String(e),onReconnect:async()=>{window.__test.reconnects=(window.__test.reconnects||0)+1;}};return window.renderTest('DeploymentPanel',window.props);});await p.getByTestId('deployment-context-state').waitFor();await p.waitForFunction(()=>window.__test.reconnects===1);await p.waitForTimeout(100);assert.equal(await p.evaluate(()=>window.__test.reconnects),1);assert.equal(await p.getByTestId('deployment-project-issue').count(),0);assert.equal(await p.getByTestId('prepare-deployment').isDisabled(),true);assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>call.method==='task.execute')),false);
 });
 await check('deployment-reconnect-rereads-a-stale-online-context-without-a-worker-flag-toggle',async p=>{
  await p.evaluate(()=>{
   const fixture=window.__test,original=window.studio.invoke;
   fixture.contextReads=[];fixture.repaired=false;
   window.studio.invoke=async(method,data)=>{
    if(method==='task.deployment.context'){
     fixture.contextReads.push(data.taskId);
     if(!fixture.repaired)throw Error('Stale service connection');
    }
    return original(method,data);
   };
   fixture.task={id:'stale-online',name:'Bound workflow',workflowVersion:2,parameters:{engine:'pydyn.md'},parameterRevision:1,
    review:{status:'ready',parameterRevision:1},
    deployment:{revision:1,config:{target:'local',projectId:'project',targetId:'env',inputSource:'local',directoryName:'saved',
     maxSeconds:60,gpu:0,resources:{cpus:1,gpus:1,memory_mb:1024,queue:'',account:''}}}};
   return window.renderTest('DeploymentPanel',{task:fixture.task,worker:true,projects:[],environments:[],onTask(){},onRun(){},
    onRefresh(){},onError:e=>fixture.error=String(e),onReconnect:async()=>{fixture.repaired=true;}});
  });
  const contextState=p.getByTestId('deployment-context-state'),target=p.getByLabel('部署环境',{exact:true});
  await contextState.getByTestId('diagnostic-summary').waitFor();
  assert.equal(await p.getByText('Stale service connection',{exact:true}).isVisible(),false);
  await contextState.getByText('完整原始诊断',{exact:true}).click();
  await p.getByText('Stale service connection',{exact:true}).waitFor();
  assert.equal(await p.getByTestId('prepare-deployment').isDisabled(),true);
  await p.getByRole('button',{name:'恢复此流程的连接',exact:true}).click();
  await contextState.waitFor({state:'detached'});
  assert.equal(await p.getByTestId('prepare-deployment').isEnabled(),true);
  assert.match(await p.locator('.deployment-page .page-heading').innerText(),/Bound workflow/);
  assert.equal(await target.inputValue(),'env');
  assert.equal(await target.locator('option:checked').innerText(),'Fixture environment');
  assert.equal(await p.getByLabel('工作目录名',{exact:true}).inputValue(),'saved');
  assert.deepEqual(await p.evaluate(()=>window.__test.contextReads),['stale-online','stale-online']);
  assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>['task.execute','task.deployment.prepare','task.deployment.save'].includes(call.method))),false);
 });
 await check('deployment-entering-a-workflow-cannot-be-replaced-by-a-late-startup-chat-restore',async p=>{
  await p.evaluate(()=>{window.__test.task={id:'intended',provider:'codex',threadId:'intended-thread',projectId:'project',name:'Intended workflow',workflowVersion:2,parameters:{engine:'pydyn.md'},steps:[],missingFields:[],parameterRevision:1,review:{status:'ready',parameterRevision:1}};localStorage.setItem('studio.section','agent-task:intended');const original=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='conversation.list')return new Promise(resolve=>window.__test.finishStartupRestore=()=>resolve([{id:'codex:old-chat',provider:'codex',threadId:'old-chat',name:'Old startup chat',taskId:'other',projectId:'other'}]));if(method==='task.list')return [window.__test.task];return original(method,data);};return window.renderTest('App');});await p.getByTestId('workflow-run-entry').locator(':scope > summary').click();await p.getByTestId('open-deployment').click();await p.getByTestId('deployment-page').waitFor();await p.evaluate(()=>{localStorage.setItem('studio.conversation','codex:old-chat');window.__test.finishStartupRestore();});await p.waitForTimeout(100);assert.match(await p.locator('.deployment-page .page-heading').innerText(),/Intended workflow/);assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>call.method==='conversation.select'&&call.data.id==='codex:old-chat')),false);
 });
 for(const target of ['local','cluster'])await check('deployment-draft-workspace-selects-session-resource-'+target,async p=>{
  await p.evaluate(()=>{
   const fixture=window.__test,original=window.studio.invoke;
   fixture.task={id:'same-task',workflowVersion:2,name:'Bias fixture',provider:'codex',threadId:'bias-thread',projectId:'draft',
    authoring:{projectId:'draft',inputRoot:'/fixture/owned-inputs'},parameters:{engine:'pygas.build',files:['/fixture/run.in']},
    parameterRevision:1,review:{status:'ready',parameterRevision:1}};
   fixture.deploymentProjects=[{...fixture.project,id:'draft',authoring_only:true,policy:{...fixture.project.policy,engines:[]}}];
   fixture.responses={'/api/clusters':()=>[{id:'cluster',name:'Fixture cluster',scheduler:'slurm',version:1,
    queue_targets:[{id:'owned',enabled:true,queue:'short',usage_class:'owned',engines:['pygas.build']},
     {id:'paid',enabled:true,queue:'long',usage_class:'paid',engines:['pygas.build']}]}]};
   fixture.deploymentOperations=[];
   window.studio.invoke=async(method,data)=>{
    if(method==='task.localReview.status'&&data.taskId===fixture.task.id){
     const {id,parameterRevision,provider,threadId}=fixture.task;
     return {taskId:id,scope:'local',status:'not_run',parameterRevision,provider,threadId};
    }
    if(method==='task.deployment.save'){
     fixture.deploymentOperations.push({method,data:structuredClone(data)});
     fixture.task={...fixture.task,deployment:{revision:1,config:structuredClone(data.value)}};
     return fixture.task;
    }
    if(method==='task.deployment.prepare'){
     fixture.deploymentOperations.push({method,data:structuredClone(data)});
     return {...fixture.run,id:'prepared-fixture',status:'draft',snapshots:[]};
    }
    return original(method,data);
   };
   return window.renderTest('DeploymentPanel',{task:fixture.task,worker:true,projects:fixture.deploymentProjects,environments:[fixture.environment],
    onTask(){},onRun(){},onError:e=>fixture.error=String(e),onRefresh(){}});
  });
  const prepare=p.getByTestId('prepare-deployment');
  const execute=p.getByTestId('execute-deployment');
  const targetId=target==='local'?'env':'cluster';
  await p.getByLabel('计算位置',{exact:true}).selectOption(target);
  assert.equal(await prepare.isDisabled(),true);
  assert.equal(await execute.isDisabled(),true);
  await p.getByLabel('部署环境',{exact:true}).selectOption(targetId);
  if(target==='cluster'){
   const queue=p.getByLabel('部署队列环境',{exact:true});
   assert.equal(await queue.locator('option[value=paid]').count(),1);
   assert.notEqual(await queue.inputValue(),'paid');
   await queue.selectOption('paid');
   assert.equal(await p.getByLabel('本次付费说明（可选）',{exact:true}).inputValue(),'');
   const duration=p.getByLabel('部署时长',{exact:true});await duration.fill('');
   assert.equal(await duration.getAttribute('placeholder'),'按站点规定');assert.equal(await prepare.isEnabled(),true);
   assert.deepEqual(await p.evaluate(()=>window.__test.deploymentOperations),[]);
  }
  assert.equal(await p.getByLabel('部署项目',{exact:true}).count(),0);
  assert.equal(await p.getByTestId('deployment-project-setup').count(),0);
  assert.deepEqual(await p.evaluate(()=>window.__test.deploymentOperations),[]);
  await prepare.click();
  await p.getByRole('heading',{name:'输入快照 · draft',exact:true}).waitFor();
  const result=await p.evaluate(()=>({task:window.__test.task,operations:window.__test.deploymentOperations,calls:window.__test.calls,error:window.__test.error}));
  assert.deepEqual(result.operations.map(operation=>operation.method),['task.deployment.save','task.deployment.prepare']);
  assert.equal(result.operations[0].data.taskId,'same-task');
  assert.deepEqual(result.operations[1].data,{taskId:'same-task'});
  assert.equal(result.operations[0].data.value.projectId,'');
  assert.equal(result.operations[0].data.value.target,target);
  assert.equal(result.operations[0].data.value.targetId,targetId);
  if(target==='cluster'){
   assert.equal(result.operations[0].data.value.queueSelection,'policy');
   assert.equal(result.operations[0].data.value.resources.queue_target_id,'paid');
   assert.equal(result.operations[0].data.value.maxSeconds,null);assert.equal(result.operations[0].data.value.paidConditions,undefined);
  }
  assert.equal(result.task.authoring.projectId,'draft');
  assert.deepEqual(result.task.parameters,{engine:'pygas.build',files:['/fixture/run.in']});
  assert.equal(result.error,undefined);
  assert(!result.calls.some(call=>['task.execute','task.create','task.deployment.createProject'].includes(call.method)||
   call.method==='worker.request'&&call.data.method==='POST'&&call.data.target==='/api/projects'));
 });
 await check('deployment-current-ssh-retains-legacy-local-purpose-without-rebinding',async p=>{
  await p.evaluate(()=>{
   const fixture=window.__test,local_compute={purpose:'compute',cpus:2,memory_mb:4096};
   const restricted={...fixture.project,policy:{...fixture.project.policy,local_compute}};
   const allowed={...restricted,id:'allowed',name:'Authorized alternative project',policy:{...restricted.policy,engines:['pygas.build']}};
   fixture.deploymentProjects=[restricted,allowed];
   fixture.task={id:'restricted',projectId:'project',workflowVersion:2,name:'Restricted fixture',parameters:{engine:'pygas.build'},parameterRevision:1,
    review:{status:'ready',parameterRevision:1},deployment:{revision:1,config:{target:'local',localPurpose:'compute',
     projectId:'project',targetId:'env',inputSource:'local',directoryName:'ssh-draft',gpu:0,maxSeconds:60,resources:{cpus:1,gpus:0,memory_mb:256}}}};
   fixture.originalDeployment=structuredClone(fixture.task.deployment);
   return window.renderTest('DeploymentPanel',{task:fixture.task,worker:true,environments:[fixture.environment],
    onTask(){},onRun(){},onError:e=>{throw e;},onRefresh(){}});
  });
  const location=p.getByLabel('计算位置',{exact:true}),target=p.getByLabel('部署环境',{exact:true});
  await location.waitFor();
  assert.equal(await location.inputValue(),'local');
  assert.equal(await location.locator('option:checked').innerText(),'当前 SSH 服务器');
  for(const name of ['本地算力用途','作业服务算力用途','cpus','memory_mb'])assert.equal(await p.getByLabel(name,{exact:true}).count(),0);
  assert.equal(await p.getByTestId('deployment-project-issue').count(),0);
  assert.equal(await p.getByTestId('prepare-deployment').isEnabled(),true);
  assert.equal(await target.isEnabled(),true);assert.equal(await target.locator('option[value=allowed]').count(),0);
  assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>call.method==='task.deployment.draft')),false,'reading does not change the saved configuration');
  await p.getByLabel('工作目录名',{exact:true}).fill('ssh-draft-edited');
  await p.waitForFunction(()=>window.__test.task.deploymentDraft?.config.directoryName==='ssh-draft-edited');
  const result=await p.evaluate(()=>({task:window.__test.task,original:window.__test.originalDeployment,calls:window.__test.calls}));
  const edits=result.calls.filter(call=>call.method==='task.deployment.draft');
  assert.equal(edits.length,1);assert.equal(edits[0].data.taskId,'restricted');
  const draft=edits[0].data.value;
  assert.equal(draft.target,'local');assert.equal(draft.targetId,'env');assert.equal(draft.localPurpose,'compute');
  assert.equal(draft.projectId,'','new draft does not select an alternate project');
  assert.equal(result.task.projectId,'project');assert.deepEqual(result.task.deployment,result.original);
  assert(!result.calls.some(call=>['task.deployment.createProject','task.deployment.prepare','task.deployment.save','task.execute','worker.connect'].includes(call.method)));
 });
 await check('deployment-late-resource-context-cannot-rebind-another-workflow',async p=>{
  await p.evaluate(()=>{
   const fixture=window.__test,original=window.studio.invoke;
   fixture.contextReads=[];
   window.studio.invoke=(method,data)=>{
    if(method!=='task.deployment.context')return original(method,data);
    return new Promise(resolve=>fixture.contextReads.push({requested:data.taskId,finish:taskId=>resolve({
     taskId,projects:[],environments:[{...fixture.environment,id:'env-'+taskId,name:'Environment '+taskId}],clusters:[]
    })}));
   };
   window.openFixtureDeployment=id=>{
    fixture.task={id,name:'Workflow '+id,workflowVersion:2,parameters:{engine:'pydyn.md'},parameterRevision:1,
     review:{status:'ready',parameterRevision:1},deployment:{revision:1,config:{target:'local',targetId:'env-'+id,
      directoryName:'job-'+id,maxSeconds:60,resources:{}}}};
    return window.renderTest('DeploymentPanel',{task:fixture.task,worker:true,projects:[],environments:[],onTask(){},onRun(){},
     onError:e=>{throw e;},onRefresh:()=>{fixture.refreshed=true;}});
   };
   return window.openFixtureDeployment('old');
  });
  const state=p.getByTestId('deployment-context-state'),target=p.getByLabel('部署环境',{exact:true});
  await p.waitForFunction(()=>window.__test.contextReads.length===1);
  await p.evaluate(()=>window.openFixtureDeployment('new'));
  await p.getByText('Workflow new',{exact:false}).waitFor();
  await p.waitForFunction(()=>window.__test.contextReads.length===2);
  await p.evaluate(()=>window.__test.contextReads[1].finish('old'));
  await state.getByText('暂时无法读取此流程的计算环境',{exact:true}).waitFor();
  assert.match(await state.getByTestId('diagnostic-summary').innerText(),/返回的计算资源不属于此流程/);
  await state.getByText('完整原始诊断',{exact:true}).click();
  await state.locator('.diagnostic-raw').filter({hasText:'返回的计算资源不属于此流程，请重新读取。'}).waitFor();
  assert.equal(await target.inputValue(),'env-new');
  assert.equal(await target.locator('option[value=env-old]').count(),0);
  assert.equal(await p.getByTestId('prepare-deployment').isDisabled(),true);
  await state.getByRole('button',{name:'重新读取',exact:true}).click();
  await p.waitForFunction(()=>window.__test.contextReads.length===3);
  await p.evaluate(()=>window.__test.contextReads[2].finish('new'));
  await state.waitFor({state:'detached'});
  await p.evaluate(async()=>{
   window.__test.contextReads[0].finish('old');
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  assert.equal(await target.inputValue(),'env-new');
  assert.equal(await target.locator('option:checked').innerText(),'Environment new');
  assert.equal(await target.locator('option[value=env-old]').count(),0);
  assert.equal(await p.getByLabel('工作目录名',{exact:true}).inputValue(),'job-new');
  assert.equal(await p.getByTestId('prepare-deployment').isEnabled(),true);
  assert.deepEqual(await p.evaluate(()=>window.__test.contextReads.map(read=>read.requested)),['old','new','new']);
  assert.equal(await p.evaluate(()=>window.__test.refreshed),undefined);
  assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>['task.deployment.createProject','task.deployment.save','task.deployment.prepare','task.execute'].includes(call.method))),false);
 });
 for(const mode of ['automatic','explicit'])await check('codex-empty-connection-recovery-'+mode+'-preserves-current-workflow-and-unsent-input',async p=>{
  await p.evaluate(mode=>{
   const original=window.studio.invoke;window.__recoveryErrors=[];window.__recoveryCallbacks=[];window.__recoveryCalls=[];window.__recovered=false;
   window.__test.task={id:'same-workflow',parameters:{temperature:300},artifacts:[{id:'existing-run',kind:'run'}]};
   window.__test.conversation={id:'codex:old',provider:'codex',threadId:'old',name:'Original workflow',taskId:'same-workflow',projectId:'project'};
   const upload={id:'90aedc46-7473-4c23-b161-7a309c3cca61',name:'notes.txt',kind:'text',mimeType:'text/plain',size:20};
   const evidence={...upload,id:'ea25df5c-2d41-4eff-a36c-c4216556b190',name:'selected.log',source:{kind:'log',label:'selected.log',revision:'a'.repeat(64),firstLine:1,lastLine:1}};
   localStorage.setItem('studio.composer.v1.'+JSON.stringify(['codex','thread','old']),JSON.stringify({version:1,text:'',files:[upload,evidence]}));
   function recovered(){
    const conversation={...window.__test.conversation,id:'codex:fresh',threadId:'fresh'};
    window.__recovered=true;
    window.__test.events.forEach(fn=>fn({provider:'codex',method:'studio/conversationContextChanged',params:{oldThreadId:'old',threadId:'fresh',taskId:conversation.taskId,conversation,uploadsRetained:true}}));
    return {thread:{id:'fresh',turns:[]},studioRecovery:{status:'recovered',oldThreadId:'old',conversation,uploadsRetained:true}};
   }
   window.studio.invoke=async(method,data)=>{
    window.__recoveryCalls.push({method,data});
    if(method==='agent.rpc'&&data.method==='thread/resume'){
     await new Promise(resolve=>window.__finishResume=resolve);
     if(mode==='explicit')return {studioRecovery:{status:'required',oldThreadId:'old'}};
     return recovered();
    }
    if(method==='agent.recover')return recovered();
    if(method==='agent.rpc'&&data.method==='thread/read'){if(data.params.threadId!=='fresh')throw Error('Read must use the actual replacement thread');return {thread:{id:'fresh',turns:[]}};}
    if(method==='agent.attachments.preview'){
     if(data.provider!=='codex'||data.threadId!=='fresh'||data.id!==upload.id)throw Error('Attachment preview must use the authorized recovered owner');
     return {file:upload,text:'Original draft notes'};
    }
    return original(method,data);
   };
   return window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>window.__recoveryErrors.push(String(e)),onConversation:c=>window.__recoveryCallbacks.push(c),sessionSelection:{nonce:'restore',conversation:window.__test.conversation}});
  },mode);
  await p.waitForFunction(()=>window.__finishResume);await p.locator('.composer textarea').fill('Keep my unsent parameter clarification');await p.evaluate(()=>window.__finishResume());
  if(mode==='explicit'){
   const recovery=p.getByTestId('conversation-recovery');await recovery.waitFor();
   assert.equal(await p.getByRole('button',{name:'发送',exact:true}).isDisabled(),true);
   await captureState(p,'chat.history.recovery','恢复当前流程对话前，保留已有草稿并停用发送。');
   await p.locator('.composer textarea').press('Enter');assert.equal(await p.evaluate(()=>window.__recoveryCalls.some(c=>c.method==='agent.recover')),false);
   const reconnect=recovery.getByRole('button',{name:'重新建立对话连接',exact:true});assert.equal(await reconnect.count(),1);await reconnect.click();
  }
  await p.waitForFunction(()=>window.__recoveryCallbacks.at(-1)?.threadId==='fresh');assert.equal(await p.locator('.composer textarea').inputValue(),'Keep my unsent parameter clarification');assert.equal(await p.getByTestId('conversation-recovery').count(),0);
  await p.getByText('对话已变化。请重新选取附件。',{exact:true}).waitFor();
  assert.equal(await p.getByTestId('chat-file-chip').count(),1);
  await p.getByTestId('chat-file-chip').getByRole('button',{name:'notes.txt',exact:true}).click();
  await p.getByTestId('chat-file-preview').getByText('Original draft notes',{exact:true}).waitFor();
  assert.deepEqual(await p.evaluate(()=>window.__recoveryErrors),[]);assert.equal(await p.evaluate(()=>window.__recoveryCallbacks.at(-1).taskId),'same-workflow');assert.equal(await p.evaluate(()=>window.__recoveryCalls.some(c=>c.method==='task.create'||c.method==='task.execute'||c.method==='agent.rpc'&&['turn/start','thread/start'].includes(c.data.method))),false);
  assert.deepEqual(await p.evaluate(()=>window.__test.task.parameters),{temperature:300});
 });
 for(const origin of ['manual','review-intent'])await check('codex-missing-history-on-send-'+origin+'-retains-request-and-blocks-automatic-retry',async p=>{
  await p.evaluate(origin=>{
   const original=window.studio.invoke;window.__recoveryErrors=[];window.__sends=0;
   window.studio.invoke=async(method,data)=>{if(method==='agent.rpc'&&data.method==='turn/start'){window.__sends++;return {studioRecovery:{status:'required',oldThreadId:data.params.threadId}};}return original(method,data);};
   return window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>window.__recoveryErrors.push(String(e)),...origin==='review-intent'?{intent:{id:'review-request',autoSend:true,reviewMode:true,text:'My original request'}}:{}});
  },origin);
  await p.getByTestId('agent-connect').click();await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='model/list'));if(origin==='manual'){await p.locator('.composer textarea').fill('My original request');await p.getByRole('button',{name:'发送',exact:true}).click();}await p.getByTestId('conversation-recovery').waitFor();
  assert.equal(await p.locator('.composer textarea').inputValue(),'My original request');assert.equal(await p.getByRole('button',{name:'发送',exact:true}).isDisabled(),true);await p.locator('.composer textarea').press('Enter');assert.equal(await p.evaluate(()=>window.__sends),1);assert.deepEqual(await p.evaluate(()=>window.__recoveryErrors),[]);
 });
 await check('workflow-remount-joins-existing-save-and-keeps-newer-parameter',async p=>{
  await p.evaluate(()=>{window.__test.task={id:'shared-outbox-ui',name:'Same task',parameters:{temperature:300},steps:[],artifacts:[],updatedAt:1};const original=window.studio.invoke;window.__saveReleases=[];window.studio.invoke=async(method,data)=>{if(method==='task.edit'){await new Promise(resolve=>window.__saveReleases.push(resolve));}return original(method,data);};window.__props={worker:false,task:window.__test.task,onError:()=>{},onRefresh:()=>{}};return window.renderTest('AgentTaskPage',window.__props);});
  await p.getByTestId('module-field-preview').getByRole('button').click();await p.locator('[data-field=temperature] input').fill('320');await p.waitForFunction(()=>window.__saveReleases.length===1);
  await p.evaluate(()=>window.testRoot.render(null));await p.getByTestId('agent-task-page').waitFor({state:'detached'});await p.evaluate(()=>window.renderTest('AgentTaskPage',window.__props));await p.getByTestId('module-field-preview').getByRole('button').click();const input=p.locator('[data-field=temperature] input');assert.equal(await input.inputValue(),'320');await input.fill('350');await p.evaluate(()=>window.__saveReleases[0]());await p.waitForFunction(()=>window.__saveReleases.length===2);assert.equal(await input.inputValue(),'350');assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('studio.pending.shared-outbox-ui')).temperature.value),350);
  const status=p.getByTestId('workflow-parameter-status');
  await status.filter({hasText:'保存参数中'}).waitFor();
  await p.evaluate(()=>window.__saveReleases[1]());
  await p.waitForFunction(()=>window.__test.task.parameters.temperature===350&&localStorage.getItem('studio.pending.shared-outbox-ui')===null);
  await status.filter({hasText:'参数已保存'}).waitFor();
  await p.waitForFunction(()=>!document.querySelector('[role=alert]'));
  assert.equal(await input.inputValue(),'350');
  const edits=await p.evaluate(()=>window.__test.calls.filter(call=>call.method==='task.edit').map(call=>[call.data.id,call.data.changes.temperature]));
  assert.deepEqual(edits,[['shared-outbox-ui',320],['shared-outbox-ui',350]]);
 });
 await check('workflow-overlapping-parameter-edits-save-the-last-object',async p=>{
  await p.evaluate(()=>{
   const test=window.__test, original=window.studio.invoke;
   const fields=[['seed','integer'],['training.settings','object'],['training.settings.epochs','integer']]
    .map(([key,type])=>({key,label:key,type,required:false,advanced:false}));
   test.task={id:'overlapping-fields',name:'Training',parameters:{seed:1,training:{settings:{epochs:1}}},
    steps:[{id:'settings',title:'Training settings',fields}],artifacts:[],updatedAt:1};
   window.studio.invoke=async(method,data)=>{
    if(method==='task.edit'&&!test.releaseFirstSave)await new Promise(resolve=>{test.releaseFirstSave=resolve;});
    return original(method,data);
   };
   return window.renderTest('AgentTaskPage',{task:test.task,worker:false,onRefresh(){},onError:e=>{throw e;}});
  });
  await p.locator('.visual-step-heading').filter({hasText:'Training settings'}).click();
  const field=key=>p.locator('[data-field="'+key+'"]');
  await field('seed').locator('input').fill('7');
  await p.waitForFunction(()=>!!window.__test.releaseFirstSave);
  const parent=field('training.settings'), editor=parent.locator('textarea'), leaf=field('training.settings.epochs').locator('input');
  await editor.fill('{"epochs":2}');
  await editor.press('Tab');
  await leaf.fill('3');
  await editor.fill('{"epochs":4}');
  await editor.press('Tab');
  assert.equal(await leaf.inputValue(),'4');
  await p.evaluate(()=>window.__test.releaseFirstSave());
  await p.waitForFunction(()=>localStorage.getItem('studio.pending.overlapping-fields')===null);
  assert.equal(await p.evaluate(()=>window.__test.task.parameters.training.settings.epochs),4);
  assert.equal(await leaf.inputValue(),'4');
 });
 await check('workflow-offline-key-parameters-edit-current-draft-without-compute',async p=>{
  await p.evaluate(()=>{window.__test.task={id:'offline-key',workflowVersion:2,name:'Current workflow',parameters:{temperature:300,seed:1},steps:[{id:'md',title:'MD',fields:[{key:'temperature',label:'Temperature',type:'number',required:true,unit:'K'},{key:'seed',label:'Seed',type:'integer',required:false,advanced:true}]}],artifacts:[],updatedAt:1};return window.renderTest('AgentTaskPage',{worker:false,task:window.__test.task,onError:()=>{},onRefresh:()=>{},onReconnect:()=>{window.__test.reconnected=true;}});});
  await p.getByTestId('workflow-offline').waitFor();const card=p.locator('[data-task-step="md"]'),summary=card.getByTestId('module-field-preview');assert.match(await summary.innerText(),/300/);assert(!(await summary.innerText()).includes('Seed'));
  if(await p.locator('.workflow-native-stage').count())assert.equal(await p.locator('.workflow-native-stage').evaluate(n=>n.open),false);await summary.getByRole('button',{name:/Temperature/}).click();await p.waitForFunction(()=>document.activeElement?.closest('[data-field]')?.getAttribute('data-field')==='temperature');await p.locator('[data-field=temperature] input').fill('345');await p.waitForFunction(()=>window.__test.task.parameters.temperature===345);await card.locator('.visual-step-heading').click();assert.match(await summary.innerText(),/345/);
  await p.getByTestId('workflow-offline').getByRole('button').click();assert.equal(await p.evaluate(()=>window.__test.reconnected),true);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='task.execute'||c.data?.target?.includes('submit'))),false);
 });
 await check('workflow-observation-failure-is-local-retains-history-and-manual-retry',async p=>{
  await p.evaluate(()=>{window.__test.errors=[];window.__test.task={id:'observed-task',name:'Observed',parameters:{temperature:300},artifacts:[{kind:'run',id:'run',preparedRevision:1}],parameterRevision:2,updatedAt:1};window.__test.responses={'/api/run/status':()=>{window.__test.statusReads=(window.__test.statusReads||0)+1;if(window.__test.statusFails)throw Error('Synthetic read unavailable');return {...window.__test.run,status:'succeeded'};}};window.__props={worker:true,task:window.__test.task,onError:e=>window.__test.errors.push(String(e)),onRefresh:()=>{}};return window.renderTest('AgentTaskPage',window.__props);});
  await p.getByTestId('workflow-run-history').waitFor();await p.waitForFunction(()=>window.__test.statusReads>=1);await p.evaluate(()=>window.__test.statusFails=true);await p.getByTestId('workflow-status-unavailable').waitFor();assert.match(await p.getByTestId('workflow-run-history').innerText(),/succeeded/);assert.deepEqual(await p.evaluate(()=>window.__test.errors),[]);
  await p.evaluate(()=>window.__test.statusFails=false);await p.getByTestId('workflow-status-unavailable').getByRole('button').click();await p.getByTestId('workflow-status-unavailable').waitFor({state:'detached'});assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='task.execute')),false);
 });
 for(const delayed of ['resume','read'])await check('conversation-selection-ignores-stale-'+delayed,async p=>{
  await p.evaluate(()=>{
   const original=window.studio.invoke;window.__selectionCallbacks=[];window.__selectionErrors=[];
   window.studio.invoke=async(method,data)=>{
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method)){
     const id=data.params.threadId;
     if(id==='old'&&data.method==='thread/'+window.__delayed)return new Promise(resolve=>window.__finishOld=()=>resolve({thread:{id:'old',name:'Old',turns:[]}}));
     return {thread:{id,name:id,turns:[{items:[{id:'history-'+id,type:'agentMessage',text:'History '+id}]}]}};
    }
    return original(method,data);
   };
   window.__agentProps={planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>window.__selectionErrors.push(String(e)),onConversation:c=>window.__selectionCallbacks.push(c)};
   return window.renderTest('Agent',window.__agentProps);
  });
  await p.getByTestId('agent-connect').click();await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='model/list'));
  await p.evaluate(delayed=>{window.__delayed=delayed;return window.renderTest('Agent',{...window.__agentProps,sessionSelection:{nonce:'old-selection',conversation:{provider:'codex',threadId:'old',projectId:'old-project'}}});},delayed);
  await p.waitForFunction(()=>window.__finishOld);await p.locator('.composer textarea').fill('Must wait for selected conversation');
  assert.equal(await p.getByRole('button',{name:'发送',exact:true}).isDisabled(),true);await p.locator('.composer textarea').press('Enter');
  assert.equal(await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data.method==='turn/start').length),0);
  await p.evaluate(()=>window.renderTest('Agent',{...window.__agentProps,sessionSelection:{nonce:'new-selection',conversation:{provider:'codex',threadId:'new',projectId:'new-project'}}}));
  await p.waitForFunction(()=>window.__selectionCallbacks.at(-1)?.threadId==='new');
  assert.equal(await p.locator('.composer textarea').inputValue(),'');assert.equal(await p.getByRole('button',{name:'发送',exact:true}).isDisabled(),true);
  await p.locator('.composer textarea').fill('New conversation message');await p.evaluate(()=>window.__finishOld());
  await p.waitForFunction(()=>document.querySelector('.chat-scroll')?.textContent.includes('History new'));
  assert.match(await p.locator('.chat-scroll').innerText(),/History new/);assert.equal(await p.evaluate(()=>window.__selectionCallbacks.some(c=>c?.threadId==='old')),false);
  assert.deepEqual(await p.evaluate(()=>window.__selectionErrors),[]);await p.getByRole('button',{name:'发送',exact:true}).click();
  await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='turn/start'));
  assert.equal(await p.evaluate(()=>window.__test.calls.find(c=>c.method==='agent.rpc'&&c.data.method==='turn/start').data.params.threadId),'new');
  assert.equal(await p.evaluate(()=>window.__test.calls.find(c=>c.method==='agent.rpc'&&c.data.method==='turn/start').data.params.input[0].text),'New conversation message');
  await p.evaluate(()=>{window.__delayed='';window.__test.events.forEach(fn=>fn({provider:'codex',method:'turn/completed',params:{threadId:'new',turn:{id:'fixture-turn',status:'completed'}}}));});
  await p.waitForFunction(()=>!document.querySelector('[data-testid=agent-provider]').disabled);
  await p.evaluate(()=>window.renderTest('Agent',{...window.__agentProps,sessionSelection:{nonce:'return-old',conversation:{provider:'codex',threadId:'old',projectId:'old-project'}}}));
  await p.waitForFunction(()=>window.__selectionCallbacks.at(-1)?.threadId==='old');
  assert.equal(await p.locator('.composer textarea').inputValue(),'Must wait for selected conversation');
 });
 await check('agent-composer-reload-restores-exact-thread-without-resend',async p=>{
  const mount=()=>p.evaluate(()=>{
   const original=window.studio.invoke;
   window.studio.invoke=async(method,data)=>method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method)?{model:'fixture-model',thread:{id:data.params.threadId,turns:[]}}:original(method,data);
   localStorage.setItem('studio.conversation','codex:draft-thread');
   return window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>{throw e;},onConversation:c=>{if(c){localStorage.setItem('studio.conversation',c.id);window.__test.selectedThread=c.threadId;}},sessionSelection:{nonce:'draft-selection',conversation:{provider:'codex',threadId:'draft-thread',name:'Draft'}}});
  });
  await mount();await p.waitForFunction(()=>window.__test.selectedThread==='draft-thread');await p.locator('.composer textarea').fill('未发送的界面恢复测试草稿');
  await p.reload();await p.waitForFunction(()=>window.renderTest);await mount();await p.waitForFunction(()=>window.__test.selectedThread==='draft-thread');
  assert.equal(await p.locator('.composer textarea').inputValue(),'未发送的界面恢复测试草稿');
  assert.equal(await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data.method==='turn/start').length),0);
 });
 await check('agent-composer-pending-ack-retains-newer-typing',async p=>{
  await p.evaluate(()=>{
   const original=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='agent.rpc'&&data.method==='turn/start'){window.__test.calls.push({method,data});return new Promise(resolve=>window.__test.ackMessage=()=>resolve({turn:{id:'fixture-turn'}}));}return original(method,data);};
   return window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>{throw e;},onConversation:c=>{if(c)localStorage.setItem('studio.conversation',c.id);}});
  });
  await p.getByTestId('agent-connect').click();await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='model/list'));
  await p.locator('.composer textarea').fill('Submitted message');await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>typeof window.__test.ackMessage==='function');
  assert.equal(await p.locator('.composer textarea').inputValue(),'Submitted message');await p.locator('.composer textarea').fill('Newer unsent draft');await p.evaluate(()=>window.__test.ackMessage());
  await p.evaluate(()=>window.__test.events.forEach(fn=>fn({provider:'codex',method:'turn/completed',params:{threadId:'fixture-thread',turn:{id:'fixture-turn',status:'completed'}}})));
  await p.waitForFunction(()=>!document.querySelector('[data-testid=agent-provider]').disabled);
  assert.equal(await p.locator('.composer textarea').inputValue(),'Newer unsent draft');
  const sent=await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data.method==='turn/start'));assert.equal(sent.length,1);assert.equal(sent[0].data.params.input[0].text,'Submitted message');
 });
 await check('agent-composer-targeted-prefill-follows-selected-owner',async p=>{
  await p.evaluate(()=>{
   const original=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method)?{model:'fixture-model',thread:{id:data.params.threadId,turns:[]}}:original(method,data);
   window.__draftProps={planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>{throw e;},onConversation:c=>{if(c)window.__test.selectedThread=c.threadId;}};
   return window.renderTest('Agent',{...window.__draftProps,sessionSelection:{nonce:'first',conversation:{provider:'codex',threadId:'first'}}});
  });
  await p.waitForFunction(()=>window.__test.selectedThread==='first');await p.locator('.composer textarea').fill('Keep my first conversation draft');
  await p.evaluate(()=>{window.__draftIntent={id:'target-discussion',provider:'codex',threadId:'second',text:'Discuss the target CV before writing code'};return window.renderTest('Agent',{...window.__draftProps,sessionSelection:{nonce:'second',conversation:{provider:'codex',threadId:'second'}},intent:window.__draftIntent});});
  await p.waitForFunction(()=>window.__test.selectedThread==='second');assert.equal(await p.locator('.composer textarea').inputValue(),'Discuss the target CV before writing code');
  await p.locator('.composer textarea').fill('Newer second conversation draft');
  await p.evaluate(()=>window.renderTest('Agent',{...window.__draftProps,sessionSelection:{nonce:'return-first',conversation:{provider:'codex',threadId:'first'}},intent:window.__draftIntent}));
  await p.waitForFunction(()=>window.__test.selectedThread==='first');assert.equal(await p.locator('.composer textarea').inputValue(),'Keep my first conversation draft');
  await p.evaluate(()=>window.renderTest('Agent',{...window.__draftProps,sessionSelection:{nonce:'return-second',conversation:{provider:'codex',threadId:'second'}},intent:window.__draftIntent}));
  await p.waitForFunction(()=>window.__test.selectedThread==='second');assert.equal(await p.locator('.composer textarea').inputValue(),'Newer second conversation draft');
  assert.equal(await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data.method==='turn/start').length),0);
 });
 await check('conversation-selection-survives-late-initial-state-and-provider-connect',async p=>{
  await p.evaluate(()=>{
   const original=window.studio.invoke;window.__selectionErrors=[];window.__selectionCallbacks=[];
   window.studio.invoke=async(method,data)=>{
    if(method==='state')return new Promise(resolve=>window.__finishInitial=()=>resolve({settings:{agentProvider:'codex'},threads:[]}));
    if(method==='agent.connect'&&data.provider==='codex')return new Promise(resolve=>window.__finishConnect=()=>resolve({tools:{status:'ready',count:26}}));
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {thread:{id:data.params.threadId,name:'Selected DeepSeek',turns:[]}};
    return original(method,data);
   };
   window.__agentProps={planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>window.__selectionErrors.push(String(e)),onConversation:c=>window.__selectionCallbacks.push(c)};
   return window.renderTest('Agent',window.__agentProps);
  });
  await p.waitForFunction(()=>window.__finishInitial);await p.getByTestId('agent-connect').click();await p.waitForFunction(()=>window.__finishConnect);
  await p.evaluate(()=>window.renderTest('Agent',{...window.__agentProps,sessionSelection:{nonce:'deepseek-selection',conversation:{provider:'deepseek',threadId:'selected-deepseek',projectId:'project'}}}));
  await p.waitForFunction(()=>window.__selectionCallbacks.at(-1)?.threadId==='selected-deepseek');
  await p.evaluate(()=>{window.__finishConnect();window.__finishInitial();});await p.waitForFunction(()=>!document.querySelector('[data-testid=agent-provider]').disabled);
  assert.equal(await p.getByTestId('agent-provider').inputValue(),'deepseek');assert.deepEqual(await p.evaluate(()=>window.__selectionErrors),[]);
  await p.locator('.composer textarea').fill('Continue this DeepSeek conversation');await p.getByRole('button',{name:'发送',exact:true}).click();
  await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='turn/start'));
  assert.deepEqual(await p.evaluate(()=>{const c=window.__test.calls.find(c=>c.method==='agent.rpc'&&c.data.method==='turn/start');return [c.data.provider,c.data.params.threadId];}),['deepseek','selected-deepseek']);
 });
 await check('automatic-skill-status-belongs-to-current-conversation',async p=>{
  await p.evaluate(()=>window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:()=>{}}));await p.getByTestId('agent-connect').click();await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='model/list'));await p.locator('.composer textarea').fill('hello');await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='turn/start'));
  await p.evaluate(()=>window.__test.events.forEach(fn=>fn({method:'studio/skillsLoaded',provider:'codex',params:{requestId:window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data?.method==='turn/start').at(-1)?.data.params.studioTurnRequestId,threadId:'fixture-thread',status:'passed',names:['pygas-workflow'],source:'/fixture/pygas',attachments:[{name:'SKILL.md'}]}})));await p.locator('.agent-auto-skills').waitFor();await captureTransition(p,{from:'chat.turn.guidance',to:'chat.turn.guidanceOpen',button:'任务指导概要',action:async()=>{await p.locator('.agent-auto-skills summary').click();assert.match(await p.locator('.agent-auto-skills').innerText(),/fixture\/pygas/);}});
  await p.evaluate(()=>window.__test.events.forEach(fn=>fn({method:'turn/completed',provider:'codex',params:{threadId:'fixture-thread',turn:{id:'fixture-turn',status:'completed'}}})));await p.getByRole('button',{name:'新会话',exact:true}).click();assert.equal(await p.locator('.agent-auto-skills').count(),0);
 });
 await check('science-review-opens-separate-deployment-module',async p=>{
  await p.evaluate(()=>{window.__test.task={id:'science-v2',workflowVersion:2,provider:'codex',threadId:'fixture-thread',name:'Single walker MetaD',parameters:{engine:'gpumd.sampling',files:['/fixture/run.in'],sampling:{walkers:1}},steps:[],missingFields:[],artifacts:[],parameterRevision:1,review:{status:'ready',parameterRevision:1},updatedAt:1};return window.renderTest('AgentTaskPage',{worker:true,task:window.__test.task,environments:[],theme:'dark',onError:e=>{throw e;},onRun:()=>{},onCluster:()=>{},onSetup:()=>{},onAgent:()=>{},onReview:()=>{},onReplace:()=>{},onRefresh:()=>{},onDeploy:id=>window.__test.deployed=id});});
  await p.getByTestId('workflow-run-entry').locator(':scope > summary').click();await p.getByTestId('open-deployment').waitFor();assert.equal(await p.getByTestId('execute-workflow').count(),0);assert.equal(await p.getByTestId('open-deployment').isDisabled(),false);await p.getByTestId('open-deployment').click();assert.equal(await p.evaluate(()=>window.__test.deployed),'science-v2');assert(!(await p.getByTestId('visual-flow').innerText()).includes('队列'));
 });
 await check('deployment-form-edits-queue-without-changing-science',async p=>{
  await p.evaluate(()=>{
   const fixture=window.__test,original=window.studio.invoke;
   fixture.task={id:'deploy-v2',workflowVersion:2,name:'MetaD',parameters:{engine:'gpumd.sampling',files:['/fixture/run.in']},
    parameterRevision:1,review:{status:'ready',parameterRevision:1},artifacts:[]};
   fixture.responses={'/api/clusters':()=>[{id:'cluster',name:'Fixture cluster',queue:'short'}]};
   window.studio.invoke=async(method,data)=>{
    if(method==='task.deployment.save'){
     fixture.deployment=structuredClone(data);
     fixture.task={...fixture.task,deployment:{revision:1,config:structuredClone(data.value)}};
     return fixture.task;
    }
    return original(method,data);
   };
   return window.renderTest('DeploymentPanel',{task:fixture.task,worker:true,projects:[fixture.project],environments:[],
    onTask(){},onRun(){},onError:e=>{throw e;},onRefresh(){}});
  });
  await p.getByLabel('计算位置',{exact:true}).selectOption('cluster');
  await p.getByLabel('部署环境',{exact:true}).selectOption('cluster');
  await p.getByLabel('部署队列',{exact:true}).fill('short-test');
  await p.getByLabel('工作目录名',{exact:true}).fill('metad-short');
  const more=p.getByTestId('deployment-more-actions');
  await more.locator(':scope > summary').click();
  const save=more.getByTestId('save-deployment');assert.equal(await save.count(),1);
  await save.click();
  await p.getByText('运行设置已保存',{exact:true}).waitFor();
  const data=await p.evaluate(()=>({saved:window.__test.deployment,parameters:window.__test.task.parameters,
   revision:window.__test.task.parameterRevision,calls:window.__test.calls}));
  assert.equal(data.saved.taskId,'deploy-v2');
  assert.equal(data.saved.value.projectId,'');
  assert.equal(data.saved.value.targetId,'cluster');
  assert.equal(data.saved.value.resources.queue,'short-test');
  assert.equal(data.saved.value.directoryName,'metad-short');
  assert.deepEqual(data.parameters,{engine:'gpumd.sampling',files:['/fixture/run.in']});
  assert.equal(data.revision,1);
  assert.equal(await p.getByTestId('execute-deployment').isEnabled(),true);
  assert(!data.calls.some(call=>['task.edit','task.deployment.prepare','task.execute','task.deployment.createProject'].includes(call.method)));
  await p.screenshot({path:path.join(out,'deployment-separate.png')});
 });
 await check('deployment-and-result-controls-support-English',async p=>{
  await p.evaluate(async()=>{const {setLanguage}=await import('/frontend/ui/i18n.ts');setLanguage('en');window.__test.task={id:'english',workflowVersion:2,name:'MetaD',parameters:{engine:'gpumd.sampling'},parameterRevision:1,review:{status:'ready',parameterRevision:1}};return window.renderTest('DeploymentPanel',{task:window.__test.task,worker:true,projects:[window.__test.project],environments:[],onTask:()=>{},onRun:()=>{},onError:e=>{throw e;},onRefresh:()=>{}});});
  await p.getByRole('heading',{name:'Run settings',exact:true}).waitFor();await p.getByLabel('Compute location',{exact:true}).selectOption('cluster');assert.equal(await p.getByLabel('Deployment queue').count(),1);assert.equal(await p.getByTestId('prepare-deployment').innerText(),'Prepare input snapshot');await p.evaluate(()=>window.renderTest('ClusterResults',{run:{id:'english-run',status:'succeeded'},onError:e=>{throw e;}}));await p.getByRole('button',{name:'Retrieve results',exact:true}).waitFor();
 });
 await check('deployment-reconcile-recovers-unknown-without-resubmission',async p=>{
  await p.evaluate(()=>{window.__test.task={id:'unknown-deploy',workflowVersion:2,name:'MetaD',parameters:{engine:'gpumd.sampling',files:['/fixture/run.in']},parameterRevision:1,review:{status:'ready',parameterRevision:1},artifacts:[{id:'run',kind:'cluster-run'}],execution:{phase:'unknown',artifactId:'run'},deployment:{revision:1,config:{target:'cluster',projectId:'project',targetId:'cluster',inputSource:'local',directoryName:'test',maxSeconds:60,resources:{queue:'short',cpus:1,gpus:1,memory_mb:4096}},prepared:{artifactId:'run',parameterRevision:1,deploymentRevision:1}}};window.__test.responses={'/api/cluster/status':()=>({...window.__test.run,kind:'cluster-run',status:'queued',snapshots:[],script:'# fixture'})};window.oldInvoke=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='task.linkRun'){window.__test.reconciled=data;window.__test.task.execution={phase:'confirmed',artifactId:'run',status:'queued'};return window.__test.task;}return window.oldInvoke(method,data);};window.props={task:window.__test.task,worker:true,projects:[window.__test.project],environments:[],onTask:()=>{},onRun:()=>{},onError:e=>{throw e;},onRefresh:()=>window.renderTest('DeploymentPanel',{...window.props,task:{...window.__test.task}})};return window.renderTest('DeploymentPanel',window.props);});
  await p.waitForFunction(()=>window.__test.reconciled);assert.equal(await p.evaluate(()=>window.__test.task.execution.phase),'confirmed');assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='task.execute'||c.data?.target==='/api/cluster/submit')),false);assert.equal(await p.getByTestId('execute-deployment').isDisabled(),true);
 });
 await check('deepseek-key-login-is-masked-and-does-not-ask-for-cli',async p=>{
  await p.evaluate(()=>{window.originalInvoke=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='agent.account'?{credentialStored:false,modelAccess:'not_run'}:method==='agent.login'?((window.__test.login=data),{credentialStored:true,modelAccess:'not_run'}):window.originalInvoke(method,data);return window.renderTest('ProviderLogin',{provider:'deepseek',onClose:()=>{},onConfigured:()=>window.__test.configured=true,onError:e=>{throw e;}});});
  await p.getByTestId('deepseek-api-key').waitFor();assert.equal(await p.getByTestId('deepseek-api-key').getAttribute('type'),'password');assert.equal(await p.getByRole('dialog').getByRole('button',{name:/安装.*CLI/i}).count(),0);assert.equal(await p.getByRole('button',{name:'保存凭据并连接',exact:true}).isDisabled(),true);await p.getByTestId('deepseek-api-key').fill('sk-fixture-only-local-key');await p.getByRole('button',{name:'保存凭据并连接',exact:true}).click();await p.waitForFunction(()=>window.__test.configured);const login=await p.evaluate(()=>window.__test.login);assert.deepEqual(login,{provider:'deepseek',apiKey:'sk-fixture-only-local-key'});assert.equal(await p.getByTestId('deepseek-api-key').inputValue(),'');assert(!(await p.getByRole('dialog').innerText()).includes('sk-fixture-only-local-key'));
 });
 await check('deepseek-provider-fast-mode-and-project-workflow-request',async p=>{
  await p.evaluate(()=>{window.originalInvoke=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='agent.account')return {credentialStored:true,modelAccess:'not_run'};if(method==='agent.rpc'&&data.method==='model/list')return {data:[{model:'deepseek-flash',isDefault:true,supportedReasoningEfforts:['none','low','high','max'].map(reasoningEffort=>({reasoningEffort})),defaultReasoningEffort:'none'}]};return window.originalInvoke(method,data);};return window.renderTest('Agent',{planningMode:true,onPlanningModeChange:()=>{},context:'fixture',onError:e=>{throw e;},projectId:'project'});});
  await openAgentOptions(p);
  await p.getByTestId('agent-provider').selectOption('deepseek');
  await p.getByRole('button',{name:'连接 DeepSeek API',exact:true}).click();
  await p.locator('[data-testid="composer-model"][data-effort="none"]').waitFor();
  await p.getByTestId('composer-model').click();
  await p.getByTestId('composer-model-menu').locator('button[data-model="deepseek-flash"]').click();
  const efforts=p.getByTestId('composer-effort').getByRole('menuitemradio');
  await efforts.first().waitFor();
  assert.equal(await efforts.count(),4);
  await p.getByTestId('composer-effort').locator('button[data-effort="low"]').click();
  await p.locator('.composer textarea').fill('设置分子动力学流程');
  await p.getByRole('button',{name:'发送',exact:true}).click();
  await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='turn/start'));
  const observed=await p.evaluate(()=>({calls:window.__test.calls,conversation:window.__test.conversation,task:window.__test.task}));
  const rpc=method=>observed.calls.filter(call=>call.method==='agent.rpc'&&call.data.method===method).map(call=>call.data);
  const turns=rpc('turn/start'),threads=rpc('thread/start');
  assert.equal(turns.length,1);assert.equal(threads.length,1);
  const [request]=turns;
  assert.equal(request.provider,'deepseek');assert.equal(request.params.model,'deepseek-flash');assert.equal(request.params.effort,'low');
  assert.equal(request.params.planningMode,true);assert.equal(request.params.reviewMode,false);
  assert.equal(request.params.input[0].text,'设置分子动力学流程');
  assert.equal(request.params.studioTaskId,undefined);
  assert.equal(threads[0].provider,'deepseek');assert.equal(threads[0].params.studioPlanningThread,undefined);
  assert.equal(observed.task,undefined);
  assert.equal(observed.conversation.taskId,null);
  assert.equal(observed.conversation.projectId,'project');assert.equal(observed.conversation.threadId,request.params.threadId);
  assert.deepEqual(observed.calls.filter(call=>call.method==='conversation.remember').map(({data})=>({provider:data.provider,projectId:data.projectId,threadId:data.threadId,planningMode:data.planningMode})),
   [{provider:'deepseek',projectId:'project',threadId:request.params.threadId,planningMode:true}]);
  assert(!observed.calls.some(call=>['task.create','task.execute','worker.request'].includes(call.method)));
  await p.screenshot({path:path.join(out,'deepseek-agent.png')});
 });
 await check('deepseek-english-login-uses-official-api',async p=>{
  await p.evaluate(()=>{window.originalInvoke=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='agent.account'?{modelAccess:'not_run'}:window.originalInvoke(method,data);return window.renderTest('SettingsPage',{settings:{...window.__test.settings,language:'en'},onChange:()=>{},onClose:()=>{},onError:e=>{throw e;}});});
  // Set language through the application's normal control before mounting the sign-in panel.
  await p.getByRole('button',{name:'语言',exact:true}).click();await p.locator('.settings-content select').selectOption('en');await p.evaluate(()=>window.renderTest('ProviderLogin',{provider:'deepseek',onClose:()=>{},onConfigured:()=>{},onError:e=>{throw e;}}));await p.getByTestId('deepseek-api-key').waitFor();assert.equal(await p.getByRole('dialog').getByRole('button',{name:/install.*CLI/i}).count(),0);assert.equal(await p.getByRole('dialog').getByRole('textbox').first().inputValue(),'https://api.deepseek.com');
 });
 await check('deployment-input-review-resets-for-a-new-snapshot',async p=>{
  await p.evaluate(()=>{window.__test.project.policy.engines.push('gpumd.sampling');window.__test.project.policy.clusters=['cluster'];window.__test.task={id:'receipt',workflowVersion:2,name:'MetaD',parameters:{engine:'gpumd.sampling',files:['/fixture/run.in']},parameterRevision:1,review:{status:'ready',parameterRevision:1},artifacts:[],deployment:{revision:1,config:{target:'cluster',projectId:'project',targetId:'cluster',inputSource:'local',directoryName:'test',maxSeconds:60,resources:{queue:'short',cpus:1,gpus:1,memory_mb:4096}},prepared:{artifactId:'run',parameterRevision:1,deploymentRevision:1}}};window.__test.responses={'/api/clusters':()=>[{id:'cluster',name:'Fixture cluster'}],'/api/cluster/status':()=>({...window.__test.run,id:window.__test.task.deployment.prepared.artifactId,kind:'cluster-run',status:'draft',snapshots:[{name:'run.in',sha256:'fixture-hash',size:1}],script:'# fixture'})};window.oldInvoke=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='task.linkRun'?window.__test.task:window.oldInvoke(method,data);window.props={task:window.__test.task,worker:true,projects:[window.__test.project],environments:[],onTask:()=>{},onRun:()=>{},onError:e=>{throw e;},onRefresh:()=>{}};return window.renderTest('DeploymentPanel',window.props);});
  await p.getByTestId('review-input-snapshots').check();assert.equal(await p.getByTestId('execute-deployment').isDisabled(),false);
  await p.evaluate(()=>{window.__test.task={...window.__test.task,parameterRevision:2,review:{status:'ready',parameterRevision:2},deployment:{...window.__test.task.deployment,prepared:{artifactId:'run-new',parameterRevision:2,deploymentRevision:1}}};return window.renderTest('DeploymentPanel',{...window.props,task:window.__test.task});});
  await p.getByTestId('review-input-snapshots').waitFor();await p.waitForFunction(()=>!document.querySelector('[data-testid=review-input-snapshots]')?.checked);assert.equal(await p.getByTestId('execute-deployment').isEnabled(),true);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='task.execute')),false);
 });
 await check('cluster-results-collect-hashes-without-submitting',async p=>{
  await p.evaluate(()=>{window.__test.responses={'/api/cluster/collect':()=>({files:[{id:'asset',name:'simulation/thermo.out',size:8,sha256:'actual-fixture-hash'}],manifest:{transfer_status:'passed'}}),'/api/cluster/result':()=>({name:'simulation/thermo.out',text:'0 300 0'})};return window.renderTest('ClusterResults',{run:{id:'first',status:'running'},onError:e=>{throw e;}});});
  assert.equal(await p.getByTestId('collect-cluster-results').isDisabled(),true);await p.evaluate(()=>window.renderTest('ClusterResults',{run:{id:'first',status:'succeeded'},onError:e=>{throw e;}}));await p.getByTestId('collect-cluster-results').click();await p.getByTestId('collection-status').waitFor();assert.match(await p.getByTestId('cluster-results').innerText(),/actual-fixture-hash/);await p.getByRole('button',{name:/simulation\/thermo.out/}).click();await p.locator('.cluster-results pre').waitFor();assert.equal(await p.locator('.cluster-results pre').innerText(),'0 300 0');
  await p.evaluate(()=>window.renderTest('ClusterResults',{run:{id:'second',status:'succeeded'},onError:e=>{throw e;}}));await p.waitForFunction(()=>!document.querySelector('[data-testid=collection-status]'));assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.data?.target==='/api/cluster/submit')),false);
 });
 await check('legacy-prose-draft-restores-with-blockers',async p=>{
  await p.evaluate(async()=>{window.__test.task={id:'legacy',provider:'codex',threadId:'fixture-thread',name:'Legacy draft',parameters:{md:{temperature:300}},plan:[{step:'审阅输入'}],missingFields:['确认实际结构与 CV 原子编号。','md.structure_file'],artifacts:[],updatedAt:1};await window.renderTest('AgentTaskPage',{worker:false,task:window.__test.task,environments:[],theme:'dark',onError:e=>{throw e;},onRun:()=>{},onCluster:()=>{},onSetup:()=>{},onAgent:()=>{},onReview:()=>{},onReplace:()=>{},onRefresh:()=>{}});});
  await p.getByTestId('workflow-requirements').click();assert.match(await p.locator('.workflow-requirements[open]').innerText(),/确认实际结构/);assert.equal(await p.getByTestId('execute-workflow').isDisabled(),true);
  if(await p.locator('.visual-step-heading').last().getAttribute('aria-expanded')==='false')await p.locator('.visual-step-heading').last().click();await p.locator('[data-field="md.temperature"] input').fill('345');await p.waitForFunction(()=>window.__test.task.parameters.md.temperature===345);assert.equal(await p.getByTestId('workflow-requirements').isVisible(),true);
 });
 await check('broken-workflow-keeps-sidebar-and-agent',async p=>{
  await p.evaluate(async()=>{window.studio.originalInvoke=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='task.list'?[{id:'broken',provider:'codex',name:'Invalid persisted draft',steps:[{id:'invalid',title:'Invalid',fields:[{key:'__proto__.polluted',type:'text',label:'Invalid',required:true}]}],parameters:{},artifacts:[]}]:window.studio.originalInvoke(method,data);localStorage.setItem('studio.section','agent-task:broken');await window.renderTest('App');});
  await p.getByTestId('view-error').waitFor();assert.equal(await p.locator('.sidebar').isVisible(),true);assert.equal(await p.locator('.agent-panel').isVisible(),true);
  await captureTransition(p,{from:'app.crash',to:'app.home',button:'返回工作台',action:async()=>{await p.getByTestId('view-error').getByRole('button',{name:'返回工作台',exact:true}).click();await p.locator('.home-page').waitFor();assert.equal(await p.getByTestId('view-error').count(),0);}});
 });
 await check('pending-draft-survives-remount-and-retry',async p=>{
  await p.evaluate(async()=>{localStorage.setItem('studio.pending.outbox',JSON.stringify({temperature:{seq:1,value:345}}));window.__test.task={id:'outbox',provider:'codex',threadId:'fixture-thread',parameters:{temperature:300},steps:[],artifacts:[],updatedAt:1};await window.renderTest('AgentTaskPage',{worker:false,task:window.__test.task,environments:[],theme:'dark',onError:()=>{},onRun:()=>{},onCluster:()=>{},onSetup:()=>{},onAgent:()=>{},onReview:()=>{},onReplace:()=>{},onRefresh:()=>{}});});
  await p.getByRole('button',{name:'重试保存',exact:true}).waitFor();await p.getByRole('button',{name:'重试保存',exact:true}).click();await p.waitForFunction(()=>window.__test.task.parameters.temperature===345);assert.equal(await p.evaluate(()=>localStorage.getItem('studio.pending.outbox')),null);assert.equal(await p.getByTestId('execute-workflow').isDisabled(),true);
 });
 await check('workflow-stage-filter-and-missing-focus',async p=>{
  await p.evaluate(async()=>{window.__test.task={id:'filter',provider:'codex',threadId:'fixture-thread',parameters:{temperature:300,structure_file:null},steps:[{id:'thermal',title:'温度设置',fields:[{key:'temperature',label:'温度',type:'number',required:true}]},{id:'input',title:'结构输入',fields:[{key:'structure_file',label:'初始结构',type:'file',required:true}]}],artifacts:[],updatedAt:1};await window.renderTest('AgentTaskPage',{worker:true,task:window.__test.task,environments:[],theme:'dark',onError:()=>{},onRun:()=>{},onCluster:()=>{},onSetup:()=>{},onAgent:()=>{},onReview:()=>{},onReplace:()=>{},onRefresh:()=>{}});});
  await p.getByRole('region',{name:'模块步骤与参数'}).waitFor();assert.match(await p.getByTestId('workflow-parameter-status').innerText(),/1/);await p.getByLabel('只看缺项').check();assert.equal(await p.locator('.visual-flow-step').count(),1);await p.getByLabel('搜索流程参数').fill('temperature');assert.equal(await p.locator('.visual-flow-step').count(),0);await p.getByRole('button',{name:'定位缺项 · 1'}).click();await p.waitForFunction(()=>document.activeElement?.closest('[data-field]')?.getAttribute('data-field')==='structure_file');await p.screenshot({path:path.join(out,'workflow-round2.png')});
 });
 await check('current-labels-preserve-existing-run-status-and-call-ready-ready',async p=>{
  await p.evaluate(async()=>{
   const {toolActivity}=await import('/frontend/features/conversations/tool-activity.mjs');
   const {default:ConversationMessages}=await import('/frontend/features/conversations/ConversationMessages.tsx');
   const {Badge}=await import('/frontend/ui/Dialogs.tsx');
   const item={tool:'run_status',status:'completed',result:{structuredContent:{id:'existing-run',engine:'pydyn.md',status:'failed',validation:{status:'failed'}}}};
   const message={id:'status-receipt',role:'tool',text:item.tool,toolName:item.tool,activity:toolActivity(item)};
   const actions={run:id=>window.__test.openedExistingRun=id};
   window.testRoot.render(React.createElement('div',null,React.createElement(ConversationMessages,{messages:[message],actions,language:'zh-CN'}),React.createElement(Badge,{status:'ready'})));
  });
  assert.equal(await p.locator('[data-status="ready"]').innerText(),'就绪');
  await p.getByTestId('tool-group-actions').getByRole('button',{name:'查看运行记录',exact:true}).click();
  assert.equal(await p.evaluate(()=>window.__test.openedExistingRun),'existing-run');
  await p.getByTestId('tool-group').locator('summary').filter({hasText:'查询任务状态'}).click();
  const activity=p.getByTestId('tool-activity');
  await activity.getByText('运行记录已更新',{exact:true}).waitFor();
  assert.equal(await activity.getByRole('button',{name:'查看运行记录',exact:true}).isEnabled(),true);
  await activity.getByText('查看工具详情',{exact:true}).click();
  assert.match(await activity.locator('pre').innerText(),/"status": "failed"/);
  assert.equal(await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute').length),0);
  await p.screenshot({path:path.join(out,'existing-run-status.png')});
 });
 await check('tool-failure-is-readable-and-not-a-success',async p=>{
  await p.evaluate(async()=>{await window.renderTest('ToolActivity',{message:{text:'present_task',toolName:'present_task',activity:{state:'failed',summary:'工具调用失败',details:'Fixture tool failure'}},onWorkflow:()=>{},onRun:()=>{}});});
  await p.getByTestId('tool-activity').waitFor();assert.match(await p.getByTestId('tool-activity').innerText(),/失败/);assert.equal(await p.getByRole('button',{name:'打开计算流程'}).count(),0);assert.equal(await p.locator('.agent-activity pre').isVisible(),false);await p.getByText('查看工具详情').click();assert.equal(await p.locator('.agent-activity pre').innerText(),'Fixture tool failure');
 });
 await check('tool-activity-ssh-control-timeout-before-dispatch',async p=>{
  await p.evaluate(async()=>{
   const {toolActivity}=await import('/frontend/features/conversations/tool-activity.mjs');
   const receipt={status:'blocked',code:'connection_unconfirmed',message:'ssh_control_timeout',request_id:'fixture-read',operation_state:'not_started',automatic_retry:false};
   const item={tool:'run_compute_command',status:'completed',result:{content:[{type:'text',text:JSON.stringify(receipt)}],structuredContent:null}};
   await window.renderTest('ToolActivity',{message:{text:item.tool,toolName:item.tool,activity:toolActivity(item)}});
  });
  const card=p.getByTestId('tool-activity');
  await card.waitFor();
  assert.match(await card.innerText(),/命令尚未发送/);
  await card.getByText('查看工具详情').click();
  assert.match(await card.locator('pre').innerText(),/fixture-read/);
 });
 for(const state of ['blocked','unknown'])await check('tool-activity-'+state+'-has-friendly-label-guidance-and-no-failed-artifact',async p=>{
  await p.evaluate(async state=>{const {toolActivity}=await import("/frontend/features/conversations/tool-activity.mjs");const item={tool:'read_project_input',status:'failed',result:{isError:true,structuredContent:{status:state,code:state==='blocked'?'context_required':'operation_uncertain',automatic_retry:false,message:'Synthetic scoped failure',data:{id:'stale-artifact',engine:'pydyn.md'}}}};return window.renderTest('ToolActivity',{message:{toolName:item.tool,text:item.tool,activity:toolActivity(item)},onWorkflow:()=>{throw Error('No artifact allowed');},onRun:()=>{throw Error('No artifact allowed');}});},state);
  const activity=p.getByTestId('tool-activity');await activity.waitFor();assert.equal(await activity.locator('.activity-heading strong').innerText(),'读取输入文件');assert.match(await activity.innerText(),state==='blocked'?/需要补充条件[\s\S]*当前会话/:/操作结果待核对[\s\S]*避免重复提交/);assert.equal(await activity.getByRole('button').count(),0);assert.equal(await activity.locator('details').getAttribute('open'),null);assert.equal(await activity.locator('pre').isVisible(),false);await activity.locator('summary').click();assert.match(await activity.locator('pre').innerText(),/automatic_retry/);
 });
 await check('settings-provider-advanced-defaults-collapsed-and-explicit-save-persists-edit',async p=>{
  await p.evaluate(()=>{window.__test.settingsErrors=[];window.__settingsProps={settings:window.__test.settings,onChange:next=>{window.__test.settings=next;void window.renderTest('SettingsPage',{...window.__settingsProps,settings:next});},onClose:()=>{},onSaved:next=>window.__test.savedSettings=next,onError:error=>window.__test.settingsErrors.push(String(error))};return window.renderTest('SettingsPage',window.__settingsProps);});await p.locator('.settings-nav').getByRole('button',{name:'Agent',exact:true}).click();assert.equal(await p.locator('.settings-advanced').getAttribute('open'),null);assert.equal(await p.getByLabel('Codex 可执行路径',{exact:true}).isVisible(),false);assert.match(await p.locator('.settings-content').innerText(),/普通聊天可使用本会话获准的资源查询工具、配置环境和提交你委托的独立作业/);assert.match(await p.locator('.settings-content').innerText(),/工作区内读写执行与工作区外只读默认自动放行/);await p.locator('.settings-advanced summary').click();await p.getByLabel('Codex 可执行路径',{exact:true}).fill('/fixture/changed-codex');await p.getByRole('button',{name:'保存设置',exact:true}).click();await p.waitForFunction(()=>window.__test.savedSettings?.codexPath==='/fixture/changed-codex');assert.equal(await p.evaluate(()=>window.__test.savedSettings.workerPort),8767);assert.deepEqual(await p.evaluate(()=>window.__test.settingsErrors),[]);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='agent.connect'||c.method==='worker.connect')),false);
 });
 await check('settings-ssh-advanced-collapsed-and-save-keeps-historical-values',async p=>{
  await p.evaluate(()=>{
   const f=window.__test;
   f.historic={distribution:'Historical Linux',workerRoot:'/fixture/retired-worker',workerPort:8768,autoDiscoverCompute:true};
   Object.assign(f.settings,f.historic);f.settingsErrors=[];
   const props={settings:f.settings,onChange:next=>{f.settings=next;void window.renderTest('SettingsPage',{...props,settings:next});},
    onOpenComputeResources(){f.resourceReview='console';},onOpenSshCompute(){f.resourceReview='ssh';},onClose(){},onSaved:next=>f.savedSettings=next,
    onError:error=>f.settingsErrors.push(String(error))};
   return window.renderTest('SettingsPage',props);
  });
  await p.locator('.settings-nav').getByRole('button',{name:'计算连接',exact:true}).click();
  const advanced=p.locator('.settings-advanced');
  assert.equal(await advanced.getAttribute('open'),null);
  await p.getByTestId('settings-connect-resources').click();
  assert.equal(await p.evaluate(()=>window.__test.resourceReview),'console');
  await advanced.locator('summary').click();
  await p.getByTestId('settings-connect-ssh').click();
  assert.equal(await p.evaluate(()=>window.__test.resourceReview),'ssh');
  for(const label of ['WSL 发行版','作业服务目录','作业服务端口'])assert.equal(await p.getByLabel(label,{exact:true}).count(),0);
  await p.getByTestId('terminal-idle-minutes').fill('90');
  await p.getByRole('button',{name:'保存设置',exact:true}).click();
  await p.waitForFunction(()=>window.__test.savedSettings?.terminalIdleMinutes===90);
  const result=await p.evaluate(()=>({calls:window.__test.calls,historical:window.__test.historic,saved:window.__test.savedSettings,errors:window.__test.settingsErrors}));
  const settingsWrites=result.calls.filter(call=>call.method==='settings');assert.equal(settingsWrites.length,1);
  for(const [key,value] of Object.entries(result.historical)){
   assert.equal(result.saved[key],value);assert.equal(Object.hasOwn(settingsWrites[0].data,key),false);
  }
  assert.deepEqual(result.errors,[]);
  assert(!result.calls.some(call=>['worker.connect','worker.restore','compute.setup','compute.sshConnection.open'].includes(call.method)));
 });
 await check('agent-tools-summary-omits-internal-capability-count-without-changing-connect',async p=>{
  await p.evaluate(()=>window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:error=>{throw error;}}));await p.getByTestId('agent-connect').click();await openAgentOptions(p);await p.getByTestId('agent-tools-status').waitFor();assert.match(await p.getByTestId('agent-tools-status').innerText(),/科学工具通道已连接/);assert.doesNotMatch(await p.getByTestId('agent-tools-status').innerText(),/26/);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&['thread/start','turn/start'].includes(c.data.method))),false);
 });
 await check('unknown-execution-allows-next-draft-and-blocks-resubmit',async p=>{
  await p.evaluate(async()=>{window.__test.task={id:'unknown',provider:'codex',threadId:'fixture-thread',parameters:{temperature:null},missingFields:['temperature'],steps:[],artifacts:[{kind:'run',id:'run'}],execution:{phase:'unknown',status:'unknown',artifactId:'run'},updatedAt:1};await window.renderTest('AgentTaskPage',{worker:false,task:window.__test.task,environments:[],theme:'dark',onError:()=>{},onRun:()=>{},onCluster:()=>{},onSetup:()=>{},onAgent:()=>{},onReview:()=>{},onReplace:()=>{},onRefresh:()=>{}});});
  await p.locator('.visual-step-heading').first().click();await p.locator('[data-field=temperature] input').waitFor();assert.equal(await p.locator('[data-field=temperature] input').isDisabled(),false);assert.equal(await p.getByTestId('execute-workflow').isDisabled(),true);await p.getByRole('button',{name:'核对运行状态'}).waitFor();
 });
 await check('slow-worker-polling-does-not-flood-or-starve-refresh',async p=>{
  await p.clock.install();await p.evaluate(async()=>{window.pendingRuns=[];window.__test.responses={'/api/runs':()=>new Promise(resolve=>window.pendingRuns.push(resolve))};await window.renderTest('App');});await revealWorkspace(p);await connectWorker(p);await p.waitForFunction(()=>window.pendingRuns.length>0);const before=await p.evaluate(()=>window.pendingRuns.length);await p.clock.runFor(15000);assert.equal(await p.evaluate(()=>window.pendingRuns.length),before);await p.evaluate(()=>window.pendingRuns.forEach(resolve=>resolve([window.__test.run])));await p.waitForFunction(()=>document.querySelector('.statusbar')?.textContent?.includes('已连接'));
 });
 await check('cluster-edits-survive-poll',async p=>{
  await p.clock.install();await p.evaluate(async()=>{const f=window.__test;f.responses={'/api/cluster/observation':()=>({...f.run,kind:'cluster-run',cluster_id:'fixture-cluster',cluster:{scheduler:'slurm'},resources:{cpus:1},job_id:null,snapshots:[],script:'# Fixture',scientific_validation:{status:'not_run'}})};return window.renderTest('ClusterRunPage',{id:'run',onError:()=>{},onAgent:()=>{}});});
  const name=p.getByRole('textbox',{name:'作业名称',exact:true});await name.fill('Pending cluster revision');await p.clock.runFor(10050);assert.equal(await name.inputValue(),'Pending cluster revision');
 });
 await check('cluster-mixed-inputs-review-revision',async p=>{
  await p.evaluate(async()=>{
   const f=window.__test,remote='/remote-fixture/assets/model.xyz';
   let clusterRun={...f.run,id:'mixed-draft',name:'Mixed cluster fixture',kind:'cluster-run',cluster_id:'fixture-cluster',cluster:{scheduler:'slurm'},
    resources:{cpus:1,gpus:0,memory_mb:1024},job_id:null,scientific_validation:{status:'not_run'},script:'# original fixture',
    inputs:{...f.run.inputs,'assets/model.xyz':remote},remote_inputs:{'assets/model.xyz':remote},snapshots:[
     {name:'run.py',source:'/fixture/run.py',source_kind:'local',sha256:'a'.repeat(64),size:13},
     {name:'assets/model.xyz',source:remote,source_kind:'remote',sha256:'b'.repeat(64),size:17}]};
   f.responses={
    '/api/cluster/observation':({data})=>{if(data.run_id!==clusterRun.id)throw Error('Unexpected observed run');return clusterRun;},
    '/api/cluster/revise':({data})=>{if(data.run_id!==clusterRun.id)throw Error('Unexpected revision parent');
     clusterRun={...clusterRun,...data.changes,id:'mixed-revision',revision_of:data.run_id,directory:'/fixture/mixed-revision',script:'# revised fixture'};return clusterRun;},
   };
   return window.renderTest('ClusterRunPage',{id:clusterRun.id,onError:error=>{throw error;},onAgent(){}});
  });
  const panel=p.getByTestId('cluster-review');
  await panel.getByRole('heading',{name:'Mixed cluster fixture',exact:true}).waitFor();
  await panel.locator('summary').filter({hasText:'二级参数'}).click();
  const local=panel.getByRole('textbox',{name:'文件路径 · run.py',exact:true}),remote=panel.getByRole('textbox',{name:'文件路径 · assets/model.xyz',exact:true});
  const draft={inputs:{'run.py':await local.inputValue()},remote_inputs:{'assets/model.xyz':await remote.inputValue()}};
   assert.equal(await panel.locator('[data-cluster-input="assets/model.xyz"]').getAttribute('data-source-kind'),'remote');
  assert.deepEqual(draft.inputs,{'run.py':'/fixture/run/simulation/run.py'});
  assert.deepEqual(draft.remote_inputs,{'assets/model.xyz':'/remote-fixture/assets/model.xyz'});
  assert.match(await panel.locator('.page-heading p').innerText(),/科学检查结果供参考.*执行检查须在计算节点通过/);
  await panel.getByRole('textbox',{name:'作业名称',exact:true}).fill('Mixed cluster revision');
   await panel.getByRole('spinbutton',{name:'时长上限（秒）',exact:true}).fill('45');
   assert.equal(await panel.getByRole('button',{name:'审阅完成，提交到集群',exact:true}).isDisabled(),true);
  await panel.getByRole('button',{name:'保存修订并预览脚本',exact:true}).click();
  await panel.getByRole('heading',{name:'Mixed cluster revision',exact:true}).waitFor();
  await p.waitForFunction(()=>window.__test.calls.some(call=>call.data?.target==='/api/cluster/observation'&&call.data.data.run_id==='mixed-revision'));
  assert.equal(await panel.locator('.batch-script').innerText(),'# revised fixture');
   assert.equal(await panel.getByRole('button',{name:'审阅完成，提交到集群',exact:true}).isEnabled(),true);
  const requests=await p.evaluate(()=>window.__test.calls.filter(call=>call.data?.target==='/api/cluster/revise').map(call=>call.data.data));
  assert.equal(requests.length,1);
  assert.equal(requests[0].run_id,'mixed-draft');
  assert.equal(requests[0].changes.max_seconds,45);
  assert.deepEqual(requests[0].changes.inputs,draft.inputs);
  assert.deepEqual(requests[0].changes.remote_inputs,draft.remote_inputs);
  assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>call.data?.target==='/api/cluster/submit')),false);
 });
 await check('task-edits-survive-update',async p=>{
  await p.evaluate(async()=>{window.props={worker:true,task:{id:'task',name:'Fixture task',updatedAt:1,parameters:{temperature:300},artifacts:[]},environments:[],theme:'dark',onError:()=>{},onRun:()=>{},onCluster:()=>{},onSetup:()=>{},onAgent:()=>{},onReview:()=>{},onReplace:()=>{},onRefresh:()=>{}};window.__test.task=window.props.task;await window.renderTest('AgentTaskPage',window.props);});
  await p.locator('.visual-step-heading').click();const input=p.locator('[data-field="temperature"] input');await input.fill('345');await p.waitForFunction(()=>window.__test.task.parameters.temperature===345);await p.evaluate(()=>window.renderTest('AgentTaskPage',{...window.props,task:{...window.__test.task,updatedAt:3,artifacts:[{kind:'workflow',id:'fixture'}]}}));assert.equal(await input.inputValue(),'345');
 });
 await check('visual-fields-completeness-and-review',async p=>{
  await p.evaluate(async()=>{window.__test.task={id:'task',provider:'codex',threadId:'fixture-thread',name:'Visual MD',updatedAt:1,steps:[{id:'md',title:'动力学参数',fields:[{key:'temperature',label:'温度',type:'number',required:true,unit:'K'},{key:'structure_file',label:'初始结构',type:'file',required:true}]}],parameters:{temperature:null,structure_file:'/fixture/model.xyz'},artifacts:[],missingFields:['temperature']};await window.renderTest('AgentTaskPage',{worker:true,task:window.__test.task,environments:[],theme:'dark',onError:()=>{},onRun:()=>{},onCluster:()=>{},onSetup:()=>{},onAgent:()=>{},onReview:task=>window.reviewed=task,onReplace:()=>{},onRefresh:()=>{}});});
  await p.locator('.visual-step-heading').first().click();await p.locator('.visual-step-header .flow-dot.missing').waitFor();assert.equal(await p.locator('.parameter-json').count(),0);assert.match(await p.locator('.parameter-file').innerText(),/model.xyz/);await p.locator('[data-field="temperature"] input').fill('345');await p.locator('.visual-step-header .flow-dot.missing').waitFor({state:'detached'});await p.locator('.visual-step-header .flow-dot.ready').waitFor();assert.equal(await p.locator('[data-field=temperature] input').isVisible(),true);await p.getByTestId('workflow-review-entry').locator(':scope > summary').click();await p.getByTestId('review-workflow').click();await p.waitForFunction(()=>window.reviewed);assert.equal(await p.evaluate(()=>window.reviewed.parameters.temperature),345);assert.equal(await p.getByTestId('execute-workflow').isDisabled(),true);await p.screenshot({path:path.join(out,'visual-workflow.png')});
 });
 await check('hidden-agent-preserves-conversation',async p=>{
  await p.evaluate(async()=>{const {default:Agent}=await import('/frontend/features/conversations/Agent.tsx');window.agentProps={planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:()=>{},projectId:'project'};await window.renderTest('Agent',window.agentProps);});await p.getByTestId('agent-connect').click();await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='model/list'));await p.locator('.composer textarea').fill('Keep this draft');await p.evaluate(()=>window.renderTest('Agent',{...window.agentProps,hidden:true}));assert.equal(await p.locator('.agent-panel').isVisible(),false);await p.evaluate(()=>window.renderTest('Agent',{...window.agentProps,hidden:false}));assert.equal(await p.locator('.composer textarea').inputValue(),'Keep this draft');assert.equal(await p.getByTestId('composer-model').count(),1);
 });
 // Renderer only: mirror the committed save notifications from startConversationDraft,
 // not a model invoking the save tool. The first message must reach the adapter before any receipt exists.
 async function openConversationWithFixtureSave(p,firstMessage){
  await p.evaluate(async()=>{
   const {default:Agent}=await import('/frontend/features/conversations/Agent.tsx');
   const f=window.__test,invoke=window.studio.invoke;
   f.openedWorkflowIds=[];f.workflowErrors=[];f.adapterTurnIds=[];
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.remember'&&f.conversation){
     f.calls.push({method,data});
     const owner=f.conversation;
     if(owner.provider!==data.provider||owner.threadId!==data.threadId)throw Error('Changed the fixture conversation owner');
     return owner;
    }
    if(method==='agent.rpc'&&data.method==='turn/start'){
     f.calls.push({method,data});
     const id='fixture-workflow-turn-'+(f.adapterTurnIds.length+1);
     f.adapterTurnIds.push(id);
     return {turn:{id}};
    }
    return invoke(method,data);
   };
   function Host(){
    const [planningMode,setPlanningMode]=window.React.useState(true);
    return window.React.createElement(Agent,{planningMode,onPlanningModeChange:setPlanningMode,context:'{}',projectId:f.project.id,
     onOpenTask:id=>f.openedWorkflowIds.push(id),onError:error=>f.workflowErrors.push(String(error))});
   }
   window.renderWithProviders(window.React.createElement(Host));
  });
  const prompt=p.locator('.composer textarea'),current=p.getByTestId('agent-current-workflow');
  const planning=p.getByTestId('agent-planning-mode');
  const trace=()=>p.evaluate(()=>{
   const {calls,task,conversation,openedWorkflowIds,workflowErrors}=window.__test;
   return {turns:calls.filter(call=>call.method==='agent.rpc'&&call.data.method==='turn/start').map(call=>call.data),
    threads:calls.filter(call=>call.method==='agent.rpc'&&call.data.method==='thread/start').map(call=>call.data),
    creates:calls.filter(call=>call.method==='task.create').map(call=>call.data),task,conversation,openedWorkflowIds,workflowErrors,
    sideEffects:calls.filter(call=>call.method==='worker.request'||/^task\.(review|execute|deployment|roadmap)/.test(call.method))};
  });
  const send=async(text,count)=>{
   await prompt.fill(text);await p.getByRole('button',{name:'发送',exact:true}).click();
   await p.waitForFunction(count=>window.__test.calls.filter(call=>call.method==='agent.rpc'&&call.data.method==='turn/start').length===count,count);
   await p.waitForFunction(()=>document.querySelector('.composer textarea')?.value==='');
  };
  await p.getByTestId('agent-connect').click();
  await send(firstMessage,1);
  const firstTurn=await trace();
  assert.equal(firstTurn.turns[0].provider,'codex');
  assert.equal(firstTurn.turns[0].params.input[0].text,firstMessage);
  assert.equal(firstTurn.turns[0].params.planningMode,true);
  assert.equal(firstTurn.turns[0].params.reviewMode,false);
  assert.equal(firstTurn.turns[0].params.studioTaskId,undefined);
  assert.equal(firstTurn.threads.length,1);
  assert.equal(firstTurn.threads[0].provider,firstTurn.turns[0].provider);
  assert.equal(firstTurn.threads[0].params.studioPlanningThread,undefined);
  assert.equal(firstTurn.task,undefined);
  assert.equal(firstTurn.conversation.taskId,null);
  assert.equal(firstTurn.conversation.projectId,'project');
  assert.equal(firstTurn.conversation.threadId,firstTurn.turns[0].params.threadId);
  assert.deepEqual(firstTurn.creates,[]);
  assert.deepEqual(firstTurn.openedWorkflowIds,[]);
  assert.deepEqual(firstTurn.workflowErrors,[]);
  assert.deepEqual(firstTurn.sideEffects,[]);
  assert.equal(await current.count(),0);

  const saved=await p.evaluate(()=>{
   const f=window.__test,owner=f.conversation,{provider,threadId,projectId}=owner;
   const task=f.task={id:'fixture-committed-draft',provider,threadId,projectId,name:'Saved fixture draft',workflowVersion:2,
    conversationDraft:true,workspaceChoice:'pending',phase:'review',parameterRevision:1,parameters:{temperature:300},
    steps:[{id:'inputs',title:'Review saved inputs'}],review:{status:'not_run'},artifacts:[],updatedAt:1};
   const conversation=f.conversation={...owner,taskId:task.id,planningMode:true,planningOptOut:false,updatedAt:(owner.updatedAt||0)+1};
   const emit=(method,params)=>f.events.forEach(fn=>fn({provider,method,params}));
   emit('studio/conversationUpdated',{conversation,planningChanged:false});
   emit('studio/taskUpdated',{task,showFlow:false});
   emit('turn/completed',{threadId,turn:{id:f.adapterTurnIds[0],status:'completed'}});
   return task;
  });
  await current.waitFor();
  const receipt=await trace();
  assert.deepEqual(receipt.creates,[]);
  assert.equal(receipt.turns.length,1,'a save receipt is not a new turn');
  assert.deepEqual(receipt.openedWorkflowIds,[],'a save receipt does not open the draft');
  await current.click();
  assert.deepEqual((await trace()).openedWorkflowIds,[saved.id]);
  return {trace,send,saved,planning,prompt};
 }
 await check('conversation-reuses-flow-for-natural-updates',async p=>{
  const {trace,send,saved,planning}=await openConversationWithFixtureSave(p,'准备 MD');
  await planning.uncheck();
  const update='温度改成345 K';
  await send(update,2);
  const actual=await trace(),turn=actual.turns[1];
  assert.deepEqual(actual.creates,[]);
  assert.deepEqual(actual.task,saved,'the renderer only requests an update; it does not save a second workflow');
  assert.equal(actual.conversation.taskId,saved.id);
  assert.equal(actual.conversation.projectId,saved.projectId);
  assert.equal(actual.threads.length,1);
  assert.equal(turn.provider,saved.provider);assert.equal(turn.params.threadId,saved.threadId);
  assert.equal(turn.params.studioTaskId,saved.id);assert.equal(turn.params.input[0].text,update);
  assert.equal(turn.params.planningMode,false);assert.equal(turn.params.reviewMode,false);
  assert.deepEqual(actual.openedWorkflowIds,[saved.id]);
  assert.deepEqual(actual.workflowErrors,[]);assert.deepEqual(actual.sideEffects,[]);
 });
 await check('unreviewed-direct-cluster-run-submits-without-optional-validation-prerequisite',async p=>{
  await p.evaluate(async()=>{const f=window.__test;f.clusterRun={...f.run,id:'cluster-advisory',kind:'cluster-run',status:'draft',cluster:{scheduler:'slurm'},resources:{queue:'fixture',cpus:1,gpus:1,memory_mb:1024},snapshots:[],script:'# synthetic fixture',scientific_validation:{status:'failed',message:'Recorded optional check'},validation:{status:'not_run'}};f.clusterSubmitted=[];f.responses={'/api/cluster/observation':()=>f.clusterRun,'/api/cluster/submit':request=>{f.clusterSubmitted.push(request.data.run_id);f.clusterRun={...f.clusterRun,status:'queued'};return f.clusterRun;}};return window.renderTest('ClusterRunPage',{id:f.clusterRun.id,onAgent(){},onError:error=>{throw error;}});});
  await p.getByTestId('cluster-review').waitFor();await p.getByRole('button',{name:'审阅完成，提交到集群',exact:true}).click();assert.deepEqual(await p.evaluate(()=>window.__test.clusterSubmitted),[]);await p.getByTestId('confirm-cluster-run-submit').click();await p.waitForFunction(()=>window.__test.clusterRun.status==='queued');assert.deepEqual(await p.evaluate(()=>window.__test.clusterSubmitted),['cluster-advisory']);assert.equal(await p.evaluate(()=>window.__test.calls.filter(call=>call.data?.target==='/api/cluster/validate').length),0);assert.equal(await p.evaluate(()=>window.__test.clusterRun.scientific_validation.status),'failed');
 });
 await check('unreviewed-direct-run-submit-uses-actual-input-gates-without-review-prerequisite',async p=>{
  await p.evaluate(()=>{const f=window.__test;f.run={...f.run,status:'draft',validation:{status:'not_run'}};f.submitted=[];f.responses={'/api/run/submit':request=>{f.submitted.push(request.data.run_id);f.run={...f.run,status:'queued'};return f.run;}};window.directRunProps={run:f.run,connected:true,onRefresh:()=>window.renderTest('RunDetail',{...window.directRunProps,run:f.run}),onError:error=>{throw error;}};return window.renderTest('RunDetail',window.directRunProps);});
  const submit=p.getByRole('button',{name:'提交计算',exact:true});assert.equal(await submit.isEnabled(),true);await submit.click();assert.deepEqual(await p.evaluate(()=>window.__test.submitted),[]);await p.getByTestId('confirm-local-run-submit').click();await p.waitForFunction(()=>window.__test.run.status==='queued');assert.deepEqual(await p.evaluate(()=>window.__test.submitted),['run']);assert.equal(await p.evaluate(()=>window.__test.calls.filter(call=>call.data?.target==='/api/run/validate').length),0);assert.equal(await p.evaluate(()=>window.__test.run.validation.status),'not_run');await p.getByRole('button',{name:'提交计算',exact:true}).waitFor({state:'detached'});
 });
 await check('failure-details-visible',async p=>{
  await p.evaluate(()=>window.renderTest('RunDetail',{run:{...window.__test.run,status:'failed',error:'ENGINE_FAILURE',exit:{exit_code:-9,reason:'fixture termination'}},onRefresh:async()=>{},onError:()=>{}}));await p.getByRole('tab',{name:'概览',exact:true}).click();assert.match(await p.locator('.validation-report').innerText(),/ENGINE_FAILURE/);assert.match(await p.locator('.validation-report').innerText(),/-9/);
 });
 await check('disconnected-status-consistent',async p=>{
  await p.clock.install();
  await p.evaluate(()=>{window.__test.run.status='running';return window.renderTest('App');});
  await revealWorkspace(p);
  await connectWorker(p);
  const recentRun=p.locator('.recent-runs').getByRole('button',{name:/Fixture run/});
  await recentRun.getByText('运行中',{exact:true}).waitFor();
  await p.waitForFunction(()=>document.querySelector('.statusbar')?.textContent?.includes('已连接'));
  await p.evaluate(()=>{window.__test.offline=true;});
  await p.clock.runFor(2600);
  assert.match(await p.locator('.statusbar').innerText(),/未知|中断|断开/);
  await recentRun.getByText(/运行状态待核对/).waitFor();
  await recentRun.getByText('运行中',{exact:true}).waitFor();
  assert.equal(await p.getByTestId('toggle-bottom-panel').getAttribute('aria-controls'),'workspace-terminal');
  assert.equal(await p.getByTestId('toggle-bottom-panel').getAttribute('aria-expanded'),'false');
  const statistics=p.locator('.home-disclosure').filter({has:p.getByText('运行统计',{exact:true})});
  await statistics.locator('summary').click();
  await statistics.getByText('运行状态待核对',{exact:true}).waitFor();
  assert.deepEqual(await statistics.locator('dd').allTextContents(),['—','—','—','—']);
  await p.screenshot({path:path.join(out,'dashboard-disconnected.png')});
  await p.getByTestId('navigate-runs').click();
  const observation=p.getByTestId('job-observation-local');
  await observation.getByText(/连接中断 · 状态待核对|自动同步已暂停/).waitFor();
  assert.match(await observation.locator('small').innerText(),/记录读取时间 · \d/);
  const savedRecord=p.locator('.job-record').filter({hasText:'Fixture run'});
  await savedRecord.getByText('上次记录 · 请核对原作业',{exact:true}).waitFor();
  await savedRecord.getByText('运行中',{exact:true}).waitFor();
  await p.screenshot({path:path.join(out,'run-record-disconnected.png')});
 });
 await check('ime-enter-keeps-draft',async p=>{
  await p.evaluate(()=>window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:()=>{},projectId:'project'}));await p.getByTestId('agent-connect').click();await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='model/list'));const text=p.locator('.composer textarea');await text.fill('composition draft');await text.dispatchEvent('keydown',{key:'Enter',isComposing:true,bubbles:true});assert.equal(await text.inputValue(),'composition draft');assert.equal(await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data.method==='turn/start').length),0);
 });
 await check('skill-roots-newline',async p=>{
 await p.evaluate(()=>window.renderTest('SkillsWorkbench',{provider:'codex',settings:window.__test.settings,onSaved:()=>{},onSelect:()=>{},onError:e=>{throw e;}}));await p.locator('.skill-config>summary').click();await p.locator('.skill-config>details>summary').click();const text=p.getByLabel('额外技能根目录 · 每行一个',{exact:true});await text.fill('/fixture/one');await text.press('End');await text.press('Enter');await text.pressSequentially('/fixture/two');assert.equal(await text.inputValue(),'/fixture/one\n/fixture/two');await p.getByTestId('save-scientific-skills').click();await p.waitForFunction(()=>window.__test.settings.skillRoots.length===2);assert.deepEqual(await p.evaluate(()=>window.__test.settings.skillRoots),['/fixture/one','/fixture/two']);
 });
 await check('modal-focus-escape-restore',async p=>{
  await p.evaluate(async()=>{const {Modal}=await import('/frontend/ui/Dialogs.tsx');function Host(){const [open,setOpen]=window.React.useState(false);return window.React.createElement('div',null,window.React.createElement('button',{id:'opener',onClick:()=>setOpen(true)},'Open'),open&&window.React.createElement(Modal,{title:'Fixture dialog',onClose:()=>setOpen(false)},window.React.createElement('input',{id:'dialog-input'}),window.React.createElement('button',null,'Inside')));}window.testRoot.render(window.React.createElement(Host));});await p.locator('#opener').click();await p.getByRole('dialog').waitFor();for(let i=0;i<6;i++){await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>!!document.activeElement.closest('[role=dialog]')),true);}await p.keyboard.press('Escape');await p.getByRole('dialog').waitFor({state:'detached'});assert.equal(await p.evaluate(()=>document.activeElement.id),'opener');
 });
 await check('submit-waits-for-refresh',async p=>{
  await p.evaluate(()=>{window.__test.run.status='ready';window.__test.responses={'/api/run/submit':async()=>({...window.__test.run,status:'queued'})};return window.renderTest('RunDetail',{run:window.__test.run,onRefresh:()=>new Promise(r=>window.finishRefresh=r),onError:()=>{}});});
  const button=p.locator('.run-actions button').filter({hasText:'提交计算'});await button.click();await p.getByTestId('confirm-local-run-submit').click();await p.waitForFunction(()=>window.finishRefresh);assert.equal(await button.isDisabled(),true);await p.evaluate(()=>window.finishRefresh());
 });
 await check('review-confirmed-child-does-not-show-a-lost-receipt',async page=>{
  await page.evaluate(async()=>{
   const f=window.__test,src='d'.repeat(64),parent={...f.run,action_revision:7};
   const child={...parent,id:'reviewed-child',revision_of:parent.id,name:'Reviewed child',directory:'/fixture/reviewed-child',action_revision:0,created_at:2,updated_at:2};
   const queued={...child,status:'queued',action_revision:1,submit_attempted:true,updated_at:3};
   const retired={...parent,status:'cancelled',superseded_by:child.id,action_revision:8};
   f.replaced=[];f.errors=[];
   f.responses={'/api/run/revise':async()=>child,'/api/run/submit':()=>new Promise(resolve=>{f.acknowledge=()=>resolve(queued);})};
   const show=run=>window.renderTest('RunReview',{run,draftScope:JSON.stringify(['worker-source',src]),environments:[f.environment],theme:'dark',
    onRefresh(){},onReplace:record=>{f.replaced.push(record.id);},onError:e=>f.errors.push(String(e))});
   f.showRetired=()=>show(retired);f.showRunning=()=>show({...queued,status:'running',action_revision:2,updated_at:4});
   f.showStale=()=>show(child);f.showOther=()=>show({...parent,id:'other',name:'Separate independent draft',directory:'/fixture/other'});
   await show(parent);
  });
  const execute=page.getByTestId('execute-reviewed');
  await execute.press('Enter');await page.waitForFunction(()=>typeof window.__test.acknowledge==='function');
  await page.evaluate(()=>window.__test.showRetired());assert(await execute.isDisabled());
  await page.evaluate(()=>window.__test.acknowledge());await page.waitForFunction(()=>window.__test.replaced.length===1);
  const checkChild=async status=>{
   await page.getByRole('heading',{name:'Reviewed child',exact:true}).waitFor();await page.locator(`.run-detail .detail-heading [data-status="${status}"]`).waitFor();
   assert.equal(await page.getByText(/执行反馈中断/).count(),0);assert.equal(await page.getByRole('button',{name:'核对原记录',exact:true}).count(),0);assert.equal(await execute.count(),0);
  };
  await checkChild('queued');await page.evaluate(()=>window.__test.showRunning());await checkChild('running');
  await page.evaluate(()=>window.__test.showStale());await checkChild('running');
  await page.evaluate(()=>window.__test.showOther());await execute.waitFor();assert(await execute.isEnabled());
  assert.equal(await page.locator('.task-review input').first().inputValue(),'Separate independent draft');
  const {writes,replaced,errors}=await page.evaluate(()=>{const f=window.__test;return {writes:f.calls.filter(c=>/\/api\/run\/(revise|submit|status)$/.test(c.data?.target)).map(c=>[c.data.target,c.data.data.run_id,c.data.data.expected_revision,c.data.expectedSourceId]),replaced:f.replaced,errors:f.errors};});
  assert.deepEqual(writes,[['/api/run/revise','run',7,'d'.repeat(64)],['/api/run/submit','reviewed-child',0,'d'.repeat(64)]]);assert.deepEqual(replaced,['reviewed-child']);assert.deepEqual(errors,[]);
 });
 await check('ambiguous-submit-keeps-revision',async p=>{
  await p.evaluate(()=>{
   const f=window.__test,revision={...f.run,id:'revision',name:'Scoped uncertain revision'};
   f.statusGates=[];f.submissionErrors=[];
   f.responses={'/api/run/revise':async()=>revision,'/api/run/submit':async request=>{if(request.data.run_id!==revision.id)throw Error('Unexpected submitted revision');throw Error('Fixture response lost');},
    '/api/run/status':request=>{if(request.data.run_id!==revision.id)throw Error('Unexpected observed revision');return new Promise((resolve,reject)=>f.statusGates.push({resolve,reject}));}};
   return window.renderTest('RunReview',{run:f.run,environments:[f.environment],theme:'dark',onRefresh:async()=>{},onError:error=>f.submissionErrors.push(error.message),onReplace:()=>{throw Error('Unexpected confirmed execution');}});
  });
  const execute=p.getByTestId('execute-reviewed'),detail=p.locator('.run-detail');
  const notice=p.locator('.notice-surface').filter({hasText:'执行反馈中断；保留原修订任务'});
  const reconcile=notice.getByRole('button',{name:'核对原记录',exact:true});
  const holdStatus=n=>p.waitForFunction(n=>window.__test.statusGates.length===n,n);
  const stillUncertain=async()=>{
   await notice.waitFor();await detail.getByText('Scoped uncertain revision',{exact:true}).waitFor();
   assert.match(await detail.innerText(),/revision/);assert.equal(await execute.count(),0);
   assert.equal(await detail.getByRole('button',{name:'提交计算',exact:true}).count(),0);
  };
  await execute.scrollIntoViewIfNeeded();
  await captureTransition(p,{from:'work.review',to:'work.review_uncertain',button:'确认并执行',action:async()=>{
   await execute.click();await holdStatus(1);await stillUncertain();await notice.scrollIntoViewIfNeeded();
  }});
  await captureTransition(p,{from:'work.review_uncertain',to:'work.review_uncertain',button:'提交失败后状态回读',action:async()=>{
   await p.evaluate(()=>window.__test.statusGates[0].reject(Error('Fixture offline')));
   await p.waitForFunction(()=>window.__test.submissionErrors.includes('Fixture response lost'));await stillUncertain();
  }});
  await captureTransition(p,{from:'work.review_uncertain',to:'work.review_uncertain',button:'核对原记录',action:async()=>{
   await reconcile.click();await holdStatus(2);
   await p.evaluate(()=>{const f=window.__test;f.statusGates[1].resolve({...f.run,id:'revision',name:'Original revision read back',status:'unknown'});});
   await detail.getByText('Original revision read back',{exact:true}).waitFor();await notice.scrollIntoViewIfNeeded();
   assert.equal(await detail.getByRole('button',{name:'提交计算',exact:true}).count(),0);
  }});
  await captureState(p,'work.review_uncertain','提交回执仍未知；重查只读取同一修订 ID，未再次发出提交。');
  const calls=await p.evaluate(()=>window.__test.calls.filter(c=>/\/api\/run\/(?:revise|submit|status)$/.test(c.data?.target||'')).map(c=>[c.data.target,c.data.data.run_id]));
  assert.deepEqual(calls,[['/api/run/revise','run'],['/api/run/submit','revision'],['/api/run/status','revision'],['/api/run/status','revision']]);
 });
 await check('review-switch-clears-uncertain-run',async p=>{
  await p.evaluate(()=>{window.__test.responses={'/api/run/revise':async()=>({...window.__test.run,id:'revision'}),'/api/run/validate':async()=>({...window.__test.run,id:'revision',status:'ready',validation:{status:'passed'}}),'/api/run/submit':async()=>{throw Error('Fixture response lost');},'/api/run/status':async()=>{throw Error('Fixture offline');}};window.reviewProps={run:window.__test.run,environments:[window.__test.environment],theme:'dark',onRefresh:async()=>{},onError:()=>{},onReplace:()=>{}};return window.renderTest('RunReview',window.reviewProps);});
  await p.getByTestId('execute-reviewed').click();await p.locator('.run-detail').waitFor();
  await p.evaluate(()=>window.renderTest('RunReview',{...window.reviewProps,run:{...window.__test.run,id:'next-run',name:'Next reviewed run'}}));
  await p.getByTestId('task-review').waitFor();assert.equal(await p.locator('.run-detail').count(),0);assert.equal(await p.locator('.task-review input').first().inputValue(),'Next reviewed run');
 });
 await check('run-artifacts-lazy-remount-empty-error-retry',async p=>{
  await p.evaluate(()=>{window.collectCount=0;window.__test.responses={'/api/run/collect':()=>{const n=++window.collectCount;if(n===3)throw Error('Fixture collect unavailable');return {run:'run',artifacts:n===4?[]:[{name:'observed-'+n+'.xyz',size:12}]};}};window.artifactProps={run:{...window.__test.run,status:'succeeded'},onRefresh:async()=>{},onError:()=>{}};return window.renderTest('RunDetail',window.artifactProps);});
  await p.locator('.run-detail').waitFor();assert.equal(await p.evaluate(()=>window.collectCount),0);await p.getByRole('tab',{name:'结果',exact:true}).click();await p.getByRole('button',{name:/observed-1.xyz/}).waitFor();await p.getByRole('tab',{name:'输入',exact:true}).click();await p.getByRole('tab',{name:'结果',exact:true}).click();assert.equal(await p.evaluate(()=>window.collectCount),1);
  await p.evaluate(()=>window.testRoot.render(window.React.createElement('div',null,'Unmounted')));await p.locator('.run-detail').waitFor({state:'detached'});await p.evaluate(()=>window.renderTest('RunDetail',window.artifactProps));await p.locator('.run-detail').waitFor();assert.equal(await p.evaluate(()=>window.collectCount),1);assert.equal(await p.getByTestId('refresh-artifact-list').count(),0);
  await p.getByRole('tab',{name:'结果',exact:true}).click();await p.getByRole('button',{name:/observed-2.xyz/}).waitFor();
  const refresh=p.getByTestId('refresh-artifact-list');await refresh.click();
  await p.getByRole('button',{name:'重试读取列表',exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'刷新产物列表',exact:true}).count(),0);
  await p.getByRole('button',{name:/observed-2.xyz/}).waitFor();await refresh.click();
  await p.waitForFunction(()=>document.querySelector('[data-testid=artifact-observation]')?.textContent.includes('当前结果目录为空'));assert.equal(await p.locator('.file-list button').count(),0);assert.equal(await p.evaluate(()=>window.collectCount),4);
 });
 await check('run-artifacts-clear-visible-preview-on-owner-and-service-change',async p=>{
  await p.evaluate(()=>{window.ownerCollectCount=0;window.__test.responses={'/api/run/collect':()=>{window.ownerCollectCount++;return{run:'run',artifacts:[{name:'owned.png',size:12}]};},'/api/run/file':()=>({image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII='})};window.ownerProps={run:{...window.__test.run,status:'succeeded'},onRefresh:async()=>{},onError:()=>{}};return window.renderTest('RunDetail',window.ownerProps);});
  await p.getByRole('tab',{name:'结果',exact:true}).click();await p.getByRole('button',{name:/owned.png/}).click();await p.locator('.artifact-image').waitFor();await p.evaluate(()=>{window.ownerProps={...window.ownerProps,run:{...window.ownerProps.run,directory:'/fixture/new-owner-same-id'}};return window.renderTest('RunDetail',window.ownerProps);});await p.locator('.artifact-image').waitFor({state:'detached'});assert.equal(await p.locator('.artifact-preview .toolbar').count(),0);assert.equal(await p.evaluate(()=>window.ownerCollectCount),1);await p.getByRole('tab',{name:'结果',exact:true}).click();await p.getByRole('button',{name:/owned.png/}).click();await p.locator('.artifact-image').waitFor();await p.evaluate(()=>window.__test.events.forEach(fn=>fn({method:'studio/workerConnected',params:{}})));await p.locator('.artifact-image').waitFor({state:'detached'});assert.equal(await p.locator('.artifact-preview .toolbar').count(),0);assert.equal(await p.evaluate(()=>window.ownerCollectCount),2);
 });
 await check('run-resume-unsupported-disabled-preserves-unconfirmed-cache',async p=>{
  await p.evaluate(()=>{localStorage.setItem('studio.resume.run',JSON.stringify({key:'unconfirmed-fixture',parameters:{checkpoint_files:['actual.pt']}}));return window.renderTest('RunDetail',{run:{...window.__test.run,engine:'bias.validate',status:'succeeded'},onRefresh:async()=>{},onError:()=>{}});});
  const button=p.locator('.run-actions button').filter({hasText:'续算'});await button.waitFor();assert.equal(await button.isDisabled(),true);assert.equal(await p.getByRole('dialog').count(),0);assert.equal(await p.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/run/resume').length),0);assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('studio.resume.run')).key),'unconfirmed-fixture');
 });
 await check('run-resume-link-older-receipt-and-switch-service',async p=>{
  await p.evaluate(()=>{
   localStorage.setItem('studio.resume.run',JSON.stringify({key:'prior-attempt',parameters:{checkpoint_files:['previous.xyz']}}));
   window.showRunForService=id=>window.renderTest('RunReview',{draftScope:JSON.stringify(['worker-source',id]),run:{...window.__test.run,status:'succeeded',engine:'pydyn.md'},environments:[],onRefresh:async()=>{},onReplace:()=>{},onError:()=>{},theme:'light'});
   return window.showRunForService('service-a');
  });
  const resume=p.getByRole('button',{name:'续算',exact:true});
  await p.getByRole('button',{name:'已核对，将旧记录关联到此作业'}).click();
  await resume.click();await p.getByRole('button',{name:'重试同一续算请求'}).waitFor();
  await p.evaluate(()=>window.showRunForService('service-b'));await p.getByRole('dialog').waitFor({state:'detached'});
  await resume.click();await p.getByRole('button',{name:'创建续算草稿',exact:true}).waitFor();
  assert.equal(await p.getByRole('button',{name:'重试同一续算请求'}).count(),0);
  await p.evaluate(()=>{
   window.__test.responses={'/api/run/status':()=>({...window.__test.run,status:'succeeded',engine:'pydyn.md'})};
   return window.renderTest('AgentTaskPage',{task:{id:'flow',name:'Existing flow',provider:'codex',threadId:'thread',workerSourceId:'service-a',parameters:{engine:'pydyn.md'},steps:[],parameterRevision:1,artifacts:[{id:'run',kind:'run',name:'Run'}]},runSourceScope:JSON.stringify(['worker-source','service-a']),worker:true,environments:[],theme:'light',onRefresh:()=>{},onError:()=>{},onRun:()=>{},onCluster:()=>{},onSetup:()=>{},onReview:()=>{},onReplace:()=>{},onAgent:()=>{}});
  });
  await p.getByTestId('workflow-run-history').locator(':scope > summary').click();await p.getByTestId('workflow-run-history').getByRole('button',{name:'续算',exact:true}).click();
  await p.getByRole('button',{name:'重试同一续算请求'}).waitFor();
  assert.equal(await p.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/run/resume').length),0);
 });
 await check('read-only-cluster-result-collection',async p=>{
  await p.evaluate(()=>{
   const identity={run_id:'r',project_id:'project',cluster_id:'cluster'},file={id:'asset',name:'already-collected.log',size:8,sha256:'1'.repeat(64)};
   const run={...window.__test.run,id:'r',job_id:'57',kind:'cluster-run',project_id:'project',cluster_id:'cluster',collection_ids:['manifest'],status:'succeeded',cluster:{scheduler:'slurm'},resources:{cpus:1},scientific_validation:{status:'not_run'},snapshots:[],script:'fixture'};
   window.__test.responses={'/api/cluster/observation':()=>{throw Error('Unknown route');},'/api/cluster-runs':()=>[run],'/api/cluster/status':()=>run,'/api/cluster/log':()=>({text:'Original job log'}),'/api/cluster/result':({data})=>data.list?{...identity,files:[file]}:{artifact_id:file.id,name:file.name,size:file.size,sha256:file.sha256,text:'recorded'}};
   window.showClusterHistory=readOnly=>window.renderTest('ClusterRunPage',{id:'r',sourceId:'a'.repeat(64),readOnly,onError:e=>{throw e;},onAgent:()=>{}});
   return window.showClusterHistory(true);
  });
   const collect=p.getByTestId('collect-cluster-results');await collect.waitFor();assert(await collect.isDisabled());
   assert.equal(await p.getByTestId('run-origin').innerText(),'独立作业');
  await p.getByRole('button',{name:/already-collected.log/}).click();await p.locator('.cluster-results pre').waitFor();assert.equal(await p.locator('.cluster-results pre').innerText(),'recorded');
  const reads=await p.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/cluster/result').map(c=>c.data));
  assert.equal(reads.length,2);assert(reads.every(row=>row.expectedSourceId==='a'.repeat(64)&&row.data.project_id==='project'&&row.data.cluster_id==='cluster'&&row.data.run_id==='r'));
  await p.getByRole('button',{name:'核对作业与日志',exact:true}).click();await p.getByText('Original job log',{exact:true}).waitFor();
  const scopes=await p.evaluate(()=>['/api/cluster/observation','/api/cluster-runs','/api/cluster/status','/api/cluster/log'].map(target=>window.__test.calls.find(c=>c.data?.target===target)?.data.expectedSourceId));
  assert.deepEqual(scopes,Array(4).fill('a'.repeat(64)));
  await p.evaluate(()=>window.showClusterHistory(false));
  await p.waitForFunction(()=>!document.querySelector('[data-testid="collect-cluster-results"]').disabled);
  assert.equal(await p.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/cluster/collect').length),0);
 });
 await check('resume-retry-retains-request',async p=>{
  await p.evaluate(()=>{let count=0;window.__test.resumeErrors=[];window.__test.responses={'/api/run/resume':async()=>{if(++count===1)return new Promise((_,reject)=>window.rejectResumeReceipt=()=>reject(Error('Fixture response lost')));return {...window.__test.run,id:'continuation'};}};return window.renderTest('RunDetail',{run:{...window.__test.run,status:'failed'},onRefresh:async()=>{},onError:error=>window.__test.resumeErrors.push(error.message)});});
  const open=p.locator('.run-actions button').filter({hasText:'续算'}),dialog=p.getByRole('dialog');
  await open.waitFor();
  await captureTransition(p,{from:'work.run',to:'work.run_resume',button:'续算',action:async()=>{
   assert.equal(await open.count(),1);await open.click();await dialog.getByRole('heading',{name:'从实际 checkpoint 创建续算',exact:true}).waitFor();
  }});
  const checkpoint=dialog.getByRole('textbox',{name:'Checkpoint 文件 1',exact:true}),script=dialog.getByRole('textbox',{name:'续算脚本路径',exact:true}),create=dialog.getByRole('button',{name:'创建续算草稿',exact:true});
  assert.equal(await checkpoint.inputValue(),'');assert.equal(await script.inputValue(),'');await create.click();
  assert.equal(await p.evaluate(()=>localStorage.getItem('studio.resume.run')),null);assert.match(await p.evaluate(()=>window.__test.resumeErrors[0]),/checkpoint_files/);
  await captureTransition(p,{from:'work.run_resume',to:'work.run_resume',button:'Checkpoint 文件 / 添加 checkpoint 文件 / 移除文件 / 续算参数 JSON',action:async()=>{
   await checkpoint.fill('state/fixture.xyz');await dialog.getByRole('button',{name:'添加 checkpoint 文件',exact:true}).click();const second=dialog.getByRole('textbox',{name:'Checkpoint 文件 2',exact:true});
   await second.fill('state/additional.xyz');await script.fill('/fixture/continuation.py');assert.equal(await second.inputValue(),'state/additional.xyz');assert.equal(await script.inputValue(),'/fixture/continuation.py');
  }});
  await p.screenshot({path:path.join(out,'resume-structured-form.png')});await create.click();
  await p.waitForFunction(()=>typeof window.rejectResumeReceipt==='function');
  assert.equal(await checkpoint.isDisabled(),true);
  await captureTransition(p,{from:'work.run_resume',to:'work.run_resume',button:'请求响应不确定',action:async()=>{
   await p.evaluate(()=>window.rejectResumeReceipt());
   await dialog.getByText(/响应未确认；保留原参数与幂等键/).waitFor();
   assert.equal(await checkpoint.isDisabled(),true);assert.equal(await dialog.locator('textarea').isDisabled(),true);
  }});
  await captureTransition(p,{from:'work.run_resume',to:'work.run',button:'关闭',action:async()=>{
   await dialog.getByRole('button',{name:'关闭',exact:true}).click();await dialog.waitFor({state:'detached'});assert(await p.evaluate(()=>localStorage.getItem('studio.resume.run')));
  }});
  await open.click();await dialog.getByRole('button',{name:'重试同一续算请求',exact:true}).click();await dialog.waitFor({state:'detached'});
  const requests=await p.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/run/resume').map(c=>c.data.data));assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);
  const {idempotency_key:key,...parameters}=requests[0].parameters;assert(key);assert.deepEqual(parameters,{checkpoint_files:['state/fixture.xyz','state/additional.xyz'],continuation_script:'/fixture/continuation.py'});
 });
 await check('resume-identity-survives-remount',async p=>{
  await p.evaluate(()=>{let count=0;window.__test.responses={'/api/run/resume':async()=>{if(++count===1)throw Error('Fixture response lost');return {...window.__test.run,id:'continuation'};}};window.resumeProps={run:{...window.__test.run,status:'failed'},onRefresh:async()=>{},onError:()=>{}};return window.renderTest('RunDetail',window.resumeProps);});
  const open=p.locator('.run-actions button').filter({hasText:'续算'}),dialog=p.getByRole('dialog');await open.click();
  await dialog.getByText('高级 JSON 配置',{exact:true}).click();const textarea=dialog.getByRole('textbox',{name:'续算参数 JSON',exact:true});
  const json='{"checkpoint_files" : ["fixture.xyz"], "continuation_script":"/fixture/continuation.py", "custom" : { "temperature": 325, "active": false }}';
  await textarea.fill(json);await dialog.getByRole('textbox',{name:'Checkpoint 文件 1',exact:true}).fill('state/fixture.xyz');
  assert.equal(await textarea.inputValue(),json.replace('fixture.xyz','state/fixture.xyz'));
  await dialog.getByRole('button',{name:'创建续算草稿',exact:true}).click();await p.waitForFunction(()=>localStorage.getItem('studio.resume.run'));
  await p.evaluate(()=>window.testRoot.render(window.React.createElement('div',null,'Unmounted')));await p.locator('.run-detail').waitFor({state:'detached'});
  await p.evaluate(()=>window.renderTest('RunDetail',window.resumeProps));await open.click();assert.equal(await dialog.locator('textarea').isDisabled(),true);
  await dialog.getByRole('button',{name:'重试同一续算请求',exact:true}).click();await dialog.waitFor({state:'detached'});
  const requests=await p.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/run/resume').map(c=>c.data.data));assert.deepEqual(requests[0],requests[1]);
  assert.deepEqual(requests[0].parameters.custom,{temperature:325,active:false});assert.equal(await p.evaluate(()=>localStorage.getItem('studio.resume.run')),null);
 });
 await check('resume-rejects-array-json',async p=>{
  await p.evaluate(()=>window.renderTest('RunDetail',{run:{...window.__test.run,status:'failed'},onRefresh:async()=>{},onError:()=>{}}));await p.locator('.run-actions button').filter({hasText:'续算'}).click();
  const dialog=p.getByRole('dialog');await dialog.getByText('高级 JSON 配置',{exact:true}).click();await dialog.getByRole('textbox',{name:'续算参数 JSON',exact:true}).fill('[]');
  assert.match(await dialog.getByRole('alert').innerText(),/续算参数必须是 JSON 对象/);
  await dialog.getByRole('button',{name:'创建续算草稿',exact:true}).click();assert.equal(await p.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/run/resume').length),0);
 });
 await check('resume-advanced-lossless-edits-and-send-guard',async p=>{
  await p.evaluate(()=>{
   const f=window.__test;f.resumeErrors=[];f.responses={'/api/run/resume':()=>({...f.run,id:'continuation'})};
   return window.renderTest('RunDetail',{run:{...f.run,status:'failed'},onRefresh:()=>{},onError:error=>f.resumeErrors.push(error.message)});
  });
  await p.locator('.run-actions').getByRole('button',{name:'续算',exact:true}).click();
  const dialog=p.getByRole('dialog');await dialog.getByText('高级 JSON 配置',{exact:true}).click();
  const raw=dialog.getByRole('textbox',{name:'续算参数 JSON',exact:true}),create=dialog.getByRole('button',{name:'创建续算草稿',exact:true});
  const duplicate=String.raw`{"checkpoint_files":["unused.xyz"], "checkpoint_\u0066iles":["active.xyz"], "continuation_script":"/fixture/continue.py", "custom":{"large":9007199254740993}}`;
  await raw.fill(duplicate);const checkpoint=dialog.getByRole('textbox',{name:'Checkpoint 文件 1',exact:true});
  assert.equal(await checkpoint.inputValue(),'active.xyz');await checkpoint.fill('state/changed.xyz');
  const edited=duplicate.replace('active.xyz','state/changed.xyz');assert.equal(await raw.inputValue(),edited);
  for(const [source,issue] of [[edited,'重复键'],[edited.replace('"checkpoint_files":["unused.xyz"], ',''),'精度'],['{"checkpoint_files":["state/changed.xyz"],"continuation_script":"/fixture/continue.py","custom":{"large":-0e1}}','精度']]){
   await raw.fill(source);assert.match(await dialog.getByRole('alert').innerText(),new RegExp(issue));await create.click();
   assert.equal(await raw.inputValue(),source);assert.equal(await raw.isEnabled(),true);
   assert.equal(await p.evaluate(()=>localStorage.getItem('studio.resume.run')),null);
   assert.equal(await p.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/run/resume').length),0);
  }
  await raw.fill('{"checkpoint_files":["state/changed.xyz"],"continuation_script":"/fixture/continue.py","custom":{"large":6.02e23}}');
  await create.click();await dialog.waitFor({state:'detached'});
  const requests=await p.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/run/resume'));
  assert.equal(requests.length,1);assert.deepEqual(requests[0].data.data.parameters.custom,{large:6.02e23});
 });
 await check('settings-cancel-restores-preview',async p=>{
  await p.evaluate(()=>window.renderTest('App'));await p.getByRole('button',{name:'设置',exact:true}).filter({visible:true}).click();await p.getByRole('dialog').locator('select').first().selectOption('light');await p.waitForFunction(()=>document.documentElement.dataset.theme==='light');await p.keyboard.press('Escape');await p.getByRole('dialog').waitFor({state:'detached'});assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'dark');
 });
 await check('unknown-approval-is-not-allowable',async p=>{
  await p.evaluate(()=>window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:()=>{}}));await p.locator('.composer textarea').waitFor();await p.evaluate(()=>window.__test.events.forEach(fn=>fn({method:'unrecognized/requestApproval',id:'unknown',params:{reason:'Fixture unsupported request'}})));await p.locator('.approval').waitFor();assert.equal(await p.locator('.approval button').filter({hasText:'允许'}).count(),0);
 });
 await check('modal-skips-disabled-and-hidden',async p=>{
  await p.evaluate(async()=>{const {Modal}=await import('/frontend/ui/Dialogs.tsx');window.testRoot.render(window.React.createElement('div',null,window.React.createElement('button',{id:'outside'},'Outside'),window.React.createElement(Modal,{title:'Disabled fixture',onClose:()=>{}},window.React.createElement('input',{disabled:true}),window.React.createElement('input',{style:{display:'none'}}),window.React.createElement('input',{id:'available'}))));});await p.getByRole('dialog').waitFor();assert.equal(await p.evaluate(()=>document.activeElement.id),'available');await p.evaluate(()=>document.getElementById('outside').focus());assert.equal(await p.evaluate(()=>!!document.activeElement.closest('[role=dialog]')),true);
 });
 await check('bias-library-entry-retires-handwritten-template-with-explicit-planning',async p=>{
  await p.addInitScript(()=>localStorage.setItem('studio.section','bias'));await p.reload();await p.waitForFunction(()=>window.renderTest);await p.evaluate(()=>window.renderTest('App'));await p.getByRole('heading',{name:'Bias 实验室',exact:true}).waitFor();assert.equal(await p.locator('.bias-grid').count(),0);await p.getByRole('button',{name:'开启任务规划',exact:true}).click();await p.waitForFunction(()=>document.querySelector('.composer textarea')?.value.includes('已登记类库'));assert.match(await p.locator('.composer textarea').inputValue(),/不构建、不运行/);assert.equal(await p.getByTestId('agent-planning-mode').isChecked(),true);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.data?.target==='/api/templates/bias')),false);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data?.method==='turn/start')),false);
 });
 await check('dashboard-light-dark-layout',async p=>{
  await p.setViewportSize({width:1280,height:900});await p.evaluate(()=>window.renderTest('App'));await revealWorkspace(p);await connectWorker(p);await p.waitForFunction(()=>document.querySelector('.statusbar')?.textContent?.includes('已连接'));assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await p.screenshot({path:path.join(out,'dashboard-dark.png')});await p.getByRole('button',{name:'切换主题',exact:true}).click();await p.waitForFunction(()=>document.documentElement.dataset.theme==='light');assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await p.screenshot({path:path.join(out,'dashboard-light.png')});
 });
 await check('ase-builder-submits-recipe-and-displays-real-asset',async p=>{
  await selectFixtureConversation(p);
  await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='worker.request'&&data.target==='/api/structures/create'){window.__test.calls.push({method,data});return {path:'/fixture/created.xyz',formula:'Cu',n_atoms:1,positions:[[0,0,0]],symbols:['Cu'],cell:[[3,0,0],[0,3,0],[0,0,3]],provenance:{version:'fixture',assumptions:[{field:'lattice',source:'ASE reference_states'}]}};}return original(method,data);};return window.renderTest('App');});
  await revealWorkspace(p);
  await connectWorker(p);
   await p.locator('nav').getByTestId('navigate-home').click();
  await p.getByTestId('tools-directory').getByRole('button',{name:'数据资产与请求',exact:true}).click();
  await p.getByRole('button',{name:'打开已接入功能',exact:true}).click();
  await p.getByTestId('use-conversation-workspace').click();
  const builder=p.locator('.structure-builder');
  await builder.getByRole('heading',{name:'ASE 结构工坊',exact:true}).waitFor();
  await builder.getByLabel('检查环境',{exact:true}).selectOption('env');
  await builder.getByLabel('元素或分子名称',{exact:true}).fill('Cu');
  await builder.getByRole('button',{name:'生成结构并校验',exact:true}).click();
  const result=builder.locator('.asset-result');
  await result.getByText('created.xyz',{exact:true}).waitFor();
  const recipes=await p.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/structures/create').map(c=>c.data.data));
  assert.deepEqual(recipes,[{project_id:'project',environment_id:'env',recipe:{kind:'bulk',name:'Cu',repeat:[1,1,1]}}]);
  await result.locator('canvas').waitFor();
  await result.getByText('几何检查 · 通过',{exact:true}).waitFor();
  await result.getByText('能量松弛与势模型验证尚未运行。',{exact:true}).waitFor();
  await result.locator('summary').filter({hasText:'假设与来源'}).click();
  await result.getByText('lattice: ASE reference_states',{exact:true}).waitFor();
  await p.screenshot({path:path.join(out,'ase-workshop-result.png')});
 });
 await check('scientific-diagnostics-separate-source-from-runtime',async p=>{
 await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='sources.diagnose'?{sources:[{id:'pygas',name:'pygas',root:'/fixture/pygas',status:'passed',commit:'abcdef',dirty:false}],tools:[{id:'pygas',source_status:'passed',adapter_status:'available',runtime_status:'not_run'}],worker:{environments:[]}}:original(method,data);return window.renderTest('SkillsWorkbench',{provider:'codex',settings:window.__test.settings,onSaved:()=>{},onSelect:()=>{},onError:e=>{throw e;}});});await p.locator('.skill-config>summary').click();await p.locator('.skill-config>details>summary').click();await p.getByRole('button',{name:'检查工具链接',exact:true}).click();await p.locator('.skill-source-observations summary').filter({hasText:'来源与版本'}).click();await p.locator('.skill-source-observations summary').filter({hasText:'工具覆盖'}).click();await p.getByText('/fixture/pygas',{exact:true}).waitFor();assert.match(await p.locator('.skill-source-observations').innerText(),/不等于运行或科学验证/);assert.match(await p.locator('.skill-source-observations').innerText(),/runtime: not_run/);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='agent.connect')),false);
 });
 await check('required-metad-first-advanced-defaults-fold-and-save',async p=>{
  await p.evaluate(()=>{window.__test.task={id:'metad-fields',provider:'codex',threadId:'fixture-thread',name:'MetaD',parameters:{metad:{sigma:.1,height:.02,cv_definition:'selected distance'}},steps:[{id:'metad',title:'MetaD bias',fields:[{key:'metad.seed',label:'随机种子',type:'integer',required:false,advanced:true,default:0,default_source:'engine config'},{key:'metad.height',label:'Gaussian 高度',type:'number',required:true},{key:'metad.cv_definition',label:'CV definition',type:'text',required:true},{key:'metad.sigma',label:'Gaussian 宽度',type:'number',required:true}]}],missingFields:[],artifacts:[],updatedAt:1};return window.renderTest('AgentTaskPage',{worker:false,task:window.__test.task,onError:e=>{throw e;},onReview:()=>{},onRefresh:()=>{}});});
  await p.locator('.visual-step-heading').click();assert.deepEqual(await p.locator('.visual-step-body>.parameter-fields>[data-field]').evaluateAll(rows=>rows.map(r=>r.dataset.field)),['metad.height','metad.cv_definition','metad.sigma']);assert.equal(await p.locator('[data-field="metad.seed"] input').isVisible(),false);await p.locator('.advanced-field-group>summary').click();const seed=p.locator('[data-field="metad.seed"] input');assert.equal(await seed.inputValue(),'0');assert.equal(await p.evaluate(()=>window.__test.task.parameters.metad.seed),undefined);await seed.fill('42');await p.waitForFunction(()=>window.__test.task.parameters.metad.seed===42);await p.locator('.advanced-field-group>summary').click();assert.equal(await seed.isVisible(),false);await p.screenshot({path:path.join(out,'metad-primary-advanced.png')});
 });
 await check('module-red-dot-opens-advanced-and-focuses-missing-input',async p=>{
  await p.evaluate(()=>{window.__test.task={id:'red-dot',provider:'codex',threadId:'fixture-thread',name:'Missing detail',parameters:{metad:{sigma:.1}},steps:[{id:'m',title:'MetaD setup',fields:[{key:'metad.sigma',label:'Width',type:'number',required:true},{key:'metad.stride',label:'Hill interval',type:'integer',required:true,advanced:true}]}],artifacts:[],updatedAt:1};return window.renderTest('AgentTaskPage',{worker:false,task:window.__test.task,onError:e=>{throw e;},onReview:()=>{},onRefresh:()=>{}});});
  await p.locator('.visual-step-heading').waitFor();if(await p.locator('.visual-step-heading').getAttribute('aria-expanded')==='true')await p.locator('.visual-step-heading').click();await p.getByRole('button',{name:'定位模块缺项 · MetaD setup',exact:true}).click();await p.waitForFunction(()=>document.activeElement?.closest('[data-field]')?.getAttribute('data-field')==='metad.stride');assert.equal(await p.locator('.advanced-field-group').evaluate(e=>e.open),true);await p.locator('[data-field="metad.stride"] input').fill('100');await p.locator('[data-task-step="m"].parameters-ready').waitFor();assert.equal(await p.getByRole('button',{name:'定位模块缺项 · MetaD setup',exact:true}).count(),0);
 });
 for(const denied of [false,true])await check('delete-conversation-cleans-owned-pages-and-local-drafts'+(denied?'-storage-denied':''),async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.__test.task={id:'delete-flow',provider:'codex',threadId:'delete-thread',name:'Delete flow',parameters:{},steps:[],missingFields:[],parameterRevision:0,review:{status:'not_run'},artifacts:[],updatedAt:1};window.__test.conversation={id:'codex:delete-thread',provider:'codex',threadId:'delete-thread',name:'Disposable conversation',projectId:'project',taskId:'delete-flow'};localStorage.setItem('studio.conversation','codex:delete-thread');localStorage.setItem('studio.pending.delete-flow',JSON.stringify({temperature:{seq:1,value:300}}));window.studio.invoke=async(method,data)=>{if(method==='conversation.remember')return window.__test.conversation;if(method==='conversation.list')return window.__test.deleted?[]:[window.__test.conversation];if(method==='task.list')return window.__test.deleted?[]:[window.__test.task];if(method==='agent.rpc'&&data.method==='thread/resume')return {thread:{id:'delete-thread'}};if(method==='agent.rpc'&&data.method==='thread/read')return {thread:{id:'delete-thread',turns:[]}};if(method==='conversation.delete'){window.__test.deleted=true;const result={id:'codex:delete-thread',provider:'codex',threadId:'delete-thread',taskIds:['delete-flow']};window.__test.events.forEach(fn=>fn({method:'studio/conversationDeleted',provider:'codex',params:result}));return result;}return original(method,data);};return window.renderTest('App');});
  await p.getByRole('button',{name:'会话菜单 · Disposable conversation',exact:true}).click();const remove=p.getByRole('menuitem',{name:'删除对话 · Disposable conversation',exact:true});await remove.waitFor();await p.waitForFunction(()=>!document.querySelector('.conversation-delete')?.disabled);await remove.click();if(denied)await p.evaluate(()=>{Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Storage disabled','SecurityError');},configurable:true});});await p.getByRole('button',{name:'确认删除',exact:true}).click();await p.waitForFunction(()=>!document.querySelector('.conversation-item'));await p.getByRole('button',{name:'确认删除',exact:true}).waitFor({state:'detached'});if(!denied){assert.equal(await p.evaluate(()=>localStorage.getItem('studio.conversation')),null);assert.equal(await p.evaluate(()=>localStorage.getItem('studio.pending.delete-flow')),null);}assert.equal(await p.getByTestId('agent-task-page').count(),0);assert.equal(await p.locator('.workspace-tab').filter({hasText:'Delete flow'}).count(),0);await p.screenshot({path:path.join(out,'conversation-deleted'+(denied?'-storage-denied':'')+'.png')});
 });
 await check('chart-partial-preview-notice',async p=>{
  await p.evaluate(async()=>{const {Chart}=await import('/frontend/ui/widgets.tsx');window.testRoot.render(window.React.createElement(Chart,{text:Array.from({length:4001},(_,i)=>`${i} ${i+1}`).join('\n'),name:'fixture.out'}));});await p.locator('.chart-note').first().waitFor();assert.match(await p.locator('.chart-wrap').innerText(),/4000/);await p.evaluate(()=>{document.documentElement.dataset.theme='light';window.dispatchEvent(new Event('studio:appearance'));});await p.screenshot({path:path.join(out,'chart-light.png')});
 });
 await check('new-conversation-clears-thread-owned-drafts-and-questions',async p=>{
  await p.evaluate(()=>window.renderTest('App'));
  await p.getByTestId('agent-connect').click();
  await p.getByTestId('agent-planning-mode').check();
  const composer=p.getByRole('textbox',{name:'会话输入框',exact:true});
  await composer.fill('创建一个示例流程');await p.getByRole('button',{name:'发送',exact:true}).click();
  await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='turn/start'));
  await p.evaluate(()=>window.__test.events.forEach(fn=>fn({method:'turn/completed',provider:'codex',params:{threadId:'fixture-thread',turn:{id:'fixture-turn',status:'completed'}}})));
  const activeWorkflow=p.getByTestId('agent-current-workflow');await activeWorkflow.waitFor();
  await composer.fill('不要带到新对话的输入');
  await p.evaluate(()=>{
   const threadId='fixture-thread',turnId='old-follow-up';
   for(const listener of window.__test.events){
    listener({method:'turn/started',provider:'codex',params:{threadId,turn:{id:turnId}}});
    listener({method:'item/tool/requestUserInput',id:'old-question',provider:'codex',params:{threadId,turnId,questions:[{id:'temperature',question:'旧会话问题'}]}});
   }
  });
  const question=p.getByTestId('agent-question-request');
  await question.getByRole('textbox',{name:'旧会话问题',exact:true}).fill('旧回答');
  assert.equal(await question.getAttribute('data-request-turn-id'),'old-follow-up');
  await p.getByTestId('new-conversation').click();
  await question.waitFor({state:'detached'});await composer.waitFor();
  assert.equal(await composer.inputValue(),'');assert.equal(await p.locator('.message').count(),0);
  assert.equal(await activeWorkflow.count(),0);assert.equal(await p.getByTestId('agent-planning-mode').isChecked(),false);
  assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>call.method==='agent.respond')),false);
 });
 await check('workflow-files-picker-adds-normalized-paths-without-duplicates',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.__test.chosen='D:\\data\\inputs\\model.xyz';window.studio.invoke=async(method,data)=>method==='file.choose'?window.__test.chosen:original(method,data);function Host(){const [parameters,setParameters]=window.React.useState({files:[]});window.__test.renderedParameters=parameters;return window.React.createElement(window.FieldComponent,{fields:[{key:'files',label:'Scientific inputs',type:'files',required:true}],parameters,onChange:(key,value)=>setParameters({...parameters,[key]:value}),onError:e=>{throw e;}});}return import('/frontend/ui/ParameterFields.tsx').then(m=>{window.FieldComponent=m.ParameterFields;window.testRoot.render(window.React.createElement(Host));});});
  const field=p.locator('[data-field="files"]');await field.getByRole('button',{name:'添加文件',exact:true}).click();await p.waitForFunction(()=>window.__test.renderedParameters.files.length===1);assert.deepEqual(await p.evaluate(()=>window.__test.renderedParameters.files),['/mnt/d/data/inputs/model.xyz']);await field.getByRole('button',{name:'添加文件',exact:true}).click();assert.equal(await field.locator('.parameter-file').count(),1);await p.evaluate(()=>window.__test.chosen=null);await field.getByRole('button',{name:'添加文件',exact:true}).click();assert.equal(await field.locator('.parameter-file').count(),1);await field.locator('.manual-file-import summary').click();await field.getByLabel('新文件路径',{exact:true}).fill('/home/user/run.in');await field.getByRole('button',{name:'添加路径',exact:true}).click();assert.deepEqual(await p.evaluate(()=>window.__test.renderedParameters.files),['/mnt/d/data/inputs/model.xyz','/home/user/run.in']);
 });
 await check('workflow-filters-preserve-original-step-number',async p=>{
  await p.evaluate(()=>{window.__test.task={id:'numbered',provider:'codex',threadId:'fixture-thread',name:'Stable steps',parameters:{temperature:300},steps:[{id:'structure',title:'Structure',fields:[]},{id:'conditions',title:'Conditions',fields:[{key:'temperature',label:'Temperature',type:'number',required:true}]},{id:'cv',title:'Collective variables',fields:[{key:'sigma',label:'Width',type:'number',required:true}]}],missingFields:['sigma'],artifacts:[],updatedAt:1};return window.renderTest('AgentTaskPage',{worker:false,task:window.__test.task,onError:e=>{throw e;},onReview:()=>{},onRefresh:()=>{}});});await p.getByLabel('只看缺项').check();assert.equal(await p.locator('.visual-step-heading .step-number').innerText(),'3');await p.getByLabel('只看缺项').uncheck();await p.getByLabel('搜索流程参数').fill('Conditions');assert.equal(await p.locator('.visual-step-heading .step-number').innerText(),'2');
 });
 await check('settings-source-scope-is-explicit-and-can-select-none',async p=>{
 await p.evaluate(()=>window.renderTest('SkillsWorkbench',{provider:'codex',settings:window.__test.settings,onSaved:()=>{},onSelect:()=>{},onError:e=>{throw e;}}));await p.locator('.skill-config>summary').click();await p.locator('.skill-config>details>summary').click();const scope=p.locator('.source-scope-options');assert.equal(await scope.locator('input:checked').count(),5);for(const label of ['PyDyn','GPUMD','HotPP','TorchNEP','pyGAS'])await p.getByLabel('启用源码 · '+label,{exact:true}).uncheck();assert.equal(await scope.locator('input:checked').count(),0);assert.equal(await p.evaluate(()=>window.__test.settings.sourceIds),undefined);await p.getByTestId('save-scientific-skills').click();await p.waitForFunction(()=>Array.isArray(window.__test.settings.sourceIds));assert.deepEqual(await p.evaluate(()=>window.__test.settings.sourceIds),[]);
 });
 await check('nested-coordinate-and-pbc-edits-preserve-scientific-types',async p=>{
  await p.evaluate(()=>{function Host(){const [parameters,setParameters]=window.React.useState({positions:[[0,1,2],[3,4,5]],pbc:[true,true,true]});window.__test.renderedParameters=parameters;return window.React.createElement(window.FieldComponent,{fields:[{key:'positions',label:'Coordinates',type:'list',required:true},{key:'pbc',label:'Periodic axes',type:'list',required:true}],parameters,onChange:(key,value)=>setParameters({...parameters,[key]:value}),onError:e=>{throw e;}});}return import('/frontend/ui/ParameterFields.tsx').then(m=>{window.FieldComponent=m.ParameterFields;window.testRoot.render(window.React.createElement(Host));});});
  await p.locator('[data-field="positions"] input[type=number]').first().fill('9');await p.locator('[data-field="pbc"] input[type=checkbox]').last().uncheck();const value=await p.evaluate(()=>window.__test.renderedParameters);assert.deepEqual(value.positions,[[9,1,2],[3,4,5]]);assert.deepEqual(value.pbc,[true,true,false]);assert.equal(Array.isArray(value.positions[0]),true);assert.equal(typeof value.pbc[2],'boolean');assert.equal(await p.locator('.parameter-matrix').count(),1);await p.getByRole('button',{name:'添加行',exact:true}).click();await p.waitForFunction(()=>window.__test.renderedParameters.positions.length===3);assert.deepEqual(await p.evaluate(()=>window.__test.renderedParameters.positions[2]),[0,0,0]);await p.getByRole('button',{name:'删除行 1',exact:true}).click();assert.deepEqual(await p.evaluate(()=>window.__test.renderedParameters.positions),[[9,1,2],[0,0,0]]);await p.locator('[data-field="positions"] input[type=number]').first().fill('');assert.equal(await p.evaluate(()=>window.__test.renderedParameters.positions[0][0]),null);assert.equal(await p.evaluate(()=>Number.isNaN(window.__test.renderedParameters.positions[0][0])),false);await p.getByRole('button',{name:'删除行 1',exact:true}).click();await p.getByRole('button',{name:'删除行 0',exact:true}).click();assert.deepEqual(await p.evaluate(()=>window.__test.renderedParameters.positions),[]);await p.getByRole('button',{name:'添加行',exact:true}).click();assert.deepEqual(await p.evaluate(()=>window.__test.renderedParameters.positions),[[0,0,0]]);
 });
 await check('host-owned-conversation-navigation-retires-agent-duplicates',async p=>{
  await p.evaluate(()=>window.renderTest('Agent',{planningMode:true,onPlanningModeChange:()=>{},context:'{}',onNewConversation:()=>window.__test.newConversationRequested=true,onError:e=>{throw e;}}));assert.equal(await p.getByRole('button',{name:'新会话',exact:true}).count(),0);assert.equal(await p.locator('.thread-select').count(),0);assert.equal(await p.getByTestId('agent-new-conversation-fallback').count(),0);assert.equal(await p.getByTestId('agent-planning-mode').isVisible(),true);assert.equal(await p.evaluate(()=>window.__test.newConversationRequested),undefined);
 });
 await check('late-workflow-review-does-not-reopen-a-new-conversation',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.__test.task={id:'review-old',provider:'codex',threadId:'fixture-thread',name:'Old workflow',workflowVersion:2,parameters:{temperature:300},parameterRevision:0,review:{status:'not_run'},steps:[{id:'conditions',title:'Conditions',fields:[{key:'temperature',label:'Temperature',type:'number',required:true}]}],missingFields:[],artifacts:[],updatedAt:1};const conversation={id:'codex:fixture-thread',provider:'codex',threadId:'fixture-thread',name:'Old conversation',projectId:'project',taskId:'review-old'};window.studio.invoke=async(method,data)=>{if(method==='task.list')return [window.__test.task];if(method==='conversation.select'){window.__test.calls.push({method,data});if(!window.__test.reviewWasDelayed){window.__test.reviewWasDelayed=true;return new Promise(resolve=>window.__test.releaseReview=()=>resolve(conversation));}return conversation;}if(method==='agent.rpc'&&data.method==='thread/resume')return {thread:{id:'fixture-thread'}};if(method==='agent.rpc'&&data.method==='thread/read')return {thread:{id:'fixture-thread',turns:[]}};return original(method,data);};localStorage.setItem('studio.section','agent-task:review-old');return window.renderTest('App');});
  await p.getByTestId('workflow-review-entry').locator(':scope > summary').click();await p.getByTestId('review-workflow').click();await p.waitForFunction(()=>typeof window.__test.releaseReview==='function');await p.getByRole('button',{name:'新对话',exact:true}).click();await p.getByTestId('agent-task-page').waitFor({state:'detached'});await p.evaluate(()=>window.__test.releaseReview());await p.waitForFunction(()=>window.__test.reviewWasDelayed);await p.waitForTimeout(350);assert.equal(await p.getByTestId('agent-task-page').count(),0);assert.equal(await p.locator('.conversation-item.selected-conversation').count(),0);assert.equal(await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data?.method==='turn/start').length),0);assert.equal(await p.locator('.composer textarea').inputValue(),'');
 });

 for(const mode of ['busy','late-status','late-inspect','late-task','cross-target','wrong-status-id'])await check('deployment-snapshot-ownership-'+mode,async p=>{
  await p.evaluate(mode=>{
   const config={target:'local',projectId:'project',targetId:'env',inputSource:'local',directoryName:'test',maxSeconds:60,gpu:0,resources:{queue:'',cpus:1,gpus:1,memory_mb:4096}};
   const result=id=>({...window.__test.run,id,snapshots:[{name:'run.py',sha256:id+'-hash',size:id==='old'?1:2}]});
   window.__test.task={id:'race',name:'Snapshot ownership',parameters:{engine:'pydyn.md'},parameterRevision:1,review:{status:'ready',parameterRevision:1},deployment:{revision:1,config,prepared:{artifactId:'old',parameterRevision:1,deploymentRevision:1}}};
   window.__test.responses={
    '/api/run/status':request=>{
     const id=request.data.run_id;
     if(id==='old'&&['late-status','late-task','cross-target'].includes(mode))return new Promise(resolve=>window.__test.finishOld=()=>resolve(result('old')));
     return result(mode==='wrong-status-id'?'unexpected':id);
    },
    '/api/cluster/status':request=>({...result(request.data.run_id),kind:'cluster-run'}),
    '/api/run/input':()=>new Promise(resolve=>window.__test.finishInspect=()=>resolve({name:'run.py',sha256:'old-hash',text:'STALE_PREVIEW_TEXT'}))
   };
   if(mode==='cross-target'){window.__test.project.policy.clusters=['env'];window.__test.responses['/api/clusters']=()=>[{id:'env',name:'Synthetic remote target'}];}
   const original=window.studio.invoke;
   window.studio.invoke=async(method,data)=>{
    if(method==='task.linkRun')return window.__test.task;
    if(method==='task.deployment.save')return new Promise(resolve=>{
     const finish=()=>{window.__test.task={...window.__test.task,deployment:{...window.__test.task.deployment,revision:2}};resolve(window.__test.task);};
     if(mode==='busy')window.__test.finishSave=finish;else finish();
    });
    if(method==='task.deployment.prepare'){window.__test.task={...window.__test.task,deployment:{...window.__test.task.deployment,prepared:{artifactId:'new',parameterRevision:1,deploymentRevision:2}}};return result('new');}
    return original(method,data);
   };
   window.props={task:window.__test.task,worker:true,projects:[window.__test.project],environments:[window.__test.environment],onTask:()=>{},onRun:()=>{},onError:e=>window.__test.error=String(e),onRefresh:()=>window.renderTest('DeploymentPanel',{...window.props,task:window.__test.task})};
   return window.renderTest('DeploymentPanel',window.props);
  },mode);
  if(mode==='wrong-status-id'){
   await p.waitForFunction(()=>window.__test.calls.some(c=>c.data?.target==='/api/run/status'));await p.waitForTimeout(100);
   assert.equal(await p.getByTestId('review-input-snapshots').count(),0);assert.equal(await p.getByTestId('execute-deployment').isDisabled(),true);
  }else{
   if(['late-status','late-task','cross-target'].includes(mode))await p.waitForFunction(()=>window.__test.finishOld);else await p.getByTestId('review-input-snapshots').waitFor();
   if(mode==='late-status'){
    assert.equal(await p.getByTestId('prepare-deployment').isDisabled(),true);
    await p.evaluate(()=>{const current=window.__test.task;window.__test.task={...current,deployment:{...current.deployment,revision:2,prepared:{artifactId:'new',parameterRevision:1,deploymentRevision:2}}};return window.renderTest('DeploymentPanel',{...window.props,task:window.__test.task});});
   }else if(mode==='late-inspect'){
    await p.locator('.input-snapshot-list button').click();await p.waitForFunction(()=>window.__test.finishInspect);
    await p.evaluate(()=>{window.__test.task={...window.__test.task,deployment:{...window.__test.task.deployment,revision:2,prepared:{artifactId:'new',parameterRevision:1,deploymentRevision:2}}};return window.renderTest('DeploymentPanel',{...window.props,task:window.__test.task});});
   }else if(mode==='late-task'||mode==='cross-target'){
    await p.evaluate(mode=>{window.__test.task={...window.__test.task,id:'other-task',deployment:{...window.__test.task.deployment,config:{...window.__test.task.deployment.config,target:mode==='cross-target'?'cluster':'local',resources:{...window.__test.task.deployment.config.resources,queue:mode==='cross-target'?'short':''}},prepared:{artifactId:'new',parameterRevision:1,deploymentRevision:1}}};return window.renderTest('DeploymentPanel',{...window.props,task:window.__test.task});},mode);
   }else{
    await p.getByTestId('prepare-deployment').click();
    if(mode==='busy'){
     await p.waitForFunction(()=>window.__test.finishSave);assert.equal(await p.getByTestId('review-input-snapshots').count(),0);assert.equal(await p.getByTestId('execute-deployment').isDisabled(),true);await p.evaluate(()=>window.__test.finishSave());
    }
   }
   await p.waitForFunction(()=>document.querySelector('.deployment-page')?.textContent?.includes('new-hash'));
   await p.waitForFunction(()=>!document.querySelector('[data-testid=review-input-snapshots]')?.disabled);
   await p.getByTestId('review-input-snapshots').check();assert.equal(await p.getByTestId('execute-deployment').isDisabled(),false);
   if(mode==='late-inspect')await p.evaluate(()=>window.__test.finishInspect());else if(['late-status','late-task','cross-target'].includes(mode))await p.evaluate(()=>window.__test.finishOld());
   await p.waitForTimeout(100);await p.locator('.snapshot-input-identity summary').click();assert.match(await p.locator('.input-snapshot-list').innerText(),/new-hash/);assert.doesNotMatch(await p.locator('.deployment-page').innerText(),/STALE_PREVIEW_TEXT|old-hash/);assert.equal(await p.getByTestId('review-input-snapshots').isChecked(),true);assert.equal(await p.getByTestId('execute-deployment').isDisabled(),false);
   if(mode==='cross-target'){assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.data?.target==='/api/cluster/status'&&c.data.data?.run_id==='new')),true);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.data?.target==='/api/run/status'&&c.data.data?.run_id==='new')),false);}
  }
  assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='task.execute')),false);
 });

 await check('authoring-project-footer-does-not-claim-gpu-permission',async p=>{
  await selectFixtureConversation(p,'project');
  await p.evaluate(()=>{window.__test.project={...window.__test.project,name:'Long draft request',authoring_only:true,authoring_task_id:'draft',policy:{...window.__test.project.policy,engines:[]}};return window.renderTest('App');});await revealWorkspace(p);await connectWorker(p);await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='worker.request'&&c.data.method==='GET'&&c.data.target==='/api/projects'));
  assert.match(await p.locator('.title-path').innerText(),/Manual check/);assert.doesNotMatch(await p.locator('.statusbar').innerText(),/GPU 0|项目授权/);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='task.execute'||c.method==='worker.request'&&c.data.method==='POST')),false);
 });
 await check('compute-authorization-form-is-explicit-validates-and-syncs-json',async p=>{
  await p.evaluate(()=>window.renderTest('ProjectAuthorizationForm',{environments:[window.__test.environment],suggestedInputRoot:'/fixture/draft/inputs',onSubmit:async value=>window.__test.authorization=value}));
  const implemented=await p.evaluate(async()=>(await import('/frontend/ui/presentation/engines.ts')).engines.map(([id])=>id));
  assert.equal(await p.getByTestId('project-tools-details').getAttribute('open'),null);assert.equal(await p.getByTestId('project-resource-details').getAttribute('open'),null);assert.equal(await p.getByLabel('GPU 编号',{exact:true}).inputValue(),'0');assert.equal(await p.getByLabel('计算环境',{exact:true}).inputValue(),'env');assert.equal(await p.getByLabel('输入目录',{exact:true}).inputValue(),'/fixture/draft/inputs');assert.equal(await p.getByTestId('project-tools-details').locator('input:checked').count(),implemented.length);
  const summary=p.getByTestId('project-resource-summary');assert.deepEqual(await summary.locator('dt').allTextContents(),['GPU','时长上限 · s','最大并发数']);assert.deepEqual(await summary.locator('dd').allTextContents(),['0','3600','1']);
  await p.getByLabel('输入目录',{exact:true}).fill('');await p.getByTestId('save-project-authorization').click();assert.equal(await p.evaluate(()=>!!window.__test.authorization),false);assert.match(await p.locator('[data-testid=project-authorization]').innerText(),/Linux 绝对/);
  await p.getByLabel('项目名称',{exact:true}).fill('Bounded compute');await p.getByRole('button',{name:'使用当前流程输入目录',exact:true}).click();
  await p.locator('.authorization-json summary').click();await p.waitForFunction(()=>document.querySelector('.authorization-json textarea')?.value.includes('Bounded compute'));await p.getByLabel('项目名称',{exact:true}).fill('Updated compute');await p.waitForFunction(()=>document.querySelector('.authorization-json textarea')?.value.includes('Updated compute'));
  const invalid={name:'Unsafe',policy:{engines:['pydyn.md'],gpus:[0],max_seconds:60,max_concurrent:1,input_roots:[],environments:['env']}};await p.getByLabel('高级 JSON 授权',{exact:true}).fill(JSON.stringify(invalid));await p.getByTestId('save-project-authorization').click();assert.equal(await p.evaluate(()=>!!window.__test.authorization),false);const apply=p.getByRole('button',{name:'应用 JSON',exact:true});
  await captureTransition(p,{from:'app.projNew',to:'app.projNew',button:'应用 JSON',when:'高级 JSON 授权缺少绝对输入目录',description:'高级授权 JSON 缺少必需的输入目录，真实点击显示字段错误。',action:async()=>{
   await apply.click();assert.match(await p.locator('.project-authorization').innerText(),/Linux 绝对/);assert.equal(await p.evaluate(()=>!!window.__test.authorization),false);
  }});
  await p.getByRole('button',{name:'从表单重置 JSON',exact:true}).click();
  const json=p.getByLabel('高级 JSON 授权',{exact:true}),updated=JSON.parse(await json.inputValue());updated.name='Applied JSON proposal';await json.fill(JSON.stringify(updated,null,2));
  await captureTransition(p,{from:'app.projNew',to:'app.projNew',button:'应用 JSON',when:'高级 JSON 授权有效',description:'指针应用高级授权范围，名称同步到表单，授权仍待显式保存。',action:async()=>{
   await apply.click();await p.waitForFunction(()=>document.querySelector('.project-authorization input')?.value==='Applied JSON proposal');assert.equal(await p.evaluate(()=>!!window.__test.authorization),false);
  }});
  await p.getByTestId('save-project-authorization').click();await p.waitForFunction(()=>window.__test.authorization);assert.deepEqual(await p.evaluate(()=>window.__test.authorization.policy.input_roots),['/fixture/draft/inputs']);assert.deepEqual(await p.evaluate(()=>window.__test.authorization.policy.engines),implemented);assert.deepEqual(await p.evaluate(()=>window.__test.authorization.policy.gpus),[0]);assert.deepEqual(await p.evaluate(()=>window.__test.authorization.policy.environments),['env']);assert.deepEqual(await p.evaluate(()=>window.__test.authorization.policy.clusters),[]);
 });
 await check('project-setup-multiple-environments-needs-one-explicit-choice',async p=>{
  await p.evaluate(()=>window.renderTest('ProjectAuthorizationForm',{environments:[window.__test.environment,{...window.__test.environment,id:'env-two',name:'Second environment'}],suggestedInputRoot:'/fixture/current/inputs',onSubmit:async value=>window.__test.authorization=value}));await p.getByLabel('项目名称',{exact:true}).fill('Two environments');assert.equal(await p.getByLabel('计算环境',{exact:true}).inputValue(),'');await p.getByTestId('save-project-authorization').click();assert.equal(await p.evaluate(()=>!!window.__test.authorization),false);await p.getByLabel('计算环境',{exact:true}).selectOption('env-two');await p.getByTestId('save-project-authorization').click();await p.waitForFunction(()=>window.__test.authorization);assert.deepEqual(await p.evaluate(()=>window.__test.authorization.policy.environments),['env-two']);assert.deepEqual(await p.evaluate(()=>window.__test.authorization.policy.clusters),[]);
 });
 await check('project-gpu-ids-blank-grants-zero-and-invalid-text-never-saves',async p=>{
  await p.evaluate(()=>{
   window.__test.gpuSpec={name:'CPU project',policy:{engines:['installation.check'],gpus:[2],max_seconds:60,max_concurrent:1,input_roots:['/fixture/inputs'],environments:['env']}};
   return window.renderTest('ProjectAuthorizationForm',{environments:[window.__test.environment],initialSpec:window.__test.gpuSpec,onSubmit:async value=>window.__test.authorization=value});
  });
  const form=p.getByTestId('project-authorization'),gpu=form.getByLabel('GPU 编号',{exact:true}),save=form.getByTestId('save-project-authorization');
  const advanced=form.getByLabel('高级 JSON 授权',{exact:true});
  await gpu.waitFor();
  assert.equal(await gpu.inputValue(),'2');
  assert.match(await form.innerText(),/留空表示不授权此作业服务的 GPU/);
  await gpu.fill('2,,7');
  assert.equal(await gpu.getAttribute('aria-invalid'),'true');
  assert.equal(await save.isDisabled(),true);
  await form.locator('.authorization-json summary').click();
  assert.equal(JSON.parse(await advanced.inputValue()).policy.gpus,'2,,7');
  const setJson=async gpus=>advanced.fill(await p.evaluate(value=>JSON.stringify({...window.__test.gpuSpec,policy:{...window.__test.gpuSpec.policy,gpus:value}}),gpus));
  await setJson([true]);
  await form.getByRole('button',{name:'应用 JSON',exact:true}).click();
  assert.equal(await gpu.inputValue(),'2,,7');
  assert.equal(await p.evaluate(()=>!!window.__test.authorization),false);
  await setJson([]);
  await form.getByRole('button',{name:'应用 JSON',exact:true}).click();
  assert.equal(await gpu.inputValue(),'');
  assert.notEqual(await gpu.getAttribute('aria-invalid'),'true');
  assert.match(await form.getByTestId('project-resource-summary').innerText(),/未授权此作业服务的 GPU/);
  await save.click();
  await p.waitForFunction(()=>window.__test.authorization);
  assert.deepEqual(await p.evaluate(()=>window.__test.authorization),await p.evaluate(()=>({...window.__test.gpuSpec,policy:{...window.__test.gpuSpec.policy,gpus:[]}})));
 });
 await check('project-setup-explicit-cluster-entry-blocks-late-local-environment-default',async p=>{
  await p.evaluate(()=>{window.__projectLateProps={environments:[],suggestedInputRoot:'/fixture/current/inputs',onSubmit:async value=>window.__test.authorization=value};return window.renderTest('ProjectAuthorizationForm',window.__projectLateProps);});await p.getByLabel('项目名称',{exact:true}).fill('Explicit remote scope');await p.getByTestId('project-resource-details').locator('summary').click();await p.getByLabel('允许的集群 ID · 每行一个',{exact:true}).fill('explicit-cluster');await p.evaluate(()=>window.renderTest('ProjectAuthorizationForm',{...window.__projectLateProps,environments:[window.__test.environment]}));await p.waitForFunction(()=>document.querySelector('.project-basic-resources select option[value="env"]'));assert.equal(await p.getByLabel('计算环境',{exact:true}).inputValue(),'');await p.getByTestId('save-project-authorization').click();await p.waitForFunction(()=>window.__test.authorization);assert.deepEqual(await p.evaluate(()=>window.__test.authorization.policy.environments),[]);assert.deepEqual(await p.evaluate(()=>window.__test.authorization.policy.clusters),['explicit-cluster']);
 });
 await check('existing-project-settings-retain-restricted-policy-on-name-edit',async p=>{
  await p.evaluate(()=>{window.__test.existing={name:'Existing',policy:{engines:['pydyn.md'],gpus:[2],max_seconds:90,max_concurrent:1,input_roots:['/saved/input'],environments:['old-registration']}};return window.renderTest('ProjectAuthorizationForm',{environments:[window.__test.environment],initialSpec:window.__test.existing,onSubmit:async value=>window.__test.authorization=value});});assert.equal(await p.getByLabel('GPU 编号',{exact:true}).inputValue(),'2');assert.equal(await p.getByLabel('计算环境',{exact:true}).inputValue(),'old-registration');assert.equal(await p.getByLabel('输入目录',{exact:true}).inputValue(),'/saved/input');assert.equal(await p.getByTestId('project-tools-details').locator('input:checked').count(),1);assert.equal(await p.getByTestId('save-project-authorization').isDisabled(),true);assert.doesNotMatch(await p.getByTestId('project-authorization').innerText(),/工具默认可用/);await p.getByLabel('项目名称',{exact:true}).fill('Renamed existing');await p.getByTestId('save-project-authorization').click();await p.waitForFunction(()=>window.__test.authorization);assert.deepEqual(await p.evaluate(()=>window.__test.authorization.policy),await p.evaluate(()=>window.__test.existing.policy));
 });
 await check('project-menu-one-labelled-new-chat-and-grouped-project-settings',async p=>{
  await p.evaluate(()=>window.renderTest('App'));await p.getByTestId('new-conversation').waitFor();assert.equal(await p.getByTestId('workspace-project-menu').count(),0);assert.equal(await p.getByTestId('new-conversation').innerText(),'新对话');
  const navigation=p.getByRole('navigation',{name:'工作台导航',exact:true});
  assert.equal(await p.getByTestId('new-conversation').count(),1);
  assert.equal(await navigation.getByRole('button',{name:'创建项目与授权',exact:true}).count(),0);
  assert.equal(await p.getByTestId('navigate-home').getAttribute('aria-current'),'page');
  await p.getByTestId('navigate-runs').click();await p.getByTestId('jobs-page').waitFor();
  assert.equal(await p.getByTestId('navigate-runs').getAttribute('aria-current'),'page');
  assert.equal(await p.getByTestId('navigate-home').getAttribute('aria-current'),null);
  await openSkills(p);await p.locator('nav').getByTestId('navigate-home').click();
  const icons=p.locator('.tool-directory-grid [data-testid^="open-tool-"] [data-module-icon]');
  const modules=await icons.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-module-icon')));
  assert.deepEqual(modules,['md','pygas','training','hamiltonian','activelearning','assets','viewer','queue']);
  assert.equal(new Set(await icons.evaluateAll(nodes=>nodes.map(n=>n.innerHTML))).size,modules.length);
  await p.getByTestId('navigate-home').click();await connectWorker(p);await p.waitForFunction(()=>document.querySelector('.resource-mini small')?.textContent.includes('已连接 · 服务版本未核对'));assert.equal(await p.getByTestId('worker-service-version').getAttribute('data-version'),'unconfirmed');assert.match(await p.getByTestId('worker-service-version').innerText(),/作业服务实现版本尚未核对/);await p.getByTestId('navigate-home').click();await p.getByTestId('navigate-compute-resources').click();
  await p.getByTestId('compute-resource-console').getByRole('heading',{name:'计算资源',exact:true}).waitFor();
  assert.equal(await p.getByTestId('navigate-compute-resources').getAttribute('aria-current'),'page');
  await p.waitForFunction(()=>window.__test.calls.some(call=>call.method==='compute.console.snapshot'));
  assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>call.method==='worker.request'&&call.data.method==='POST')),false);
  await p.getByTestId('navigate-home').click();
  await p.getByTestId('tools-directory').getByRole('button',{name:'计算环境',exact:true}).click();
  await p.getByTestId('compute-environments').getByRole('heading',{name:'计算环境',exact:true}).waitFor();
  await p.waitForFunction(()=>window.__test.calls.some(call=>call.method==='worker.request'&&call.data.target==='/api/runtime-guide'));
  assert.deepEqual(await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.request'&&c.data.method==='POST').map(c=>({target:c.data.target,data:c.data.data}))),[{target:'/api/runtime-guide',data:{environment_id:'env',engine:'pydyn.md'}}]);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='compute.setup'||/prepare|execute/.test(c.method))),false);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='turn/start')),false);
 });

 await check('current-draft-and-historical-run-have-independent-stages',async p=>{
  await p.evaluate(()=>{window.__test.task={id:'history',name:'Current draft',workflowVersion:2,provider:'codex',threadId:'fixture',parameterRevision:2,updatedAt:1,parameters:{temperature:315},review:{status:'not_run',parameterRevision:1},artifacts:[{id:'run',kind:'run',preparedRevision:1}]};window.__test.run={...window.__test.run,status:'succeeded'};return window.renderTest('AgentTaskPage',{worker:true,task:window.__test.task,onError:e=>{throw e;},onRefresh:()=>{}});});
  await p.getByTestId('workflow-run-history').waitFor();assert.equal(await p.getByTestId('workflow-run-history').evaluate(node=>node.open),false);assert.match(await p.getByTestId('workflow-run-history').innerText(),/历史作业/);assert.match(await p.getByTestId('workflow-run-history').innerText(),/参数版本 1/);
  await p.evaluate(()=>{window.__test.task={...window.__test.task,artifacts:[{id:'run',kind:'run'}]};return window.renderTest('AgentTaskPage',{worker:true,task:window.__test.task,onError:e=>{throw e;},onRefresh:()=>{}});});assert.match(await p.getByTestId('workflow-run-history').innerText(),/版本未记录/);
 });
 await check('actual-file-preview-keeps-path-sha-and-drops-old-response',async p=>{
  await p.evaluate(()=>{window.__test.task={id:'preview',name:'Files',workflowVersion:2,provider:'codex',threadId:'fixture',parameterRevision:1,updatedAt:1,parameters:{files:['/fixture/source.py','/fixture/bias.pt']},steps:[{id:'files',title:'Inputs',fields:[{key:'files',label:'Input files',type:'files',required:true}]}],artifacts:[]};const original=window.studio.invoke;window.__previewPending={};window.studio.invoke=async(method,data)=>method==='task.input.read'?new Promise(resolve=>window.__previewPending[data.path]=resolve):original(method,data);window.props={worker:true,task:window.__test.task,onError:e=>{throw e;},onRefresh:()=>{}};return window.renderTest('AgentTaskPage',window.props);});
  await p.locator('.visual-step-heading').click();await p.getByRole('button',{name:'预览实际文件 source.py',exact:true}).click();await p.waitForFunction(()=>window.__previewPending['/fixture/source.py']);assert.equal(await p.getByTestId('task-input-preview').getAttribute('aria-busy'),'true');
  await p.getByRole('button',{name:'预览实际文件 bias.pt',exact:true}).click();await p.waitForFunction(()=>window.__previewPending['/fixture/bias.pt']);await p.evaluate(()=>window.__previewPending['/fixture/source.py']({path:'/fixture/source.py',sha256:'OLD-SHA',size:3,text:'STALE-TEXT'}));await p.evaluate(()=>window.__previewPending['/fixture/bias.pt']({path:'/fixture/bias.pt',sha256:'CURRENT-SHA',size:80,binary:true}));await p.waitForFunction(()=>document.querySelector('[data-testid=task-input-preview]')?.textContent.includes('CURRENT-SHA'));assert.doesNotMatch(await p.getByTestId('task-input-preview').innerText(),/STALE-TEXT|OLD-SHA/);assert.match(await p.getByTestId('task-input-preview').innerText(),/二进制文件/);
  await p.getByRole('button',{name:'预览实际文件 source.py',exact:true}).click();await p.evaluate(()=>{window.__test.task={...window.__test.task,parameterRevision:2,updatedAt:2};return window.renderTest('AgentTaskPage',{...window.props,task:window.__test.task});});await p.evaluate(()=>window.__previewPending['/fixture/source.py']({path:'/fixture/source.py',sha256:'STALE-AFTER-EDIT',size:3,text:'STALE-EDIT'}));await p.waitForTimeout(100);assert.equal(await p.getByTestId('task-input-preview').count(),0);
 });
 await check('codex-null-account-metadata-still-allows-real-call-attempt',async p=>{
  await p.evaluate(()=>window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>{throw e;}}));await p.getByTestId('agent-connect').click();await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='model/list'));await p.locator('.composer textarea').fill('Bounded sentinel');assert.equal(await p.getByRole('button',{name:'发送',exact:true}).isEnabled(),true);await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='turn/start'));await openAgentOptions(p);assert.doesNotMatch(await p.getByTestId('provider-access').innerText(),/已登录/);
 });
 await check('studio-only-thread-list-requires-explicit-external-import',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='agent.rpc'&&data.method==='thread/list'){window.__test.calls.push({method,data});return {data:[{id:'external-sentinel',name:'Synthetic external sentinel'}]};}if(method==='agent.rpc'&&['thread/read','thread/resume'].includes(data.method)){window.__test.calls.push({method,data});return {thread:{id:data.params.threadId,turns:[]}};}return original(method,data);};return window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>{throw e;}});});
  await p.getByTestId('agent-connect').click();await openAgentOptions(p);await p.getByRole('button',{name:'导入已有 Agent 会话',exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&['thread/list','thread/read','thread/resume'].includes(c.data.method))),false);
  await p.getByRole('button',{name:'导入已有 Agent 会话',exact:true}).click();await p.getByLabel('选择外部会话导入').selectOption('external-sentinel');await p.waitForFunction(()=>window.__test.conversation?.threadId==='external-sentinel');assert.deepEqual(await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&['thread/read','thread/resume'].includes(c.data.method)).map(c=>c.data.params.threadId)),['external-sentinel','external-sentinel']);
 });
 await check('late-account-and-model-refresh-belong-to-the-selected-provider',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.__late=false;window.studio.invoke=async(method,data)=>{if(method==='agent.account'&&data.provider==='codex'&&window.__late)return new Promise(resolve=>window.__finishAccount=()=>resolve({account:{type:'WRONG'},modelAccess:'passed'}));if(method==='agent.rpc'&&data.method==='model/list'&&data.provider==='codex'&&window.__late)return new Promise(resolve=>window.__finishModels=()=>resolve({data:[{id:'wrong',model:'WRONG-OLD-MODEL'}]}));return original(method,data);};return window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>{throw e;}});});
  await p.getByTestId('agent-connect').click();await openAgentOptions(p);await p.getByTestId('provider-access').waitFor();await p.evaluate(()=>{window.__late=true;window.__test.events.forEach(fn=>{fn({provider:'codex',method:'studio/accountUpdated',params:{}});fn({provider:'codex',method:'studio/configUpdated',params:{}});});});await p.waitForFunction(()=>window.__finishAccount&&window.__finishModels);await openAgentOptions(p);await p.getByTestId('agent-provider').selectOption('deepseek');await p.getByRole('button',{name:'连接 DeepSeek API',exact:true}).click();await openAgentOptions(p);await p.getByTestId('provider-access').waitFor();await p.evaluate(()=>{window.__finishAccount();window.__finishModels();});await p.waitForTimeout(100);assert.equal(await p.getByTestId('agent-provider').inputValue(),'deepseek');assert.doesNotMatch(await p.locator('.agent-primary').innerText(),/WRONG-OLD-MODEL/);assert.doesNotMatch(await p.locator('[data-testid=provider-access]>span').innerText(),/调用已验证|WRONG/);
 });
 await check('font-floor-is-final-pixels-and-visible-task-labels-respect-it',async p=>{
  await p.evaluate(()=>{window.__test.settings={...window.__test.settings,fontSize:18,minimumFontSize:18,chatFontSize:14};return window.renderTest('App');});await p.waitForFunction(()=>Math.abs(parseFloat(getComputedStyle(document.documentElement).fontSize)-18)<.1);await openAgentOptions(p);assert.equal(await p.evaluate(()=>parseFloat(getComputedStyle(document.querySelector('.agent-tools-status')).fontSize)>=18),true);assert.equal(await p.evaluate(()=>parseFloat(getComputedStyle(document.querySelector('.statusbar span')).fontSize)>=18),true);
  await p.evaluate(()=>window.renderTest('AgentTaskPage',{worker:false,task:{id:'fonts',name:'Long path '+('/long'.repeat(20)),parameters:{temperature:300},steps:[],artifacts:[],parameterRevision:1},onError:()=>{},onRefresh:()=>{}}));const preview=p.getByTestId('module-field-preview').getByRole('button');await preview.waitFor();assert(await preview.evaluate(node=>parseFloat(getComputedStyle(node).fontSize)>=18));
 });

 await check('model-access-is-scoped-to-exact-provider-model-thread-turn',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.__test.modelErrors=[];window.__test.modelStarts=[];window.studio.invoke=async(method,data)=>{
   if(method==='agent.account')return {account:{type:'chatgpt'},requiresOpenaiAuth:true,modelAccess:window.__test.historicalAccess?'passed':'not_run'};
   if(method==='agent.rpc'&&data.method==='model/list')return {data:[{id:'model-a',model:'model-a',isDefault:true},{id:'model-b',model:'model-b'}]};
   if(method==='agent.rpc'&&data.method==='turn/start'){window.__test.calls.push({method,data});const turnId='turn-'+(window.__test.modelStarts.length+1);window.__test.modelStarts.push({turnId,threadId:data.params.threadId,model:data.params.model});window.__test.events.forEach(fn=>fn({provider:'codex',method:'turn/started',params:{threadId:data.params.threadId,turn:{id:turnId}}}));return {turn:{id:turnId}};}
   return original(method,data);
  };return window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>window.__test.modelErrors.push(String(e))});});
  await p.getByTestId('agent-connect').click();await openAgentOptions(p);await chooseComposerModel(p,'model-a');await p.locator('.composer textarea').fill('A');await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>window.__test.modelStarts.length===1);
  await p.evaluate(()=>{const {turnId,threadId}=window.__test.modelStarts[0];window.__test.events.forEach(fn=>{fn({provider:'codex',method:'item/agentMessage/delta',params:{threadId,turnId,itemId:'a-out',delta:'A completed'}});fn({provider:'codex',method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}});});});await p.waitForFunction(()=>document.querySelector('[data-testid=provider-access]>span')?.textContent.includes('当前模型调用已验证'));
  await chooseComposerModel(p,'model-b');assert.match(await p.getByTestId('provider-access').innerText(),/当前模型调用尚未验证/);
  await p.evaluate(()=>{window.__test.historicalAccess=true;window.__test.events.forEach(fn=>fn({provider:'codex',method:'studio/accountUpdated',params:{}}));});await p.waitForFunction(()=>document.querySelector('[data-testid=provider-access]')?.textContent.includes('此服务商曾成功回复'));assert.match(await p.locator('[data-testid=provider-access]>span').innerText(),/尚未验证/);
  await p.locator('.composer textarea').fill('B');await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>window.__test.modelStarts.length===2);await p.evaluate(()=>{const {turnId,threadId}=window.__test.modelStarts[0];window.__test.events.forEach(fn=>{fn({provider:'codex',method:'turn/started',params:{threadId,turn:{id:turnId}}});fn({provider:'codex',method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}});});});await p.waitForTimeout(80);assert.equal(await p.getByRole('button',{name:'中断 Agent，计算作业继续',exact:true}).count(),1);assert.equal(await p.evaluate(()=>window.__test.modelStarts.length),2);assert.doesNotMatch(await p.locator('[data-testid=provider-access]>span').innerText(),/调用已验证/);
  await p.evaluate(()=>{const {turnId,threadId}=window.__test.modelStarts[1];window.__test.events.forEach(fn=>fn({provider:'codex',method:'turn/completed',params:{threadId,turn:{id:turnId,status:'failed',error:{message:'Fixture B rejected'}}}}));});await p.waitForFunction(()=>document.querySelector('[data-testid=provider-access]>span')?.textContent.includes('未通过'));assert.equal(await p.getByRole('button',{name:'中断 Agent，计算作业继续',exact:true}).count(),0);assert.match((await p.evaluate(()=>window.__test.modelErrors)).join('\n'),/Fixture B rejected/);
 });

 await check('agent-primary-options-preserve-model-effort-and-explicit-context',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.__test.optionErrors=[];window.studio.invoke=async(method,data)=>{if(method==='agent.rpc'&&data.method==='model/list')return {data:[{id:'option-a',model:'option-a',isDefault:true,defaultReasoningEffort:'low',supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'high'}]},{id:'option-b',model:'option-b',defaultReasoningEffort:'low',supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'high'}]}]};if(method==='agent.configure'){window.__test.calls.push({method,data});return {thread:{id:'fixture-thread'}};}return original(method,data);};return window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onNewConversation:()=>{},onError:error=>window.__test.optionErrors.push(String(error))});});
  await p.getByTestId('agent-connect').click();await openAgentOptions(p);await chooseComposerModel(p,'option-b','high');assert.equal(await p.getByTestId('agent-model').count(),0);assert.equal(await p.getByTestId('agent-effort').count(),0);assert.equal(await p.getByTestId('provider-access').count(),1);assert.equal(await p.locator('.context-options').count(),1);assert.equal(await p.getByTestId('agent-import-existing').count(),1);assert.equal(await p.locator('.thread-select').count(),0);assert.equal(await p.getByRole('button',{name:'新会话',exact:true}).count(),0);
  await openAgentOptions(p);await p.getByTestId('provider-access').waitFor();assert.match(await p.getByTestId('provider-access').innerText(),/尚未验证/);await p.getByLabel('上下文预算 · tokens',{exact:true}).fill('12000');await p.getByLabel('自动压缩阈值 · tokens',{exact:true}).fill('10000');await p.getByTestId('agent-context-apply').click();await p.waitForFunction(()=>window.__test.calls.some(call=>call.method==='agent.configure'));const applied=await p.evaluate(()=>window.__test.calls.find(call=>call.method==='agent.configure').data);assert.deepEqual(applied.preferences,{contextWindow:12000,compactLimit:10000,effort:'high'});assert.equal(applied.model,'option-b');assert.equal(await p.getByTestId('composer-model').getAttribute('data-model'),'option-b');assert.equal(await p.getByTestId('composer-model').getAttribute('data-effort'),'high');await p.getByTestId('agent-options').click();assert.equal(await p.getByTestId('provider-access').count(),0);await p.getByTestId('agent-options').click();assert.equal(await p.getByLabel('上下文预算 · tokens',{exact:true}).inputValue(),'12000');assert.equal(await p.getByLabel('自动压缩阈值 · tokens',{exact:true}).inputValue(),'10000');assert.deepEqual(await p.evaluate(()=>window.__test.optionErrors),[]);assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>['task.create','task.execute','worker.request'].includes(call.method))),false);
 });
 await check('agent-options-explicit-extra-workflow-keeps-review-and-execution-gates',async p=>{
  const explicit='请另建一个计算流程用于对照，不执行。';
  const {trace,send,saved,planning,prompt}=await openConversationWithFixtureSave(p,explicit);
  assert.equal(await p.getByTestId('agent-new-workflow').count(),0);
  assert.equal(await planning.isChecked(),true);
  await prompt.fill(explicit);await captureState(p,'chat.composer.draft');
  const draft=await trace();
  assert.deepEqual(draft.creates,[]);assert.equal(draft.turns.length,1);assert.deepEqual(draft.sideEffects,[]);
  await send(explicit,2);
  const actual=await trace(),turn=actual.turns[1];
  assert.deepEqual(actual.creates,[{workflowVersion:2,planningMode:true,newWorkflow:true,threadId:saved.threadId,
   provider:saved.provider,request:explicit,projectId:saved.projectId}]);
  assert.notEqual(actual.task.id,saved.id);
  assert.equal(actual.conversation.taskId,actual.task.id);
  assert.deepEqual(actual.openedWorkflowIds,[saved.id,actual.task.id]);
  assert.equal(actual.threads.length,1);
  assert.equal(turn.provider,saved.provider);assert.equal(turn.params.threadId,saved.threadId);
  assert.equal(turn.params.studioTaskId,actual.task.id);assert.equal(turn.params.input[0].text,explicit);
  assert.equal(turn.params.planningMode,true);assert.equal(turn.params.reviewMode,false);
  assert.deepEqual(actual.workflowErrors,[]);assert.deepEqual(actual.sideEffects,[]);
 });
 for(const language of ['zh-CN','en'])for(const theme of ['dark','light'])for(const layout of ['right','center'])for(const font of [18,24])await check('joint-layout-'+language+'-'+theme+'-'+layout+'-'+font+'px',async p=>{
  await p.setViewportSize({width:1280,height:900});await p.evaluate(({language,theme,layout,font})=>{
   const long='/fixture/current-draft/'+('long-but-authorized-scientific-input-directory/'.repeat(5))+'build_bias.py';window.__test.settings={...window.__test.settings,language,theme,agentLayout:layout,fontSize:font,minimumFontSize:18,chatFontSize:font};window.__test.project={...window.__test.project,name:'Long initial task request '+long,authoring_only:true,authoring_task_id:'joint'};
   window.__test.task={id:'joint',name:'WTMetaD · H2',workflowVersion:2,provider:'codex',threadId:'joint-thread',projectId:'project',updatedAt:1,parameterRevision:2,review:{status:'not_run'},parameters:{files:[long],structure:{pbc:[true,true,true],positions:[[0,0,0],[1,0,0]]}},steps:[{id:'input',title:'结构与实际输入',fields:[{key:'files',label:'Input files',type:'files',required:true}]},{id:'structure',title:'结构参数',fields:[{key:'structure.pbc',label:'PBC',type:'list',required:true},{key:'structure.positions',label:'Coordinates',type:'list',required:true}]}],artifacts:[]};
   window.__test.conversation={id:'codex:joint-thread',provider:'codex',threadId:'joint-thread',projectId:'project',taskId:'joint',name:'Synthetic AIMatterLab conversation'};localStorage.setItem('studio.section','agent-task:joint');const original=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='task.list')return [window.__test.task];if(method==='conversation.list')return [window.__test.conversation];if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {thread:{id:data.params.threadId,turns:[]}};return original(method,data);};return window.renderTest('App');
  },{language,theme,layout,font});
  await p.getByTestId('agent-task-page').waitFor();await p.getByTestId('unified-compute-entry').click();await p.getByTestId('compute-resource-manager').waitFor();await p.keyboard.press('Escape');await p.waitForFunction(()=>document.documentElement.dataset.theme===window.__test.settings.theme&&document.documentElement.lang===window.__test.settings.language);
  while(await p.locator('.visual-step-heading[aria-expanded=false]').count())await p.locator('.visual-step-heading[aria-expanded=false]').first().click();
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.equal(await p.evaluate(()=>Array.from(document.querySelectorAll('.parameter-field small,.visual-step-heading,.statusbar span')).filter(node=>node.getClientRects().length).every(node=>parseFloat(getComputedStyle(node).fontSize)>=17.9)),true);
  await openSkills(p,{keyboard:true});await p.getByTestId('skills-workbench').waitFor();await p.locator('nav').getByTestId('navigate-home').click();const viewer=p.getByTestId('open-tool-viewer');await viewer.focus();await p.keyboard.press('Enter');await p.waitForFunction(()=>localStorage.getItem('studio.section')==='tool:viewer');await p.getByTestId('navigate-home').click();const navigation=p.locator('.conversation-sidebar'),footer=await p.locator('.sidebar-bottom').boundingBox();const conversation=navigation.locator('.conversation-item').filter({hasText:'Synthetic AIMatterLab conversation'});await conversation.focus();const conversationBox=await conversation.boundingBox();assert(conversationBox&&footer&&conversationBox.y+conversationBox.height<=footer.y+1);await p.keyboard.press('Enter');await p.getByTestId('agent-task-page').waitFor();await p.waitForFunction(()=>document.querySelectorAll('.selected-conversation').length===1);while(await p.locator('.visual-step-heading[aria-expanded=false]').count())await p.locator('.visual-step-heading[aria-expanded=false]').first().click();
  assert.equal(await p.locator('[data-field="structure.pbc"] input').count(),3);assert.equal(await p.getByLabel('PBC x',{exact:true}).isChecked(),true);assert.equal(await p.locator('.parameter-file details').evaluate(node=>node.open),false);
  assert.equal(await p.getByTestId('visual-flow').evaluate(node=>{const boxes=Array.from(node.querySelectorAll('.visual-step-heading')).map(item=>item.getBoundingClientRect());return boxes.length>0&&boxes.every((box,index)=>boxes.slice(0,index).every(previous=>previous.right<=box.left+1||previous.bottom<=box.top+1));}),true);if(await p.getByTestId('show-agent').count())await p.getByTestId('show-agent').first().click();const text=p.locator('.composer textarea');await text.fill('Layout actionability check; keep as a draft');const send=p.getByRole('button',{name:language==='en'?'Send':'发送',exact:true});await send.click({trial:true});const bounds=await p.evaluate(()=>{const panel=document.querySelector('.agent-panel').getBoundingClientRect(),composer=document.querySelector('.composer').getBoundingClientRect(),button=document.querySelector('.composer .send').getBoundingClientRect();return {panel:{top:panel.top,bottom:panel.bottom},composer:{top:composer.top,bottom:composer.bottom},button:{top:button.top,bottom:button.bottom},height:innerHeight};});assert(bounds.composer.bottom<=Math.min(bounds.panel.bottom,bounds.height)+1);assert(bounds.button.bottom<=Math.min(bounds.panel.bottom,bounds.height)+1);assert(bounds.composer.top>=bounds.panel.top);await p.getByTestId('agent-options').click();await p.locator('.external-session-import>button').click();assert.equal(await p.locator('.agent-configuration').evaluate(node=>node.scrollHeight<=node.clientHeight+1||getComputedStyle(node).overflowY==='auto'),true);await send.click({trial:true});const expanded=await p.evaluate(()=>({send:document.querySelector('.composer .send').getBoundingClientRect().bottom,composer:document.querySelector('.composer').getBoundingClientRect().bottom,panel:document.querySelector('.agent-panel').getBoundingClientRect().bottom,height:innerHeight}));assert(expanded.send<=Math.min(expanded.panel,expanded.height)+1&&expanded.composer<=Math.min(expanded.panel,expanded.height)+1);await p.screenshot({path:path.join(out,'joint-'+language+'-'+theme+'-'+layout+'-'+font+'px-expanded.png'),fullPage:true});const starts=await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data?.method==='turn/start').length);await send.focus();await p.keyboard.press('Enter');await p.waitForFunction(before=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data?.method==='turn/start').length===before+1,starts);await p.evaluate(()=>{const call=window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data?.method==='turn/start').at(-1);window.__test.events.forEach(fn=>{fn({provider:'codex',method:'item/agentMessage/delta',params:{threadId:call.data.params.threadId,turnId:'fixture-turn',itemId:'layout-mock',delta:'Mock renderer reply only'}});fn({provider:'codex',method:'turn/completed',params:{threadId:call.data.params.threadId,turn:{id:'fixture-turn',status:'completed'}}});});});await p.waitForFunction(()=>!document.querySelector('[data-testid=agent-provider]').disabled);await p.locator('.external-session-import>button').click();await p.getByTestId('agent-options').click();
  await p.keyboard.press('Tab');assert.notEqual(await p.evaluate(()=>document.activeElement?.tagName),'BODY');if(await p.getByTestId('show-workspace').count())await p.getByTestId('show-workspace').first().click();await p.getByTestId('agent-task-page').evaluate(node=>{for(let current=node;current;current=current.parentElement)current.scrollTop=0;});await p.screenshot({path:path.join(out,'joint-'+language+'-'+theme+'-'+layout+'-'+font+'px.png'),fullPage:true});
 });

 async function checkOfflineOrdinaryChat(p,message){
  await p.evaluate(()=>{const original=window.studio.invoke;window.__test.openedTasks=[];window.__test.chatErrors=[];window.studio.invoke=async(method,data)=>{if(method==='agent.connect')return {tools:{status:'blocked',count:0,message:'Fixture worker offline; chat remains available'}};if(method==='agent.tools')return {status:'blocked',count:0};return original(method,data);};return window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onOpenTask:id=>window.__test.openedTasks.push(id),onError:error=>window.__test.chatErrors.push(String(error))});});
  await p.getByTestId('agent-connect').click();await openAgentOptions(p);await p.getByTestId('provider-access').waitFor();await p.locator('.composer textarea').fill(message);await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>window.__test.calls.some(call=>call.method==='agent.rpc'&&call.data?.method==='turn/start'));assert.equal(await p.evaluate(()=>window.__test.calls.filter(call=>call.method==='task.create').length),0);assert.deepEqual(await p.evaluate(()=>window.__test.openedTasks),[]);assert.deepEqual(await p.evaluate(()=>window.__test.chatErrors),[]);assert.equal(await p.evaluate(()=>window.__test.calls.find(call=>call.method==='agent.rpc'&&call.data?.method==='turn/start').data.params.planningMode),false);assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>call.method==='task.execute'||call.method==='worker.request')),false);
 }

 await check('offline-ordinary-chat-negated-workflow-creates-no-task',p=>checkOfflineOrdinaryChat(p,'这是软件界面验收。请只精确回复 FINAL_UI_CHAT_OK，不调用工具、不读取文件、不新建流程。'));
 await check('positive-new-workflow-with-no-execution-is-a-distinct-draft',async p=>{
  await p.evaluate(()=>{const owner={id:'codex:fixture-thread',provider:'codex',threadId:'fixture-thread',taskId:'existing-flow',projectId:'project',name:'原有对照方案',updatedAt:1};window.__test.conversation=owner;window.__test.task={id:'existing-flow',provider:owner.provider,threadId:owner.threadId,parameters:{},artifacts:[]};const original=window.studio.invoke;window.studio.invoke=(method,data)=>method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method)?Promise.resolve({thread:{id:owner.threadId,turns:[]},model:'fixture-model'}):original(method,data);return window.renderTest('Agent',{sessionSelection:{nonce:'existing',conversation:owner},planningMode:false,onPlanningModeChange:()=>{},context:'{}',projectId:'project',onOpenTask:id=>window.__test.newDraft=id,onError:error=>{throw error;}});});await p.getByTestId('agent-current-workflow').waitFor();await p.locator('.composer textarea').fill('请新建一个计算流程，但不要执行计算。');await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>window.__test.calls.some(call=>call.method==='task.create'));const value=await p.evaluate(()=>window.__test.calls.find(call=>call.method==='task.create').data);assert.equal(value.newWorkflow,true);assert.notEqual(await p.evaluate(()=>window.__test.task.id),'existing-flow');assert.equal(await p.evaluate(()=>window.__test.calls.some(call=>call.method==='task.execute')),false);
 });
 await check('offline-explanatory-workflow-question-stays-in-chat',p=>checkOfflineOrdinaryChat(p,'新建流程是什么意思？'));

 await check('scientific-skills-discovery-independent-and-explicit-consent',async p=>{
  await p.evaluate(()=>{window.__test.settings.pygasSkillProviders=['codex'];return window.renderTest('SkillsWorkbench',{provider:'kimi',settings:window.__test.settings,onSaved:s=>window.__test.savedResources=s,onSelect:s=>window.__test.attachment=s,onError:e=>{throw e;}});});await p.getByLabel('查找任务或工具',{exact:true}).fill('analysis.wtmetad');const wt=p.locator('.skill-function').filter({hasText:'WTMetaD 重加权'});assert.equal(await wt.getByRole('button').isEnabled(),true);assert.match(await wt.locator('.skill-route-meta').innerText(),/AIMatterLab/);await wt.getByRole('button').click();assert.equal(await p.evaluate(()=>window.__test.attachment.functionId),'analysis.wtmetad');await p.getByLabel('查找任务或工具',{exact:true}).fill('analysis.opes');const route=p.locator('.skill-function').filter({hasText:'OPES 重加权'});assert.equal(await route.getByRole('button').isDisabled(),true);assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>['agent.connect','codex.rpc','agent.rpc'].includes(c.method))),false);await p.locator('.skill-config>summary').click();await p.locator('.skill-sharing-options').getByLabel('pyGAS',{exact:true}).check();assert.deepEqual(await p.evaluate(()=>window.__test.settings.pygasSkillProviders),['codex']);assert.equal(await p.locator('.skill-sharing-options').getByLabel('GPUMD',{exact:true}).isChecked(),false);await p.getByTestId('save-scientific-skills').click();await p.waitForFunction(()=>window.__test.settings.pygasSkillProviders.includes('kimi'));assert.deepEqual(await p.evaluate(()=>window.__test.settings.pygasSkillProviders),['codex','kimi']);assert.equal(await p.evaluate(()=>Object.keys(window.__test.settings.scientificSkillProviders||{}).length),0);await p.waitForFunction(()=>!document.querySelector('.skill-function button').disabled);await route.getByRole('button').click();const selection=await p.evaluate(()=>window.__test.attachment);assert.equal(selection.functionId,'analysis.opes');assert.equal(typeof selection.attachmentId,'string');assert.equal(selection.path,undefined);
 });
 await check('scientific-skills-partial-discovery-does-not-require-codex',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='scientific.skills'?Promise.reject(Error('Synthetic map unavailable')):original(method,data);return window.renderTest('SkillsWorkbench',{provider:'deepseek',settings:window.__test.settings,onSaved:()=>{},onSelect:s=>window.__test.attachment=s,onError:()=>{}});});const fault=p.locator('.aml-error-state').filter({hasText:'暂时无法读取全部科学资源'});await fault.getByRole('alert').waitFor();await fault.locator('summary').click();await fault.getByText(/Synthetic map unavailable/).waitFor();await p.locator('.skill-local>summary').click();await p.locator('.skill-local').getByRole('button',{name:'用于下条消息',exact:true}).click();assert.equal(await p.evaluate(()=>window.__test.attachment.path),'/fixture/skills/public/SKILL.md');assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='agent.rpc'||c.method==='codex.rpc')),false);
 });
 await check('scientific-skills-settings-single-navigation-owner',async p=>{
  await p.evaluate(()=>window.renderTest('App'));await p.getByRole('button',{name:'设置',exact:true}).click();const dialog=p.getByRole('dialog');await dialog.locator('.settings-nav button').filter({hasText:'科学资源与技能'}).click();assert.equal(await dialog.locator('textarea').count(),0);await dialog.getByRole('button',{name:'打开科学资源与技能',exact:true}).click();await p.getByTestId('skills-workbench').waitFor();assert.equal(await p.getByRole('dialog').count(),0);assert.equal(await p.evaluate(()=>localStorage.getItem('studio.section')),'skills');assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='codex.rpc')),false);
 });
 for(const selectedProvider of ['codex','kimi','qwen','deepseek'])for(const kind of ['function','local'])await check('scientific-one-message-'+selectedProvider+'-'+kind,async p=>{
  await p.evaluate(({selectedProvider,kind})=>{window.__test.settings.agentProvider=selectedProvider;window.__test.consumed=[];window.__test.cleared=[];const attachment={attachmentId:'selected-message',name:'Explicit synthetic skill',...(kind==='function'?{functionId:'md.pydyn'}:{path:'/fixture/skills/public/SKILL.md'})};return window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',skill:attachment,onProviderChange:p=>window.__test.actualProvider=p,onAttachmentConsumed:id=>window.__test.consumed.push(id),onAttachmentClear:()=>window.__test.cleared.push('clear'),onError:e=>{throw e;}});},{selectedProvider,kind});await p.waitForFunction(provider=>document.querySelector('[data-testid=agent-provider]').value===provider,selectedProvider);await p.getByTestId('agent-connect').click();await p.locator('.composer textarea').fill('Explain this task without creating a workflow.');await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>window.__test.consumed.length===1);const call=await p.evaluate(()=>window.__test.calls.find(c=>c.method==='agent.rpc'&&c.data.method==='turn/start'));assert.equal(call.data.provider,selectedProvider);assert.deepEqual(await p.evaluate(()=>window.__test.consumed),['selected-message']);assert.deepEqual(await p.evaluate(()=>window.__test.cleared),[]);assert.equal(await p.evaluate(()=>window.__test.actualProvider),selectedProvider);if(kind==='function'){assert.equal(call.data.params.studioSkillId,'md.pydyn');assert.equal(call.data.params.input.some(item=>item.type==='skill'),false);}else{assert.equal(call.data.params.studioSkillId,undefined);assert.deepEqual(call.data.params.input.filter(item=>item.type==='skill'),[{type:'skill',name:'Explicit synthetic skill',path:'/fixture/skills/public/SKILL.md'}]);}
 });
 await check('scientific-one-message-failed-send-keeps-attachment-for-retry',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.__test.failTurn=true;window.__test.consumed=[];window.__test.errors=[];window.studio.invoke=async(method,data)=>{if(method==='agent.rpc'&&data.method==='turn/start'&&window.__test.failTurn)throw Error('Synthetic turn refused');return original(method,data);};return window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',skill:{attachmentId:'retry-id',name:'Retry guidance',functionId:'md.pydyn'},onAttachmentConsumed:id=>window.__test.consumed.push(id),onError:e=>window.__test.errors.push(String(e))});});await p.getByTestId('agent-connect').click();await p.locator('.composer textarea').fill('Explain this simulation.');await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>window.__test.errors.length===1);assert.deepEqual(await p.evaluate(()=>window.__test.consumed),[]);assert.equal(await p.locator('.composer textarea').inputValue(),'Explain this simulation.');assert.match(await p.locator('.skill-chip').innerText(),/Retry guidance/);await p.evaluate(()=>window.__test.failTurn=false);await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>window.__test.consumed.length===1);assert.deepEqual(await p.evaluate(()=>window.__test.consumed),['retry-id']);
 });
 await check('scientific-skills-app-provider-and-late-ack-selection-scope',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='agent.rpc'&&data.method==='turn/start'){window.__test.calls.push({method,data});return new Promise(resolve=>window.__test.releaseOldTurn=()=>resolve({turn:{id:'late-ack'}}));}return original(method,data);};localStorage.setItem('studio.section','skills');return window.renderTest('App');});await p.getByTestId('agent-connect').click();await p.getByLabel('查找任务或工具',{exact:true}).fill('md.pydyn');await p.locator('.skill-function').getByRole('button',{name:'用于下条消息',exact:true}).click();await p.locator('.composer textarea').fill('Explain molecular dynamics.');await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>typeof window.__test.releaseOldTurn==='function');const first=await p.locator('.skill-chip').innerText();await p.locator('.skill-local>summary').click();await p.locator('.skill-local').getByRole('button',{name:'用于下条消息',exact:true}).click();assert.match(await p.locator('.skill-chip').innerText(),/Fixture public skill/);await p.evaluate(()=>window.__test.releaseOldTurn());await p.waitForTimeout(100);assert.match(await p.locator('.skill-chip').innerText(),/Fixture public skill/);assert.notEqual(await p.locator('.skill-chip').innerText(),first);await p.evaluate(()=>window.__test.events.forEach(fn=>fn({provider:'codex',method:'turn/completed',params:{threadId:'fixture-thread',turn:{id:'late-ack',status:'completed'}}})));await openAgentOptions(p);await p.getByTestId('agent-provider').selectOption('kimi');await p.waitForFunction(()=>document.querySelector('[data-testid=agent-provider]').value==='kimi');assert.equal(await p.locator('.skill-chip').count(),0);await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='scientific.skills'&&c.data.provider==='kimi'));assert.match(await p.locator('.skill-automatic').innerText(),/kimi/);
 });

 await check('scientific-skills-ignores-late-old-provider-catalog',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='scientific.skills'){window.__test.calls.push({method,data});const result={schema_version:1,sharing:{},source_scope:'fixture only',functions:[{id:data.provider+'-guide',title:data.provider+' scoped guide',phase:'authoring',engines:[],tools:[],status:'implemented',sources:['studio'],permission:'allowed',source_status:'registered'}]};if(data.provider==='codex')return new Promise(resolve=>window.__test.releaseOldCatalog=()=>resolve(result));return result;}return original(method,data);};localStorage.setItem('studio.section','skills');return window.renderTest('App');});await p.waitForFunction(()=>typeof window.__test.releaseOldCatalog==='function');await openAgentOptions(p);await p.getByTestId('agent-provider').selectOption('kimi');await p.waitForFunction(()=>document.querySelector('[data-testid=agent-provider]').value==='kimi');await p.getByLabel('查找任务或工具',{exact:true}).fill('kimi');await p.getByText('kimi scoped guide',{exact:true}).waitFor();await p.evaluate(()=>window.__test.releaseOldCatalog());await p.waitForTimeout(100);assert.equal(await p.getByText('codex scoped guide',{exact:true}).count(),0);assert.equal(await p.getByText('kimi scoped guide',{exact:true}).count(),1);assert.match(await p.locator('.skill-automatic').innerText(),/kimi/);
 });
 await check('scientific-sharing-failed-save-retains-draft-and-scopes',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.__test.settings.pygasSkillProviders=['codex'];window.__test.settings.scientificSkillProviders={gpumd:['qwen']};window.__test.saveErrors=[];window.studio.invoke=async(method,data)=>{if(method==='settings'&&data.scientificSkillProviders&&!window.__test.allowResourceSave)throw Error('Synthetic settings write denied');return original(method,data);};return window.renderTest('SkillsWorkbench',{provider:'kimi',settings:window.__test.settings,onSaved:()=>{},onSelect:()=>{},onError:e=>window.__test.saveErrors.push(String(e))});});await p.locator('.skill-config>summary').click();await p.locator('.skill-sharing-options').getByLabel('GPUMD',{exact:true}).check();await p.getByTestId('save-scientific-skills').click();await p.waitForFunction(()=>window.__test.saveErrors.length===1);assert.deepEqual(await p.evaluate(()=>window.__test.settings.scientificSkillProviders),{gpumd:['qwen']});assert.equal(await p.locator('.skill-sharing-options').getByLabel('GPUMD',{exact:true}).isChecked(),true);assert.equal(await p.getByTestId('save-scientific-skills').isEnabled(),true);await p.evaluate(()=>window.__test.allowResourceSave=true);await p.getByTestId('save-scientific-skills').click();await p.waitForFunction(()=>window.__test.settings.scientificSkillProviders.gpumd.includes('kimi'));assert.deepEqual(await p.evaluate(()=>window.__test.settings.scientificSkillProviders),{gpumd:['qwen','kimi']});assert.deepEqual(await p.evaluate(()=>window.__test.settings.pygasSkillProviders),['codex']);
 });
 await check('scientific-manual-chip-remove-new-conversation-project-clear',async p=>{
  await p.evaluate(()=>{
   const f=window.__test,original=window.studio.invoke;
   const saved={id:'codex:saved-skill-owner',provider:'codex',threadId:'saved-skill-owner',name:'Saved skills chat',projectId:'project',taskId:null};
   const receipt={status:'connected',sourceKind:'ssh',sourceId:'b'.repeat(64),profileId:'skill-site',profileVersion:1,connectionId:'skill-login',serviceVersion:'current',checkedAt:1};
   f.skillFixtureTrace=[];
   localStorage.setItem('studio.section','skills');localStorage.setItem('studio.conversation',saved.id);
   window.studio.invoke=async(method,data)=>{
    f.skillFixtureTrace.push({method,data});
    if(method==='conversation.list')return [saved];
    if(method==='conversation.select'){f.conversation=data.new?null:saved;return data.new?{fresh:true}:saved;}
    if(method==='conversation.remember')return saved;
    if(method==='worker.restore'||method==='worker.status')return {...data,...receipt};
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {thread:{id:data.params.threadId,turns:[]}};
    return original(method,data);
   };
   return window.renderTest('App');
  });
  const attach=()=>p.locator('.skill-local').getByRole('button',{name:'用于下条消息',exact:true});
  const revealSkills=async()=>{const tools=p.locator('.skill-local');await tools.waitFor();if(await tools.getAttribute('open')===null)await tools.locator('summary').first().click();};
  const chip=p.locator('.skill-chip'),fresh=p.getByTestId('new-conversation');
  await openSkills(p);await revealSkills();await attach().click();await chip.waitFor();
  await p.getByRole('button',{name:'移除本条消息技能',exact:true}).click();await chip.waitFor({state:'detached'});
  await attach().click();await chip.waitFor();await fresh.click();await chip.waitFor({state:'detached'});
  await p.waitForFunction(()=>window.__test.conversation===null);
  await p.locator('.conversation-sidebar .conversation-item').filter({hasText:'Saved skills chat'}).click();
  await p.waitForFunction(()=>window.__test.conversation?.projectId==='project');
  await openSkills(p);await revealSkills();await attach().click();await chip.waitFor();
  await p.getByTestId('navigate-home').click();
  await p.waitForFunction(()=>document.querySelector('.statusbar')?.textContent.includes('作业服务已连接'));
  await fresh.click();await chip.waitFor({state:'detached'});await p.waitForFunction(()=>window.__test.conversation===null);
  const calls=await p.evaluate(()=>window.__test.skillFixtureTrace);
  assert.equal(calls.filter(call=>call.method==='conversation.select'&&call.data?.new).length,2);
  assert(calls.some(call=>call.method==='worker.restore'&&call.data?.conversationId==='codex:saved-skill-owner'));
  assert(!calls.some(call=>['worker.connect','compute.sshConnection.open','task.create','agent.bindProject'].includes(call.method)||call.method==='agent.rpc'&&call.data?.method==='turn/start'));
 });
 await check('scientific-receipt-hashes-are-scoped-to-provider-and-thread',async p=>{
  await p.evaluate(()=>window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>{throw e;}}));await p.getByTestId('agent-connect').click();await p.locator('.composer textarea').fill('Explain this scientific task.');await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='turn/start'));await p.evaluate(()=>{for(const [provider,threadId] of [['kimi','fixture-thread'],['codex','foreign-thread']])window.__test.events.forEach(fn=>fn({provider,method:'studio/skillsLoaded',params:{threadId,status:'passed',names:['foreign'],attachments:[]}}));});assert.equal(await p.locator('.agent-auto-skills').count(),0);await p.evaluate(()=>window.__test.events.forEach(fn=>fn({provider:'codex',method:'studio/skillsLoaded',params:{requestId:window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data?.method==='turn/start').at(-1)?.data.params.studioTurnRequestId,threadId:'fixture-thread',status:'passed',names:['md.pydyn'],attachments:[{name:'studio-md-workflow/SKILL.md',sha256:'a'.repeat(64),bytes:128}]}})));await p.locator('.agent-auto-skills summary').click();assert.match(await p.locator('.agent-auto-skills').innerText(),new RegExp('a'.repeat(64)));assert.match(await p.locator('.agent-auto-skills').innerText(),/128 bytes/);assert.doesNotMatch(await p.locator('.agent-auto-skills').innerText(),/验证通过/);await p.evaluate(()=>window.__test.events.forEach(fn=>fn({provider:'codex',method:'studio/skillsLoaded',params:{requestId:window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data?.method==='turn/start').at(-1)?.data.params.studioTurnRequestId,threadId:'fixture-thread',status:'already_loaded',names:['md.pydyn'],attachments:[]}})));await p.waitForFunction(()=>document.querySelector('.agent-auto-skills summary')?.textContent.includes('当前会话已有相同指导'));assert.match(await p.locator('.agent-auto-skills summary').innerText(),/当前会话已有相同指导/);
 });

 await check('scientific-guidance-prepared-is-not-loaded-or-validated',async p=>{
  await p.evaluate(()=>window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>{throw e;}}));await p.getByTestId('agent-connect').click();await p.locator('.composer textarea').fill('Explain this task.');await p.getByRole('button',{name:'发送',exact:true}).click();await p.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='turn/start'));for(const [status,label] of [['prepared','指导已准备，等待服务接受'],['failed','指导发送未通过'],['unknown','指导接收状态未知']]){await p.evaluate(({status})=>window.__test.events.forEach(fn=>fn({provider:'codex',method:'studio/skillsLoaded',params:{requestId:window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data?.method==='turn/start').at(-1)?.data.params.studioTurnRequestId,threadId:'fixture-thread',status,names:['md.pydyn'],attachments:[]}})),{status});await p.waitForFunction(label=>document.querySelector('.agent-auto-skills summary')?.textContent.includes(label),label);assert.doesNotMatch(await p.locator('.agent-auto-skills summary').innerText(),/已载入|验证通过/);}
 });

 for(const malformed of [{schema_version:1,functions:{}},{schema_version:1,functions:[{id:'broken-route'}]}])await check('scientific-skills-fulfilled-malformed-catalog-'+(Array.isArray(malformed.functions)?'row':'collection'),async p=>{
  await p.evaluate(malformed=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>method==='scientific.skills'?malformed:original(method,data);return window.renderTest('SkillsWorkbench',{provider:'kimi',settings:window.__test.settings,onSaved:()=>{},onSelect:()=>{},onError:e=>{throw e;}});},malformed);
  const failure=p.locator('.aml-error-state').filter({hasText:'暂时无法读取全部科学资源'});await failure.getByRole('alert').waitFor();await failure.locator('summary').click();await failure.getByText(/功能目录格式无效/).waitFor();
  assert.equal(await p.getByTestId('skills-workbench').isVisible(),true);await p.locator('.skill-local>summary').click();assert.equal(await p.locator('.skill-local .skill-function').count(),1);assert.equal(await p.getByTestId('refresh-scientific-resources').isEnabled(),true);
 });
 await check('scientific-sharing-late-save-cannot-retarget-provider-or-overwrite-latest-state',async p=>{
  await p.evaluate(()=>{const original=window.studio.invoke;window.studio.invoke=async(method,data)=>{if(method==='settings'&&data.scientificSkillProviders){const saved={...window.__test.settings,...data};window.__test.settings=saved;window.__test.sharedPatch=structuredClone(data);return new Promise(resolve=>window.__test.releaseScopeSave=()=>resolve(saved));}return original(method,data);};localStorage.setItem('studio.section','skills');return window.renderTest('App');});await p.locator('.skill-config>summary').click();await p.locator('.skill-sharing-options').getByLabel('GPUMD',{exact:true}).check();await p.getByTestId('save-scientific-skills').click();await p.waitForFunction(()=>typeof window.__test.releaseScopeSave==='function');await openAgentOptions(p);await p.getByTestId('agent-provider').selectOption('kimi');await p.waitForFunction(()=>window.__test.settings.agentProvider==='kimi');await p.evaluate(()=>window.__test.releaseScopeSave());await p.waitForFunction(()=>!document.querySelector('[data-testid=save-scientific-skills]').disabled||document.querySelector('[data-testid=save-scientific-skills]').textContent.includes('保存资源设置'));assert.deepEqual(await p.evaluate(()=>window.__test.sharedPatch.scientificSkillProviders),{gpumd:['codex']});assert.equal(await p.evaluate(()=>window.__test.settings.agentProvider),'kimi');assert.equal(await p.getByTestId('agent-provider').inputValue(),'kimi');await p.waitForFunction(()=>document.querySelector('.skill-automatic')?.textContent.includes('kimi'));assert.equal(await p.locator('.skill-config select').inputValue(),'kimi');assert.equal(await p.locator('.skill-sharing-options').getByLabel('GPUMD',{exact:true}).isChecked(),false);
 });

 await check('scientific-receipt-old-same-thread-attempt-cannot-replace-current',async p=>{
  await p.evaluate(()=>window.renderTest('Agent',{planningMode:false,onPlanningModeChange:()=>{},context:'{}',onError:e=>{throw e;}}));await p.getByTestId('agent-connect').click();const send=async text=>{await p.locator('.composer textarea').fill(text);await p.getByRole('button',{name:'发送',exact:true}).click();};await send('First synthetic task.');await p.waitForFunction(()=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data?.method==='turn/start').length===1);const oldId=await p.evaluate(()=>window.__test.calls.find(c=>c.method==='agent.rpc'&&c.data.method==='turn/start').data.params.studioTurnRequestId);await p.evaluate(()=>window.__test.events.forEach(fn=>fn({provider:'codex',method:'turn/completed',params:{threadId:'fixture-thread',turn:{id:'fixture-turn',status:'completed'}}})));await send('Second synthetic task.');await p.waitForFunction(()=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data?.method==='turn/start').length===2);const currentId=await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data.method==='turn/start').at(-1).data.params.studioTurnRequestId);assert.notEqual(currentId,oldId);await p.evaluate(requestId=>window.__test.events.forEach(fn=>fn({provider:'codex',method:'studio/skillsLoaded',params:{requestId,threadId:'fixture-thread',status:'prepared',names:['current-route'],attachments:[]}})),currentId);await p.waitForFunction(()=>document.querySelector('.agent-auto-skills')?.textContent.includes('current-route'));for(const status of ['prepared','passed','failed']){await p.evaluate(({requestId,status})=>window.__test.events.forEach(fn=>fn({provider:'codex',method:'studio/skillsLoaded',params:{requestId,threadId:'fixture-thread',status,names:['OLD-ATTEMPT'],attachments:[]}})),{requestId:oldId,status});await p.waitForTimeout(25);assert.doesNotMatch(await p.locator('.agent-auto-skills').textContent(),/OLD-ATTEMPT/);assert.match(await p.locator('.agent-auto-skills').textContent(),/current-route/);assert.match(await p.locator('.agent-auto-skills summary').innerText(),/等待服务接受/);}await p.evaluate(requestId=>window.__test.events.forEach(fn=>fn({provider:'codex',method:'studio/skillsLoaded',params:{requestId,threadId:'fixture-thread',turnId:'fixture-turn',status:'passed',names:['accepted-current'],attachments:[]}})),currentId);await p.waitForFunction(()=>document.querySelector('.agent-auto-skills')?.textContent.includes('accepted-current'));
 });
 await check('shared-button-compact-idle-and-focusable-pending',async p=>{
  await p.setViewportSize({width:360,height:560});
  await p.emulateMedia({reducedMotion:'reduce'});
  await p.evaluate(async()=>{
   const {Button}=await import('/frontend/ui/Button.tsx');
   const {createElement:h}=window.React,actions=window.__test.buttonActions=[];
   const button=(id,props={})=>h(Button,{'data-testid':id,onClick:()=>actions.push(id),...props},'Review');
   window.renderWithProviders(h('div',{style:{padding:'16px'}},
    h('input',{'aria-label':'Start keyboard traversal'}),
    h('div',{style:{display:'flex',flexWrap:'wrap',gap:'8px',marginBlockStart:'12px'}},
     button('plain-review'),button('idle-review',{loading:false}),
     button('blocked-review',{disabled:true,disabledReason:'Choose an environment'}),button('busy-review',{loading:true}))));
  });
  const idle=p.getByTestId('idle-review'),plain=p.getByTestId('plain-review');
  const blocked=p.getByTestId('blocked-review'),busy=p.getByTestId('busy-review');
  const css=button=>button.evaluate(node=>{
   const r=node.getBoundingClientRect(),style=getComputedStyle(node),spinner=node.querySelector('.aml-button-spinner');
   const s=spinner?.getBoundingClientRect(),range=document.createRange();range.selectNode(node.lastChild);
   const label=range.getBoundingClientRect(),center=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
   return {width:r.width,height:r.height,withinViewport:r.left>=0&&r.right<=innerWidth,hit:node.contains(center),
    padding:style.paddingInlineStart,opacity:Number(style.opacity),cursor:style.cursor,outline:style.outlineStyle,
    focusVisible:node.matches(':focus-visible'),spinner:!!spinner,hiddenSpinner:spinner?.getAttribute('aria-hidden'),
    animation:spinner&&getComputedStyle(spinner).animationName,
    spinnerClearOfLabel:!!s&&s.width>0&&s.right<=label.left&&s.left>=r.left&&s.top>=r.top&&s.bottom<=r.bottom};
  });
  await idle.waitFor();
  const idleStyle=await css(idle),plainStyle=await css(plain);
  assert.deepEqual(idleStyle,plainStyle);
  assert.equal(idleStyle.spinner,false);
  assert(idleStyle.withinViewport&&idleStyle.hit);
  assert.equal(await idle.getAttribute('aria-busy'),null);
  await p.getByRole('textbox',{name:'Start keyboard traversal'}).focus();
  await p.keyboard.press('Tab');assert(await plain.evaluate(node=>document.activeElement===node));
  await p.keyboard.press('Tab');assert(await idle.evaluate(node=>document.activeElement===node));
  await p.keyboard.press('Tab');assert(await blocked.evaluate(node=>document.activeElement===node));
  const reason=p.getByRole('tooltip').filter({hasText:'Choose an environment'});await reason.waitFor();
  assert.equal(await blocked.getAttribute('aria-describedby'),await reason.getAttribute('id'));
  assert.equal(await blocked.getAttribute('aria-disabled'),'true');
  assert.equal(await blocked.getAttribute('disabled'),null);
  const blockedStyle=await css(blocked);
  assert(blockedStyle.focusVisible&&blockedStyle.outline!=='none'&&blockedStyle.opacity<idleStyle.opacity&&blockedStyle.hit);
  await p.keyboard.press('Enter');await p.keyboard.press('Space');await blocked.click({force:true});
  await p.keyboard.press('Tab');assert(await busy.evaluate(node=>document.activeElement===node));
  assert.equal(await busy.getAttribute('aria-busy'),'true');assert.equal(await busy.getAttribute('aria-disabled'),'true');
  assert.equal(await busy.getAttribute('disabled'),null);
  assert.equal(await p.getByRole('button',{name:'Review',exact:true}).and(busy).count(),1);
  const busyStyle=await css(busy);
  assert(busyStyle.focusVisible&&busyStyle.outline!=='none'&&busyStyle.opacity<idleStyle.opacity&&busyStyle.hit&&busyStyle.withinViewport);
  assert.equal(busyStyle.height,idleStyle.height);
  assert(parseFloat(busyStyle.padding)>parseFloat(idleStyle.padding));
  assert.equal(busyStyle.cursor,'progress');assert.equal(busyStyle.hiddenSpinner,'true');assert.equal(busyStyle.animation,'none');
  assert(busyStyle.spinnerClearOfLabel);
  await p.screenshot({path:path.join(out,'shared-button-compact-pending-focus.png')});
  await p.keyboard.press('Enter');await p.keyboard.press('Space');await busy.click({force:true});
  assert.deepEqual(await p.evaluate(()=>window.__test.buttonActions),[]);
  await idle.press('Enter');await plain.click();
  assert.deepEqual(await p.evaluate(()=>window.__test.buttonActions),['idle-review','plain-review']);
 });
}finally{
 try{await browser.close();}finally{await server.close();}
 const scope=native?'Electron renderer and input interactions with synthetic IPC and isolated sessions.':'Browser renderer regression with synthetic IPC.';
 await fs.writeFile(path.join(out,'results.json'),JSON.stringify({mode:native?'native-electron':'browser',scope,registeredCases,...shard?{shard:shardSetting}:{},...native?{nativeStartupRetries}:{},checks:results},null,2)+'\n');
}
console.log(JSON.stringify(results,null,2));if(!results.length){console.error('No renderer cases matched STUDIO_FRONTEND_FILTER');process.exitCode=1;}else if(results.some(r=>r.status==='failed'))process.exitCode=1;

