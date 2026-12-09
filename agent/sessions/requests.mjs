/** Agent input assembly and acknowledgment; all task/state effects use injected backend ports. */
import path from 'node:path';
import {manifestRequestId,prepareManifestWorkflow,skillDigests,summarizeResources,withTurnInputManifest} from './turn-input-manifest.mjs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {assertRpc} from '../../contracts/transport-policy.mjs';
import {providerId} from '../providers/contracts.mjs';
import {API_PROVIDER_GROUPS} from '../../contracts/agent/model-profiles.mjs';
import {isWorkspaceContext,visibleUserText} from '../../contracts/agent/user-message.mjs';

import {ensureTaskAuthoring} from '../../backend/main/workspace/task-authoring.mjs';
import {draftUsedAnotherConnection} from '../../backend/main/workspace/draft-project-recovery.mjs';
import {isConversationDraft} from '../../backend/main/workspace/workflow-draft-tool.mjs';
import {formatPreparedTaskTurn,formatConversationState} from '../context/task-turn-context.mjs';
import {toolGuidanceTarget} from '../../backend/main/compute/tool-guidance-target.mjs';
import {terminalOnlyTurn} from './terminal-turn.mjs';
import {definitionContextMatches,ensureDefinitionContext} from './private-conversation-context.mjs';
import {resumeConversationContext} from './conversation-recovery.mjs';
import {currentPrivateTurn} from '../context/private-task-context.mjs';
import {conversationDraftContext,interactionFlags,interactionModeContext} from '../context/interaction-mode.mjs';
import {deliverScientificTurn} from './scientific-turn.mjs';
import {sourceContext} from '../context/source-context.mjs';
import {localSkills} from '../skills/skills.mjs';
import {selectedSkillContext} from '../skills/skill-context.mjs';
import {managedToolSkillContext} from '../skills/managed-tool-context.mjs';
import {delegatedRoadmapRevision} from '../../backend/main/workspace/roadmap-delegated-plan.mjs';

