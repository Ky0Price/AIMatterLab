import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import {managedToolReadiness} from '../../agent/tools/scientific-tool-readiness.mjs';
import {createComputeSubmitAttempts} from '../../backend/main/compute/managed-compute-attempts.mjs';
import {existingProfile} from '../../backend/main/compute/existing-ssh.mjs';
import {WorkerClient} from '../../backend/main/compute/worker.mjs';
import {bundledWorkerRuntimeId} from '../../backend/main/compute/worker-service-version.mjs';
import {readWorkerStatus} from '../../backend/main/compute/worker-status.mjs';
import {createManagedComputeIntent,requestsComputeName} from '../../backend/main/compute/managed-compute-intent.mjs';
import {softwareDocs} from '../../backend/main/tools/public-software-docs.mjs';
import {discoverSources} from '../../backend/main/tools/source-projects.mjs';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {explicitScientificInputs} from '../../backend/main/workspace/task-authoring.mjs';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {createConversationDraftTool} from '../../backend/main/workspace/workflow-draft-tool.mjs';
import {engineContracts} from '../../contracts/tools/engine-contracts.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const letters = 'abcdefghijklmnopqrstuvwxyz';




test('8b9bb733: desktop runtime hashes preserve installer byte ordering for Unicode filenames',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-historical-utf8-worker-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 return checkGenerated(({index,integer,pick})=>{
  const source=path.join(root,String(index));fs.mkdirSync(source);
  const bmp=String.fromCodePoint(integer(0xe000,0xe0ff)),astral=String.fromCodePoint(integer(0x10000,0x1002f));
  const files=[['bootstrap.py','fixture'],['unit-'+bmp+'.py','first'],['unit-'+astral+'.py','second']];
  for(const [name,contents] of pick([files,[...files].reverse()]))fs.writeFileSync(path.join(source,name),contents+index);
  const expected=createHash('sha256');
  for(const [name,contents] of files)expected.update(name).update(contents+index);
  assert.equal(bundledWorkerRuntimeId(source),expected.digest('hex').slice(0,20));
 });
});

test('eced487d: repeat planning reuses the bound conversation workflow until the user explicitly creates another',t=>{
 const records=new TaskRecords(isolatedCatalog(t)(),()=>{});
 return checkGenerated(({index,integer,pick})=>{
  const provider=pick(['codex','kimi','qwen']),threadId='phase-'+index;
  const input={provider,threadId,planningMode:true,request:'First workflow '+index};
  const first=records.create(input);
  records.attach(first.id,provider,threadId);
  for(let attempt=0,count=integer(1,4);attempt<count;attempt++){
   const reused=records.create({...input,request:'Repeat this workflow '+attempt});
   assert.equal(reused.id,first.id);
   assert.equal(reused.request,input.request);
  }
  const replacement=records.create({...input,newWorkflow:true,request:'Different workflow '+index});
  assert.notEqual(replacement.id,first.id);
  assert.equal(records.bound(provider,threadId).id,replacement.id);
  assert.equal(records.read(first.id).request,input.request);
 });
});

test('c86d4f99: concurrent status reads share one pending health check per worker connection',()=>checkGenerated(async ({index,integer})=>{
 const root='/fixture/runtime-'+index,settings={distribution:'Fixture',workerRoot:root,workerPort:24000};
 const checks=[],health={name:'gpu-sampling-studio',root};
 const worker={connection:{health},identity:{kind:'wsl',distribution:settings.distribution,root},
  connectionEpoch:1,request:(method,target)=>{
   assert.deepEqual([method,target],['GET','/api/health']);
   return new Promise(resolve=>checks.push(resolve));
  }};
 const read=()=>readWorkerStatus(worker,()=>settings,{timeoutMs:3000});
 const earlier=Array.from({length:integer(2,6)},read),later=[];
 try{
  await Promise.resolve();
  assert.equal(checks.length,1);
  worker.connectionEpoch++;
  later.push(read(),read());
  await Promise.resolve();
  assert.equal(checks.length,2);
 }finally{
  for(const resolve of checks)resolve(health);
  await Promise.all([...earlier,...later]);
 }
 assert((await Promise.all(earlier)).every(value=>value.status==='unknown'));
 assert((await Promise.all(later)).every(value=>value.status==='connected'));
}));

