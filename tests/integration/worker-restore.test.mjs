import {taskWorkerTarget} from "../../backend/main/compute/explicit-worker-binding.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {WorkerClient} from "../../agent/tools/worker-client.mjs";
import {readWorkerStatus} from "../../backend/main/compute/worker-status.mjs";
import {restoreTaskWorker} from "../../backend/main/compute/worker-restore.mjs";
import {probeLegacyWorkerStart,LEGACY_WORKER_START_PROBE,readExistingWorker} from "../../backend/main/compute/existing-worker.mjs";
import {deferred} from "../helpers/agent-hooks.mjs";

const settings={distribution:'Fixture Ubuntu',workerRoot:'/fixture/worker',workerPort:8767};
const health={name:'gpu-sampling-studio',root:settings.workerRoot,runtime:'/fixture/runtime',execution_policy:'desktop-review-v1'};
const descriptor=()=>({status:'connected',connection:{url:'http://127.0.0.1:8767',tokens:{admin:'fixture-private-admin',mcp:'fixture-private-mcp'},health:{...health}}});
function client(read=async()=>descriptor()){
 const worker=new WorkerClient({readExisting:read}),calls=[];
 worker.attachExistingTransport=async(_settings,_health,check)=>{calls.push('attach');check();};
 worker.open=async()=>{throw Error('Installer/bootstrap must not run');};
 worker.request=async(method,target)=>{calls.push([method,target]);return {...health};};
 return {worker,calls};
}
function fixture(worker){let task={id:'flow',provider:'codex',threadId:'thread',deployment:{workerBinding:{distribution:settings.distribution,root:settings.workerRoot,port:settings.workerPort}}},selected={serial:1,provider:'codex',threadId:'thread',taskId:'flow'},config={...settings};return {context:{worker,records:{read:id=>{assert.equal(id,'flow');if(!task)throw Error('Deleted');return task;}},selection:()=>selected,settings:()=>config},setTask:value=>task=value,setSelection:value=>selected=value,setSettings:value=>config=value};}
test('guarded restoration reuses its exact already-read proof and still verifies the attached relay identity',async()=>{
 const f=client(async()=>{throw Error('Duplicate descriptor read');});
 try{assert.equal((await f.worker.restore(settings,{existingProof:descriptor()})).status,'connected');assert.deepEqual(f.calls,['attach']);}finally{f.worker.close();}
 const invalid=client(async()=>{throw Error('Duplicate descriptor read');}),proof=descriptor();proof.connection.health.root='/different-root';
 assert.equal((await invalid.worker.restore(settings,{existingProof:proof})).status,'unknown');assert.deepEqual(invalid.calls,[]);assert(!invalid.worker.connection);
});
test('desktop task observation preserves historical local data without reading or attaching it',async()=>{
 let reads=0;const f=client(async()=>{reads++;return descriptor();}),env=fixture(f.worker);
 env.setSettings({...settings,workerRoot:'~/default-other'});
 const before=structuredClone(env.context.records.read('flow')),value=await restoreTaskWorker(env.context,{taskId:'flow'});
 assert.equal(value.status,'disconnected');assert.equal(value.reason,'local_compute_retired');assert.equal(value.taskId,'flow');
 assert.deepEqual(Object.keys(value).sort(),['checkedAt','reason','status','taskId']);assert.equal(reads,0);assert.deepEqual(f.calls,[]);
 assert.deepEqual(env.context.records.read('flow'),before);
});
for(const args of [{taskId:'flow',url:'http://arbitrary.invalid'},{taskId:'flow',workerRoot:'/other'},{taskId:''},[],null])test('restore rejects untyped arbitrary target input '+JSON.stringify(args),async()=>{const f=client(),env=fixture(f.worker);await assert.rejects(restoreTaskWorker(env.context,args),/Invalid typed/);assert.deepEqual(f.calls,[]);});
test('no saved binding cannot read descriptor, install, or attach',async()=>{const f=client(async()=>{throw Error('Must not read');}),env=fixture(f.worker);env.setTask({id:'flow',provider:'codex',threadId:'thread'});assert.equal((await restoreTaskWorker(env.context,{taskId:'flow'})).status,'disconnected');assert.deepEqual(f.calls,[]);});
for(const mode of ['task','selection','settings-root','settings-port','binding','deleted','close'])test('low-level existing descriptor cannot attach after '+mode+' changed',async()=>{
 const pending=deferred(),f=client(()=>pending.promise),env=fixture(f.worker);
 const selection=structuredClone(env.context.selection()),task=JSON.stringify(env.context.records.read('flow')),configured=JSON.stringify(env.context.settings());
 const current=()=>{try{return JSON.stringify(selection)===JSON.stringify(env.context.selection())&&task===JSON.stringify(env.context.records.read('flow'))&&configured===JSON.stringify(env.context.settings());}catch{return false;}};
 const restoring=f.worker.restore(settings,{current});
 if(mode==='task')env.setSelection({serial:2,provider:'codex',threadId:'other',taskId:'other'});
 if(mode==='selection')env.setSelection({serial:2,provider:'kimi',threadId:'thread',taskId:'flow'});
 if(mode==='settings-root')env.setSettings({...settings,workerRoot:'/new'});
 if(mode==='settings-port')env.setSettings({...settings,workerPort:8768});
 if(mode==='binding')env.setTask({id:'flow',provider:'codex',threadId:'thread',deployment:{workerBinding:{distribution:'Different',root:'/new'}}});
 if(mode==='deleted')env.setTask(null);
 if(mode==='close')f.worker.close();
 pending.resolve(descriptor());assert.equal((await restoring).status,'unknown');assert(!f.worker.connection);assert.deepEqual(f.calls,[]);
});
test('different active binding is never closed or switched by restoration',async()=>{const f=client();f.worker.connection=descriptor().connection;f.worker.identity={distribution:settings.distribution,root:'/another'};const existing=f.worker.connection;assert.equal((await f.worker.restore(settings)).status,'unknown');assert.equal(f.worker.connection,existing);assert.deepEqual(f.calls,[]);f.worker.close();});
test('restoration of verified existing alias reuses bridge and checks current health, not descriptor cache',async()=>{const f=client();await f.worker.restore(settings);const existing=f.worker.connection;f.worker.connectionTarget.requestedRoot='~/worker';assert.equal((await f.worker.restore({...settings,workerRoot:'~/worker'})).status,'connected');assert.equal(f.worker.connection,existing);assert.deepEqual(f.calls,['attach',['GET','/api/health']]);f.worker.request=async()=>({...health,root:'/wrong'});assert.equal((await f.worker.restore(settings)).status,'unknown');assert.equal(f.worker.connection,existing);f.worker.close();});
test('concurrent restore is single flight and status/provider exposure stays checking until transport is ready',async()=>{let reads=0;const pending=deferred(),f=client(async()=>{reads++;return descriptor();});f.worker.attachExistingTransport=async()=>pending.promise;const a=f.worker.restore(settings);await new Promise(resolve=>setImmediate(resolve));const b=f.worker.restore(settings);assert.equal((await readWorkerStatus(f.worker,()=>settings)).status,'checking');assert.equal(f.worker.providerConnection('codex'),undefined);pending.resolve();assert.equal((await a).status,'connected');assert.equal((await b).status,'connected');assert.equal(reads,1);f.worker.close();});
test('explicit connect supersedes late restore and only opens its newer target once',async()=>{const pending=deferred(),f=client(()=>pending.promise),restore=f.worker.restore(settings),opened=[];f.worker.open=async target=>{opened.push(target.workerRoot);return {};};const connect=f.worker.connect({...settings,workerRoot:'/new'},'/source');pending.resolve(descriptor());assert.equal((await restore).status,'unknown');await connect;assert.deepEqual(f.calls,[]);assert.deepEqual(opened,['/new']);f.worker.close();});
test('concurrent explicit open of home and verified absolute alias coalesces without closing first bridge',async()=>{const ready=deferred(),f=client(),opened=[];f.worker.open=async(target,source)=>{opened.push(target.workerRoot);await ready.promise;f.worker.connection=descriptor().connection;f.worker.identity={distribution:settings.distribution,root:settings.workerRoot};f.worker.connectionTarget={requestedRoot:target.workerRoot,port:target.workerPort};f.worker.connectedSource=source;return health;};const a=f.worker.connect({...settings,workerRoot:'~/worker'},'/source'),b=f.worker.connect(settings,'/source');ready.resolve();await Promise.all([a,b]);assert.deepEqual(opened,['~/worker']);f.worker.close();});
test('readonly WSL helper uses typed literal argv and bounded hidden stdlib read; never bootstrap entrypoint',async()=>{let call;const value=await readExistingWorker(settings,{execute:async(...args)=>{call=args;return {stdout:JSON.stringify({status:'disconnected'})};}});assert.equal(value.status,'disconnected');assert.equal(call[0],'wsl.exe');assert.deepEqual(call[1].slice(0,7),['-d',settings.distribution,'--','python3','-B','-c',call[1][6]]);assert.deepEqual(call[1].slice(-2),[settings.workerRoot,'8767']);assert.equal(call[2].windowsHide,true);assert.equal(call[2].timeout,6000);assert(!/subprocess|Popen|mkdir|os\.kill|install\.py|bootstrap\.py/.test(call[1][6]));});
test('restore channel uses the actual sender-validated main registration and safe preload whitelist',async()=>{
 const source=fs.readFileSync(new URL("../../desktop/main.mjs",import.meta.url),'utf8'),parsed=ts.createSourceFile('main.mjs',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS),functions=parsed.statements.filter(node=>ts.isFunctionDeclaration(node)&&['trusted','handle'].includes(node.name?.text)).map(node=>node.getText(parsed));let registration;const visit=node=>{if(ts.isExpressionStatement(node)&&ts.isCallExpression(node.expression)&&node.expression.expression.getText(parsed)==='handle'&&node.expression.arguments[0]?.text==='worker.restore')registration=node;node.forEachChild(visit);};visit(parsed);assert(registration);const handlers=new Map(),window={isDestroyed:()=>false,webContents:{id:7,isDestroyed:()=>false,getURL:()=> 'file:///studio/index.html'}},f=client(),env=fixture(f.worker);
 new Function('ipcMain','window','shuttingDown','restoreTaskWorker','taskRecords','worker','settings','workflowContext','catalog',functions.join('\n')+'\n'+registration.getText(parsed))({handle:(name,fn)=>handlers.set(name,fn)},window,false,restoreTaskWorker,env.context.records,f.worker,settings,{current:env.context.selection,revision:()=>1},{});const handle=handlers.get('studio:worker.restore'),sender={id:7,isDestroyed:()=>false};for(const event of [{sender:{...sender,id:8},senderFrame:{url:window.webContents.getURL()}},{sender,senderFrame:{url:'https://wrong.invalid'}},{sender,senderFrame:{url:window.webContents.getURL(),parent:{}}}])await assert.rejects(handle(event,{taskId:'flow'}),/Untrusted/);assert.equal(f.calls.length,0);assert.equal((await handle({sender,senderFrame:{url:window.webContents.getURL()}},{taskId:'flow'})).reason,'local_compute_retired');f.worker.close();const exposed={};vm.runInNewContext(fs.readFileSync(new URL("../../desktop/preload.cjs",import.meta.url),'utf8'),{require:()=>({contextBridge:{exposeInMainWorld:(key,value)=>exposed[key]=value},ipcRenderer:{invoke:async(channel,args)=>({channel,args})}})});assert.equal((await exposed.studio.invoke('worker.restore',{taskId:'flow'})).channel,'studio:worker.restore');await assert.rejects(exposed.studio.invoke('worker.tokens'),/Unsupported/);
});

