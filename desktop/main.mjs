import {exampleSource,readMagusExample,resolveExamplesDirectory} from './platform/magus-examples.mjs';
import {readMagusTemplateFile} from './platform/magus-template-text.mjs';
import {isMagusTemplatePath,isMagusTemplateText} from '../contracts/tools/magus-template-text.mjs';
import {networkProxy,configureNetworkSession} from './platform/network-proxy.mjs';
import {billingSummary} from '../contracts/compute/billing-summary.mjs';
import {PRODUCT_NAME} from '../contracts/product.mjs';
import {consoleMessage} from './platform/verification/console-message.mjs';
import {installManagedTray} from './platform/managed-tray.mjs';
import {windowsBrandIconPath} from './platform/windows-brand-icon.mjs';
import {loadRecoverableWorkbench} from './platform/workbench-recovery.mjs';
import {createConversationActivity} from '../backend/main/compute/conversation-activity.mjs';
import {managedProjectAccess} from '../backend/main/compute/managed-project-access.mjs';
import {createUserPermissions} from '../backend/main/compute/user-permissions.mjs';
import {createDesktopFileTools} from '../backend/main/workspace/desktop-file-tools.mjs';
import {agentApprovalMode,developerComputeAccess} from '../backend/main/compute/developer-compute-access.mjs';
import {installDesktopShutdown} from './platform/desktop-shutdown.mjs';
import {createWorkspaceUpdater,launchWorkspaceUpdate} from './platform/workspace-updater.mjs';
import {announceUpdateOnce,installerCompletedInAppUpdate,updateAnnouncement} from './platform/update-announcement.mjs';
import {acknowledgeLayeredStartup,createLayeredWorkspaceUpdate} from './platform/layered-update.mjs';
import {startupArgument as layeredStartupArgument} from './platform/app-update-helper.mjs';
import {createUpdateAccess,validateUpdateSource} from './platform/update-feeds.mjs';
import {electronUpdateFetch} from './platform/update-http.mjs';
import {createCliRuntimeManager,migrateBundledCliPaths} from './platform/cli-runtimes.mjs';
import {cliRuntimeRequest} from '../contracts/agent/cli-runtime.mjs';
import {createPerformanceTimeline} from './platform/performance.mjs';
import {createFrontendErrorRecorder} from './platform/frontend-error-log.mjs';
import {createFrontendFsmProfile} from './platform/frontend-fsm-profile.mjs';
import {createPresetOverlayStore} from '../backend/main/workspace/preset-overlay-store.mjs';
import {createPresetOverlayTools} from '../agent/tools/preset-overlay-tools.mjs';
import {createDiagnosticStore,diagnosticAttachmentToolNames} from '../backend/main/diagnostics/diagnostic-store.mjs';
import {createSubagentGateway} from '../agent/tools/subagent-gateway.mjs';
import {AcpBridge} from '../agent/providers/acp.mjs';
import {providerRuntime} from './platform/provider-runtime.mjs';
import {subagentReadOnlyTools} from '../contracts/agent/managed-compute-capabilities.mjs';
import {clusterDownloadRequest,conversationClusterFileRequest} from '../contracts/compute/cluster-download.mjs';
import {downloadClusterFile} from '../backend/main/compute/cluster-file-download.mjs';
import {installedWorkspace,studioProfileRoot,workspaceSessionDirectory} from './platform/studio-profile.mjs';
import {createSetupGuide} from './platform/setup-guide.mjs';
import {terminalExecutionCache} from './platform/terminal-execution-cache.mjs';
import {registerWorkflowPlanRoutes} from '../backend/main/workspace/workflow-plans.mjs';
import {createChatAttachments} from '../agent/sessions/chat-attachments.mjs';
import {createAgentRequests} from '../agent/sessions/requests.mjs';
import {desktopFollowUpQueue} from './platform/follow-up-queue.mjs';
import {ConversationTitleReviews,conversationTitleTool} from '../agent/sessions/conversation-title-reviews.mjs';
import {redactTranscriptText} from '../contracts/agent/transcript-sanitizer.mjs';
import {createTerminalHandoff} from '../agent/sessions/terminal-handoff.mjs';
import {createSshTerminalHandoff} from '../agent/sessions/ssh-terminal-handoff.mjs';
import {createConversationTerminals} from '../agent/sessions/conversation-terminals.mjs';
import {createAgentResourceRouting} from '../agent/sessions/resource-routing.mjs';
import {createComputeResourceBinding} from '../backend/main/compute/resource-binding.mjs';
import {findInstalledCodex} from './platform/codex-executable.mjs';
import {computeRuntime} from './platform/compute-runtime.mjs';
import {createComputeProfiles} from '../backend/main/compute/compute-profiles.mjs';
import {createSharedTerminal} from "../backend/main/compute/shared-terminal.mjs";
import {createSshService} from '../backend/main/compute/ssh-service.mjs';
import {TerminalMcp,workerToolBridge} from "../agent/tools/terminal-mcp.mjs";

import {selectConversation} from "../agent/sessions/conversation-selection.mjs";
import {createConversationWorkspace} from '../backend/main/workspace/conversation-workspace.mjs';
import {createWindowsSaveAs} from "./platform/windows-save-as.mjs";
import {createStructureWithAuthoringContext} from "../backend/main/workspace/structure-authoring.mjs";
import {environmentApiTool,createEnvironmentApiReader} from "../backend/main/compute/environment-api-read.mjs";
import {copyProjectInputsTool,copyProjectInputs} from '../backend/main/workspace/copy-project-inputs.mjs';
import {createWorkflowInputSources,workflowInputSourceTools} from '../backend/main/workspace/workflow-input-sources.mjs';
import {createSshConnection,installSshPrivacyLifecycle,requiresCurrentSshWorker,requireCurrentSshWorker,sshTaskSource,assertSshSource} from "../backend/main/compute/ssh-connection.mjs";
import {createWorkbenchImageExporter} from "./platform/workbench-image.mjs";
import {registerWorkspaceTaskRoutes} from '../backend/main/workspace/routes.mjs';
import {taskOperation} from '../backend/main/workspace/task-operations.mjs';
import {createConversationDraftTool} from '../backend/main/workspace/workflow-draft-tool.mjs';
import {createToolPackageRegistry} from '../backend/main/tools/package-registry.mjs';
import {createAimlabToolRegistry} from '../backend/main/tools/aimlab-source.mjs';
import {registerAimlabToolSourceRoutes} from '../backend/main/tools/aimlab-routes.mjs';
import {magusWorkerPath,registerMagusRoutes} from '../backend/main/tools/magus-routes.mjs';
import {createToolGroupRecords} from '../backend/main/tools/groups.mjs';
import {registerToolDefinitionRoutes} from '../backend/main/tools/routes.mjs';
import {createToolConfigurationController,registerToolConfigurationRoutes} from '../backend/main/compute/tool-configurations.mjs';
import {createResourceToolController,registerResourceToolRoutes} from '../backend/main/compute/resource-tools.mjs';
import {createToolWorkflowController,registerToolWorkflowRoutes} from '../backend/main/workspace/tool-workflows.mjs';
import {createRoadmapController} from '../backend/main/workspace/roadmap-execution.mjs';
import {createRoadmapNotifications} from '../backend/main/workspace/roadmap-notifications.mjs';
import {softwareDocDefinitions,softwareDocs as lookupSoftwareDocs} from '../backend/main/tools/public-software-docs.mjs';
import {bundledFrontendFsm,lookupUserInterfaceGuide,userInterfaceGuideDefinition} from '../agent/context/user-interface-guide.mjs';
import {createFrontendFsmTools} from '../agent/tools/frontend-fsm.mjs';
import {readReleaseToolSources} from '../agent/skills/release-tool-catalog.mjs';
import {toolGuidanceTarget} from '../backend/main/compute/tool-guidance-target.mjs';
import {explicitSetupStage} from '../agent/skills/explicit-setup-stage.mjs';
import {createComputeOnboarding} from "../backend/main/compute/compute-onboarding.mjs";
import {installedWslDistributions} from '../backend/main/compute/compute-connection.mjs';
import {customCvNumericDialog,referenceImportDialog} from "./platform/dialogs/custom-cv-dialog.mjs";
import {registerTaskStage} from "../backend/main/workspace/task-stage-ipc.mjs";
import {localReviewDialog} from "./platform/dialogs/local-review-dialog.mjs";
import {toolInstallDialog} from "./platform/dialogs/tool-install-dialog.mjs";
import {registerCalculationReview} from "../backend/main/workspace/task-consumer-ipc.mjs";
import {consumerReviewDialog} from "./platform/dialogs/consumer-review-dialog.mjs";

import {resumeConversationContext} from "../agent/sessions/conversation-recovery.mjs";
import {definitionReply} from '../agent/tools/definition-scope.mjs';
import {managedToolReadiness,scientificToolReadiness} from "../agent/tools/scientific-tool-readiness.mjs";
import {createParallelAgentWorkflowContext} from '../agent/sessions/workflow-context.mjs';
import {desktopComposerRpc} from '../agent/sessions/roadmap-delegation.mjs';

import {createPrivateCvAccess,composeToolGuards} from "../agent/tools/private-cv-access.mjs";
import {createComputeResourceInspection} from '../agent/tools/compute-resource-inspection.mjs';
import {registerSshConnectionRoutes} from '../backend/main/compute/ssh-connection-ipc.mjs';
import {createServiceHandoff} from '../agent/sessions/service-handoff.mjs';
import {createTaskCustomCv} from "../backend/main/workspace/task-custom-cv.mjs";
import {currentPairTool,readCurrentPair} from "../agent/tools/current-pair-tool.mjs";
import {importTaskAsset} from "../backend/main/workspace/task-asset-import.mjs";
import { app, BrowserWindow, Tray, Menu, Notification, ipcMain, dialog, shell, safeStorage, net, screen, nativeImage, session, clipboard } from 'electron';

import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {readTaskPygas,bindComposition,compositionToolGuard} from "../backend/main/workspace/task-pygas.mjs";

import {ProjectSkills} from '../agent/skills/project-skills.mjs';
import {ScientificSkills,normalizeScientificSharing} from '../agent/skills/scientific-skills.mjs';
import {saveComputeProfileWithEnvironment} from '../backend/main/compute/compute-profile-environment-save.mjs';
import {preferredSshRuntime,carrySshRuntimePreference,globalSshBindingForProfile} from '../backend/main/compute/ssh-runtime-preference.mjs';
import {createSshServiceRegistration} from '../backend/main/compute/ssh-service-registration.mjs';
import {normalizeSettings} from './settings-schema.mjs';
import {legacyGuidanceFacts} from '../agent/skills/read-policy.mjs';

import {MaterialsProject} from "../backend/main/tools/materials-project.mjs";
import {discoverSources,toolInventory} from '../backend/main/tools/source-projects.mjs';

import { localSkills } from '../agent/skills/skills.mjs';

import {agentConfig,workspaceAgentInstructions} from '../agent/context/agent-settings.mjs';
import {TaskRecords} from "../agent/sessions/task-records.mjs";
import {existingConnections,existingProfile} from "../backend/main/compute/existing-ssh.mjs";

import { Catalog } from "../backend/main/workspace/catalog.mjs";
import { CodexBridge } from '../agent/providers/codex.mjs';
import {codexRuntime} from './platform/codex-runtime.mjs';
import {createCodexSubscriptionRuntime} from './platform/codex-subscription-runtime.mjs';
import {codexRoadmapDirection} from './platform/codex-roadmap-direction.mjs';

import {ConversationAgentHub} from '../agent/providers/conversation-agent-hub.mjs';
import {createConversationActivity as createChatActivity} from '../agent/sessions/conversation-activity.mjs';
import {createChatEvidence} from '../agent/sessions/chat-evidence.mjs';
import {createManagedComputeServices} from '../backend/main/compute/managed-compute-services.mjs';
import {billingResource} from '../backend/main/compute/queue-billing.mjs';
import {createManagedWorkbench} from './platform/managed-workbench.mjs';
import {loginUrl} from '../agent/providers/agent-hub.mjs';
import {CredentialVault} from './platform/credential-vault.mjs';
import {registerModelProfileRoutes} from './platform/model-profile-routes.mjs';
import {registerConversationHistory} from './platform/conversation-history-routes.mjs';
import {providerId} from '../agent/providers/contracts.mjs';
import { WorkerClient } from "../agent/tools/worker-client.mjs";
import {readWorkerStatus} from '../backend/main/compute/worker-status.mjs';
import {executionNotStartedPrefix} from '../contracts/compute/run-operation-receipt.mjs';
import {bindBundledWorkerRuntimeId,taskForRecordIndex,requestClusterDetailFromSource,isClusterRunAction,requestClusterActionFromSource,isLocalRunRequest,requestLocalRunFromSource} from "../backend/main/compute/worker-service-version.mjs";
import {restoreTaskWorker} from '../backend/main/compute/worker-restore.mjs';
import {updateDraftWorker} from '../backend/main/workspace/update-draft-worker.mjs';
import {createBaseWorkspace,baseWorkspaceTool} from '../backend/main/workspace/base-workspace.mjs';
import {createResourceWorkspace} from '../backend/main/workspace/resource-workspace.mjs';
import {createWorkspaceTerminalAuthorization} from '../backend/main/compute/workspace-terminal-authorization.mjs';
import {taskTransportScope} from '../backend/main/compute/explicit-worker-binding.mjs';
import {sameWorkerBinding,taskWorkerSource} from "../contracts/compute/task-worker-binding.mjs";

import {bindLegacyAuthoringWorker} from '../backend/main/compute/task-authoring-binding.mjs';
import {assertRendererWorkerRoute,linuxPath} from "../contracts/transport-policy.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here,'..');
const toolSourceCatalog=app.isPackaged?path.join(process.resourcesPath,'tool-sources.json'):path.join(root,'installation','tool-sources.json');
const softwareDocs=(name,args)=>lookupSoftwareDocs(name,args,undefined,toolSourceCatalog);
const userInterfaceGuide={definition:userInterfaceGuideDefinition,lookup:lookupUserInterfaceGuide};
let releaseToolSources=[];
try{releaseToolSources=readReleaseToolSources(toolSourceCatalog);}catch{ /* The public catalog reports an unavailable release file. */ }
if(process.platform==='win32'&&app.isPackaged)app.setAppUserModelId('science.gpusampling.studio');
const performanceTimeline=createPerformanceTimeline();
const workerSource = app.isPackaged ? path.join(process.resourcesPath,'app.asar.unpacked','worker') : path.join(root,'backend','worker');
const sshTransportSource=app.isPackaged?path.join(process.resourcesPath,'terminal-service','python'):path.join(here,'platform','terminal-service','python');
// Physical resources keep skill references usable by an external agent process.
const bundledSkillRoot = app.isPackaged ? path.join(process.resourcesPath,'studio-skills') : path.join(root,'agent','builtin-skills');
function studioSkillRoots(){const sourceRoots=[...(settings.sourceRoots||[]),...(catalog?.list('source-binding')||[]).map(s=>s.root)];return [...new Set([bundledSkillRoot,...(settings.skillRoots||[]),...sourceRoots.map(p=>path.join(p,'agents','skills'))])];}
// The backend composition root replaces this getter with authoritative worker facts.
let resolveSkillGuidance=async()=>legacyGuidanceFacts();
const guidanceLeases=new WeakMap();let guidanceEpoch=0;
function skillGuidanceLease(provider){
 const terminal=agents?.bridgeWorkers?.get(provider)?.transport==='desktop-terminal';
 const sessionId=workflowContext?.sessionId?.()??agents?.sessionIdentity?.(provider,workflowContext?.current()?.threadId)?.id;
 const terminalScopes=terminalMcp?.scopes,workerScopes=worker.providerScopes,legacy=terminal?terminalScopes:workerScopes;
 const raw=sessionId===undefined?legacy?.scopes.get(provider):terminalScopes?.get(provider,sessionId)??workerScopes?.get(provider,sessionId);
 if(!raw)return undefined;
 if(!guidanceLeases.has(raw))guidanceLeases.set(raw,{epoch:++guidanceEpoch,get context(){return raw.context;}});return guidanceLeases.get(raw);
}
function skillGuidanceScope(provider){const owner=workflowContext?.current(),revision=workflowContext?.revision(),stamp=JSON.stringify(owner),lease=skillGuidanceLease(provider);return {...owner,provider,epoch:lease?.epoch,checkCurrent:()=>revision===workflowContext?.revision()&&stamp===JSON.stringify(workflowContext?.current())&&skillGuidanceLease(provider)===lease};}
function assertSkillGuidanceScope(scope){if(scope?.checkCurrent&&scope.checkCurrent()!==true)throw Error('Guidance scope changed');return {...scope,serial:workflowContext?.revision(),epoch:skillGuidanceLease(scope?.provider)?.epoch??scope?.epoch};}
function managedSkillRecords(){return (toolPackages?.list({})||[]).flatMap(record=>(record.versions||[record.package_version]).map(package_version=>toolPackages.read({package_id:record.package_id,package_version})));}
function managedSkillRoots(){return managedSkillRecords().map(record=>record.snapshot_root);}
function managedSkillEntries(policy){return managedSkillRecords().map(record=>{const skill=record.delivery_skill;if(!skill)return null;const file=path.join(record.snapshot_root,skill.path);return {name:skill.name,description:skill.description,path:file,source:'registered delivery package',enabled:policy.allowsPath(file)};}).filter(Boolean);}
const installationVerifying=process.argv.includes('--studio-install-verify');
const improvementsVerifying=process.argv.includes('--studio-improvements-verify');
const providerVerifying=process.argv.includes('--studio-providers-verify');
const verifying=installationVerifying||improvementsVerifying||providerVerifying||process.argv.includes('--studio-verify');
const layeredStartupRequested=process.argv.some(value=>value.startsWith(layeredStartupArgument));
const verificationRoot=process.env.STUDIO_VERIFY_ROOT||root;
const installVerification=installationVerifying?await import('./platform/verification/install-verification.mjs'):null;
if(installVerification&&!installVerification.installationLauncherProfile(process.env.STUDIO_PROFILE_DIR,process.env.STUDIO_VERIFY_ROOT))
 throw Error('Installation verification requires its isolated desktop-profile under STUDIO_VERIFY_ROOT; use the guarded installer launcher.');
