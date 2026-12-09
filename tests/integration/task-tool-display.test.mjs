import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {createConversationDraftTool} from '../../backend/main/workspace/workflow-draft-tool.mjs';
import {registerWorkspaceTaskRoutes} from '../../backend/main/workspace/routes.mjs';
import {createToolPackageRegistry} from '../../backend/main/tools/package-registry.mjs';
import {createToolGroupRecords} from '../../backend/main/tools/groups.mjs';
import {reviewFingerprint} from '../../backend/main/workspace/review-authority.mjs';
import {validateToolPackage} from '../../contracts/tools/tool-package.mjs';
import {normalizeSteps,workflowMissing} from '../../contracts/workflows/task-fields.mjs';
import {displayTaskModules,workflowMissingTargets} from '../../frontend/features/workflows/task-module-fields.mjs';
import {moduleFields} from '../../frontend/ui/task-fields.mjs';
import {toolDefinition,groupDefinition,packageVersion} from '../helpers/tool-definitions.mjs';
import path from 'node:path';

const draftField=(key,type='integer',extras={})=>({key,label:key,type,required:true,...extras});
const display=(priority,advanced=false,reason='Declared view priority')=>({priority,advanced,reason});
const keys=fields=>fields.map(f=>f.key);
function fixtures(){
 const data=new Map(),catalog={get:(kind,id)=>structuredClone(data.get(kind+':'+id)),
  put:(kind,id,value)=>{data.set(kind+':'+id,structuredClone(value));return value;},
  list:kind=>[...data].filter(([key])=>key.startsWith(kind+':')).map(([,value])=>structuredClone(value)),transaction:fn=>fn()};
 const records=new TaskRecords(catalog,()=>{});
 const manifest=toolDefinition();
 manifest.functions[0].parameters[0].display=display(10,true);
 manifest.functions[0].parameters.push({id:'width',type:'integer',description:'Primary width',required:false,default:2,default_behavior:'Use two columns',default_source:'Example source',display:display(90)},
  {id:'literal.count',type:'integer',description:'Literal dotted manifest key',required:false,default:1,default_behavior:'Use one item',default_source:'Example source',display:display(80)});
 const registered={schema_version:1,immutable:true,package_id:manifest.id,package_version:packageVersion,manifest:validateToolPackage(manifest)};
 const digest=(id,version)=>createHash('sha256').update(id+'\0'+version).digest('hex');
 const newer='d'.repeat(64);
 catalog.put('tool-package',manifest.id,{schema_version:1,package_version:newer,revision:2,versions:[packageVersion,newer]});
 catalog.put('tool-package-version',digest(manifest.id,packageVersion),registered);
 const newest=structuredClone(registered);newest.package_version=newer;newest.manifest.functions[0].parameters[0].display=display(99);
 catalog.put('tool-package-version',digest(manifest.id,newer),newest);
 const packages=createToolPackageRegistry({catalog,storeRoot:path.resolve('unused-tool-registry-fixture')});
 const groups=createToolGroupRecords({catalog,packages});
 const worker=new Proxy({}, {get(){assert.fail('Display read must not access a worker');}});
 const handlers=new Map();
 registerWorkspaceTaskRoutes({handle:(name,handler)=>handlers.set(name,handler),records,catalog,worker,groups,packages});
 const read=taskId=>handlers.get('task.toolDisplay')({taskId});
 return {catalog,records,registered,groups,read,handlers};
}

function present(f,steps,parameters,roadmap){
 const task=f.records.create({planningMode:true,provider:'codex',threadId:'display-chat',workflowVersion:2,request:'Display example'});
 f.records.prepareTurnState('codex',{threadId:'display-chat',studioTaskId:task.id,input:[]});
 const scope={provider:'codex',threadId:'display-chat',taskId:task.id,sessionId:'display-session'};
 const tool=createConversationDraftTool({records:f.records,assertScope:()=>f.records.read(task.id)});
 const args={task_id:task.id,name:'Display example',steps,parameters,missing_fields:[],...roadmap&&{roadmap}};
 const save=value=>tool.call(value,scope);
 save(args);
 return {task:f.records.read(task.id),save,args};
}
function modules(task,receipt){return displayTaskModules(normalizeSteps(task.steps,task.parameters,task.missingFields),task.parameters.engine,task.roadmap,receipt);}

