import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {createConversationDraftTool} from '../../backend/main/workspace/workflow-draft-tool.mjs';
import {workerToolBridge} from '../../agent/tools/terminal-mcp.mjs';
import {createRoadmapController} from '../../backend/main/workspace/roadmap-execution.mjs';
import {reviewFingerprint} from '../../backend/main/workspace/review-authority.mjs';
import {analyzeRoadmap,executionRoadmap,projectRoadmapDisplayGroups,resolveRoadmapInput,validateRoadmap} from '../../contracts/workflows/roadmap.mjs';

const request='Compare an ice-start and a liquid-water-start temperature sweep';
const owner={provider:'codex',threadId:'temperature-sweep'};
const ids=['ice-1','water-1','ice-2','water-2'];
const controls=Object.fromEntries(ids.map(id=>[id,`/fixture/${id}/run.in`]));
const structures={ice:'/fixture/ice/model.xyz',water:'/fixture/water/model.xyz'};
const potential='/fixture/model/nep.txt';
const field=(key,type='number')=>({key,label:key,type,required:true});
const note={kind:'note',label:'Starting phase',text:'Use distinct initial structures; no phase inference from the control filename.'};
const resource=(id,resourceId=id+'-control')=>({kind:'resource',label:'Control file',step_id:id,resource_id:resourceId});
const temperature=(id,field=`sweep.${id}.temperature`)=>({kind:'field',label:'Temperature (K)',step_id:id,field});
const nativeTarget=(step_id,overrides={})=>({kind:'native',label:'Integration steps',step_id,port:'control',row_id:'run-steps',stage:1,...overrides});

function draft(){
 const files=[...Object.values(controls),...Object.values(structures),potential];
 const resources=[...ids.map(id=>({id:id+'-control',label:'run.in',field:`control.${id}`,basis:'user'})),
  ...Object.keys(structures).map(phase=>({id:phase+'-structure',label:'model.xyz',field:`structure.${phase}`,basis:'user'})),
  {id:'potential',label:'Potential',field:'potential_file',basis:'user'}];
 const inputs=resources.map(resource=>resource.id),outputs=ids.map(id=>id+'-thermo');
 resources.push(...outputs.map(id=>({id,label:id,basis:'user'})));
 const steps=ids.map(id=>{
  const phase=id.split('-')[0];
  return {id,tool:'gpumd.md',label:id,parameter_field:`sweep.${id}`,
   inputs:[{port:'control',resource:id+'-control'},{port:'structure',resource:phase+'-structure'},{port:'potential',resource:'potential'}],
   outputs:[{port:'thermodynamics',resource:id+'-thermo'}],...id.endsWith('-2')?{depends_on:[phase+'-1']}:{} };
 });
 return {name:'Ice–water temperature sweep',missing_fields:[],
  parameters:{engine:'gpumd.md',files,control:{...controls},structure:{...structures},potential_file:potential,
   sweep:Object.fromEntries(ids.map(id=>[id,{temperature:id.endsWith('-1')?260:280,n_steps:100}]))},
  steps:ids.map(id=>({id,title:id,fields:[field(`sweep.${id}.temperature`),field(`sweep.${id}.n_steps`,'integer')]})),
  roadmap:{schema_version:1,resources,inputs,steps,outputs,display_groups:[
   {id:'ice',label:'Ice branch',members:['ice-1','ice-2'],primary:[temperature('ice-1'),resource('ice-2'),note,
    {kind:'field',label:'Sampling steps',step_id:'ice-2',field:'sweep.ice-2.n_steps'}]},
   {id:'water',label:'Liquid branch',members:['water-1','water-2'],primary:[temperature('water-1'),resource('water-2')]},
  ]}};
}

