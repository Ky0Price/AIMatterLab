import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {createRoadmapController} from '../../backend/main/workspace/roadmap-execution.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const kind='roadmap-execution-index';
const provider='codex',threadId='thread';
const roadmap={schema_version:1,resources:[{id:'trajectory',label:'Trajectory'}],inputs:[],outputs:['trajectory'],
 steps:[{id:'md',tool:'gpumd.md',label:'MD',inputs:[],outputs:[{port:'trajectory',resource:'trajectory'}]}]};
const taskRow=id=>({id,provider,threadId,name:'Saved calculation',request:'Save the workflow',workflowVersion:2,
 roadmap,parameters:{},parameterRevision:1,steps:[],artifacts:[]});
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'aimlab-roadmap-index-')),catalog=new Catalog(root);
 t.after(()=>{catalog.db.close();rmSync(root,{recursive:true,force:true});});
 return {root,catalog};
}
const full=catalog=>({get:catalog.get.bind(catalog),put:catalog.put.bind(catalog),list:catalog.list.bind(catalog)});
const retained=catalog=>catalog.db.prepare('SELECT kind,id,data,error FROM record_recovery ORDER BY kind,id').all();

test('indexed roadmap selection agrees with the existing turn preparation on historical execution shapes',async t=>{
 const {catalog}=fixture(t),indexed=new TaskRecords(catalog,()=>{}),old=new TaskRecords(full(catalog),()=>{});
 await checkGenerated(({index,pick,integer})=>{
  catalog.db.exec('DELETE FROM records; DELETE FROM record_recovery');
  const taskId=pick(['saved-task','β:🧪','with\u0000nul','bad-\ufffd-text','lone-\ud800']);
  const useRoadmap=pick([true,true,true,false]);
  const observe=(label,confirmed_at,task_id=taskId)=>({confirmed_at,task_id,observation:{execution_id:label,goals:[{status:'passed'}]}});
  catalog.put('agent-task',taskId,{...taskRow(taskId),...useRoadmap?{}:{roadmap:false}});
  catalog.put('conversation',`${provider}:${threadId}`,{taskId,provider,threadId,name:'Saved calculation'});
  for(let n=0;n<integer(4,12);n++){
   const id=`foreign-${n}`;
   catalog.put(kind,id,observe(id,30,'different-'+n));
  }
  catalog.put(kind,'owned-c',observe('current',pick([2,4,'old',null])));
  catalog.put(kind,'owned-b',observe('earlier',pick([1,2,3,null])));
  catalog.put(kind,'newest-private',{confirmed_at:pick([0,100]),task_id:taskId});
  const insert=(key,value)=>catalog.statements.put.run(kind,key,value);
  insert('escaped-duplicate','{"task_id":"foreign",'+JSON.stringify(observe('escape',6)).slice(1).replace('"task_id"','"task_\\u0069d"'));
  insert('duplicate-unowned','{"task_id":'+JSON.stringify(taskId)+','+JSON.stringify(observe('different',10,'different')).slice(1));
  insert('duplicate-owned','{"task_id":"different",'+JSON.stringify(observe('legacy',7)).slice(1));
  insert('broken','{"task_id":"unrelated",');
  insert('binary-json',Buffer.from(JSON.stringify(observe('binary',9,'foreign-owner'))));
  insert('legacy-array','[{"task_id":"not-an-object"}]');
  if(taskId.includes('\ufffd')){
   const malformed=Buffer.from(JSON.stringify(observe('malformed',12,'bad-?literal-text')).replace('?literal','?'));
   malformed[malformed.indexOf(0x3f)]=0xff;
   catalog.db.prepare('INSERT INTO records VALUES(?,?,CAST(? AS TEXT))').run(kind,'malformed-utf8',malformed);
  }
  catalog.db.exec(`PRAGMA reverse_unordered_selects=${index%7===0?'ON':'OFF'}`);
  const input={threadId,input:[{type:'text',text:'Read the saved observation'}]};
  const expected=old.prepareTurnState(provider,input),damage=retained(catalog);
  catalog.db.exec('DELETE FROM record_recovery');
  const actual=indexed.prepareTurnState(provider,input);
  assert.deepEqual(actual,expected);
  assert.deepEqual(retained(catalog),damage);
  if(!/[\u0000\ufffd]/.test(taskId)&&taskId.isWellFormed()&&index%7!==0){
   assert.deepEqual(catalog.roadmapExecutionsForTask(taskId),catalog.list(kind).filter(row=>row.task_id===taskId));
  }
 });
});