export function createAgentRequests({runtime,getAttachments,verifyEvidence}){
 async function request({provider,method,params={}},{notification,queued,composerSend}={}){
 const {agents,catalog,taskRecords,titleReviews,workflowContext,privateAccess,worker,sharedTerminal,resourceRouting,captureRoadmapResource,conversationTerminals,conversationDraft,authoringAuthorization,baseWorkspace,scientificSkills,setupInstructions,projectSkills,bundledSkillRoot,studioSkillRoots,managedSkillRoots,managedSkillEntries,managedSkillRecords,skillGuidanceScope,assertIdleAgent,recordUserTurn,emit,openUrl,root,app}=runtime();
 providerId(provider);assertRpc(method);
 function restoreTitleProgress(result){
  if(params.includeTurns&&result.thread?.id===params.threadId)titleReviews?.restore(provider,result.thread);
  return result;
 }
 if(method==='thread/read'&&API_PROVIDER_GROUPS.includes(provider))return restoreTitleProgress(await agents.rpc(provider,method,params));
 const userParams=params;
 const turnFlags=['turn/start','turn/steer'].includes(method)?interactionFlags(params):null;
 const resource=resourceRouting?.capture(provider,params.threadId),selectedSsh=['ssh-terminal','ssh-connection'].includes(resource?.selection?.kind)?resource.selection:null;
 if(turnFlags)resourceRouting?.assertHandoffComplete?.(provider,params.threadId);
 const {studioSkillId,studioTurnRequestId,studioInitialProjectId,studioPlanningThread,studioAttachmentDraftId,studioAttachments,studioToolContext,...protocolParams}=params;params=protocolParams;
 if(studioPlanningThread!==undefined&&(method!=='thread/start'||typeof studioPlanningThread!=='boolean'))throw Error('Planning thread intent belongs to a new conversation');
 if(studioAttachmentDraftId!==undefined&&(method!=='thread/start'||typeof studioAttachmentDraftId!=='string'||!/^[\da-f-]{36}$/i.test(studioAttachmentDraftId)))throw Error('附件草稿与新对话不匹配。');
 if(studioAttachments!==undefined&&(method!=='turn/start'||!Array.isArray(studioAttachments)))throw Error('附件仅可随新一轮消息发送。');
 const attachmentOwner={provider,threadId:params.threadId};
 const files=studioAttachments?.length?getAttachments().refsFor(attachmentOwner,studioAttachments):[];
 if(studioInitialProjectId!==undefined&&method!=='thread/start')throw Error('An initial project belongs to a new conversation');
 if(studioTurnRequestId!==undefined&&(typeof studioTurnRequestId!=='string'||!/^[A-Za-z0-9_-]{8,128}$/.test(studioTurnRequestId)))throw Error('Invalid turn request identity');
 const turnRequestId=method==='turn/start'?manifestRequestId(studioTurnRequestId??params.clientUserMessageId):null;
 if(studioSkillId!==undefined&&(typeof studioSkillId!=='string'||!scientificSkills.router.routes.has(studioSkillId)))throw Error('Choose a listed scientific function');
 const reservedShell=method==='thread/start'?conversationTerminals?.pendingForNewConversation(provider):null;
 const trustedComposer=composerSend&&!queued&&!notification&&method==='turn/start'&&turnFlags?.reviewMode!==true&&
   composerSend.request===userParams.input?.[0]?.text&&composerSend.requestId===studioTurnRequestId;
 let roadmapResource=null;
  if(trustedComposer){
   try{roadmapResource=captureRoadmapResource?.(provider,params.threadId)??null;}
   catch{/* An unavailable resource witness is not a reason to block ordinary chat. */}
  }
 const originalOwner=trustedComposer?workflowContext.currentFor?.(provider,params.threadId):null;
 let roadmapRevision=null;
  if(originalOwner?.taskId){
   try{roadmapRevision=structuredClone(delegatedRoadmapRevision(taskRecords.read(originalOwner.taskId)));}
   catch{/* A malformed original graph cannot bind a submit; ordinary chat still works. */}
  }
 let ticket,skillContext,skillKey,modelCurrent,manifestWorkflow,terminalOnly=false,definitionOnlyTurn=false;
 const selectedSkills=[];let manifestResources=summarizeResources(resource),cancelDraftTurn,cancelRoadmapSend;
 const captureWorkflow=(workflow,block,receipt)=>{manifestWorkflow=prepareManifestWorkflow(workflow,{block,receipt});};
 const check=()=>{queued?.assertCurrent();resource?.assertCurrent();if(ticket)workflowContext.assert(ticket);modelCurrent?.();};
 const recordUser=()=>{if(turnFlags&&!notification)recordUserTurn?.({provider,method,params:{...userParams,threadId:params.threadId}});};
 const selectedTerminalReady=async()=>{const status=await resourceRouting.readiness(provider,params.threadId);check();if(status?.status!=='ready'||status.resource?.selectionId!==selectedSsh.selectionId)throw Error('请先将所选 SSH 终端交接给当前对话；不会改用其他计算资源。');};
 const synchronize=async()=>{check();await workflowContext.synchronize(ticket,(p,context)=>agents.selectContext(p,context));check();};
 const resumeCodex=()=>resumeConversationContext({records:taskRecords,workflowContext,agents,attachments:getAttachments?.(),ticket,threadId:params.threadId,model:params.model,excludeTurns:params.excludeTurns===true,publish:event=>emit('studio:event',event)});
 const needsTurnResume=()=>provider==='codex'&&!agents.threadReady(params.threadId)&&!notification;
 const requestTurnResume=()=>queued
  ?agents.rpc(provider,'thread/resume',{threadId:params.threadId,...params.model?{model:params.model}:{}},{assertCurrent:check})
  :resumeCodex();
 function acceptTurnResume(resumed){
  if(queued){
   check();if(resumed?.thread?.id!==params.threadId)throw Error('Queued turn requires the original conversation');
   return;
  }
  ticket=resumed.ticket;check();
  if(resumed.result.studioRecovery?.status==='required')return resumed.result;
  params={...params,threadId:resumed.result.thread.id};
 }
 if(['thread/start','thread/resume','turn/start'].includes(method)){
  if(agents?.runInConversation)agents.assertContextIdle();else assertIdleAgent();
  if(method==='turn/start'){scientificSkills.clearManagedSelection?.(provider,params.threadId);setupInstructions?.clear?.(provider,params.threadId);}ticket=workflowContext.begin(provider,method==='thread/start'?null:params.threadId,studioInitialProjectId);
  if(method==='turn/start')recordUser();
  if(method!=='thread/start'&&!queued){await conversationTerminals?.acquire(provider,workflowContext.current());check();}
  await synchronize();
 }
 const managed=Array.isArray(resource?.resources);
 const managedOnly=managed&&turnFlags&&!resourceRouting.scopedWorkerConnection?.({...workflowContext.current(),sessionId:workflowContext.sessionId?.(),checkCurrent:()=>{try{check();return true;}catch{return false;}}});
 if(method==='turn/start'&&API_PROVIDER_GROUPS.includes(provider))modelCurrent=agents.prepareApiTurnModel?.(provider,params)??agents.bridge?.(provider)?.prepareTurnModel?.(params);
  if(selectedSsh&&['turn/start','turn/steer'].includes(method)){await selectedTerminalReady();terminalOnly=resourceRouting.workerSelected?.(provider,params.threadId)!==true;}
 else terminalOnly=!managed&&['turn/start','turn/steer'].includes(method)&&!worker.providerConnection(provider)&&sharedTerminal.hasCurrentGrant(provider);
 if(method==='turn/steer'&&terminalOnly)params=terminalOnlyTurn(params,{provider,resource:selectedSsh});
 if(method==='turn/steer'&&!terminalOnly){
  // A draft saved during this reply doesn't change the steering scope.
   const bound=taskRecords.bound(provider,params.threadId),task=bound?.conversationDraft&&workflowContext.activeTasks?.get(provider)!==bound.id?null:bound;
   const {planningMode,reviewMode,studioTaskId,...rest}=params;
  if(studioTaskId!==undefined&&studioTaskId!==task?.id)throw Error('Task is not bound to this conversation');
  if(turnFlags.reviewMode)throw Error('Review requires a new workflow turn');
  definitionOnlyTurn=!!(task&&(!managedOnly||task.customCv?.id)&&(worker.connection||!task.conversationDraft||!isConversationDraft(task))&&(await privateAccess.assertTask(task,provider)).definitionOnly);
  check();
  if(definitionOnlyTurn){
   if(!definitionContextMatches(task))throw Error('Continue this private definition in a new turn to establish its isolated context');
   const {expectedTurnId,...privateRequest}=rest;
   params={...currentPrivateTurn(privateRequest,task,{planningMode:turnFlags.planningMode}),expectedTurnId};
  }else{
   params={...rest,input:[...(rest.input||[]),{type:'text',text:interactionModeContext({...turnFlags,scope:task?'workflow':'chat'})+(task?'\nstudioTaskId: '+task.id:'')}]};
  }
 }
 if(method==='turn/start'&&!terminalOnly){
  let task=taskRecords.bound(provider,params.threadId);
  if(task&&(!managedOnly||task.customCv?.id)&&(worker.connection||!task.conversationDraft||!isConversationDraft(task))){const access=await privateAccess.assertTask(task,provider);check();if(access.definitionOnly){
   if(files.length)throw Error('当前会话只共享私有定义，请在允许分享文件的会话发送附件。');
   if(params.reviewMode===true)throw Error('Current sharing covers only this private definition; full workflow review needs separately selected input-file permission');
   const {planningMode,studioTaskId,reviewMode,...privateParams}=params;currentPrivateTurn(privateParams,task,{planningMode:turnFlags.planningMode});
   if(notification||queued&&!definitionContextMatches(task))throw Error('Definition-only sharing requires an isolated model context explicitly opened for the private definition');
   const clean=await ensureDefinitionContext({records:taskRecords,workflowContext,agents,task,ticket,model:params.model,publish:event=>emit('studio:event',event)});ticket=clean.ticket;check();params={...params,threadId:clean.task.threadId};definitionOnlyTurn=true;
  }}
 }
 skillKey=provider+':'+params.threadId;
 if(method==='turn/start'&&terminalOnly){
  params=terminalOnlyTurn(params,{provider,resource:selectedSsh});check();
  if(needsTurnResume()){
   const recovery=acceptTurnResume(await requestTurnResume());
   if(recovery)return recovery;
  }
  if(selectedSsh)await selectedTerminalReady();else if(!sharedTerminal.hasCurrentGrant(provider))throw Error('终端交接所属会话已变化，请在当前对话重新交接。');
 }
 if(method==='turn/start'&&!terminalOnly){
  const before=taskRecords.bound(provider,params.threadId);let definitionOnly=definitionOnlyTurn||!!before?.customCv?.id;if(before&&worker.connection&&(!managedOnly||definitionOnly)){definitionOnly=(await privateAccess.assertTask(before,provider)).definitionOnly;check();}
  if(definitionOnly&&params.reviewMode===true)throw Error('Current sharing covers only this private definition; full workflow review needs separately selected input-file permission');
  const text=visibleUserText(params.input||[],{hideComposerGuidance:false});
  if(managedOnly&&params.reviewMode===true)throw Error('Connect the original workflow worker before reviewing its scientific inputs');
  const localDraftOnly=before?.conversationDraft===true&&isConversationDraft(before)&&before.workspaceChoice==='pending'&&!turnFlags.reviewMode;
  let projectMissing=false;
  const authoring=definitionOnly||notification||managedOnly||localDraftOnly?null:await ensureTaskAuthoring(taskRecords,worker,{provider,threadId:params.threadId,taskId:params.studioTaskId,text,allowExplicitInputs:params.reviewMode!==true,assertCurrent:check,authorization:authoringAuthorization,baseWorkspace}).catch(error=>{
   if(error.message!=='managed_compute_project_missing')throw error;
   projectMissing=true;
   return null;
  });check();
  if(projectMissing){
   const different=draftUsedAnotherConnection({catalog,projectId:before?.projectId,currentProfileId:worker.identity?.profileId,inputRoot:before?.authoring?.inputRoot});
   params={...params,input:[...(params.input||[]),{type:'text',text:'[AIMatterLab project observation] The current job service is connected and its project list confirmed project_missing for this draft.'+
    (different?' The saved workspace index confirms this draft used another connection.':'')+
    ' Describe that result. Guide the user to Workspace & files on this draft to choose and confirm a recovery target. Reattaching the current service cannot recover the missing project. Continue independent authorized work without submitting this draft.'}]};
  }
  if(selectedSsh&&!definitionOnly)params={...params,input:[...(params.input||[]),{type:'text',text:'For a requested base workspace on this selected job-service path, use cluster.workspace-setup. When setup_base_workspace is advertised, it can inspect or initialize the workspace from ordinary chat. Use the returned directory and preserve any existing workflow.'}]};
  if(authoring)params={...params,input:[...(params.input||[]).filter((c,i)=>!(i>0&&c.type==='text'&&isWorkspaceContext(c.text))),{type:'text',text:authoring.text}]};
  let bound=taskRecords.bound(provider,params.threadId);if(bound&&(!managedOnly||bound.customCv?.id)&&(!localDraftOnly||worker.connection)){definitionOnly=(await privateAccess.assertTask(bound,provider)).definitionOnly;check();}
  definitionOnlyTurn=definitionOnly;
  const privateReview=params.reviewMode===true;
  await synchronize();
  if(needsTurnResume()){
   const recovery=acceptTurnResume(await requestTurnResume());
   if(recovery)return recovery;
   if(!queued){skillKey=provider+':'+params.threadId;bound=taskRecords.bound(provider,params.threadId);}
  }
  if(managedOnly){
   const prepared=taskRecords.prepareTurnState(provider,params),first=prepared.params.input?.[0];
   if(first?.type!=='text'||typeof first.text!=='string'||!first.text.trim())throw Error('A message is required');
   bound=taskRecords.bound(provider,params.threadId);
   const ownedDraft=isConversationDraft(bound);
   manifestWorkflow=prepareManifestWorkflow(prepared.interaction.workflow,{revision:ownedDraft});
   if(!ownedDraft&&manifestWorkflow)manifestWorkflow.receipt=null;
   const mode=interactionModeContext({...turnFlags,scope:bound?'workflow':'chat'}),taskContext=bound?'\nstudioTaskId: '+bound.id:'';
   const input=[first,{type:'text',text:'[AIMatterLab hosted compute resources]\nUse the authorized managed resource tools for this request. Automatic workspace data is unavailable until its original tool scope is verified.'},...(prepared.params.input||[]).filter(item=>item.type==='skill')];
   if(ownedDraft){
    const workflow={...prepared.interaction.workflow,artifacts:[]};
    params=formatPreparedTaskTurn({params:{...prepared.params,input},interaction:{...prepared.interaction,workflow}},captureWorkflow);
   }else params={...prepared.params,input:[...input,{type:'text',text:mode+taskContext+formatConversationState(prepared.interaction.conversationState)}]};
  }else params=taskRecords.prepareTurn(provider,params,captureWorkflow);
  check();await synchronize();
  if(definitionOnly){params=currentPrivateTurn(params,bound,{review:privateReview,planningMode:turnFlags.planningMode});manifestWorkflow=null;manifestResources=[];}
  // Public software guidance is selected only for the actual current intent.
  const guidanceScope=skillGuidanceScope(provider),readPolicy=await scientificSkills.resolvePolicy(guidanceScope);check();
  // An ordinary unbound chat starts from AGENTS.md and reads its chosen skill via MCP.
  if(studioSkillId||!managedOnly&&(bound||readPolicy.state!=='legacy_unconfigured')){
   const prepareGuidance=()=>scientificSkills.context.prepare(skillKey,provider,{...(definitionOnly?{text,parameters:{},hasWorkflow:false,manualFunction:'pygas.custom-cv'}:{text,parameters:bound?.parameters||{},hasWorkflow:!!bound,planRoadmap:turnFlags.planningMode&&!bound?.roadmap,manualFunction:studioSkillId}),scope:guidanceScope,policy:readPolicy});
   const explicitSetup=!definitionOnly&&studioSkillId&&['installation','setup','toolchain'].includes(scientificSkills.router.routes.get(studioSkillId)?.phase);
   skillContext=await(explicitSetup?setupInstructions.prepare(provider,studioSkillId,prepareGuidance,{retainForTurn:true,assertCurrent:check,checkCurrent:guidanceScope.checkCurrent}):prepareGuidance());check();
   if(!skillContext.guidanceKind&&!definitionOnly&&!managedOnly&&bound?.parameters?.engine&&worker.connection){
    const selectedTarget=toolGuidanceTarget(bound),environment_id=selectedTarget?.kind==='local'?selectedTarget.environmentId:undefined,engine=bound.parameters.engine;
    if(environment_id){const selection={environment_id,engine};let guide;try{guide=await worker.request('POST','/api/runtime-guide',selection);}catch{guide={status:'blocked',reason:'Selected runtime guide unavailable; use an exact selected-engine probe, not an automatic reinstall'};}check();skillContext=scientificSkills.context.mergeRuntime(skillKey,provider,skillContext,guide,selection);}
   }
   if(skillContext.attach||['blocked','permission_required'].includes(skillContext.status))params={...params,input:[...(params.input||[]),{type:'text',text:skillContext.text}]};
   if(!definitionOnly&&!skillContext.guidanceKind)params={...params,input:[...(params.input||[]),{type:'text',text:sourceContext(scientificSkills.sourcesForPolicy(readPolicy))}]};
  }
  const selected=params.input?.some(item=>item.type==='skill');
  const normalRoots=selected&&!definitionOnly?studioSkillRoots():[],registeredRoots=selected?[...normalRoots,...managedSkillRoots()]:[],registered=definitionOnly||!selected?[]:[...localSkills(normalRoots,{policy:readPolicy,projectSkills,bundledRoot:bundledSkillRoot}),...managedSkillEntries(readPolicy)],input=[];
  for(const item of params.input||[]){
   if(item.type==='text')input.push(item);
   else if(item.type==='skill'){
    const managed=!definitionOnly&&managedSkillRecords().find(record=>item.path===path.join(record.snapshot_root,record.delivery_skill.path));
    let context=managed?await managedToolSkillContext({selection:item,record:managed,policy:readPolicy,scope:guidanceScope}):await selectedSkillContext({selection:item,registered,registeredRoots,bundledRoot:bundledSkillRoot,policy:readPolicy,scope:guidanceScope,validatePrivateProfile:async value=>{const validator=app.isPackaged?path.join(process.resourcesPath,'studio-tools','localize-skill.mjs'):path.join(root,'scripts','localize-skill.mjs');return (await import(pathToFileURL(validator).href)).validateProfile(value);}});check();
    if(managed){const identity={id:managed.package_id,version:managed.package_version,root:managed.snapshot_root};context=scientificSkills.bindManagedSelection?.({selection:item,record:managed,context,policy:readPolicy,scope:guidanceScope,assertCurrent:check,currentRecord:()=>managedSkillRecords().find(record=>record.package_id===identity.id&&record.package_version===identity.version&&record.snapshot_root===identity.root)||null})??context;check();}
    selectedSkills.push({id:managed?.package_id||item.name,sha256:createHash('sha256').update(context.text).digest('hex')});
    input.push({type:'text',text:context.text});
   }else if(provider==='codex')input.push(item);else throw Error('Unsupported input content');
  }
  params={...params,input};
 }
 if(!terminalOnly&&!definitionOnlyTurn&&['turn/start','turn/steer'].includes(method)){
  if(resourceRouting?.capture)manifestResources=summarizeResources(resourceRouting.capture(provider,params.threadId));
  const text=resourceRouting?.turnContext?.(provider,params.threadId);if(text&&!params.input?.some(item=>item.type==='text'&&item.text===text))params={...params,input:[...(params.input||[]),{type:'text',text}]};
 }
 if(turnFlags&&!notification&&!definitionOnlyTurn&&!taskRecords.bound(provider,params.threadId)){
   const conversation=taskRecords.conversation?.(provider,params.threadId);
   if(conversation)params={...params,input:[...(params.input||[]),{type:'text',text:conversationDraftContext({planningMode:turnFlags.planningMode,optedOut:conversation.planningOptOut})}]};
  }
  let result;
 try{
  check();
  if(terminalOnly){if(selectedSsh)await selectedTerminalReady();if(!sharedTerminal.hasCurrentGrant(provider))throw Error('终端交接所属会话已变化，请在当前对话重新交接。');}
  const capability=()=>{check();if(selectedSsh&&turnFlags&&(terminalOnly?!sharedTerminal.hasCurrentGrant(provider):resourceRouting.workerSelected(provider,params.threadId)!==true))throw Error('当前请求所属的 SSH 能力授权已变化，不会改用另一通道。');};
  const dispatch=async()=>{
   capability();
   if(files.length){
    if(definitionOnlyTurn)throw Error('附件所属会话或共享范围已变化，请在原对话核对。');
    const scopedEvidence=files.some(file=>file.source);
    if(scopedEvidence&&params.threadId!==attachmentOwner.threadId)throw Error('对话恢复后请重新选择科学证据。');
    if(files.some(file=>file.kind==='image')){
     const catalog=await agents.rpc(provider,'model/list',{});capability();
     const model=catalog.data?.find(row=>row.model===params.model)||catalog.data?.find(row=>row.isDefault);
     if(model?.inputModalities&&!model.inputModalities.includes('image'))throw Error('当前模型只接受文字。请选择支持图片的模型，或移除图片。');
    }
    if(scopedEvidence)await verifyEvidence(attachmentOwner,files);
    capability();params={...params,input:[...params.input,...getAttachments().inputs({provider,threadId:params.threadId},studioAttachments)]};
   }
   if(params.threadId!==userParams.threadId)recordUser();
   const providerRpc=async next=>{
    const invoke=()=>{
      if(method==='turn/start'&&!notification&&!definitionOnlyTurn&&!taskRecords.bound(provider,next.threadId)){

       // Admission is bound to the provider session, not the focused renderer.
        cancelDraftTurn=agents.allowWorkflowDraftForTurn?.(provider,next.threadId,originalOwner?.threadId===next.threadId?composerSend.request:visibleUserText(userParams.input||[],{hideComposerGuidance:false}));
      }
      if(originalOwner&&!terminalOnly&&!definitionOnlyTurn&&originalOwner.threadId===next.threadId){
        const live=workflowContext.currentFor(provider,next.threadId);
        if(live.taskId===originalOwner.taskId&&live.projectId===originalOwner.projectId){
         cancelRoadmapSend=agents.allowRoadmapSend?.(originalOwner,{...composerSend,resource:roadmapResource,revision:roadmapRevision,checkResource:()=>resource?.assertCurrent()});
        }
       }
       return agents.rpc(provider,method,next,...queued?[{assertCurrent:queued.assertCurrent}]:[]);
     };
    const send=()=>method==='turn/start'?withTurnInputManifest({catalog,provider,threadId:next.threadId,requestId:turnRequestId,workflow:manifestWorkflow,sourceInput:next.input,skills:skillDigests(skillContext,selectedSkills),resources:manifestResources,files,publish:event=>emit?.('studio:event',event)},invoke):invoke();
    if(!queued)return send();
    queued.beforeDispatch();
    const receipt=await send();
    if(method==='turn/start'||receipt?.turnId===params.expectedTurnId)queued.accepted(method==='turn/start'?receipt?.turn?.id:receipt.turnId);
    return receipt;
   };
   if(method==='turn/start'&&!notification&&titleReviews&&userParams.input?.[0]?.type==='text'&&userParams.input[0].text?.trim()){
    return titleReviews.dispatch(provider,params,providerRpc,{includeCurrentName:!definitionOnlyTurn&&!terminalOnly});
   }
   const receipt=await providerRpc(params);
   if(method==='turn/steer'&&!definitionOnlyTurn&&receipt?.turnId&&receipt.turnId===params.expectedTurnId){
    capability();
    if(agents.activeTurn?.(provider,params.threadId)===receipt.turnId)recordUser();
   }
   return receipt;
  };
  if(provider==='codex'&&method==='thread/resume'){
   const restored=await resumeCodex();ticket=restored.ticket;result=restored.result;
  }else if(provider==='codex'&&method==='thread/start'&&studioPlanningThread&&conversationDraft){
   result=await conversationDraft.withPlanningThreadStart(agents.sessionIdentity(provider),dispatch);
  }else result=method==='turn/start'?await deliverScientificTurn({provider,key:skillKey,threadId:params.threadId,requestId:studioTurnRequestId||turnRequestId,context:skillContext,manager:scientificSkills.context,dispatch,emit:event=>emit('studio:event',event)}):await dispatch();
  check();
  if(method==='turn/start'&&!result.turn?.id){cancelDraftTurn?.();cancelRoadmapSend?.();}
   if(method==='turn/start'&&!definitionOnlyTurn&&!terminalOnly)taskRecords.confirmTurnContext?.(provider,params.threadId);
 }
 catch(error){cancelDraftTurn?.();cancelRoadmapSend?.();if(method==='turn/start'){setupInstructions?.clear?.(provider,params.threadId);scientificSkills.clearManagedSelection?.(provider,params.threadId);try{check();taskRecords.failedTurn(provider,params.threadId,error);}catch{}}throw error;}
 if(method==='thread/start'){
  if(!result.thread?.id)throw Error('The server did not return a real conversation');
  if(reservedShell&&(result.thread.turns?.length||taskRecords.conversation(provider,result.thread.id)||taskRecords.bound(provider,result.thread.id)))throw Error('A reserved terminal requires a newly created conversation');
  workflowContext.started(ticket,result.thread.id);await conversationTerminals?.acquire(provider,workflowContext.current(),reservedShell);check();await synchronize();
  if(studioAttachmentDraftId)getAttachments().adopt(provider,studioAttachmentDraftId,result.thread.id);
 }
 if(provider==='codex'&&['thread/start','thread/resume'].includes(method)&&result.thread&&params.excludeTurns!==true)catalog.put('thread',result.thread.id,result.thread);
 if(method==='thread/read')return restoreTitleProgress(result);
 if(provider==='codex'&&method==='account/login/start'&&result.authUrl)await openUrl(result.authUrl);
 return result;
 }
 return async function agentRpc(value,options){
  const {provider,method,params={}}=value,{agents}=runtime();
  providerId(provider);assertRpc(method);
  if(method==='turn/steer'&&provider==='kimi')throw Error('Kimi supports queued follow-ups after the current reply');
  if(!agents?.runInConversation)return request(value,options);
  const threadId=params.threadId;
  if(method==='thread/resume'&&agents.isBusy(provider,threadId))return agents.readActive(provider,threadId,method,params);
  if(method==='thread/start'&&agents.sessionIdentity(provider)?.threadId)throw Error('Start a new chat before creating a conversation');
  if(method==='turn/start'&&!threadId)throw Error('A real conversation is required before sending a message');
  return agents.runInConversation(provider,threadId,()=>request(value,options),{claimTurn:method==='turn/start',...options?.notification?{origin:'service'}:{}});
 };
}