test('all explicit saved port source kinds dominate globals and malformed present ports fail closed',()=>{for(const key of ['deployment','deploymentDraft','workspace','authoring']){const task={id:'flow',[key]:{workerBinding:{distribution:'Fixture Ubuntu',root:'/fixture/worker',port:9012}}};assert.equal(taskWorkerTarget(task,{...settings,workerPort:9999},{}).workerPort,9012);for(const port of [0,'9012',null,65536])assert.throws(()=>taskWorkerTarget({...task,[key]:{workerBinding:{...task[key].workerBinding,port}}},settings,{}));}});
test('legacy start probe accepts only bounded fixed readonly argv and safe states',async()=>{for(const status of ['available','occupied','same_root_controller','unknown','injected']){let call;const result=await probeLegacyWorkerStart({...settings,workerPort:9012},{execute:async(...args)=>{call=args;return {stdout:JSON.stringify({status,private:'not-returned'})};}});assert.equal(result.status,status==='injected'?'unknown':status);assert.deepEqual(Object.keys(result),['status']);assert.deepEqual(call[1].slice(-2),[settings.workerRoot,'9012']);assert.equal(call[2].maxBuffer,8192);assert.equal(call[2].timeout,6000);assert(call[2].windowsHide);assert(!/subprocess|Popen|mkdir|os\.kill|install\.py|bootstrap\.py|tokens/.test(call[1][6]));}assert(LEGACY_WORKER_START_PROBE.includes("Path('/proc')"));assert(LEGACY_WORKER_START_PROBE.includes("probe.bind(('127.0.0.1',port))"));assert(LEGACY_WORKER_START_PROBE.includes('count>8192'));assert(LEGACY_WORKER_START_PROBE.includes("if not root_candidate: continue"));await assert.rejects(probeLegacyWorkerStart({...settings,workerPort:22}));});

