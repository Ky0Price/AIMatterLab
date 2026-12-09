import {useEffect,useRef,useState} from 'react';
import type {ToolGroupRecord} from '../../../contracts/dto/tools';
import type {ToolWorkflowRead} from '../../../contracts/dto/tool-workflows';
import {toolWorkflows} from '../../api/tool-workflows';
import {toolGroups} from '../../api/tools';

export interface ToolWorkflowFocus {execution_id:string;step_id:string;nonce:string;source_id:string;snapshot_sha256:string;run_id:string}
export interface ToolWorkflowsOptions {task:any;worker:boolean;busy:boolean;historyScope?:string;toolWorkflowFocus?:ToolWorkflowFocus}

type View={generation:number;owner?:string;bundle?:ToolWorkflowRead;group?:ToolGroupRecord;error?:string;groupError?:string;loading?:boolean};
const errorText=(error:unknown)=>error instanceof Error?error.message:String(error);
export const toolWorkflowHistoryUnavailable='无法核对原对话、工作区或作业服务；请恢复原来源后重试。';
const unavailable=toolWorkflowHistoryUnavailable;
const fingerprint=(value:{workflow_id:string;group_id:string;group_version:string;snapshot_sha256:string})=>JSON.stringify([value.workflow_id,value.group_id,value.group_version,value.snapshot_sha256]);

/** Never publish a detail (or its error) without confirming its owner after the read. */
export function useToolWorkflows({task,worker,busy,historyScope,toolWorkflowFocus:focus}:ToolWorkflowsOptions){
 const enabled=!!focus&&!!task.workspace?.id&&worker&&!busy;
 const scope=JSON.stringify([historyScope,enabled,task.id,task.provider,task.threadId,task.workspace?.id,task.workspace?.root,task.workspace?.workerBinding,focus]);
 const lifetime=useRef({scope,generation:0}),flight=useRef<symbol|null>(null);
 if(lifetime.current.scope!==scope){lifetime.current={scope,generation:lifetime.current.generation+1};flight.current=null;}
 const generation=lifetime.current.generation;
 const [view,setView]=useState<View>({generation}),latest=useRef(view);
 const current=enabled&&view.generation===generation?view:undefined;
 function publish(next:View){latest.current=next;setView(next);}
 function valid(ticket:number){return enabled&&lifetime.current.scope===scope&&ticket===lifetime.current.generation;}
 async function observe(kind:'read'|'status',ticket:number){
  if(!focus||!valid(ticket)||flight.current)return;
  const previous=latest.current.generation===ticket?latest.current:undefined;
  const {execution_id,step_id,snapshot_sha256,source_id,run_id}=focus,request={task_id:task.id,execution_id},operation=Symbol();
  let owner=previous?.owner;
  flight.current=operation;publish({...previous,generation:ticket,loading:true,error:undefined});
  async function context(){
   const value=await toolWorkflows.context(task.id);
   if(!valid(ticket))return;
   if(value.task_id!==task.id||value.workspace_id!==task.workspace.id||value.source_id!==source_id||!value.owner_key||owner&&owner!==value.owner_key)throw Error(unavailable);
   const reference=value.workflows.find(item=>item.execution_id===execution_id&&item.workspace_id===task.workspace.id&&item.task_id===task.id&&item.snapshot_sha256===snapshot_sha256);
   if(!reference?.workflow_id||!reference.group_id||!/^[a-f0-9]{64}$/.test(reference.group_version))throw Error(unavailable);
   owner=value.owner_key;
   return reference;
  }
  try{
   const reference=await context();if(!reference||!valid(ticket))return;
   if(previous?.bundle&&(previous.bundle.workflow.id!==reference.workflow_id||previous.bundle.execution.group.id!==reference.group_id||previous.bundle.execution.group.version!==reference.group_version))throw Error(unavailable);
   let bundle:ToolWorkflowRead|undefined,group=previous?.group,groupError=previous?.groupError,readError:string|undefined,invalid=false;
   try{bundle=await (kind==='status'?toolWorkflows.status(request):toolWorkflows.read(request));}
   catch(error){readError=errorText(error);}
   if(!valid(ticket))return;
   if(bundle){
    const {workflow,execution}=bundle;
    invalid=workflow.schema_version!==2||execution.schema_version!==1||workflow.workspace_id!==reference.workspace_id||execution.workspace_id!==reference.workspace_id||
      workflow.id!==reference.workflow_id||execution.workflow_id!==workflow.id||execution.id!==execution_id||!workflow.execution_ids.includes(execution_id)||
      execution.execution_mode!=='manual_step_review'||execution.group.id!==reference.group_id||execution.group.version!==reference.group_version||
      execution.snapshot_sha256!==snapshot_sha256||!execution.steps.some(step=>step.id===step_id&&step.run_id===run_id);
    if(execution.revision<(previous?.bundle?.execution.revision??0))readError='收到较旧流程状态，请保留当前回执';
    if(!invalid&&!readError&&!group){
     try{
      const record=await toolGroups.read(reference.group_id,reference.group_version);
      if(record.id!==reference.group_id||record.version!==reference.group_version||!record.has_frozen_version)throw Error('工具组回执与所选版本不符');
      group=record;groupError=undefined;
     }catch(error){groupError=errorText(error);}
    }
   }
   if(!valid(ticket))return;
   const checked=await context();if(!checked||!valid(ticket))return;
   if(invalid||fingerprint(checked)!==fingerprint(reference))throw Error(unavailable);
   if(readError!==undefined)publish({...previous,generation:ticket,owner,loading:false,error:readError});
   else publish({generation:ticket,owner,bundle,group,groupError});
  }catch{
   // A rejected context is not proof of a same-owner read failure.
   if(valid(ticket))publish({generation:ticket,error:unavailable});
  }finally{if(flight.current===operation)flight.current=null;}
 }
 useEffect(()=>()=>{lifetime.current.generation++;flight.current=null;},[]);
 useEffect(()=>{if(enabled)void observe('read',lifetime.current.generation);},[scope]);
 useEffect(()=>{
  if(!enabled||historyScope!==undefined)return;
  return window.studio?.onEvent?.(event=>{
   if(!['studio/workerConnected','studio/computeResourceChanged','studio/conversationApprovalChanged','studio/resourceWorkspaceChanged','studio/sshServiceChanged','studio/sshConnectionChanged'].includes(event.method)||!valid(lifetime.current.generation))return;
   const ticket=++lifetime.current.generation;flight.current=null;publish({generation:ticket});void observe('read',ticket);
  });
 },[scope]);
 const bundle=current?.bundle;
 const active=bundle&&!['unknown','stale','failed','cancelled','passed','tracking_interrupted'].includes(bundle.execution.status)&&
  bundle.execution.steps.some(step=>['preparing','validating','submitting','queued','running'].includes(step.status));
 useEffect(()=>{
  if(!enabled||!active||current?.loading||current?.error||current?.groupError)return;
  const timer=setTimeout(()=>void observe('status',generation),2500);
  return()=>clearTimeout(timer);
 },[enabled,current,generation]);
 function refresh(){if(latest.current!==current)return;void observe(bundle?'status':'read',generation);}
 return {enabled,bundle,group:current?.group,loading:current?.loading,error:current?.error,groupError:current?.groupError,refresh,focusedStep:focus?.step_id};
}
