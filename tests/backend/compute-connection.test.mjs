import test from 'node:test';
import assert from 'node:assert/strict';
import {inspect} from 'node:util';
import {createComputeConnection,installedWslDistributions,parseWslDistributions} from "../../backend/main/compute/compute-connection.mjs";
import {computeConnectionCommandMatches} from "../../frontend/features/compute/compute-connection-command.mjs";
import {WSL_ACCESS_DENIED_MESSAGE} from '../../desktop/platform/wsl-access.mjs';
import {WorkerClient} from '../../backend/main/compute/worker.mjs';

import {assertWorkerRoute} from "../../contracts/transport-policy.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';
const defer=()=>{let resolve;return {promise:new Promise(done=>{resolve=done;}),resolve:value=>resolve(value)};};
function fixture({bound=true,connected=false,existing=false,legacy=false,names=['Saved Distro','Default'],inventoryError,discoveryFailure=false,serviceVersion='current',afterStartVersion='current',dataRootStatus='available',dataRootSchemaStatus=dataRootStatus,dataRootWait}={}){
 let version=serviceVersion;
 let config={distribution:'Default',workerRoot:'/default/service',workerPort:8767},task={id:'flow',name:'Original workflow',provider:'codex',threadId:'thread',authoring:{workerBinding:{distribution:'Saved Distro',root:'/original/service',...legacy?{}:{port:8888}}}},selected=bound?{taskId:'flow',provider:'codex',threadId:'thread'}:null,ownerEpoch=1,last=null,runtime={path:'/bundled/worker',id:'reviewed-runtime'},next=0,taskReceipt=null;
 if(legacy){task.deployment={workerBinding:task.authoring.workerBinding};delete task.authoring;}
 const calls=[],worker={connection:null,identity:null,connectionEpoch:0,bindingIntent:0,connectionTarget:null,connecting:null,restoring:null};
 const attach=target=>{worker.connection={url:'http://127.0.0.1:'+target.workerPort,health:{name:'gpu-sampling-studio',root:target.workerRoot,runtime:'/original/runtime',execution_policy:'desktop-review-v1'}};worker.identity={distribution:target.distribution,root:target.workerRoot};worker.connectionTarget={port:target.workerPort,requestedRoot:target.workerRoot};};
 const original={distribution:'Saved Distro',workerRoot:'/original/service',workerPort:legacy?8767:8888};if(connected)attach(bound?original:config);
 worker.matchesTarget=target=>!!worker.connection&&worker.identity.distribution===target.distribution&&worker.identity.root===target.workerRoot&&worker.connectionTarget.port===target.workerPort;
 worker.close=()=>{calls.push(['detach']);worker.connectionEpoch++;worker.connection=null;worker.identity=null;worker.connectionTarget=null;};
 worker.readExisting=async target=>{calls.push(['readExisting',structuredClone(target)]);return existing?{status:'connected',connection:{health:{root:target.workerRoot}}}:{status:'disconnected'};};
 worker.restore=async(target,{current})=>{calls.push(['restore',structuredClone(target)]);if(!current())return {status:'unknown'};if(existing){attach(target);return {status:'connected'};}return {status:'disconnected'};};
 worker.connect=(target,path)=>{calls.push(['start',structuredClone(target),path]);worker.bindingIntent++;worker.close();const epoch=worker.connectionEpoch;worker.connecting=Promise.resolve().then(()=>{if(worker.connectionEpoch!==epoch)throw Error('Cancelled connection');attach(target);version=afterStartVersion;}).finally(()=>{worker.connecting=null;});return worker.connecting;};
 worker.request=async(method,target,data)=>{calls.push([method,target,structuredClone(data)]);if(target.endsWith('discover')){if(discoveryFailure)throw Error('private-token-and-path');return {identity:'discovery-receipt',entries:[{id:'existing-env',status:'discovered'}],observed_at:123};}if(target.endsWith('adopt'))return {environments:[{id:'preserved-env'}]};throw Error('Unexpected worker operation');};
 const api=createComputeConnection({worker,records:{read:()=>structuredClone(task)},catalog:{get:(kind)=>kind==='task-worker-transport'?taskReceipt:last,put:(kind,id,value)=>{if(kind==='task-worker-transport')taskReceipt=structuredClone(value);calls.push(['receipt',kind,id]);return value;}},settings:()=>config,selection:()=>selected,selectionEpoch:()=>ownerEpoch,source:()=>runtime,inventory:async()=>{if(inventoryError)throw inventoryError;return names;},inspectDataRoot:async(_target,options)=>{calls.push(['dataRoot']);if(dataRootWait)await dataRootWait;return {status:options?.schema===false?dataRootStatus:dataRootSchemaStatus};},probeStart:async()=>{calls.push(['probe']);return {status:'available'};},id:()=>`plan-${++next}`,readStatus:async(w,settings)=>{calls.push(['health',structuredClone(settings())]);return {status:w.matchesTarget(settings())?'connected':'unknown',serviceVersion:version};},beforeSwitch:()=>calls.push(['switch']),saveSettings:target=>{calls.push(['saveSettings']);config={...config,distribution:target.distribution,workerRoot:target.workerRoot,workerPort:target.workerPort};},remember:async()=>calls.push(['remember']),onConnected:()=>calls.push(['connected']),bindFreshSources:async current=>{current();calls.push(['bindSources']);}});
 return {api,worker,calls,attach,get config(){return config;},get task(){return task;},setTask:value=>{task=value;},setSelection:value=>{selected=value;ownerEpoch++;},setRuntime:value=>{runtime=value;},setConfig:value=>{config=value;},getReceipt:()=>taskReceipt,setReceipt:value=>{taskReceipt=value;},setLast:value=>{last=value;},setVersion:value=>{version=value;}};
}
const run=(f,p,requestId='request')=>f.api.connect({planId:p.planId,requestId});
test('WSL inventory decodes UTF8, BOM and unmarked UTF16 without installation',async()=>{
 for(const bytes of [Buffer.from('One\r\nTwo\r\n'),Buffer.from('\uFEFFOne\nTwo\n'),Buffer.from('One\r\nTwo\r\n','utf16le'),Buffer.concat([Buffer.from([255,254]),Buffer.from('One\nTwo\n','utf16le')])])assert.deepEqual(parseWslDistributions(bytes),['One','Two']);
 const be=Buffer.from('One\nTwo\n','utf16le');be.swap16();assert.deepEqual(parseWslDistributions(Buffer.concat([Buffer.from([254,255]),be])),['One','Two']);assert.deepEqual(parseWslDistributions(''),[]);assert.throws(()=>parseWslDistributions('bad;command'));assert.throws(()=>parseWslDistributions('a'.repeat(33000)));
 let call;await installedWslDistributions({execute:async(...args)=>{call=args;return {stdout:Buffer.from('One\n')};}});assert.deepEqual(call.slice(0,2),['wsl.exe',['--list','--quiet']]);assert.equal(call[2].windowsHide,true);assert.equal(call[2].timeout,6000);
});
const deniedText='private-user private-path private-token\nWsl/EnumerateDistros/Service/E_ACCESSDENIED';
const deniedBigEndian=()=>{const bytes=Buffer.from(deniedText,'utf16le');bytes.swap16();return Buffer.concat([Buffer.from([254,255]),bytes]);};
for(const [encoding,error] of [
 ['UTF16LE stdout',{stdout:Buffer.from(deniedText,'utf16le')}],
 ['UTF16BE stdout',{stdout:deniedBigEndian()}],
 ['NUL-bearing stdout',{stdout:deniedText.split('').join('\0')}],
 ['stderr',{stderr:deniedText}],
 ['message',{message:deniedText}],
])test('WSL inventory denial stays specific and blocks all connection effects: '+encoding,async()=>{
 const f=fixture({connected:true,inventoryError:error}),connection=f.worker.connection,identity=f.worker.identity;
 const config=structuredClone(f.config),task=structuredClone(f.task),plan=await f.api.plan();
 assert.equal(plan.status,'blocked');assert.deepEqual(plan.error,{code:'wsl_access_denied',message:WSL_ACCESS_DENIED_MESSAGE});
 assert.equal(plan.connection,'not_run');assert.equal(plan.scientificValidation,'not_run');
 const result=await run(f,plan);assert.equal(result.error.code,'wsl_access_denied');
 assert.equal(f.calls.length,0);assert.equal(f.worker.connection,connection);assert.equal(f.worker.identity,identity);
 assert.deepEqual(f.config,config);assert.deepEqual(f.task,task);assert.equal(f.getReceipt(),null);
 assert(!JSON.stringify(result).includes('private-'));
});
test('a WSL denial during existing-source read is specific, read-only and not automatically retried',async()=>{
 const f=fixture(),config=structuredClone(f.config),task=structuredClone(f.task);let attempts=0;
 f.worker.readExisting=async()=>{attempts++;throw {stdout:Buffer.from(deniedText,'utf16le')};};
 const plan=await f.api.plan(),result=await run(f,plan);
 assert.equal(result.status,'failed');assert.equal(result.connection,'unknown');
 assert.deepEqual(result.error,{code:'wsl_access_denied',message:WSL_ACCESS_DENIED_MESSAGE});
 assert.equal(attempts,1);assert(!f.calls.some(c=>['start','saveSettings','remember','receipt','bindSources','POST','connected'].includes(c[0])));
 assert.deepEqual(f.config,config);assert.deepEqual(f.task,task);assert.equal(f.getReceipt(),null);
 assert(!JSON.stringify(result).includes('private-'));
 const count=f.calls.length;await run(f,plan);assert.equal(attempts,1);assert.equal(f.calls.length,count);
});
test('ordinary Linux file permission failures do not become WSL access diagnostics',async()=>{
 const error={message:'Permission denied: private-path',stderr:'Permission denied'};
 const inventory=fixture({inventoryError:error}),blocked=await inventory.api.plan();
 assert.equal(blocked.error.code,'inventory_failed');assert.equal(inventory.calls.length,0);assert(!JSON.stringify(blocked).includes('private-'));
 const connection=fixture();connection.worker.readExisting=async()=>{throw error;};
 const result=await run(connection,await connection.api.plan());assert.equal(result.error.code,'connection_failed');
 assert(!connection.calls.some(c=>c[0]==='start'));assert(!JSON.stringify(result).includes('private-'));
});
test('first local connection preselects a sole installed distro; multiple unselected distros need a choice',async()=>{
 const one=fixture({bound:false,names:['Only']}),p=await one.api.plan();assert.equal(p.target.distribution,'Only');assert.equal(p.status,'review');assert.equal(one.calls.length,0);
 const many=fixture({bound:false,names:['One','Two']}),blocked=await many.api.plan();assert.equal(blocked.error.code,'choose_distribution');assert.equal((await run(many,blocked)).status,'blocked');assert.equal(many.calls.length,0);const selected=await many.api.plan({distribution:'Two'});assert.equal(selected.target.distribution,'Two');
});
test('bound workflow uses saved target and never accepts renderer replacement or globals',async()=>{
 const f=fixture(),p=await f.api.plan({taskId:'flow'});assert.equal(p.scope,'task');assert.equal(p.locked,true);assert.deepEqual(p.target,{distribution:'Saved Distro',root:'/original/service',port:8888});assert.equal(f.config.workerRoot,'/default/service');
 for(const args of [{newSource:true},{taskId:'other'},{taskId:'flow',distribution:'Default'},{taskId:'flow',advanced:{root:'/other',port:9999}},{url:'http://arbitrary'},{token:'private'}])await assert.rejects(f.api.plan(args));
});
test('missing saved distro and absent workflow binding block without bootstrap',async()=>{
 const f=fixture({names:['Default']}),p=await f.api.plan();assert.equal(p.error.code,'distribution_missing');await run(f,p);assert.equal(f.calls.length,0);
 const missing=fixture();missing.setTask({id:'flow',provider:'codex',threadId:'thread'});assert.equal((await missing.api.plan()).error.code,'binding_missing');assert.equal(missing.calls.length,0);
});
test('verified current original worker is reused without bootstrap, provider reset or source rebinding',async()=>{
 const f=fixture({connected:true}),p=await f.api.plan(),result=await run(f,p);assert.equal(result.connection,'connected');assert.equal(result.mode,'reused');assert.equal(result.discovery,'not_run');assert.equal(result.scientificValidation,'not_run');assert(!f.calls.some(call=>['start','detach','switch','bindSources','saveSettings','remember'].includes(call[0])));assert.deepEqual(f.calls.filter(call=>call[0]==='POST'),[]);
});
test('disconnected but deployed original service restores read-only without bootstrap',async()=>{
 const f=fixture({existing:true}),result=await run(f,await f.api.plan());assert.equal(result.connection,'connected');assert(!f.calls.some(call=>call[0]==='start'));assert.equal(f.calls.find(call=>call[0]==='restore')[1].workerRoot,'/original/service');assert(!f.calls.some(call=>call[0]==='saveSettings'));
});
test('inactive original service starts only saved distro/root/port and main-owned source',async()=>{
 const f=fixture(),result=await run(f,await f.api.plan());assert.equal(result.mode,'started');const start=f.calls.find(call=>call[0]==='start');assert.deepEqual([start[1].distribution,start[1].workerRoot,start[1].workerPort,start[2]],['Saved Distro','/original/service',8888,'/bundled/worker']);assert(!f.calls.some(call=>['saveSettings','remember','bindSources'].includes(call[0])));
});
test('a wrong current worker is detached, not killed, then the existing original source is restored',async()=>{
 // Match the production close lifecycle, including its invalidation of earlier connection intents.
 const f=fixture({existing:true});
 f.worker.resetTransport=f.worker.close;
 f.worker.close=WorkerClient.prototype.close;
 f.attach({distribution:'Default',workerRoot:'/wrong/service',workerPort:9000});
 const p=await f.api.plan(),result=await run(f,p);
 assert.equal(result.connection,'connected');assert.equal(f.worker.identity.root,'/original/service');
 assert.equal(f.calls.filter(call=>call[0]==='detach').length,1);assert(!f.calls.some(call=>call[0]==='start'));
});
test('missing legacy port can reuse verified original service but cannot bootstrap from global fallback',async()=>{
 const f=fixture({legacy:true}),result=await run(f,await f.api.plan());assert.equal(result.error.code,'legacy_port_unknown');assert(!f.calls.some(call=>call[0]==='start'));
 const existing=fixture({legacy:true,connected:true});assert.equal((await run(existing,await existing.api.plan())).connection,'connected');assert(!existing.calls.some(call=>call[0]==='start'));
});
test('legacy task never derives a port from last-global records',async()=>{for(const changed of ['none','root','runtime']){const f=fixture({legacy:true});f.setLast({version:1,distribution:'Saved Distro',root:changed==='root'?'/other/service':'/original/service',port:8999,checkedAt:123,sourceIdentity:{runtimeId:changed==='runtime'?'other':'reviewed-runtime'}});const p=await f.api.plan();assert.equal(p.error.code,'legacy_port_unknown');assert.equal(p.target.port,null);assert.equal(p.needsLegacyPort,true);assert(!f.calls.some(c=>c[0]==='start'||c[0]==='restore'));}});
test('first-time tilde root can reuse its verified expanded service without bootstrap or changing the requested root',async()=>{
 const f=fixture({bound:false,existing:true});f.setConfig({...f.config,workerRoot:'~/.local/service'});f.worker.readExisting=async()=>({status:'connected',connection:{health:{root:'/fixture/service'}}});const p=await f.api.plan({distribution:'Default'}),result=await run(f,p);assert.equal(result.connection,'connected');assert.equal(result.resolvedRoot,'/fixture/service');assert.equal(result.target.root,'~/.local/service');assert.equal(f.config.workerRoot,'~/.local/service');assert(!f.calls.some(call=>call[0]==='start'));
});
test('an explicitly invalid saved service port is never replaced with a global default',async()=>{
 const f=fixture({legacy:true});f.setTask({...f.task,deployment:{workerBinding:{distribution:'Saved Distro',root:'/original/service',port:22}}});const p=await f.api.plan();assert.equal(p.error.code,'binding_missing');assert.equal((await run(f,p)).status,'blocked');assert.equal(f.calls.length,0);
});
test('no-task guide prefers present last verified source and locks a missing source until explicit other-source intent',async()=>{
 const f=fixture({bound:false,existing:true}),last={version:1,distribution:'Saved Distro',root:'/saved/service',port:8999,checkedAt:123,settingsSignature:['Saved Distro','/saved/service',8999]};f.setLast(last);const p=await f.api.plan();assert.equal(p.scope,'saved-global');assert.deepEqual(p.target,{distribution:'Saved Distro',root:'/saved/service',port:8999});assert.equal((await run(f,p)).connection,'connected');assert.equal(f.config.distribution,'Saved Distro');
 const missing=fixture({bound:false,names:['One','Two']});missing.setLast(last);const absent=await missing.api.plan();assert.equal(absent.error.code,'distribution_missing');assert.equal(absent.scope,'saved-global');assert.equal(absent.locked,true);assert.equal(absent.canChooseSource,true);assert.equal(absent.target.distribution,'Saved Distro');const choice=await missing.api.plan({newSource:true});assert.equal(choice.error.code,'choose_distribution');assert.equal(choice.locked,false);
});
test('discovery failure is partial completion, never a scientific or engine-ready pass',async()=>{
 const f=fixture({bound:false,connected:true,discoveryFailure:true}),result=await run(f,await f.api.plan({distribution:'Default'}));assert.equal(result.status,'connected');assert.equal(result.connection,'connected');assert.equal(result.discovery,'failed');assert.equal(result.error.code,'discovery_failed');assert.equal(result.scientificValidation,'not_run');assert.equal(inspect(result).includes('private-token'),false);
});
for(const change of ['selection','task','source','settings','worker'])test('late readonly result cannot connect or adopt after '+change+' changed',async()=>{
 const f=fixture(),pending=defer();f.worker.readExisting=async()=>pending.promise;const p=await f.api.plan(),operation=run(f,p);await Promise.resolve();if(change==='selection')f.setSelection({taskId:'other',provider:'codex',threadId:'other'});if(change==='task')f.setTask({...f.task,authoring:{workerBinding:{distribution:'Default',root:'/changed',port:8767}}});if(change==='source')f.setRuntime({path:'/new/source',id:'changed'});if(change==='settings')f.setConfig({...f.config,workerPort:9001});if(change==='worker'){f.worker.bindingIntent++;f.worker.close();}pending.resolve({status:'disconnected'});assert.equal((await operation).status,'superseded');assert(!f.calls.some(call=>call[0]==='start'||call[1]==='/api/environments/adopt'));
});
test('cancel during readonly restore discards late results without any start',async()=>{
 const f=fixture(),pending=defer();f.worker.readExisting=()=>pending.promise;const p=await f.api.plan(),operation=run(f,p);await Promise.resolve();f.api.cancel({planId:p.planId});pending.resolve({status:'disconnected'});assert.equal((await operation).status,'cancelled');assert(!f.calls.some(call=>call[0]==='start'));
});
test('cancel during starting invalidates its bridge epoch but never stops a daemon or job',async()=>{
 const f=fixture(),pending=defer();let began;const entered=new Promise(resolve=>{began=resolve;});f.worker.connect=(target)=>{f.calls.push(['start']);f.worker.bindingIntent++;f.worker.close();const epoch=f.worker.connectionEpoch;f.worker.connecting=pending.promise.then(()=>{if(epoch!==f.worker.connectionEpoch)throw Error('superseded');f.attach(target);}).finally(()=>{f.worker.connecting=null;});began();return f.worker.connecting;};const p=await f.api.plan(),operation=run(f,p);await entered;f.api.cancel({planId:p.planId});pending.resolve();assert.equal((await operation).status,'cancelled');assert.equal(f.worker.connection,null);assert(!f.calls.some(call=>call[1]==='/api/environments/adopt'));
});
test('a source switch during start detaches only its own late bridge, without publishing readiness',async()=>{
 const f=fixture(),pending=defer();let began;const entered=new Promise(resolve=>{began=resolve;});f.worker.connect=target=>{f.worker.bindingIntent++;f.worker.close();const epoch=f.worker.connectionEpoch;f.worker.connecting=pending.promise.then(()=>{if(epoch===f.worker.connectionEpoch)f.attach(target);}).finally(()=>{f.worker.connecting=null;});began();return f.worker.connecting;};const p=await f.api.plan(),operation=run(f,p);await entered;f.setSelection({taskId:'other',provider:'codex',threadId:'other'});pending.resolve();assert.equal((await operation).status,'superseded');assert.equal(f.worker.connection,null);assert(!f.calls.some(call=>call[0]==='connected'||call[1]==='/api/environments/adopt'));
});
test('cancel after verified connection retains the connection and stops late discovery adoption',async()=>{
 const f=fixture({bound:false,connected:true}),pending=defer(),request=f.worker.request;let entered;const seen=new Promise(resolve=>{entered=resolve;});f.worker.request=async(...args)=>{if(args[1].endsWith('discover')){entered();return pending.promise;}return request(...args);};const p=await f.api.plan({distribution:'Default'}),operation=run(f,p);await seen;assert.equal(f.api.cancel({planId:p.planId}).connection,'connected');pending.resolve({identity:'late',entries:[{id:'late-env',status:'discovered'}]});assert.equal((await operation).status,'cancelled');assert(f.worker.connection);assert(!f.calls.some(call=>call[0]==='detach'||call[1]==='/api/environments/adopt'));
});
test('duplicate request identity shares one confirmed attempt',async()=>{
 const f=fixture({connected:true}),p=await f.api.plan(),first=run(f,p),second=run(f,p);const [a,b]=await Promise.all([first,second]);assert.deepEqual(a,b);assert.equal(f.calls.filter(call=>call[0]==='connected').length,1);assert.equal(f.calls.filter(call=>call[1]==='/api/environments/discover').length,0);await assert.rejects(f.api.connect({planId:p.planId,requestId:'other',workerRoot:'/arbitrary'}));
});
test('source-scoped errors do not disclose raw process/config details',async()=>{
 const f=fixture();f.worker.readExisting=async()=>{throw Error('private-token private-host private-command');};const result=await run(f,await f.api.plan());assert.equal(result.error.code,'connection_failed');assert.equal(inspect(result).includes('private-'),false);assert.equal(JSON.stringify(result).includes('private-'),false);
});
test('guided connection remains a typed human IPC, never a generic worker/MCP route',()=>{
 for(const route of ['/api/compute/connection','/api/compute/connection/connect','/api/compute/connection/cancel'])assert.throws(()=>assertWorkerRoute('POST',route));
 for(const query of ['连接WSL','连接计算','connect compute','CONNECT RESOURCE','connect resources'])assert.equal(computeConnectionCommandMatches(query),query==='connect resources'?false:true);
 assert.equal(computeConnectionCommandMatches('delete task'),false);assert.equal(computeConnectionCommandMatches(null),false);
});


