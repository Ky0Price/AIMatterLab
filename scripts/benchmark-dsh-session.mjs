// Use the packaged Electron executable in Node mode and the packaged DSH, with no windows.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import path from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';

const here=fileURLToPath(new URL('..',import.meta.url));
const [baselineRoot,baselineCommit,resources,trialArg='3',mode='compare']=process.argv.slice(2);
const trials=Number(trialArg);
assert(process.versions.electron&&process.env.ELECTRON_RUN_AS_NODE==='1','Run the packaged Electron in Node mode only');
assert(baselineRoot&&baselineCommit&&resources&&Number.isInteger(trials)&&trials>=1&&trials<=12,'Pass baseline root, commit, packaged resources and trial count');
assert(['compare','baseline'].includes(mode),'Choose compare or baseline');
const sources={bridge:'agent/providers/api-model-bridge.mjs',dsh:'agent/providers/dsh.mjs',profiles:'agent/providers/model-profile-store.mjs',
 runtime:'desktop/platform/dsh-runtime.mjs',catalog:'backend/main/workspace/catalog.mjs',transcript:'contracts/agent/transcript-sanitizer.mjs'};
const hash=value=>createHash('sha256').update(value).digest('hex');
const jsonHash=value=>hash(JSON.stringify(value));
async function modules(root){
 const imports=Object.fromEntries(await Promise.all(Object.entries(sources).map(async ([name,file])=>[name,await import(pathToFileURL(path.resolve(root,file)))])));
 return {...imports,digests:Object.fromEntries(Object.values(sources).map(file=>[file,hash(readFileSync(path.resolve(root,file)))]))};
}
const previous=await modules(baselineRoot),candidate=mode==='compare'?await modules(here):null;
const scratch=path.join(here,'.studio','dsh-timing');
mkdirSync(scratch,{recursive:true});
const directory=mkdtempSync(path.join(scratch,'trial-'));
const newRoot=()=>mkdtempSync(path.join(directory,'run-'));
assert.equal(path.dirname(path.resolve(directory)),path.resolve(scratch));

const token='Physical prior session sentinel 701';
const model='loopback-timing-model',kind='api-dsh-history',provider='compatible',pieces=['Fixture',' reply',' from',' the',' pinned',' local',' DSH',' runtime.'];
const answer=pieces.join('');
let http;
const server=createServer(async(req,res)=>{
 const arrived=performance.now();
 let raw='';
 for await(const chunk of req)raw+=chunk;
 let request;
 try{request=JSON.parse(raw);}catch{}
 if(req.method!=='POST'||req.url!=='/v1/chat/completions'||request?.model!==model||!http){res.writeHead(422);res.end();return;}
 const {messages}=request;
 const row={arrived,decoded:performance.now(),bodyBytes:Buffer.byteLength(raw),messageCount:messages.length,
  priorNativeText:JSON.stringify(messages.slice(0,-1)).includes(token)};
 http.push(row);
 res.writeHead(200,{'content-type':'text/event-stream'});
 const data=(delta,finish_reason)=>'data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:0,model,
  choices:[{index:0,delta,finish_reason}],...finish_reason?{usage:{prompt_tokens:30,completion_tokens:8,total_tokens:38}}:{}})+'\n\n';
 for(const [i,part] of pieces.entries()){
  if(i===0)row.firstChunk=performance.now();
  res.write(data({...i===0?{role:'assistant'}:{},content:part},null));
  await pause(2);
 }
 row.lastChunk=performance.now();
 res.end(data({},'stop')+'data: [DONE]\n\n');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const profile={id:'dsh-timing',provider,name:'Deterministic loopback',baseUrl:origin+'/v1',api:'openai-completions',
 models:[{id:model,reasoningEfforts:false}],defaultModel:model};
const backendPath=root=>path.join(root,'catalog');
const stagedDsh=path.resolve(resources,'agent-runtimes','dsh');
const runtimeManifest=JSON.parse(readFileSync(path.join(stagedDsh,'runtime.json'),'utf8'));
const dshBundleSha256=hash(readFileSync(path.join(stagedDsh,runtimeManifest.entry)));