test('8b6b5a72: a scientific workflow offers the native NEB engine alongside existing GPUMD entries',t=>{
 const records=new TaskRecords(isolatedCatalog(t)(),()=>{});
 return checkGenerated(({index,pick})=>{
  const task=records.create({provider:pick(['codex','kimi','qwen','deepseek']),workflowVersion:2,
   planningMode:true,request:'Fixture NEB '+index});
  const field=task.steps.flatMap(step=>step.fields).find(field=>field.key==='engine');
  assert.equal(field.options.filter(value=>value==='gpumd.neb').length,1);
  assert(field.options.includes('gpumd.md'));
  assert(field.options.includes('gpumd.sampling'));
  assert.equal(task.parameters.engine,'');
 });
});

test('076c7b7f: job observations preserve scientific review for a v2 workflow',t=>{
 const records=new TaskRecords(isolatedCatalog(t)(),()=>{});
 return checkGenerated(({index,integer,pick})=>{
  const projectId='project-'+index;
  const spec={provider:'codex',planningMode:true,request:'Fixture review '+index,projectId};
  const revision=integer(1,25);
  const run={id:'run-'+index,project_id:projectId,kind:pick(['run','cluster-run']),
   status:pick(['ready','running','completed']),name:'Fixture run',engine:'gpumd.md'};
  const review={status:'ready',parameterRevision:revision,summary:'Fixture evidence '+index};
  const scientific=records.create({...spec,workflowVersion:2});
  records.save({...scientific,parameterRevision:revision,review});
  const observed=records.linkRun(scientific.id,run);
  assert.deepEqual(observed.review,review);
  assert.equal(observed.artifacts[0].id,run.id);
  assert.deepEqual(records.read(scientific.id).review,review);
  const legacy=records.create(spec);
  records.save({...legacy,parameterRevision:revision,review});
  assert.equal(records.linkRun(legacy.id,run).review.status,'not_run');
 });
});

test('26da4f81: a late provider observation cannot restore a deleted conversation',t=>{
 const catalog=isolatedCatalog(t)(),events=[],records=new TaskRecords(catalog,message=>events.push(message));
 return checkGenerated(({index,integer,pick})=>{
  const provider=pick(['codex','kimi','qwen','deepseek']),threadId='deleted-'+index;
  const value={provider,threadId,name:'Fixture conversation '+index};
  const created=records.remember(value);
  const live=records.remember({...value,threadId:'live-'+index});
  records.remove(created.id);
  const eventCount=events.length;
  for(let count=integer(1,4);count>0;count--)assert.equal(records.remember(value),null);
  assert.equal(records.conversation(provider,threadId),null);
  assert.deepEqual(records.conversation(provider,live.threadId),live);
  assert.equal(events.length,eventCount);
 });
});

test('c4b75222: scientific input recognition keeps explicitly named configs and excludes declined inputs',()=>checkGenerated(({index,pick})=>{
 const directory='/fixture/run '+index,structure=directory+'/atoms.xyz';
 const config=directory+'/driver.'+pick(['yaml','py','json','toml']);
 const omitted=directory+'/unused.xyz',quote=pick([String.fromCharCode(34),String.fromCharCode(39)]);
 const wrapped=file=>quote+file+quote;
 const input='Use '+wrapped(config)+' and '+wrapped(structure)+'.\nDo not read '+wrapped(omitted)+'.';
 assert.deepEqual(explicitScientificInputs(input),[config,structure]);
}));

test('a0951d1f: importing a saved SSH connection preserves the explicit username and host without connecting',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'history-ssh-identity-'));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const directory=path.join(home,'.codex'),saved=path.join(directory,'.codex-global-state.json');
 fs.mkdirSync(directory);
 return checkGenerated(({index,pick,integer})=>{
  const port=integer(1024,60000),hostname='fixture-'+index+'.invalid',username='user-'+index;
  const entry=pick([{hostname,username},{hostname:username+'@'+hostname}]);
  const ref='connection-'+index;
  const content=JSON.stringify({'codex-managed-remote-connections':[{hostId:ref,sshPort:port,...entry}]});
  fs.writeFileSync(saved,content);
  const profile=existingProfile(home,ref);
  assert.deepEqual([profile.host,profile.username,profile.port],[hostname,username,port]);
  assert.equal(fs.readFileSync(saved,'utf8'),content);
 });
});