test('a sole different distro never replaces a missing last-verified source without explicit new intent',async()=>{
 const f=fixture({bound:false,names:['Other']});f.setLast({version:1,distribution:'Missing Original',root:'/saved/original',port:8999,checkedAt:123});const p=await f.api.plan();assert.equal(p.status,'blocked');assert.equal(p.error.code,'distribution_missing');assert.deepEqual(p.target,{distribution:'Missing Original',root:'/saved/original',port:8999});assert.equal((await run(f,p)).status,'blocked');assert.equal(f.calls.length,0);assert.equal(f.config.distribution,'Default');await assert.rejects(f.api.plan({distribution:'Other'}));const deliberate=await f.api.plan({newSource:true});assert.equal(deliberate.scope,'global');assert.equal(deliberate.target.distribution,'Other');assert.equal(deliberate.status,'review');assert.equal(f.config.distribution,'Default');assert.equal(f.calls.length,0);await assert.rejects(f.api.plan({newSource:false}));
});
for(const version of ['different','unconfirmed'])test('live '+version+' service stays in review and ordinary reuse never implicitly updates',async()=>{
 const f=fixture({connected:true,serviceVersion:version}),p=await f.api.plan();assert.equal(p.status,'review');assert.equal(p.mode,'version_review');assert.equal(p.connection,'connected');assert.equal(p.serviceVersion,version);assert.equal(p.canUpdate,true);const result=await run(f,p);assert.equal(result.mode,'reused');assert.equal(result.serviceVersion,version);assert(!f.calls.some(call=>['start','switch','detach'].includes(call[0])));
});
for(const version of ['different','unconfirmed'])test('explicit '+version+' update uses only the verified original target and reviewed bundled source',async()=>{
 const f=fixture({connected:true,serviceVersion:version}),p=await f.api.plan(),args={planId:p.planId,requestId:'update',update:true};const [first,duplicate]=await Promise.all([f.api.connect(args),f.api.connect(args)]);assert.deepEqual(first,duplicate);assert.equal(first.mode,'updated');assert.equal(first.serviceVersion,'current');assert.equal(first.connection,'connected');assert.equal(first.canUpdate,false);assert.equal(f.calls.filter(call=>call[0]==='start').length,1);assert.deepEqual(f.calls.find(call=>call[0]==='start').slice(1),[{distribution:'Saved Distro',workerRoot:'/original/service',workerPort:8888},'/bundled/worker']);assert.equal(f.calls.filter(call=>call[0]==='switch').length,1);assert(!f.calls.some(call=>['saveSettings','remember','bindSources'].includes(call[0])));await assert.rejects(f.api.connect({planId:p.planId,requestId:'update'}),/different action/);
});
test('an explicit update that cannot confirm current version stays connected but failed, with no automatic retry/discovery',async()=>{
 const f=fixture({connected:true,serviceVersion:'different',afterStartVersion:'unconfirmed'}),p=await f.api.plan(),result=await f.api.connect({planId:p.planId,requestId:'update',update:true});assert.equal(result.status,'failed');assert.equal(result.connection,'connected');assert.equal(result.serviceVersion,'unconfirmed');assert.equal(result.error.code,'update_unconfirmed');assert.equal(result.scientificValidation,'not_run');assert.equal(f.calls.filter(call=>call[0]==='start').length,1);assert(!f.calls.some(call=>call[1]==='/api/environments/discover'||call[1]==='/api/environments/adopt'));
});
test('an incompatible active-job update reports the guard and must reverify the original service before retry',async()=>{
 const f=fixture({connected:true,existing:true,serviceVersion:'different'}),connect=f.worker.connect;
 let blocked=true;
 f.worker.connect=(target,source)=>{
  if(!blocked)return connect(target,source);
  f.calls.push(['start',structuredClone(target),source]);f.worker.bindingIntent++;f.worker.close();
  return Promise.reject(Object.assign(Error('Private fixture command'),{stderr:'Traceback: private runtime path\nRuntimeError: job_format_requires_finished_tasks\n'}));
 };
 const plan=await f.api.plan({taskId:'flow'});
 const update={planId:plan.planId,requestId:'blocked-update',update:true};
 const rejected=await f.api.connect(update);
 assert.equal(rejected.status,'failed');assert.equal(rejected.error.code,'job_format_requires_finished_tasks');
 assert.doesNotMatch(JSON.stringify(rejected),/private fixture command|private runtime path/i);
 assert.equal(rejected.canUpdate,false);assert.equal(f.calls.filter(call=>call[0]==='start').length,1);
 assert.deepEqual(await f.api.connect(update),rejected);
 await assert.rejects(f.api.connect({...update,requestId:'premature-update'}),/must be verified/);
 assert.equal(f.calls.filter(call=>call[0]==='start').length,1);
 const original=await run(f,plan,'restore-original');
 assert.equal(original.mode,'reused');assert.equal(original.serviceVersion,'different');assert.equal(original.canUpdate,true);
 blocked=false;
 const result=await f.api.connect({...update,requestId:'confirmed-after-jobs-finished'});
 assert.equal(result.serviceVersion,'current');
 assert.deepEqual(f.calls.filter(call=>['restore','start'].includes(call[0])).map(([method,target])=>[method,target.distribution,target.workerRoot,target.workerPort]),[
  ['start','Saved Distro','/original/service',8888],['restore','Saved Distro','/original/service',8888],['start','Saved Distro','/original/service',8888],
 ]);
 assert(!f.calls.some(call=>['remember','saveSettings','bindSources'].includes(call[0])||/\/(?:submit|cancel|prepare|discover|adopt)$/.test(String(call[1]))));
});
test('explicit update requires a freshly verified same target and does not start a foreign or disconnected service',async()=>{
 const f=fixture({connected:true,serviceVersion:'different'}),p=await f.api.plan();f.worker.identity={distribution:'Other',root:'/foreign'};const result=await f.api.connect({planId:p.planId,requestId:'update',update:true});assert.equal(result.error.code,'update_target_unverified');assert(!f.calls.some(call=>['start','switch','detach'].includes(call[0])));const missing=fixture(),q=await missing.api.plan();await assert.rejects(missing.api.connect({planId:q.planId,requestId:'update',update:true}),/must be verified/);assert.equal(missing.calls.length,0);
});
for(const change of ['source','task','cancel'])test('late explicit update cannot publish or bind after '+change,async()=>{
 const f=fixture({connected:true,serviceVersion:'different'}),pending=defer();let began;const entered=new Promise(resolve=>{began=resolve;});f.worker.connect=target=>{f.calls.push(['start']);f.worker.bindingIntent++;f.worker.close();const epoch=f.worker.connectionEpoch;f.worker.connecting=pending.promise.then(()=>{if(epoch===f.worker.connectionEpoch)f.attach(target);}).finally(()=>{f.worker.connecting=null;});began();return f.worker.connecting;};const p=await f.api.plan(),operation=f.api.connect({planId:p.planId,requestId:'update',update:true});await entered;if(change==='source')f.setRuntime({path:'/other/bundle',id:'changed'});if(change==='task')f.setTask({...f.task,authoring:{workerBinding:{distribution:'Saved Distro',root:'/other',port:8888}}});if(change==='cancel')f.api.cancel({planId:p.planId});pending.resolve();const result=await operation;assert.equal(result.status,change==='cancel'?'cancelled':'superseded');assert.equal(f.worker.connection,null);assert(!f.calls.some(call=>call[0]==='connected'||call[1]==='/api/environments/adopt'));
});

