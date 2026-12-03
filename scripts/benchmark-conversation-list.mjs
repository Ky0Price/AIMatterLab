// The production conversation.list handler uses TaskRecords.conversations directly.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const repository=fileURLToPath(new URL('..',import.meta.url));
const [baselinePath]=process.argv.slice(2);
if(!baselinePath)throw Error('Pass the baseline checkout path');
const samples=16;
const providers=['codex','kimi','qwen','deepseek','compatible'];
const files=['backend/main/workspace/catalog.mjs','backend/main/workspace/task-records.mjs','agent/sessions/task-records.mjs'];
const digest=value=>createHash('sha256').update(value).digest('hex');

async function open(root){
 const load=file=>import(pathToFileURL(path.join(root,file)));
 const [{Catalog},{TaskRecords}]=await Promise.all([load(files[0]),load(files[2])]);
 const sourceSha256=Object.fromEntries(files.map(file=>[file,digest(readFileSync(path.join(root,file)))]));
 return {Catalog,TaskRecords,sourceSha256};
}

function seed(catalog,count,legacy){
 catalog.transaction(()=>{
  for(let index=0;index<count;index++){
   const provider=providers[index%providers.length],threadId='thread-'+Math.floor(index/providers.length);
   const id=provider+':'+threadId,taskId='flow-'+index.toString().padStart(6,'0');
   const projectId='materials-'+index%7,updatedAt=1000+index*17%Math.max(1,count);
   const name='铜晶胞与硅界面 · '+index;
   catalog.put('agent-task',taskId,{id:taskId,kind:'agent-task',threadId,provider,projectId,updatedAt,name,workflowVersion:2,
    request:'Inspect the two saved material structures and compare the force and energy results. '.repeat(4),
    parameters:{engine:'pydyn.md',temperature:300,steps:8000,files:['input.xyz','model.nep']},
    steps:[{id:'inputs',title:'输入文件',fields:[{key:'files',label:'文件',type:'files'}]}],
    artifacts:[{id:'run-'+index,kind:'run',status:'succeeded',name:'Saved local fixture run'}]});
   if(legacy&&index%75===0){
    if(index%150===75)catalog.put('retired-conversation-context',id,{replacementThreadId:'archived-'+threadId});
    continue;
   }
   const oldTitle=legacy&&index%79===0;
   catalog.put('conversation',id,{id,provider,threadId,projectId,groupId:index%3===0?'archive':null,updatedAt,name,taskId,
    ...!oldTitle?{titleVersion:1,titleSource:'manual'}:{},pinned:index%13===0});
  }
 });
}

function measure(records){
 const start=performance.now(),value=records.conversations();
 return {value,ms:performance.now()-start};
}

function stats(all){
 const sorted=[...all].sort((a,b)=>a-b);
 return {p50Ms:sorted[Math.ceil(sorted.length*.5)-1],p95Ms:sorted[Math.ceil(sorted.length*.95)-1],samplesMs:all};
}

const versions=await Promise.all([open(path.resolve(baselinePath)),open(repository)]);
const scratch=path.resolve(repository,'.studio/verification/round8-conversation-list');
mkdirSync(scratch,{recursive:true});
const root=mkdtempSync(path.join(scratch,'sample-'));
assert.equal(path.dirname(root),scratch);
const results=[];
const realNow=Date.now;
let sqlite;
try{
 // Both checkouts backfill the same timestamp in the legacy case.
 Date.now=()=>1700000000000;
 for(const [count,legacy] of [[0,false],[250,false],[2000,false],[6000,false],[12000,false],[2000,true]]){
  const fixtures=[];
  try{
   for(const [index,{Catalog,TaskRecords}] of versions.entries()){
    const directory=path.join(root,`${count}-${legacy}-${index}`);
    const original=new versions[0].Catalog(directory);
    try{seed(original,count,legacy);}finally{original.db.close();}
    const start=performance.now(),catalog=new Catalog(directory);
    const openMs=performance.now()-start;
    sqlite??=catalog.db.prepare('SELECT sqlite_version() AS version').get().version;
    const events=[];
    const records=new TaskRecords(catalog,event=>events.push(event));
    fixtures.push({catalog,records,events,openMs,warm:[]});
   }
   const [before,after]=fixtures;
   for(const fixture of (results.length%2===0?fixtures:[after,before]))fixture.first=measure(fixture.records);
   const expected=JSON.stringify(before.first.value);
   assert.equal(JSON.stringify(after.first.value),expected);
   assert.deepEqual(after.events,before.events);
   assert.deepEqual(after.catalog.list('conversation'),before.catalog.list('conversation'));
   const backfills=before.events.length;
   let expectedWarm;
   for(let sample=0;sample<samples+2;sample++){
    for(const fixture of (sample%2===0?fixtures:[after,before])){
     const {value,ms}=measure(fixture.records);
     const encoded=JSON.stringify(value);
     expectedWarm??=encoded;
     assert.equal(encoded,expectedWarm);
     assert.equal(fixture.events.length,backfills);
     if(sample>=2)fixture.warm.push(ms);
    }
   }
   const measurement=fixture=>({databaseOpenMs:fixture.openMs,firstMs:fixture.first.ms,...stats(fixture.warm)});
   const baseline=measurement(before),candidate=measurement(after);
   results.push({count,legacy,recoveredConversations:backfills,returnedConversations:before.first.value.length,
    firstResponseSha256:digest(expected),warmResponseSha256:digest(expectedWarm),baseline,candidate,p50Speedup:baseline.p50Ms/candidate.p50Ms});
  }finally{for(const fixture of fixtures)fixture.catalog.db.close();}
 }
}finally{
 Date.now=realNow;
 rmSync(root,{recursive:true,force:true});
}
console.log(JSON.stringify({scope:'Local desktop conversation.list callback, real SQLite, no renderer or native window',
 runtime:{node:process.version,electron:process.versions.electron,sqlite,platform:process.platform,arch:process.arch},
 baseline:versions[0].sourceSha256,candidate:versions[1].sourceSha256,samplesPerVersion:samples,results},null,2));
