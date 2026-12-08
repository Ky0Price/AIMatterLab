import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {createConversationDraftTool} from '../../backend/main/workspace/workflow-draft-tool.mjs';
import {workerToolBridge} from '../../agent/tools/terminal-mcp.mjs';
import {dshToolAllowed} from '../../agent/providers/dsh-policy.mjs';
import {workflowDraftToolName} from '../../contracts/agent/managed-compute-capabilities.mjs';

// Desktop persistence and the provider's actual MCP tool dispatch. No worker, model or credentials.
test('an ordinary turn can save a reviewable plan in the same chat and survives reopening the catalog',async t=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'aimlab-chat-draft-'));let catalog=new Catalog(directory);
 t.after(()=>{catalog.db.close();rmSync(directory,{recursive:true,force:true});});
 const events=[],records=new TaskRecords(catalog,event=>events.push(event));
 const owner={provider:'deepseek',threadId:'discussion'},scope={...owner,sessionId:'session-a',checkCurrent:()=>true};
 const chat=records.remember({...owner,intent:'Discuss a structure analysis',projectId:'saved-project'});
 const other=records.remember({provider:'deepseek',threadId:'unrelated',intent:'Independent work'});
 const draft={name:'讨论后的采样分析',steps:[{id:'stats',title:'核对采样条件',fields:[{key:'stride',label:'采样间隔',type:'integer',required:true}]}],parameters:{stride:null},missing_fields:['stride']};
 let active=false,activeThread=owner.threadId,connections=0;
 const tools=createConversationDraftTool({records,assertScope:()=>assert.fail('not an existing task route'),workflowDraftTurn:caller=>active&&caller.threadId===activeThread&&caller.provider===owner.provider&&caller.sessionId===scope.sessionId?{request:'把前面的讨论整理成可核对的计算流程'}:null});
 const bridge=workerToolBridge({connection:()=>{connections++;return null;},fetchApi:()=>assert.fail('no worker request permitted'),conversationDraft:tools});
 assert(dshToolAllowed(workflowDraftToolName,false));
 assert.deepEqual((await bridge.list(scope)).tools.map(tool=>tool.name),[workflowDraftToolName]);
 assert.notEqual(chat.planningMode,true);assert.equal(records.bound(owner.provider,owner.threadId),null);
 const save=(args=draft,caller=scope)=>bridge.call(workflowDraftToolName,args,caller);
 await assert.rejects(save(),/active human/);active=true;
 await assert.rejects(save(draft,{...scope,threadId:'unrelated'}),/active human/);
 await assert.rejects(save({...draft,task_id:'foreign'}));
 await assert.rejects(save({...draft,steps:[],parameters:{},missing_fields:[]}));
 const declined={provider:owner.provider,threadId:'opted-out'};records.remember({...declined,intent:'Discuss only'});
 activeThread=declined.threadId;records.setConversationPlanning({...declined,enabled:false});
 await assert.rejects(save(draft,{...scope,threadId:declined.threadId}),/turned off/);
 assert.equal(records.tasks().length,0);activeThread=owner.threadId;
 // The untouched original chat is default-off, not explicitly opted out.
 events.length=0;
 const saved=await save();assert(!saved.isError);const task=records.bound(owner.provider,owner.threadId);
 assert.equal(task.projectId,'saved-project');assert.equal(task.threadId,owner.threadId);assert.equal(task.parameters.stride,null);
 assert.deepEqual([...task.missingFields].sort(),['engine','files','stride']);assert.equal(task.phase,'review');assert.equal(task.execution,undefined);assert.equal(task.deployment,undefined);assert.deepEqual(task.artifacts,[]);
 assert.equal(records.conversation(owner.provider,owner.threadId).planningMode,true);assert.deepEqual(records.conversation(other.provider,other.threadId),other);
 assert.deepEqual(events.map(event=>event.method),['studio/conversationUpdated','studio/taskUpdated']);assert.equal(events[0].params.conversation.taskId,task.id);assert.equal(events[1].params.task.id,task.id); // A save never selects another owner's screen.
 records.edit({id:task.id,changes:{stride:12}});
 const retry=JSON.parse((await save({...draft,parameters:{stride:777}})).content[0].text);
 assert.equal(retry.status,'existing');assert.equal(retry.id,task.id);assert.equal(retry.parameter_revision,2);
 assert.equal(records.tasks().length,1);assert.equal(records.read(task.id).parameters.stride,12);
 records.setConversationPlanning({...owner,enabled:false});
 catalog.db.close();catalog=new Catalog(directory);
 const restored=new TaskRecords(catalog,()=>{});assert.equal(restored.bound(owner.provider,owner.threadId).id,task.id);
 assert.equal(restored.read(task.id).parameters.stride,12);assert.equal(restored.conversation(owner.provider,owner.threadId).planningMode,false);
 assert.equal(connections,1,'only tool listing checked whether a worker existed; saving a draft did not');
 activeThread=declined.threadId;
 const later=createConversationDraftTool({records:restored,workflowDraftTurn:caller=>caller.threadId===activeThread?{request:'现在请把讨论整理成流程，其他先不做'}:null});
 const caller={...scope,threadId:declined.threadId};
 assert.throws(()=>later.open({...draft,user_request:'上次有人说要运行'},caller),/turned off/);
 assert.equal(later.open({...draft,user_request:'请把讨论整理成流程'},caller).status,'draft');
 assert.equal(restored.conversation(declined.provider,declined.threadId).planningOptOut,false);
});