function app(source,root){
 const catalog=new source.catalog.Catalog(backendPath(root)),stats={},children=[],sessionInfo=[];
 let updatedTurns=0;
 const profiles=new source.profiles.ModelProfileStore({catalog,vault:{get:()=>null,put:()=>{},remove:()=>{}}});
 if(!catalog.get('model-provider',profile.id))profiles.save({profile,apiKey:''});
 const runtime=source.runtime.dshRuntime;
 const appData=path.join(root,'home','AppData'),tmp=path.join(root,'temp');
 for(const directory of [path.join(appData,'Local'),path.join(appData,'Roaming'),tmp])mkdirSync(directory,{recursive:true});
 const host={...runtime,resolve:options=>runtime.resolve({...options,resourcesPath:path.resolve(resources)}),
  spawn(file,args,options){
   assert.equal(file,process.execPath);assert.equal(options.env.ELECTRON_RUN_AS_NODE,'1');
   const child=runtime.spawn(file,args,{...options,windowsHide:true,env:{...options.env,
    HOME:path.join(root,'home'),USERPROFILE:path.join(root,'home'),APPDATA:path.join(appData,'Roaming'),
    LOCALAPPDATA:path.join(appData,'Local'),TEMP:tmp,TMP:tmp,
    HTTP_PROXY:origin,HTTPS_PROXY:origin,ALL_PROXY:origin,NO_PROXY:'127.0.0.1,localhost,::1'}});
   children.push({child,closed:new Promise(resolve=>child.once('close',resolve))});
   child.stderr.on('data',()=>{});
   return child;
  }};
 const bridge=new source.bridge.ApiModelBridge({provider,profiles,root,catalog,worker:()=>null,host,sessionInfoMetadataOnly:true,
  credential:()=>profiles.resolve(provider,bridge.model).credential});
 bridge.on('event',event=>{if(event.method==='studio/sessionInfo')sessionInfo.push({
  fields:Object.keys(event.params?.thread??{}).sort(),turns:event.params?.thread?.turns?.length??null,
 });});
 const entry=(name,start)=>{
  const row=stats[name]??={calls:0,ms:0};row.calls++;row.ms+=performance.now()-start;
 };
 for(const name of ['restoreSession','save','sessionEvent','publicThread']){
  const normal=bridge[name].bind(bridge);
  bridge[name]=(...args)=>{const start=performance.now();try{return normal(...args);}finally{entry(name,start);}};
 }
 for(const name of ['launch','ensureSession']){
  const normal=bridge[name].bind(bridge);
  bridge[name]=async(...args)=>{const start=performance.now();try{return await normal(...args);}finally{entry(name,start);}};
 }
 const put=catalog.put.bind(catalog);
 catalog.put=(type,...args)=>{
  const start=performance.now();try{return put(type,...args);}finally{if(type===kind)entry('catalogTranscriptPut',start);}
 };
 if(typeof catalog.readDshTranscript==='function'){
  const readTranscript=catalog.readDshTranscript.bind(catalog);
  catalog.readDshTranscript=(...args)=>{
   const start=performance.now(),result=readTranscript(...args);
   entry(result.checkpoint?'catalogTranscriptCheckpointRead':'catalogTranscriptFallbackRead',start);
   return result;
  };
 }
 if(typeof catalog.putDshTurn==='function'){
  const writeTurn=catalog.putDshTurn.bind(catalog);
  catalog.putDshTurn=(...args)=>{
   const start=performance.now();
   try{
    const updated=writeTurn(...args);
    if(updated)updatedTurns++;
    return updated;
   }finally{entry('catalogPutDshTurn',start);}
  };
 }
 return {bridge,catalog,stats,sessionInfo,get updatedTurns(){return updatedTurns;},async close(){
  bridge.close();
  await Promise.all(children.map(async({child,closed})=>{
   let timer;try{await Promise.race([closed,new Promise(resolve=>{timer=setTimeout(()=>{child.kill();resolve();},5000);})]);}
   finally{clearTimeout(timer);}
   await closed;
  }));
  catalog.db.close();
 }};
}

