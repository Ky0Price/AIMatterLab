import {TaskRecords as WorkspaceTaskRecords} from "../../backend/main/workspace/task-records.mjs";
import {formatPreparedTaskTurn} from "../context/task-turn-context.mjs";

export {structuredResult} from "../../backend/main/workspace/task-records.mjs";

/** Compatibility composition: workspace state first, then Agent-only text. */
export class TaskRecords extends WorkspaceTaskRecords{
 constructor(catalog,publish,{computeState,pendingItems}={}){
  super(catalog,publish);
  this.computeState=computeState;
  this.pendingItems=pendingItems;
 }
 prepareTurnState(provider,value){
  const prepared=super.prepareTurnState(provider,value);
  const {threadId}=prepared.params,task=this.bound(provider,threadId),conversation=this.conversation(provider,threadId);
  const owner={provider,threadId,taskId:task?.id??null,projectId:task?.authoring?.projectId||task?.projectId||conversation?.projectId||null};
  const {attempts=[],observations=[]}=owner.projectId&&this.computeState?this.computeState(owner):{};
  const pending=this.pendingItems?.(provider,threadId)||[];
  if(attempts.length||observations.length||pending.length)prepared.interaction.conversationState={attempts,observations,pending};
  return prepared;
 }
 prepareTurn(provider,value,onPrepared){return formatPreparedTaskTurn(this.prepareTurnState(provider,value),onPrepared);}
}
