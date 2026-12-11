import {isDeepStrictEqual as equal} from 'node:util';
import {observeManagedWorkerProject} from '../compute/managed-compute-services.mjs';
import {actualAuthoringWorker,recoverableProjectDraft,sameSshWorkerData,taskWorkerSource,unavailableDesktopTaskSource} from '../../../contracts/compute/task-worker-binding.mjs';
import {selectedInputs} from './task-authoring.mjs';
import {hasRoadmapActivity} from './roadmap-attempts.mjs';
const hasId=row=>typeof row?.id==='string'&&row.id.length>0;
const usableProject=(project,task)=>!project.authoring_only||project.studio_workspace||project.authoring_task_id===task.id;

export function draftUsedAnotherConnection({catalog,projectId,binding,currentProfileId,inputRoot}){
 if(!projectId||!currentProfileId)return false;
 if(binding)return binding.kind==='ssh'&&binding.profileId!==currentProfileId;
 const indexed=(catalog?.list?.('workspace-index')||[]).filter(row=>row.id===projectId&&
  row.workerBinding?.kind==='ssh'&&(!inputRoot||row.root===inputRoot));
 const profiles=new Set(indexed.map(row=>row.workerBinding.profileId).filter(Boolean));
 return profiles.size===1&&!profiles.has(currentProfileId);
}