test('78e7d51b: failed worker starts preserve an actionable failure category until an explicit successful retry',()=>checkGenerated(async ({index,integer,pick})=>{
 const worker=new WorkerClient(),raw='Fixture subprocess details '+index;
 const [failure,category]=pick([
  [Object.assign(Error(raw),{code:'ENOENT'}),'wsl_unavailable'],
  [Object.assign(Error(raw),{stderr:'WSL_E_DISTRO_NOT_FOUND'}),'distribution_not_found'],
  [Object.assign(Error(raw),{code:'ETIMEDOUT'}),'worker_connection_timeout']
 ]);
 const settings={distribution:'Fixture Linux',workerRoot:'/fixture/work',workerPort:integer(10000,30000)};
 const calls=[];
 let next=failure;
 worker.open=async current=>{calls.push(current);if(next)throw next;return {ready:true};};
 await assert.rejects(worker.connect(settings,null),error=>error===failure);
 assert.equal(worker.connectionFailure?.code,category);
 assert.equal(worker.connectionFailure.message.includes(raw),false);
 assert.deepEqual(calls,[settings]);
 next=null;
 assert.deepEqual(await worker.connect(settings,null),{ready:true});
 assert.equal(worker.connectionFailure,null);
 assert.deepEqual(calls,[settings,settings]);
}));

test('f45198a8: newly created workflows offer every engine in the shared contract exactly once',t=>{
 const records=new TaskRecords(isolatedCatalog(t)(),()=>{});
 const supported=Object.keys(engineContracts.engines);
 return checkGenerated(({index,pick})=>{
  const provider=pick(['codex','kimi','qwen','deepseek','compatible']);
  const task=records.create({provider,workflowVersion:2,planningMode:true,request:'Fixture review '+index});
  const options=task.steps.flatMap(step=>step.fields).find(field=>field.key==='engine').options;
  assert.deepEqual(options,supported);
  assert.equal(new Set(options).size,supported.length);
  assert.equal(task.parameters.engine,'');
 });
});

test('3146c50a: managed tool readiness is reported for the selected conversation independently of local readiness',()=>{
 const source=fs.readFileSync(new URL('../../desktop/main.mjs',import.meta.url),'utf8');
 const ast=ts.createSourceFile('main.mjs',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
 let scientific;
 function visit(node){
  if(ts.isFunctionDeclaration(node)&&node.name?.text==='scientificTools')scientific=node;
  ts.forEachChild(node,visit);
 }
 visit(ast);
 assert(scientific);
 const dependencies=['agents','worker','resourceRouting','taskRecords','managedResources','managedToolReadiness','terminalMcp'];
 const evaluate=new Function(...dependencies,scientific.getText(ast)+'\nreturn scientificTools;');
 const names=['list_compute_resources','acquire_compute_resource','inspect_compute_service'];
 return checkGenerated(async ({index,pick})=>{
  const provider=pick(['deepseek','qwen','compatible']),threadId='thread-'+index;
  const session={id:'session-'+index,threadId},connection={id:'tool-context-'+index};
  const installed=pick([names,names.slice(0,2)]);
  const bridge={process:{},info:{studioIsolation:{status:'verified',tools:installed.map(name=>'mcp__gpusampling__'+name)}}};
  const binding=(actualProvider,actualThread,value)=>{
   assert.deepEqual([actualProvider,actualThread],[provider,threadId]);return value;
  };
  const agents={
   sessionIdentity:(p,t)=>binding(p,t,session),
   bridge:(p,t)=>binding(p,t,bridge),
   toolConnection:(p,t)=>binding(p,t,connection),
  };
  const local={status:'ready',count:8};
  const routing={readiness:async(p,t)=>binding(p,t,local)};
  const calls=[];
  const terminalMcp={async observeToolNames(p,port){calls.push([p,port]);return names;}};
  const read=evaluate(agents,{},routing,{bound:()=>null},true,managedToolReadiness,terminalMcp);
  const result=await read(provider,threadId);
  assert.deepEqual(calls,[[provider,connection]]);
  assert.deepEqual([result.status,result.count,result.threadId,result.workflowBound],['ready',8,threadId,false]);
  assert.equal(result.managedTools.status,installed.length===3?'ready':'blocked');
  assert.equal(result.managedTools.count,installed.length);
 });
});

test('27803071: HotPP source discovery uses its real setup layout and returns the original file receipt',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'history-hotpp-source-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const fixture=path.join(directory,'hotpp'),packageDir=path.join(fixture,'hotpp'),setup=path.join(fixture,'setup.py');
 fs.mkdirSync(packageDir,{recursive:true});
 const revision='b'.repeat(40),calls=[];
 const git=t.mock.method(childProcess,'execFileSync',(binary,args)=>{
  assert.equal(binary,'git');
  calls.push(args.slice(-2));
  return args.at(-1)==='HEAD'?revision+'\n':'';
 });
 syncBuiltinESMExports();
 t.after(()=>{git.mock.restore();syncBuiltinESMExports();});
 return checkGenerated(({index,string})=>{
  calls.length=0;
  const text='# Fixture source '+index+' '+string(letters)+'\n';
  fs.writeFileSync(setup,text);
  const sources=discoverSources({roots:[fixture],ids:['hotpp']});
  assert.equal(sources.length,1);
  const [source]=sources;
  assert.deepEqual([source.id,source.root,source.status],['hotpp',fs.realpathSync(fixture),'passed']);
  assert.deepEqual(source.files,[{name:'setup.py',sha256:createHash('sha256').update(text).digest('hex')}]);
  assert.deepEqual([source.commit,source.dirty],[revision,false]);
  assert.deepEqual(calls,[['rev-parse','HEAD'],['status','--porcelain']]);
  assert.equal(fs.readFileSync(setup,'utf8'),text);
  assert.deepEqual(discoverSources({roots:[fixture],ids:['gpumd']}),[]);
 });
});

