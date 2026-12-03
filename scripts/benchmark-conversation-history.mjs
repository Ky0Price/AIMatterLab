// Benchmarks registered desktop history handlers with real saved SQLite data.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const candidateRoot=fileURLToPath(new URL('..',import.meta.url));
const [baselinePath,baselineCommit,mode='saved']=process.argv.slice(2);
if(!baselinePath||!baselineCommit||!['saved','live'].includes(mode))throw Error('Pass the baseline source directory, its commit, and optional saved or live mode');
const files={
 catalog:'backend/main/workspace/catalog.mjs',agent:'agent/providers/conversation-agent-hub.mjs',
 history:'agent/sessions/conversation-history.mjs',notifications:'agent/sessions/wake-delivery.mjs',
 records:'agent/sessions/task-records.mjs',routes:'desktop/platform/conversation-history-routes.mjs',
 dsh:'agent/providers/dsh.mjs',api:'agent/providers/api-model-bridge.mjs',
};
async function load(root){
 const modules=Object.fromEntries(await Promise.all(Object.entries(files).map(async ([key,file])=>[key,await import(pathToFileURL(path.join(root,file)))])));
 const digests=Object.fromEntries(Object.values(files).map(file=>[file,createHash('sha256').update(readFileSync(path.join(root,file))).digest('hex')]));
 return {...modules,digests};
}
const [baseline,candidate]=await Promise.all([load(path.resolve(baselinePath)),load(candidateRoot)]);
const fixtureRoot=path.join(candidateRoot,'.studio','history-performance');
mkdirSync(fixtureRoot,{recursive:true});
const directory=mkdtempSync(path.join(fixtureRoot,'benchmark-'));
assert.equal(path.dirname(path.resolve(directory)),path.resolve(fixtureRoot));

const provider='deepseek',threadId='saved-history',conversationId=`${provider}:${threadId}`;
const text='The selected workflow recorded the job state and existing output. ';
const makeTurns=(count,logRepeats)=>Array.from({length:count},(_,i)=>({id:`turn-${i}`,status:'completed',items:[
 {id:'user',type:'userMessage',content:[{type:'text',text:`审阅第 ${i} 个实验并核对输出`}]},
 {id:'assistant',type:'agentMessage',text:`已复查 ${i}。${text.repeat(6)}`},
 {id:'tool',type:'mcpToolCall',tool:'cluster_run_status',status:'completed',result:{content:[{type:'text',text:JSON.stringify({job_id:`job-${i}`,log:text.repeat(logRepeats)})}]}},
]}));
function seed(root,turns,unrelated){
 const catalog=new baseline.catalog.Catalog(root);
 try{
  catalog.transaction(()=>{
   catalog.put('conversation',conversationId,{id:conversationId,threadId,provider,projectId:null,taskId:null,name:'Saved history'});
   catalog.put('deepseek-dsh-history',threadId,{id:threadId,provider,harness:'dsh',schemaVersion:1,turns,...mode==='live'?{nativeId:'local-fixture-session'}:{}});
   for(let i=0;i<unrelated;i++){
    const id=`unrelated-${i}`;
    catalog.put('agent-service-notification',id,{id,provider,threadId:`other-${i%100}`,projectId:`project-${i%10}`,createdAt:i,
     text:text.repeat(5),...i%2?{scheduleId:`schedule-${i}`}:{}});
   }
  });
 }finally{catalog.db.close();}
}
function open(source,root){
 const catalog=new source.catalog.Catalog(root);
 const deny=()=>{throw Error('This local history route issued an unexpected provider, credential or worker operation');};
 const authCodex=Object.assign(new EventEmitter(),{close(){}}),records=new source.records.TaskRecords(catalog,()=>{});
 const agents=new source.agent.ConversationAgentHub({catalog,root,authCodex,initialProvider:provider,createCodex:deny,
  vault:{get:mode==='live'?()=>null:deny},settings:()=>({}),worker:deny,fetchApi:deny});
 if(mode==='live')agents.entry(provider,threadId).hub.ensureBridge(provider).session(threadId);
 const handlers=new Map();
 const routes=source.routes.registerConversationHistory({handle:(name,handler)=>handlers.set(name,handler),catalog,records,agents,createCodex:deny});
 return {call:(method,args)=>handlers.get('conversation.history.'+method)({conversationId,...args}),
  close(){routes.close();agents.close();catalog.db.close();}};
}
const median=values=>quantile(values,0.50),p95=values=>quantile(values,0.95);
function quantile(values,p){return [...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];}
const round=n=>Math.round(n*1000)/1000;
const summary=([a,b])=>({baseline_ms:{p50:round(median(a)),p95:round(p95(a))},candidate_ms:{p50:round(median(b)),p95:round(p95(b))},
 p50_speedup:round(median(a)/median(b)),p95_speedup:round(p95(a)/p95(b)),samples:a.length});