const confirmLegacy=(f,p,port=9012)=>f.api.plan({taskId:'flow',legacyPort:{planId:p.planId,port}});
test('legacy blank port explicitly reviewed starts only fixed original source and persists verified task locator',async()=>{const f=fixture({legacy:true}),original=structuredClone(f.task),global=structuredClone(f.config),p=await f.api.plan();assert.equal(p.target.port,null);const reviewed=await confirmLegacy(f,p);assert.equal(reviewed.portSource,'human-confirmed');assert.equal(reviewed.target.root,'/original/service');assert.equal(reviewed.target.port,9012);assert(!f.calls.some(c=>c[0]==='start'));const value=await run(f,reviewed);assert.equal(value.connection,'connected');assert.equal(f.calls.find(c=>c[0]==='start')[1].workerPort,9012);assert(f.calls.findIndex(c=>c[0]==='probe')<f.calls.findIndex(c=>c[0]==='start'));assert.equal(f.getReceipt().port,9012);assert.deepEqual(f.task,original);assert.deepEqual(f.config,global);assert(!f.calls.some(c=>c[0]==='saveSettings'||c[0]==='remember'));f.setConfig({...global,workerPort:9999});f.setRuntime({path:'/newbundle',id:'newbundle'});f.worker.close();const reopened=await f.api.plan();assert.equal(reopened.target.port,9012);assert.equal(reopened.portSource,'verified');});
test('typed legacy confirmation rejects malformed/mixed/stale and present ports before invalidating the current plan',async()=>{const f=fixture({legacy:true}),p=await f.api.plan();for(const extra of [{legacyPort:{planId:p.planId,port:22}},{legacyPort:{planId:p.planId,port:'9012'}},{legacyPort:{planId:p.planId,port:9012,root:'/other'}},{legacyPort:{planId:p.planId,port:9012},distribution:'Default'},{legacyPort:{planId:'stale',port:9012}}]){await assert.rejects(f.api.plan({taskId:'flow',...extra}));assert.equal(f.api.status({planId:p.planId}).status,'blocked');}const known=fixture(),q=await known.api.plan();await assert.rejects(confirmLegacy(known,q));assert.equal(known.api.status({planId:q.planId}).status,'review');});
test('same-task lower port evidence avoids human input but conflicting or malformed saved evidence cannot be overridden',async()=>{for(const mode of ['same','wrong-root','conflict','invalid']){const f=fixture({legacy:true}),task=structuredClone(f.task);task.authoring={workerBinding:{distribution:'Saved Distro',root:mode==='wrong-root'?'/other':'/original/service',port:mode==='invalid'?0:9012}};if(mode==='conflict')task.workspace={workerBinding:{distribution:'Saved Distro',root:'/original/service',port:9013}};f.setTask(task);const p=await f.api.plan();if(mode==='same'){assert.equal(p.target.port,9012);assert(!p.needsLegacyPort);}else{assert.equal(p.status,'blocked');assert.equal(p.target?.port??null,null);if(mode!=='wrong-root')await assert.rejects(confirmLegacy(f,p));}}});
test('occupied, unknown or other-port original controller blocks legacy start and writes no receipt',async()=>{for(const status of ['occupied','same_root_controller','unknown']){const f=fixture({legacy:true});f.worker.readExisting=async()=>({status:'unknown'});/* fixed injected probe below */const originalConnect=f.worker.connect;f.worker.connect=()=>{throw Error('No install/bootstrap allowed');};// A fresh controller uses an inert preflight result; no WSL/daemon runs.
 const api=createComputeConnection({worker:f.worker,records:{read:()=>f.task},catalog:{get:()=>null,put:()=>{throw Error('No persistence');}},settings:()=>f.config,selection:()=>({taskId:'flow',provider:'codex',threadId:'thread'}),selectionEpoch:()=>1,source:()=>({path:'/bundle',id:'bundle'}),inventory:async()=>['Saved Distro'],probeStart:async()=>({status}),readStatus:async()=>({status:'unknown'})});const first=await api.plan(),reviewed=await api.plan({taskId:'flow',legacyPort:{planId:first.planId,port:9012}}),result=await api.connect({planId:reviewed.planId,requestId:'intent'});assert.equal(result.error.code,'legacy_port_conflict');assert.equal(f.getReceipt(),null);assert(!f.calls.some(c=>c[0]==='start'));f.worker.connect=originalConnect;}});