const workspace=!verifying&&!process.env.STUDIO_PROFILE_DIR?installedWorkspace({isPackaged:app.isPackaged,execPath:process.execPath}):null;
if(process.env.STUDIO_PROFILE_DIR)app.setPath('userData',path.resolve(process.env.STUDIO_PROFILE_DIR));
else if(verifying)app.setPath('userData',path.join(verificationRoot,'.studio',improvementsVerifying?'verification-v'+app.getVersion():providerVerifying?'verification-providers':app.isPackaged?'verification-packaged':'verification-desktop'));
else{const profile=studioProfileRoot({appRoot:root,isPackaged:app.isPackaged,portableDir:process.env.PORTABLE_EXECUTABLE_DIR,execPath:process.execPath});fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);}
if(workspace)app.setPath('sessionData',workspaceSessionDirectory(workspace,app.getPath('userData')));
let window, catalog, settings, setupGuide, agents,taskRecords,materials,toolPackages,toolGroups,toolConfigurations,toolWorkflows,aimlabSources,cliRuntimes;
let managedWorkbench,managedResources,managedSchedules,resourceActivity,projectTerminalAccess,workbenchTray,followUpQueue;
let shuttingDown=false,desktopShutdown;
const attentionBalloons=new Set();
const agentConnectAttempts=new Map();
const updateAccess=createUpdateAccess(new CredentialVault(path.join(app.getPath('userData'),'update-access'),safeStorage,validateUpdateSource));
const updateWorkspace=process.platform==='win32'&&process.arch==='x64'?workspace:null;
const layered=updateWorkspace?createLayeredWorkspaceUpdate({workspace:updateWorkspace,currentVersion:app.getVersion()}):null;
let changelog='';
try{changelog=fs.readFileSync(path.join(root,'CHANGELOG.md'),'utf8');}catch(error){if(error.code!=='ENOENT')console.warn('Unable to read the installed update announcement:',error.message);}
const releaseAnnouncement=updateAnnouncement(app.getVersion(),changelog);
const updater=createWorkspaceUpdater({workspace:updateWorkspace,layered,currentVersion:app.getVersion(),announcement:releaseAnnouncement,
  fetchApi:(url,options)=>electronUpdateFetch(net,url,{...options,version:app.getVersion()}),tokenFor:updateAccess.token,install:launchWorkspaceUpdate,quit:()=>app.quit(),
  publish:params=>emit('studio:event',{method:'studio/update',params})});
let scientificSkills,privateAccess,customCv,workflowContext,localReview,sharedTerminal,terminalMcp,computeResource,sshService,conversationTerminals;
let activeAuthoringTasks;
const codexRoot=path.join(app.getPath('userData'),'provider-contexts','codex');
const subscriptionRuntime=createCodexSubscriptionRuntime({root:codexRoot,runtime:codexRuntime,
 onEnvPrompt:prompt=>emit('studio:event',{method:'studio/codexEnvImport',params:{prompt}})});
const worker = new WorkerClient({host:computeRuntime,resourceSource:workerSource,userInterfaceGuide});
bindBundledWorkerRuntimeId(worker,workerSource);
const resourceRouting=createAgentResourceRouting({worker,terminal:()=>terminalMcp,resource:()=>computeResource,sharedTerminal:()=>sharedTerminal,agents:()=>agents,service:()=>sshService,managed:()=>managedResources,taskSource:scope=>taskWorkerSource(taskRecords?.bound(scope.provider,scope.threadId))});
const previousSkillRoot=path.join(app.getPath('userData'),'project-skills');
const userCacheBase=!verifying&&!process.env.STUDIO_PROFILE_DIR&&process.env.LOCALAPPDATA
 ? path.join(process.env.LOCALAPPDATA,'AIMatterLab') : app.getPath('userData');
const defaultUserCacheDirectory=workspace?path.join(workspace.cache,'skills'):fs.existsSync(previousSkillRoot)?previousSkillRoot:path.join(userCacheBase,'user-cache','skills');
const defaults = { distribution:'Ubuntu', workerRoot:'~/.local/state/gpu-sampling-studio',
  workerPort:8767, terminalIdleMinutes:60, codexPath:'codex', cwd: app.isPackaged ? app.getPath('documents') : root,
  sourceRoots:[],skillRoots:[],userCacheDirectory:defaultUserCacheDirectory, theme:'dark', agentProvider:'codex',agentLayout:'right' };
function findCodex() {
  return findInstalledCodex();
}
function emit(channel,data) {
 if(channel==='studio:event')try{followUpQueue?.observe(data);}catch{/* A damaged local queue must never interrupt provider or compute events. */}
 if(!window||window.isDestroyed()||window.webContents.isDestroyed()||window.webContents.isCrashed())return;
 if(channel==='studio:event'&&data?.method==='studio/taskUpdated'&&data.params?.task){
  data={...data,params:{...data.params,task:taskForRecordIndex(data.params.task)}};
 }
 window.webContents.send(channel,data);
}
function trusted(event) {
  if(!window || event.sender.id!==window.webContents.id || event.senderFrame?.parent ||
      event.senderFrame?.url!==window.webContents.getURL()) throw new Error('Untrusted IPC sender');
}
// Private preload channel. The renderer has no callable clipboard-reading API.
/** @param {Electron.IpcMainInvokeEvent} event @returns {Promise<string|null>} */
async function readTerminalPasteText(event) {
  trusted(event);
  if (shuttingDown || !window.isFocused()) return null;
  return clipboard.readText();
}
ipcMain.handle('terminal:pasteText',readTerminalPasteText);
/** @param {Electron.IpcMainInvokeEvent} event @returns {boolean} */
function pasteIntoComposer(event) {
  trusted(event);
  const {sender,senderFrame}=event;
  if (shuttingDown || window.isDestroyed() || sender.isDestroyed() || !window.isFocused() || !sender.isFocused() || !senderFrame ||
      sender.focusedFrame?.frameToken!==senderFrame.frameToken) return false;
  sender.paste();
  return true;
}
ipcMain.handle('composer:paste',pasteIntoComposer);
function handle(name, fn) { ipcMain.handle('studio:'+name,async(event,data) => { if(shuttingDown||!window||window.isDestroyed()||window.webContents.isDestroyed()||event.sender.isDestroyed())return null;trusted(event); try{return await fn(data||{},event);}catch(error){if(shuttingDown)return null;throw error;} }); }
handle('diagnostics.frontendError',createFrontendErrorRecorder({profileDirectory:app.getPath('userData'),appVersion:app.getVersion()}));
function updateAction(action) {
  return request=>{
    if(!request||typeof request!=='object'||Array.isArray(request)||Object.keys(request).length)throw Error('Update actions take no arguments');
    return action();
  };
}
handle('updates.status',updateAction(updater.snapshot));
handle('updates.check',updateAction(updater.check));
handle('updates.download',updateAction(updater.download));
handle('updates.install',updateAction(updater.apply));
handle('updates.run',updateAction(updater.update));
handle('updates.accessStatus',updateAction(updateAccess.status));
handle('updates.setAccess',input=>updateAccess.save(input));
function openUrl(url) {
  const parsed = new URL(url);
  if(parsed.protocol !== 'https:' || !['chatgpt.com','auth.openai.com','login.openai.com'].includes(parsed.hostname))
    throw new Error('Unsupported login URL');
  return shell.openExternal(url);
}

async function initialize() {
performanceTimeline.mark('desktop-initialize');
const profileDirectory=app.getPath('userData'),catalogRoot=path.join(profileDirectory,'studio');
const existingProfile=fs.existsSync(path.join(catalogRoot,'catalog.sqlite'));
catalog = new Catalog(catalogRoot);
let frontendFsmProfile;
const frontendFsm=()=>frontendFsmProfile??=createFrontendFsmProfile({catalog,base:bundledFrontendFsm(),
 notify:params=>emit('studio:event',{method:'studio/frontendFsmChanged',params})});
handle('frontendFsm.read',value=>frontendFsm().read(value));
handle('frontendFsm.edit',value=>frontendFsm().edit(value));
handle('frontendFsm.activate',value=>frontendFsm().activate(value));
const frontendFsmTools=createFrontendFsmTools({profile:frontendFsm,
 requestApproval:(scope,details,options)=>agents.requestOperationApproval(scope,{message:settings.language==='en'?'Apply these interface changes?':'将这些修改应用到工作台界面？',details},options),
 humanTurn:scope=>agents.turnOrigin(scope.provider,scope.threadId)==='human'&&
 !!agents.activeTurn(scope.provider,scope.threadId)});
let presetOverlayStore;
const presetOverlay=()=>{
 if(presetOverlayStore)return presetOverlayStore;
 let engines=[];
 try{engines=Object.keys(JSON.parse(fs.readFileSync(path.join(root,'contracts/tools/engine-contracts.json'),'utf8'))?.engines||{});}catch{}
 presetOverlayStore=createPresetOverlayStore({catalog,baseVersion:app.getVersion?.()||'0.3.6',baseCatalog:{engines},
  notify:params=>emit('studio:event',{method:'studio/presetOverlayChanged',params})});
 return presetOverlayStore;
};
handle('presetOverlay.read',value=>presetOverlay().read(value??{}));
handle('presetOverlay.edit',value=>presetOverlay().edit(value));
handle('presetOverlay.validate',value=>presetOverlay().validate(value));
handle('presetOverlay.reset',value=>presetOverlay().reset(value));
const presetOverlayTools=createPresetOverlayTools({store:presetOverlay});
const diagnosticStore=createDiagnosticStore();
const diagnosticTools=[{
 name:diagnosticAttachmentToolNames.read,
 description:'Read the structured diagnostic attachment stored by AIMatterLab when a user clicks Fix with Agent on an error surface.',
 annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
 inputSchema:{type:'object',properties:{diagnostic_id:{type:'string',minLength:1,maxLength:200}},required:['diagnostic_id'],additionalProperties:false},
}];
handle('diagnostics.create',value=>{
 const currentScope=workflowContext.current();
 const scope=currentScope?.threadId?currentScope:(value?.scope?.threadId?value.scope:currentScope);
 return diagnosticStore.create({...value,scope});
});
handle('diagnostics.read',value=>diagnosticStore.read(value,workflowContext.current()));
const userPermissions=createUserPermissions({catalog,desktopRoot:()=>settings.cwd,
 changed:params=>emit('studio:event',{method:'studio/conversationApprovalChanged',params})});
const chatAttachments=createChatAttachments({catalog,deleted:(provider,threadId)=>taskRecords.deleted(provider,threadId)});
handle('agent.attachments.import',value=>chatAttachments.stage(value));
handle('agent.attachments.preview',value=>chatAttachments.preview(value));
resourceActivity=createConversationActivity({catalog});
resourceActivity.restoreWorkspaceBadges();
projectTerminalAccess=managedProjectAccess({catalog});
const explicitProfile=Boolean(process.env.STUDIO_PROFILE_DIR)||verifying;
setupGuide=createSetupGuide({catalog,existingProfile,directory:explicitProfile?profileDirectory:path.dirname(profileDirectory),directoryKind:explicitProfile?'profile':'workspace',openDirectory:directory=>shell.openPath(directory)});
const savedSettings=catalog.get('settings','main');
const firstUseLanguage=()=>/^zh\b/i.test(app.getPreferredSystemLanguages()[0]||app.getLocale())?'zh-CN':'en';
const firstLanguage=!existingProfile&&!verifying ? {language:firstUseLanguage()} : {};
settings = { ...defaults, ...firstLanguage, codexPath:findCodex(),kimiPath:'',qwenPath:'', ...savedSettings };
if(!savedSettings&&firstLanguage.language)catalog.put('settings','main',firstLanguage);
if(workspace){
 const oldDefault=path.join(userCacheBase,'user-cache','skills');
 const legacy=savedSettings?.userCacheDirectory || (fs.existsSync(previousSkillRoot)?previousSkillRoot:savedSettings?oldDefault:null);
 if(legacy&&[oldDefault,previousSkillRoot].some(directory=>path.relative(directory,legacy)==='')&&fs.existsSync(legacy)){
  try{settings.userCacheDirectory=new ProjectSkills({root:legacy}).prepareRoot(defaultUserCacheDirectory);}
  catch{settings.userCacheDirectory=legacy;console.warn('Existing skill cache retained. Review the cache directory in Settings.');}
  settings=catalog.put('settings','main',settings);
 }else if(legacy&&path.relative(oldDefault,legacy)===''){
  settings.userCacheDirectory=defaultUserCacheDirectory;
  settings=catalog.put('settings','main',settings);
 }
}
const normalizedSharing=normalizeScientificSharing(settings);
if(normalizedSharing!==settings)settings=catalog.put('settings','main',normalizedSharing);
const migratedCliSettings=migrateBundledCliPaths(settings);if(migratedCliSettings!==settings)settings=catalog.put('settings','main',migratedCliSettings);
cliRuntimes=createCliRuntimeManager({root:path.join(app.getPath('userData'),'agent-runtimes'),settings:()=>settings,fetchApi:(...args)=>net.fetch(...args),dependencyRoot:app.isPackaged?path.join(process.resourcesPath,'agent-runtimes'):path.join(root,'.studio','agent-runtimes'),publish:params=>emit('studio:event',{method:'studio/cliInstallProgress',provider:params.provider,params})});
if(verifying&&!installationVerifying)settings={...settings,agentProvider:'codex',agentLayout:'right',language:'zh-CN',fontSize:13,editorFontSize:13,terminalFontSize:12,fontFamily:'system',workerRoot:JSON.parse(fs.readFileSync(path.join(verificationRoot,'.studio/validation/science.json'),'utf8')).desktop_worker_root,workerPort:8770};
let installProvider;
if(installVerification){
 const config=JSON.parse(fs.readFileSync(process.env.STUDIO_INSTALL_CONFIG,'utf8'));
 installProvider=installVerification.installationProvider(config,settings.agentProvider);
 settings={...settings,agentProvider:installProvider.provider};
}
const projectSkills=new ProjectSkills({root:settings.userCacheDirectory||defaultUserCacheDirectory,current:()=>workflowContext.current(),bundledRoot:bundledSkillRoot,
 previousRoots:[defaultUserCacheDirectory,previousSkillRoot,path.join(userCacheBase,'user-cache','skills'),...(catalog.get('skill-cache','history')?.roots||[])]});
function rememberSkillCache(){
 projectSkills.previousRoots.add(projectSkills.root);
 catalog.put('skill-cache','history',{roots:[...projectSkills.previousRoots]});
}
if(projectSkills.overlapsBundle(projectSkills.root)){
 try {
  const directory=projectSkills.prepareRoot(defaultUserCacheDirectory);
  rememberSkillCache();
  settings=catalog.put('settings','main',{...settings,userCacheDirectory:directory});
  projectSkills.root=directory;
 }catch{console.warn('Existing skill cache retained. Choose a directory separate from built-in skills in Settings.');}
}
const createCodex=(host=createCodexSubscriptionRuntime({root:codexRoot,runtime:codexRuntime,sharedEnvImport:subscriptionRuntime.envImport}))=>
  new CodexBridge({strictIsolation:true,isolationRoot:codexRoot,host,approvalMode:()=>effectiveApproval(workflowContext?.current()).agentApprovalMode});
const codex=createCodex(subscriptionRuntime);
agents=new ConversationAgentHub({authCodex:codex,createCodex,initialProvider:settings.agentProvider||'codex',
 recordOperationApproval:userPermissions.record,
 codexRoadmapDirection:options=>codexRoadmapDirection({...options,create:()=>createCodex()}),
 runSession:(identity,run)=>workflowContext.runInSession(identity,run),dropSession:id=>{resourceRouting.releaseSession(id);workflowContext?.dropSession(id);},instructions:workspaceAgentInstructions(workspace,projectSkills.personalDirectory),resolveCli:provider=>cliRuntimes.resolve(provider),fetchApi:(...args)=>net.fetch(...args),root:path.join(app.getPath('userData'),'agents'),catalog,vault:new CredentialVault(path.join(app.getPath('userData'),'credentials'),safeStorage),settings:()=>settings,
 bindResourceQuestion:(scope,question)=>{
  const checkCurrent=()=>workflowContext.sessionScopeCurrent(scope);
  return checkCurrent()?managedResources.bindResourceQuestion({...scope,checkCurrent},question):null;
 },
 worker:(provider,sessionId)=>resourceRouting.sessionConnection(provider,sessionId,workflowContext),
 releaseWorker:(provider,sessionId)=>{worker.revokeProvider(provider,sessionId);terminalMcp?.revokeProvider(provider,sessionId);},bindWorkerContext:(provider,context,options)=>resourceRouting.bindWorkerContext(provider,context,options),resourceScope:(provider,method,context,sessionId)=>resourceRouting.scope(provider,method,context,sessionId)});
const scientificMap=JSON.parse(fs.readFileSync(path.join(root,'agent','skills','scientific-skill-map.json'),'utf8'));
const setupInstructions=explicitSetupStage({routes:new Map(scientificMap.functions.map(route=>[route.id,route])),current:()=>workflowContext?.current()});
scientificSkills=new ScientificSkills({providerConsent:provider=>!['qwen','compatible'].includes(provider)||agents.bridge(provider)?.selection?.profile.sharePublicGuides===true,map:scientificMap,bundledRoot:bundledSkillRoot,studioRoot:root,workerSource,sources:scientificSources,registeredSources:()=>catalog.list('source-binding'),releaseToolSources,settings:()=>settings,setupAllowed:(provider,route)=>setupInstructions.allowed(provider,route),resolveGuidance:scope=>resolveSkillGuidance(scope),assertScope:assertSkillGuidanceScope});
const proposalTool={name:'propose_custom_cv',description:'Only after inspecting actual pyGAS library classes and discussing a missing/non-equivalent definition: save a typed formula/values/library_review private draft in this current conversation. It generates no code and grants no approval, sharing or execution. Human formula/code reviews and one exact CPU confirmation are separate. Prefer the real library and official examples first.',annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},inputSchema:JSON.parse(fs.readFileSync(path.join(root,'agent','tools','custom-cv-tool-schema.json'),'utf8'))};
const privateReader={name:'read_custom_cv',description:'Read only the active conversation private CV after the human explicitly enables sharing with this provider. Never reads other library entries, approves or executes.',annotations:{readOnlyHint:true},inputSchema:{type:'object',properties:{workspace_id:{type:'string'}},required:['workspace_id'],additionalProperties:false}};
const readEnvironmentApi=createEnvironmentApiReader({worker,current:scope=>workflowContext.assertScope(scope)});
const workflowInputSources=createWorkflowInputSources({worker,current:scope=>workflowContext.assertScope(scope),userRequest:scope=>taskRecords.currentInputRequest(scope),
 permissions:userPermissions,protectedRoots:[app.getPath('userData')],
 requestApproval:(scope,operation,details,options)=>{
  const en=settings.language==='en';
  const message=operation==='list'?(en?'Allow this conversation to list inputs in this desktop directory?':'允许本会话在此桌面目录查找输入？'):
   (en?'Allow this conversation to read this desktop file for the workflow?':'允许本会话读取此桌面文件作为流程输入？');
  return agents.requestOperationApproval(agents.captureToolScope(scope),{message,details:{resource:en?'Windows desktop':'Windows 桌面',...details},
   desktopRead:{action:operation,file:details.directory||details.source}},options);
 }});