function fixture(){
 const rows=new Map(),catalog={get:(kind,id)=>structuredClone(rows.get(kind+':'+id)),
  list:kind=>[...rows].filter(([key])=>key.startsWith(kind+':')).map(([,row])=>structuredClone(row)),
  put:(kind,id,value)=>rows.set(kind+':'+id,structuredClone(value)),transaction:fn=>fn()};
 const records=new TaskRecords(catalog,()=>{});
 records.remember({...owner,intent:request});
 const scope={...owner,sessionId:'fixture-session',checkCurrent:()=>true};
 const tools=createConversationDraftTool({records,workflowDraftTurn:()=>({request}),assertScope:caller=>{
  const task=records.bound(caller.provider,caller.threadId);
  if(!task||task.id!==caller.taskId||!caller.checkCurrent())throw Error('Wrong saved owner');return task;
 }});
 const connections=[],fetches=[];
 const bridge=workerToolBridge({connection:caller=>{connections.push(caller);return null;},
  fetchApi:(...args)=>{fetches.push(args);assert.fail('Draft authoring must not call the worker');},conversationDraft:tools});
 const call=async(name,args,caller)=>JSON.parse((await bridge.call(name,args,caller)).content[0].text);
 return {catalog,records,connections,fetches,scope,save:value=>call('save_calculation_workflow',value,scope),
  present:(taskId,value,caller=scope)=>call('present_task',{...value,task_id:taskId},{...caller,taskId}),
  activate:taskId=>records.prepareTurnState(owner.provider,{threadId:owner.threadId,studioTaskId:taskId,planningMode:true,input:[]})};
}

test('both draft tools save non-adjacent repeated invocations in the same conversation and return actual summary types',async()=>{
 const f=fixture(),input=draft(),first=await f.save(input),id=first.task_id;
 assert.equal(first.status,'draft');assert.deepEqual(f.connections,[]);
 const task=f.records.read(id),groups=task.roadmap.display_groups;
 assert.deepEqual(task.roadmap.steps.map(step=>step.id),ids);
 assert.equal(new Set(task.roadmap.steps.map(step=>step.tool)).size,1);
 assert.deepEqual(first.display_groups.map(group=>group.members),[['ice-1','ice-2'],['water-1','water-2']]);
 const [writable,readOnly,explanation,integer]=first.display_groups[0].primary;
 assert.deepEqual(writable,{...groups[0].primary[0],editable:true,field_type:'number'});
 assert.deepEqual(integer,{...groups[0].primary[3],editable:true,field_type:'integer'});
 assert.deepEqual(readOnly,{...resource('ice-2'),editable:false});
 assert.deepEqual(explanation,{...note,editable:false});
 assert.deepEqual(first.display_groups,projectRoadmapDisplayGroups(task.roadmap,task));
 assert.equal(task.deployment,undefined);assert.equal(task.execution,undefined);assert.deepEqual(task.artifacts,[]);
 assert.equal(task.roadmap.tool_group,undefined);
 for(const [stepId,path] of Object.entries(controls)){
  assert.equal(resolveRoadmapInput(task.parameters,task.roadmap.resources.find(file=>file.id===stepId+'-control')).value,path);
 }
 f.activate(id);
 // The GUI uses the sole resolved field with the existing one-field edit path.
 const changed=f.records.edit({id,changes:{[writable.field]:265}});
 assert.equal(changed.parameters.sweep['ice-1'].temperature,265);
 for(const otherId of ids.slice(1))assert.deepEqual(changed.parameters.sweep[otherId],task.parameters.sweep[otherId]);
 assert.deepEqual(changed.parameters.control,controls);
 const updated={...input,steps:changed.steps,parameters:changed.parameters,roadmap:structuredClone(input.roadmap)};
 updated.roadmap.display_groups[0].label='Ice-start trajectory series';
 const second=await f.present(id,updated);
 assert.equal(second.task_id,id);assert.equal(second.parameter_revision,changed.parameterRevision);
 assert.equal(second.display_groups[0].label,'Ice-start trajectory series');
 assert.deepEqual(second.display_groups[0].primary[0],writable);
 assert.deepEqual(executionRoadmap(f.records.read(id).roadmap),executionRoadmap(task.roadmap));
 assert.deepEqual(analyzeRoadmap(task.roadmap,task.parameters),analyzeRoadmap(executionRoadmap(task.roadmap),task.parameters));
 const {roadmap,...form}=updated;
 assert.deepEqual((await f.present(id,form)).display_groups,second.display_groups);
 assert.deepEqual((await f.present(id,{...updated,roadmap:{...roadmap,display_groups:[]}})).display_groups,[]);
 assert.equal(f.records.tasks().length,1);
});