test('late health/source/project/receipt changes never publish a task port receipt',async()=>{for(const change of ['cancel','owner','source','project','policy','receipt','worker']){const f=fixture({legacy:true}),p=await confirmLegacy(f,await f.api.plan()),wait=defer();f.worker.restore=async(target)=>{f.attach(target);await wait.promise;return {status:'connected'};};const pending=run(f,p);await new Promise(r=>setImmediate(r));if(change==='cancel')f.api.cancel({planId:p.planId});if(change==='owner')f.setSelection({taskId:'other'});if(change==='source')f.setTask({...f.task,deployment:{workerBinding:{distribution:'Saved Distro',root:'/other'}}});if(change==='project')f.setTask({...f.task,projectId:'new-project'});if(change==='policy')f.setConfig({...f.config,sourceRoots:['changed-scope']});if(change==='receipt')f.setReceipt({version:1,scope:{bad:true}});if(change==='worker')f.worker.close();wait.resolve();const value=await pending;assert.notEqual(value.connection,'connected');assert.equal(f.calls.filter(c=>c[0]==='receipt').length,0);}});

test('legacy conflict exposes a fresh blank review and never starts a second original-root controller',async()=>{let writes=0;const f=fixture({legacy:true}),api=createComputeConnection({worker:f.worker,records:{read:()=>f.task},catalog:{get:()=>null,put:()=>writes++},settings:()=>f.config,selection:()=>({taskId:'flow',provider:'codex',threadId:'thread'}),selectionEpoch:()=>1,source:()=>({path:'/bundle',id:'bundle'}),inventory:async()=>['Saved Distro'],probeStart:async()=>({status:'same_root_controller'}),readStatus:async()=>({status:'unknown'})});const initial=await api.plan(),review=await api.plan({taskId:'flow',legacyPort:{planId:initial.planId,port:9012}}),result=await api.connect({planId:review.planId,requestId:'confirm'});assert.equal(result.target.port,null);assert(result.needsLegacyPort);const corrected=await api.plan({taskId:'flow',legacyPort:{planId:result.planId,port:9013}});assert.equal(corrected.target.port,9013);assert.equal(writes,0);assert(!f.calls.some(c=>c[0]==='start'));});
test('cancel while port confirmation inventory is pending invalidates it with no late locator',async()=>{const f=fixture({legacy:true});let pending=false;const wait=defer(),api=createComputeConnection({worker:f.worker,records:{read:()=>f.task},catalog:{get:()=>null,put:()=>{throw Error('No late write');}},settings:()=>f.config,selection:()=>({taskId:'flow',provider:'codex',threadId:'thread'}),selectionEpoch:()=>1,source:()=>({path:'/bundle',id:'bundle'}),inventory:async()=>pending?wait.promise:['Saved Distro']});const p=await api.plan();pending=true;const replan=api.plan({taskId:'flow',legacyPort:{planId:p.planId,port:9012}});api.cancel({planId:p.planId});wait.resolve(['Saved Distro']);assert.equal((await replan).status,'superseded');assert(!f.calls.some(c=>c[0]==='start'));});
test('legacy verified old implementation reuses locator without implicit update, explicit update retains same original port',async()=>{const f=fixture({legacy:true,existing:true,serviceVersion:'different'}),p=await confirmLegacy(f,await f.api.plan());const connected=await run(f,p);assert.equal(connected.connection,'connected');assert.equal(connected.serviceVersion,'different');assert(connected.canUpdate);assert(!f.calls.some(c=>c[0]==='start'));const updated=await f.api.connect({planId:p.planId,requestId:'explicit-update',update:true});assert.equal(updated.serviceVersion,'current');assert.equal(f.calls.find(c=>c[0]==='start')[1].workerPort,9012);assert.equal(f.getReceipt().port,9012);});

