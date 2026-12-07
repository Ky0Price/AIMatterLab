import * as deploymentDraft from '../../frontend/features/workflows/deployment-draft.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import * as workflowDraft from "../../frontend/features/workflows/draft-outbox.mjs";
import {reviewState} from "../../frontend/features/workflows/review-state.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {selectedInputs} from '../../backend/main/workspace/task-authoring.mjs';
import {setParameter} from '../../contracts/workflows/task-fields.mjs';

const {deploymentOutbox,deleteDeploymentOutbox,deploymentConfig}=deploymentDraft;
const {DraftOutbox,workflowOutbox,deleteWorkflowOutbox}=workflowDraft;

function storage(){const values=new Map();return {getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};}

test('overlapping parameter edits preserve their order through projection, remount and task.edit', async () => {
 const local=storage(), catalog=new Map();
 const records=new TaskRecords({
  get:(kind,id)=>catalog.get(kind+'|'+id),
  put:(kind,id,value)=>catalog.set(kind+'|'+id,structuredClone(value))
 },()=>{});
 const task=records.create({provider:'codex',planningMode:true,workflowVersion:2,request:'Prepare training'});
 const box=new DraftOutbox(task.id,local), gate=Promise.withResolvers();
 let saves=0;
 box.stage('seed',7);
 const flight=box.flush(async changes=>{
  if(++saves===1)await gate.promise;
  return records.edit({id:task.id,changes});
 });
 box.stage('training.settings',{epochs:2,removed:true});
 box.stage('training.settings.epochs',3);
 box.stage('training.settingsExtra',true);
 box.stage('training.settings',{epochs:4,batch:8});
 box.stage('training.settings.batch',16);
 const projected=box.apply(task.parameters);
 const restored=new DraftOutbox(task.id,local).apply(task.parameters);
 gate.resolve();
 await flight;
 const expected={settings:{epochs:4,batch:16},settingsExtra:true};
 assert.deepEqual(projected.training,expected);
 assert.deepEqual(restored.training,expected);
 assert.deepEqual(records.read(task.id).parameters.training,expected);
 assert.equal(box.pendingCount,0);
});

test('pending drafts from previous versions replay their saved sequence with numeric parent keys', async () => {
 const local=storage();
 local.setItem('studio.pending.legacy',JSON.stringify({
  '2':{seq:3,value:{active:true}},'2.obsolete':{seq:2,value:true},
  'group.leaf':{seq:5,value:9},group:{seq:4,value:{leaf:1}}
 }));
 const box=new DraftOutbox('legacy',local);
 const expected={'2':{active:true},group:{leaf:9}};
 assert.deepEqual(box.apply({}),expected);
 let parameters={},saves=0;
 const write=changes=>{
  for(const [path,value] of Object.entries(changes))parameters=setParameter(parameters,path,value);
  return {id:'legacy',parameters};
 };
 await assert.rejects(box.flush(async changes=>{
  if(++saves===2)throw Error('offline');
  return write(changes);
 }),/offline/);
 const restored=new DraftOutbox('legacy',local);
 assert.deepEqual(restored.apply(parameters),expected);
 await restored.flush(async changes=>{
  assert.equal(Object.hasOwn(changes,'2.obsolete'),false);
  return write(changes);
 });
 assert.deepEqual(parameters,expected);
 assert.equal(local.getItem('studio.pending.legacy'),null);
});

test('replacing an object preserves the receipt only for a file explicitly selected in its own field', async () => {
 for(const keepSelection of [true,false]){
  const catalog=new Map(),records=new TaskRecords({
   get:(kind,id)=>catalog.get(kind+'|'+id),
   put:(kind,id,value)=>catalog.set(kind+'|'+id,structuredClone(value))
  },()=>{});
  const task=records.create({provider:'codex',planningMode:true,workflowVersion:2,request:'Prepare structure'});
  const before='/data/a.xyz',selected='/data/b.xyz',final=keepSelection?selected:'/data/c.xyz';
  task.parameters={structure:{initial:before},files:[before]};
  task.steps=[{id:'structure',title:'Structure',fields:[
   {key:'structure',label:'Structure',type:'object',required:false},
   {key:'structure.initial',label:'Initial structure',type:'file',required:true}
  ]}];
  records.save(task);
  const box=new DraftOutbox(task.id,storage());
  box.stage('structure.initial',selected);
  box.stage('structure',{initial:final});
  await box.flush(changes=>records.edit({id:task.id,changes}));
  const saved=records.read(task.id);
  assert.equal(saved.parameters.structure.initial,final);
  assert.deepEqual(saved.parameters.files,[final]);
  assert.equal(saved.manualEdits['structure.initial'],saved.parameterRevision);
  assert.deepEqual(selectedInputs(saved).map(({source})=>source),keepSelection?[selected]:[]);
 }
});

