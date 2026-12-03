// Real local Agent turn preparation with SQLite and no provider or worker calls.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const candidateRoot=fileURLToPath(new URL('..',import.meta.url));
const [basePath]=process.argv.slice(2);
if(!basePath)throw Error('Pass the baseline checkout path');
const baselineRoot=path.resolve(basePath);
const measuredFiles=['backend/main/workspace/catalog.mjs','backend/main/workspace/task-records.mjs',
 'agent/sessions/task-records.mjs','agent/sessions/conversation-activity.mjs'];
const open=async root=>{
 const load=relative=>import(pathToFileURL(path.join(root,relative)));
 const [{Catalog},{TaskRecords},{createConversationActivity,conversationReceiptKind}]=await Promise.all([
  load('backend/main/workspace/catalog.mjs'),load('agent/sessions/task-records.mjs'),load('agent/sessions/conversation-activity.mjs'),
 ]);
 const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
 const source_sha256=Object.fromEntries(measuredFiles.map(file=>[file,createHash('sha256').update(readFileSync(path.join(root,file))).digest('hex')]));
 return {Catalog,TaskRecords,createConversationActivity,conversationReceiptKind,commit,source_sha256};
};
const [baseline,candidate]=await Promise.all([open(baselineRoot),open(candidateRoot)]);
const scratch=path.join(candidateRoot,'.studio','benchmark-conversation-preparation');
mkdirSync(scratch,{recursive:true});
const root=mkdtempSync(path.join(scratch,'sample-'));
assert.equal(path.dirname(path.resolve(root)),path.resolve(scratch));

function seed(catalog,count,unread){
 catalog.transaction(()=>{
  for(let i=0;i<count;i++){
   const id=`saved-task-${i}`,threadId=`saved-workflow-${i}`;
   catalog.put('agent-task',id,{id,threadId,provider:i%2?'codex':'compatible',kind:'agent-task',updatedAt:i,
    name:'GPUMD convergence check',projectId:'benchmark-project',workflowVersion:2,parameterRevision:2,
    parameters:{engine:'gpumd.sampling',steps:10000,ensemble:'nvt',cutoff:5,seed:4811,files:['model.xyz','nep.txt']},
    steps:[{id:'inputs',title:'Select experiment inputs',fields:[{key:'engine',label:'Engine',type:'select',required:true}]}],
    request:'Compare two structurally identical test systems under a common model and collect the run evidence. '.repeat(5),
    artifacts:[{id:`run-${i}`,kind:'run',path:'/benchmark/run',status:'succeeded'}],review:{status:'not_run'}});
  }
  for(let i=0;i<16;i++){
   const threadId=`ordinary-${i}`,id='codex:'+threadId;
   catalog.put('conversation',id,{id,provider:'codex',threadId,projectId:null,taskId:null});
  }
  for(let i=0;i<unread;i++){
   const provider='codex',threadId=`historical-${i}`,id=provider+':'+threadId;
   catalog.put('conversation',id,{id,provider,threadId,projectId:'benchmark-project',taskId:null});
   catalog.put(baseline.conversationReceiptKind,id,{provider,threadId,turnId:`turn-${i}`,receiptId:`unread-${i}`,at:10000+i,read:false});
  }
 });
}

const requests=Array.from({length:16},(_,i)=>({threadId:`ordinary-${i}`,input:[{type:'text',text:'Explain the difference between these two outputs.'}]}));
const sample=(records,request)=>records.prepareTurnState('codex',request);
const round=value=>Math.round(value*1000)/1000;
const summarize=values=>{
 const sorted=[...values].sort((a,b)=>a-b);
 return {p50_ms:sorted[Math.ceil(sorted.length*0.5)-1],p95_ms:sorted[Math.ceil(sorted.length*0.95)-1]};
};
const roundedStats=stats=>({p50_ms:round(stats.p50_ms),p95_ms:round(stats.p95_ms)});
const results=[];
let sqliteVersion,queryPlan;
try{
 for(const [savedWorkflows,unreadReceipts] of [[0,0],[100,0],[800,0],[4000,0],[800,800]]){
  const options=[baseline,candidate],runs=[],metrics=[[],[]];
  try{
   for(const [i,{Catalog,TaskRecords,createConversationActivity}] of options.entries()){
    const directory=path.join(root,`${savedWorkflows}-${unreadReceipts}-${i}`),original=new baseline.Catalog(directory);
    try{seed(original,savedWorkflows,unreadReceipts);}finally{original.db.close();}
    const start=performance.now(),catalog=new Catalog(directory);
    const open_ms=round(performance.now()-start);
    sqliteVersion??=catalog.db.prepare('SELECT sqlite_version() AS version').get().version;
    if(!queryPlan&&catalog.statements.tasksForConversation){
     const sql=catalog.statements.tasksForConversation.sourceSQL;
     queryPlan=catalog.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('codex','ordinary-0').map(row=>row.detail);
    }
    const activity=createConversationActivity({catalog,exists:(provider,threadId)=>
     !!catalog.get('conversation',provider+':'+threadId)&&!catalog.get('deleted-conversation',provider+':'+threadId)&&
     !catalog.get('retired-conversation-context',provider+':'+threadId)});
    runs.push({catalog,records:new TaskRecords(catalog,()=>{},{pendingItems:activity.pendingFor}),open_ms});
   }
   for(const request of requests)assert.deepEqual(sample(runs[1].records,request),sample(runs[0].records,request));
   for(let block=0;block<8;block++){
    for(const i of block%2===0?[0,1]:[1,0]){
     for(const request of requests){
      const start=performance.now();sample(runs[i].records,request);metrics[i].push(performance.now()-start);
     }
    }
   }
   const stats=metrics.map(summarize);
   results.push({saved_workflows:savedWorkflows,saved_unread_receipts:unreadReceipts,parity_checks:requests.length,samples_per_checkout:metrics[0].length,
    baseline:{open_ms:runs[0].open_ms,...roundedStats(stats[0])},candidate:{open_ms:runs[1].open_ms,...roundedStats(stats[1])},
    p50_speedup:Math.round(stats[0].p50_ms/stats[1].p50_ms*100)/100,p95_speedup:Math.round(stats[0].p95_ms/stats[1].p95_ms*100)/100});
  }finally{for(const {catalog} of runs)catalog.db.close();}
 }
}finally{rmSync(root,{recursive:true,force:true});}
const provenance=entry=>({head:entry.commit,source_sha256:entry.source_sha256});
console.log(JSON.stringify({scope:'Warm local preparation of an ordinary chat turn with no project bound. Includes SQLite workflow resolution and pending approvals. Excludes model, renderer, worker, and network.',
 baseline:provenance(baseline),candidate:provenance(candidate),runtime:{node:process.version,sqlite:sqliteVersion,
  platform:process.platform,platformRelease:os.release(),architecture:process.arch,cpu:os.cpus()[0]?.model.trim()},
 query_plan:queryPlan,results},null,2));