worker.setScopedTools([...softwareDocDefinitions,...scientificSkills.tools(),currentPairTool,proposalTool,privateReader,environmentApiTool,copyProjectInputsTool,...workflowInputSourceTools,baseWorkspaceTool],async(name,args,scope,options)=>{
 if(name==='setup_base_workspace')return baseWorkspace.call(args,scope);
 if(name==='copy_project_inputs')return copyProjectInputs({worker,current:value=>workflowContext.assertScope(value)},args,scope);
 if(workflowInputSourceTools.some(tool=>tool.name===name))return workflowInputSources(name,args,scope,options);
 if(name==='inspect_environment_api')return readEnvironmentApi(args,scope);
 if(['read_pygas_workflow','propose_custom_cv','read_custom_cv'].includes(name))workflowContext.assertScope(scope);
 if(name==='read_pygas_workflow'){const result=await readCurrentPair({records:taskRecords,worker,activeTasks:activeAuthoringTasks,readTaskPygas,privateAccess:(task,provider)=>privateAccess.assertTask(task,provider)},args,scope);workflowContext.assertScope(scope);return result;}
 if(name==='propose_custom_cv'){const task=workflowContext.assertScope(scope);await privateAccess.assertTask(task,scope.provider);workflowContext.assertScope(scope);const result=await customCv.proposeDraft(args,scope);workflowContext.assertScope(scope);return result;}
 if(name==='read_custom_cv'){
  const task=workflowContext.assertScope(scope),id=task.id;
  if(args.workspace_id!==id||!task.customCv?.id)throw Error('Read only the selected private definition in this active conversation');
  await privateAccess.assertTask(task,scope.provider);workflowContext.assertScope(scope);
  const result=await worker.request('POST','/api/custom-cv/provider-read',{workspace_id:id,project_id:task.authoring.projectId,environment_id:task.authoring.environmentId,id:task.customCv.id,provider:scope.provider});
  const latest=workflowContext.assertScope(scope);await privateAccess.assertTask(latest,scope.provider);workflowContext.assertScope(scope);
  const permission=await worker.request('POST','/api/custom-cv/provider-status',{workspace_id:id,project_id:latest.authoring.projectId,environment_id:latest.authoring.environmentId,id:task.customCv.id,provider:scope.provider});
  workflowContext.assertScope(scope);if(!permission.allowed||JSON.stringify(permission.expected)!==JSON.stringify(result.entry?.expected))throw Error('Private definition sharing or revision changed before the reply');return definitionReply(result,workflowContext.assertScope(scope));
 }
 if(softwareDocDefinitions.some(tool=>tool.name===name))return softwareDocs(name,args);
 return scientificSkills.call(name,args,scope);
});
materials=new MaterialsProject({root:path.join(app.getPath('userData'),'credentials'),encryption:safeStorage,fetchApi:(...a)=>net.fetch(...a),worker});

handle('materials.status',()=>materials.status());
handle('materials.key',({apiKey,remove=false})=>remove?materials.clear():materials.save(apiKey));
handle('materials.search',({query})=>materials.search(query));
handle('materials.import',value=>materials.import(value));
taskRecords=new TaskRecords(catalog,event=>emit('studio:event',event),{
 computeState:owner=>managedWorkbench?.conversationComputeState(owner)??{},
 pendingItems:(provider,threadId)=>chatActivity.pendingFor(provider,threadId),
});
const titleReviews=new ConversationTitleReviews(taskRecords,(text,{provider,threadId})=>{
 const bridge=agents.bridge(provider,threadId);
 return bridge?.cleanValue?.(text)??bridge?.clean?.(text)??redactTranscriptText(text,bridge?.transcriptSecrets);
});
workflowContext=createParallelAgentWorkflowContext({records:taskRecords,selectedProvider:()=>agents.foregroundProvider,activeDraftTurn:scope=>agents.workflowDraftTurn(scope)});
activeAuthoringTasks=workflowContext.activeTasks;
toolPackages=createToolPackageRegistry({catalog,storeRoot:path.join(app.getPath('userData'),'tool-packages')});
aimlabSources=createAimlabToolRegistry({catalog});
registerAimlabToolSourceRoutes({handle,sources:aimlabSources,chooseSourceDirectory:async()=>{const value=await dialog.showOpenDialog(window,{properties:['openDirectory']});return value.canceled?null:value.filePaths[0];}});
registerMagusRoutes({handle,sources:aimlabSources,worker,getSettings:()=>settings,current:()=>workflowContext.current(),
 toWorkerPath:(value,distribution)=>magusWorkerPath(value,distribution,linuxPath),assertIdle:assertIdleAgent,
 confirm:async(plan,event)=>{trusted(event);const en=settings.language==='en';const result=await dialog.showMessageBox(window,{type:'question',buttons:en?['Cancel','Verify and register']:['取消','核验并登记'],defaultId:0,cancelId:0,message:en?'Verify an existing local MAGUS environment?':'核验已有的 MAGUS 本地环境？',detail:[plan.name,plan.source_root,plan.source_commit,plan.python,...Object.entries(plan.programs||{}).map(([name,p])=>`${name}: ${p}`),...(plan.dftb?[`DFTB+: ${plan.dftb}`]:[]),...(plan.lmp?[`LAMMPS: ${plan.lmp}`]:[]),...(plan.pw?[`Quantum ESPRESSO: ${plan.pw}`]:[]),...(plan.trainer?[`NEP trainer: ${plan.trainer}`]:[]),...(plan.vasp?[`VASP: ${plan.vasp.executable}`,`VASP_PP_PATH: ${plan.vasp.potentials}`]:[]),en?'No installation, project grant or job submission.':'不安装软件，不授予项目权限，不提交作业。'].join('\n')});trusted(event);return result.response===1;}
});
toolGroups=createToolGroupRecords({catalog,packages:toolPackages});
toolConfigurations=createToolConfigurationController({catalog,packages:toolPackages,worker,getSettings:()=>settings,current:()=>workflowContext.current(),
 getResourceIdentity:provider=>({kind:agents.bridgeWorkers.get(provider)?.transport==='desktop-terminal'?'terminal':'worker'}),
 currentTarget:()=>{const owner=workflowContext.current();return owner?.taskId?toolGuidanceTarget(taskRecords.read(owner.taskId)):null;},getProvider:()=>agents.active,getLease:skillGuidanceLease,assertIdle:assertIdleAgent,toWorkerPath:linuxPath,
 confirm:async(plan,event)=>{trusted(event);const result=await dialog.showMessageBox(window,toolInstallDialog(plan,settings.language));trusted(event);return result.response===1;}
});
resolveSkillGuidance=scope=>toolConfigurations.resolveGuidance(scope);
registerToolDefinitionRoutes({handle,packages:toolPackages,groups:toolGroups,choosePackageDirectory:async()=>{const value=await dialog.showOpenDialog(window,{properties:['openDirectory']});return value.canceled?null:value.filePaths[0];}});
registerToolConfigurationRoutes({handle,controller:toolConfigurations});
toolWorkflows=createToolWorkflowController({catalog,groups:toolGroups,configurations:toolConfigurations,worker,getSettings:()=>settings,current:()=>workflowContext.current(),getTask:id=>taskRecords.read(id),
  sources:()=>managedResources?.listSources()||[],originalOwner:(provider,threadId)=>workflowContext.currentFor(provider,threadId),
   resolveObservedDelegation:(...args)=>managedWorkbench.resolveObservedRoadmap(...args),
 currentTarget:()=>{const owner=workflowContext.current();return owner?.taskId?toolGuidanceTarget(taskRecords.read(owner.taskId)):null;},assertIdle:assertIdleAgent,
 confirm:async({workflow,step},event)=>{trusted(event);const review=step.review,result=await dialog.showMessageBox(window,{type:'question',buttons:settings.language==='en'?['Cancel','Execute this step']:['取消','执行这个步骤'],defaultId:0,cancelId:0,message:settings.language==='en'?'Execute this reviewed workflow step?':'执行已复核的这个流程步骤？',detail:[workflow.name,step.id,review.run_id,review.target.project_id,review.target.environment_id,review.directory,review.argv.join(' '),'Review SHA256: '+review.review_sha256].join('\n')});trusted(event);return result.response===1;}
});
registerToolWorkflowRoutes({handle,controller:toolWorkflows});
const roadmapNotifications=createRoadmapNotifications({catalog,sources:()=>managedResources?.listSources()||[],english:()=>settings.language==='en',emit:event=>emit('studio:event',event)});
// Renderer-initiated workflows have no active model turn. Keep their paid
// target review attached to the originating conversation and frozen task revision.
async function approveWorkflowPaidQueue(task,review){
 const owner=workflowContext.current(),en=settings.language==='en';
 const current=()=>{const selected=workflowContext.current();return !!selected&&(owner?.taskId??null)===(task.id??null)&&
  (selected?.taskId??null)===(task.id??null)&&selected.provider===task.provider&&selected.threadId===task.threadId&&selected.serial===owner.serial;};
 if(!current())throw Error('Open the conversation that owns this workflow');
 const detail=[task.name,review.queue+' / '+(review.account||'—'),'CPU '+review.limits.cpus+' · GPU '+review.limits.gpus+
  ' · '+review.limits.memory_mb+' MiB',...billingSummary(review,settings.language),
  ...review.nodes?[review.nodes.join(', ')]:[],...review.steps?[review.steps.join(', ')]:[],review.conditions].filter(Boolean).join('\n');
 const answer=await dialog.showMessageBox(window,{type:'question',buttons:en?['Cancel','Authorize paid queue']:['取消','批准本次使用付费队列'],
  defaultId:0,cancelId:0,message:en?'Authorize the paid allocation for this workflow?':'批准此流程使用所示付费队列？',detail});
 return current()&&answer.response===1;
}
function authorizeWorkflowBilling(task,review,guard){
 const resourceId='ssh:'+worker.identity.profileId;
 const software=task.deployment?.config?.billingSoftware||review.engines.join(', ');
 const ctx={resource:resourceId,resource_id:resourceId,resource_key:billingResource(resourceId,worker.identity,review.billing_account_key),
  software,task_type:task.deployment?.config?.billingTaskType||software};
 const scope={provider:task.provider,threadId:task.threadId,taskId:task.id};
 const key=JSON.stringify([task.id,task.parameterRevision,task.deployment?.revision,review.nodes||'run']);
 const declared=managedResources.billing.userTimeLimit(scope,ctx,review);
 if(declared&&review.user_max_seconds==null){
  if(review.site_max_seconds!=null&&declared>review.site_max_seconds)throw Error('The requested runtime exceeds the registered site limit');
  review={...review,user_max_seconds:declared,limits:{...review.limits,max_seconds:declared}};
 }
 return managedResources.billing.authorize(scope,ctx,review,key,details=>approveWorkflowPaidQueue(task,details),guard);
}
const roadmapExecutions=createRoadmapController({worker,catalog,approvePaidQueue:authorizeWorkflowBilling,groups:toolGroups,packages:toolPackages,getSettings:()=>settings,current:()=>workflowContext.current(),getTask:id=>taskRecords.read(id),assertIdle:assertIdleAgent,completed:(task,state)=>roadmapNotifications.completed(task,state),sources:()=>managedResources?.listSources()||[],
 getPresetOverlay:()=>presetOverlay().activePayload(),
 resolveObservedDelegation:(...args)=>managedWorkbench.resolveObservedRoadmap(...args),
 allocateWorkspace:(data,guard)=>resourceWorkspace.forExecution(data,guard),
 sessionWorkspace:task=>resourceWorkspace.knownForExecution(task),toolExecutionTarget:task=>resourceWorkspace.toolExecutionTarget(task),
 confirm:async(review,event)=>{
  trusted(event);const {snapshot}=review,en=settings.language==='en';
  const result=await dialog.showMessageBox(window,{type:'question',buttons:en?['Cancel','Freeze and run']:['取消','冻结并执行'],defaultId:0,cancelId:0,
   message:en?'Run the reviewed workflow?':'按照已核对的流程执行？',detail:[snapshot.name,snapshot.original_request,snapshot.target.project_id+' / '+(snapshot.target.cluster_id||snapshot.target.environment_id),
    ...snapshot.workspace?.choice==='session'?[snapshot.workspace.root]:[],
    ...snapshot.steps.map(node=>node.id+' · '+node.label+' ('+node.tool+')'+(node.depends_on?.length?' · '+(en?'Prerequisite steps':'先决步骤')+' '+node.depends_on.join(', '):'')),
    ...snapshot.goals.map(goal=>goal.label+' · '+(goal.requirements||[]).join(' / ')),review.snapshot_sha256].join('\n')});
  trusted(event);return result.response===1;
 }});
for(const action of ['preview','confirm','list','snapshot','run','evidence'])handle('task.roadmap.'+action,(data,event)=>{
  if(action!=='confirm'||typeof data.taskId!=='string')return roadmapExecutions[action](data,event);
  // Freezing the graph and changing its native draft cannot overlap in this desktop.
  return taskOperation(taskRecords,data.taskId,'roadmap-confirm',randomUUID(),()=>roadmapExecutions.confirm(data,event));
 });
const computeProfiles=createComputeProfiles({catalog,guideRoot:path.join(app.getPath('userData'),'ssh-service-environments')});
for(const profile of computeProfiles.list({kind:'ssh'}))resourceActivity.style(profile);
const serviceRegistration=createSshServiceRegistration({catalog,profiles:computeProfiles,legacyBinding:()=>catalog.get('worker-binding','last-explicit'),
 selectedWorkspace:profile=>resourceWorkspace.resolveHostedResourceWorkspace(undefined,{profileId:profile.id}),
 resolveHistoricalWorkspace:proof=>resourceWorkspace.resolveHistoricalWorkspace(proof)});
handle('compute.profiles.list',value=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length)throw Error('Invalid connection listing');return {profiles:computeProfiles.list({kind:'ssh'}),serviceRegistrations:serviceRegistration.list().map(({profileId,profileVersion,status})=>({profileId,profileVersion,status})),inUseProfileIds:[...new Set([...(sharedTerminal?.inUseProfileIds()||[]),...(managedResources?.snapshot().filter(row=>row.kind==='ssh').map(row=>row.profileId)||[])])],defaults:{ssh_client:process.platform==='win32'?path.join(process.env.SystemRoot||'C:\\Windows','System32','OpenSSH','ssh.exe'):'/usr/bin/ssh'}};});
function readDesktopSshProfile(value){const profile=computeProfiles.read(value);if(profile.kind!=='ssh')throw Error('compute_profile_unavailable');return profile;}
handle('compute.profiles.read',readDesktopSshProfile);
function selectedSshBinding(profile){const owner=workflowContext.current(),task=owner?.taskId?taskRecords.read(owner.taskId):null;return task?taskWorkerSource(task)?.binding:owner?.taskId?null:globalSshBindingForProfile(profile,catalog.get('worker-binding','last-explicit'));}
handle('compute.profiles.save',async value=>{if(value?.kind!=='ssh')throw Error('compute_profile_invalid_request');const previous=value?.id?readDesktopSshProfile({id:value.id}):null,preference=previous?catalog.get('ssh-runtime-preference',previous.id):null,binding=selectedSshBinding(previous);const saved=await saveComputeProfileWithEnvironment({profiles:computeProfiles,terminal:sharedTerminal,resource:computeResource,sshService,managedResources,assertIdle:()=>{if(previous&&sharedTerminal.inUseProfileIds().includes(previous.id))assertLegacyWorkerIdle();}},value);if(previous&&saved.version!==previous.version){const carried=carrySshRuntimePreference(previous,saved,binding,preference);if(carried)catalog.put('ssh-runtime-preference',saved.id,carried);else catalog.remove('ssh-runtime-preference',saved.id);}resourceActivity.style(saved);emit('studio:event',{method:'studio/computeResourceChanged'});emit('studio:event',{method:'studio/managedActivity'});return saved;});
handle('compute.profiles.remove',value=>{
 readDesktopSshProfile({id:value?.id});
 if(managedResources?.snapshot().some(row=>row.profileId===value?.id))throw Error('compute_profile_in_use');
 if(sharedTerminal?.inUseProfileIds().includes(value?.id))throw Error('compute_profile_in_use');
 const removed=computeProfiles.remove(value);
 managedResources?.forgetProfile?.(removed.id);
 if(computeResource.clearProfile?.(removed.id))emit('studio:event',{method:'studio/computeResourceChanged'});
 return removed;
});
handle('compute.profiles.inventory',async value=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length)throw Error('Invalid WSL inventory request');return {distributions:await installedWslDistributions()};});
sharedTerminal=createSharedTerminal({worker,profiles:computeProfiles,encryption:safeStorage,catalog,current:()=>workflowContext.current(),currentView:()=>workflowContext.selectedOwner(),settings:()=>settings,getSelectedResource:()=>computeResource?.peek(),selectionRevision:()=>computeResource?.revision()??0,
 workspaceCommands:()=>workspaceTerminalAuthorization,
 workspaceConfinementPath:path.join(workerSource,'studio_worker','compute','workspace_confinement.py'),
 root:path.join(app.getPath('userData'),'shared-terminal'),runtimeRoot:terminalExecutionCache({profileRoot:app.getPath('userData'),home:app.getPath('home')}),
 dependencyRoot:app.isPackaged?path.join(process.resourcesPath,'agent-runtimes'):path.join(root,'.studio','agent-runtimes'),
 servicePath:app.isPackaged?path.join(process.resourcesPath,'terminal-service','broker.mjs'):path.join(here,'platform','terminal-service','broker.mjs'),nodeExecutable:process.execPath,
 sourceGuard:()=>assertSshSource(sshTaskSource(taskRecords,()=>workflowContext.current(),{}),worker)});