test('invalid group identity or summary is rejected; uncertain, shared and resource fields never get write bindings',async()=>{
 const f=fixture(),original=draft(),badFirst=draft();
 badFirst.roadmap.display_groups[0].members=['gpumd.md'];
 await assert.rejects(f.save(badFirst),error=>error.operationNotStarted===true);
 assert.deepEqual(f.records.tasks(),[]);
 const id=(await f.save(original)).task_id;f.activate(id);
 const invalid=[
  (plan,group)=>group.id='bad/id',(_plan,group)=>group.members=[],
  (_plan,group)=>group.members.push('gpumd.md'),(_plan,group)=>group.members.push('ice-1'),
  (plan,group)=>plan.display_groups.push({...group,label:'Duplicate'}),
  (_plan,group)=>group.primary.push(temperature('water-1')),
  (_plan,group)=>group.primary.push(temperature('ice-1','__proto__.temperature')),
  (_plan,group)=>group.primary.push(resource('ice-1','water-1-control')),
  (_plan,group)=>group.primary.push({...resource('ice-1'),field:'control.ice-1'}),
  (_plan,group)=>group.primary.push({kind:'field',label:'Missing path',step_id:'ice-1'}),
   (_plan,group)=>group.primary.push(nativeTarget('water-1')),
   (_plan,group)=>group.primary.push(nativeTarget('ice-1',{port:'thermodynamics'})),
   (_plan,group)=>group.primary.push(nativeTarget('ice-1',{bindingKey:'untrusted'})),
   (_plan,group)=>group.primary.push(nativeTarget('ice-1',{path:'/fixture/water-1/run.in'})),
   (_plan,group)=>group.primary.push(nativeTarget('ice-1',{stage:0})),
   (plan,group)=>{
    plan.steps[0].inputs.push({port:'upstream',resource:'water-1-thermo'});
    group.primary.push(nativeTarget('ice-1',{port:'upstream'}));
   },
 ];
 for(const mutate of invalid){
  const value=draft();mutate(value.roadmap,value.roadmap.display_groups[0]);
  assert.throws(()=>validateRoadmap(value.roadmap));
  await assert.rejects(f.present(id,value),error=>error.operationNotStarted===true);
 }
 const old=f.records.read(id);
 assert.deepEqual(old.roadmap,validateRoadmap(original.roadmap));
 await assert.rejects(f.present(id,original,{...owner,threadId:'another',sessionId:'fixture-session',checkCurrent:()=>true}),/no authorized scientific worker/);
 const uncertain=draft();
 uncertain.roadmap.steps[2].parameter_field='sweep.ice-1'; // the first invocation no longer owns exclusive parameters
 uncertain.roadmap.display_groups[0].primary=[temperature('ice-1'),temperature('ice-1','sweep.water-1.temperature'),
  temperature('ice-1','sweep.ice-1.inferred'),{kind:'field',label:'Not an edit path',step_id:'ice-1',field:'control.ice-1'}];
 uncertain.parameters.sweep['ice-1'].inferred=10; // present as a value, but not declared for the invocation
 const distinct={...uncertain.roadmap,steps:original.roadmap.steps};
 assert.deepEqual(projectRoadmapDisplayGroups(distinct,uncertain)[0].primary.map(item=>item.editable),[true,false,false,false]);
 const receipt=await f.present(id,uncertain);
 assert(receipt.display_groups[0].primary.every(entry=>entry.editable===false&&entry.source.step_id==='ice-1'&&!Object.hasOwn(entry,'field')));
 const blocked=(change)=>{
  const value=draft();change(value);
  assert.equal(projectRoadmapDisplayGroups(value.roadmap,value)[0].primary[0].editable,false);
 };
 blocked(value=>{value.roadmap.resources.find(resource=>resource.id==='ice-1-control').field='sweep.ice-1.temperature';});
 blocked(value=>{value.steps[0].fields[0].type='file';});
 blocked(value=>{value.parameters.sweep['ice-1'].temperature='260';});
 blocked(value=>{delete value.parameters.sweep['ice-1'];});
 blocked(value=>{value.parameters['sweep.ice-1.temperature']=260;});
 const frozen=draft();frozen.roadmap.tool_group={id:'exact-group',version:'a'.repeat(64)};
 assert.deepEqual(executionRoadmap(validateRoadmap(frozen.roadmap)).tool_group,frozen.roadmap.tool_group);
 assert.equal(projectRoadmapDisplayGroups(frozen.roadmap,frozen)[0].primary[0].editable,false);
});