for(const delegated of [false,true])test('task SSH observation rejects ABA after selected owner changes, delegated='+delegated,async()=>{
 const f=client(),env=fixture(f.worker),wait=deferred(),started=deferred();let revision=1;
 const binding={kind:'ssh',version:2,profileId:'p',profileVersion:1,hostIdentity:{hostname:'example.invalid',uid:1000,machineId:'fixture'},root:'/fixture/ssh',runtime:'/fixture/runtime',runtimeId:'fixture-runtime'};
 f.worker.identity=binding;const sshHealth={...health,root:binding.root,runtime:binding.runtime,hostIdentity:binding.hostIdentity,ssh_service:true};
 f.worker.connection={health:sshHealth};f.worker.request=(...args)=>{f.calls.push(args);started.resolve();return wait.promise;};
 env.setTask({...env.context.records.read('flow'),deployment:{workerBinding:binding}});
 env.context.selectionEpoch=()=>revision;
 if(delegated){env.context.records.conversation=()=>({taskId:'flow'});env.context.records.deleted=()=>false;}
 const pending=restoreTaskWorker(env.context,delegated?{conversationId:'codex:thread'}:{taskId:'flow'});
 await started.promise;
 const owner=env.context.selection();env.setSelection(null);revision++;env.setSelection(owner);revision++;
 wait.resolve(sshHealth);
 assert.equal((await pending).reason,'selection_changed');assert.deepEqual(f.calls,[['GET','/api/health']]);assert(f.worker.connection);
});