test('malformed or wrong original service identity never persists a human-confirmed port',async()=>{for(const kind of ['root','policy','runtime','url','port']){const f=fixture({legacy:true}),p=await confirmLegacy(f,await f.api.plan());f.worker.restore=async target=>{f.attach(target);if(kind==='root')f.worker.connection.health.root='/foreign';if(kind==='policy')f.worker.connection.health.execution_policy='other';if(kind==='runtime')f.worker.connection.health.runtime='relative';if(kind==='url')f.worker.connection.url='http://127.0.0.1:9999';if(kind==='port')f.worker.connectionTarget.port=9999;return {status:'connected'};};const result=await run(f,p);assert.equal(result.connection,'unknown');assert.equal(f.getReceipt(),null);assert(!f.calls.some(c=>c[0]==='start'));}});
test('cancelled readonly start preflight never reaches installer even after its late available result',async()=>{const f=fixture({legacy:true}),wait=defer();let entered=false,writes=0;const api=createComputeConnection({worker:f.worker,records:{read:()=>f.task},catalog:{get:()=>null,put:()=>writes++},settings:()=>f.config,selection:()=>({taskId:'flow',provider:'codex',threadId:'thread'}),selectionEpoch:()=>1,source:()=>({path:'/bundle',id:'bundle'}),inventory:async()=>['Saved Distro'],probeStart:async()=>{entered=true;return wait.promise;}});const p=await api.plan(),q=await api.plan({taskId:'flow',legacyPort:{planId:p.planId,port:9012}}),pending=api.connect({planId:q.planId,requestId:'confirmed'});await new Promise(r=>setImmediate(r));assert(entered);api.cancel({planId:q.planId});wait.resolve({status:'available'});await pending;assert.equal(writes,0);assert(!f.calls.some(c=>c[0]==='start'));});
test('port receipt ignores science parameter revision but binds original task source',async()=>{const f=fixture({legacy:true}),p=await confirmLegacy(f,await f.api.plan()),wait=defer();f.worker.restore=async target=>{f.attach(target);await wait.promise;return {status:'connected'};};const pending=run(f,p);await new Promise(r=>setImmediate(r));f.setTask({...f.task,parameterRevision:99,parameters:{temperature:310}});wait.resolve();assert.equal((await pending).connection,'connected');assert.equal(f.getReceipt().port,9012);assert.equal(f.task.parameters.temperature,310);});

