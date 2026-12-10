import {isDeepStrictEqual} from 'node:util';
import {workspaceController} from "./workspaces.mjs";
import {taskOperation} from "./task-operations.mjs";
import {saveDeployment,prepareDeployment} from "./task-deployment.mjs";
import {saveDeploymentDraft,deploymentContext,deploymentWorker} from "./deployment-state.mjs";
import {openDeploymentSession} from "./deployment-session.mjs";
import {executeTask} from "./task-execution.mjs";
import {readTaskInput} from "./task-input-preview.mjs";
import {readTaskPygas,saveTaskPygas,initializeTaskPygas} from "./task-pygas.mjs";
import {restoreTaskWorker} from "../compute/worker-restore.mjs";
import {assertTaskWorker,sameWorkerBinding,taskWorkerSource} from "../../../contracts/compute/task-worker-binding.mjs";
import {taskForRecordIndex} from "../compute/worker-service-version.mjs";
import {readTaskToolDisplay} from './task-tool-display.mjs';
import {draftProjectRecovery} from './draft-project-recovery.mjs';
import {requireTaskRequest} from './review-authority.mjs';
import {createTaskNativeParameters} from './task-native-parameters.mjs';

const WORKSPACE_INDEX='workspace-index';

function workspaceIndexId(workspace){
  const {workerBinding}=workspace;
  const source=taskForRecordIndex({workspace}).workerSourceId??[workerBinding.distribution,workerBinding.root];
  return JSON.stringify(['workspace-source',source,workspace.id]);
}

function indexedWorkspace(catalog,worker,id){
  if(!worker.identity)return;
  let binding;
  try{binding=deploymentWorker(worker);}catch{
    if(worker.identity.kind==='ssh')return;
    // A disconnected legacy local draft can still read its exact saved identity.
  }
  const matches=workspace=>workspace?.id===id&&(binding?sameWorkerBinding(workspace.workerBinding,worker):
    isDeepStrictEqual(workspace.workerBinding,worker.identity));
  if(binding){
    const current=catalog.get?.(WORKSPACE_INDEX,workspaceIndexId({id,workerBinding:binding}));
    if(matches(current))return current;
  }
  // Earlier catalogs keyed records by their path. Check the saved owner before reusing one.
  return catalog.list(WORKSPACE_INDEX).find(matches);
}

export function createWorkflowDraft({records,catalog,worker,workflowContext,authoringAuthorization},value){
  const selected=workflowContext.current();
  const ticket=value?.provider===selected?.provider&&value?.threadId===selected?.threadId?authoringAuthorization?.begin?.():null;
  try{
    let task=records.create(value);
    if(task.workflowVersion===2&&!task.authoring&&task.workspaceChoice===undefined){
      const workspace=indexedWorkspace(catalog,worker,task.projectId);
      task.workspaceChoice=workspace?'workspace':'pending';
      if(workspace)task.workspace=workspace;
      task=records.save(task);
    }
    authoringAuthorization?.commit?.(ticket,task);
    return task;
  }catch(error){authoringAuthorization?.abort?.(ticket);throw error;}
}