test('Desktop draft tools retain native targets and an extended view resolves only exact text and option controls',async()=>{
 const f=fixture(),input=draft(),member='ice-1',prefix='sweep.'+member+'.';
 const causes=[['tag','text','first'],['remarks','multiline','time series'],['readout','select','samples'],
  ['wrong-select','select','invalid'],['empty-select','select',null],['bad-text','text',[1]],['unsupported','object',{}]];
 const entries=causes.map(([name])=>({kind:'field',label:name,step_id:member,field:prefix+name}));
 causes.forEach(([name,type,value])=>{
  input.steps[0].fields.push({...field(prefix+name,type),...(name==='readout'||name==='wrong-select')&&{options:['samples','counts']}});
  input.parameters.sweep[member][name]=value;
 });
 const target=nativeTarget(member);
 input.roadmap.display_groups[0].primary=[...entries,target];
 const first=await f.save(input),id=first.task_id,saved=f.records.read(id);
 assert.deepEqual(f.connections,[],'First save is owned desktop authoring, not even a worker lookup');
 assert.deepEqual(saved.roadmap.display_groups[0].primary,[...entries,target]);
 const legacy=first.display_groups[0].primary;
 assert(legacy.slice(0,-1).every(entry=>!entry.editable&&entry.kind==='field'));
 assert.deepEqual(legacy.at(-1),{...resource(member),label:target.label,editable:false,native_target:{
  step_id:member,port:'control',row_id:'run-steps',stage:1}});
 const group=projectRoadmapDisplayGroups(saved.roadmap,saved,{extended:true})[0].primary;
 assert.deepEqual(group.map(entry=>entry.editable?entry.field_type:false),['text','multiline','select',false,false,false,false,false]);
 assert.deepEqual(group.at(-1),{kind:'native',label:target.label,editable:false,source:legacy.at(-1).native_target});
 assert.deepEqual(group.slice(3,-1),legacy.slice(3,-1));
 for(const mutate of [value=>{value.steps[0].tool='nep.train';},
  value=>{value.roadmap.steps[2].parameter_field='sweep.ice-1';},
  value=>{value.roadmap.resources[0].field=prefix+'tag';},
  value=>{value.steps[2].fields.push(field(prefix+'tag','text'));},
  value=>{value.authoring={compositionAuthority:{fields:[{key:prefix+'tag'}]}};}]){
  const value=structuredClone(saved);mutate(value);
  assert.equal(projectRoadmapDisplayGroups(value.roadmap,value,{extended:true})[0].primary[0].editable,false);
 }
 f.activate(id);
 const edited=f.records.edit({id,changes:{[group[0].field]:'tag for ice-1',[group[2].field]:'counts'}});
 assert.deepEqual(edited.parameters.sweep['water-1'],saved.parameters.sweep['water-1']);
 assert.equal(edited.parameters.sweep[member].tag,'tag for ice-1');
 assert.equal(edited.parameters.sweep[member].readout,'counts');
 const {roadmap,...form}=input;
 const present=await f.present(id,{...form,parameters:edited.parameters});
 assert.equal(present.task_id,id);
 assert.deepEqual(present.display_groups,first.display_groups);
 const final=f.records.read(id);
 assert.deepEqual(final.roadmap.display_groups,roadmap.display_groups);
 assert.deepEqual(final.parameters,edited.parameters);
 assert.equal(present.parameter_revision,edited.parameterRevision);
 assert.equal(final.parameterRevision,edited.parameterRevision);
 // The attached present probes its exact live owner once, then saves locally
 // when no authorized worker is available. Resolving a connection is not dispatch.
 assert.deepEqual(f.connections,[{provider:owner.provider,threadId:owner.threadId,sessionId:'fixture-session',taskId:id,checkCurrent:f.scope.checkCurrent}]);
 assert.equal(f.connections[0].checkCurrent(),true);
 assert.deepEqual(f.fetches,[]);
 assert.deepEqual(f.records.tasks().map(task=>task.id),[id]);
 assert.equal(final.deployment,undefined);assert.equal(final.execution,undefined);
 assert.equal(final.review.status,'not_run');assert.deepEqual(final.artifacts,[]);
 assert.deepEqual(f.catalog.list('roadmap-execution-index'),[]);
 assert.deepEqual(f.catalog.list('managed-compute-tool-attempt'),[]);
});

