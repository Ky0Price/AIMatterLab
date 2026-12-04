// Measure the normal project-bound Agent preparation with a real desktop catalog.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';

const candidateRoot=fileURLToPath(new URL('..',import.meta.url));
const [baselineRoot,baselineCommit]=process.argv.slice(2);
if(!baselineRoot||!baselineCommit)throw Error('Pass the baseline source directory and commit');
const sources={
 catalog:'backend/main/workspace/catalog.mjs',attempts:'backend/main/compute/managed-compute-attempts.mjs',
 activity:'backend/main/compute/conversation-activity.mjs',workbench:'desktop/platform/managed-workbench.mjs',
 records:'agent/sessions/task-records.mjs',chat:'agent/sessions/conversation-activity.mjs',
};
async function load(root){
 const modules=Object.fromEntries(await Promise.all(Object.entries(sources).map(async ([key,relative])=>
  [key,await import(pathToFileURL(path.resolve(root,relative)))])));
 const sha256=Object.fromEntries(Object.values(sources).map(relative=>
  [relative,createHash('sha256').update(readFileSync(path.resolve(root,relative))).digest('hex')]));
 return {...modules,sha256};
}
const [base,candidate]=await Promise.all([load(baselineRoot),load(candidateRoot)]);
const scratch=path.join(candidateRoot,'.studio','project-compute-performance');
mkdirSync(scratch,{recursive:true});
const directory=mkdtempSync(path.join(scratch,'sample-'));
assert.equal(path.dirname(path.resolve(directory)),path.resolve(scratch));

const provider='deepseek',projectId='fixture-project',threadIdFor=i=>`target-conversation-${i}`;
function addHistory(catalog,owner,id,index,{uncertain=true,observed=true}={}){
 const {provider,threadId,taskId,projectId}=owner,sourceId=`source-${index%4}`,kind='cluster-run',runId=`job-${id}`;
 const resourceId=`ssh:server-${index%4}`,startedAt=1000+index;
 if(observed){
  catalog.put('conversation-compute-run',JSON.stringify([provider,threadId,taskId,projectId,sourceId,runId]),{
   ...owner,sourceId,runId,kind,lastObservation:{resourceId,status:index%2?'queued':'succeeded',jobId:String(2000+index),operation:'status',at:startedAt+100,startedAt},
  });
 }
 catalog.put('managed-compute-submit-attempt',JSON.stringify([sourceId,kind,runId]),{
  ...owner,sourceId,runId,kind,resourceId,state:uncertain?'unconfirmed':'observed',startedAt,attemptId:`attempt-${id}`,
 });
}
function seed(root,count){
 const catalog=new base.catalog.Catalog(root);
 try{
  catalog.transaction(()=>{
   for(let i=0;i<12;i++){
    const threadId=threadIdFor(i),id=provider+':'+threadId;
    catalog.put('conversation',id,{id,provider,threadId,projectId,taskId:null,name:'Project observations'});
    const current={provider,threadId,projectId,taskId:null};
    addHistory(catalog,current,`current-${i}`,1,{uncertain:false});
    addHistory(catalog,{...current,taskId:'previous-task'},`old-task-${i}`,2);
    addHistory(catalog,{...current,projectId:'former-project'},`old-project-${i}`,3);
    addHistory(catalog,{...current,provider:'qwen'},`old-provider-${i}`,4);
   }
   for(let i=0;i<count;i++)addHistory(catalog,{provider,threadId:`unrelated-${i%120}`,projectId:`other-project-${i%8}`,taskId:`unrelated-task-${i%4}`},`noise-${i}`,10+i);
  });
 }finally{catalog.db.close();}
}
function appFor(source,root){
 const catalog=new source.catalog.Catalog(root),deny=()=>{throw Error('Unexpected provider, compute, or GUI side effect');};
 const pending=source.chat.createConversationActivity({catalog,exists:(p,threadId)=>!!catalog.get('conversation',p+':'+threadId)});
 const records=new source.records.TaskRecords(catalog,deny,{
  computeState:scope=>app.conversationComputeState(scope),pendingItems:pending.pendingFor,
 });
 const app=source.workbench.createManagedWorkbench({catalog,resourceActivity:source.activity.createConversationActivity({catalog}),records,
  terminal:{connections:{}},profiles:{read:deny,list:deny},registration:{},projectAccess:{},agents:{isBusy:deny,turnStates:deny},
  workflow:{},handle(){},notify:deny,dispatch:deny});
 return {records,catalog};
}
const percentile=(samples,p)=>[...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*p)-1];
const round=n=>Math.round(n*1000)/1000;
const summary=([a,b])=>({baselineMs:{p50:round(percentile(a,.50)),p95:round(percentile(a,.95))},
 candidateMs:{p50:round(percentile(b,.50)),p95:round(percentile(b,.95))},
 p50Speedup:round(percentile(a,.50)/percentile(b,.50)),p95Speedup:round(percentile(a,.95)/percentile(b,.95)),samples:a.length});

const results=[];
try{
 for(const unrelated of [0,100,2000,8000]){
  const roots=[0,1].map(i=>path.join(directory,`${unrelated}-${i}`));
  roots.forEach(root=>seed(root,unrelated));
  const opens=[[],[]],first=[[],[]],other=[[],[]];
  for(let repetition=0;repetition<8;repetition++){
   const applications=[base,candidate].map((source,i)=>{
    const start=performance.now(),app=appFor(source,roots[i]);opens[i].push(performance.now()-start);return app;
   });
   try{
    const outputs=[];
    for(const i of repetition%2?[1,0]:[0,1]){
     outputs[i]=[];
     for(let j=0;j<12;j++){
      const threadId=threadIdFor(j),request={threadId,input:[{type:'text',text:'核对原作业的提交和排队状态'}]};
      const start=performance.now();
      const result=applications[i].records.prepareTurnState(provider,request);
      (j===0?first:other)[i].push(performance.now()-start);
      const {attempts,observations,pending}=result.interaction.conversationState;
      assert.equal(attempts.length,1);assert.equal(attempts[0].originalTaskId,'previous-task');
      assert.equal(observations.length,2);assert.deepEqual(pending,[]);
      assert.deepEqual(observations.map(value=>value.runId),[`job-old-task-${j}`,`job-current-${j}`]);
      outputs[i].push(result);
     }
    }
    assert.deepEqual(outputs[1],outputs[0]);
   }finally{for(const {catalog} of applications)catalog.db.close();}
  }
  results.push({unrelatedAttempts:unrelated,unrelatedRunObservations:unrelated,equalOutputs:96,
   firstCatalogOpenMs:{baseline:round(opens[0][0]),candidate:round(opens[1][0])},
   firstProjectTurn:summary(first),additionalProjectTurns:summary(other)});
 }
}finally{rmSync(directory,{recursive:true,force:true});}
console.log(JSON.stringify({scope:'Desktop workbench and TaskRecords project-bound Agent turn preparation using real local SQLite. No model, network, renderer, or worker.',
 baselineCommit,baselineFiles:base.sha256,candidateFiles:candidate.sha256,
 runtime:{node:process.version,electron:process.versions.electron,platform:process.platform,architecture:process.arch},results},null,2));