// Persisted references are observations, never authentication or Agent leases.
// Schema 1 remains readable; selecting a real new connection archives it in a
// versioned transition rather than discarding saved state on desktop startup.
computeResource=createComputeResourceBinding({catalog,profiles:computeProfiles,terminal:sharedTerminal,connections:sharedTerminal.connections,current:()=>workflowContext.selectedOwner(),serviceState:connectionId=>sshService?.peek(connectionId?{connectionId}:{})});
sshService=createSshService({worker,connections:sharedTerminal.connections,profiles:computeProfiles,resource:computeResource,registration:serviceRegistration,workspaceRootFor:profileId=>resourceWorkspace.resolveHostedResourceWorkspace(undefined,{profileId})?.root,workspaceFor:(ref,guard)=>resourceWorkspace.forService(ref,guard),registerWorkspace:(workspace,request)=>resourceWorkspace.registerWithWorker(workspace,request),source:workerSource,transportSource:sshTransportSource,preferredRuntimeId:(profile,workspace)=>{
 const binding=selectedSshBinding(profile);
 if(workspace?.serviceObservation?.root&&binding?.root!==workspace.serviceObservation.root)return undefined;
 return preferredSshRuntime(profile,binding,catalog.get('ssh-runtime-preference',profile.id));
},current:()=>workflowContext.current(),assertIdle:()=>{assertIdleAgent();agents.assertContextIdle();},publish:()=>{emit('studio:event',{method:'studio/sshServiceChanged',params:sshService?.peek()||{status:'disconnected'}});},onRuntimeUpdated:update=>updateDraftWorker(taskRecords,worker,update),remember:(identity,health)=>{catalog.put('worker-binding','last-explicit',{...identity,port:health.port,health,checkedAt:Date.now(),sourceIdentity:{runtimeId:health.runtimeId}});}});
conversationTerminals=createConversationTerminals({terminal:sharedTerminal,service:sshService,registration:serviceRegistration,
 resource:computeResource,current:()=>workflowContext.current(),conversationName:(provider,threadId)=>taskRecords.conversation(provider,threadId)?.name,idleMinutes:()=>settings.terminalIdleMinutes,
 busy:scope=>agents.isBusy(scope.provider,scope.threadId),
 serviceBusy:()=>agents.contextBusy(),
 publish:scope=>{
  emit('studio:event',{method:'studio/conversationTerminalChanged'});
  if(scope)void scientificTools(scope.provider).then(params=>{
   if(sshService.hasCurrentGrant(scope.provider,scope))emit('studio:event',{method:'studio/toolsStatus',provider:scope.provider,params});
  }).catch(()=>{});
 }});
const terminalIdleTimer=setInterval(()=>{
 void roadmapNotifications.sweep().catch(()=>{});
 void conversationTerminals.sweep().catch(()=>{});
 void managedResources?.sweep({idleMs:(settings.terminalIdleMinutes||60)*60000}).catch(()=>{});
},10000);terminalIdleTimer.unref();
const authoringAuthorization={
 begin(task){
  const service=sshService.prepareAuthoringGrant(task);
  const shell=conversationTerminals.prepareAuthoringGrant();return service||shell?{service,shell}:null;
 },
 commit(ticket,task){
  if(!ticket)return false;
  const authorized=ticket.service?sshService.completeAuthoringGrant(ticket.service,task):false;
  ticket.shell?.(ticket.service?authorized:true);return authorized;
 },
 abort(ticket){
  if(ticket){ticket.shell?.(false);if(ticket.service)sshService.abortAuthoringGrant(ticket.service);}
 },
};
worker.setResourceUseGuard?.(async(provider,scope,toolName)=>{
 if(scope?.sessionId)return !!resourceRouting.scopedWorkerConnection(scope);
 const selected=computeResource.peek(),terminalTool=['list_shared_terminals','read_shared_terminal','write_shared_terminal'].includes(toolName);
 if(selected?.kind==='ssh-connection'){
  if(scope?.provider!==provider||scope.checkCurrent?.()!==true)return false;
  let connection;try{connection=await sharedTerminal.connections.state({connectionId:selected.connectionId});}catch(error){if(!['ssh_control_timeout','ssh_control_unavailable'].includes(error?.message))sshService.connectionLost(selected.connectionId);return false;}
  if(JSON.stringify(selected)!==JSON.stringify(computeResource.peek())||scope.checkCurrent?.()!==true)return false;
  if(connection.status!=='authenticated'||connection.authentication!=='verified'){sshService.connectionLost(selected.connectionId);return false;}
  if(connection.connectionId!==selected.connectionId||connection.profileId!==selected.profileId||connection.profileVersion!==selected.profileVersion)return false;
  if(terminalTool)return sharedTerminal.hasCurrentGrant(provider)===true;
  const state=sshService.peek();return state.connectionId===selected.connectionId&&state.profileId===selected.profileId&&state.profileVersion===selected.profileVersion&&state.status==='connected'&&state.workflowReady===true&&sshService.hasCurrentGrant(provider,scope);
 }
 if(selected?.kind==='ssh-terminal'||worker.identity?.kind==='ssh')return selected?.kind==='ssh-terminal'&&terminalTool&&scope?.provider===provider&&sharedTerminal.hasCurrentGrant(provider,selected.sessionId)===true;
 return true;
});
const sshConnectionRoutes=registerSshConnectionRoutes({handle,connections:sharedTerminal.connections,
 onOpening:value=>managedResources?.noteLogin(value),
 onAuthenticated:(ref,loginRequestId)=>managedResources?.restoreHosted(ref,loginRequestId),
 onClosing:connectionId=>{managedResources?.revokeConnection({connectionId});conversationTerminals.releaseConnection(connectionId);workspaceTerminalAuthorization.revokeConnection(connectionId);sshService.connectionLost(connectionId);},
 onClosed:connectionId=>{managedResources?.confirmConnectionClosed?.(connectionId);sshService.connectionClosed(connectionId);if(computeResource.clearConnection?.(connectionId))emit('studio:event',{method:'studio/computeResourceChanged'});},
 onUnknown:connectionId=>{workspaceTerminalAuthorization.revokeConnection(connectionId);sshService.connectionLost(connectionId);},
 onChange:params=>{emit('studio:event',{method:'studio/sshConnectionChanged',params});emit('studio:event',{method:'studio/computeResourceChanged'});}});
handle('compute.sshService.registration',value=>{
 const registration=serviceRegistration.read(value);
 return {...registration,localProjectSkillsRoot:projectSkills.root};
});
handle('compute.sshService.check',value=>sshService.check(value));
async function connectSelectedSshService(value,useHosted=false){
 assertIdleAgent();agents.assertContextIdle();const result=await (useHosted?sshService.useHosted(value):sshService.connect(value));if(result.workflowReady)await managedResources?.refreshService({connectionId:value.connectionId,existingOnly:useHosted});
 if(result.status==='connected')emit('studio:event',{method:'studio/workerConnected',params:{sourceKind:'ssh'}});
 emit('studio:event',{method:'studio/computeResourceChanged',params:await computeResource.status({})});return result;
}
handle('compute.sshService.connect',value=>connectSelectedSshService(value));
handle('compute.sshService.reviewUpdate',value=>sshService.reviewUpdate(value));
handle('compute.sshService.status',value=>sshService.status(value));
handle('compute.sshService.scheduler',async value=>{const result=await sshService.scheduler(value);emit('studio:event',{method:'studio/sshSchedulerChanged',params:{profileId:result.id,version:result.version}});return result;});
handle('compute.sshService.disconnect',async value=>{conversationTerminals.serviceOwner(value.connectionId,'human');const result=await sshService.disconnect(value);emit('studio:event',{method:'studio/computeResourceChanged',params:await computeResource.status({})});return result;});
handle('compute.resource.status',async value=>{const result=await computeResource.status(value);return result.kind==='ssh-connection'&&result.authentication==='verified'?{...result,canAcquireConversationTerminal:conversationTerminals.canAcquire(agents.active)}:result;});
async function publishComputeResourceChange(before,result,preservedConnectionId){
 const after=computeResource.capture();
 if((result.selectionId??null)!==(after.selection?.selectionId??null))throw Error('compute_resource_selection_changed');
 if(before.revision!==after.revision||JSON.stringify(before.selection)!==JSON.stringify(after.selection)){
  if(before.selection?.connectionId)conversationTerminals.detachConnection(before.selection.connectionId);
  await sshService.resourceChanged(preservedConnectionId);
  computeResource.assertCurrent(after);
  for(const provider of ['codex','kimi','qwen','deepseek','compatible']){worker.revokeProvider(provider);terminalMcp?.revokeProvider(provider);}
 }
 emit('studio:event',{method:'studio/computeResourceChanged',params:result});
 const provider=agents.active;void scientificTools(provider).then(params=>emit('studio:event',{method:'studio/toolsStatus',provider,params})).catch(()=>{});return result;
}
async function changeComputeResource(method,value){
 assertLegacyWorkerIdle();const before=computeResource.capture(),result=await computeResource[method](value);
 return publishComputeResourceChange(before,result);
}
for(const method of ['activate','clear'])handle('compute.resource.'+method,value=>changeComputeResource(method,value));
handle('compute.managed.useForWorkflow',async value=>{
 const keys=['connectionId','profileId','profileVersion'];
 if(Object.keys(value).sort().join(',')!==keys.join(','))throw Error('managed_compute_invalid_request');
 const assertIdle=()=>{assertLegacyWorkerIdle();assertIdleAgent();agents.assertContextIdle();};
 const assertHosted=()=>{if(!managedResources?.snapshot().some(row=>row.kind==='ssh'&&keys.every(key=>row[key]===value[key])))throw Error('managed_compute_private_service_unavailable');};
 assertIdle();assertHosted();
 const before=computeResource.capture(),request={...value,requestId:randomUUID(),mode:'reuse'};
 if(before.selection?.kind==='ssh-connection'&&keys.every(key=>before.selection[key]===value[key])){
  const result=await connectSelectedSshService(request,true);
  computeResource.assertCurrent(before);
  return result;
 }
 const originalWorker=worker.connection,workerEpoch=worker.connectionEpoch,workerIntent=worker.bindingIntent;
 const activation=await computeResource.prepareConnectionActivation({kind:'ssh-connection',...value});
 const assertCurrent=()=>{
  activation.assertCurrent();
  if(worker.connection!==originalWorker||worker.connectionEpoch!==workerEpoch||worker.bindingIntent!==workerIntent)throw Error('ssh_service_context_changed');
 };
 let selected;
 const result=await sshService.useHosted(request,{assertCurrent,commit:beforeSave=>{
  assertCurrent();assertIdle();assertHosted();selected=activation.commit(beforeSave);
 }});
 if(!selected)return result;
 const guard=computeResource.capture();
 await publishComputeResourceChange(before,selected,value.connectionId);
 emit('studio:event',{method:'studio/workerConnected',params:{sourceKind:'ssh'}});
 await managedResources?.refreshService({connectionId:value.connectionId,existingOnly:true}).catch(()=>{});
 computeResource.assertCurrent(guard);
 return result;
});
const terminalTools=sharedTerminal.tools(),terminalToolNames=new Set(terminalTools.map(tool=>tool.name));
const computeInspection=createComputeResourceInspection({worker,resource:()=>computeResource,service:()=>sshService,connections:()=>sharedTerminal.connections});
const managedServices=createManagedComputeServices({connections:sharedTerminal.connections,registration:serviceRegistration,source:workerSource,transportSource:sshTransportSource});
const resourceWorkspace=createResourceWorkspace({activateMigration:managedServices.activateMigration,
 adoptMigratedWorkspace:async args=>{
  await managedWorkbench.resources.adoptMigratedWorkspace(args);
  await sshService.adoptMigratedWorkspace(args);
 },catalog,profiles:computeProfiles,connections:sharedTerminal.connections,
 resource:computeResource,worker,current:()=>workflowContext.current(),registration:serviceRegistration,
 emit:()=>emit('studio:event',{method:'studio/resourceWorkspaceChanged'})});
for(const method of ['read','preview','confirm','cancel','reviewMigration','migrate','migrationHistory'])handle('compute.resourceWorkspace.'+method,value=>resourceWorkspace[method](value));
handle('compute.resourceWorkspace.session',value=>resourceWorkspace.forSession(value));
 const developerCompute=developerComputeAccess({workspaceId:()=>settings.developerComputeWorkspaceId,mode:()=>agentApprovalMode(settings),preference:userPermissions.approvalPreference,
  userTurn:scope=>agents.turnOrigin(scope.provider,scope.threadId)==='human'&&agents.isBusy(scope.provider,scope.threadId)});
const workspaceTerminalAuthorization=createWorkspaceTerminalAuthorization({reviewSchedulerBilling:(...args)=>managedResources?.reviewSchedulerBilling(...args),workspace:resourceWorkspace,connections:sharedTerminal.connections,developerCompute,permissions:userPermissions,catalog,
 current:()=>{const selected=workflowContext.selectedOwner();return {...selected.context,revision:selected.revision+':'+computeResource.revision()};},
 emit:()=>emit('studio:event',{method:'studio/terminalApprovalChanged'})});
for(const method of ['pending','decide'])handle('compute.terminalApproval.'+method,value=>workspaceTerminalAuthorization[method](value));
const baseWorkspace=createBaseWorkspace({catalog,worker,resource:computeResource,service:sshService,current:()=>workflowContext.current(),emit:()=>emit('studio:event',{method:'studio/baseWorkspaceChanged'})});
handle('compute.workspace.setup',value=>{assertIdleAgent();return baseWorkspace.manual(value);});
worker.setLocalTools([...materials.tools(),...terminalTools,...computeInspection.tools()],(name,args,scope)=>name==='inspect_compute_resource'?computeInspection.call(name,args,scope):terminalToolNames.has(name)?sharedTerminal.callTool(name,args,scope):materials.call(name,args,scope));
const terminalHandoff=createTerminalHandoff({terminal:sharedTerminal,workflowContext,agents,records:taskRecords,resourceRouting,agentRpc:value=>agentRpc(value),assertIdle:assertIdleAgent,
 adoptDraft:(provider,id,threadId)=>chatAttachments.adopt(provider,id,threadId),
 beforeAgentHandoff:()=>{const selected=computeResource.peek();if(selected?.kind==='ssh-connection')return resourceWorkspace.assertHandoff(selected);}});
const connectionHandoff=createSshTerminalHandoff({terminalHandoff,terminal:sharedTerminal,service:()=>sshService,registration:serviceRegistration,resourceRouting,workflowContext,agents,records:taskRecords,agentRpc:value=>agentRpc(value)});
const serviceHandoff=createServiceHandoff({service:()=>sshService,workflowContext,agents,records:taskRecords,resourceRouting,agentRpc:value=>agentRpc(value),assertIdle:assertIdleAgent});
handle('compute.sshService.owner',async value=>{const result=await serviceHandoff.owner(value);conversationTerminals.serviceOwner(value.connectionId,value.owner);emit('studio:event',{method:'studio/computeResourceChanged'});const provider=workflowContext.current()?.provider||agents.active;if(provider)void scientificTools(provider).then(params=>emit('studio:event',{method:'studio/toolsStatus',provider,params})).catch(()=>{});return result;});
for(const method of ['list','open','read','input','resize','owner','close'])handle('sharedTerminal.'+method,async value=>{let result;
 if(method==='open'&&value?.kind==='local')throw Error('local_compute_retired');
 if(method==='list'){const list=await sharedTerminal.list(value);return {...list,sessions:list.sessions.filter(session=>session.kind==='ssh').map(conversationTerminals.describe)};}
 if(method==='owner'&&value.owner==='agent'&&computeResource.peek()?.kind==='ssh-connection'){
  assertIdleAgent();agents.assertContextIdle();providerId(value.provider||agents.active);
  if(Object.keys(value).some(key=>!['sessionId','ownerEpoch','owner','provider'].includes(key)))throw Error('terminal_invalid_request');
  const selected=computeResource.capture(),contextBefore=workflowContext.revision();
  await resourceWorkspace.assertHandoff(selected.selection,()=>{computeResource.assertCurrent(selected);if(contextBefore!==workflowContext.revision())throw Error('terminal_context_changed');});
  result=await conversationTerminals.arm(value,value.provider||agents.active);
  const context=workflowContext.current();
  if(context?.threadId&&result.currentConversation)await workflowContext.synchronize(context,(provider,scope)=>agents.selectContext(provider,scope));
 }else{
  result=await (['owner','close'].includes(method)?connectionHandoff:sharedTerminal)[method](value);
  if(method==='close'||method==='owner'&&value.owner==='human')conversationTerminals.releaseShell(value.sessionId);
 }
 if(['owner','close'].includes(method)){emit('studio:event',{method:'studio/computeResourceChanged'});const provider=workflowContext.current()?.provider||agents.active;if(provider)void scientificTools(provider).then(params=>emit('studio:event',{method:'studio/toolsStatus',provider,params})).catch(()=>{});}return result;});

