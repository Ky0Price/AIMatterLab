import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {createConversationDraftTool} from '../../backend/main/workspace/workflow-draft-tool.mjs';
import {workerToolBridge} from '../../agent/tools/terminal-mcp.mjs';
import {formatPreparedTaskTurn} from '../../agent/context/task-turn-context.mjs';
import {analyzeRoadmap,executionRoadmap} from '../../contracts/workflows/roadmap.mjs';
import {workflowDraftToolName} from '../../contracts/agent/managed-compute-capabilities.mjs';

const owner={provider:'deepseek',threadId:'original-chat'};
const request='请保存两支 GPUMD 调用的热力学流程，先复核草稿，不部署、不运行。';
const scope={...owner,sessionId:'review-fixture',checkCurrent:()=>true};
const controls={ice:'/inputs/ice/run.in',water:'/inputs/water/run.in'};
const structures={ice:'/inputs/ice/model.xyz',water:'/inputs/water/model.xyz'};
const potential='/inputs/nep.txt';
const singleJob={engine:'gpumd.md',files:[controls.ice,structures.ice,potential]};
const withoutGraph=({roadmap,...form})=>form;
const fields=task=>task.steps.flatMap(step=>step.fields||[]);
const fileField=(key,required=true)=>({key,label:key,type:key==='files'?'files':'file',required});

function draft(){
 const ids=['ice','water'];
 const resources=[{id:'potential',label:'NEP potential',field:'potential',basis:'user'}];
 const inputs=['potential'],outputs=[],steps=[];
 for(const id of ids){
  const control=id+'-control',structure=id+'-structure',goal=id+'-thermo';
  resources.push({id:control,label:id+' run.in',field:'control.'+id,file_name:'run.in',format:'gpumd.control',basis:'user'},
   {id:structure,label:id+' model.xyz',field:'structure.'+id,format:'extxyz',basis:'user'},
   {id:goal,label:id+' thermodynamics',format:'gpumd.thermo',basis:'user'});
  inputs.push(control,structure);outputs.push(goal);
  steps.push({id,label:id,tool:'gpumd.md',inputs:[{port:'control',resource:control},{port:'structure',resource:structure},{port:'potential',resource:'potential'}],outputs:[{port:'thermodynamics',resource:goal}]});
 }
 return {name:'Two thermodynamics series',steps:ids.map(id=>({id,title:id,fields:[fileField('control.'+id),fileField('structure.'+id)]})),
  parameters:{control:{...controls},structure:{...structures},potential},missing_fields:[],roadmap:{schema_version:1,resources,inputs,outputs,steps}};
}

// Real desktop catalog and desktop draft MCP routes; provider events are controlled.
// Paths are saved references only. No worker, model, scientific validation or dispatch.
function fixture(t){
 const root=mkdtempSync(path.join(os.tmpdir(),'aimlab-roadmap-agent-review-'));
 let catalog=new Catalog(root),records;
 t.after(()=>{catalog.db.close();rmSync(root,{recursive:true,force:true});});
 const initialize=()=>{records=new TaskRecords(catalog,()=>{});};
 initialize();
 const chat=records.remember({...owner,intent:request});
 const tools=()=>createConversationDraftTool({records,workflowDraftTurn:caller=>caller.provider===owner.provider&&caller.threadId===owner.threadId&&!caller.taskId?{request}:null,
  assertScope:caller=>{
   const task=records.bound(caller.provider,caller.threadId);
   if(!task||task.id!==caller.taskId||!caller.checkCurrent())throw Error('Wrong conversation owner');return task;
  }});
 const call=async(name,value,caller)=>{
  const bridge=workerToolBridge({conversationDraft:tools(),connection:()=>null,fetchApi:()=>assert.fail('No worker request during draft review')});
  const result=await bridge.call(name,value,caller);assert(!result.isError);return JSON.parse(result.content[0].text);
 };
 const event=(method,params,caller=owner)=>records.event({method,provider:caller.provider,params:{threadId:caller.threadId,...params}});
 const turn=(taskId,reviewMode=false,caller=owner)=>records.prepareTurnState(caller.provider,{threadId:caller.threadId,studioTaskId:taskId,reviewMode,input:[{type:'text',text:request}]});
 const complete=(status='completed',caller=owner,error)=>event('turn/completed',{turn:{status,error}},caller);
 const present=(taskId,value,caller=scope)=>call('present_task',{...value,task_id:taskId},{...caller,taskId});
 return {chat,draftTool:tools,get records(){return records;},get catalog(){return catalog;},reopen(){catalog.db.close();catalog=new Catalog(root);initialize();},event,turn,complete,present,
  save:(value=draft())=>call(workflowDraftToolName,value,scope),read:id=>records.read(id),async review(id,value){turn(id,true);await present(id,value);complete();return records.read(id);}};
}
function draftOnly(task){
 for(const key of ['deployment','deploymentDraft','execution','localInputReview','validation','workerSourceId'])assert.equal(task[key],undefined,key);
 assert.deepEqual(task.artifacts,[]);assert.deepEqual(task.review.artifactIds||[],[]);
}

