const {contextBridge,ipcRenderer}=require('electron');
const methods=new Set(['diagnostics.saveWorkbenchImage','task.stage.artifacts','task.stage.adoptArtifact','task.consumerStage.inspect','task.consumerStage.propose','task.consumerStage.save','task.consumerTarget.inspect','task.consumerTarget.confirm','task.consumerTarget.status','task.stage.inspect','task.stage.save','task.localReview.inspect','task.localReview.read','task.localReview.confirm','task.localReview.status','customCv.read','customCv.saveSpec','customCv.approveFormula','customCv.approveCode','customCv.sharing','customCv.validate','customCv.status','customCv.attach','customCv.reuse','task.pygas.importAsset','sources.diagnose','materials.status','materials.key','materials.search','materials.import','sources.list','state','task.deployment.save','task.deployment.draft','task.deployment.context','task.deployment.open','task.deployment.prepare','task.create','task.list','task.read','task.input.read','task.pygas.read','task.pygas.initialize','task.pygas.save','task.pygas.normalize','task.edit','task.execute','task.linkRun','conversation.delete','conversation.list','conversation.select','conversation.remember','conversation.approvalMode.read','conversation.approvalMode.save','conversation.clusterFiles.skill','conversation.clusterFiles.browse','conversation.clusterFiles.download','conversation.workspace.ensure','conversation.run.prepare','conversation.rename','conversation.groups','conversation.createGroup','conversation.deleteGroup','conversation.organize','workspace.list','workspace.projectStatus','workspace.recoverProject','workspace.create','workspace.select','workspace.keepDraft','workspace.import','workspace.attach','cluster.download','ssh.existing','ssh.import','agent.bindProject','settings','compute.setup','worker.status','worker.restore','task.authoring.bindWorker','worker.request',
  'workflow.list','workflow.save','agent.tools','agent.connect','agent.disconnect','agent.rpc','agent.queue','agent.recover','agent.respond','agent.configure','agent.account','agent.login','agent.login.cancel','agent.logout','agent.testConnection','agent.login.open','skills.catalog','scientific.skills','file.open','file.magusYaml','file.magusExample','file.magusTemplate','file.saveMagusTemplate','file.save','file.choose',
  'sharedTerminal.list','sharedTerminal.open','sharedTerminal.read','sharedTerminal.input','sharedTerminal.resize','sharedTerminal.owner','sharedTerminal.close','window','export','compute.profiles.list','compute.profiles.read','compute.profiles.save','compute.profiles.inventory','ssh.auth.plan','ssh.auth.start','ssh.auth.read','ssh.auth.input','ssh.auth.resize','ssh.auth.finish','ssh.auth.closed','ssh.tunnel.plan','ssh.tunnel.start','ssh.tunnel.status','ssh.tunnel.close']);