test('verified human port supersedes stale lower-priority evidence consistently for reopen and passive restore',async()=>{const f=fixture({legacy:true});f.setTask({...f.task,authoring:{workerBinding:{distribution:'Saved Distro',root:'/original/service',port:8888}}});let receipt=null;const catalog={get:()=>receipt,put:(_kind,_id,value)=>{receipt=structuredClone(value);}},selection=()=>({taskId:'flow',provider:'codex',threadId:'thread'});f.worker.restore=async target=>{if(target.workerPort===8999){f.attach(target);return {status:'connected'};}return {status:'disconnected'};};const api=createComputeConnection({worker:f.worker,records:{read:()=>f.task},catalog,settings:()=>f.config,selection,selectionEpoch:()=>1,source:()=>({path:'/bundle',id:'bundle'}),inventory:async()=>['Saved Distro'],probeStart:async()=>({status:'occupied'}),readStatus:async(w,target)=>({status:w.matchesTarget(target())?'connected':'unknown',serviceVersion:'current'})});const old=await api.plan();assert.equal(old.target.port,8888);const conflict=await api.connect({planId:old.planId,requestId:'old-locator'});assert(conflict.needsLegacyPort);const reviewed=await api.plan({taskId:'flow',legacyPort:{planId:conflict.planId,port:8999}});assert.equal((await api.connect({planId:reviewed.planId,requestId:'new-locator'})).connection,'connected');assert.equal(receipt.port,8999);assert.equal((await api.plan()).target.port,8999);const {restoreTaskWorker}=await import("../../backend/main/compute/worker-restore.mjs");f.worker.close();let restoredPort;f.worker.restore=async target=>{restoredPort=target.workerPort;return {status:'connected'};};assert.equal((await restoreTaskWorker({worker:f.worker,records:{read:()=>f.task},catalog,settings:()=>f.config,selection},{taskId:'flow'})).status,'connected');assert.equal(restoredPort,8999);f.setTask({...f.task,workspace:{workerBinding:{distribution:'Saved Distro',root:'/original/service',port:7777}}});assert.equal((await api.plan()).error.code,'binding_missing');});

