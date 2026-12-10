import test from 'node:test';
import assert from 'node:assert/strict';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {createConversationDraftTool} from '../../backend/main/workspace/workflow-draft-tool.mjs';
import {workerToolBridge} from '../../agent/tools/terminal-mcp.mjs';
import {toolFailure} from '../../agent/tools/tool-failure.mjs';

const owner={provider:'codex',threadId:'discussion'};
const firstSave='save_calculation_workflow', update='present_task';
const input={port:'input',resource:'source'}, output={port:'output',resource:'result'};
const native={kind:'native',label:'Native control',step_id:'action',port:'input',row_id:'mode',stage:1};
const field={kind:'field',label:'Count',step_id:'action',field:'settings.count'};
const draft={name:'Example draft',missing_fields:['source_file'],parameters:{source_file:null,settings:{count:2}},
 steps:[{id:'action',title:'Action',fields:[{key:'settings.count',label:'Count',type:'integer',required:true},
  {key:'source_file',label:'Source',type:'file',required:true}]}],
 roadmap:{schema_version:1,resources:[{id:'source',label:'Source',field:'source_file'},{id:'result',label:'Result'}],
  inputs:['source'],outputs:['result'],steps:[{id:'action',tool:'fixture.action',label:'Action',parameter_field:'settings',inputs:[input],outputs:[output]}],
  display_groups:[{id:'overview',label:'Overview',members:['action'],primary:[field,native]}]}};

function fixture(){
 const rows=new Map(),events=[],catalog={get:(kind,id)=>structuredClone(rows.get(kind+':'+id)),
  list:kind=>[...rows].filter(([key])=>key.startsWith(kind+':')).map(([,row])=>structuredClone(row)),
  put:(kind,id,row)=>rows.set(kind+':'+id,structuredClone(row)),transaction:fn=>fn()};
 const records=new TaskRecords(catalog,event=>events.push(event));
 const request='Save this draft for review';records.remember({...owner,intent:request});
 const scope={...owner,sessionId:'fixture-session',taskId:null,checkCurrent:()=>true};
 let active=true,firstSaveWitnesses=0,connections=0;
 const conversationDraft=createConversationDraftTool({records,onFirstSave:()=>firstSaveWitnesses++,
  workflowDraftTurn:caller=>active&&caller.threadId===scope.threadId&&caller.sessionId===scope.sessionId?{request}:null,
  assertScope:caller=>{
   const task=records.bound(caller.provider,caller.threadId);
   if(!task||task.id!==caller.taskId||!caller.checkCurrent())throw Error('Wrong saved owner');
   return task;
  }});
 const bridge=workerToolBridge({conversationDraft,connection:()=>{connections++;return null;},
  fetchApi:()=>assert.fail('Desktop draft tools must not call a worker')});
 return {records,scope,bridge,events,snapshot:()=>structuredClone(rows),witnesses:()=>firstSaveWitnesses,
  connections:()=>connections,closeTurn:()=>{active=false;},activate(taskId){
   records.prepareTurnState(owner.provider,{threadId:owner.threadId,studioTaskId:taskId,planningMode:true,input:[]});
   return {...scope,taskId};
  }};
}

async function saved(f,name,args,scope){
 const result=await f.bridge.call(name,args,scope);
 assert.equal(result.isError,false);
 return JSON.parse(result.content[0].text);
}

async function rejected(f,name,args,scope,original,hint){
 const before=f.snapshot(),events=f.events.length,witnesses=f.witnesses();
 await assert.rejects(f.bridge.call(name,args,scope),error=>{
  assert.equal(error.operationNotStarted,true);
  // Exercise the same error envelope used by the desktop MCP, without a socket.
  const result=toolFailure(error,{toolName:name});
  assert.equal(result.isError,true);
  const {message,operation_state,automatic_retry}=JSON.parse(result.content[0].text);
  assert.equal(operation_state,'not_started');
  assert.equal(automatic_retry,false);
  assert(message.startsWith(original),message);
  if(hint)assert.match(message.slice(original.length),hint);
  else assert.equal(message,original);
  assert(message.length<500);
  assert.doesNotMatch(result.content[0].text,/PRIVATE|\/not-for-tool|injected-key/);
  return true;
 });
 assert.deepEqual(f.snapshot(),before);
 assert.equal(f.events.length,events);
 assert.equal(f.witnesses(),witnesses);
}