test('declared task fields survive production present_task and UI projection without changing science revision or review fingerprint',()=>{
 const f=fixtures(),parameters={engine:'gpumd.md',temperature_K:300,steps:10,seed:0};
 const steps=[{id:'md',title:'MD',tool:'gpumd.md',fields:[draftField('steps'),draftField('seed'),draftField('temperature_K','number',{unit:'K'})]}];
 const {task,save,args}=present(f,steps,parameters),before=reviewFingerprint(task),initial=moduleFields(modules(task)[0].fields);
 const ready={status:'ready',parameterRevision:task.parameterRevision};
 f.records.save({...task,review:ready});
 assert.deepEqual(keys(initial.primary),['temperature_K','seed']);
 assert.deepEqual(keys(initial.advanced),['steps']);
 const next=structuredClone(args);next.steps[0].fields[0].display=display(99);
 next.steps[0].fields[1].display=display(98,true);
 save(next);
 const saved=f.records.read(task.id),view=moduleFields(modules(saved)[0].fields);
 assert.equal(saved.parameterRevision,task.parameterRevision);
 assert.equal(reviewFingerprint(saved),before);
 assert.deepEqual(saved.review,ready);
 assert.deepEqual(saved.parameters,task.parameters);
 assert.deepEqual(keys(view.primary),['steps','temperature_K']);
 assert.deepEqual(keys(view.advanced),['seed']);
 for(const bad of [null,{},display(101),display(1.1),{...display(1),required:false}]){
  const rejected=structuredClone(next);rejected.steps[0].fields[0].display=bad;
  assert.throws(()=>save(rejected));assert.deepEqual(f.records.read(task.id),saved);
 }
});

test('registered external display is read from the exact frozen function, overrides only legacy hints and never inserts fields or defaults',()=>{
 const f=fixtures(),ref={package_id:f.registered.package_id,package_version:packageVersion,function_id:f.registered.manifest.functions[0].id};
 const steps=[{id:'manual',title:'External form',tool:'private.'+ref.package_id,tool_function:ref,fields:[draftField('count','integer',{advanced:false}),draftField('width','integer',{required:false}),draftField('threshold')]}];
 const {task,save,args}=present(f,steps,{count:3});
 const receipt=f.read(task.id);
 assert.equal(receipt.updatedAt,task.updatedAt);
 assert.deepEqual(receipt.steps,[{stepId:'manual',fields:[{key:'count',display:display(10,true)},{key:'width',display:display(90)}]}]);
 const view=modules(task,receipt)[0],tiers=moduleFields(view.fields);
 assert.deepEqual(keys(tiers.primary),['width','threshold']);assert.deepEqual(keys(tiers.advanced),['count']);
 assert.equal(task.parameters.width,undefined);assert.equal(view.fields.find(field=>field.key==='width').default,undefined);
 assert.deepEqual(workflowMissing(task.steps,task.parameters,task.missingFields),['threshold']);
 assert.deepEqual(workflowMissingTargets([view],task.parameters).map(({field})=>field.key),['threshold']);
 assert.deepEqual(f.records.read(task.id),task);
 assert.throws(()=>f.handlers.get('task.toolDisplay')({taskId:task.id,package_id:ref.package_id}),/Exact task/);
 save({...args,steps:[{...steps[0],tool_function:{...ref,package_version:'b'.repeat(64)}}]});
 const stale=f.records.read(task.id);
 assert.equal(stale.parameterRevision,task.parameterRevision);
 assert.equal(reviewFingerprint(stale),reviewFingerprint(task));
 assert.deepEqual(f.read(task.id).steps,[]);
 assert.deepEqual(keys(moduleFields(modules(stale)[0].fields).primary),['count','threshold','width']); // No registered hint: optional fields fill unused preview slots last.
 const edited=f.handlers.get('task.edit')({id:task.id,changes:{count:4}});
 assert.equal(edited.parameters.count,4);
 assert.equal(edited.parameterRevision,task.parameterRevision+1);
});