export function draftProjectRecovery({records,catalog,worker,selection,selectedResource,assertIdle,onBound,refreshContext}){
 function context(taskId){
  const task=records.read(taskId),owner=structuredClone(selection()),resource=structuredClone(selectedResource());
  if(owner?.taskId!==taskId||owner.provider!==task.provider||owner.threadId!==task.threadId||
     records.deleted(task.provider,task.threadId))throw Error('请先打开此草稿所属的会话。');
  if(unavailableDesktopTaskSource(task)==='local_compute_retired')return {retired:true};
  if(!task.projectId||task.workflowVersion!==2||resource?.kind!=='ssh-connection')return null;
  const {connection,connectionEpoch:epoch}=worker;
  let binding;
  try{binding=actualAuthoringWorker(worker);}catch{return {unavailable:true};}
  if(binding.kind!=='ssh'||resource.connectionId!==worker.identity.connectionId||
     resource.profileId!==binding.profileId||resource.profileVersion!==binding.profileVersion)return {unavailable:true};
  const guard=()=>{
   if(worker.connection!==connection||worker.connectionEpoch!==epoch||
      !equal(resource,selectedResource())||!equal(owner,selection())||
      !equal(binding,actualAuthoringWorker(worker))||records.deleted(task.provider,task.threadId)||
      !equal(task,records.read(task.id)))throw Error('草稿或作业服务已变化，请重新核对项目。');
  };
  const request=async(method,target,data)=>{
   guard();
   const result=await worker.request(method,target,data);
   guard();
   return result;
  };
  return {task,binding,guard,request,epoch};
 }
 async function observe(current){
  const {task,binding,guard,request}=current;
  let projects;
  const forward=async(method,target,data)=>{
   const result=await request(method,target,data);
   if(target==='/api/projects'&&Array.isArray(result)&&result.every(hasId))projects=result;
   return {status:200,data:result};
  };
  let access;
  try{
   ({access}=await observeManagedWorkerProject({projectId:task.projectId},{kind:'ssh'},
    {binding,forward},guard));
  }catch{
   guard();
   return {access:'service_unavailable'};
  }
  const saved=taskWorkerSource(task)?.binding;
  const differentConnection=access==='project_missing'&&draftUsedAnotherConnection({catalog,projectId:task.projectId,
   binding:saved,currentProfileId:binding.profileId,inputRoot:task.authoring?.inputRoot});
  const canRecover=recoverableProjectDraft(task)&&(access==='project_missing'||!!saved&&!sameSshWorkerData(saved,binding))&&
   !hasRoadmapActivity(catalog,task.id);
  const targets=canRecover?projects.filter(row=>usableProject(row,task)).map(row=>({
   id:row.id,name:typeof row.name==='string'?row.name:row.id,authoringOnly:row.authoring_only===true,
  })):[];
  return {access,differentConnection,targets,epoch:current.epoch,revision:task.updatedAt};
 }
 return {
  async status({taskId}){
   const current=context(taskId);
   return !current?null:current.retired?{access:'local_compute_retired'}:current.unavailable?{access:'service_unavailable'}:observe(current);
  },
  async recover({taskId,projectId,epoch,revision}){
   assertIdle();
   const current=context(taskId);
   if(current?.retired)throw Error('local_compute_retired');
   if(!current||current.unavailable)throw Error('当前作业服务暂不可用，请重新读取项目。');
   const {task,binding,guard,request}=current;
   if(epoch!==current.epoch||revision!==task.updatedAt)throw Error('草稿或作业服务已变化，请重新核对项目。');
   const observation=await observe(current);
   if(observation.access==='service_unavailable')throw Error('当前作业服务暂不可用，恢复目标不可用，请重新读取项目。');
   const target=observation.targets?.find(row=>row.id===projectId);
   if(!target)throw Error('恢复目标不可用，请重新读取项目。');
   const assertNoRoadmapActivity=()=>{
    if(hasRoadmapActivity(catalog,task.id))throw Error('恢复目标不可用，请重新读取项目。');
   };
   const inputs=[...new Set([...(task.parameters?.files||[]),...(task.authoring?.pendingInputs||[]),...selectedInputs(task).map(row=>row.source)])];
   const unreadable=[];
   for(const file of inputs){
    if(typeof file!=='string'||!file.startsWith('/')){unreadable.push(file);continue;}
    try{
     const receipt=await request('POST','/api/workspace/read',{project_id:projectId,name:file});
     if(!receipt?.sha256)unreadable.push(file);
    }catch(error){
     guard();
     if(!/Input file does not exist|Path is outside the authorized roots|Permission denied|No such file/i.test(error.message))throw error;
     unreadable.push(file);
    }
   }
   if(unreadable.length)return {status:'inputs_unavailable',files:unreadable};
   const existing=await request('GET','/api/projects');
   const matches=Array.isArray(existing)?existing.filter(row=>row?.id===projectId):[];
   const project=matches.length===1?matches[0]:null;
   if(!project||!usableProject(project,task)||!!project.authoring_only!==target.authoringOnly)
    throw Error('恢复目标已变化，请重新读取项目。');
   const workspace=project.studio_workspace?await request('POST','/api/studio-workspace/read',{project_id:projectId}):null;
   assertNoRoadmapActivity();
   const prepared=await request('POST','/api/authoring/context',{workspace_id:task.id,project_id:projectId,name:task.name,structure_paths:[],selected_paths:[]});
   if(prepared?.project?.id!==projectId||!!prepared.project.authoring_only!==target.authoringOnly||
      typeof prepared.input_root!=='string'||workspace&&workspace.id!==projectId)throw Error('无法核对恢复目标。');
   const next={...task,projectId,workspaceChoice:workspace?'workspace':'draft',parameterRevision:(task.parameterRevision||0)+1,
    review:{status:'not_run'},authoring:{projectId,inputRoot:prepared.input_root,environmentId:prepared.environment_id,
     workerBinding:binding,authoringOnly:target.authoringOnly,pendingInputs:[],workspacePending:false}};
   if(workspace)next.workspace={...workspace,workerBinding:binding};else delete next.workspace;
   delete next.deployment;
   delete next.deploymentDraft;
   assertIdle();
   const saved=records.recoverProject(next,workspace?()=>onBound(next.workspace):undefined,()=>{
    guard();
    assertNoRoadmapActivity();
   });
   const contextRefreshed=await Promise.resolve().then(()=>refreshContext(saved)).then(()=>true,()=>false);
   return {status:'recovered',task:saved,authoringOnly:target.authoringOnly,contextRefreshed};
  },
 };
}
