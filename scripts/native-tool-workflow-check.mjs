// Production offline check of the workspace and tool-group disclosure on a saved draft.
// The isolated SQLite input is a fixture, not ordinary new-flow authoring or a run binding.
import {desktopRoot} from './desktop-launch.mjs';
import {finishNativeToolCheck,nativeCheckMain,prepareNativeConversationCheck,runNativeToolCheck} from './native-conversation-check.mjs';
import {helperUrl,helperSha256,seedOfflineToolDraft} from './native-tool-check-helpers.mjs';

const notRun=['ordinary conversation first-save / graph authoring','connected workspace and active configuration','native positive historical run-to-step location and status','provider/model, service, job or scientific execution','physical input and packaged executable'];

export function prepareNativeToolWorkflowCheck({repoRoot=desktopRoot,...options}){
 const prepared=prepareNativeConversationCheck({repoRoot,...options});
 const draftFixture=seedOfflineToolDraft(prepared.config.profile,{name:'Native offline workflow draft'});
 const config={...prepared.config,draftFixture,helperUrl,helperSha256,notRun};
 return finishNativeToolCheck(prepared,nativeWorkflowHarness,harnessSha256=>({
  scope:'Existing saved draft → Workspace and tool groups, offline workspace controls without legacy C21 cards, persisted return and read-only lookup rejection',
  fixture:{...draftFixture,kind:'preseeded saved conversation draft; no live turn, worker source, workspace, graph or execution'},
  helperSha256,harnessSha256,not_run:notRun,
 }),{config});
}