test('4b0fee2b: software discovery lists the local catalog and keeps an exact guide commit without public queries',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'history-source-catalog-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const catalog=path.join(directory,'tool-sources.json');
 const remote=target=>assert.fail('Bundled discovery made a public request to '+target);
 return checkGenerated(async ({index,pick,string})=>{
  const name='Fixture software '+index,id='fixture-tool-'+index,repo='fixture-repo-'+index;
  const validated_commit=string('0123456789abcdef',40,40),guide=pick(['README.md','docs/guide with spaces.md']);
  fs.writeFileSync(catalog,JSON.stringify([{id,name,aliases:[id],url:'https://github.com/fixture/'+repo+'.git',guide,branch:'main',validated_commit}]));
  const listed=await softwareDocs('search_software_docs',{},remote,catalog);
  assert.deepEqual(listed.results.map(row=>row.id),[id]);
  assert.equal(listed.results[0].guide_url,'https://raw.githubusercontent.com/fixture/'+repo+'/'+validated_commit+'/'+guide.split('/').map(encodeURIComponent).join('/'));
  const exact=await softwareDocs('search_software_docs',{software:pick([name,id]),version:validated_commit},remote,catalog);
  assert.equal(exact.results.length,1);
  assert.equal(exact.results[0].validated_commit,validated_commit);
  assert.equal(exact.results[0].guide_url,listed.results[0].guide_url);
 });
});

test('4b0fee2b: opening a pinned software guide preserves the exact source through API and raw retrieval',()=>checkGenerated(async ({index,pick,string})=>{
 const revision=string('0123456789abcdef',40,40),repo='tool-'+index;
 const file=pick(['README.md','docs/guide%20fixture.md']);
 const raw='https://raw.githubusercontent.com/fixture/'+repo+'/'+revision+'/'+file;
 const api='https://api.github.com/repos/fixture/'+repo+'/contents/'+file+'?ref='+revision;
 const text='Fixture documentation '+index;
 for(const available of [true,false]){
  const calls=[];
  const result=await softwareDocs('read_software_docs',{url:raw},async (target,{accept})=>{
   const url=target.href;
   calls.push(url);
   if(url===api){
    assert.equal(accept,'application/vnd.github.raw+json');
    if(!available)throw Error('Fixture API unavailable');
    return {url,type:accept,text};
   }
   assert.equal(url,raw);
   if(available)throw Error('Fixture raw host unavailable');
   return {url,type:'text/plain',text};
  });
  assert.deepEqual(calls,available?[api]:[api,raw]);
  assert.deepEqual(result,{source:raw,text,truncated:false,...available?{retrieved_from:api}:{}});
 }
}));

