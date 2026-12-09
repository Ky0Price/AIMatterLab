import {useRef,useState,type MutableRefObject} from 'react';
import type {AgentProvider,Conversation} from '../../../contracts/dto/agent';
import type {StudioRequest,StudioResponse} from '../../../contracts/dto/ipc';
import {API_PROVIDER_GROUPS} from '../../../contracts/agent/model-profiles.mjs';
import type {invoke as Invoke} from '../../api/studio';
import {markOperationError} from '../../api/operation-diagnostics';
import {storedConversation,storeConversation} from './selection-preference';
export {storedConversation,storeConversation} from './selection-preference';

import type {AgentIntent} from './agent-types';

export interface SessionSelection{nonce:string;conversation?:Conversation;new?:boolean;reconnect?:boolean;pending?:boolean;error?:string;initialPrompt?:string;initialGuide?:AgentIntent['skill'];provider?:AgentProvider;adoptedDraftId?:string}
interface FreshSelection{sequence:number;promise:Promise<unknown>;failed?:boolean;planning:boolean;initialPrompt?:string;initialGuide?:AgentIntent['skill'];provider?:AgentProvider}
export interface ConversationSelectionPorts{
 invoke:typeof Invoke;
 mounted:MutableRefObject<boolean>;
 settingsReady:MutableRefObject<Promise<void>|null>;
 editorDirty:boolean;
 confirmReplace:()=>Promise<boolean>|boolean;
 language?:string;
 beforeSelection:()=>void;
 clearIntent:()=>void;
 beginWorkerGate:()=>unknown;
 observeWorker:(taskId?:string|null)=>Promise<boolean>;
 onSelected:(conversation:Conversation,restoring:boolean)=>void;
 onFreshSelected:()=>void;
 onSelectionError:(error:unknown)=>void;
 onError:(error:unknown)=>void;
}