test('8fbfb133: deleting a conversation fences acknowledged and newer edits for every removed deployment draft',()=>{
 const source=fs.readFileSync(new URL('../../frontend/app/App.tsx',import.meta.url),'utf8');
 const ast=ts.createSourceFile('App.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 let removal;
 function walk(node){
  if(ts.isFunctionDeclaration(node)&&node.name?.text==='applyConversationDeletion'){
   removal=node.body.statements.find(statement=>ts.isForOfStatement(statement)&&statement.getText(ast).includes('clearTaskDrafts'));
  }
  ts.forEachChild(node,walk);
 }
 walk(ast);assert(removal);
 const deleteDrafts=new Function('deleted','localStorage','clearTaskDrafts',removal.getText(ast));
 const cleanupSource=fs.readFileSync(new URL('../../frontend/features/workflows/task-drafts.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(cleanupSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const loadCleanup=new Function('require','exports','localStorage',compiled);
 return checkGenerated(async ({integer,index})=>{
  const local=storage(),unrelated='kept-'+index,kept=deploymentOutbox(unrelated,local);
  kept.stage(deploymentConfig({id:unrelated}),{id:unrelated});
  const before=local.getItem('studio.deployment.pending.'+unrelated);
  const ids=Array.from({length:integer(1,4)},(_,i)=>'removed-'+index+'-'+i);
  const pending=ids.map(id=>{
   const task={id},box=deploymentOutbox(id,local),config=deploymentConfig(task);
   let acknowledge;
   const calls=[];
   box.stage(config,task);
   const flight=box.flush(async request=>{
    calls.push(request);
    if(calls.length===1)await new Promise(resolve=>{acknowledge=resolve;});
    return {id,deploymentDraft:{lastMutationId:request.mutationId,revision:calls.length,config:request.value}};
   });
   box.stage({...config,maxSeconds:integer(45,290)},task);
   return {id,task,box,calls,acknowledge,flight};
  });
  const imports={
   './task-draft-storage':{taskDraftStorage:local},
   '../../ui/session-drafts':{clearTaskSessionDrafts(){}},
   '../pygas/pygas-local-draft':{deleteTaskPygasDrafts(){}},
   './deployment-draft.mjs':deploymentDraft,'./draft-outbox.mjs':workflowDraft
  };
  const out={};
  loadCleanup(name=>{assert(imports[name],name);return imports[name];},out,local);
  deleteDrafts(new Set(ids),local,out.clearTaskDrafts);
  for(const draft of pending)draft.acknowledge();
  await Promise.all(pending.map(({flight})=>flight));
  assert.deepEqual(pending.map(({calls})=>calls.length),ids.map(()=>1),'only the request already dispatched may finish');
  for(const {id,task,box} of pending){
   assert.equal(local.getItem('studio.deployment.pending.'+id),null);
   assert.throws(()=>box.stage(deploymentConfig(task),task),/deleted/);
  }
  assert.equal(local.getItem('studio.deployment.pending.'+unrelated),before);
 });
});
test('A remounted workflow shares its in-flight acknowledgement without losing a newer edit',async()=>{
 const local=storage(),oldView=workflowOutbox('same-task',local);let firstDone,secondDone;const saved=[];
 oldView.stage('md.temperature',300);
 const flight=oldView.flush(async changes=>{saved.push(changes['md.temperature']);await new Promise(resolve=>saved.length===1?firstDone=resolve:secondDone=resolve);return {id:'same-task',parameters:{md:{temperature:changes['md.temperature']}}};});
 const reopened=workflowOutbox('same-task',local);assert.equal(reopened,oldView);reopened.stage('md.temperature',350);
 assert.notEqual(workflowOutbox('other-task',local),reopened);assert.notEqual(workflowOutbox('same-task',storage()),reopened);
 firstDone();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(reopened.pendingCount,1);assert.equal(workflowOutbox('same-task',local).apply({}).md.temperature,350);
 assert.equal(new DraftOutbox('same-task',local).apply({}).md.temperature,350);assert.deepEqual(saved,[300,350]);
 secondDone();await flight;assert.equal(reopened.pendingCount,0);assert.equal(local.getItem('studio.pending.same-task'),null);
});
test('Failed saves survive remount and only acknowledged fields leave the durable outbox',async()=>{
 const local=storage(),first=new DraftOutbox('t',local);first.stage('md.temperature',345);await assert.rejects(first.flush(async()=>{throw Error('offline');}));
 const next=new DraftOutbox('t',local);assert.equal(next.apply({md:{temperature:300}}).md.temperature,345);await next.flush(async changes=>({id:'t',parameters:{md:{temperature:changes['md.temperature']}}}));assert.equal(next.pendingCount,0);assert.equal(local.getItem('studio.pending.t'),null);
});
test('confirmed deletion invalidates the shared outbox before an in-flight acknowledgement can replay newer edits',async()=>{
 const local=storage(),box=workflowOutbox('deleted',local),other=workflowOutbox('kept',local),calls=[];let finish;
 box.stage('temperature',300);other.stage('temperature',400);const pending=box.flush(async changes=>{calls.push(changes);await new Promise(resolve=>{finish=resolve;});return {id:'deleted',parameters:changes};});box.stage('temperature',350);deleteWorkflowOutbox('deleted',local);finish();await pending;
 assert.equal(calls.length,1);assert.equal(box.pendingCount,0);assert.equal(local.getItem('studio.pending.deleted'),null);assert.throws(()=>workflowOutbox('deleted',local).stage('temperature',500),/deleted/);await assert.rejects(box.flush(async()=>{throw Error('Unexpected retry');}),/deleted/);assert.equal(other.pendingCount,1);assert(local.getItem('studio.pending.kept'));
});
test('A-B-A edits while saving cannot acknowledge a newer edit by value equality',async()=>{
 const outbox=new DraftOutbox('t',storage());let resolve;const saved=[];outbox.stage('temperature',300);
 const flight=outbox.flush(async changes=>{saved.push(changes.temperature);if(saved.length===1)await new Promise(r=>resolve=r);return {id:'t',parameters:changes};});
 outbox.stage('temperature',350);outbox.stage('temperature',300);resolve();await flight;assert.deepEqual(saved,[300,300]);assert.equal(outbox.pendingCount,0);
});
test('Missing or foreign save acknowledgements never discard pending inputs',async()=>{
 for(const result of [null,{id:'other',parameters:{}}]){const box=new DraftOutbox('t',storage());box.stage('temperature',300);await assert.rejects(box.flush(async()=>result),/acknowledged/);assert.equal(box.pendingCount,1);}
});
test('Outbox storage errors and prototype keys never silently change a draft',()=>{
 const box=new DraftOutbox('t',{getItem:()=>null,setItem:()=>{throw Error('quota');},removeItem:()=>{}});assert.throws(()=>box.stage('temperature',300),/quota/);assert.equal(box.pendingCount,0);assert.throws(()=>box.stage('__proto__.value',1));assert.equal({}.value,undefined);
});
test('Missing inputs block execution while stale review and unknown submissions leave the next draft editable',()=>{
 const base={worker:true,saving:false,saveError:false,missing:[],task:{parameters:{temperature:300},parameterRevision:1,review:{status:'ready',parameterRevision:1,artifactIds:['r']}},artifact:{id:'r',preparedRevision:1},run:{id:'r',status:'draft'}};
 assert.equal(reviewState(base).canExecute,true);assert.match(reviewState({...base,missing:['structure']}).reason,/1/);assert.equal(reviewState({...base,saveError:true}).canExecute,false);const unknown=reviewState({...base,task:{...base.task,execution:{phase:'unknown'}}});assert.equal(unknown.locked,false);assert.equal(unknown.canExecute,false);assert.equal(reviewState({...base,task:{...base.task,review:{...base.task.review,parameterRevision:0}}}).canExecute,true);
});

test('Tool cards use actual failure flags and link only successfully persisted artifacts',async()=>{
 const {toolActivity}=await import("../../frontend/features/conversations/tool-activity.mjs");const result={content:[{type:'text',text:JSON.stringify({id:'t',kind:'task-parameters',name:'Draft'})}]};
 assert.equal(toolActivity({status:'completed',result}).artifact.id,'t');assert.equal(toolActivity({status:'completed',result:{...result,isError:true}}).state,'failed');assert.equal(toolActivity({status:'completed',result:{...result,isError:true}}).artifact,undefined);assert.equal(toolActivity({status:'inProgress'}).state,'running');
});

test('Restored user history hides AIMatterLab context while preserving the actual user message',async()=>{
 const {visibleUserText}=await import("../../contracts/agent/user-message.mjs");const context=JSON.stringify({environments:[],workflow:null,project:null});
 assert.equal(visibleUserText([{type:'text',text:'Run MD'},{type:'text',text:'[Studio workspace context]\n'+context},{type:'text',text:'[Studio interaction mode: planning]\nprivate instructions'}]),'Run MD');
 assert.equal(visibleUserText([{type:'text',text:'Run MD\n\n[Studio workspace context]\n'+context}]),'Run MD');
 for (const brand of ['Studio','AIMatterLab']) {
  const heading='['+brand+' workspace context]';
  assert.equal(visibleUserText([{type:'text',text:'Run MD'},{type:'text',text:heading+'\n'+context}]),'Run MD');
  assert.equal(visibleUserText([{type:'text',text:'Run MD\n\n'+heading+'\n'+context}]),'Run MD');
  assert.equal(visibleUserText([{type:'text',text:heading+' is in my code'}]),heading+' is in my code');
 }
});


test('Current draft stage is independent of the previous completed run',()=>{
 const base={worker:true,saving:false,saveError:false,missing:[],task:{workflowVersion:2,parameters:{temperature:315},parameterRevision:3,review:{status:'not_run',parameterRevision:2}},artifact:{id:'old',preparedRevision:2},run:{id:'old',status:'succeeded'}};
 const changed=reviewState(base);assert.equal(changed.stage,2);assert.equal(changed.runRevision,2);assert.equal(changed.runCurrent,false);assert.equal(changed.canExecute,false);
 assert.equal(reviewState({...base,missing:['temperature']}).stage,1);
 const reviewed={...base,task:{...base.task,review:{status:'ready',parameterRevision:3}}};assert.equal(reviewState(reviewed).stage,3);
 const current={...reviewed,artifact:{id:'new',preparedRevision:3},run:{id:'new',status:'running'}};assert.equal(reviewState(current).stage,4);assert.match(reviewState(current).reason,/running/);
 assert.equal(reviewState({...current,artifact:{id:'historical'}}).runRevision,null);assert.equal(reviewState({...current,artifact:{id:'historical'}}).stage,3);
 assert.equal(reviewState({...base,task:{...base.task,execution:{phase:'unknown'}}}).locked,false);
});

test('confirmed deletion works with unreadable storage and fences fresh, mounted and in-flight deployment drafts',async()=>{
 const local=storage(),id='pending',task={id},first=deploymentOutbox(id,local),kept=deploymentOutbox('other',local);
 const snapshot=deploymentConfig(task);
 first.stage(snapshot,task);kept.stage(snapshot,{id:'other'});
 let acknowledge;let calls=0;
 const flight=first.flush(request=>{calls++;return new Promise(resolve=>{acknowledge=()=>resolve({id,deploymentDraft:{lastMutationId:request.mutationId,revision:1,config:request.value}});});});
 first.stage({...snapshot,maxSeconds:90},task);
 const writes=[],get=local.getItem;local.getItem=()=>{throw Error('Access denied');};local.removeItem=key=>{writes.push(key);throw Error('Access denied');};
 for(const deleted of [id,'never-opened']){deleteWorkflowOutbox(deleted,local);deleteDeploymentOutbox(deleted,local);}
 acknowledge();await flight;
 assert.equal(calls,1);assert.equal(first.pending,null);assert(kept.pending);assert(get('studio.deployment.pending.other'));
 for(const deleted of [id,'never-opened']){
  assert.throws(()=>deploymentOutbox(deleted,local).stage(snapshot,{id:deleted}),/deleted/);
  assert.throws(()=>workflowOutbox(deleted,local).stage('temperature',310),/deleted/);
 }
 assert(!writes.some(key=>key.includes('other')));
});