registerTaskStage({handle,records:taskRecords,worker,current:()=>workflowContext.current(),assertHuman:event=>{if(shuttingDown||!window||window.isDestroyed()||event.sender.isDestroyed())return false;trusted(event);return true;}});
localReview=registerCalculationReview({handle,records:taskRecords,worker,current:()=>workflowContext.current(),
 assertHuman:event=>{if(shuttingDown||!window||window.isDestroyed()||event.sender.isDestroyed())return false;trusted(event);return true;},
 receiptStore:{get:id=>catalog.get('local-input-review',id),put:(id,value)=>catalog.put('local-input-review',id,value)},
 consumerReceiptStore:{get:id=>catalog.get('local-consumer-input-review',id),put:(id,value)=>catalog.put('local-consumer-input-review',id,value)},
 targetReceiptStore:{get:id=>catalog.get('local-consumer-target-review',id),put:(id,value)=>catalog.put('local-consumer-target-review',id,value)},
 confirmTarget:async(scope,event)=>{trusted(event);const result=await dialog.showMessageBox(window,consumerReviewDialog(scope,settings.language));trusted(event);return result.response===1;},
 confirm:async(scope,event)=>{trusted(event);const result=await dialog.showMessageBox(window,(scope.kind==='consumer-science-native-scope-v1'?consumerReviewDialog(scope,settings.language):localReviewDialog(scope,settings.language)));trusted(event);return result.response===1;}
});

privateAccess=createPrivateCvAccess({records:taskRecords,worker,activeTasks:activeAuthoringTasks});
const chatEvidence=createChatEvidence({catalog,records:taskRecords,worker,selected:()=>workflowContext.selectedOwner(),attachments:chatAttachments,localReview,privateAccess,emit:event=>emit('studio:event',event)});
for(const method of ['stage','compare','remember'])handle('chat.evidence.'+method,chatEvidence[method]);
worker.setAuthoringGuard(composeToolGuards(privateAccess,compositionToolGuard(taskRecords,activeAuthoringTasks)));
worker.setProjectSkills(projectSkills);
const runToolScope=(scope,run)=>agents.runForScope(scope,()=>workflowContext.runForScope(scope,run));
worker.setToolScope(runToolScope);
managedWorkbench=createManagedWorkbench({managedServices,catalog,profiles:computeProfiles,registration:serviceRegistration,terminal:sharedTerminal,projectSkills,resourceActivity,roadmapController:roadmapExecutions,
 english:()=>settings.language==='en',
 resourceChoiceTitle:()=>settings.language==='en'?'Choose a compute resource for this task':'选择本次操作的计算资源',
 resourceWorkspace,terminalAuthorization:workspaceTerminalAuthorization,developerCompute,
 onConnectionLost:connectionId=>{workspaceTerminalAuthorization.revokeConnection(connectionId);sshService.connectionLost(connectionId);},
 onConnectionReplaced:(previous,next)=>{
  if(computeResource.replaceHostedConnection(previous,next))emit('studio:event',{method:'studio/computeResourceChanged'});
 },
 getPresetOverlay:()=>presetOverlay().activePayload(),
 hostedServiceReplaced:value=>{if(sshService.hostedServiceReplaced(value))emit('studio:event',{method:'studio/computeResourceChanged'});},
 projectAccess:projectTerminalAccess,records:taskRecords,workflow:workflowContext,agents,privateAccess,workerSource,sshTransportSource,handle,
 worker,conversationTerminals,closeSsh:sshConnectionRoutes.closeExact,assertConnectionIdle:target=>{
  if(!target||computeResource.peek()?.connectionId===target.connectionId||worker.identity?.connectionId===target.connectionId)assertLegacyWorkerIdle();
  if(target&&computeResource.peek()?.connectionId===target.connectionId){
   const scope=workflowContext.current();
   if(scope?.threadId&&agents.isBusy(scope.provider,scope.threadId))throw Error('managed_compute_channel_busy');
  }
 },
 notify:()=>emit('studio:event',{method:'studio/managedActivity'}),dispatch:(...args)=>agentRequests(...args),
 announce:notice=>{
  if(shuttingDown||!window||window.isFocused()&&window.isVisible()||!Notification.isSupported())return;
  const en=settings.language==='en';
  const alert=new Notification({title:en?'AIMatterLab · Monitoring limit reached':'AIMatterLab · 巡检已达上限',
   body:notice.resourceName+' · '+(notice.jobId||notice.runId)+'\n'+(en?'Follow the original job in Run records.':'作业尚无终态回执，请在运行记录中自行关注。')});
  attentionBalloons.add(alert);
  alert.once('click',()=>{focusExistingWindow();emit('studio:event',{method:'studio/openManagedAttention',params:{id:notice.id,sourceId:notice.sourceId,scheduleId:notice.scheduleId}});attentionBalloons.delete(alert);});
  alert.once('close',()=>attentionBalloons.delete(alert));alert.once('failed',()=>attentionBalloons.delete(alert));
  try{alert.show();}catch{attentionBalloons.delete(alert);}
 }});
managedResources=managedWorkbench.resources;managedSchedules=managedWorkbench.schedules;
try{computeResource.clearLegacyTerminal?.();}catch{}
void managedResources.restorePublished();
const resourceToolSetups=createResourceToolController({
 resources:managedResources,workspaces:resourceWorkspace,skills:projectSkills,developerCompute,permissions:userPermissions,current:()=>workflowContext.revision(),
 currentConversation:()=>workflowContext.selectedOwner().context,
 currentScienceConversation:()=>{
  const scope=workflowContext.selectedOwner().context;if(!scope?.taskId)return scope;
  const task=taskRecords.read(scope.taskId),source=taskWorkerSource(task);
  return {...scope,projectId:task.deployment?.prepared?.projectId||task.deployment?.config?.projectId||scope.projectId,scienceSource:source};
 },
 approveDesktopPaidQueue:(scope,review)=>approveWorkflowPaidQueue({provider:scope.provider,threadId:scope.threadId,id:scope.taskId,name:review.software||'科学工具最小测试'},review),
 requestApproval:(scope,operation,details,options)=>{
  const en=settings.language==='en';
  const message=operation==='discover'?(en?'Inspect scripts in this directory on the selected resource?':'允许查看所选计算资源上这个目录里的脚本？'):
   operation==='paid'?(en?'Authorize the displayed paid allocation for this tool setup?':'批准此工具配置使用所示付费队列和资源额度？'):
   operation==='start'?(en?'Start the minimal queue test for this tool configuration?':'确认这份工具配置并启动最小队列测试？'):
   (en?'Save this tool setup as a draft for review?':'允许保存这份工具配置草稿供复核？');
  return agents.requestOperationApproval(scope,{message,details},options);
 },
 resolveSelectedDefinition:(ref,scope)=>scientificSkills.selectedManaged.resolveDefinition(ref,scope),
 emit:params=>emit('studio:event',{method:'studio/resourceToolSetupChanged',params}),
 chooseFile:async (event,kind)=>{
  trusted(event);
  const options={properties:['openFile']};
  if(kind==='manual')options.filters=[{name:settings.language==='en'?'Text and Markdown manuals':'文本和 Markdown 手册',extensions:['md','txt','rst','html']},{name:settings.language==='en'?'All files':'所有文件',extensions:['*']}];
  const result=await dialog.showOpenDialog(window,options);trusted(event);
  return result.canceled?null:result.filePaths[0];
 },
 confirm:async(row,resource,workspace,event)=>{
  trusted(event);
  const en=settings.language==='en',source=row.manifest.source,target=row.target;
  const reviewedSource=source.kind==='installed'?source.executable:[source.url,source.sha256||source.commit,source.executable].filter(Boolean).join('\n');
  const scope=[
   resource.name+' / '+workspace.account+' · '+workspace.hostIdentity.hostname,workspace.root,
   row.manifest.name+' '+row.manifest.version,row.install_root,reviewedSource,
    ...row.magus_trainer?['GPUMD nep · 1 GPU',row.magus_trainer.path,'SHA-256: '+row.magus_trainer.sha256]:[],
   ...row.onboarding?[row.onboarding.package_id+' @ '+row.onboarding.package_version,
     row.onboarding.function_id+' / '+row.onboarding.reference_test_case_id]:[],
   [target.cluster_id,target.environment_id,target.scheduler,target.queue].join(' / '),
   ...row.paid_review?[...billingSummary(row.paid_review,settings.language),row.paid_review.conditions].filter(Boolean):[],
   ...row.manifest.build?[(en?'Build limit ':'构建时限 ')+row.manifest.build.max_seconds+(en?' seconds':' 秒'),
     JSON.stringify(row.manifest.build.steps).slice(0,3200)]:[],
   (en?'Minimal test limit ':'最小测试时限 ')+row.manifest.test.max_seconds+(en?' seconds':' 秒'),
   JSON.stringify(row.manifest.argv).slice(0,3200)
  ].join('\n');
  const decision=await dialog.showMessageBox(window,{type:'question',title:en?'Configure resource tool':'配置资源工具',
   message:en?'Confirm the selected source and queue test':'确认工具来源和队列测试',detail:scope,
   buttons:en?['Cancel','Configure and test']:['取消','配置并测试'],defaultId:1,cancelId:0,noLink:true});
  trusted(event);return decision.response===1;
 }
});
projectSkills.resolveResource=resourceToolSetups.resolveSkills;
registerResourceToolRoutes(handle,resourceToolSetups.controller);
const desktopFiles=createDesktopFileTools({workspace:()=>settings.cwd,distribution:()=>settings.distribution,catalog,preferences:userPermissions.approvalPreference,
 protectedRoots:()=>[app.getPath('userData'),path.join(root,'.studio'),path.join(root,'.git')],
 readOnlyRoots:()=>app.isPackaged?[path.dirname(process.execPath)]:
  ['desktop','backend','agent','contracts','frontend','scripts','installation','node_modules','build','dist','package.json','pnpm-lock.yaml','vite.config.ts','index.html'].map(part=>path.join(root,part)),
 requestApproval:(scope,details,options)=>agents.requestOperationApproval(scope,{
  message:details.operation==='write'?(settings.language==='en'?'Write these contents to the selected file?':'将这些内容写入所示文件？'):
   (settings.language==='en'?'Run this command in the workspace sandbox?':'在工作区沙箱运行所示程序和参数？'),details},options)});
async function executeSubagentBridgeTurn({bridge,startThread,buildTurnParams,signal}){
 const deltas=new Map(),completed=new Map();
 let settled=false,threadId=null,turnId=null;
 const collectedText=()=>{
  const parts=[...completed.values()].map(s=>s.trim()).filter(Boolean);
  if(parts.length)return parts.join('\n\n');
  return [...deltas.values()].join('').trim();
 };
 const {promise,resolve,reject}=Promise.withResolvers();
 const cleanup=()=>{
  bridge.off?.('event',onEvent);
  signal?.removeEventListener('abort',onAbort);
 };
 const finish=(fn,value)=>{
  if(settled)return;settled=true;cleanup();fn(value);
 };
 const onAbort=()=>{
  if(threadId)bridge.request('turn/interrupt',{threadId,...turnId?{turnId}:{}}).catch(()=>{});
  finish(reject,signal?.reason instanceof Error?signal.reason:Error('subagent_aborted'));
 };
 const onEvent=event=>{
  const p=event?.params||{};
  if(p.threadId&&threadId&&p.threadId!==threadId)return;
  if(event.method==='item/agentMessage/delta'&&typeof p.delta==='string'&&p.itemId){
   deltas.set(p.itemId,(deltas.get(p.itemId)||'')+p.delta);
  }else if(event.method==='item/completed'&&p.item?.type==='agentMessage'&&typeof p.item.text==='string'){
   completed.set(p.item.id||String(completed.size),p.item.text);
  }else if(event.method==='turn/completed'){
   if(turnId&&p.turn?.id&&p.turn.id!==turnId)return;
   const status=p.turn?.status;
   if(status==='failed'||status==='cancelled'||status==='canceled'){
    finish(reject,Error(p.turn?.error?.message||'subagent_'+status));
   }else{
    finish(resolve,collectedText());
   }
  }else if(event.method==='studio/codexDisconnected'){
   finish(reject,Error(p.message||p.reason||'subagent_disconnected'));
  }
 };
 if(signal?.aborted)throw (signal.reason instanceof Error?signal.reason:Error('subagent_aborted'));
 bridge.on('event',onEvent);
 signal?.addEventListener('abort',onAbort,{once:true});
 try{
  const started=await startThread();
  threadId=started?.thread?.id||started?.id||null;
  if(!threadId)throw Error('Subagent did not create a thread');
  if(signal?.aborted)throw (signal.reason instanceof Error?signal.reason:Error('subagent_aborted'));
  const turn=await bridge.request('turn/start',buildTurnParams(threadId),undefined,{});
  turnId=turn?.turn?.id||null;
  return await promise;
 }catch(error){
  finish(reject,error);
  return await promise;
 }
}
const DEFINITION_ONLY_SUBAGENT_TOOLS=Object.freeze([
 'read_custom_cv','inspect_environment_api','search_software_docs','read_software_docs',
 'scientific_skill_catalog','read_scientific_skill','lookup_user_interface_guide',
]);
const subagentGateway=createSubagentGateway({
 maxConcurrent:4,
 timeoutMs:150000,
 runSubagent:async({task,role,context,scope,signal})=>{
  if(!terminalMcp)throw Error('Subagent MCP runtime is unavailable');
  const boundTask=scope.taskId?taskRecords.read(scope.taskId):taskRecords.bound(scope.provider,scope.threadId);
  let definitionOnly=scope.definitionOnly===true;
  if(!definitionOnly&&boundTask?.customCv?.id){
   try{definitionOnly=(await privateAccess.assertTask(boundTask,scope.provider)).definitionOnly;}catch{definitionOnly=true;}
  }
  const allowlist=definitionOnly?DEFINITION_ONLY_SUBAGENT_TOOLS:subagentReadOnlyTools;
  const lease=terminalMcp.mintSubagentScope(scope,{allowlist});
  const subagentInstructions='You are an isolated read-only AIMatterLab subagent. Only inspect files, logs, documentation, skills, environments, or statuses using your permitted read-only tools. Never attempt writes, mutations, command execution, approvals, or recursive delegation. Provide a concise, evidence-backed summary.';
  const promptText=`[Role: ${role}]\nTask: ${task}${context?'\n\nContext:\n'+context:''}`;
  let bridge=null;
  try{
   if(scope.provider==='codex'){
    bridge=createCodex();
    await bridge.start(settings.codexPath,lease.connection,agentConfig(settings.agent||{}));
    const summary=await executeSubagentBridgeTurn({
     bridge,signal,
     startThread:()=>bridge.request('thread/start',{cwd:settings.cwd,approvalPolicy:'never',sandbox:'read-only',ephemeral:true,developerInstructions:subagentInstructions},undefined,{}),
     buildTurnParams:threadId=>({threadId,input:[{type:'text',text:promptText}],approvalPolicy:'never'}),
    });
    return {status:'completed',provider:scope.provider,role,summary:summary.slice(0,16000)};
   }
   if(scope.provider==='kimi'){
    const executable=await cliRuntimes.resolve('kimi');
    const kimiHome=path.join(app.getPath('userData'),'agents','kimi'),kimiCwd=path.join(kimiHome,'workspace');
    fs.mkdirSync(kimiCwd,{recursive:true});
    const profile={cwd:kimiCwd,home:kimiHome,instructions:subagentInstructions,args:['acp'],env:{KIMI_CODE_HOME:kimiHome,KIMI_API_KEY:'',KIMI_BASE_URL:''}};
    bridge=new AcpBridge('kimi',{host:providerRuntime});
    await bridge.start(executable,profile,lease.connection);
    const parentKimi=agents.bridge('kimi',scope.threadId);
    const parentModel=parentKimi?.current?parentKimi?.session(parentKimi.current)?.models?.currentModelId:undefined;
    const summary=await executeSubagentBridgeTurn({
     bridge,signal,
     startThread:()=>bridge.request('thread/start',{...parentModel?{model:parentModel}:{}},undefined,{}),
     buildTurnParams:threadId=>({threadId,input:[{type:'text',text:promptText}]}),
    });
    return {status:'completed',provider:scope.provider,role,summary:summary.slice(0,16000)};
   }
   if(['deepseek','qwen','compatible'].includes(scope.provider)){
    const emptyCatalog={get:()=>null,put:()=>{},list:()=>[],keys:()=>[]};
    const parentBridge=agents.bridge(scope.provider,scope.threadId);
    bridge=agents.createApiBridge(scope.provider,{
     worker:()=>lease.connection,
     instructions:subagentInstructions,
     catalog:emptyCatalog,
     sessionProfileId:'subagent-'+randomUUID(),
     subagentMode:true,
     disableSubagents:true,
     interactiveQuestions:false,
    });
    await bridge.start();
    const model=parentBridge?.model;
    const summary=await executeSubagentBridgeTurn({
     bridge,signal,
     startThread:()=>bridge.request('thread/start',{...model?{model}:{}},undefined,{}),
     buildTurnParams:threadId=>({threadId,input:[{type:'text',text:promptText}],...model?{model}:{}}),
    });
    return {status:'completed',provider:scope.provider,role,summary:summary.slice(0,16000)};
   }
   throw Error('Unsupported subagent provider: '+scope.provider);
  }finally{
   try{bridge?.close();}catch{}
   lease.revoke();
  }
 },
});
const desktopAgentTools={
 tools:()=>[...managedWorkbench.desktopTools.tools(),...resourceToolSetups.tools(),...frontendFsmTools.tools(),...desktopFiles.tools(),...presetOverlayTools.tools(),...subagentGateway.tools(),...diagnosticTools,conversationTitleTool],
 owns:name=>name===conversationTitleTool.name||managedWorkbench.desktopTools.owns(name)||resourceToolSetups.owns(name)||frontendFsmTools.owns(name)||desktopFiles.owns(name)||presetOverlayTools.owns(name)||subagentGateway.owns(name)||name===diagnosticAttachmentToolNames.read,
 call:(name,args,scope,options)=>{
  if(name===conversationTitleTool.name)return titleReviews.propose(args,scope);
  if(name===diagnosticAttachmentToolNames.read)return diagnosticStore.read(args,scope);
  if(subagentGateway.owns(name))return subagentGateway.call(name,args,scope,options);
  if(presetOverlayTools.owns(name))return presetOverlayTools.call(name,args,scope,options);
  if(desktopFiles.owns(name))return desktopFiles.call(name,args,scope,options);
  if(frontendFsmTools.owns(name))return frontendFsmTools.call(name,args,scope,options);
  return resourceToolSetups.owns(name)?resourceToolSetups.call(name,args,scope,options):managedWorkbench.desktopTools.call(name,args,scope,options);
 },
};
const conversationDraft=createConversationDraftTool({records:taskRecords,assertScope:scope=>workflowContext.assertScope(scope),workflowDraftTurn:scope=>agents.workflowDraftTurn(scope),scopeCurrent:scope=>workflowContext.sessionScopeCurrent(scope),onFirstSave:managedWorkbench.roadmapFirstSave});
terminalMcp=new TerminalMcp({terminal:sharedTerminal,projectSkills,scientificSkills,publicDocs:{definitions:softwareDocDefinitions,call:softwareDocs},userInterfaceGuide,guard:()=>worker.authoringGuard,desktopTools:desktopAgentTools,
 workerTools:workerToolBridge({connection:scope=>resourceRouting.scopedWorkerConnection(scope),
  conversationDraft}),runScope:runToolScope,captureScope:scope=>agents.captureToolScope(scope)});
