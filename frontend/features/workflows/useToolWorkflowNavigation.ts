import {useRef,useState,type MutableRefObject} from 'react';
import type {Conversation} from '../../../contracts/dto/agent';
import type {ToolWorkflowLocation,ToolWorkflowRunLookup} from '../../../contracts/dto/tool-workflows';
import {toolWorkflows} from '../../api/tool-workflows';

export interface ToolWorkflowFocus extends Pick<ToolWorkflowLocation,'task_id'|'execution_id'|'step_id'|'run_id'|'source_id'|'source_generation'|'snapshot_sha256'|'roadmap'> {nonce:string}
interface NavigationPorts {
 mounted:MutableRefObject<boolean>;
 selected:MutableRefObject<Conversation|null>;
 selectionSequence:MutableRefObject<number>;
 navigationSequence:MutableRefObject<number>;
 busy:boolean;
 conversations:Conversation[];
 chooseConversation:(value:Conversation)=>Promise<unknown>;
 onOpen:(value:ToolWorkflowLocation)=>void;
 onError:(error:unknown)=>void;
 locateRun?:(request:ToolWorkflowRunLookup)=>Promise<ToolWorkflowLocation>;
 sourceEpoch?:MutableRefObject<number>;
 sourceScope?:MutableRefObject<string>;
}

/** Return to the original reviewed step through normal acknowledged conversation selection. */
export function useToolWorkflowNavigation(ports:NavigationPorts){
 const latest=useRef(ports);latest.current=ports;
 const operation=useRef(0),[focused,setFocused]=useState<{selection:number;focus:ToolWorkflowFocus}>();
 const focus=focused?.selection===ports.selectionSequence.current?focused.focus:undefined;
 async function open(request:ToolWorkflowRunLookup){
  const {run_id:runId,binding,origin}=request;
  const start=latest.current;if(start.busy||!start.mounted.current)return;const ticket=++operation.current,selection=start.selectionSequence.current,navigation=++start.navigationSequence.current;
  const current=(selected:number,opened:number)=>{const value=latest.current;return value.mounted.current&&!value.busy&&ticket===operation.current&&value.selectionSequence.current===selected&&value.navigationSequence.current===opened;};
  let selected=selection,opened=navigation;
  const epoch=start.sourceEpoch?.current,scope=start.sourceScope?.current;
  const sourceCurrent=()=>latest.current.sourceEpoch?.current===epoch&&latest.current.sourceScope?.current===scope;
  try{
   const location=await (start.locateRun||toolWorkflows.locateRun)(request);if(!current(selection,navigation)||!sourceCurrent())return;
   if(location.run_id!==runId||location.source_id!==origin.sourceId||
      (origin.generation!==undefined&&location.source_generation!==origin.generation)||location.snapshot_sha256!==binding.snapshot_sha256||
      location.execution_id!==binding.execution_id||location.step_id!==binding.step_id||location.workflow_id!==binding.workflow_id||
      !!location.roadmap!==(binding.schema_version===2)||(location.roadmap&&location.task_id!==binding.workflow_id))throw Error('The workflow location does not match the requested run');
   const conversation=latest.current.conversations.find(value=>value.id===location.conversation_id&&value.provider===location.provider&&value.threadId===location.thread_id&&value.taskId===location.task_id);if(!conversation)throw Error('The original workflow conversation is no longer available; retain the run and restore its original binding');
   if(latest.current.selected.current?.id!==conversation.id){selected++;opened++;await latest.current.chooseConversation(conversation);}
   if(!current(selected,opened)||selected===selection&&!sourceCurrent())return;const acknowledged=latest.current.selected.current;
   if(!latest.current.conversations.some(value=>value.id===location.conversation_id&&value.provider===location.provider&&value.threadId===location.thread_id&&value.taskId===location.task_id))return;
   if(acknowledged?.id!==conversation.id||acknowledged.taskId!==location.task_id||acknowledged.provider!==location.provider||acknowledged.threadId!==location.thread_id)return;
   const {task_id,execution_id,step_id,run_id,source_id,source_generation,snapshot_sha256,roadmap}=location;
   setFocused({selection:selected,focus:{task_id,execution_id,step_id,run_id,source_id,...(source_generation?{source_generation}:{}),snapshot_sha256,nonce:crypto.randomUUID(),...(roadmap?{roadmap:true}:{})}});latest.current.onOpen(location);
  }catch(error){if(current(selected,opened)&&(selected!==selection||sourceCurrent()))latest.current.onError(error);}
 }
 return {focus,open};
}