test('ccb7755d: a plain exact resource name resolves its identity independently from a longer similar name',()=>checkGenerated(({index,pick})=>{
 const manager=createManagedComputeIntent();
 const scope={provider:pick(['codex','kimi','qwen']),threadId:'direct-choice-'+index};
 const [base,suffix]=pick([['计算站','北'],['sample','-north']]);
 const names=[base+'-'+index,base+'-'+index+suffix];
 const candidates=names.map((name,i)=>({
  name,profileId:'node-'+i,resourceId:'ssh:node-'+i,kind:'ssh',targetFingerprint:'fingerprint-'+i
 }));
 for(const [i,chosen] of candidates.entries()){
  assert.equal(requestsComputeName(chosen.name,chosen.name),true);
  manager.recordUserTurn({...scope,turnId:'choice-'+i,text:chosen.name},candidates);
  assert.deepEqual((manager.current(scope).named??[]).map(row=>[row.resourceId,row.targetFingerprint]),[[chosen.resourceId,chosen.targetFingerprint]]);
 }
 manager.recordUserTurn({...scope,turnId:'example',text:'例如「'+candidates[0].name+'」，只解释用法'},candidates);
 assert.deepEqual((manager.current(scope).named??[]).map(row=>row.resourceId),[]);
}));

test('09df8daf: a new conversation manager retains the exact named resource for an explicit continuation',()=>checkGenerated(({index,pick})=>{
 const values=new Map();
 const key=(kind,id)=>JSON.stringify([kind,id]);
 const catalog={get:(kind,id)=>values.get(key(kind,id)),put:(kind,id,value)=>values.set(key(kind,id),structuredClone(value)),remove:(kind,id)=>values.delete(key(kind,id))};
 const owner={provider:pick(['codex','kimi','qwen']),threadId:'owner-'+index,projectId:'project-'+index,taskId:'task-'+index};
 const candidates=['甲','乙'].map((suffix,ordinal)=>({
  resourceId:'ssh:fixture-'+index+'-'+ordinal,name:'计算资源'+index+suffix,kind:'ssh',
  profileId:'fixture-'+index+'-'+ordinal,targetFingerprint:'fixture-target-'+index+'-'+ordinal
 }));
 const chosen=pick(candidates);
 const text=pick(['请使用「'+chosen.name+'」查看队列','Use "'+chosen.name+'" to inspect queues']);
 const record=(manager,scope,turnId,text)=>manager.recordUserTurn({...scope,turnId,text},candidates);
 record(createManagedComputeIntent(catalog),owner,'original',text);
 const reopened=createManagedComputeIntent(catalog);
 const continuation=pick(['继续查看队列','Please continue checking queues']);
 for(const scope of [{...owner,projectId:'another-project'},{...owner,threadId:'another-conversation'}]){
  record(reopened,scope,'other',continuation);
  assert.deepEqual(reopened.current(scope).retained??[],[]);
 }
 record(reopened,owner,'continued',continuation);
 assert.deepEqual(reopened.current(owner).retained??[],[{resourceId:chosen.resourceId,targetFingerprint:chosen.targetFingerprint}]);
 record(reopened,owner,'excluded','不要使用「'+chosen.name+'」');
 assert.deepEqual(reopened.current(owner).retained,[]);
 const final=createManagedComputeIntent(catalog);
 record(final,owner,'continued-again',continuation);
 assert.deepEqual(final.current(owner).retained,[]);
 assert.equal(values.size,0);
}));

test('48d286e1: an unbound planning start advertises only its own draft schema and revokes it after settlement',()=>checkGenerated(async ({index,pick})=>{
 const provider=pick(['codex','kimi','qwen']);
 const session={id:'session-'+index,provider,threadId:null};
 const scope={sessionId:session.id,provider,threadId:null,taskId:null};
 const records={bound:()=>null,presentDraft:()=>assert.fail('An unbound thread cannot save a draft')};
 const tool=createConversationDraftTool({records,assertScope:()=>{throw Error('Missing saved owner');}});
 const reject=pick([true,false]);
 const failure=Error('Fixture provider refused the thread');
 const response={threadId:'thread-'+index};
 assert.equal(tool.list(scope),null);
 const started=tool.withPlanningThreadStart(session,async()=>{
  assert.equal(tool.list(scope)?.tools[0]?.name,'present_task');
  assert.equal(tool.list({...scope,sessionId:'elsewhere'}),null);
  assert.equal(tool.list({...scope,provider:provider==='codex'?'kimi':'codex'}),null);
  assert.throws(()=>tool.call({task_id:'fixture'},scope),error=>error.operationNotStarted===true&&error.message==='Missing saved owner');
  if(reject)throw failure;
  return response;
 });
 if(reject)await assert.rejects(started,error=>error===failure);
 else assert.equal(await started,response);
 assert.equal(tool.list(scope),null);
}));