for(const name of [
 'conversation.activity.list','conversation.activity.markRead',
 'chat.evidence.stage','chat.evidence.compare','chat.evidence.remember',
 'codex.envImport.pending','codex.envImport.decide',
 'compute.managed.snapshot','compute.managed.observeToolRun','compute.managed.refresh','compute.managed.publish','compute.managed.configureService','compute.managed.projectAccess','compute.managed.scheduleDetails','compute.managed.stopSchedule','compute.managed.acknowledgeNotice','compute.managed.observeOnce',
 'compute.console.snapshot','compute.console.refresh','compute.console.release','compute.console.disconnectSsh','compute.console.projectAccess',
 'onboarding.progress','onboarding.openDirectory','onboarding.resetPreferences',
 'compute.workspace.setup',
 'compute.resourceWorkspace.read','compute.resourceWorkspace.preview','compute.resourceWorkspace.confirm','compute.resourceWorkspace.reviewMigration','compute.resourceWorkspace.migrate','compute.resourceWorkspace.migrationHistory','compute.resourceWorkspace.cancel','compute.resourceWorkspace.session',
 'compute.managed.serviceStatus','compute.managed.reviewServiceUpdate','compute.managed.updateService',
 'compute.managed.useForWorkflow',
 'compute.managed.runRecords','compute.managed.readRun',
 'compute.terminalApproval.pending','compute.terminalApproval.decide',
 'conversation.setPlanning','conversation.approvals','conversation.revokeApproval',
 'updates.status','updates.check','updates.download','updates.install','updates.run','updates.accessStatus','updates.setAccess',
 'agent.attachments.import','agent.attachments.preview',
 'agent.cli.inspect','agent.cli.choose','agent.cli.install','agent.cli.cancel',
 'models.profiles.list','models.profiles.save','models.profiles.remove','models.profiles.discover','models.profiles.test',
 'diagnostics.performance','diagnostics.frontendError','diagnostics.create','diagnostics.read',
 'presetOverlay.read','presetOverlay.edit','presetOverlay.validate','presetOverlay.reset',
 'frontendFsm.read','frontendFsm.edit','frontendFsm.activate',
 'conversation.history.page','conversation.history.directory','conversation.history.locate','conversation.history.detail','conversation.history.inputs','conversation.history.search','conversation.history.archive',
 'task.toolDisplay','task.nativeParameters.read','task.nativeParameters.save','task.roadmap.edit','task.roadmap.preview','task.roadmap.confirm','task.roadmap.list','task.roadmap.snapshot','task.roadmap.run','task.roadmap.evidence',
 'compute.profiles.remove',
 'compute.sshService.connect','compute.sshService.reviewUpdate','compute.sshService.status','compute.sshService.disconnect',
 'compute.sshService.scheduler','compute.sshService.registration','compute.sshService.check',
 'compute.sshService.owner',
 'compute.sshConnection.open','compute.sshConnection.list','compute.sshConnection.state','compute.sshConnection.authRead','compute.sshConnection.authInput','compute.sshConnection.authResize','compute.sshConnection.confirm','compute.sshConnection.completeLogin','compute.sshConnection.loginStatus','compute.sshConnection.openShell','compute.sshConnection.close',
 'compute.resource.status','compute.resource.activate','compute.resource.clear',
 'tools.workflows.context','tools.workflows.list','tools.workflows.locateRun','tools.workflows.create','tools.workflows.retryCreate','tools.workflows.prepareStep','tools.workflows.executeStep','tools.workflows.status','tools.workflows.read',
 'tools.resource.list','tools.resource.magusInput','tools.resource.magusTemplate','tools.resource.magusDraft','tools.resource.magusJob','tools.resource.magusResults','tools.resource.discover','tools.resource.plan','tools.resource.chooseSource','tools.resource.start','tools.resource.status','tools.resource.supplyFile','tools.resource.supplyRemote','tools.resource.saveSkill',
 'tools.aimlab.choose','tools.aimlab.sources.inspect','tools.aimlab.sources.register','tools.aimlab.sources.update','tools.aimlab.sources.list','tools.aimlab.sources.read','tools.magus.environment',
 'tools.packages.choose','tools.packages.inspect','tools.packages.register','tools.packages.update','tools.packages.relocate','tools.packages.read','tools.packages.list',
 'tools.groups.compile','tools.groups.save','tools.groups.read','tools.groups.list',
 'tools.configurations.context','tools.configurations.list','tools.configurations.plan','tools.configurations.execute','tools.configurations.status','tools.configurations.activate','tools.configurations.read','tools.configurations.bind','tools.configurations.grant'
])methods.add(name);

let pendingComposerPastes=0, composerPaste, keyboardPasteTarget=null;