test('the exposed desktop draft descriptions distinguish form fields, invocations, ports and native sources',async()=>{
 const f=fixture();
 const {tools:chatTools}=await f.bridge.list(f.scope);
 assert.deepEqual(chatTools.map(tool=>tool.name),[firstSave]);
 const [save]=chatTools;
 assert(!Object.hasOwn(save.inputSchema.properties,'task_id'));
 const receipt=await saved(f,firstSave,draft,f.scope);
 const {tools:taskTools}=await f.bridge.list(f.activate(receipt.task_id));
 assert.deepEqual(taskTools.map(tool=>tool.name),[update]);
 const [present]=taskTools;
 assert(present.inputSchema.required.includes('task_id'));
 for(const tool of [save,present]){
  const text=tool.description;
  assert.match(text,/Top-level steps are form sections: \[\{id,title,fields:.*Use objects for editable fields/);
  assert.match(text,/schema_version:1,resources:\[\{id,label,\.\.\.\}\],inputs:\[resourceId\],outputs:\[resourceId\]/);
  assert.match(text,/steps:\[\{id,tool,label,inputs:\[\{port,resource\}\],outputs:\[\{port,resource\}\]\}\]/);
  assert.match(text,/string resource IDs in roadmap inputs\/outputs/);
  assert.match(text,/by id.*dot paths into parameters/);
  assert.match(text,/Do not invent data sources.*basis.*omit if unknown/);
  assert.match(text,/native .*observed adapter row.*bound initial input port/);
 }
});

test('registered shape failures return only local schema keys before either draft tool writes',async()=>{
 const f=fixture(), secret='/not-for-tool/PRIVATE';
 const cases=[
  [v=>v.steps[0]={...v.roadmap.steps[0]}, '.steps: unknown field', /Required keys: id, title, fields\./],
  [v=>v.steps[0].fields=secret, '.steps.fields: expected array', /array of \{key, label, type, required\}/],
  [v=>v.roadmap.schema_version='1', '.roadmap.schema_version: expected 1', /Use numeric 1/],
  [v=>v.roadmap.resources[0][secret]=secret, '.roadmap.resources[0]: unknown field', /Required keys: id, label\..*Allowed keys: .*file_name, basis\./],
  [v=>v.roadmap.inputs=[{port:'input',resource:secret}], '.roadmap.inputs[0]: expected string', /resource ID strings, not port bindings/],
  [v=>{const [step]=v.roadmap.steps;delete step.tool;step.tool_id=secret;step.bindings={};}, '.roadmap.steps[0]: unknown field', /Required keys: id, tool, label, inputs, outputs\./],
  [v=>delete v.roadmap.steps[0].label, '.roadmap.steps[0].label: required', /Required keys: id, tool, label, inputs, outputs\./],
  [v=>v.roadmap.steps[0].inputs={input:secret}, '.roadmap.steps[0].inputs: expected array', /array of \{port, resource\}/],
  [v=>v.roadmap.steps[0].inputs=[{port:'input','injected-key':secret}], '.roadmap.steps[0].inputs[0]: unknown field', /Allowed keys: port, resource\./],
  [v=>v.roadmap.steps[0].outputs=[{port:'output'}], '.roadmap.steps[0].outputs[0].resource: required', /Required keys: port, resource\./],
  [v=>v.roadmap.display_groups[0].primary[1].path=secret, '.roadmap.display_groups[0].primary[1]: unknown field', /Allowed keys: .*port, row_id, stage\./],
 ];
 const check=async(name,scope)=>{
  for(const [mutate,location,hint] of cases){
   const args=structuredClone(draft);mutate(args);
   if(scope.taskId)args.task_id=scope.taskId;
   await rejected(f,name,args,scope,name+location,hint);
  }
  const args={...draft,roadmap:{...draft.roadmap,outputs:[secret]}};
  if(scope.taskId)args.task_id=scope.taskId;
  await rejected(f,name,args,scope,'Unknown roadmap resource');
 };
 await check(firstSave,f.scope);
 assert.equal(f.connections(),0,'first save never even looks up a worker');
 assert.equal(f.records.bound(owner.provider,owner.threadId),null);
 assert.equal(f.records.conversation(owner.provider,owner.threadId).planningMode,undefined);
 assert.equal(f.witnesses(),0);

 const first=await saved(f,firstSave,draft,f.scope), id=first.task_id;
 const scope=f.activate(id);
 await check(update,scope);
 assert.equal(f.witnesses(),1);
 assert.equal(first.status,'draft');
 assert.equal(first.has_roadmap,true);
 assert.equal(first.parameter_revision,1);
 assert.deepEqual(first.display_groups[0].primary,[{...field,field_type:'integer',editable:true},
  {kind:'resource',label:native.label,step_id:native.step_id,resource_id:'source',editable:false,
   native_target:{step_id:native.step_id,port:native.port,row_id:native.row_id,stage:native.stage}}]);
 assert.deepEqual(f.records.read(id).roadmap,draft.roadmap);
 const next=await saved(f,update,{...draft,task_id:id,parameters:{...draft.parameters,settings:{count:3}}},scope);
 assert.equal(next.task_id,id);
 assert.equal(next.parameter_revision,2);
 assert.deepEqual(next.display_groups,first.display_groups);
 const task=f.records.read(id);
 assert.deepEqual(task.roadmap.steps[0].inputs,[input]);
 assert.deepEqual(task.roadmap.steps[0].outputs,[output]);
 assert.equal(task.parameters.settings.count,3);
 assert.equal(task.deployment,undefined);
 assert.equal(task.execution,undefined);
 assert.deepEqual(task.artifacts,[]);
 assert.deepEqual(f.records.tasks().map(task=>task.id),[id]);
 assert.equal(f.witnesses(),1);
});

test('shape guidance does not supersede turn scope, opt-out or draft ownership',async()=>{
 const f=fixture();
 const wrongShape={...draft,steps:[draft.roadmap.steps[0]]};
 f.closeTurn();
 await rejected(f,firstSave,wrongShape,f.scope,'An active human conversation turn is required to save a calculation workflow');
 const optedOut=fixture();
 optedOut.records.setConversationPlanning({...owner,enabled:false});
 await rejected(optedOut,firstSave,draft,optedOut.scope,'Workflow generation was turned off for this conversation');
 const {task_id:id}=await saved(optedOut,firstSave,{...draft,user_request:'Save this draft'},optedOut.scope);
 const scope=optedOut.activate(id);
 await rejected(optedOut,update,{...wrongShape,task_id:'another-task'},scope,'The draft must belong to this conversation');
});