test('legacy locator verifies actual upstream after MCP proxy rewrites public connection URL',async()=>{const f=fixture({legacy:true}),p=await confirmLegacy(f,await f.api.plan());f.worker.restore=async target=>{f.attach(target);f.worker.upstream='http://127.0.0.1:'+target.workerPort;f.worker.connection.url='http://127.0.0.1:45000';return {status:'connected'};};assert.equal((await run(f,p)).connection,'connected');assert.equal(f.getReceipt().port,9012);assert.equal(f.worker.connection.url,'http://127.0.0.1:45000');assert.equal((await f.api.plan()).target.port,9012);const live=fixture({legacy:true,connected:true});live.worker.upstream='http://127.0.0.1:8767';live.worker.connection.url='http://127.0.0.1:45001';const q=await live.api.plan();assert.equal(q.target.port,8767);assert(!q.needsLegacyPort);assert.equal((await run(live,q)).connection,'connected');});


test('healthy saved-global can explicitly choose another source without settings silently overriding it',async()=>{
 const f=fixture({bound:false});f.setLast({version:1,distribution:'Saved Distro',root:'/saved',port:8999,checkedAt:123});f.setConfig({...f.config,workerRoot:'/edited-default'});const saved=await f.api.plan();assert.equal(saved.locked,true);assert.equal(saved.canChooseSource,true);assert.equal(saved.target.root,'/saved');assert.equal(f.calls.length,0);const chosen=await f.api.plan({newSource:true,distribution:'Default',advanced:{root:'/existing',port:9012},intent:'existing'});assert.equal(chosen.target.root,'/existing');assert.equal(chosen.intent,'existing');assert.equal(chosen.locked,false);assert.equal(f.calls.length,0);f.api.cancel({planId:chosen.planId});assert.equal(f.calls.length,0);
});
for(const existing of [true,false])test('preserved existing data '+(existing?'attaches':'hosts')+' without registrations or discovery, remains idempotent',async()=>{
 const f=fixture({bound:false,existing});const before=structuredClone(f.task),p=await f.api.plan({intent:'existing',distribution:'Default'});assert.equal(f.calls.length,0);const result=await run(f,p);assert.equal(result.status,'connected');assert.equal(result.discovery,'not_run');assert.equal(result.canUpdate,false);assert(f.calls.some(c=>c[0]==='dataRoot'));assert(!f.calls.some(c=>c[0]==='bindSources'||c[0]==='POST'));assert.deepEqual(f.task,before);const count=f.calls.length;await run(f,p);assert.equal(f.calls.length,count);await assert.rejects(f.api.connect({planId:p.planId,requestId:'update',update:true}));
});
test('missing or wrong existing data fails before switch, registration, install or settings persistence',async()=>{
 const f=fixture({bound:false,dataRootStatus:'unavailable'}),p=await f.api.plan({intent:'existing',distribution:'Default'});const r=await run(f,p);assert.equal(r.error.code,'existing_root_unavailable');assert.deepEqual(f.calls,[['dataRoot']]);
});