// The renderer can suggest a source, but cannot attest one. Reserve one exact
// Send while a trusted input event is being dispatched in this isolated world.
// The ensuing RPC can await ordinary composer preparation (e.g. thread/start).
let composerGesture, composerSend;
function observeComposerSend(event){
  if(!event.isTrusted)return;
  composerGesture=undefined;
  if(!document.hasFocus())return;
  const keyboard=event.type==='keydown';
  if(keyboard&&(event.key!=='Enter'||event.repeat||event.shiftKey||event.altKey||event.isComposing||event.keyCode===229))return;
  const target=event.target.closest?.(keyboard?'textarea[data-composer-paste]':'button[data-composer-send]');
  if(!target||target.disabled||target.getAttribute('aria-disabled')==='true'||target.closest('[inert]'))return;
  const input=target.closest('.composer')?.querySelector('textarea[data-composer-paste]');
  if(!input||input.disabled||input.readOnly||!input.value.trim()||input.value.length>100000||
     keyboard&&(target!==input||document.activeElement!==input||input.closest('.composer')?.querySelector('[data-follow-up="true"]')))return;
  let owner;
  try{owner=JSON.parse(input.dataset.composerPaste);}catch{return;}
  if(!owner||typeof owner.provider!=='string'||!(owner.threadId===null||typeof owner.threadId==='string'))return;
  const gesture={owner,text:input.value};composerGesture=gesture;composerSend=undefined;
  // A microtask can run between native capture and React's bubble listener.
  setTimeout(()=>{if(composerGesture===gesture)composerGesture=undefined;},0);
}
function reserveComposerSend(requestId){
  const gesture=composerGesture;composerGesture=undefined;
  if(!gesture||typeof requestId!=='string'||!/^[A-Za-z0-9_-]{8,128}$/.test(requestId))return;
  composerSend={...gesture,requestId,expires:Date.now()+120000};
}
async function composerAgentRpc(data){
  const pending=composerSend;
  const rpc=witnessedAgentRpc(data);
  let forwarded=rpc;
  if(rpc?.params&&Object.hasOwn(rpc.params,'studioComposerRequestId')){
    const {studioComposerRequestId:_,...params}=rpc.params;
    forwarded={...rpc,params};
  }
  const delivery=ipcRenderer.invoke('studio:agent.rpc',forwarded);
  if(!pending||pending.owner.threadId!==null||rpc?.method!=='thread/start')return delivery;
  const response=await delivery;
  // A blank draft has no owner thread at click time. Bind only the real
  // response to that Send's thread creation, not an arbitrary existing thread.
  if(composerSend===pending&&rpc.provider===pending.owner.provider&&
     !pending.startedThread&&rpc.params?.studioComposerRequestId===pending.requestId&&typeof response?.thread?.id==='string'&&response.thread.id)
    pending.startedThread=response.thread.id;
  return response;
}
function witnessedAgentRpc(data){
  if(!data||typeof data!=='object')return data;
  const {source,...rpc}=data,params=rpc.params;
  if(!composerSend||rpc.method!=='turn/start'||params?.studioTurnRequestId!==composerSend.requestId)return rpc;
  const witness=composerSend;composerSend=undefined;
  if(source?.kind==='composer-send'&&Object.keys(source).length===1&&Date.now()<=witness.expires&&rpc.provider===witness.owner.provider&&
     params.threadId===(witness.owner.threadId??witness.startedThread)&&params.reviewMode===false&&params.input?.[0]?.type==='text'&&params.input[0].text===witness.text)
    return {...rpc,source:{kind:'composer-send'}};
  return rpc;
}

function guardComposerPaste(event){
  if (!event.isTrusted || !pendingComposerPastes) return;
  if (event.target===keyboardPasteTarget){keyboardPasteTarget=null;return;}
  const current=composerPaste?.accepts(event);
  pendingComposerPastes--;
  composerPaste?.finish();
  if (!current){event.preventDefault();event.stopImmediatePropagation();}
}