await terminalMcp.start();
customCv=createTaskCustomCv({records:taskRecords,worker,getProvider:()=>agents.active||settings.agentProvider||'codex',getActiveTaskId:provider=>activeAuthoringTasks.get(provider),assertProvider:context=>{workflowContext.assertScope(context);return providerId(context.provider);},assertHuman:event=>{trusted(event);return true;},access:()=>true,
 validateRuntimeReceipt:async(runtime,context)=>{const current=await worker.request('POST','/api/runtime-guide',{environment_id:context.args.environment_id,engine:'pygas.build'});return current.status==='observed'&&runtime.status==='observed'&&current.receipt===runtime.receipt_sha256;},
 confirmNumericScope:async({scope,task,structure},event)=>{
  trusted(event);const result=await dialog.showMessageBox(window,customCvNumericDialog({language:settings.language,scope,task,structure}));trusted(event);return result.response===1;
 },bindComposition:(records,id,result)=>bindComposition(records,id,result,undefined,'human')
});
for(const action of ['read','saveSpec','approveFormula','approveCode','sharing','validate','status','attach','reuse'])handle('customCv.'+action,(value,event)=>customCv.dispatch(action,value,event));
handle('task.pygas.importAsset',(value,event)=>{trusted(event);return importTaskAsset({records:taskRecords,worker,getProvider:()=>agents.active||'codex',assertHuman:()=>{if(shuttingDown||!window||window.isDestroyed()||event.sender.isDestroyed())return false;trusted(event);return true;},protectedRoots:[app.getPath('userData')],chooseFile:async()=>{const result=await dialog.showOpenDialog(window,referenceImportDialog(settings.language));return result.canceled?null:result.filePaths[0];}},value);});
const chatActivity=createChatActivity({
 catalog,exists:(provider,threadId)=>!!taskRecords.conversation(provider,threadId),
 terminalApproval:()=>workspaceTerminalAuthorization.activity(),
 publish:()=>emit('studio:event',{method:'studio/conversationActivityChanged'}),
});
const conversationHistory=registerConversationHistory({
 handle,catalog,records:taskRecords,agents,createCodex:()=>createCodex(),restoreTitle:(provider,thread)=>titleReviews.restore(provider,thread),
});
agents.on('event',event=>{
 conversationHistory.observe(event);
 const threadId=event.params?.threadId;
 if(threadId){conversationTerminals.touch(event.provider,threadId);managedResources?.touch(event.provider,threadId);}
 if(event.method==='thread/started'&&event.provider==='codex'&&event.params?.thread&&!taskRecords.deleted('codex',event.params.thread.id))catalog.put('thread',event.params.thread.id,event.params.thread);
 taskRecords.event(event);titleReviews.event(event);emit('studio:event',event);chatActivity.event(event);
 if(threadId&&event.method==='turn/completed')setImmediate(()=>conversationTerminals.finishDeferredService(event.provider,threadId));
});
registerWorkspaceTaskRoutes({
 records:taskRecords,catalog,worker,workflowContext,agents,handle,assertIdle:assertIdleAgent,authoringAuthorization,groups:toolGroups,packages:toolPackages,
 getSettings:()=>settings,getLocalReview:()=>localReview,approvePaidQueue:authorizeWorkflowBilling,emit,
 getPresetOverlay:()=>presetOverlay().activePayload(),selectedResource:()=>computeResource.peek(),
 assertNativeParameterEvidence:(provider,source)=>privateAccess.assertEvidence(provider,source),
 chooseFile:async()=>{const value=await dialog.showOpenDialog(window,{properties:['openFile']});return value.canceled?null:value.filePaths[0];},
});
handle('conversation.delete',({id})=>{const prior=catalog.get('conversation',id);if(prior&&(agents.isBusy(prior.provider,prior.threadId)||followUpQueue?.isBusy?.(prior.provider,prior.threadId)))throw Error('Stop this conversation before deleting it');
 const result=taskRecords.remove(id);const clearedForeground=workflowContext.forget(result.provider,result.threadId);chatAttachments.removeThread(result.provider,result.threadId);chatEvidence.remove(result.provider,result.threadId);conversationHistory.forget(id);chatActivity.forget(result.provider,result.threadId);titleReviews.forget(id);conversationTerminals.forget(result.provider,result.threadId);managedResources?.forget?.(result.provider,result.threadId);workspaceTerminalAuthorization.forget(result.provider,result.threadId);resourceToolSetups.forget(result.provider,result.threadId);resourceActivity.forget(result.provider,result.threadId);userPermissions.clear(result);agents.forget(result.provider,result.threadId);scientificSkills.context.forget(result.id);if(clearedForeground){sharedTerminal?.reconcileContext?.();sshService?.reconcileContext?.();emit('studio:event',{method:'studio/conversationTerminalChanged'});emit('studio:event',{method:'studio/computeResourceChanged'});}return result;});
handle('conversation.list',()=>taskRecords.conversations());
function conversationApprovalOwner(value,keys){
 const selected=workflowContext.selectedOwner().context;
 if(Object.keys(value).sort().join(',')!==keys||!value.threadId||value.provider!==selected?.provider||value.threadId!==selected?.threadId)
  throw Error('Select the conversation that owns these approvals.');
 return selected;
}
handle('conversation.setPlanning',value=>{
 const owner=workflowContext.selectedOwner().context;
 if(!value||Object.keys(value).sort().join(',')!=='enabled,provider,threadId'||typeof value.enabled!=='boolean'||
    typeof value.threadId!=='string'||!value.threadId||value.threadId!==owner?.threadId||value.provider!==owner.provider)
  throw Error('Select the conversation whose workflow generation setting you want to change.');
 return taskRecords.setConversationPlanning(value);
});
handle('conversation.approvals',value=>userPermissions.list(conversationApprovalOwner(value,'provider,threadId')));
function effectiveApproval(scope){
 const preference=userPermissions.approvalPreference(scope)??settings;
 return {agentApprovalMode:agentApprovalMode(preference),developerComputeWorkspaceId:preference.developerComputeWorkspaceId??null};
}
handle('conversation.approvalMode.read',value=>effectiveApproval(conversationApprovalOwner(value,'provider,threadId')));
handle('conversation.approvalMode.save',value=>{
 const scope=conversationApprovalOwner(value,'agentApprovalMode,developerComputeWorkspaceId,provider,threadId');
 const {agentApprovalMode:mode,developerComputeWorkspaceId:id}=value;
 if(!['manual','auto','full'].includes(mode)||(mode==='full'?!/^[a-f0-9]{64}$/.test(id):id!==null))throw Error('Invalid conversation approval setting');
 developerCompute.verifyChange(null,id,managedResources.snapshot());
 const previous=effectiveApproval(scope);
 userPermissions.saveApprovalPreference(scope,{agentApprovalMode:mode,developerComputeWorkspaceId:id});
 if(previous.developerComputeWorkspaceId!==id)managedResources.endDeveloperAccess(previous.developerComputeWorkspaceId,
  owner=>owner.provider===scope.provider&&owner.threadId===scope.threadId);
 workspaceTerminalAuthorization.revalidatePending();
 return effectiveApproval(scope);
});
handle('conversation.revokeApproval',value=>{
 const scope=conversationApprovalOwner(value,'id,provider,threadId');
 if(typeof value.id!=='string'||value.id.length>100)throw Error('Invalid approval identity');
 userPermissions.revoke(scope,value.id);
 return userPermissions.list(scope);
});
handle('conversation.activity.list',value=>{if(Object.keys(value).length)throw Error('Invalid conversation activity request');return chatActivity.snapshot();});
handle('conversation.activity.markRead',value=>chatActivity.markRead(value));
handle('conversation.remember',value=>taskRecords.remember(value));
handle('conversation.groups',()=>taskRecords.groups());
handle('conversation.createGroup',value=>taskRecords.createGroup(value));
handle('conversation.deleteGroup',value=>taskRecords.deleteGroup(value));
handle('conversation.organize',value=>taskRecords.organize(value));
handle('conversation.rename',value=>{if(!value||Object.keys(value).sort().join(',')!=='id,name')throw Error('Invalid typed conversation name');return taskRecords.rename(value);});
handle('conversation.select',async value=>{const result=await selectConversation({catalog,records:taskRecords,workflowContext,agents,conversationTerminals,assertIdle:assertIdleAgent},value);emit('studio:event',{method:'studio/conversationTerminalChanged'});return result;});
const conversationFiles=createConversationWorkspace({records:taskRecords,catalog,worker,getSettings:()=>settings,selected:()=>workflowContext.selectedOwner(),
 onPrepared:(scope,sourceId,run)=>{
  const source=managedResources.listSources().find(item=>item.id===sourceId);
  resourceActivity.recordRun({scope,sourceId,resourceId:source?source.kind+':'+source.profileId:null,kind:'run',runId:run.id,
   workerProjectId:run.project_id,operation:'prepare',observationStartedAt:resourceActivity.nextObservationStartedAt(),
   observation:{id:run.id,kind:'run',status:run.status}});
  emit('studio:event',{method:'studio/managedActivity'});
 }});