function observeTurn(bridge,threadId,text){
 const times={},completion=Promise.withResolvers();
 const listener=event=>{
  if(event.params?.threadId!==threadId)return;
  if(event.method==='turn/started')times.started??=performance.now();
  if(event.method==='item/agentMessage/delta'&&event.params?.delta)times.firstDelta??=performance.now();
  if(event.method==='item/completed'&&event.params?.item?.type==='agentMessage')times.firstCompleteMessage??=performance.now();
  if(event.method==='turn/completed'){times.completed??=performance.now();completion.resolve(event.params.turn);}
 };
 bridge.on('event',listener);
 const timeout=setTimeout(()=>completion.reject(Error('DSH turn did not complete within the fixture bound')),30000);
 completion.promise.then(()=>{},()=>{});
 return (async()=>{
  try{
   http=[];
   times.send=performance.now();
   await bridge.request('turn/start',{threadId,input:[{type:'text',text}]});
   times.promptAccepted=performance.now();
   const ended=await completion.promise;
   assert.equal(ended.status,'completed',JSON.stringify(ended));assert.equal(http.length,1);
   assert(Number.isFinite(times.firstDelta),'The official DSH emitted no assistant delta');
   return {...times,http:http[0]};
  }finally{clearTimeout(timeout);bridge.off('event',listener);http=null;}
 })();
}

const padding='A saved local engineering observation describes a result and its original run context. ';
const syntheticTurns=n=>Array.from({length:n},(_,i)=>({id:`historical-${i}`,status:'completed',items:[
 {id:`user-${i}`,type:'userMessage',content:[{type:'text',text:`Historical engineering prompt ${i}`}]},
 {id:`assistant-${i}`,type:'agentMessage',text:padding.repeat(6)},
 {id:`tool-${i}`,type:'mcpToolCall',tool:'cluster_run_status',status:'completed',result:{content:[{type:'text',text:padding.repeat(14)}]}},
]}));