const results=[];
const iterations=mode==='live'?5:10;
const scenarios=mode==='live'?[[120,0,18],[2000,0,18],[4000,0,36],[6000,0,64]]:[[120,0,18],[2000,0,18],[2000,4000,18],[4000,12000,18]];
try{
 for(const [savedTurns,unrelatedNotices,logRepeats] of scenarios){
  const transcript=makeTurns(savedTurns,logRepeats),roots=[0,1].map(i=>path.join(directory,`${savedTurns}-${unrelatedNotices}-${i}`));
  roots.forEach(root=>seed(root,transcript,unrelatedNotices));
  const opens=[[],[]],cold=[[],[]],paging=[[],[]],latest=[[],[]],olderDirectory=[[],[]];
  for(let repetition=0;repetition<iterations;repetition++){
   const runs=[baseline,candidate].map((source,i)=>{
    const start=performance.now(),run=open(source,roots[i]);opens[i].push(performance.now()-start);return run;
   }),outputs=[];
   try{
    for(const i of repetition%2===0?[0,1]:[1,0]){
     const timed=async (measure,method,args)=>{
      const start=performance.now(),value=await runs[i].call(method,args);measure[i].push(performance.now()-start);return value;
     };
     let next=await timed(cold,'page');const pages=[next];
     for(let j=0;j<6&&next.before;j++){next=await timed(paging,'page',{before:next.before});pages.push(next);}
     for(let j=0;j<4;j++)pages.push(await timed(latest,'page'));
     for(let j=0;j<2;j++){
      next=await runs[i].call('directory');pages.push(next);
      if(next.before)pages.push(await timed(olderDirectory,'directory',{before:next.before}));
     }
     outputs[i]=pages;
    }
    assert.deepEqual(outputs[1],outputs[0]);
    assert.equal(outputs[1][0].turns.at(-1).id,`turn-${savedTurns-1}`);
   }finally{runs.forEach(run=>run.close());}
  }
  results.push({savedTurns,unrelatedNotices,toolLogBytes:Buffer.byteLength(text)*logRepeats,equalScenarioRepetitions:iterations,
   firstCatalogOpenMs:{baseline:round(opens[0][0]),candidate:round(opens[1][0])},subsequentCatalogOpen:summary(opens.map(group=>group.slice(1))),
   firstPage:summary(cold),
   adjacentOlderPage:summary(paging),repeatedLatestPage:summary(latest),olderDirectory:summary(olderDirectory)});
 }
}finally{rmSync(directory,{recursive:true,force:true});}
console.log(JSON.stringify({scope:`Registered DeepSeek ${mode} history page and directory handlers, real local SQLite and history projection, no remote provider or worker operations.`,mode,
 baselineCommit,baselineFiles:baseline.digests,candidateFiles:candidate.digests,
 runtime:{node:process.version,electron:process.versions.electron,platform:process.platform,architecture:process.arch,cpu:os.cpus()[0]?.model.trim()},results},null,2));
