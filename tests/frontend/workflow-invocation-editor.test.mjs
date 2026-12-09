import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {frontendComponentLoader} from '../helpers/frontend-component-loader.mjs';
import {agentTaskPage,agentTaskPageProps,deferred,workflowExperienceEnvironment} from '../helpers/workflow-experience-components.mjs';
import {workflowTask} from '../fixtures/frontend-workflow-experience.mjs';
import * as roadmap from '../../contracts/workflows/roadmap.mjs';
import * as scientific from '../../contracts/workflows/scientific-parameter-view.mjs';
import * as fieldsContract from '../../contracts/workflows/task-fields.mjs';
import * as inputFields from '../../contracts/workflows/task-input-fields.mjs';
import * as fieldTiers from '../../frontend/ui/task-fields.mjs';
import * as fieldLabels from '../../frontend/ui/parameter-label.mjs';
import declarations from '../../contracts/tools/scientific-parameter-views.json' with {type:'json'};
const {executionRoadmap,projectRoadmapDisplayGroups,validateRoadmap}=roadmap;
const {projectScientificParameters}=scientific;
const {setParameter}=fieldsContract;
import {displayTaskModules} from '../../frontend/features/workflows/task-module-fields.mjs';

const load=frontendComponentLoader({
 '../../../contracts/workflows/roadmap.mjs':roadmap,
 '../../../contracts/workflows/task-fields.mjs':fieldsContract,
 '../../contracts/workflows/task-fields.mjs':fieldsContract,
 '../../contracts/workflows/task-input-fields.mjs':inputFields,
 '../../../contracts/workflows/scientific-parameter-view.mjs':scientific,
 '../../../contracts/tools/scientific-parameter-views.json':{default:declarations},
 './task-fields.mjs':fieldTiers,'./parameter-label.mjs':fieldLabels,
 './presentation/paths':{wslPath:path=>path},
});
const {invocationForStep,invocationProjection,invocationBatchFields,planInvocationBatch,WorkflowInvocationGroup}=load('frontend/features/workflows/WorkflowInvocationEditor.tsx');
const {ScientificParameterEditor,scientificBlockedFields}=load('frontend/ui/ScientificParameterEditor.tsx');
const field=(key,extra={})=>({key,label:key,type:'number',required:true,...extra});
const md=(id)=>({id,tool:'gpumd.md',label:id,parameter_field:id,inputs:[],outputs:[]});
const step=(id,fields)=>({id,title:id,tool:'gpumd.md',fields});
const scan=()=>{
 const ids=['cold','warm','hot'],parameters={cold:{temperature_K:260},warm:{temperature_K:285},hot:{temperature_K:310}};
 const steps=ids.map(id=>step(id,[field(id+'.temperature_K',{unit:'K'})]));
 const plan=validateRoadmap({schema_version:1,inputs:[],outputs:[],resources:[],steps:[md('cold'),md('gap1'),md('warm'),md('gap2'),md('hot')],
  display_groups:[{id:'sweep',label:'Three temperature points',members:ids,primary:ids.map(id=>({kind:'field',step_id:id,field:id+'.temperature_K',label:id+' target'}))}]});
 const group=projectRoadmapDisplayGroups(plan,{steps,parameters})[0];
 const invocations=new Map(steps.map(step=>[step.id,invocationForStep(step,plan,undefined,'gpumd.md')]));
 return {plan,group,steps,invocations,parameters};
};
const form={compact:true,onChange:()=>assert.fail('Rendering is not a write'),onError:assert.fail};
const render=(Component,props)=>renderToStaticMarkup(React.createElement(Component,props));