handle('conversation.workspace.ensure',conversationFiles.ensure);
handle('conversation.run.prepare',conversationFiles.prepare);
handle('ssh.existing',()=>existingConnections(app.getPath('home'),{documents:app.getPath('documents'),includeXshellPicker:true}));
handle('ssh.import',({ref})=>existingProfile(app.getPath('home'),ref,{documents:app.getPath('documents'),selectXshellSession:async()=>{
  const response=await dialog.showOpenDialog(window,{properties:['openFile'],filters:[{name:'Xshell session',extensions:['xsh']}]});
  return response.canceled?null:response.filePaths[0];
}}));
const chooseClusterDestination=name=>dialog.showSaveDialog(window,{defaultPath:name});
handle('cluster.download',async value=>{
 const {expected_sha256,...request}=clusterDownloadRequest(value);
 const connection=worker.connection,epoch=worker.connectionEpoch;
 const check=()=>{if(worker.connection!==connection||worker.connectionEpoch!==epoch)throw Error('文件来源已变化，请重新预览。');};
 const read=async offset=>{check();const reply=await worker.request('POST','/api/cluster/browse',{...request,offset});check();return reply;};
 return downloadClusterFile({...request,expected_sha256},read,chooseClusterDestination,check);
});
function conversationClusterFile(value){
 const {conversationId,expected_sha256,...request}=conversationClusterFileRequest(value);
 const selected=workflowContext.selectedOwner(),scope=selected.context;
 if(!scope?.threadId||conversationId!==scope.provider+':'+scope.threadId)throw Error('请选择浏览此资源的原会话。');
 const connection=worker.connection,epoch=worker.connectionEpoch;
 const check=()=>{
  const current=workflowContext.selectedOwner();
  if(!connection||worker.connection!==connection||worker.connectionEpoch!==epoch||current.revision!==selected.revision||
    current.context?.projectId!==scope.projectId||taskRecords.deleted(scope.provider,scope.threadId))throw Error('文件来源或会话已变化，请重新预览。');
 };
 check();
 if(connection.health?.conversation_cluster_files_schema!==1)throw Error('此作业服务尚不支持按会话读取中转集群目录。请更新原服务，或使用该资源已授权的 SSH 通道。');
 const skill=async()=>{
  check();
  const reply=await worker.request('POST','/api/desktop/cluster-files/skill',{cluster_id:request.cluster_id,profile_version:request.profile_version,project_id:scope.projectId??null});
  check();return reply;
 };
 const read=async offset=>{
  check();
  const reply=await worker.request('POST','/api/desktop/cluster-files/browse',{...request,project_id:scope.projectId??null,offset});
  check();return reply;
 };
 return {request:{...request,expected_sha256},check,read,skill};
}
handle('conversation.clusterFiles.skill',value=>{
 if(!value||Object.keys(value).sort().join(',')!=='cluster_id,conversationId,profile_version')throw Error('Invalid conversation cluster skill request');
 return conversationClusterFile(value).skill();
});
handle('conversation.clusterFiles.browse',value=>conversationClusterFile(value).read(0));
handle('conversation.clusterFiles.download',value=>{
 const {request,read,check}=conversationClusterFile(value);
 return downloadClusterFile(request,read,chooseClusterDestination,check);
});
handle('agent.bindProject',({projectId,provider})=>{providerId(provider);if(typeof projectId!=='string'||!projectId||projectId.length>100)throw Error('Select a project');settings=catalog.put('settings','main',{...settings,projectAgents:{...settings.projectAgents,[projectId]:provider}});return {projectId,provider};});
handle('state',() => ({ settings, threads:catalog.list('thread'), ssh:catalog.list('ssh'), setupGuide:verifying?null:setupGuide.info() }));
handle('onboarding.progress',request=>setupGuide.progress(request));
handle('onboarding.openDirectory',request=>setupGuide.open(request));
ipcMain.handle('studio:onboarding.resetPreferences',(event,request={})=>{
 trusted(event);
 if(shuttingDown)throw Error('Workspace is closing');
 const result=setupGuide.resetPreferences(request,settings,{...defaults,language:firstUseLanguage()});
 settings=result.settings;
 workbenchTray?.menu();
 return result;
});
handle('diagnostics.performance',value=>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid performance observation');
 if(Object.keys(value).length===0)return performanceTimeline.snapshot();
 if(Object.keys(value).join(',')!=='phase'||!['renderer-interactive','workspace-observed'].includes(value.phase))throw Error('Invalid renderer performance phase');
 return performanceTimeline.mark(value.phase);
});
handle('settings',data=>{
 const next=normalizeSettings(settings,data);
  const previousApprovalMode=agentApprovalMode(settings),nextApprovalMode=agentApprovalMode(next);
  const previousDeveloperWorkspace=previousApprovalMode==='full'?settings.developerComputeWorkspaceId??null:null;
  const nextDeveloperWorkspace=nextApprovalMode==='full'?next.developerComputeWorkspaceId??null:null;
 if(previousDeveloperWorkspace!==nextDeveloperWorkspace)developerCompute.verifyChange(previousDeveloperWorkspace,nextDeveloperWorkspace,managedResources.snapshot());
 next.userCacheDirectory=projectSkills.prepareRoot(next.userCacheDirectory||defaultUserCacheDirectory);
 if(projectSkills.root!==next.userCacheDirectory)rememberSkillCache();
 settings=catalog.put('settings','main',next);workbenchTray?.menu();
  if(previousApprovalMode!==nextApprovalMode||previousDeveloperWorkspace!==nextDeveloperWorkspace){
   developerCompute.changed(previousDeveloperWorkspace,nextDeveloperWorkspace,{modeChanged:previousApprovalMode!==nextApprovalMode});
   workspaceTerminalAuthorization.revalidatePending();
   if(previousDeveloperWorkspace!==nextDeveloperWorkspace)managedResources.endDeveloperAccess(previousDeveloperWorkspace,scope=>!userPermissions.approvalPreference(scope));
  emit('studio:event',{method:'studio/managedActivity'});
 }
 if(projectSkills.root!==settings.userCacheDirectory){
  projectSkills.root=settings.userCacheDirectory;
  agents.updateInstructions(workspaceAgentInstructions(workspace,projectSkills.personalDirectory));
 }
 return settings;
});
function scientificSources(){return discoverSources({cwd:settings.cwd,applicationRoot:app.isPackaged?undefined:root,workspaceSources:workspace?.sources,ids:settings.sourceIds,roots:[...(settings.sourceRoots||[]),...catalog.list('source-binding').map(v=>v.root)]});}
handle('sources.list',()=>scientificSources());
handle('sources.diagnose',async()=>{const sources=scientificSources();return {sources,tools:toolInventory(sources),worker:worker.connection?await worker.request('GET','/api/tools/status'):null};});
function assertIdleAgent(){agents.assertContextIdle();}
function assertLegacyWorkerIdle(){
 if(agents.turnStates().some(turn=>resourceRouting.usesForegroundWorker(agents.sessionIdentity(turn.provider,turn.threadId)?.id)))
  throw Error('An active conversation is still using this workbench worker');
}
const configureCompute=createComputeOnboarding({worker,publish:event=>emit('studio:event',event)});
handle('compute.setup',async data=>{
 if(worker.identity?.kind!=='ssh'||!worker.connection)throw Error('ssh_reconnect_required');
 return configureCompute(data||{});
});
const sshConnection=createSshConnection({worker,selection:()=>workflowContext.current(),revision:()=>workflowContext.revision(),sourceScope:request=>sshTaskSource(taskRecords,()=>workflowContext.current(),request),assertSource:request=>assertSshSource(sshTaskSource(taskRecords,()=>workflowContext.current(),request),worker),validateRunReceipt:(request,receipt)=>{const proof=sshTaskSource(taskRecords,()=>workflowContext.current(),request);assertSshSource(proof,worker);if(proof?.preparedProject&&proof.preparedProject!==receipt.projectId)throw Error('original_run_changed');},beforeStart:assertIdleAgent,observeWorker:()=>readWorkerStatus(worker,()=>settings)});
handle('ssh.auth.plan',(value,event)=>sshConnection.plan(value,event));
handle('ssh.auth.start',(value,event)=>sshConnection.start(value,event));
handle('ssh.auth.read',(value,event)=>sshConnection.read(value,event));
handle('ssh.auth.input',(value,event)=>sshConnection.input(value,event));
handle('ssh.auth.resize',(value,event)=>sshConnection.resize(value,event));
handle('ssh.auth.finish',(value,event)=>sshConnection.finish(value,event));
handle('ssh.auth.closed',(value,event)=>sshConnection.closed(value,event));
handle('ssh.tunnel.plan',(value,event)=>sshConnection.tunnelPlan(value,event));
handle('ssh.tunnel.start',(value,event)=>sshConnection.tunnelStart(value,event));
handle('ssh.tunnel.status',(value,event)=>sshConnection.tunnelStatus(value,event));
handle('ssh.tunnel.close',(value,event)=>sshConnection.tunnelClose(value,event));
handle('worker.status',()=>readWorkerStatus(worker,()=>settings));
handle('worker.restore',value=>restoreTaskWorker({records:taskRecords,catalog,worker,settings:()=>settings,selection:()=>workflowContext.current(),selectionEpoch:()=>workflowContext.revision(),selectedResource:()=>computeResource.peek(),captureResources:(...args)=>managedResources.capture(...args)},value));
handle('task.authoring.bindWorker',value=>{assertIdleAgent();if(worker.identity?.kind!=='ssh')throw Error('ssh_reconnect_required');return bindLegacyAuthoringWorker({records:taskRecords,worker,selection:()=>workflowContext.current(),settings:()=>settings},value).then(taskForRecordIndex);});
handle('worker.request',async({method,target,data,projectScope,expectedSourceId}) => {
  assertRendererWorkerRoute(method,target);
  const scopedLocalRun=expectedSourceId!==undefined&&isLocalRunRequest(method,target);
  if(expectedSourceId!==undefined){
    if(projectScope!==undefined)throw Error('Invalid scoped worker request');
    if(!scopedLocalRun&&!isClusterRunAction(method,target))return requestClusterDetailFromSource(worker,method,target,data,expectedSourceId,{catalog});
  }
  const route=new URL(target,'http://127.0.0.1').pathname;
  // Native revisions must use the existing original-source action route.
   if(method==='POST'&&route==='/api/cluster/revise'&&expectedSourceId===undefined&&
      [data?.changes,data?.spec].some(value=>value&&Object.hasOwn(value,'input_patch')))throw Error('cluster_native_revision_requires_original_source');
   if(method==='POST'&&worker.identity?.kind==='ssh'&&worker.connection?.health?.run_action_revision_schema!==1&&
      (route==='/api/cluster/cancel'||route==='/api/cluster/revise'&&expectedSourceId===undefined)){
   throw Error('当前远端作业服务无法核对并发取消或未绑定来源的修订。请核对原作业服务。');
  }
  if(projectScope!==undefined){
    const id=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value);
    if(target!=='/api/projects'||!['GET','POST'].includes(method)||!projectScope||typeof projectScope!=='object'||Object.keys(projectScope).sort().join(',')!=='connectionId,profileId,profileVersion'||
      !id(projectScope.connectionId)||!id(projectScope.profileId)||!Number.isSafeInteger(projectScope.profileVersion)||projectScope.profileVersion<1)throw Error('Invalid scoped project request');
    const matches=value=>value?.connectionId===projectScope.connectionId&&value?.profileId===projectScope.profileId&&value?.profileVersion===projectScope.profileVersion;
    const resource=computeResource.capture(),owner=workflowContext.revision(),connection=worker.connection,epoch=worker.connectionEpoch;
    if(resource.selection?.kind!=='ssh-connection'||!matches(resource.selection))throw Error('project_edit_unavailable');
    const observed=await readWorkerStatus(worker,()=>settings);
    try{computeResource.assertCurrent(resource);}catch{throw Error('project_edit_unavailable');}
    if(observed.status!=='connected'||observed.sourceKind!=='ssh'||!matches(observed)||workflowContext.revision()!==owner||worker.connection!==connection||worker.connectionEpoch!==epoch)throw Error('project_edit_unavailable');
  }
  if(method==='POST'&&route==='/api/cluster/submit'&&data&&Object.hasOwn(data,'managed_monitor'))throw Error('Managed submission metadata belongs to the private resource service');
  if(method==='POST'&&route==='/api/structures/create')return createStructureWithAuthoringContext({records:taskRecords,worker,selection:()=>workflowContext.current()},data);
  if(method==='POST'&&['/api/clusters','/api/cluster/test'].includes(route)&&requiresCurrentSshWorker(route==='/api/cluster/test'?data?.connection:data,route==='/api/clusters'))await requireCurrentSshWorker(worker,()=>readWorkerStatus(worker,()=>settings));
  if(method==='POST'&&['/api/cluster/probe','/api/cluster/browse'].includes(route)&&data?.cluster_id){const connection=worker.connection,epoch=worker.connectionEpoch,observed=await readWorkerStatus(worker,()=>settings);if(observed.status!=='connected'||observed.serviceVersion!=='current'&&observed.clusterProfileSchema!==1){const profile=await worker.request('POST','/api/cluster/profile',{cluster_id:data.cluster_id});if(worker.connection!==connection||worker.connectionEpoch!==epoch||requiresCurrentSshWorker(profile))throw Error('needs_worker_update');}}
  let result;
  try{
    result=expectedSourceId===undefined?await worker.request(method,target,data):
      scopedLocalRun?await requestLocalRunFromSource(worker,method,target,data,expectedSourceId,{catalog}):
      await requestClusterActionFromSource(worker,method,target,data,expectedSourceId);
  }catch(error){
    // Electron IPC preserves Error.message, but not the worker's rejection field.
    if(method==='POST'&&route==='/api/cluster/submit'){
      const message=typeof error?.message==='string'?error.message:String(error);
      if(error?.operationNotStarted===true)throw Error(executionNotStartedPrefix+message,{cause:error});
      if(message.trimStart().startsWith(executionNotStartedPrefix))throw Error('cluster_submission_unconfirmed: '+message,{cause:error});
    }
    throw error;
  }
  if(method==='POST'&&['/api/cluster/submit','/api/runs/submit','/api/run/submit','/api/cluster/cancel','/api/run/cancel'].includes(target))
    void readWorkerStatus(worker,()=>settings).then(status=>status.sourceId&&managedSchedules?.refresh(status.sourceId)).catch(()=>{});
  if(method==='GET' && ['/api/projects','/api/environments'].includes(target))
    for(const item of result) catalog.put(target.split('/').at(-1),item.id,item);
  if(method==='POST'&&target==='/api/workspace/write'&&result?.path){
    const evidenceId=chatEvidence.projectEditor(data.project_id,result.path);
    if(evidenceId)return {...result,evidenceId};
  }
  return result;
});
handle('codex.envImport.pending',input=>{
 if(Object.keys(input).length)throw Error('Invalid Codex configuration request');
 return subscriptionRuntime.envImport.current();
});
handle('codex.envImport.decide',input=>{subscriptionRuntime.envImport.decide(input);return null;});
registerWorkflowPlanRoutes({handle,catalog});
async function scientificTools(provider,threadId){
 const session=managedResources?agents.sessionIdentity(provider,threadId):null;
 const task=session?.threadId?taskRecords.bound(provider,session.threadId):null;
 const workflowBound=!!task&&!!(task.customCv?.id||taskWorkerSource(task));
 const localReadiness=async()=>{
  const selected=await resourceRouting.readiness(provider,threadId);if(selected&&!workflowBound)return selected;
  if(managedResources&&!workflowBound&&['ssh-connection','ssh-terminal'].includes(resourceRouting.selected?.()?.kind)&&worker.identity?.kind!=='ssh')return {status:'blocked',count:0,message:'作业服务未连接；可以聊天，计算流程暂不能生成'};
  const terminalReady=()=>!managedResources&&!workflowBound&&sharedTerminal?.hasCurrentGrant(provider)?{status:'ready',scope:'terminal-only',scientificStatus:'blocked',count:3,transport:'desktop-terminal',message:'共享终端可用',checkedAt:Date.now()}:null;
  if(!worker.providerConnection(provider)&&terminalReady())return terminalReady();
  const result=await scientificToolReadiness({worker,codex:agents.bridge('codex')||codex,workflowContext,records:taskRecords,privateAccess,selectedProvider:()=>agents.active},provider);
  return result.status==='blocked'?terminalReady()||result:result;
 };
 if(!managedResources)return localReadiness();
 const [local,managedTools]=await Promise.all([localReadiness(),Promise.resolve().then(()=>managedToolReadiness({agents,terminalMcp},provider,threadId))]);
 const owner=agents.sessionIdentity(provider,threadId);
 if(owner?.id!==session?.id||owner?.threadId!==session?.threadId)throw Error('Agent selection changed during the tool check');
 return {...local,managedCompute:true,managedTools,workflowBound,...owner?.threadId?{threadId:owner.threadId}:{}};
}
handle('agent.connect',async({provider,repairTools=false,threadId})=>{
 providerId(provider);if(typeof repairTools!=='boolean'&&repairTools!=='managed')throw Error('Invalid repair request');if(threadId!==undefined&&(typeof threadId!=='string'||!threadId.trim()||threadId.length>200))throw Error('Invalid connection conversation');
 if(repairTools&&threadId!==undefined){const owner=workflowContext.current();if(owner?.provider!==provider||owner?.threadId!==threadId)throw Error('请先选择要修复工具连接的原对话。');}
 if(repairTools==='managed'){
  const owner=agents.sessionIdentity(provider);
  if(!managedResources||!owner||owner.threadId!==(threadId??null))throw Error('请先选择要修复工具连接的原对话。');
 }
 const key=JSON.stringify([provider,threadId||null]),connectionTicket=Symbol();agentConnectAttempts.set(key,connectionTicket);
 const current=()=>agentConnectAttempts.get(key)===connectionTicket;
 try{
 const foregroundRevision=workflowContext.selectedOwner().revision;
 const resource=resourceRouting.capture(provider,threadId);
 if(repairTools==='managed'||repairTools&&['ssh-terminal','ssh-connection'].includes(resource.selection?.kind)){if(agents.isBusy(provider,threadId))throw Error('Conversation in progress');agents.disconnect(provider,threadId);}
 else if(repairTools){
  if(agents.isBusy(provider,threadId))throw Error('Conversation in progress');const revision=workflowContext.revision(),owner=workflowContext.current(),connection=worker.connection,epoch=worker.connectionEpoch;
  const task=owner?.taskId?taskRecords.read(owner.taskId):null,source=taskWorkerSource(task);
  if(worker.identity?.kind!=='ssh'||task&&source?.binding?.kind!=='ssh')throw Error('请先通过“连接计算资源”核对原 SSH 作业服务，再修复工具连接。');
  const transportScope=task?taskTransportScope(task):null;
  const observed=await readWorkerStatus(worker,()=>settings);
  if(observed.status!=='connected'||workflowContext.revision()!==revision||worker.connection!==connection||worker.connectionEpoch!==epoch||task&&JSON.stringify(transportScope)!==JSON.stringify(taskTransportScope(taskRecords.read(task.id)))||source&&!sameWorkerBinding(source.binding,worker))throw Error('请先通过“连接计算资源”恢复此流程的原作业服务，再修复工具连接。');
  if(agents.isBusy(provider,threadId))throw Error('Conversation in progress');
  agents.disconnect(provider,threadId);
 }
 // Model/account recovery never registers sources or environments.
 // Compute setup owns discovery/registration; App restores its saved binding separately.
 const installChat=installationVerifying&&!repairTools&&threadId===undefined&&provider===installProvider?.provider;
 if(!installChat)settings=catalog.put('settings','main',{...settings,agentProvider:provider});
 let info,owner;
 try{
  const connecting=agents.connect(provider,{threadId,checkLogin:true,assertCurrent:()=>{resource.assertCurrent();if(!current())throw Error('Agent connection was superseded');}});
  owner=agents.sessionIdentity(provider,threadId??undefined);
  if(threadId===null&&owner?.threadId!==null)owner=null;
  info=await connecting;
 }catch(error){
  // The connection keeps its own failure. Only the current foreground interaction opens the global dialog.
  if(!current()||!['missing','incompatible','invalid'].includes(error?.readiness?.status)||!['kimi','qwen'].includes(provider)||
     !owner?.isForeground()||workflowContext.selectedOwner().revision!==foregroundRevision)throw error;
  resource.assertCurrent();
  emit('studio:event',{method:'studio/cliRuntimeRequired',provider,params:error.readiness});
  return {cliRequired:error.readiness};
 }
 resource.assertCurrent();
 if(info?.loginRequired||installChat)return info;
 const tools=await scientificTools(provider,threadId);resource.assertCurrent();
 emit('studio:event',{method:'studio/toolsStatus',provider,params:tools});
 const defaults=provider==='codex'?subscriptionRuntime.envImport.settings().defaults:null;
 return {...info,tools,...defaults?{nativeCodexDefaults:defaults}:{}};
 }finally{if(current())agentConnectAttempts.delete(key);}
});
handle('agent.tools',async({provider,threadId})=>{
 providerId(provider);
 if(threadId!==undefined&&(typeof threadId!=='string'||!threadId.trim()||threadId.length>200||agents.sessionIdentity(provider)?.threadId!==threadId))throw Error('Select the conversation before checking its tools');
 return scientificTools(provider,threadId);
});
handle('agent.disconnect',({provider})=>{providerId(provider);agents.disconnect(provider);workflowContext.clear(provider);sharedTerminal?.reconcileContext?.();sshService?.reconcileContext?.();return {};});
registerModelProfileRoutes({handle,agents,assertIdle:()=>{assertIdleAgent();agents.assertContextIdle();},emit:event=>emit('studio:event',event),fetchApi:(...args)=>net.fetch(...args)});
handle('agent.account',({provider})=>{providerId(provider);return agents.account(provider);});
handle('agent.cli.inspect',value=>cliRuntimes.inspect(cliRuntimeRequest(value)));
handle('agent.cli.install',value=>cliRuntimes.install(cliRuntimeRequest(value,{installation:true})));
handle('agent.cli.cancel',value=>cliRuntimes.cancel(cliRuntimeRequest(value,{installation:true})));
handle('agent.cli.choose',async value=>{
 const {provider}=cliRuntimeRequest(value),response=await dialog.showOpenDialog(window,{properties:['openFile'],filters:[{name:'CLI program',extensions:['exe','js','mjs','cjs','cmd','bat']}]});
 if(response.canceled)return null;
 const readiness=await cliRuntimes.inspect({provider,executable:response.filePaths[0]});
 if(readiness.status==='ready')settings=catalog.put('settings','main',normalizeSettings(settings,{[provider+'Path']:response.filePaths[0]}));
 return readiness;
});
const agentRequests=createAgentRequests({getAttachments:()=>chatAttachments,verifyEvidence:(owner,files)=>chatEvidence.verify(owner,files),runtime:()=>({agents,catalog,taskRecords,titleReviews,workflowContext,privateAccess,worker,sharedTerminal,resourceRouting,conversationTerminals,conversationDraft,captureRoadmapResource:managedWorkbench.captureRoadmapResource,recordUserTurn:value=>{
 managedWorkbench.userMessage(value);
 frontendFsmTools.recordUserTurn(value);
 const {projectId}=workflowContext.currentFor(value.provider,value.params.threadId);
 resourceToolSetups.recordUserTurn({...value,projectId});
},authoringAuthorization,baseWorkspace,scientificSkills,setupInstructions,projectSkills,bundledSkillRoot,studioSkillRoots,managedSkillRoots,managedSkillEntries,managedSkillRecords,skillGuidanceScope,assertIdleAgent,emit,openUrl,root,app})});
async function agentRpc(value){
 if(value?.method==='turn/interrupt'&&value.params?.turnId&&agents.activeTurn(value.provider,value.params.threadId)===value.params.turnId){
  try{followUpQueue?.pause(value.provider,value.params.threadId);}catch{/* Preserve native Stop even when the local queue is unavailable. */}
 }
 return agentRequests(value);
}
followUpQueue=desktopFollowUpQueue({catalog,agents,records:taskRecords,worker,workflowContext,resourceRouting,authoringAuthorization,
 request:agentRequests,publish:event=>emit('studio:event',event),confirmCodexDelivery:conversationHistory.confirmDelivery,
 validateFiles:(owner,files)=>{
  if(!Array.isArray(files))throw Error('Invalid queued attachments');
  return chatAttachments.refsFor(owner,files.map(file=>file?.id));
 }});