test('69271f66: existing service choices preserve data registrations and a missing or unproved database prevents a new process',()=>checkGenerated(async ({integer,pick,index})=>{
 const state=pick(['attach','host','missing','unverified-schema']),root=`/data-existing-${index}/worker`,port=integer(10_000,60_000);
 const f=fixture({bound:false,existing:state==='attach',dataRootStatus:state==='missing'?'unavailable':'available',
  dataRootSchemaStatus:['missing','unverified-schema'].includes(state)?'unavailable':'available'});
 const before=structuredClone(f.task),plan=await f.api.plan({distribution:'Default',intent:'existing',advanced:{root,port}});
 const result=await run(f,plan);
 assert.equal(result.target.root,root);assert.equal(result.target.port,port);
 assert(!f.calls.some(call=>['bindSources','POST'].includes(call[0])));
 assert.equal(f.calls.filter(call=>call[0]==='start').length,state==='host'?1:0);
 assert.deepEqual(f.task,before);
 if(['missing','unverified-schema'].includes(state)){
  assert.equal(result.error.code,'existing_root_unavailable');assert(!f.calls.some(call=>call[0]==='saveSettings'));
 }else{
  assert.equal(result.connection,'connected');assert.equal(result.discovery,'not_run');assert.equal(result.canUpdate,false);
 }
}));
test('existing data proof cannot continue after owner changes; omitted taskId cannot replace selected task',async()=>{
 const wait=defer(),f=fixture({bound:false,dataRootWait:wait.promise}),p=await f.api.plan({intent:'existing',distribution:'Default'}),pending=run(f,p);await new Promise(r=>setImmediate(r));f.setSelection({taskId:'flow',provider:'codex',threadId:'thread'});wait.resolve();await pending;assert.deepEqual(f.calls,[['dataRoot']]);await assert.rejects(f.api.plan({newSource:true,intent:'existing'}));await assert.rejects(f.api.plan({intent:'existing',distribution:'Default'}));await assert.rejects(f.api.plan({intent:'arbitrary'}));
});

test('saved preserved source retains its policy on reconnect, while original task policy stays task-owned',async()=>{
 const f=fixture({bound:false});f.setLast({version:1,distribution:'Saved Distro',root:'/saved',port:8999,intent:'existing',checkedAt:123});const p=await f.api.plan();assert.equal(p.intent,'existing');await run(f,p);assert(!f.calls.some(c=>c[0]==='bindSources'||c[0]==='POST'));f.setSelection({taskId:'flow',provider:'codex',threadId:'thread'});const original=await f.api.plan();assert.equal(original.scope,'task');assert.equal(original.intent,'standard');assert.equal(original.target.root,'/original/service');
});

for(const existing of [true,false])test('WAL-only persisted schema '+(existing?'does not block verified live attach':'fails before bootstrap'),async()=>{
 const f=fixture({bound:false,existing,dataRootSchemaStatus:'unavailable'}),p=await f.api.plan({intent:'existing',distribution:'Default'});const result=await run(f,p);assert.equal(result.status,existing?'connected':'failed');assert.equal(f.calls.filter(c=>c[0]==='dataRoot').length,existing?1:2);assert(!f.calls.some(c=>c[0]==='start'||c[0]==='bindSources'||c[0]==='POST'));if(!existing)assert.equal(result.error.code,'existing_root_unavailable');
});


test('explicit new standard global service retains source binding and environment discovery/adoption',async()=>{
 const f=fixture({bound:false}),p=await f.api.plan({distribution:'Default'});assert.equal(p.scope,'global');assert.equal(p.intent,'standard');assert.equal(f.calls.length,0);
 const result=await run(f,p);assert.equal(result.connection,'connected');assert.equal(result.mode,'started');
 assert.equal(f.calls.filter(c=>c[0]==='start').length,1);assert.equal(f.calls.filter(c=>c[0]==='bindSources').length,1);
 assert.deepEqual(f.calls.filter(c=>c[0]==='POST').map(c=>c[1]),['/api/environments/discover','/api/environments/adopt']);
 assert(f.calls.findIndex(c=>c[0]==='bindSources')>f.calls.findIndex(c=>c[0]==='start'));
});

for(const mode of ['reused','restored','started'])test('original task '+mode+' connection preserves registrations without discovery/adoption',async()=>{
 const f=fixture({connected:mode==='reused',existing:mode==='restored'}),before=structuredClone(f.task),p=await f.api.plan();
 const result=await run(f,p);assert.equal(result.connection,'connected');assert.equal(result.finished,true);assert.equal(result.discovery,'not_run');
 assert(!f.calls.some(c=>['/api/environments/discover','/api/environments/adopt'].includes(c[1])||c[0]==='bindSources'));
 assert.deepEqual(f.task,before);assert.equal(f.config.workerRoot,'/default/service');
});
for(const bound of [true,false])test('explicit same-source update skips discovery/adoption for '+(bound?'task':'global'),async()=>{
 const f=fixture({bound,connected:true,serviceVersion:'different'});if(!bound)f.setLast({version:1,distribution:'Default',root:'/default/service',port:8767,intent:'standard',checkedAt:123});const p=await f.api.plan();
 const result=await f.api.connect({planId:p.planId,requestId:'explicit-update',update:true});
 assert.equal(result.mode,'updated',JSON.stringify({result,calls:f.calls}));assert.equal(result.serviceVersion,'current');assert.equal(result.discovery,'not_run');assert.equal(result.finished,true);
 assert.equal(f.calls.filter(c=>c[0]==='start').length,1);
 assert(!f.calls.some(c=>['/api/environments/discover','/api/environments/adopt'].includes(c[1])||c[0]==='bindSources'));
});
