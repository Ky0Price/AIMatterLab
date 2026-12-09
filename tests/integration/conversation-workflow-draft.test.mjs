import test from 'node:test';
import assert from 'node:assert/strict';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {createConversationDraftTool} from '../../backend/main/workspace/workflow-draft-tool.mjs';
import {createParallelAgentWorkflowContext} from '../../agent/sessions/workflow-context.mjs';
import {workerToolBridge} from '../../agent/tools/terminal-mcp.mjs';
import {workflowDraftToolName} from '../../contracts/agent/managed-compute-capabilities.mjs';

const owner={provider:'codex',threadId:'discussion'},session={...owner,id:'native-session',isForeground:()=>true};
const ask='把刚才定下的顺序整理一下，温度留待确认，只保存方案。';
const draft={name:'GPUMD draft',parameters:{engine:'gpumd.md',queue:'not-part-of-the-draft'},missing_fields:['md.temperature'],steps:[{
 id:'md',title:'Dynamics',fields:[{key:'md.temperature',label:'Temperature',type:'number',required:true},
  {key:'structure',label:'Structure',type:'file',required:true}],
}]};

function fixture(){
 let rows=new Map(),committing=false,fail=false,valid=true;
 const events=[];
 const catalog={
  get:(kind,id)=>structuredClone(rows.get(kind+':'+id)),
  list:kind=>[...rows].filter(([id])=>id.startsWith(kind+':')).map(([,value])=>structuredClone(value)),
  put(kind,id,value){if(fail&&kind==='conversation')throw Error('injected write failure');rows.set(kind+':'+id,structuredClone(value));return value;},
  transaction(fn){const before=structuredClone(rows);committing=true;try{return fn();}catch(error){rows=before;throw error;}finally{committing=false;}},
 };
 const records=new TaskRecords(catalog,event=>{assert(!committing);events.push(event);});
 const row=records.remember({...owner,projectId:'original-project',name:'Earlier conversation'});
 records.rename({id:row.id,name:'Human title'});events.length=0;
 const context=createParallelAgentWorkflowContext({records,selectedProvider:()=>owner.provider,activeDraftTurn:()=>valid});
 const scope={...owner,sessionId:session.id,taskId:null,projectId:row.projectId,environmentId:null,inputRoot:null,checkCurrent:()=>valid};
 const tools=createConversationDraftTool({records,scopeCurrent:context.sessionScopeCurrent,assertScope:context.assertScope,
  workflowDraftTurn:current=>current.sessionId===session.id?{request:ask}:null});
 const bridge=workerToolBridge({conversationDraft:tools,connection:()=>{throw Error('Saving a local draft must not contact a worker');}});
 const sync=()=>context.runInSession(session,async()=>{const ticket=context.begin(owner.provider,owner.threadId);return context.synchronize(ticket,async()=>{});});
 return {catalog,records,events,scope,context,bridge,sync,fail:next=>{fail=next;},invalidate:()=>{valid=false;}};
}
const ownerRecord=f=>f.records.conversation(owner.provider,owner.threadId);
const save=async(f,input=draft,scope=f.scope)=>JSON.parse((await f.bridge.call(workflowDraftToolName,input,scope)).content[0].text);

test('first workflow save is atomic, drops deployment fields, and admits only the original reply lease',async()=>{
 const f=fixture();await f.sync();
 assert.equal(ownerRecord(f).planningMode,undefined);
 await assert.rejects(save(f,{...draft,task_id:'foreign'}));
 await assert.rejects(save(f,{...draft,steps:[]}));
 await assert.rejects(save(f,draft,{...f.scope,projectId:'unrelated'}),/active human conversation/);
 await assert.rejects(save(f,draft,{...f.scope,isSubagent:true}),/active human conversation/);
 f.fail(true);await assert.rejects(save(f),/injected write failure/);f.fail(false);
 assert.equal(ownerRecord(f).taskId,null);assert.equal(ownerRecord(f).planningMode,undefined);
 assert.deepEqual(f.records.tasks(),[]);assert.deepEqual(f.events,[]);
 const receipt=await save(f);assert.equal(receipt.status,'draft');
 const task=f.records.read(receipt.id);
 assert.equal(task.projectId,'original-project');assert.equal(task.request,ask);assert.equal(task.parameterRevision,1);
 assert.equal(task.phase,'review');assert.deepEqual(task.parameters,{engine:'gpumd.md'});
 assert.deepEqual(task.missingFields.sort(),['files','md.temperature','structure']);
 for(const key of ['authoring','deployment','execution','workspace','inputBinding'])assert.equal(task[key],undefined);
 assert.deepEqual(task.artifacts,[]);assert.equal(ownerRecord(f).name,'Human title');
 assert.deepEqual(f.events.map(e=>e.method),['studio/conversationUpdated','studio/taskUpdated']);
 assert.equal(f.events[0].params.conversation.planningMode,true);
 assert.equal(ownerRecord(f).taskId,task.id);
 const retry=await save(f,{...draft,name:'Must not overwrite'});assert.equal(retry.status,'existing');assert.equal(retry.id,task.id);
 assert.equal(f.records.read(task.id).name,draft.name);assert.equal(f.events.length,2);assert.equal(f.records.tasks().length,1);
 assert.equal(f.context.sessionScopeCurrent(f.scope),true);
 assert.throws(()=>f.context.assertScope(f.scope),/trusted selected conversation|another workflow/);
 const restarted=new TaskRecords(f.catalog,()=>{});
 assert.equal(restarted.conversation(owner.provider,owner.threadId).planningMode,true);
 assert.equal(restarted.bound(owner.provider,owner.threadId).id,task.id);
 await f.sync();assert.equal(f.context.sessionScopeCurrent(f.scope),false);
 assert.equal(f.context.assertScope({...f.scope,taskId:task.id}).id,task.id);
});

test('explicit off blocks unsolicited saves; an exact new request may enable it without duplicating the workflow',async()=>{
 const f=fixture();await f.sync();
 f.records.setConversationPlanning({...owner,enabled:false});
 await assert.rejects(save(f),/turned off/);
 await assert.rejects(save(f,{...draft,user_request:'an invented instruction'}),/turned off/);
 assert.deepEqual(f.records.tasks(),[]);assert.equal(ownerRecord(f).planningMode,false);
 const receipt=await save(f,{...draft,user_request:'把刚才定下的顺序整理一下'});
 f.records.setConversationPlanning({...owner,enabled:false});
 assert.equal((await save(f)).id,receipt.id);assert.equal(ownerRecord(f).planningMode,false);
 f.invalidate();await assert.rejects(save(f),/active human conversation/);
});