followUpQueue.recover();
handle('agent.queue',value=>followUpQueue.request(value));
managedSchedules.start();
handle('agent.rpc',value=>desktopComposerRpc(value,agentRequests,agentRpc));
handle('agent.recover',async({provider,threadId,model})=>{
 providerId(provider);
 if(typeof threadId!=='string'||!threadId||threadId.length>200||model!==undefined&&(typeof model!=='string'||!model||model.length>200))throw Error('Invalid conversation recovery request');
 return agents.runInConversation(provider,threadId,async()=>{agents.assertContextIdle();
 const ticket=workflowContext.begin(provider,threadId);await workflowContext.synchronize(ticket,(p,context)=>agents.selectContext(p,context));
 return (await resumeConversationContext({records:taskRecords,workflowContext,agents,attachments:chatAttachments,ticket,provider,threadId,model,explicit:true,publish:event=>emit('studio:event',event)})).result;
 });
});
handle('agent.respond',({provider,threadId,id,result})=>{providerId(provider);if(!(typeof id==='string'&&id.length>0&&id.length<=200)&&!Number.isSafeInteger(id))throw Error('Invalid agent response identity');if(!result||typeof result!=='object'||Array.isArray(result))throw Error('Invalid agent response');const receipt=agents.respond(provider,threadId,id,result);chatActivity.resolved(provider,threadId,id);return receipt;});
handle('agent.configure',async({provider,preferences={},threadId,model})=>{
  assertIdleAgent();
  providerId(provider);if(provider!=='codex')throw Error('Context budget changes are not supported by this ACP provider');
  agentConfig(preferences);settings=catalog.put('settings','main',{...settings,agent:preferences});await agents.configure(provider,preferences);return threadId?agentRpc({provider,method:'thread/resume',params:{threadId,model}}):{configured:true};
});
handle('agent.login',async({provider,...value})=>{
  assertIdleAgent();
  if(provider==='compatible'&&value.sharePublicGuides!==undefined&&typeof value.sharePublicGuides!=='boolean')throw Error('Invalid public guide sharing choice');
  const previousEndpoint=provider==='compatible'?agents.vault.get('compatible')?.baseUrl:null;
  const result=await agents.login(provider,value);
  if(provider==='compatible'&&(value.sharePublicGuides!==undefined||previousEndpoint!==result.baseUrl)){
   const shared=!!value.sharePublicGuides,scope=providers=>[...(providers||[]).filter(p=>p!=='compatible'),...shared?['compatible']:[]],sources={...settings.scientificSkillProviders};
   for(const source of ['pydyn','gpumd','hotpp','torchnep'])sources[source]=scope(sources[source]);
   settings=catalog.put('settings','main',{...settings,pygasSkillProviders:scope(settings.pygasSkillProviders),scientificSkillProviders:sources});
  }
  if(result.phase==='configured'||result.phase==='completed'||result.credentialStored)emit('studio:event',{method:'studio/accountUpdated',provider,params:{credentialsChanged:true}});
  if(provider==='codex'&&result.url)await openUrl(result.url);
  return result;
});
handle('agent.login.cancel',value=>{
 if(value.provider==='codex'&&Object.keys(value).length===2&&Object.hasOwn(value,'loginId'))return agents.cancelCodexLogin(value.loginId);
 if(Object.keys(value).length===0||value.provider==='kimi'&&Object.keys(value).length===1){agents.cancelLogin('kimi');return {};}
 throw Error('Invalid provider login cancellation');
});
handle('agent.logout',async value=>{if(!value||Object.keys(value).join(',')!=='provider')throw Error('Invalid typed account request');assertIdleAgent();const result=await agents.logout(value.provider);emit('studio:event',{method:'studio/accountUpdated',provider:value.provider,params:{credentialsChanged:true}});return result;});
handle('agent.testConnection',async value=>{if(!value||Object.keys(value).join(',')!=='provider')throw Error('Invalid typed account request');assertIdleAgent();return agents.testConnection(value.provider);});
handle('agent.login.open',async({provider})=>{
  const state=await agents.account(provider);if(!state.url)throw Error('Start provider login first');return shell.openExternal(loginUrl(provider,state.url));
});
handle('skills.catalog',async()=>{const policy=await scientificSkills.resolvePolicy(skillGuidanceScope(agents.active));const result=[...localSkills(studioSkillRoots(),{policy,projectSkills,bundledRoot:bundledSkillRoot}),...managedSkillEntries(policy)];await policy.revalidate();return result;});
handle('scientific.skills',({provider})=>{providerId(provider);return scientificSkills.catalog(provider,skillGuidanceScope(provider));});
handle('file.magusExample',async(value,event)=>{
    if(Object.keys(value).some(key=>!['id','file','choose'].includes(key))||value.choose!==undefined&&typeof value.choose!=='boolean')throw Error('Invalid MAGUS example request');
    const selection=exampleSource(value);
    const saved=catalog.get('settings','magus-examples');
    let directory=saved?.directory;
    if(value.choose||!directory){
     const picked=await dialog.showOpenDialog(window,{title:'MAGUS examples',properties:['openDirectory']});
     if(picked.canceled)return null;
     trusted(event);directory=await resolveExamplesDirectory(picked.filePaths[0]);
    }
    const result=await readMagusExample(directory,selection);
    trusted(event);
    if(directory!==saved?.directory)catalog.put('settings','magus-examples',{directory});
    return result;
 });
 handle('file.magusTemplate',async(value,event)=>{
    if(Object.keys(value).length!==1||!isMagusTemplatePath(value.destination))throw Error('Choose a MAGUS stage text template');
    const picked=await dialog.showOpenDialog(window,{title:path.posix.basename(value.destination),properties:['openFile']});
    if(picked.canceled)return null;
    trusted(event);const result=await readMagusTemplateFile(picked.filePaths[0]);trusted(event);return result;
 });
 handle('file.saveMagusTemplate',async(value,event)=>{
    if(Object.keys(value).length!==2||!isMagusTemplatePath(value.destination)||!isMagusTemplateText(value.text))throw Error('Choose a UTF-8 MAGUS stage text template');
    const result=await createWindowsSaveAs({grants:new Map(),choose:options=>dialog.showSaveDialog(window,options),write:(file,content)=>{trusted(event);return fs.promises.writeFile(file,content,'utf8');}})({name:path.posix.basename(value.destination),content:value.text});
    return result?{saved:true}:null;
 });
 handle('file.magusYaml',async(value,event)=>{
   if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>key!=='path'))throw Error('Invalid YAML import request');
   let file=value.path;
   if(file===undefined){
    const chosen=await dialog.showOpenDialog(window,{properties:['openFile'],filters:[{name:'YAML',extensions:['yaml','yml']}]});
    if(chosen.canceled)return null;
    trusted(event);file=chosen.filePaths[0];
   }
   if(typeof file!=='string'||file.length>4096||!path.isAbsolute(file)||!(/\.ya?ml$/i).test(file)||file.includes('\0'))throw Error('Choose an absolute .yaml or .yml file path');
   const stat=await fs.promises.stat(file),limit=256*1024;
   if(!stat.isFile()||stat.size>limit)throw Error('Select UTF-8 YAML up to 256 KiB');
   const fd=await fs.promises.open(file,'r');
   try{
    if(!(await fd.stat()).isFile())throw Error('Select a regular YAML file');
    const buffer=Buffer.alloc(limit+1),{bytesRead}=await fd.read(buffer,0,buffer.length,0);
    if(bytesRead>limit)throw Error('Select UTF-8 YAML up to 256 KiB');
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer.subarray(0,bytesRead));
    if(text.includes('\0'))throw Error('Select UTF-8 YAML text');
    trusted(event);return {text};
   }finally{await fd.close();}
 });
 handle('file.open',async() => {
  const response=await dialog.showOpenDialog(window,{properties:['openFile']});
  if(response.canceled) return null;
  const file=response.filePaths[0], stat=fs.statSync(file);
  if(stat.size>2*1024*1024) throw new Error('Text editor limit is 2 MiB');
  const id=randomUUID();
  const content=fs.readFileSync(file,'utf8');
  chatEvidence.editorFile(id,file);
  return { id,path:file,name:path.basename(file),content };
});
handle('file.save',async value=>{
  const result=await createWindowsSaveAs({grants:new Map(),choose:options=>dialog.showSaveDialog(window,options),write:(file,content)=>fs.writeFileSync(file,content,'utf8')})(value);
  if(result)chatEvidence.editorFile(result.id,result.path);
  return result;
});
handle('file.choose',async({directory=false}) => {
  const response=await dialog.showOpenDialog(window,{properties:[directory?'openDirectory':'openFile']});
  return response.canceled?null:response.filePaths[0];
});
handle('window',({action})=>{
  if(action==='minimize') window.minimize();
  if(action==='maximize') window.isMaximized()?window.unmaximize():window.maximize();
  if(action==='close') window.close();
});
const saveWorkbenchImage=createWorkbenchImageExporter({ownerForEvent:event=>{if(!window||window.isDestroyed()||window.webContents.isDestroyed())return null;trusted(event);return BrowserWindow.fromWebContents(event.sender)===window?window:null;},displayScale:owner=>screen.getDisplayMatching(owner.getBounds()).scaleFactor,showSaveDialog:(owner,options)=>dialog.showSaveDialog(owner,options),decodePng:bytes=>nativeImage.createFromBuffer(bytes),privacy:()=>sshConnection.privacy()});
ipcMain.handle('studio:diagnostics.saveWorkbenchImage',async(event,data)=>{if(shuttingDown||!window||window.isDestroyed()||window.webContents.isDestroyed()||event.sender.isDestroyed())return null;trusted(event);try{return await saveWorkbenchImage(data,event);}catch(error){if(shuttingDown)return null;throw error;}});
handle('export',async({run})=>{
  const bundle=await worker.request('POST','/api/run/export',{run_id:run.id});
  const response=await dialog.showSaveDialog(window,{defaultPath:'reproduction-'+run.id+'.zip'});
  if(response.canceled) return null;
  const file=response.filePath,temp=file+'.partial-'+randomUUID();
  try{
   const bytes=Buffer.from(bundle.base64,'base64');if(!bytes.length)throw Error('Empty reproduction archive');
   if(typeof bundle.sha256==='string'&&createHash('sha256').update(bytes).digest('hex')!==bundle.sha256)throw Error('Reproduction archive hash mismatch');
   fs.writeFileSync(temp,bytes);fs.renameSync(temp,file);
  }catch(error){try{fs.unlinkSync(temp)}catch{};throw error;}
  return file;
});
let terminalClosing,managedClosing;
desktopShutdown=installDesktopShutdown({app,begin:()=>{
 shuttingDown=true;followUpQueue?.close();agentConnectAttempts.clear();resourceToolSetups.close();managedSchedules?.halt();managedClosing=managedResources?.stop();updater.close();clearInterval(terminalIdleTimer);conversationTerminals.stop();
 // Fence the terminal bridge on this exact stack, before already-queued open
 // continuations can run. The asynchronous cleanup below only waits for it.
 try{terminalClosing=sharedTerminal.shutdown({timeoutMs:4000});}catch{terminalClosing=Promise.resolve({status:'unconfirmed'});}
},cleanup:async()=>{
 for(const cleanup of [()=>terminalMcp?.close(),()=>sshConnection.shutdown(),()=>conversationHistory.close(),()=>agents.close(),()=>worker.close()])try{cleanup();}catch{}
 await managedClosing;
 return await terminalClosing;
}});
const sourceDev=!app.isPackaged&&process.argv.includes('--aimatterlab-source-dev');
const iconPath=process.platform==='win32'
 ? windowsBrandIconPath(root,app.isPackaged?process.resourcesPath:null)
 : path.join(root,'build','icon.ico');
const brandIcon=iconPath?nativeImage.createFromPath(iconPath):nativeImage.createEmpty();
window=new BrowserWindow({width:1540,height:980,minWidth:640,minHeight:720,frame:false,
  backgroundColor:'#15151b',title:sourceDev?PRODUCT_NAME+' [DEV]':PRODUCT_NAME,show:false,
  ...brandIcon.isEmpty()?{}:{icon:brandIcon},
  webPreferences:{backgroundThrottling:!verifying,offscreen:improvementsVerifying,preload:path.join(here,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,
   additionalArguments:sourceDev?['--aimatterlab-dev-title']:[]}});
if(sourceDev)window.on('page-title-updated',event=>event.preventDefault());
performanceTimeline.mark('window-created');
if(!verifying) {
 const icon=brandIcon.isEmpty()?await app.getFileIcon(process.execPath,{size:'small'}):brandIcon;
 workbenchTray=installManagedTray({app,window,Tray,Menu,icon,language:()=>settings.language,isQuitting:()=>shuttingDown});
 app.on('activate',focusExistingWindow);
}
installSshPrivacyLifecycle(window.webContents,sshConnection);
window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
window.webContents.on('will-navigate',(event,url)=>{if(url!==window.webContents.getURL()) event.preventDefault();});
// The renderer needs no web platform permissions; deny every request explicitly.
window.webContents.session.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
window.webContents.session.setPermissionCheckHandler(()=>false);
const development=!app.isPackaged&&process.env.STUDIO_DEV_URL;
if(development && !/^http:\/\/127\.0\.0\.1:5173\/?$/.test(development)) throw new Error('Invalid development origin');
const loaded=await loadRecoverableWorkbench({
 window,isQuitting:()=>shuttingDown,
 load:()=>development?window.loadURL(development):window.loadFile(path.join(root,'dist','index.html')),
 recordExit:({reason,exitCode})=>{
  try{fs.writeFileSync(path.join(profileDirectory,'renderer-exit.json'),JSON.stringify({at:new Date().toISOString(),version:app.getVersion(),reason,exitCode})+'\n');}
  catch{console.error('Could not record renderer exit',reason,exitCode);}
 },
 askRetry:async()=>{
  if(layeredStartupRequested){app.exit(1);return false;}
  const en=settings.language==='en',options={type:'warning',title:PRODUCT_NAME,
   message:en?'The workbench could not be displayed.':'工作台画面未能恢复。',
   detail:en?'Reload the workbench now, or open it from the tray to try again later.':'可以立即重新加载，也可以稍后从系统托盘打开 AIMatterLab 重试。',
   buttons:en?['Reload workbench','Later']:['重新加载工作台','稍后重试'],defaultId:0,cancelId:1,noLink:true};
  const decision=window.isVisible()?await dialog.showMessageBox(window,options):await dialog.showMessageBox(options);
  return decision.response===0;
 }
});
if(!loaded||shuttingDown)return;
performanceTimeline.mark('window-loaded');
const updatedApplication=await acknowledgeLayeredStartup(workspace,app.getVersion(),window.webContents);
if(updatedApplication||await installerCompletedInAppUpdate(updateWorkspace,app.getVersion()).catch(()=>false)){
 const en=settings.language==='en';
 announceUpdateOnce(catalog,releaseAnnouncement,({version,changes})=>{
  void dialog.showMessageBox(window,{type:'info',title:en?'Update announcement':'更新公告',
   message:en?`AIMatterLab ${version} is installed`:`AIMatterLab 已更新到 ${version}`,
   detail:changes.map(change=>'• '+change).join('\n'),buttons:[en?'Done':'完成']}).catch(()=>{});
 });
}
if(verifying){const errors=[];window.webContents.on('console-message',(...args)=>{const {level,message}=consoleMessage(args);if(level===3)errors.push(message);});const {verifyDesktop}=installVerification??await import(improvementsVerifying?'./platform/verification/improvements-verification.mjs':providerVerifying?'./platform/verification/provider-verification.mjs':'./platform/verification/verification.mjs');const ok=await verifyDesktop(window,verificationRoot,errors,{publish:event=>emit('studio:event',event),packaged:app.isPackaged,version:app.getVersion(),taskAttach:(...args)=>taskRecords.attach(...args),taskEvent:event=>taskRecords.event(event),agentPaths:{kimi:settings.kimiPath,qwen:settings.qwenPath}});if(ok&&installVerification)installVerification.saveVerifiedInstallationProvider(catalog,installProvider,{profile:profileDirectory,verificationRoot});await desktopShutdown.run();app.exit(ok?0:1);}else window.show();
app.on('window-all-closed',()=>app.quit());
if(workspace){const timer=setTimeout(()=>{if(!shuttingDown&&updater.snapshot().phase==='idle')void updater.check();},4000);timer.unref();}

}
function focusExistingWindow(){if(!window||window.isDestroyed())return;if(window.isMinimized())window.restore();window.show();window.focus();}
// A second desktop instance would race the same Catalog, broker descriptor and
// fixed worker port. Refuse it and focus the existing window instead.
if(!app.requestSingleInstanceLock()){
 console.error('AIMatterLab is already running for this profile; closing this instance.');
 app.exit(0);
}else{
 app.on('second-instance',focusExistingWindow);
 app.whenReady().then(async()=>{
  const network=networkProxy();
  for(const [key,value] of Object.entries(network.env)){
   if(process.env[key]!==value)process.env[key]=value;
  }
  await configureNetworkSession(session.defaultSession,network);
  return initialize();
 }).catch(async error=>{console.error(error);const log=path.join(app.getPath('userData'),'startup-error.log');try{fs.mkdirSync(path.dirname(log),{recursive:true});fs.appendFileSync(log,new Date().toISOString()+' '+String(error.stack||error)+'\n');if(!layeredStartupRequested)dialog.showErrorBox(PRODUCT_NAME+' 启动失败','项目与连接配置已保留。请查看诊断日志：\n'+log);}catch{}await desktopShutdown?.run();app.exit(1);});
}