for(const withManifest of [false,true])test(`same basenames on separate invocation ports do not collide (${withManifest?'with':'without'} a root manifest)`,async t=>{
 const f=fixture(t),value=draft();
 if(withManifest)Object.assign(value.parameters,{engine:'gpumd.md',files:[...Object.values(controls),...Object.values(structures),potential]});
 assert.notEqual(f.chat.planningMode,true);assert.equal(f.records.bound(owner.provider,owner.threadId),null);
 const receipt=await f.save(value),id=receipt.task_id;
 assert.equal(receipt.status,'draft');assert.deepEqual(receipt.missing_fields,[]);assert.equal(f.read(id).review.status,'not_run');
 assert.deepEqual(fields(f.read(id)).map(field=>field.key),fields(value).map(field=>field.key));
 assert.deepEqual(f.read(id).parameters,value.parameters);assert.deepEqual(analyzeRoadmap(f.read(id).roadmap,f.read(id).parameters).findings,[]);
 assert.equal(f.records.conversation(owner.provider,owner.threadId).planningMode,true);
 f.reopen();
 f.turn(id);const update=await f.present(id,withoutGraph(value));f.complete();
 assert.equal(update.has_roadmap,true);assert.deepEqual(update.missing_fields,[]);
 assert.equal(f.read(id).review.status,'not_run');assert.equal(f.read(id).parameterRevision,receipt.parameter_revision);
 const context=f.turn(id,true),prompt=formatPreparedTaskTurn(context).input.at(-1).text;
 const graphLine=prompt.split('\n').find(line=>line.startsWith('Current roadmap, goal-relevant precedence and open planning items: '));
 assert(graphLine,'The review must receive the saved roadmap, not just generic input instructions');
 const observed=JSON.parse(graphLine.slice(graphLine.indexOf(': ')+2)).roadmap;
 for(const step of observed.steps){
  const control=step.inputs.find(input=>input.port==='control');
  assert.equal(control?.resource,step.id+'-control');
  assert.equal(observed.resources.find(r=>r.id===control.resource)?.field,'control.'+step.id);
 }
 assert.deepEqual(observed,value.roadmap);assert.match(prompt,/form-only edits omit the roadmap/i);
 assert.doesNotMatch(prompt,/parameters\.engine \(registered engine ID\)/);
 assert.deepEqual(context.interaction.workflow.missingFields,[]);
 await f.present(id,withoutGraph(value));f.complete();
 const reviewed=f.read(id);
 assert.deepEqual(reviewed.roadmap,value.roadmap);assert.deepEqual(reviewed.parameters,value.parameters);
 assert.equal(reviewed.review.status,'ready');assert.equal(reviewed.review.parameterRevision,receipt.parameter_revision);draftOnly(reviewed);
 assert.deepEqual(f.catalog.list('roadmap-execution-index'),[]);
});

test('valid flat GPUMD inputs do not hide broken graph resources',async t=>{
 for(const [name,change,diagnostic] of [
  ['input_needed',value=>{delete value.parameters.control.ice;value.steps[0].fields=[];},/输入待提供：ice-control.*control\.ice/],
  ['ambiguous_file',value=>{value.parameters.control.ice=[controls.ice,controls.water];value.steps[0].fields=[];},/多个同名候选：ice-control.*run\.in/],
  ['no_source',value=>{value.roadmap.steps[0].outputs=[];},/缺少来源：ice-thermo/],
  ['initial-as-goal',value=>{value.roadmap.outputs.push('ice-control');},/目标缺少生产调用：ice-control/],
  ['not a file path',value=>{value.parameters.control.ice='run.in';},/绝对文件路径：ice-control/],
  ['absent invocation settings',value=>{value.roadmap.steps[0].parameter_field='settings.ice';},/调用缺少参数对象：ice.*settings\.ice/],
  ['disconnected invocation',value=>{value.roadmap.steps.push({id:'orphan',label:'Orphan',tool:'example.orphan',inputs:[],outputs:[]});},/调用未连到目标产物：orphan/]
 ])await t.test(name,async t=>{
  const f=fixture(t),value=draft();Object.assign(value.parameters,singleJob);change(value);
  const receipt=await f.save(value);assert.equal(receipt.status,'draft');
  const result=await f.review(receipt.task_id,withoutGraph(value));
  assert.equal(result.review.status,'needs-information');assert.match(result.review.summary,diagnostic);draftOnly(result);
 });
});