test('frozen tool group projects exact nested parameter and initial port metadata, not a similarly named field or output',()=>{
 const f=fixtures(),group=f.groups.save({definition:groupDefinition(),expected_revision:0});
 const graph={schema_version:1,tool_group:{id:group.id,version:group.version},resources:[{id:'initial',label:'Saved source',field:'source'},{id:'intermediate',label:'Intermediate resource'},{id:'output',label:'Result'}],inputs:['initial'],outputs:['output'],steps:[
  {id:'first',tool:'private.data-tool',label:'First',parameter_field:'batch.first',inputs:[{port:'source',resource:'initial'}],outputs:[{port:'result',resource:'intermediate'}]},
  {id:'second',tool:'private.data-tool',label:'Second',parameter_field:'batch.second',inputs:[{port:'source',resource:'intermediate'}],outputs:[{port:'result',resource:'output'}]},
 ]};
 const steps=[{id:'first',title:'First',fields:[draftField('batch.first.count'),draftField('source','file'),draftField('other.count'),draftField('result','text'),draftField('batch.first.literal.count')]},{id:'second',title:'Second',fields:[draftField('batch.second.count','integer',{display:display(89)})]}];
 const parameters={batch:{first:{count:1,literal:{count:4}},second:{count:2}},other:{count:5},source:'/owned/source.txt',result:'job output placeholder'};
 const {task}=present(f,steps,parameters,graph),receipt=f.read(task.id),[first,second]=modules(task,receipt);
 assert.deepEqual(receipt.steps.map(step=>step.fields.map(field=>field.key)),[['batch.first.count','source'],['batch.second.count']]);
 assert.equal(first.fields.find(field=>field.key==='batch.first.count').display.advanced,true);
 assert.equal(first.fields.find(field=>field.key==='source').display.advanced,false);
 assert.equal(first.fields.find(field=>field.key==='other.count').display,undefined);
 assert.equal(first.fields.find(field=>field.key==='result').display,undefined);
 assert.equal(first.fields.find(field=>field.key==='batch.first.literal.count').display,undefined);
 assert.deepEqual(second.fields[0].display,display(89));
 assert.equal(task.parameters.batch.first.count,1);

 // An exact port and an exact parameter can still refer to the same form field;
 // do not guess which recommendation to apply when that happens.
 const ambiguous=structuredClone(graph);
 ambiguous.resources[0].field='batch.first.count';
 const changed=present(f,steps,parameters,ambiguous).task;
 assert.deepEqual(f.read(changed.id).steps,[{stepId:'second',fields:[{key:'batch.second.count',display:display(10,true)}]}]);
});

test('legacy fallback keeps every field editable without ordering by a generic spelling',()=>{
 const declarations=[draftField('zebra'),draftField('b'),draftField('seed'),draftField('temperature'),draftField('files','files',{required:false})];
 const task={steps:[{id:'legacy',title:'Legacy',fields:declarations}],parameters:{zebra:0,b:2,seed:1,temperature:5,files:['/owned/first']},missingFields:[]};
 const before=structuredClone(task),view=modules(task)[0],tiers=moduleFields(view.fields);
 assert.deepEqual(keys(tiers.primary),['zebra','b','seed']);assert.deepEqual(keys(tiers.advanced),['temperature','files']);
 assert.deepEqual(task,before);
});