test('6fe1fe48: reopening an original job pins the read-only observation to the exact saved worker source',()=>checkGenerated(async ({pick,index})=>{
  const rows=new Map(),catalog={get:(kind,id)=>rows.get(kind+id),put:(kind,id,value)=>rows.set(kind+id,value)};
  const scope={provider:pick(['codex','kimi','qwen']),threadId:`existing-${index}`,projectId:`owned-${index}`};
  const ref={kind:pick(['run','cluster-run']),sourceId:`original-source-${index}`,resourceId:`ssh:registration-${index}`,runId:`run-${index}`};
  const attempt=`dsh-call-${index.toString(16).padStart(64,'0')}`,request=createComputeSubmitAttempts({catalog});
  request.finish(request.begin(scope,ref,`turn-${index}`,attempt,'visible'),undefined);
  const calls=[],reply=await request.observeToolRun(attempt,()=>({revision:1,context:scope}),async (caller,operation)=>{
    calls.push(operation);
    assert.equal(caller.threadId,scope.threadId);assert.equal(operation.expectedRunSourceId,ref.sourceId);
    assert.equal(operation.resourceId,ref.resourceId);assert.equal(operation.target,'/mcp');assert.equal(operation.mcp,true);
    assert.deepEqual(operation.data.params,{name:ref.kind==='run'?'run_status':'cluster_run_status',arguments:{run_id:ref.runId}});
    operation.checkCurrent();
    const data={jsonrpc:'2.0',id:operation.data.id,result:{content:[{type:'text',text:JSON.stringify({id:ref.runId,kind:ref.kind,project_id:scope.projectId,status:'running'})}]}};
    return {status:200,data,observedSourceId:ref.sourceId};
  });
  assert.equal(reply.observedSourceId,ref.sourceId);assert.equal(calls.length,1);
}));

function isolatedCatalog(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aimlab-historical-catalog-'));
  let current;
  t.after(() => {
    current?.db.close();
    fs.rmSync(directory, {recursive:true, force:true});
  });
  return () => {
    current?.db.close();
    current = new Catalog(directory);
    return current;
  };
}

test('403550fd: repeated catalog operations reuse fixed query plans without changing stored records',t=>{
 const catalog=isolatedCatalog(t)(),original=catalog.db.prepare;
 return checkGenerated(({integer,pick,index})=>{
  const kind='fixture-group-'+index,foreign=kind+'-other';
  const rows=Array.from({length:integer(3,12)},(_,n)=>({id:String(n).padStart(2,'0'),value:integer(-500,500),label:pick(['sample','样本','fixture'])}));
  const calls=[];
  catalog.db.prepare=function(sql){calls.push(sql);return original.call(this,sql);};
  try{
   for(const {id,...data} of rows){
    catalog.put(kind,id,data);
    catalog.put(foreign,id,{...data,value:data.value+1});
    assert.deepEqual(catalog.get(kind,id),data);
   }
   const byId=(left,right)=>left.id.localeCompare(right.id);
   assert.deepEqual(catalog.list(kind).sort(byId),rows);
   assert.deepEqual(catalog.keys(kind).sort(),rows.map(row=>row.id));
   for(const {id} of rows.filter((_,i)=>i%2===0))catalog.remove(kind,id);
   assert.deepEqual(catalog.list(kind).sort(byId),rows.filter((_,i)=>i%2!==0));
   assert.deepEqual(catalog.list(foreign).sort(byId),rows.map(row=>({...row,value:row.value+1})));
   assert.equal(calls.length,0,'fixed statements do not recompile as the catalog grows');
  }finally{catalog.db.prepare=original;}
 });
});