test('an empty roadmap can be saved, and display-only findings are not blockers',async t=>{
 const f=fixture(t),empty={name:'Pending graph',steps:[],parameters:{},missing_fields:[],roadmap:{schema_version:1,inputs:[],outputs:[],resources:[],steps:[]}};
 const {task_id:id}=await f.save(empty);assert.equal(f.read(id).review.status,'not_run');
 assert.match((await f.review(id,withoutGraph(empty))).review.summary,/尚未声明目标产物/);
 const value=draft();value.roadmap.resources.push({id:'notes-only',label:'Unlinked resource declaration'});
 value.roadmap.resources.find(resource=>resource.id==='ice-thermo').basis='inferred';
 assert.deepEqual(new Set(analyzeRoadmap(value.roadmap,value.parameters).findings.map(item=>item.code)),new Set(['unused_resource','confirm']));
 assert.equal((await f.review(id,value)).review.status,'ready');
});

test('explicit root requirements survive omission, including when files is a basename-selected graph input',async t=>{
 const f=fixture(t),value=draft();
 value.steps.unshift({id:'run-inputs',title:'Declared run inputs',fields:[{key:'engine',label:'Engine',type:'select',options:['gpumd.md'],required:true},fileField('files')]});
 value.roadmap.resources.find(resource=>resource.id==='ice-control').field='files';
 value.parameters.files=[controls.ice];delete value.parameters.control.ice;
 value.steps[1].fields=value.steps[1].fields.filter(field=>field.key!=='control.ice');
 const {task_id:id,missing_fields}=await f.save(value);assert.deepEqual(missing_fields,['engine']);
 const user=f.records.edit({id,changes:{engine:'gpumd.md',files:[controls.ice,potential]}});
 const {files: _selectedFiles,...withoutRoot}=value.parameters;
 const result=await f.review(id,{...withoutGraph(value),parameters:withoutRoot,steps:value.steps.slice(1)});
 assert.equal(result.review.status,'ready');assert.deepEqual(result.parameters.files,user.parameters.files);assert.equal(result.parameters.engine,'gpumd.md');
 assert(fields(result).find(field=>field.key==='files').required);
 assert(fields(result).find(field=>field.key==='engine').required);
 f.turn(id);await f.present(id,{...withoutGraph(value),parameters:withoutRoot,steps:value.steps.slice(1)});f.complete();
 assert.deepEqual(f.read(id).parameters.files,user.parameters.files);
 const cleared=f.records.edit({id,changes:{files:[]}});assert.deepEqual(cleared.missingFields,['files']);
 const blocked=await f.review(id,{...withoutGraph(value),parameters:withoutRoot,steps:value.steps.slice(1)});
 assert.equal(blocked.review.status,'needs-information');assert.match(blocked.review.summary,/files.*ice-control/);
});

test('a normal first save can adopt a graph without carrying over single-job defaults',async t=>{
 const f=fixture(t),value=draft(),{task_id:id,missing_fields}=await f.save(withoutGraph(value));
 assert.deepEqual(missing_fields,['engine']);
 const expectedFiles=[controls.ice,structures.ice,controls.water,structures.water];
 const savedFiles=f.read(id).parameters.files;
 assert.equal(new Set(savedFiles).size,4);
 assert.deepEqual([...savedFiles].sort(),[...expectedFiles].sort());
 f.reopen();assert.deepEqual(f.read(id).parameters.files,savedFiles);
 f.turn(id);const graph=await f.present(id,value);f.complete();
 assert.equal(graph.has_roadmap,true);assert.deepEqual(graph.missing_fields,[]);
 assert(!Object.hasOwn(f.read(id).parameters,'files'));assert.equal(f.read(id).review.status,'not_run');
 assert.equal((await f.review(id,withoutGraph(value))).review.status,'ready');
});

