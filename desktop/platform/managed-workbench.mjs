import {createManagedComputeAliases,resourceFingerprint} from '../../backend/main/compute/managed-compute-aliases.mjs';
import {createManagedComputeServices} from '../../backend/main/compute/managed-compute-services.mjs';
import {createManagedComputeResources} from '../../backend/main/compute/managed-compute-resources.mjs';
import {createManagedComputeConsole} from '../../backend/main/compute/managed-compute-console.mjs';
import {createManagedSchedules} from '../../backend/main/compute/managed-schedules.mjs';
import {createMonitorAttention} from '../../backend/main/compute/monitor-attention.mjs';
import {createScheduleDelegations,createRunActionIntents,runActionTarget} from '../../backend/main/compute/schedule-delegation.mjs';
import {taskForRecordIndex} from '../../backend/main/compute/worker-service-version.mjs';
import {taskWorkerSource,unavailableDesktopTaskSource} from '../../contracts/compute/task-worker-binding.mjs';
import {createManagedComputeTools} from '../../agent/tools/managed-compute-tools.mjs';
import {createComputeSubmitAttempts} from '../../backend/main/compute/managed-compute-attempts.mjs';
import {createAgentWakeDelivery} from '../../agent/sessions/wake-delivery.mjs';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {scheduleOwnerId,parentlessScheduleProject} from './schedule-owner.mjs';
import {resourceSessionWorkspaceTool} from '../../backend/main/workspace/resource-workspace.mjs';
import {registerManagedRunRecords} from './managed-run-records.mjs';
import {createRoadmapSubmissionTools} from '../../agent/tools/roadmap-submission.mjs';
import {checkManagedRoadmapDirection,managedRoadmapResolver} from './managed-roadmap-delegation.mjs';