/** Coordinates acknowledged conversation ownership; draft contents remain Agent-owned. */
export function useConversationSelection(ports:ConversationSelectionPorts){
 const {invoke,mounted,settingsReady,editorDirty,confirmReplace,language,beforeSelection,clearIntent,beginWorkerGate,observeWorker,onSelected,onFreshSelected,onSelectionError,onError}=ports;
 const [conversations,setConversations]=useState<Conversation[]>([]);
 const [selectedConversationId,setSelectedConversationId]=useState<string|null>(storedConversation());
 const [sessionSelection,setSessionSelection]=useState<SessionSelection>();
 const [agentBusy,setAgentBusy]=useState(false);
 const [draftPlanningMode,setDraftPlanningMode]=useState<boolean>();
 const [planningWrite,setPlanningWrite]=useState<{id:string}|null>(null),planningFlight=useRef<{id:string}|null>(null);
 const selectedConversationRef=useRef<Conversation|null>(null),conversationSelectionSeq=useRef(0);
 const freshSelectionPending=useRef<FreshSelection|null>(null);
 const sessionSelectionNonceRef=useRef<string|undefined>(undefined);sessionSelectionNonceRef.current=sessionSelection?.nonce;
 const awaitingEditor=useRef(false);

 async function approveEditorReplacement(){
  if(awaitingEditor.current)return false;
  const sequence=conversationSelectionSeq.current,owner=selectedConversationRef.current?.id,nonce=sessionSelectionNonceRef.current;
  awaitingEditor.current=true;
  try{
   return await confirmReplace()&&mounted.current&&sequence===conversationSelectionSeq.current&&owner===selectedConversationRef.current?.id&&nonce===sessionSelectionNonceRef.current;
  }finally{awaitingEditor.current=false;}
 }

 function newestConversation(value:Conversation){
  const previous=selectedConversationRef.current;
  return previous?.id===value.id&&previous.updatedAt>value.updatedAt?previous:value;
 }
 function conversationChanged(value:Conversation|null){
  if(value)value=newestConversation(value);else if(selectedConversationRef.current)setDraftPlanningMode(undefined);
  storeConversation(value?.id||null);selectedConversationRef.current=value;setSelectedConversationId(value?.id||null);
  if(value)setConversations(old=>[value!,...old.filter(c=>c.id!==value!.id)]);
 }
 function observeConversation(value:Conversation,keepOrder=false){
  if(!value||value.id!==value.provider+':'+value.threadId)return;
  const current=selectedConversationRef.current?.id===value.id;
  if(current){value=newestConversation(value);selectedConversationRef.current=value;}
  setConversations(old=>{
   const prior=old.find(c=>c.id===value.id);
   if(prior&&prior.updatedAt>value.updatedAt)return old;
   return keepOrder&&prior?old.map(c=>c.id===value.id?value:c):[value,...old.filter(c=>c.id!==value.id)];
  });
 }
 async function setPlanningMode(enabled:boolean){
  if(freshSelectionPending.current)return false;
  const owner=selectedConversationRef.current;
  if(!owner){setDraftPlanningMode(enabled);return true;}
  const seq=conversationSelectionSeq.current;
  if(planningFlight.current?.id===owner.id)return false;
  const flight={id:owner.id};planningFlight.current=flight;setPlanningWrite(flight);
  const current=()=>mounted.current&&seq===conversationSelectionSeq.current&&selectedConversationRef.current?.id===owner.id;
  try{
   const data:StudioRequest<'conversation.setPlanning'>={provider:owner.provider,threadId:owner.threadId,enabled};
   const value=await invoke<StudioResponse<'conversation.setPlanning'>>('conversation.setPlanning',data);
   if(!value||value.id!==owner.id||value.provider!==owner.provider||value.threadId!==owner.threadId||value.planningMode!==enabled)throw Error(language==='en'?'The conversation did not confirm the workflow generation setting.':'当前对话未确认生成计算流程的设置。');
   if(current())observeConversation(value,true);
   return current();
  }catch(error){if(current())onError(error);return false;}
  finally{if(planningFlight.current===flight){planningFlight.current=null;if(mounted.current)setPlanningWrite(null);}}
 }
 function acceptAgentConversation(value:Conversation|null,nonce?:string){
  if(nonce!==sessionSelectionNonceRef.current||freshSelectionPending.current?.sequence===conversationSelectionSeq.current)return;
  conversationChanged(value);
 }
 async function chooseConversation(conversation:Conversation,restoring=false){
  if(awaitingEditor.current||editorDirty&&!await approveEditorReplacement())return;
  beforeSelection();const seq=++conversationSelectionSeq.current;clearIntent();beginWorkerGate();
  try{
   await settingsReady.current;if(seq!==conversationSelectionSeq.current||!mounted.current)return;
   const selected=await invoke<Conversation>('conversation.select',{id:conversation.id});if(seq!==conversationSelectionSeq.current||!mounted.current)return;
   conversationChanged(selected);onSelected(selected,restoring);
   const localHistory=API_PROVIDER_GROUPS.includes(selected.provider);
   if(localHistory)setSessionSelection({nonce:crypto.randomUUID(),conversation:selected});
   if(!await observeWorker(selected.taskId)||selectedConversationRef.current?.id!==selected.id||!mounted.current)return;
   if(!localHistory)setSessionSelection({nonce:crypto.randomUUID(),conversation:selected});
  }catch(error){if(seq===conversationSelectionSeq.current&&mounted.current)onSelectionError(restoring?error:markOperationError('conversation.select',error));}
 }
 async function newConversation(planning=false,initialPrompt?:string,provider?:AgentProvider,initialGuide?:AgentIntent['skill'],retry=false){
  if(awaitingEditor.current||editorDirty&&!await approveEditorReplacement())return;
  const previous=selectedConversationRef.current;beforeSelection();const sequence=++conversationSelectionSeq.current;beginWorkerGate();clearIntent();
  const promise=invoke('conversation.select',{new:true,...provider?{provider}:{}});freshSelectionPending.current={sequence,promise,planning,initialPrompt,provider,initialGuide};setSessionSelection({nonce:crypto.randomUUID(),new:true,pending:true});
  try{
   await promise;if(sequence!==conversationSelectionSeq.current||!mounted.current)return;
   freshSelectionPending.current=null;conversationChanged(null);setDraftPlanningMode(planning?true:undefined);onFreshSelected();
   setSessionSelection({nonce:crypto.randomUUID(),new:true,...initialPrompt!==undefined?{initialPrompt}:{},...initialGuide?{initialGuide}:{},...provider?{provider}:{}});void observeWorker();return true;
  }catch(error){
   if(sequence!==conversationSelectionSeq.current||!mounted.current)return;onError(markOperationError(retry?'conversation.new-retry':'conversation.new',error));
   if(previous)try{
    const restored=await invoke<Conversation>('conversation.select',{id:previous.id});if(sequence!==conversationSelectionSeq.current||!mounted.current)return;
    freshSelectionPending.current=null;conversationChanged(restored);setSessionSelection({nonce:crypto.randomUUID(),conversation:restored});void observeWorker(restored.taskId);return;
   }catch(restoreError){if(sequence!==conversationSelectionSeq.current||!mounted.current)return;onError(markOperationError('conversation.new-restore',restoreError));}
   if(freshSelectionPending.current?.sequence===sequence)freshSelectionPending.current.failed=true;
   setSessionSelection({nonce:crypto.randomUUID(),new:true,pending:true,error:language==='en'?'The new chat is not ready. Try again.':'新对话尚未准备好，请重试。'});
  }
 }
 const retryNewConversation=()=>newConversation(freshSelectionPending.current?.planning||false,freshSelectionPending.current?.initialPrompt,freshSelectionPending.current?.provider,freshSelectionPending.current?.initialGuide,true);
 const selected=selectedConversationRef.current;
 return {conversations,setConversations,selectedConversationId,setSelectedConversationId,selectedConversationRef,conversationSelectionSeq,sessionSelection,setSessionSelection,freshSelectionPending,agentBusy,setAgentBusy,
  planningMode:selected?selected.planningMode===true:draftPlanningMode===true,planningPreference:selected?undefined:draftPlanningMode,planningPending:!!selected&&planningWrite?.id===selected.id,setPlanningMode,observeConversation,
  conversationChanged,acceptAgentConversation,chooseConversation,newConversation,retryNewConversation};
}