test('old graph rows are preserved on reopen and can be recovered by re-presenting the authored form',async t=>{
 const f=fixture(t),value=draft(),{task_id:id}=await f.save(value);
 const legacy=f.read(id);delete legacy.declaredRootInputs;
 legacy.steps.unshift({id:'inputs',title:'引擎与输入',fields:[{key:'engine',label:'计算引擎',type:'select',required:true},fileField('files')]});
 legacy.missingFields=['engine','files'];f.catalog.put('agent-task',id,legacy);
 f.reopen();const turn=f.turn(id,true);
 assert.deepEqual(turn.interaction.workflow.steps,legacy.steps);
 assert.deepEqual(turn.interaction.workflow.missingFields,legacy.missingFields);
 await f.present(id,withoutGraph(value));f.complete();
 const recovered=f.read(id);assert.equal(recovered.review.status,'ready');assert.deepEqual(recovered.steps,value.steps);
 assert.deepEqual(recovered.roadmap,legacy.roadmap);assert.deepEqual(recovered.missingFields,[]);
});

test('a human graph edit during review survives the late result and requires a fresh review',async t=>{
 const f=fixture(t),value=draft(),{task_id:id}=await f.save(value);
 f.turn(id,true);
 const edited=f.records.editRoadmap({taskId:id,stepId:'water',base:f.read(id).roadmap,depends_on:['ice']},{...owner,taskId:id});
 assert.equal(edited.manualRoadmapRevision,edited.parameterRevision);
 const late={...value,parameters:{...value.parameters,control:{...controls,water:'/inputs/replaced/run.in'}}};
 await f.present(id,late);f.complete();
 const stale=f.read(id);assert.deepEqual(stale.parameters,edited.parameters);assert.equal(stale.review.status,'stale');assert.equal(stale.parameterRevision,edited.parameterRevision);
 assert.deepEqual(stale.roadmap,edited.roadmap);assert.deepEqual(stale.manualEdits,{});
 assert.equal((await f.review(id,withoutGraph(value))).review.status,'ready');
});

test('ordinary graph revisions withdraw old review; only display groups and tiers preserve scientific identity',async t=>{
 const f=fixture(t),value=draft(),{task_id:id}=await f.save(value);
 value.parameters.altControl=controls.ice;
 const ready=await f.review(id,value);
 assert.equal(ready.review.status,'ready');
 const display=structuredClone(value);
 display.roadmap.display_groups=[{id:'both',label:'Both branches',members:['ice','water']}];
 display.steps[0].fields[0].display={advanced:true,priority:5};display.steps[1].fields[0].advanced=true;
 f.turn(id);await f.present(id,display);f.complete();
 const grouped=f.read(id);assert.equal(grouped.parameterRevision,ready.parameterRevision);
 assert.deepEqual(grouped.review,ready.review);assert.deepEqual(executionRoadmap(grouped.roadmap),executionRoadmap(ready.roadmap));
 assert.deepEqual(grouped.roadmap.display_groups,display.roadmap.display_groups);assert.deepEqual(grouped.steps,display.steps);
 for(const mutate of [v=>v.roadmap.resources.find(resource=>resource.id==='ice-control').field='altControl',v=>v.roadmap.steps[1].depends_on=['ice']]){
  const before=f.read(id);mutate(display);
  f.turn(id);await f.present(id,display);f.complete();const changed=f.read(id);
  assert.equal(changed.parameterRevision,before.parameterRevision+1);assert.equal(changed.review.status,'not_run');
  assert.deepEqual(changed.parameters,before.parameters);assert.deepEqual(changed.steps,before.steps);
  assert.equal((await f.review(id,withoutGraph(display))).review.status,'ready');
 }
 const cyclic=structuredClone(display);cyclic.roadmap.steps[0].depends_on=['water'];
 f.turn(id);await assert.rejects(f.present(id,cyclic),/Cyclic roadmap/);
 assert.deepEqual(f.read(id).roadmap,display.roadmap);
});