function fields(value,expected) {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==expected.length||
     expected.some(key=>!Object.hasOwn(value,key)))throw Error('invalid_managed_resource_request');
}
export function createManagedWorkbench({managedServices,catalog,profiles,registration,terminal,projectSkills,resourceActivity,projectAccess,
 records,workflow,agents,privateAccess,workerSource,sshTransportSource,handle,notify,dispatch,announce=()=>{},
 worker,conversationTerminals,closeSsh,assertConnectionIdle,resourceWorkspace,terminalAuthorization,developerCompute,hostedServiceReplaced,
 onConnectionLost,onConnectionReplaced,english=()=>false,resourceChoiceTitle=()=>'选择本次操作的计算资源',getPresetOverlay=()=>null,roadmapController,roadmapDirectionTimeoutMs}) {
  const delegations=createScheduleDelegations(catalog),runIntents=createRunActionIntents();
  let schedules;
  const named=notice=>({...notice,resourceName:resourceActivity.label(notice.profileId)||notice.profileId});
  const attention=createMonitorAttention({catalog,announce:notice=>announce(named(notice))});
  const updated=()=>{if(schedules)attention.reconcile(schedules.snapshot().sources);notify();};
  const submitAttempts=createComputeSubmitAttempts({catalog,onChange:row=>{
    notify();
    if(row?.toolCallId)agents.bridge?.(row.provider,row.threadId)?.refreshToolReceipt?.(row);
  }});
  function runProject(scope,ref) {
    const direct=resourceActivity.runProject(scope,ref.sourceId,ref.runId);
    if(direct||!ref.readStatus)return direct;
    const attempt=submitAttempts.originalAttempt(scope,ref);
    return attempt?.workerProjectId??attempt?.projectId;
  }
  function authorizeRun(scope,{sourceId,runId,kind,resourceId,readStatus},task=records.bound(scope.provider,scope.threadId)) {
    if(!scope.threadId||(task?.id??null)!==(scope.taskId??null))return null;
    const recorded=resourceActivity.runKind(scope,sourceId,runId);
    if(recorded)return !kind||recorded===kind?recorded:null;
    if(readStatus){
      const kinds=(kind?[kind]:['run','cluster-run']).filter(kind=>submitAttempts.originalAttempt(scope,{sourceId,runId,kind,resourceId}));
      if(kinds.length===1)return kinds[0];
    }
    if(!task)return null;
    if((task.authoring?.projectId||task.projectId)!==scope.projectId||taskForRecordIndex(task).workerSourceId!==sourceId)return null;
    const artifacts=(task.artifacts||[]).filter(a=>a.id===runId&&['run','cluster-run'].includes(a.kind)&&(!kind||a.kind===kind));
    return artifacts.length===1?artifacts[0].kind:null;
  }
  const liveHumanTurn=scope=>agents.turnOrigin(scope.provider,scope.threadId)==='human'&&agents.isBusy(scope.provider,scope.threadId);
  const runApprovalTurn=(scope,ref)=>agents.requestOperationApproval&&liveHumanTurn(scope)?runIntents.confirmationTurn(scope,ref):undefined;
  function permitsRunAction(scope,action,runId,resourceId,sourceId) {
    if(!liveHumanTurn(scope))return false;
    const task=records.bound(scope.provider,scope.threadId),available=new Map();
    for(const run of resourceActivity.runsFor(scope))available.set(JSON.stringify([run.sourceId,run.runId]),run);
    const taskSourceId=task&&taskForRecordIndex(task).workerSourceId;
    if(taskSourceId)for(const item of task.artifacts||[]){
      if(['run','cluster-run'].includes(item.kind))available.set(JSON.stringify([taskSourceId,item.id]),{sourceId:taskSourceId,runId:item.id});
    }
    const candidates=[...available.values()],target=runActionTarget(resources.snapshot(),resourceId);
    return runIntents.permits(scope,action,runId,candidates,target,{sourceId,resourceId})||
      action==='validate'&&runIntents.permits(scope,'submit',runId,candidates,target,{sourceId,resourceId});
  }
  const resources=createManagedComputeResources({terminal,profiles,selectionCatalog:catalog,aliases:createManagedComputeAliases({projectSkills}),
    services:managedServices??createManagedComputeServices({connections:terminal.connections,registration,source:workerSource,transportSource:sshTransportSource}),
    resourceWorkspace,serviceRegistration:registration,terminalAuthorization,developerCompute,onConnectionLost,onConnectionReplaced,
    submitAttempts,runTurnIdentity:runIntents.turnIdentity,runChatTurnIdentity:scope=>agents.historySession?.(scope.provider,scope.threadId)?.turn?.id,
    restoreOwner:({provider,threadId})=>{
      if(records.deleted(provider,threadId)||!records.conversation(provider,threadId)&&!records.bound(provider,threadId))return null;
      return workflow.currentFor(provider,threadId);
    },
    allowLocalCompute:false,
    taskSource:scope=>taskWorkerSource(records.bound(scope.provider,scope.threadId)),
    workflowSourceUnavailable:scope=>scope.taskId?unavailableDesktopTaskSource(records.read(scope.taskId)):null,
    offerResourcePicker:typeof agents.requestComputeResource==='function',
    authorizeTerminal:(scope,resource)=>projectAccess.terminalDecision(scope,resource),
    terminalPolicyRevision:(scope,resource)=>projectAccess.terminalRevision(scope,resource),
    requestTerminalApproval:agents.requestOperationApproval?(scope,resource,access,options)=>{
      const message=english()?'Allow this conversation to use the selected SSH capability?':'允许此会话使用以下 SSH 能力？';
      const details={resource:resource.name,resource_id:resource.resourceId,access,account:resource.workspace.account,
        host:resource.workspace.hostname,workspace:resource.workspace.root};
      return agents.requestOperationApproval(scope,{message,details},options);
    }:undefined,
    authorizeRun:(scope,args)=>!!authorizeRun(scope,args),
    runProject,
    authorizeRunAction:(scope,{action,runId,resourceId,sourceId})=>permitsRunAction(scope,action,runId,resourceId,sourceId),
    requestPaidQueueApproval:agents.requestOperationApproval?(scope,details,options)=>agents.requestOperationApproval(scope,{
      message:english()?'Authorize this paid queue for the specified job and allocation?':'允许本次作业使用所示付费队列和资源额度？',details
    },options):undefined,
    requestRunApproval:agents.requestOperationApproval?async(scope,ref,run,resource,{signal})=>{
      const turn=runApprovalTurn(scope,ref);
      if(!turn)throw Error('managed_run_user_instruction_required');
      const labels={validate:['Validate this run?','允许校验此作业？'],submit:['Submit this run?','允许提交此作业？'],cancel:['Cancel this run?','允许取消此作业？']};
      const message=labels[ref.action][english()?0:1];
      const details={resource:resource.name,resource_id:ref.resourceId,run_id:ref.runId,action:ref.action,status:run.status,
        ...run.name?{name:run.name}:{},...run.job_id?{job_id:run.job_id}:{},...run.engine?{engine:run.engine}:{},
        ...run.environment_id?{environment_id:run.environment_id}:{},...run.cluster_id?{cluster_id:run.cluster_id}:{},
        ...run.resources?{resources:run.resources}:{},...run.max_seconds?{max_seconds:run.max_seconds}:{}};
      await agents.requestOperationApproval(scope,{message,details},{signal});
      return ()=>!signal?.aborted&&runApprovalTurn(scope,ref)===turn;
    }:undefined,
    authorizeSchedule:(scope,{sourceId,scheduleId})=>!!schedules?.snapshot().sources.find(s=>s.id===sourceId)?.schedules.some(p=>
       p.id===scheduleId&&p.scope.taskId===scheduleOwnerId(scope)&&p.scope.provider===scope.provider&&p.scope.threadId===scope.threadId&&
       p.scope.projectId===(p.scope.runId?resourceActivity.runProject(scope,sourceId,p.scope.runId)||scope.projectId:parentlessScheduleProject(scope))),
    onAcquired:(scope,resource)=>{resourceActivity.acquired(scope,resource);notify();},
    onChange:notify,busy:scope=>agents.isBusy(scope.provider,scope.threadId)});
  function authorizedWake(event) {
    const {scope}=event;
    const owner=()=>{
      const chat=records.conversation(scope.provider,scope.threadId);
      if(!chat)return null;
      const task=records.bound(scope.provider,scope.threadId);
      return {provider:scope.provider,threadId:scope.threadId,projectId:task?.authoring?.projectId||task?.projectId||chat.projectId||null,taskId:task?.id??null};
    };
    const selected=owner();
    const checkCurrent=()=>{
      const live=owner();
      if(!live||!selected||live.projectId!==selected.projectId||live.taskId!==selected.taskId||scheduleOwnerId(live)!==scope.taskId)return false;
      const row=schedules.snapshot().sources.find(s=>s.id===event.sourceId)?.schedules.find(p=>p.id===event.scheduleId);
      const expected=scope.runId?resourceActivity.runProject(live,event.sourceId,scope.runId)||live.projectId:parentlessScheduleProject(live);
      return expected===scope.projectId&&!!row&&row.stopRequestedAt==null&&!row.stopNeedsConfirmation;
    };
    return checkCurrent()&&resources.eligibleForWake({...selected,checkCurrent},event.sourceId);
  }
  const wake=createAgentWakeDelivery({catalog,agents,dispatch,canWake:authorizedWake,runProject:(scope,sourceId,runId)=>resourceActivity.runProject(scope,sourceId,runId)});
  schedules=createManagedSchedules({catalog,listSources:()=>resources.listSources({scheduleReady:true}),wake,onChange:updated});
  const computeTools=createManagedComputeTools({resources,schedules,assertWorkflow:scope=>workflow.assertScope(scope),
    getPresetOverlay,
    requestResourceChoice:agents.requestComputeResource?(scope,receipt,{confirm,...options})=>
      agents.requestComputeResource(scope,receipt,{...options,title:resourceChoiceTitle(),
        confirm:answer=>workflow.runForScope(scope,()=>confirm(answer))}):undefined,
    authorizeTask:async(task,scope)=>{if(task.customCv?.id&&(await privateAccess.assertTask(task,scope.provider)).definitionOnly)throw Error('managed_compute_private_task_scope');},
    assertScheduleIntent:(scope,action,args)=>{
      if(action==='upsert'&&agents.turnOrigin(scope.provider,scope.threadId)==='service')throw Error('managed_schedule_user_renewal_required');
      return delegations.assert(scope,action,args);
    },
    requestScheduleApproval:agents.requestOperationApproval?async(scope,action,args,details,{signal})=>{
      const current=()=>liveHumanTurn(scope)&&!signal?.aborted&&delegations.confirmationTurn(scope,action,args);
      const intent=current();
      if(!intent)throw Error('managed_schedule_task_delegation_required');
      const resource=resources.snapshot().find(resource=>resource.resourceId===args.resource_id);
      if(!resource)throw Error('managed_compute_resource_unavailable');
      const message=action==='stop'?(english()?'Stop this schedule?':'允许停止此定时任务？'):
        (english()?'Save this schedule on the selected resource?':'允许在所选资源上保存此定时任务？');
      await agents.requestOperationApproval(scope,{message,details:{resource:resource.name,resource_id:args.resource_id,...details}},{signal});
      return {intent,assert(){if(current()!==intent)throw Error('managed_schedule_task_delegation_required');}};
    }:undefined,
    assertRunIntent:(scope,action,args,sourceId)=>{
      const {run_id:runId,resource_id:resourceId}=args;
      if(!permitsRunAction(scope,action,runId,resourceId,sourceId)&&!runApprovalTurn(scope,{action,runId,resourceId,sourceId}))throw Error('managed_run_user_instruction_required');
    },
    runProject:({scope,...ref})=>runProject(scope,ref),
    assertRunSource:({scope,...ref})=>authorizeRun(scope,ref),
    captureRunPreparation:scope=>liveHumanTurn(scope)?runIntents.capturePreparation(scope):undefined,
    nextObservationStartedAt:resourceActivity.nextObservationStartedAt,
    onRunObserved:entry=>{
      const wasLinked=entry.operation==='prepare'&&!!authorizeRun(entry.scope,{sourceId:entry.sourceId,runId:entry.runId});
      const original=entry.operation==='status'&&submitAttempts.originalAttempt(entry.scope,entry);
      resourceActivity.recordRun(original?{...entry,workerProjectId:original.workerProjectId??original.projectId,
       scope:{...entry.scope,threadId:original.threadId,taskId:original.taskId,projectId:original.projectId}}:entry);
      notify();void schedules.refresh(entry.sourceId).catch(()=>{});
      return !wasLinked;
    }
  });
  const roadmap=roadmapController&&resourceWorkspace&&createRoadmapSubmissionTools({agents,workflow,records,catalog,controller:roadmapController,directionTimeoutMs:roadmapDirectionTimeoutMs,
    checkResource:options=>checkManagedRoadmapDirection({resources,...options}),
   resolve:options=>managedRoadmapResolver({resources,resourceWorkspace,...options})});
  const desktopTools=resourceWorkspace?{
    ...computeTools,
    tools:()=>[...computeTools.tools(),resourceSessionWorkspaceTool,...(roadmap?.tools()??[])],
    owns:name=>name===resourceSessionWorkspaceTool.name||!!roadmap?.owns(name)||computeTools.owns(name),
    call:(name,args,scope,options)=>name===resourceSessionWorkspaceTool.name?resourceWorkspace.callSessionTool(args,scope):
     roadmap?.owns(name)?roadmap.call(name,args,scope,options):computeTools.call(name,args,scope,options),
  }:computeTools;

  function descriptor(resource) {
    const config=profiles.read({id:resource.profileId});
    if(config.version!==resource.profileVersion)throw Error('managed_compute_profile_changed');
    return {...resource,targetFingerprint:resourceFingerprint(config)};
  }
  function snapshot() {
    const projectPolicies=projectAccess.displaySnapshot();
    const published=resources.snapshot().map(row=>{
      const detail=descriptor(row),style=resourceActivity.style(row);
      return {...row,color:style.color,serviceReady:!row.verificationPending&&row.serviceStatus==='ready',terminalReady:!row.verificationPending&&row.kind==='ssh',
        authorizedProjects:projectPolicies.projects(detail)};
    });
    const historicalRunSources=resources.listSources({historicalRuns:true});
    const conversations=new Map();
    const permitsRunConversation=row=>{
      const key=JSON.stringify([row.provider,row.threadId]);
      if(!conversations.has(key))conversations.set(key,{chat:records.conversation(row.provider,row.threadId)});
      const state=conversations.get(key);
      if(!state.chat||(state.chat.projectId??null)!==(row.projectId??null)||state.chat.taskId)return false;
      state.active??=!records.deleted(row.provider,row.threadId);
      if(!state.active)return false;
      if(!Object.hasOwn(state,'task'))state.task=records.bound(row.provider,row.threadId);
      return !!authorizeRun(row,row,state.task);
    };
    const {sources}=schedules.snapshot();
    return {...resourceActivity.snapshot({resources:published,sources,historicalRunSources,turns:agents.turnStates(),
      tasks:sources.length?records.tasks().map(taskForRecordIndex):[],permitsRunConversation}),notices:attention.list().map(named)};
  }
  const consoleView=createManagedComputeConsole({profiles,terminal,resources,conversationTerminals,records,catalog,registration,worker,closeSsh,allowLocalCompute:false,assertConnectionIdle,notify});
  const consoleSnapshot=()=>{
    const projectPolicies=projectAccess.displaySnapshot();
    return consoleView.snapshot({projectAccess:resource=>projectPolicies.decisions(descriptor(resource))});
  };
  handle('compute.console.snapshot',value=>{fields(value,[]);return consoleSnapshot();});
  handle('compute.console.refresh',async value=>{fields(value,[]);await consoleView.refresh();return consoleSnapshot();});
  handle('compute.console.release',value=>consoleView.release(value));
  handle('compute.console.disconnectSsh',value=>consoleView.disconnectSsh(value));
  handle('compute.managed.snapshot',value=>{fields(value,[]);return snapshot();});
  handle('compute.managed.observeToolRun',async value=>{
    const selectedOwner=()=>workflow.selectedOwner();
    if(value&&Object.hasOwn(value,'attemptId')){
      fields(value,['attemptId']);
      return submitAttempts.observeRecoveredRun(value.attemptId,selectedOwner,resources.serviceRequest);
    }
    fields(value,['toolCallId']);
    return submitAttempts.observeToolRun(value.toolCallId,selectedOwner,resources.serviceRequest);
  });
  registerManagedRunRecords({handle,desktopRunSource:resources.desktopRunSource,bundledRuntimeId:()=>worker?.bundledRuntimeId,
    onInspect:sourceId=>{void schedules.refresh(sourceId).catch(()=>{});}});
  handle('compute.managed.refresh',async value=>{fields(value,[]);await schedules.refresh();return snapshot();});
  handle('compute.managed.publish',value=>resources.publish(value));
  handle('compute.managed.configureService',value=>resources.configureService(value));
  handle('compute.managed.serviceStatus',value=>resources.serviceStatus(value));
  handle('compute.managed.reviewServiceUpdate',value=>resources.reviewServiceUpdate(value));
  handle('compute.managed.updateService',async value=>{
    assertConnectionIdle?.(value);
    const updated=await resources.updateService(value);
    hostedServiceReplaced?.(value);
    return updated;
  });
  function setProjectAccess(value, ref) {
    fields(value,['resourceId','projectId','allowed']);
    if(!catalog.get('projects',value.projectId)&&!catalog.list('workspace-index').some(p=>p.id===value.projectId)&&
       !records.conversations().some(c=>c.projectId===value.projectId))throw Error('unknown_desktop_project');
    const target=resources.snapshot().find(row=>row.resourceId===value.resourceId);
    if(!target||ref&&['connectionId','profileId','profileVersion'].some(key=>ref[key]!==target[key]))throw Error('managed_compute_resource_unavailable');
    const result=projectAccess.set(value.projectId,descriptor(target),value.allowed);notify();return result;
  }
  handle('compute.managed.projectAccess',value=>setProjectAccess(value));
  handle('compute.console.projectAccess',async value=>{
    fields(value,['connectionId','profileId','profileVersion','projectId','allowed']);
    const {connectionId,profileId,profileVersion,projectId,allowed}=value;
    const state=await terminal.connections.state({connectionId});
    if(state.connectionId!==connectionId||state.profileId!==profileId||state.profileVersion!==profileVersion||
       state.status!=='authenticated'||state.authentication!=='verified'||!state.capabilities.multiplex)throw Error('managed_compute_resource_unavailable');
    return setProjectAccess({resourceId:'ssh:'+profileId,projectId,allowed},value);
  });
  handle('compute.managed.scheduleDetails',value=>{fields(value,['sourceId','scheduleId']);return schedules.status(value);});
  handle('compute.managed.acknowledgeNotice',value=>{fields(value,['id']);const result=attention.acknowledge(value.id);notify();return result;});
  handle('compute.managed.observeOnce',value=>{fields(value,['sourceId','scheduleId','requestId']);return schedules.observeOnce(value);});
  handle('compute.managed.stopSchedule',value=>{fields(value,['sourceId','scheduleId']);return schedules.stop(value);});
  function userMessage({provider,method,params={}}) {
    if(!['turn/start','turn/steer'].includes(method)||typeof params.threadId!=='string'||!Array.isArray(params.input))return;
    const text=params.input[0]?.type==='text'&&typeof params.input[0].text==='string'?params.input[0].text:'';
    const owner=workflow.currentFor(provider,params.threadId);
    const value={...owner,provider,threadId:params.threadId,text,planningMode:params.planningMode===true,turnId:params.studioTurnRequestId||randomUUID()};
    if(text.trim()){resources.recordUserTurn(value);delegations.record(value);}
    runIntents.record(value);
  }
  function conversationComputeState(scope){
    const {history,attempts}=submitAttempts.conversationState(scope);
    return {observations:resourceActivity.modelObservations(scope,history),attempts};
  }
  function resolveObservedRoadmap(owner,task,original,guard,origin){
    const checkCurrent=()=>{try{guard();return true;}catch{return false;}};
    return managedRoadmapResolver({resources,resourceWorkspace,scope:{...owner,checkCurrent}})({task,original,guard,origin});
  }
  return {resources,schedules,desktopTools,userMessage,conversationComputeState,roadmapFirstSave:roadmap?.firstSave,resolveObservedRoadmap,
   captureRoadmapResource(provider,threadId){
     const captured=resources.capture(provider,threadId),bindings=Object.freeze(captured.roadmapBindings.filter(row=>row.service));
     return Object.freeze({bindings,assertCurrent(){
      captured.assertCurrent();
      const now=resources.capture(provider,threadId).roadmapBindings.filter(row=>row.service);
      if(!equal(now,bindings))throw Error('The original authorized job-service selection changed');
     }});
    }};
}