test('nonadjacent members keep exact independent keys, preview only explicit targets, and a group rename is not a science change',()=>{
 const {plan,group,invocations,parameters}=scan(),fields=invocationBatchFields(group,invocations);
 assert.deepEqual(group.members,['cold','warm','hot']);
 assert.deepEqual(fields.map(item=>item.key),['cold.temperature_K','warm.temperature_K','hot.temperature_K']);
 assert.equal(planInvocationBatch(fields,{chosen:[],raw:'295'},parameters,8),undefined);
 assert.equal(planInvocationBatch(fields,{chosen:[fields[0].id,fields[0].id],raw:'295'},parameters,8),undefined);
 assert.equal(planInvocationBatch(fields,{chosen:[fields[0].id,fields[1].id],raw:'0x10'},parameters,8),undefined);
 assert.equal(planInvocationBatch([fields[0],{...fields[1],unit:'°C'}],{chosen:[fields[0].id,fields[1].id],raw:'295'},parameters,8),undefined);
 const chosen=[fields[0].id,fields[2].id],update=planInvocationBatch(fields,{chosen,raw:'295'},parameters,8);
 assert.deepEqual(update.changed.map(row=>row.key),['cold.temperature_K','hot.temperature_K']);
 assert.equal(update.value,295);assert.equal(parameters.warm.temperature_K,285);
 assert.notEqual(planInvocationBatch(fields,{chosen,raw:'295'},parameters,9).anchor,update.anchor);
 assert.notEqual(planInvocationBatch(fields,{chosen,raw:'295'},setParameter(parameters,'cold.temperature_K',261),8).anchor,update.anchor);
 const renamed=structuredClone(plan);renamed.display_groups[0].label='Presentation rename only';
 assert.deepEqual(executionRoadmap(renamed),executionRoadmap(plan));
 assert.equal(executionRoadmap(plan).steps.length,5);
});

test('read-only group sources and frozen registration collisions do not create writable controls',()=>{
 const {plan,group,steps,invocations,parameters}=scan();
 const frozen={...plan,tool_group:{id:'unread',version:'a'.repeat(64)}};
 const asExternal=invocationForStep(steps[0],frozen,undefined,'gpumd.md');
 assert.equal(asExternal.engine,undefined);assert.equal(asExternal.nativeScope,undefined);
 assert.equal(invocationProjection(asExternal,frozen,steps[0].fields,parameters),undefined);
 const [decorated]=displayTaskModules([steps[0]],'gpumd.md',frozen,{steps:[{stepId:'cold',fields:[{key:'cold.temperature_K',display:{priority:7,advanced:true}}]}]});
 assert.deepEqual(decorated.fields[0].display,{priority:7,advanced:true});
 assert.equal(decorated.fields[0].required,true);
 const projected=projectRoadmapDisplayGroups(frozen,{steps,parameters})[0];
 assert(projected.primary.every(row=>!row.editable));assert.deepEqual(invocationBatchFields(projected,invocations),[]);
 const markup=render(WorkflowInvocationGroup,{group:projected,invocations,form:{...form,plan:frozen,editable:false,parameters},revision:8,batch:{chosen:[],raw:''},membersOpen:false});
 assert.match(markup,/cold\.temperature_K/);assert.doesNotMatch(markup,/<input|invocation-batch-save/);
 const editable=render(WorkflowInvocationGroup,{group,invocations,form:{...form,plan,editable:true,parameters},revision:8,batch:{chosen:[],raw:''},membersOpen:false});
 assert.equal((editable.match(/type="checkbox"/g)||[]).length,3);assert.doesNotMatch(editable,/checked=|invocation-batch-save/);
});

function presentation(view){
 const row=({binding,slots,...item})=>({...item,...slots&&{slots:slots.map(row)},...binding?.kind.startsWith('native')&&{edit:{key:[item.id,item.source?.line,item.source?.operand].join(':'),syntax:binding.syntax,affectedStages:binding.affectedStages}}});
 return {...view,sections:view.sections.map(section=>({...section,rows:section.rows.map(row)}))};
}
const nativeSource=(name,text)=>({id:'immutable-read-receipt',name,path:'/original/'+name,text,etag:'a'.repeat(64),sha256:'a'.repeat(64),size:Buffer.byteLength(text)});