/** Register application operations through the host's existing trusted IPC port. */
export function registerWorkspaceTaskRoutes({
  handle,records,catalog,worker,workflowContext,agents,assertIdle,authoringAuthorization,groups,packages,
  getSettings,getLocalReview=()=>undefined,approvePaidQueue,chooseFile,emit=()=>{},getPresetOverlay=()=>null,selectedResource=()=>null,assertNativeParameterEvidence,
}){
  handle('task.create',value=>createWorkflowDraft({records,catalog,worker,workflowContext,authoringAuthorization},value));
  const onBound=workspace=>catalog.put(WORKSPACE_INDEX,workspaceIndexId(workspace),{...workspace,assets:[]});
  const refreshContext=async task=>{
    const current=workflowContext.current();
    if(current.taskId===task.id){
      const ticket=workflowContext.begin(task.provider,task.threadId);
      await workflowContext.synchronize(ticket,(provider,context)=>agents.selectContext(provider,context));
    }
  };
  const recovery=draftProjectRecovery({records,catalog,worker,selection:()=>workflowContext.current(),selectedResource,assertIdle,onBound,refreshContext});
  handle('workspace.projectStatus',value=>{
    requireTaskRequest(value,['taskId'],'Invalid draft project request');
    return recovery.status(value);
  });
  handle('workspace.recoverProject',value=>{
    requireTaskRequest(value,['taskId','projectId','epoch','revision'],'Invalid draft recovery request');
    return taskOperation(records,value.taskId,'workspace-recover',JSON.stringify(value),()=>recovery.recover(value));
  });
  const workspaces=()=>workspaceController({
    records,worker,selection:()=>workflowContext.current(),assertIdle,authorization:authoringAuthorization,
    onBound,chooseFile,refreshContext,
  });
  for(const [method,action]of [
    ['workspace.list','list'],['workspace.create','create'],['workspace.select','select'],
    ['workspace.keepDraft','keepDraft'],['workspace.import','importAsset'],['workspace.attach','attach'],
  ])handle(method,value=>action==='list'?workspaces()[action](value):taskOperation(records,value.taskId,'workspace-'+action,JSON.stringify(value),()=>workspaces()[action](value)));
  handle('task.deployment.save',value=>saveDeployment(records,value,getLocalReview(),worker));
  handle('task.deployment.draft',value=>saveDeploymentDraft(records,worker,value));
  handle('task.deployment.context',value=>deploymentContext(records,worker,value));
  handle('task.deployment.open',value=>openDeploymentSession({
    records,workflowContext,agents,assertIdle,
    connect:async task=>{
      // Opening an existing deployment only observes/restores its original service.
      if(!taskWorkerSource(task))return;
      const observed=await restoreTaskWorker({records,catalog,worker,settings:getSettings,selection:()=>workflowContext.current(),selectionEpoch:()=>workflowContext.revision()},{taskId:task.id});
      if(observed.status==='connected')emit('studio:event',{method:'studio/workerConnected',params:{}});
    },
  },value));
  handle('task.deployment.prepare',value=>prepareDeployment(records,worker,value,getLocalReview(),approvePaidQueue,getPresetOverlay));
  handle('task.list',value=>{
    if(value?.encoding!=='catalog-json-v1')return catalog.list('agent-task').map(taskForRecordIndex);
    return {rows:catalog.encodedTaskList(task=>{
      const indexed=taskForRecordIndex(task);
      return indexed===task?undefined:indexed.workerSourceId;
    })};
  });
  handle('task.read',({id})=>records.read(id));
  handle('task.toolDisplay',value=>{
    if(!value||typeof value!=='object'||Array.isArray(value)||!Object.hasOwn(value,'taskId')||Object.keys(value).length!==1||typeof value.taskId!=='string')throw Error('Exact task presentation request required');
    const task=records.read(value.taskId);
    return {taskId:task.id,updatedAt:task.updatedAt??null,steps:readTaskToolDisplay(task,groups,packages)};
  });
  handle('task.input.read',value=>readTaskInput(records,worker,value));
  const nativeParameters=createTaskNativeParameters({records,worker,catalog,current:()=>{
    if(!workflowContext?.selectedOwner)return workflowContext?.current();
    const {context,revision}=workflowContext.selectedOwner();
    return context&&{...context,serial:revision};
  },getProvider:()=>agents?.foregroundProvider??agents?.active,assertIdle:task=>{
    if(typeof agents?.isBusy==='function'){
      if(agents.isBusy(task.provider,task.threadId))throw Error('The current conversation is busy');
    }else assertIdle?.();
  },getPresetOverlay,assertEvidence:assertNativeParameterEvidence});
  handle('task.nativeParameters.read',nativeParameters.read);
  handle('task.nativeParameters.save',nativeParameters.save);
  handle('task.pygas.read',value=>readTaskPygas(records,worker,value));
  handle('task.pygas.initialize',value=>initializeTaskPygas(records,worker,value,()=>workflowContext.current()));
  handle('task.pygas.save',value=>saveTaskPygas(records,worker,value));
  handle('task.pygas.normalize',value=>saveTaskPygas(records,worker,value,true));
  handle('task.edit',value=>records.edit(value));
  handle('task.roadmap.edit',value=>records.editRoadmap(value,workflowContext.current(),groups?.read));
  handle('task.execute',value=>executeTask(records,worker,value,getLocalReview(),approvePaidQueue));
  handle('task.linkRun',async({taskId,runId,kind,expectedPrepared})=>{
    if(!['run','cluster-run'].includes(kind)||typeof runId!=='string')throw Error('Invalid run reference');
    const connection=worker.connection,epoch=worker.connectionEpoch;
    assertTaskWorker(records.read(taskId),worker);
    const run=await worker.request('POST',kind==='run'?'/api/run/status':'/api/cluster/status',{run_id:runId});
    if(connection!==worker.connection||epoch!==worker.connectionEpoch)throw Error('作业服务连接已变化，请核对原作业状态。');
    assertTaskWorker(records.read(taskId),worker);
    if(run?.id!==runId||(run.kind==='cluster-run'?'cluster-run':'run')!==kind)throw Error('Returned run does not match the selected record');
    return records.linkRun(taskId,run,expectedPrepared);
  });
}