function jsonlFiles(root){
 const found=[];
 function walk(parent){for(const entry of readdirSync(parent,{withFileTypes:true})){
  const file=path.join(parent,entry.name);
  if(entry.isDirectory())walk(file);else if(entry.name==='session.v4.jsonl')found.push(file);
 }}
 walk(root);
 return found;
}
const round=value=>Math.round(value*1000)/1000;
function summarize(results){
 const cases=new Map();
 for(const result of results){
  const key=JSON.stringify([result.source,result.scenario,result.seededDesktopTurns]);
  const group=cases.get(key)??[];group.push(result);cases.set(key,group);
 }
 return [...cases.values()].map(group=>{
  const first=group[0];
  const median=map=>{
   const values=group.map(map).sort((a,b)=>a-b),middle=Math.floor(values.length/2);
   return round(values.length%2?values[middle]:(values[middle-1]+values[middle])/2);
  };
  const metrics=Object.fromEntries(['startupMs','firstHttpMs','firstBridgeDeltaMs','completedMs','completionAfterHttpMs','historyReadMs','incrementalTurnWrites']
   .map(key=>[key,median(result=>result[key])]));
  return {source:first.source,scenario:first.scenario,seededDesktopTurns:first.seededDesktopTurns,samples:group.length,
   ...metrics,saveMs:median(result=>result.trace.save?.ms??0),fullDatabaseWrites:median(result=>result.trace.catalogTranscriptPut?.calls??0),
   incrementalDatabaseMs:median(result=>result.trace.catalogPutDshTurn?.ms??0)};
 });
}
const seedRoot=newRoot(),seed=app(previous,seedRoot);
assert.equal(path.dirname(path.resolve(seedRoot)),path.resolve(directory));
let seedThread;
const results=[];
try{
 try{
  await seed.bridge.start();
  seedThread=(await seed.bridge.request('thread/start')).thread.id;
  await observeTurn(seed.bridge,seedThread,token);
  assert.equal(seed.catalog.get(kind,seedThread).turns.length,1);
 }finally{await seed.close();}
 const nativeFiles=jsonlFiles(seedRoot);
 assert.equal(nativeFiles.length,1,'The fixture needs one real on-disk SDK JSONL session');
 const nativeBytes=readFileSync(nativeFiles[0]);
 assert(nativeBytes.includes(token));
 const checkpoints=new Map();
 for(const size of [0,500,2000,4000]){
  const root=newRoot();cpSync(seedRoot,root,{recursive:true});
  const catalog=new previous.catalog.Catalog(backendPath(root));
  try{
   const record=catalog.get(kind,seedThread);
   if(size)record.turns=[...syntheticTurns(size),...record.turns];
   catalog.put(kind,seedThread,record);
   const saved=catalog.get(kind,seedThread);
   checkpoints.set(size,{root,count:saved.turns.length,digest:jsonHash(saved.turns),savedBytes:Buffer.byteLength(JSON.stringify(saved))});
  }finally{catalog.db.close();}
 }
 const sources=candidate?[[previous,'baseline'],[candidate,'candidate']]:[[previous,'baseline']];
 const scenarios=[{name:'new'},{name:'restored',size:0},{name:'restored',size:500},{name:'restored',size:2000},{name:'restored',size:4000}];
 for(const {name,size} of scenarios){
  for(let sample=0;sample<trials;sample++)for(const [source,label] of sample%2?[...sources].reverse():sources){
   const root=seedRoot,checkpoint=size===undefined?null:checkpoints.get(size);
   // The SDK uses the absolute workspace in its native session lookup. Restore
   // the disposable profile at the same path after closing each owned child.
   rmSync(root,{recursive:true});mkdirSync(root);
   if(checkpoint){
    cpSync(checkpoint.root,root,{recursive:true});
    const files=jsonlFiles(root);assert.equal(files.length,1);
    assert.equal(hash(readFileSync(files[0])),hash(nativeBytes));
   }
   const runtime=app(source,root);
   try{
    const start=performance.now();
    const info=await runtime.bridge.start(),ready=performance.now();
    assert.equal(info.studioIsolation.status,'verified');
    const thread=checkpoint?seedThread:(await runtime.bridge.request('thread/start')).thread.id;
    const observed=await observeTurn(runtime.bridge,thread,'Measure one local turn without a compute tool.');
    assert.equal(observed.http.priorNativeText,!!checkpoint,'Resume must carry the real SDK session context to the loopback');
    const projectionStart=performance.now();
    const projected=(await runtime.bridge.request('thread/read',{threadId:thread})).thread;
    const historyReadMs=round(performance.now()-projectionStart);
    const observer=new source.catalog.Catalog(backendPath(root));
    try{
     const saved=observer.get(kind,thread),last=saved.turns.at(-1);
     assert.equal(saved.turns.length,(checkpoint?.count??0)+1);
     if(checkpoint)assert.equal(jsonHash(saved.turns.slice(0,-1)),checkpoint.digest,'The entire saved prefix must survive the continuation');
     assert.equal(last.status,'completed');
     assert.equal(last.items.filter(item=>item.type==='agentMessage').map(item=>item.text).join(''),answer);
     assert.equal(projected.turns.length,saved.turns.length);
     assert.equal(projected.turns.at(-1).items.filter(item=>item.type==='agentMessage').map(item=>item.text).join(''),answer);
     const entered=observed.send,stamp=value=>round(value-entered);
     results.push({source:label,scenario:name,seededDesktopTurns:size??0,preexistingDesktopTurns:checkpoint?.count??0,
      inputBytes:checkpoint?.savedBytes??0,nativeSeedBytes:checkpoint?nativeBytes.length:0,sample,
      startupMs:round(ready-start),threadCreationMs:round(entered-ready),turnStartedMs:stamp(observed.started),
      firstHttpMs:stamp(observed.http.arrived),firstBridgeDeltaMs:stamp(observed.firstDelta),lastHttpChunkMs:stamp(observed.http.lastChunk),
      completedMs:stamp(observed.completed),completionAfterHttpMs:round(observed.completed-observed.http.lastChunk),
      persistedTurns:saved.turns.length,requestBytes:observed.http.bodyBytes,requestMessages:observed.http.messageCount,
      historyReadMs,sessionInfo:runtime.sessionInfo,incrementalTurnWrites:runtime.updatedTurns,
      trace:Object.fromEntries(Object.entries(runtime.stats).map(([key,value])=>[key,{calls:value.calls,ms:round(value.ms)}]))});
    }finally{observer.db.close();}
   }finally{await runtime.close();}
  }
 }
}finally{
 server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 const report={scope:'Official packaged DSH child in Node mode, production API bridge, actual on-disk SQLite and SDK JSONL, deterministic local HTTP. No UI or worker.',
  fixture:'One genuine SDK turn is reused when resuming. Long cases additionally seed desktop-only completed turns, and leave that native JSONL byte-identical at launch.',
  observation:'First delta is the bridge event, not a rendered pixel. Completion is the bridge event after saving, and includes an independent readback. Startup is timed separately.',
  baselineCommit,baselineDigests:previous.digests,candidateDigests:candidate?.digests,
  runtime:{node:process.version,electron:process.versions.electron,platform:process.platform,dsh:runtimeManifest.version,dshBundleSha256},
  trials,medianByScenario:summarize(results),results};
 const target=path.join(directory,'result.json');
 writeFileSync(target,JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify({target,results:results.length}));
}