test('1c9dc2e1: an inherited workspace lets its conversation save an isolated draft after scope checks', async t => {
  const open = isolatedCatalog(t), events = [];
  const records = new TaskRecords(open(), event => events.push(event));
  await checkGenerated(({pick, integer, string, index}) => {
    const provider = pick(['codex','kimi','deepseek','qwen','compatible']);
    const threadId = `history-owner-${index}`, projectId = `project-${string(letters)}`;
    records.remember({provider, threadId, projectId});
    const task = records.create({provider, threadId, projectId, planningMode:true, workflowVersion:2, request:'Train this model'});
    const workspace = {id:projectId, root:`/work/${string(letters)}`};
    records.save({...task, workspace});
    records.prepareTurnState(provider, {threadId, planningMode:true, studioTaskId:task.id, input:[]});
    const scope = {provider, threadId, taskId:task.id, sessionId:`session-${index}`};
    const draft = createConversationDraftTool({records, assertScope:() => records.bound(provider, threadId)});
    assert.deepEqual(draft.list(scope)?.tools.map(tool => tool.name), ['present_task']);
    const artifactsBefore = records.read(task.id).artifacts;
    const params = {engine:'hotpp.train', files:[`/work/${string(letters)}.xyz`], training:{Train:{maxEpoch:integer(1, 1000)}}};
    const args = {task_id:task.id, name:`Training ${index}`, parameters:params, steps:['Training'], missing_fields:[]};
    const initial = records.read(task.id);
    assert.throws(() => draft.call({...args, task_id:`foreign-${index}`}, scope), /belong to this conversation/);
    assert.deepEqual(records.read(task.id), initial);
    assert.equal(draft.call(args, scope).status, 'draft');
    const saved = records.read(task.id);
    assert.deepEqual(saved.workspace, workspace);
    assert.deepEqual(saved.parameters, params);
    assert.deepEqual(saved.artifacts, artifactsBefore);
    assert.equal(saved.execution, undefined);
    assert.equal(saved.parameterRevision, 1);
  });
});

const mcpRun = (id, run) => ({status:200, data:{jsonrpc:'2.0', id, result:{content:[{type:'text', text:JSON.stringify(run)}]}}});

test('d7ae55c9: a lost submission stays fenced across restart until the newest original observation confirms it', async t => {
  const open = isolatedCatalog(t);
  await checkGenerated(({pick, string, integer, index}) => {
    const catalog = open(), original = createComputeSubmitAttempts({catalog});
    const owner = {provider:'deepseek', threadId:`original-${index}`, projectId:`project-${string(letters)}`};
    const ref = {kind:'cluster-run', sourceId:`source-${index}`, resourceId:`ssh:${index}`, runId:`run-${string(letters)}`};
    const call = `dsh-call-${index.toString(16).padStart(64, '0')}`;
    const job = String(integer(1, 10000));
    const record = original.begin(owner, ref, 'requested', call, `chat-${index}`);
    original.finish(record, undefined);
    const restarted = createComputeSubmitAttempts({catalog:open()});
    assert.throws(() => restarted.begin(owner, ref, 'retry'), /unconfirmed/);
    for (const field of ['provider','threadId','projectId']) {
      assert.equal(restarted.captureRead({...owner, [field]:'foreign'}, ref), undefined);
    }
    assert.equal(restarted.captureRead(owner, {...ref, sourceId:'another-worker'}), undefined);
    assert.equal(restarted.captureRead(owner, {...ref, kind:'run'}), undefined);
    assert.equal(restarted.list(owner).at(0).state, 'needs_original_observation');
    const old = restarted.captureRead(owner, ref), latest = restarted.captureRead(owner, ref);
    const base = {id:ref.runId, project_id:owner.projectId, kind:ref.kind, status:pick(['queued','running','unknown'])};
    old(mcpRun('old', {...base, job_id:job}), 'old');
    assert.equal(restarted.list(owner).length, 1);
    latest(mcpRun('latest', base), 'latest');
    assert.equal(restarted.list(owner).length, 1);
    restarted.captureRead(owner, ref)(mcpRun('current', {...base, job_id:job}), 'current');
    assert.deepEqual(restarted.list(owner), []);
    assert.equal(restarted.originalAttempt(owner, ref).jobId, job);
    assert.throws(() => restarted.begin(owner, ref, 'retry', call, `chat-${index}`), /already_dispatched/);
  });
});