async function nativeWorkflowHarness(config){
 const fixture=config.draftFixture;
 const receipt={schema_version:1,status:'running',version:config.version,scope:'Production React/preload/main and isolated SQLite. Offline existing draft and workspace input controls without legacy C21 cards; no live provider, workspace or run fixture.',fixture,checks:[],ipc:[],network:[],errors:[],not_run:config.notRun};
 const lifecycle=nativeOfflineLifecycle({app,session,process,fs,assert,createHash},config,receipt,{timeout:'Native workflow gate check timed out',network:'Native offline check refuses network',window:'Unexpected additional native window',finishedAt:true});
 const {save,finish,watch,evaluate,until,record,renderer:rendererEvidence}=lifecycle;
 save();
 try{
  assert.equal(createHash('sha256').update(fs.readFileSync(new URL(config.helperUrl))).digest('hex'),config.helperSha256);
  const {setupNativeToolProfile,assertOfflineDraft,assertNoOfflineServiceRecords,observeNativeToolIpc,nativeToolUi}=await import(config.helperUrl);
  setupNativeToolProfile(app,config);
  const before=assertOfflineDraft(config.profile,fixture);
  assertNoOfflineServiceRecords(config.profile);
  const {click,clickDisabled,skipSetup,command,showWorkspacePane,reload}=nativeToolUi(lifecycle,receipt);
  const of=(method,start=0)=>receipt.ipc.slice(start).filter(row=>row.channel==='studio:'+method);
  const workflowCalls=()=>receipt.ipc.filter(row=>row.channel.startsWith('studio:tools.workflows.'));
  const workspaceCalls=()=>receipt.ipc.filter(row=>row.channel.startsWith('studio:workspace.'));
  const unowned='Run binding does not match the original confirmed workflow reference and service';
  // Negative selector only: this profile deliberately owns no original run or index.
  const lookup={run_id:'native-offline-missing-run',kind:'local',origin:{sourceId:'a'.repeat(64)},binding:{schema_version:1,workflow_id:'missing-workflow',execution_id:'missing-execution',step_id:'missing-step',snapshot_sha256:'b'.repeat(64),group_id:'missing-group',group_version:'c'.repeat(64),configuration_id:'missing-configuration',execution_skill_id:'missing-skill',execution_skill_sha256:'d'.repeat(64)}};
  let selectingFixture=false,lookingUp=false;
  observeNativeToolIpc(ipcMain,config,receipt,finish,{
   extra:['conversation.select','conversation.history.page','scientific.skills','skills.catalog','tools.packages.list',
    'tools.configurations.list','tools.configurations.context','tools.workflows.locateRun'],
   before(method,value,row){
    if(method==='conversation.select'){assert(selectingFixture);assert.deepEqual(value,{id:fixture.conversationId});}
    if(method==='conversation.history.page')assert.deepEqual(value,{conversationId:fixture.conversationId});
    if(method==='tools.workflows.locateRun'){
     assert(lookingUp&&workflowCalls().length===1,'Only the final explicit read-only probe is allowed');
     assert.deepEqual(value,lookup);row.request=value;
    }
   },
   after(method,value,result,row){
    if(method==='conversation.select'){
     assert.equal(result.id,fixture.conversationId);assert.equal(result.taskId,fixture.taskId);
     assert.equal(result.task.id,fixture.taskId);assert.equal(result.task.parameterRevision,fixture.parameterRevision);
     row.observation={conversationId:result.id,taskId:result.taskId,parameterRevision:result.task.parameterRevision};
    }
    if(method==='conversation.history.page'){
     assert.equal(result.conversation.id,fixture.conversationId);assert.deepEqual(result.turns,[]);
     row.observation={conversationId:result.conversation.id,turnCount:0};
    }
    if(method==='tools.workflows.locateRun')assert.fail('A disconnected lookup unexpectedly returned a step');
   },
   expectedRejection:(method,error)=>method==='tools.workflows.locateRun'&&error.message===unowned,
  });
  watch(check);
  const entry='[data-testid="agent-task-page"] [data-testid="workflow-workspace-entry"]';
  const workspaceSelector=`${entry} [data-testid="workspace-choice"]`;
  const entryLabels=['工作区与工具组','Workspace and tool groups'];
  const choiceLabels=['选择工作区','Choose workspace'];
  const keepDraftLabels=['沿用草稿目录','Keep draft directory'];
  // Check the whole DOM, including hidden pages and collapsed disclosures. The
  // legacy subcontrols also fail the check if moved outside the old panel wrapper.
  const legacySelectors=['[data-testid="tool-workflows-panel"]','.tool-flow-create','[data-testid="tool-workflow-creation"]',
   '.tool-flow-builder','[data-testid="tool-group-draft"]','[data-testid^="tool-step-prepare-"]','[data-testid^="tool-step-execute-"]',
   '[data-testid="tool-workflow-execution"]','[data-testid="tool-step-review"]',
   'select[aria-label="工具组执行快照"]','select[aria-label="Tool group execution snapshot"]','[data-testid="workflow-run-history"]'];
  const legacyLabels=['工作区工具组流程','Workspace tool group workflow','新建工具组流程','New tool group workflow',
   '创建此冻结版本的流程目录','Create the workflow directory for this frozen version','编译有序 CPU 组定义','Compile the ordered CPU group definition',
   '准备此步骤输入',"Prepare this step's inputs",'审阅并确认执行此步骤','Review and confirm executing this step',
   '本步骤实际执行回执','Actual execution receipt for this step','读取明确的历史组版本','Read the explicitly selected historical group version'];
  const workstation=()=>evaluate(`(()=>{
   const visible=node=>!!node?.getClientRects().length&&getComputedStyle(node).visibility==='visible'&&!node.closest('[hidden],[inert]');
   const text=node=>visible(node)?node.textContent.trim():null;
   const page=[...document.querySelectorAll('[data-testid="agent-task-page"]')].find(visible);
   const entry=page?.querySelector('details[data-testid="workflow-workspace-entry"]');
   const workspace=entry?.querySelector('[data-testid="workspace-choice"]');
   const choiceSummary=workspace&&[...workspace.querySelectorAll('details > summary[data-control="disclosure"]')]
    .find(node=>${JSON.stringify(choiceLabels)}.includes(text(node)));
   const keepDraft=workspace&&[...workspace.querySelectorAll('button')].filter(node=>${JSON.stringify(keepDraftLabels)}.includes(text(node)));
   return {name:text(page?.querySelector('[data-testid="workflow-pinned-heading"] h1')),
    offline:visible(page?.querySelector('[data-testid="workflow-offline"]')),entryOpen:!!entry?.open,
    entry:text(entry?.querySelector(':scope > summary[data-control="disclosure"]')),
    title:text(workspace?.querySelector('h3')),choiceDisclosure:text(choiceSummary),choiceOpen:!!choiceSummary?.parentElement.open,
    choice:text(workspace?.querySelector('[data-testid="workspace-saved-choice"]')),
    list:text(workspace?.querySelector('[data-testid="workspace-list-state"]')),
    writeButtons:keepDraft?.map(button=>({label:text(button),disabled:button.matches(':disabled')}))||[],
    legacyNodes:${JSON.stringify(legacySelectors)}.filter(selector=>document.querySelector(selector)),
    legacyControls:[...document.querySelectorAll('button,summary,h3,h4,h5')].map(node=>node.textContent.trim())
     .filter(label=>${JSON.stringify(legacyLabels)}.includes(label))};
  })()`);
  async function openWorkspace({firstOpen=false}={}){
   await showWorkspacePane();
   const starting=await until('visible original draft heading, offline status and Workspace and tool groups disclosure',async()=>{
    const view=await workstation();return view.name===fixture.name&&view.offline&&entryLabels.includes(view.entry)&&view;
   });
   if(firstOpen)assert.equal(starting.entryOpen,false,'The initial workspace disclosure must be opened by the real summary click');
   if(!starting.entryOpen)await click(`${entry}:not([open]) > summary[data-control="disclosure"]`,entryLabels);
   const value=await until('expanded Workspace and tool groups with normal workspace controls',async()=>{
    const view=await workstation();return view.name===fixture.name&&view.offline&&view.entryOpen&&view.title&&view.list&&view.writeButtons.length&&view;
   });
   assert(['工作区与文件','Workspace and files'].includes(value.title));
   assert(choiceLabels.includes(value.choiceDisclosure)&&value.choiceOpen,'The workspace choices disclosure must expose its normal controls');
   assert(['工作区尚未选择','Workspace not selected'].includes(value.choice));
   assert(['工作区列表待刷新','Workspace list awaiting refresh'].includes(value.list));
   assert.equal(value.writeButtons.length,1);
   assert.equal(value.writeButtons[0].disabled,true,'Keep draft directory must be natively disabled while offline');
   assert.deepEqual(value.legacyNodes,[],'Legacy C21 controls or run history are present in the DOM (even if hidden)');
   assert.deepEqual(value.legacyControls,[],'Legacy C21 control labels are present in the DOM (even if hidden)');
   return value;
  }
  async function check(owner){
   const renderer=rendererEvidence(owner);await skipSetup();
   record('Secure production renderer; real Skip setup in the isolated fixture profile',{renderer,ordinaryFirstSave:false});
   selectingFixture=true;
   await command([fixture.name]);
   const selected=await until('main acknowledges selection of the original draft',()=>of('conversation.select').find(row=>row.observation));
   const first=await openWorkspace({firstOpen:true});
   assert.equal(of('conversation.select').length,1);assert.equal(selected.observation.taskId,fixture.taskId);
   const restore=await until('real offline restoration for selected task',()=>of('worker.restore').find(row=>row.observation?.taskId===fixture.taskId));
   record('Open the fixture and expand Workspace and tool groups; offline workspace controls remain, legacy C21 DOM does not',{taskId:fixture.taskId,selectionIpcId:selected.id,restoreIpcId:restore.id,...first});
   assert.deepEqual(workflowCalls(),[]);assert.deepEqual(workspaceCalls(),[]);
   await clickDisabled(`${workspaceSelector} button:disabled`,keepDraftLabels);
   // Move to the real resource route and back to drain UI work after the disabled click.
   await command(['技能库','Skill library','Skills library','Skills','Skill Library']);
   await until('visible skills workbench',()=>evaluate(`!!document.querySelector('[data-testid="skills-workbench"]')?.getClientRects().length`));
   assert.deepEqual(workflowCalls(),[]);assert.deepEqual(workspaceCalls(),[]);
   await command(['工作区','Workspace']);
   await click(`.continue-work button.home-row:is([aria-label=${JSON.stringify('打开当前计算流程 · '+fixture.name)}],[aria-label=${JSON.stringify('Open current workflow · '+fixture.name)}])`);
   await openWorkspace();
   assertOfflineDraft(config.profile,fixture,before);
   assert.deepEqual(workflowCalls(),[]);assert.deepEqual(workspaceCalls(),[]);
   record('Disabled Keep draft directory sends no workspace or workflow IPC; skills and Workspace → Continue working return to the same offline task',{taskId:fixture.taskId,disabledControl:first.writeButtons[0].label,workspaceIpc:0,workflowIpc:0});
   const reloadStart=receipt.ipc.length;
   await reload(owner);
   const restored=await until('reload reselects the same saved conversation from main',()=>of('conversation.select',reloadStart).find(row=>row.observation?.taskId===fixture.taskId));
   await openWorkspace();
   const retained=await evaluate(`window.studio.invoke('task.read',{id:${JSON.stringify(fixture.taskId)}})`);
   assert.deepEqual(retained,before);assertOfflineDraft(config.profile,fixture,before);
   assert.equal(of('conversation.select').length,2);
   assert.deepEqual(workflowCalls(),[]);assert.deepEqual(workspaceCalls(),[]);
   record('Renderer reload and fresh typed read preserve the original SQLite draft and offline gates',{taskId:retained.id,parameterRevision:retained.parameterRevision,selectionIpcId:restored.id,workspaceChoice:retained.workspaceChoice,review:retained.review.status});
   const status=await evaluate(`window.studio.invoke('worker.status')`);assert.equal(status.status,'disconnected');
   const beforeLookup=await workstation();
   // There is deliberately no created run row and thus no user-facing run-link
   // to click. This separately exercises only the existing typed lookup contract.
   lookingUp=true;
   const error=await evaluate(`window.studio.invoke('tools.workflows.locateRun',${JSON.stringify(lookup)}).then(()=>null,error=>String(error.message||error))`);
   lookingUp=false;
   assert.equal(workflowCalls().length,1);const [locate]=workflowCalls();
   assert(locate.expectedOfflineFailure&&error?.includes(unowned));
   assert.deepEqual(await workstation(),beforeLookup);assert.deepEqual(workspaceCalls(),[]);
   assertOfflineDraft(config.profile,fixture,before);assertNoOfflineServiceRecords(config.profile);
   assert.equal(receipt.network.length,0);assert.equal(receipt.errors.length,0);
   assert(receipt.ipc.every(row=>!row.error||row.expectedOfflineFailure));
   record('Explicit typed read-only run lookup fails offline without focusing or creating a run',{ipcId:locate.id,workerStatus:status.status,rejection:locate.error,workflowMutations:0});
  }
  return import(config.mainUrl).catch(finish);
 }catch(error){finish(error);}
}

export function runNativeToolWorkflowCheck(options){return runNativeToolCheck(prepareNativeToolWorkflowCheck,options);}
await nativeCheckMain(import.meta.url,runNativeToolWorkflowCheck);