test('graph review needs a successful present_task in a completed, owned review turn',async t=>{
 const f=fixture(t),value=draft(),{task_id:id}=await f.save(value);
 const outsider={...owner,threadId:'another-conversation'};
 f.records.remember({...outsider,intent:'Unrelated'});
 const result={id,kind:'task-parameters',...withoutGraph(value)};
 f.turn(id,true);
 const external={...scope,...outsider,taskId:id},before=f.read(id),snapshots=f.catalog.list('roadmap-execution-index');
 const draftTool=f.draftTool();
 assert.equal(draftTool.list(external),null);
 await assert.rejects(f.present(id,withoutGraph(value),external),/no authorized scientific worker connection/);
 assert.throws(()=>draftTool.call({...withoutGraph(value),task_id:id},external),/Wrong conversation owner/);
 assert.deepEqual(f.read(id),before);
 assert.deepEqual(f.catalog.list('roadmap-execution-index'),snapshots);
 f.event('item/completed',{item:{tool:'present_task',result}},outsider);f.complete('completed',outsider);
 assert.equal(f.read(id).review.status,'reviewing');
 f.event('item/completed',{item:{tool:'run_status',result}});
 f.event('item/completed',{item:{tool:'present_task',status:'failed',result}});
 f.complete();assert.equal(f.read(id).review.status,'needs-information');
 for(const status of ['failed','cancelled','interrupted']){
  f.turn(id,true);await f.present(id,withoutGraph(value));f.complete(status);f.complete();
  assert.equal(f.read(id).review.status,'needs-information');
 }
 f.turn(id,true);await f.present(id,withoutGraph(value));f.records.failedTurn(owner.provider,owner.threadId,Error('model unavailable'));f.complete();
 assert.equal(f.read(id).review.status,'needs-information');assert.match(f.read(id).review.summary,/model unavailable/);
});

test('ordinary single-job draft and checks remain independent of Roadmap review',async t=>{
 const f=fixture(t),value={name:'A single GPUMD job',steps:['MD'],parameters:{},missing_fields:[]};
 const {task_id:id,missing_fields}=await f.save(value);assert.deepEqual(missing_fields,['engine','files']);
 const prompt=formatPreparedTaskTurn(f.turn(id)).input.at(-1).text;assert.match(prompt,/parameters\.engine \(registered engine ID\)/);
 assert.equal((await f.review(id,{...value,parameters:singleJob})).review.status,'ready');
 const duplicate=await f.review(id,{...value,parameters:{...singleJob,files:[...singleJob.files,controls.water]}});
 assert.equal(duplicate.review.status,'needs-information');assert.match(duplicate.review.summary,/输入文件名重复或无效/);
 f.records.edit({id,changes:{files:[structures.ice,potential]}});
 const removed=await f.review(id,{...value,parameters:singleJob});
 assert.equal(removed.review.status,'needs-information');assert.match(removed.review.summary,/缺少引擎实际输入文件：run\.in/);
});

test('v1 still requires the old prepared-module path even with a roadmap',async t=>{
 const f=fixture(t),task=f.records.create({...owner,planningMode:true,workflowVersion:1,request});
 const value=draft(),id=task.id;
 // The legacy provider result reaches TaskRecords directly (not the v2 desktop tool).
 f.turn(id,true);f.event('item/completed',{item:{tool:'present_task',result:{...value,id,kind:'task-parameters'}}});f.complete();
 const result=f.read(id);assert.equal(result.workflowVersion,1);assert.equal(result.review.status,'needs-information');
 assert.match(result.review.summary,/准备实际模块草稿/);assert.deepEqual(result.roadmap,value.roadmap);draftOnly(result);
});

test('CV/bias rendering still gates draft completeness, with and without a roadmap',async t=>{
 for(const hasRoadmap of [false,true])await t.test(hasRoadmap?'graph':'single draft',async t=>{
  const f=fixture(t),value=hasRoadmap?draft():{name:'pyGAS draft',steps:['pyGAS'],parameters:{engine:'pygas.build',files:['/inputs/build_bias.py']},missing_fields:[]};
  const {task_id:id}=await f.save(value);
  if(hasRoadmap)value.roadmap.steps[0].tool='pygas.build';
  for(const composition of [{status:'draft',render_blocked:false},{status:'rendered',render_blocked:true,reasons:['missing source identity']}]){
   f.records.save({...f.read(id),composition});
   f.turn(id,true);
   // Authoring-owned drafts receive the worker present_task result via the provider.
   f.event('item/completed',{item:{tool:'present_task',status:'completed',result:{id,kind:'task-parameters',...value}}});f.complete();
   const result=f.read(id);assert.equal(result.review.status,'needs-information');
   assert.match(result.review.summary,composition.render_blocked?/missing source identity/:/CV\/bias组合图尚不能生成/);draftOnly(result);
  }
 });
});