test('the shared renderer keeps full NEP lines, distinguishes omission from zero and exposes only individual operand controls',()=>{
 const source=nativeSource('nep.in','type 2 1 8\ncutoff 6 5 # keep entire original raw scientific line\nbasis_size 8 8\nneuron 30\nlambda_e 0\nlambda_f 2\nbatch 128\ngeneration 200\nother 4');
 const projection=presentation(projectScientificParameters({engine:'nep.train',sourcePath:source.path,sourceText:source.text,sourceComplete:true}));
 const html=render(ScientificParameterEditor,{...form,fields:[],parameters:{},projection,native:{source,input:()=>undefined,onInput:assert.fail,onSave:assert.fail}});
 for(const id of ['model','train'])assert.match(html,new RegExp('data-scientific-section="'+id+'"'));
 assert.match(html,/H、O/);assert.match(html,/cutoff 6 5 # keep entire original raw scientific line/);
 assert.match(html,/0（未填，运行按原配置）/);assert.match(html,/data-scientific-row="energy"[^]*?>0</);
 assert.match(html,/data-native-binding="1:2:1"/);assert.match(html,/data-native-binding="2:2:2"/);
 assert.doesNotMatch(html,/data-native-binding="cutoff:/);assert.match(html,/other 4/);
});

test('the GPUMD renderer preserves stages, pressure components, raw comments and unread provenance without disabling the form',()=>{
 const source=nativeSource('run.in','ensemble npt_mttk temp 260 290 x 1 2 y 3 4 tperiod 50 # note\ntime_step 1 0.05\nvelocity 250\ndump_exyz 100\nrun 1000\nrun 10');
 const view=presentation(projectScientificParameters({engine:'gpumd.md',sourcePath:source.path,sourceText:source.text,sourceComplete:true}));
 const html=render(ScientificParameterEditor,{...form,fields:[],parameters:{},projection:view,native:{source,input:()=>undefined,onInput:assert.fail,onSave:assert.fail}});
 for(const id of ['stat','simul','module'])assert.match(html,new RegExp('data-scientific-section="'+id+'"'));
 assert.match(html,/x 1 2 y 3 4 tperiod 50 # note/);assert.match(html,/data-stage="2"/);assert.match(html,/GPa/);assert.match(html,/step\/frame/);
 assert.match(html,/data-tier="2"[^]*控温耦合周期/);
 const unknown=presentation(projectScientificParameters({engine:'gpumd.md',sourcePath:source.path,fields:[field('independent')],parameters:{independent:5}}));
 const offline=render(ScientificParameterEditor,{...form,fields:[field('independent')],parameters:{independent:5},projection:unknown});
 assert.match(offline,/无法确认/);assert.match(offline,/\/original\/run.in/);
 assert.match(offline,/<input(?=[^>]*value="5")(?![^>]*disabled)/);assert.doesNotMatch(offline,/native-operand-save/);
});

test('confirmed source conflict is read-only without suppressing an unfilled exact draft field',()=>{
 const pressure=field('pressure_GPa',{unit:'GPa'}),temperature=field('temperature_K',{unit:'K'}),ensemble=field('ensemble',{type:'text'});
 const parameters={ensemble:'nvt_ber',pressure_GPa:1};
 const projection=projectScientificParameters({engine:'gpumd.md',fields:[pressure,temperature,ensemble],parameters});
 const html=render(ScientificParameterEditor,{...form,fields:[pressure,temperature,ensemble],parameters,projection});
 const control=key=>html.match(new RegExp('data-field="'+key+'"[^]*?(<input[^>]+>)'))?.[1]??'';
 assert.match(control('pressure_GPa'),/disabled/);
 assert.match(control('temperature_K'),/value=""/);
 assert.doesNotMatch(control('temperature_K'),/disabled/);
 assert.match(html,/与实际系综不一致/);assert.match(html,/GPa/);
 const unknownExact={supported:true,sections:[{id:'stat',rows:[
  {id:'pressure',status:'unknown',field:pressure,source:{kind:'field',key:pressure.key},sources:[{kind:'native',path:'/original/run.in',line:4}],unit:'GPa'},
  {id:'temperature',status:'unknown',field:temperature,source:{kind:'field',key:temperature.key},unit:'K'},
 ]}]};
 assert.deepEqual([...scientificBlockedFields(unknownExact,{})],['pressure_GPa']);
 assert.deepEqual([...scientificBlockedFields(unknownExact,{temperature_K:'invalid saved value'})],['pressure_GPa','temperature_K']);
 const unresolved=render(ScientificParameterEditor,{...form,fields:[pressure,temperature],parameters:{},projection:unknownExact});
 assert.match(unresolved,/\/original\/run.in · 行 4/);
 const unresolvedControl=key=>unresolved.match(new RegExp('data-field="'+key+'"[^]*?(<input[^>]+>)'))?.[1]??'';
 assert.match(unresolvedControl('pressure_GPa'),/disabled/);
 assert.match(unresolvedControl('temperature_K'),/value=""/);
 assert.doesNotMatch(unresolvedControl('temperature_K'),/disabled/);
});

test('group primary renders the exact receipt row, but cannot edit a wrong member, locked source or generated resource',()=>{
 const {plan,steps,parameters}=scan();
 const path='/owned/cold/run.in',source={...nativeSource('run.in','run 1000\n'),path};
 const control={id:'cold-control',label:'Owned input',field:'controls.cold'},product={id:'produced',label:'Generated control'};
 plan.resources=[control,product];plan.inputs=[control.id];
 plan.steps.find(step=>step.id==='cold').inputs=[{port:'control',resource:control.id},{port:'other',resource:product.id}];
 plan.steps.find(step=>step.id==='warm').outputs=[{port:'created',resource:product.id}];
 const group=plan.display_groups[0];
 group.primary=[{kind:'native',label:'Cold integration',step_id:'cold',port:'control',row_id:'run-steps',stage:1},
  {kind:'native',label:'Generated control',step_id:'cold',port:'other',row_id:'run-steps',stage:1},...group.primary];
 const formFields={steps,parameters:{...parameters,controls:{cold:path}}};
 assert.throws(()=>validateRoadmap(plan),/needs an initial input port/);
 validateRoadmap({...plan,display_groups:[{...group,primary:group.primary.filter(entry=>entry.port!=='other')}]});
 const projection=presentation(projectScientificParameters({engine:'gpumd.md',sourcePath:path,sourceText:source.text,sourceComplete:true,
  inputs:[{name:'run.in',path,source:{kind:'input',resourceId:control.id,port:'control'}}]}));
 const receipt={status:'ready',taskId:'owned',stepId:'cold',parameterRevision:2,source,projection,readOnlyReason:null};
 const renderGroup=observation=>{
  const groups=projectRoadmapDisplayGroups(plan,formFields,{extended:true,native:{taskId:'owned',parameterRevision:2,receipts:new Map([['cold',observation]])}});
  const invocations=new Map(steps.map(step=>[step.id,invocationForStep(step,plan,undefined,'gpumd.md')]));
  const native={canSave:true,observe:id=>id==='cold'?{receipt:observation,status:observation.status}:undefined,input:()=>undefined,onInput:assert.fail,onSave:assert.fail,outcome:()=>undefined,staleBuffer:()=>false};
  return render(WorkflowInvocationGroup,{group:groups[0],invocations,form:{...form,plan,native,parameters:formFields.parameters,editable:true},revision:2,batch:{chosen:[],raw:''},membersOpen:false});
 };
 const html=renderGroup(receipt);
 assert.equal((html.match(/data-native-binding=/g)||[]).length,1);
 assert.match(html,/data-native-binding="run-steps:1:1"/);
 assert.match(html,/\/owned\/cold\/run.in · cold-control · control · 行 1 · 操作数 1/);
 for(const value of [{...receipt,stepId:'warm'},{...receipt,parameterRevision:1},{...receipt,readOnlyReason:'execution_locked'}]){
  const readOnly=renderGroup(value);
  assert.doesNotMatch(readOnly,/data-native-binding=/);
  const unaffected=readOnly.match(/data-field="warm\.temperature_K"[^]*?(<input[^>]+>)/)?.[1]??'';
   assert.match(unaffected,/value="285"/);assert.doesNotMatch(unaffected,/disabled/);
 }
});

test('the page keeps the execution cache independent of display metadata and does not use a resource selection to locate a field',()=>{
 const page=readFileSync(new URL('../../frontend/features/workflows/AgentTaskPage.tsx',import.meta.url),'utf8');
 const drawing=readFileSync(new URL('../../frontend/features/workflows/WorkflowRoadmap.tsx',import.meta.url),'utf8');
 assert.match(page,/scienceRoadmap=executionRoadmap\(task.roadmap\)/);
 assert.match(page,/toolEvidenceKey=JSON.stringify\(\[task.id,task.parameterRevision,parameters,task.deployment,scienceRoadmap/);
 assert.match(page,/<\/section>\}\s*<section className="workflow-modules"/);
 assert.doesNotMatch(drawing,/locateField|onField/);
 assert.match(drawing,/showGroup\?undefined:selectInvocation/);
 assert.match(drawing,/编辑步骤依赖与组件/);
});

test('mounted manual review retires original private text and confirmation on a same-task connected source change',async t=>{
 const task=workflowTask(),file='frontend/features/workflows/LocalInputReview.tsx';
 const entry={id:'entry-A',name:'workflow.json',path:task.authoring.inputRoot+'/fixture/workflow.json',role:'canonical-graph',size:24,sha256:'a'.repeat(64)};
 const text='PRIVATE ORIGINAL FIXTURE';
 const late=deferred(),statusB=deferred(),calls=[];let service='A',reads=0;
 const status={taskId:task.id,provider:task.provider,threadId:task.threadId,parameterRevision:task.parameterRevision,
  status:'current',scope:'local',authority:{kind:'local-human',id:'receipt-A',sha256:'b'.repeat(64)},fileCheck:'not_run'};
 const env=workflowExperienceEnvironment(async(method,args)=>{
  calls.push([service,method,args]);
  if(method==='task.localReview.status')return service==='A'?status:statusB.promise;
  assert.equal(service,'A');
  if(method==='task.localReview.inspect')return {taskId:task.id,parameterRevision:1,snapshotId:'snapshot-A',scope:'local-human-input-review-v1',engine:'pygas.build',entries:[entry],steps:[],parameters:task.parameters,graph:{},runtimeReceiptSha:'b'.repeat(64),canConfirm:false,scientificValidation:'not_run'};
  if(method==='task.localReview.read')return ++reads===1?{...entry,text,complete:true,canConfirm:true}:late.promise;
  assert.fail('Viewing the original input must not confirm or dispatch: '+method);
 });
 const props=key=>({runSourceScope:JSON.stringify(['worker-source',key]),projectSource:'connection-'+key,toolSetupRevision:'registration-'+key});
 const page=env.mount(agentTaskPage,agentTaskPageProps(task,props('A')));t.after(page.unmount);
 const review=node=>node.type?.name==='LocalInputReview',confirmed=()=>page.text(page.id('workflow-review-entry')).includes('本地人工输入复核已确认');
 await page.flush();
 page.find(node=>node.type?.name==='PygasTaskComposer').props.onStateChange({loading:false,dirty:false,saving:false,error:false,renderBlocked:false,savedGraphMode:'metad'});
 await page.flush();assert.equal(confirmed(),true);
 page.id('open-local-review').props.onClick();await page.flush();
 const first=page.find(review),dialog=env.mount(file,first.props,'LocalInputReview');t.after(dialog.unmount);
 await dialog.flush();await dialog.id('local-review-inspect').props.onClick();await dialog.flush();
 const read=()=>dialog.find(node=>node.props?.['data-entry']===entry.name).props.onClick();
 await read();await dialog.flush();
 assert.equal(dialog.find(node=>node.type==='pre').props.children,text);
 assert.equal(dialog.id('local-review-confirm').props.disabled,false);
 const temporaryEdit=page.find(node=>node.type?.name==='WorkflowRoadmap').props.onStepEditorOpen;
 temporaryEdit(true);await page.flush();dialog.props(page.find(review).props);
 assert.equal(dialog.find(node=>node.type==='pre').props.children,text,'Same saved input is still available for read-only examination');
 assert.equal(dialog.id('local-review-confirm').props.disabled,true);
 assert.equal(dialog.nodes().some(node=>dialog.text(node)==='请连接当前作业服务；已有作业不会重新提交。'),false);
 temporaryEdit(false);await page.flush();dialog.props(page.find(review).props);
 const lateRead=read();await dialog.flush();
 service='B';page.props(props('B'));
 assert.equal(page.nodes().some(review),false,'The previous challenge is hidden on the first new-owner render');
 assert.equal(confirmed(),false,'The previous status is hidden even before the next effect');
 dialog.unmount();await page.flush();
 late.resolve({...entry,text:'LATE PRIVATE FIXTURE',complete:true,canConfirm:true});await lateRead;
 statusB.reject(Error('Original scope is unavailable on this selection'));await page.flush();
 assert.equal(confirmed(),false);assert.equal(page.nodes().some(review),false);
 assert.match(page.text(page.id('local-review-status')),/Original scope is unavailable on this selection/);
 service='A';page.props(props('A'));await page.flush();assert.equal(confirmed(),true);
 page.id('open-local-review').props.onClick();await page.flush();
 const reopened=env.mount(file,page.find(review).props,'LocalInputReview');t.after(reopened.unmount);await reopened.flush();
 assert.equal(reopened.nodes().some(node=>node.type==='pre'||node.props?.['data-testid']==='local-review-confirm'),false);
 assert.deepEqual(calls,[['A','task.localReview.status',{taskId:task.id}],['A','task.localReview.inspect',{taskId:task.id}],
  ...[1,2].map(()=>['A','task.localReview.read',{taskId:task.id,snapshotId:'snapshot-A',entryId:entry.id}]),
  ['B','task.localReview.status',{taskId:task.id}],['A','task.localReview.status',{taskId:task.id}]]);
});

test('native acknowledgements and write lanes stay with their original owner across a same-task service switch',async t=>{
 const {plan,steps,parameters}=scan(),stepId='cold',bindingKey='run-steps:1:1',taskId='scoped-invocation';
 const task={id:taskId,provider:'codex',threadId:'thread',workflowVersion:2,parameterRevision:1,updatedAt:1,roadmap:plan,steps,parameters,artifacts:[],missingFields:[]};
 const saves={A:deferred(),B:deferred()},calls=[];let service='A',savedTask=task;
 const source=(scope,n)=>({...nativeSource('run.in',`run ${n}\n`),id:scope+'-receipt',path:`/${scope}/run.in`,etag:`${scope}-${n}`});
 const observed=(scope,n)=>({taskId,stepId,parameterRevision:1,source:source(scope,n),status:'ready',readOnlyReason:null,
  projection:{supported:true,sourceRead:true,nativeDetails:[],sections:[{id:'simul',rows:[{id:'run-steps',status:'known',value:n,edit:{key:bindingKey,syntax:'positive-integer'}}]}]}});
 const a=observed('A',10),b=observed('B',20);let currentA=a;
 const env=workflowExperienceEnvironment(async(method,data)=>{
  calls.push([service,method,data]);
  if(method==='task.nativeParameters.read')return service==='A'?currentA:b;
  if(method==='task.nativeParameters.save')return saves[service].promise;
  if(method==='task.read')return savedTask;
  assert.fail('Unexpected draft operation '+method);
 });
 const sourceProps=service=>({runSourceScope:'source-'+service,projectSource:'connection-'+service,toolSetupRevision:'tools-'+service});
 const h=env.mount(agentTaskPage,agentTaskPageProps(task,sourceProps('A')));t.after(h.unmount);await h.flush();
 h.find(node=>node.type?.name==='WorkflowRoadmap').props.onInvocation({kind:'step',id:stepId,trigger:{}});await h.flush();
 const native=()=>h.find(node=>node.type?.name==='WorkflowInvocationEditor').props.form.native;
 native().onInput(stepId,bindingKey,'12');await h.flush();
 const saveA=native().onSave(stepId,bindingKey,'12');await h.flush();
 service='B';h.props(sourceProps('B'));await h.flush();
 assert.equal(native().observe(stepId).receipt.source.text,'run 20\n');assert.equal(native().input(stepId,bindingKey),undefined);
 assert.equal(native().canSave,true);
 native().onInput(stepId,bindingKey,'22');await h.flush();
 const saveB=native().onSave(stepId,bindingKey,'22');await h.flush();
 saves.A.resolve({taskId,stepId,status:'saved',parameterRevision:2,source:source('A',12),scientificValidation:'not_run'});
 await saveA;await h.flush();assert.equal(native().busy,true);assert.equal(native().unconfirmed,false);
 assert.equal(native().outcome(stepId),undefined);
 saves.B.resolve({taskId,stepId,status:'invalid_value',parameterRevision:1});await saveB;await h.flush();
 assert.equal(native().busy,false);assert.equal(native().outcome(stepId),'invalid_value');
 assert.equal(native().input(stepId,bindingKey),'22');
 service='A';h.props(sourceProps('A'));await h.flush();
 assert.equal(native().unconfirmed,true);assert.equal(native().outcome(stepId),'acknowledged_unread');
 assert.equal(native().observe(stepId),undefined);
 savedTask={...task,parameterRevision:3,updatedAt:3};
 currentA={...observed('A',12),parameterRevision:3};
 await native().recheck();await h.flush();
 assert.equal(native().unconfirmed,false);assert.equal(native().outcome(stepId),'saved');
 assert.equal(native().observe(stepId).receipt.source.etag,'A-12');
 assert.equal(native().input(stepId,bindingKey),undefined);
 assert.deepEqual(calls,[
  ['A','task.nativeParameters.read',{taskId,stepId}],
  ['A','task.nativeParameters.save',{taskId,stepId,parameterRevision:1,sourceId:a.source.id,etag:a.source.etag,bindingKey,value:'12'}],
  ['B','task.nativeParameters.read',{taskId,stepId}],
  ['B','task.nativeParameters.save',{taskId,stepId,parameterRevision:1,sourceId:b.source.id,etag:b.source.etag,bindingKey,value:'22'}],
  ['B','task.nativeParameters.read',{taskId,stepId}],
  ['A','task.read',{id:taskId}],['A','task.nativeParameters.read',{taskId,stepId}],
 ]);
});