async function nativeComposerPaste(event,input){
  if (event.pointerType==='touch' || !document.hasFocus() || input.disabled || input.readOnly) return;
  event.preventDefault();
  if (composerPaste) return;
  if (input!==document.activeElement) input.focus({preventScroll:true});
  if (input!==document.activeElement) return;
  const scope=input.dataset.composerPaste, value=input.value, start=input.selectionStart, end=input.selectionEnd;
  const finish=()=>{
    if (composerPaste?.finish!==finish) return;
    composerPaste=undefined;
    clearTimeout(expiration);
    observer.disconnect();
    input.removeEventListener('blur',finish);
    window.removeEventListener('blur',finish);
  };
  const observer=new MutationObserver(finish);
  observer.observe(input,{attributes:true,attributeFilter:['data-composer-paste']});
  // An empty or unsupported clipboard can yield no event. Release the target,
  // while still guarding any native event delivered after its authorization.
  const expiration=setTimeout(finish,1000);
  composerPaste={finish,accepts:paste=>
    !observer.takeRecords().length && input.isConnected && !input.disabled && !input.readOnly && document.hasFocus() &&
    input===document.activeElement && paste.target===input && input.dataset.composerPaste===scope &&
    input.value===value && input.selectionStart===start && input.selectionEnd===end};
  pendingComposerPastes++;
  input.addEventListener('blur',finish,{once:true});
  window.addEventListener('blur',finish,{once:true});
  try {
    // A native paste preserves the editing transaction and the clipboard's file list.
    if (await ipcRenderer.invoke('composer:paste')) return;
  } catch {}
  pendingComposerPastes=Math.max(0,pendingComposerPastes-1);
  finish();
}

if (globalThis.window && window===window.top){
  window.addEventListener('click',observeComposerSend,true);
  window.addEventListener('keydown',observeComposerSend,true);
  window.addEventListener('paste',guardComposerPaste,true);
  window.addEventListener('keydown',event=>{
    if (pendingComposerPastes && event.isTrusted &&
        ((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='v'||event.shiftKey&&event.key==='Insert')) keyboardPasteTarget=event.target;
  },true);
  window.addEventListener('keyup',()=>{keyboardPasteTarget=null;},true);
}
// xterm focuses its helper textarea on contextmenu. Route text through its
// normal paste event so bracketed paste and the terminal's input checks apply.
if (globalThis.window && window===window.top) window.addEventListener('contextmenu', async event=>{
  if (!event.isTrusted || event.button!==2) return;
  const composer=event.target.closest?.('textarea[data-composer-paste]');
  if (composer?.dataset.composerPaste) return nativeComposerPaste(event,composer);
  const host=event.target.closest?.('[data-terminal-paste]');
  const input=host?.querySelector('.xterm-helper-textarea');
  if (!input || input!==document.activeElement) return;
  event.preventDefault();
  const scope=host.dataset.terminalPaste;
  let blurred=false;
  const onBlur=()=>{blurred=true;};
  input.addEventListener('blur',onBlur,{once:true});
  try {
    /** @type {string|null} */
    const text=await ipcRenderer.invoke('terminal:pasteText');
    if (!text || blurred || !input.isConnected || !document.hasFocus() ||
        input!==document.activeElement || host.dataset.terminalPaste!==scope) return;
    const data=new DataTransfer();
    data.setData('text/plain',text);
    input.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));
  } catch {
    // The window may close before the clipboard reply arrives.
  } finally {
    input.removeEventListener('blur',onBlur);
  }
});
contextBridge.exposeInMainWorld('studio',{
  conversationHistory:true,
  sourceDev:typeof process!=='undefined'&&process.argv.includes('--aimatterlab-dev-title'),
  reserveComposerSend,
  invoke:(method,data)=>{
    if(!methods.has(method)) return Promise.reject(new Error('Unsupported method'));
    return method==='agent.rpc'?composerAgentRpc(data):ipcRenderer.invoke('studio:'+method,data);
  },
  onEvent:(callback)=>{
    const listener=(_event,data)=>callback(data);
    ipcRenderer.on('studio:event',listener);
    return ()=>ipcRenderer.removeListener('studio:event',listener);
  }
});