test('legacy roadmaps omit group receipts and the analysis and projected execution plan are unchanged',async()=>{
 const input=draft();delete input.roadmap.display_groups;
 const normalized=validateRoadmap(input.roadmap),f=fixture(),receipt=await f.save(input);
 assert.equal(executionRoadmap(normalized),normalized);
 assert.deepEqual(projectRoadmapDisplayGroups(normalized,input),[]);
 assert(!Object.hasOwn(receipt,'display_groups'));
 f.activate(receipt.task_id);
 const next=await f.present(receipt.task_id,input);
 assert(!Object.hasOwn(next,'display_groups'));
 assert.deepEqual(f.records.read(receipt.task_id).roadmap,normalized);
});

test('Desktop group-only changes preserve the worker plan and decline does not dispatch (worker stub, not real preview)',async()=>{
 const f=fixture(),input=draft();delete input.roadmap.display_groups;
 const {task_id:id}=await f.save(input);f.activate(id);
 const workerBinding={distribution:'Fixture',root:'/worker',port:8999};
 const task=f.records.read(id);task.workspaceChoice='draft';
 task.deployment={workerBinding,revision:3,config:{target:'local',projectId:'project',targetId:'env',directoryName:'graph',
  resources:{cpus:1,gpus:0,memory_mb:512},gpu:0,maxSeconds:120}};
 task.review={status:'ready',parameterRevision:task.parameterRevision};f.records.save(task);
 const health={root:'/worker',name:'gpu-sampling-studio',roadmap_execution_schema:1,roadmap_definition_schema:2};
 const worker={identity:{distribution:'Fixture',root:'/worker'},connectionTarget:{port:8999},connectionEpoch:1,connection:{health}};
 const calls=[];let reviews=0,regroup;
 worker.request=async(method,route,body)=>{
  calls.push({method,route,body:structuredClone(body)});
  if(route==='/api/health')return health;
  if(route==='/api/environments')return [{id:'env'}];
  if(route==='/api/projects')return body;
  if(route==='/api/workflow/roadmap/preview'){
   assert.deepEqual(body.roadmap,validateRoadmap(input.roadmap));
   if(regroup){const change=regroup;regroup=null;await change();}
   return {snapshot_sha256:createHash('sha256').update(JSON.stringify(body)).digest('hex'),snapshot:structuredClone(body)};
  }
  assert.fail('Unexpected worker dispatch '+route);
 };
 const controller=createRoadmapController({worker,current:()=>({...owner,taskId:id,serial:1}),getTask:()=>f.records.read(id),
  getSettings:()=>({distribution:'Fixture',workerRoot:'/worker',workerPort:8999}),catalog:f.catalog,assertIdle:()=>{},
  groups:{read:()=>assert.fail('Display groups are not versioned execution groups')},
  allocateWorkspace:()=>assert.fail('A declined execution must not allocate anything'),confirm:review=>{reviews++;assert.deepEqual(review,original);return false;}});
 const args={taskId:id,environments:{'ice-2':'env'}},original=await controller.preview(args),n=calls.length;
 const grouped={...input,steps:task.steps,parameters:task.parameters,roadmap:draft().roadmap};
 await f.present(id,grouped);assert.equal(calls.length,n);
 assert.equal(reviewFingerprint(f.records.read(id)),reviewFingerprint(task));
 assert.deepEqual(f.records.read(id).review,task.review);
 assert.deepEqual(f.records.read(id).deployment,task.deployment);
 regroup=()=>f.present(id,{...grouped,roadmap:{...grouped.roadmap,display_groups:[]}});
 assert.equal(await controller.confirm({...args,snapshotSha256:original.snapshot_sha256},{}),null);
 assert.equal(reviews,1);
 assert.deepEqual(calls.slice(n),calls.slice(0,n));
 assert.deepEqual(f.catalog.list('roadmap-execution-index'),[]);
 assert.deepEqual(f.catalog.list('managed-compute-tool-attempt'),[]);
 assert.equal(f.records.read(id).execution,undefined);
});
