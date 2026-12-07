import path from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {conversationWorkspaceKey,conversationInputRoot} from './conversation-input-root.mjs';
import {assertTaskWorker,actualAuthoringWorker} from '../../../contracts/compute/task-worker-binding.mjs';
import {readWorkerStatus} from '../compute/worker-status.mjs';
import {ensureWorkflowDeploymentScope} from './workflow-deployment-scope.mjs';

/** File and native draft actions initiated by the foreground desktop conversation. */
export function createConversationWorkspace({records,worker,getSettings,selected,catalog,onPrepared}){
 async function workspace(value,prepare=false){
  const keys=prepare?'conversationId,spec':'conversationId';
  const ticket=selected(),owner=ticket.context;
  if(!value||Object.keys(value).sort().join(',')!==keys||!owner?.threadId||value.conversationId!==owner.provider+':'+owner.threadId)
   throw Error('请选择此工作区所属的会话。');
  const conversation=records.conversation(owner.provider,owner.threadId);
  if(!conversation)throw Error('会话已关闭。');
  const task=records.bound(owner.provider,owner.threadId);
  if(task)assertTaskWorker(task,worker);
  const binding=actualAuthoringWorker(worker),connection=worker.connection,epoch=worker.connectionEpoch;
  const check=()=>{
   if(worker.connection!==connection||worker.connectionEpoch!==epoch||!equal(actualAuthoringWorker(worker),binding)||!equal(ticket,selected())||
      records.deleted(owner.provider,owner.threadId))throw Error('会话或作业服务已变化，请在原会话重新打开。');
  };
  const observed=await readWorkerStatus(worker,getSettings);check();
  if(observed.status!=='connected')throw Error('请连接此会话使用的作业服务。');
  const projectId=owner.projectId;
  let project;
  if(projectId){
   const list=await worker.request('GET','/api/projects');check();
   project=list.find(row=>row.id===projectId);
   if(!project)throw Error('原作业服务上找不到此会话绑定的文件工作区。');
  }else{
   const key=conversationWorkspaceKey(owner);
   const context=await worker.request('POST','/api/authoring/context',{workspace_id:key,name:'会话工作区',structure_paths:[],selected_paths:[]});
   check();project=context?.project;
   if(project?.id!=='draft-'+key||project.authoring_task_id!==key||project.authoring_only!==true||
     project.policy?.engines?.length!==0||project.policy?.clusters?.length||
     !equal(project.policy.input_roots,[conversationInputRoot(owner,binding.root)]))
    throw Error('作业服务返回的文件工作区与当前会话不一致。');
  }
  catalog?.put('conversation-file-service',value.conversationId,{binding,projectId:project.id});
  if(!prepare)return {conversationId:value.conversationId,project};
  const spec=value.spec,allowed=new Set(['name','engine','project_id','environment_id','gpu','max_seconds','inputs','parameters','idempotency_key','local_resources','workflow_id']);
  if(!spec||Object.keys(spec).some(key=>!allowed.has(key))||spec.project_id&&spec.project_id!==project.id)throw Error('作业草稿与当前会话的执行范围不一致。');
  let runProject=project.id,inputs=spec.inputs;
  if(project.authoring_only){
   if(!Number.isSafeInteger(spec.gpu)||spec.gpu<0||!Number.isSafeInteger(spec.max_seconds)||spec.max_seconds<1||
      typeof spec.engine!=='string'||!spec.engine||!inputs||typeof inputs!=='object'||Array.isArray(inputs))throw Error('请核对作业草稿的引擎、输入与资源限额。');
   const root=path.posix.join(binding.root,'projects',project.id,'inputs');
   inputs=Object.fromEntries(Object.entries(inputs).map(([name,file])=>{
    if(typeof file!=='string'||!file||/[\\\r\n\0]/.test(file))throw Error('请选择当前工作区内的输入文件。');
    return [name,path.posix.resolve(root,file)];
   }));
   const config={target:'local',targetId:spec.environment_id,gpu:spec.gpu,maxSeconds:spec.max_seconds,
    ...(spec.local_resources?{localPurpose:'compute',resources:spec.local_resources}:{})};
   runProject=await ensureWorkflowDeploymentScope(worker,{provider:owner.provider,threadId:owner.threadId,id:'native-run'},config,
    {engines:[spec.engine],localInputs:[root]},check);
  }
  check();
  const run=await worker.request('POST','/api/runs/prepare',{spec:{...spec,inputs,project_id:runProject}});check();
  if(!run?.id||run.project_id!==runProject||run.environment_id!==spec.environment_id)throw Error('作业草稿回执与本次执行范围不一致。');
  if(observed.sourceId)onPrepared?.(owner,observed.sourceId,run);
  return run;
 }
 return {ensure:value=>workspace(value),prepare:value=>workspace(value,true)};
}