test('roadmap index is installed in place and reads committed changes on the original catalog',t=>{
 const {root,catalog}=fixture(t);
 catalog.db.exec('DROP INDEX roadmap_execution_task');
 const executionId='old-receipt',taskId='owned-task';
 const old={id:executionId,task_id:taskId,confirmed_at:1,observation:{execution_id:executionId}};
 catalog.put(kind,executionId,old);
 const read=()=>catalog.db.prepare('SELECT kind,id,data FROM records ORDER BY id').all();
 const before=read(),other=new Catalog(root);
 try{
  assert.deepEqual(read(),before);
  assert.deepEqual(catalog.roadmapExecutionsForTask(taskId),[old]);
  assert.throws(()=>other.transaction(()=>{
   other.put(kind,executionId,{...old,task_id:'other-task'});
   assert.deepEqual(other.roadmapExecutionsForTask(taskId),[]);
   assert.deepEqual(catalog.roadmapExecutionsForTask(taskId),[old]);
   throw Error('rollback');
  }),/rollback/);
  assert.deepEqual(catalog.roadmapExecutionsForTask(taskId),[old]);
  other.put(kind,executionId,{...old,task_id:'other-task'});
  assert.deepEqual(catalog.roadmapExecutionsForTask(taskId),[]);
  other.remove(kind,executionId);
  assert.deepEqual(catalog.roadmapExecutionsForTask('other-task'),[]);
 }finally{other.db.close();}
});

test('scoped SSH roadmap listing uses only the current task’s saved source and job-record format',async t=>{
 const {catalog}=fixture(t),taskId='selected-task',foreign='foreign-task';
 const hostIdentity={hostname:'fixture',uid:1001,machineId:'fixture-machine'};
 const original={kind:'ssh',version:2,profileId:'saved-profile',profileVersion:3,root:'/worker',hostIdentity,runtime:'/worker/previous',runtimeId:'previous'};
 const updated={...original,runtime:'/worker/updated',runtimeId:'updated'};
 const health={name:'gpu-sampling-studio',ssh_service:true,root:original.root,hostIdentity,runtime:updated.runtime,runtimeId:updated.runtimeId,
  roadmap_execution_schema:1,job_record_schema:2};
 const archive=task=>{const snapshot_sha256='a'.repeat(64),id=createHash('sha256').update(JSON.stringify([task,snapshot_sha256])).digest('hex');
  return {id,task_id:task,snapshot_sha256,worker_binding:original,job_record_schema:2,confirmed_at:1};};
 const known=archive(taskId),notOwned=archive(foreign),calls=[];
 catalog.put(kind,notOwned.id,notOwned);
 const expected={id:known.id,task_id:taskId,snapshot_sha256:known.snapshot_sha256,confirmed_at:1,status:'running',goals:[]};
 const task={...taskRow(taskId),deployment:{workerBinding:original,config:{target:'cluster',targetId:'slurm'}},workspaceChoice:'draft'};
 const worker={identity:{...updated,version:3,connectionId:'ssh-connection'},connectionTarget:{...updated,version:3,connectionId:'ssh-connection',port:8999},
  connectionEpoch:1,connection:{transport:'ssh-connection',health},request:async(method,route,body)=>{
   calls.push({method,route,body});return route==='/api/health'?health:[expected];
  }};
 const controller=createRoadmapController({worker,current:()=>({provider,threadId,taskId,serial:1}),getTask:id=>id===taskId?task:null,
  getSettings:()=>({}),catalog});
 await assert.rejects(controller.list({taskId}),/作业记录格式.*不兼容/);
 assert(!calls.some(call=>call.route.endsWith('/list')));
 catalog.put(kind,known.id,known);
 const list=catalog.list;
 catalog.list=namespace=>{assert.notEqual(namespace,kind);return list.call(catalog,namespace);};
 assert.deepEqual(await controller.list({taskId}),[expected]);
 assert.deepEqual(catalog.get(kind,notOwned.id),notOwned);
 assert.equal(catalog.get(kind,known.id).observation.execution_id,expected.id);
});
