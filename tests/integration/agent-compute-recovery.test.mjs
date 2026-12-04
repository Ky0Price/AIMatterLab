import {taskWorkerTarget,validTransportPort,taskTransportScope,taskTransportReceipt} from "../../backend/main/compute/explicit-worker-binding.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {taskWorkerSource,taskWorkerSettings,sameWorkerBinding} from "../../contracts/compute/task-worker-binding.mjs";

import {deferred} from "../helpers/agent-hooks.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {createAgentResourceRouting} from '../../agent/sessions/resource-routing.mjs';
const source=fs.readFileSync(new URL("../../desktop/main.mjs",import.meta.url),'utf8'),parsed=ts.createSourceFile('main.mjs',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
let registration;const visit=node=>{if(ts.isExpressionStatement(node)&&ts.isCallExpression(node.expression)&&node.expression.expression.getText(parsed)==='handle'&&node.expression.arguments[0]?.text==='agent.connect')registration=node;node.forEachChild(visit);};visit(parsed);assert(registration);
function fixture(state={}){
 const handlers=new Map(),calls=[],binding={distribution:'Fixture',root:'/original',port:9012};let receipt=null,lastTarget,owner={taskId:'flow'};let revision=1,task={id:'flow',authoring:{workerBinding:binding}},status=state.connection?'connected':'disconnected',statusHook;
 const worker={...state,connect:async()=>{calls.push('worker.connect');throw Error('Repair must not bootstrap');}},agents={isBusy:()=>false,sessionIdentity:()=>null,disconnect:provider=>calls.push('agents.disconnect:'+provider),connect:async provider=>{calls.push('agent.connect:'+provider);return {connected:true};}},catalog={get:()=>receipt,put:(_kind,_id,value)=>value},workflowContext={revision:()=>revision,current:()=>owner,selectedOwner:()=>({...(owner||{}),revision})},taskRecords={read:()=>task};
 new Function('handle','providerId','assertIdleAgent','agents','worker','settings','catalog','bindSources','discoverCompute','scientificTools','emit','workflowContext','taskRecords','taskWorkerSource','taskWorkerSettings','readWorkerStatus','sameWorkerBinding','taskWorkerTarget','validTransportPort','taskTransportScope','taskTransportReceipt','resourceRouting','const agentConnectAttempts=new Map();\nconst subscriptionRuntime={envImport:{settings:()=>({defaults:null})}};\n'+registration.getText(parsed))((name,fn)=>handlers.set(name,fn),()=>{},()=>calls.push('assertIdle'),agents,worker,{distribution:'Global Other',workerRoot:'/global-other',workerPort:9999},catalog,async()=>calls.push('bindSources'),async()=>calls.push('discoverCompute'),async()=>({status:'blocked',count:0}),()=>calls.push('emit'),workflowContext,taskRecords,taskWorkerSource,taskWorkerSettings,async(_worker,target)=>{calls.push('worker.status');lastTarget=structuredClone(target());assert.equal(target().workerRoot,owner?.taskId?'/original':'/global-other');return statusHook?statusHook():{status};},sameWorkerBinding,taskWorkerTarget,validTransportPort,taskTransportScope,taskTransportReceipt,createAgentResourceRouting({resource:()=>null}));
 return {run:handlers.get('agent.connect'),calls,worker,setOwner:value=>{owner=value;},get target(){return lastTarget;},get task(){return task;},setTask:value=>{task=value;},setReceipt:value=>{receipt=value;},setStatus:value=>{status=value;},readLater:fn=>{statusHook=fn;},switch:()=>{revision++;},changeSource:()=>{task={...task,authoring:{workerBinding:{...binding,root:'/changed'}}};}};
}
for(const state of [{},{restoring:Promise.resolve(),connection:{}},{connecting:Promise.resolve(),connection:{}}])test('automatic account/thread recovery never starts/closes compute or reads partial attachment: '+Object.keys(state).join(','),{timeout:5000},async()=>{const f=fixture(state);const result=await f.run({provider:'codex'});assert.equal(result.connected,true);assert.deepEqual(f.calls,['agent.connect:codex','emit']);});
const verified=()=>fixture({connection:{health:{root:'/original'}},connectionEpoch:1,identity:{distribution:'Fixture',root:'/original'},connectionTarget:{port:9012}});
test('explicit user tool repair only repairs provider on the verified original source, without bootstrap', {timeout:5000},async()=>{const f=verified();await f.run({provider:'codex',repairTools:true});assert.deepEqual(f.calls,['worker.status','agents.disconnect:codex','agent.connect:codex','emit']);assert(!f.calls.includes('worker.connect'));assert(!f.calls.includes('discoverCompute'));});
for(const scenario of ['offline','wrong-binding','late-owner','late-source'])test('explicit repair refuses '+scenario+' without switching/starting compute or closing provider',{timeout:5000},async()=>{const f=verified();let pending;if(scenario==='offline')f.setStatus('disconnected');if(scenario==='wrong-binding')f.worker.identity={distribution:'Other',root:'/global-other'};if(scenario.startsWith('late-')){pending=deferred();f.readLater(()=>pending.promise);}const action=f.run({provider:'codex',repairTools:true});if(pending){if(scenario==='late-owner')f.switch();else f.changeSource();pending.resolve({status:'connected'});}await assert.rejects(action,/连接计算资源/);assert.deepEqual(f.calls,['worker.status']);});

test('tool repair legacy locator uses verified original port and never global settings; missing receipt requires guide',{timeout:5000},async()=>{const f=verified();f.setTask({id:'flow',provider:'codex',threadId:'thread',deployment:{workerBinding:{distribution:'Fixture',root:'/original'}}});await assert.rejects(f.run({provider:'codex',repairTools:true}),/端口/);assert.deepEqual(f.calls,[]);f.calls.length=0;f.setReceipt({version:1,scope:taskTransportScope(f.task),root:'/original',port:9012,runtime:'/oldbundle',executionPolicy:'desktop-review-v1',checkedAt:1});await f.run({provider:'codex',repairTools:true});assert(!f.calls.includes('worker.connect'));assert(f.calls.includes('agents.disconnect:codex'));});

test('4a4d9c2c: account repair uses the task receipt port and fails closed if the observed source differs',()=>checkGenerated(async ({integer,pick,index})=>{
 const provider=pick(['codex','kimi','qwen','deepseek','compatible']),port=integer(10_000,60_000);
 const f=verified();f.worker.connectionTarget.port=port;
 f.setTask({id:`flow-${index}`,provider,threadId:`thread-${index}`,deployment:{workerBinding:{distribution:'Fixture',root:'/original'}}});
 f.setReceipt({version:1,scope:taskTransportScope(f.task),root:'/original',port,runtime:'/original-bundle',executionPolicy:'desktop-review-v1',checkedAt:integer(1,1_000)});
 await f.run({provider,repairTools:true});
 assert.equal(f.target.workerPort,port);assert.equal(f.target.workerRoot,'/original');
 assert.deepEqual(f.calls,['worker.status',`agents.disconnect:${provider}`,`agent.connect:${provider}`,'emit']);
 f.calls.length=0;
 if(pick([true,false]))f.worker.connectionTarget.port=port+1;else f.worker.identity.root='/another';
 await assert.rejects(f.run({provider,repairTools:true}),/连接计算资源/);
 assert.deepEqual(f.calls,['worker.status']);
}));

test('tool repair uses stronger verified task locator over unique stale lower port and rejects changed evidence',{timeout:5000},async()=>{const f=verified();f.worker.connectionTarget.port=8999;f.setTask({id:'flow',provider:'codex',threadId:'thread',deployment:{workerBinding:{distribution:'Fixture',root:'/original'}},authoring:{workerBinding:{distribution:'Fixture',root:'/original',port:8888}}});f.setReceipt({version:1,scope:taskTransportScope(f.task),root:'/original',port:8999,runtime:'/old',executionPolicy:'desktop-review-v1',checkedAt:1});await f.run({provider:'codex',repairTools:true});assert.equal(f.target.workerPort,8999);assert(!f.calls.includes('worker.connect'));f.calls.length=0;f.task.authoring.workerBinding.port=8887;await assert.rejects(f.run({provider:'codex',repairTools:true}),/连接计算资源/);assert(!f.calls.includes('agents.disconnect:codex'));});

test('selected task without original worker source cannot read global health or repair provider',{timeout:5000},async()=>{const f=verified();f.setTask({id:'flow',provider:'codex',threadId:'thread',parameters:{temperature:310}});await assert.rejects(f.run({provider:'codex',repairTools:true}),/连接计算资源/);assert.deepEqual(f.calls,[]);assert.equal(f.target,undefined);});

test('no selected task preserves explicitly global provider-repair behavior without bootstrap',{timeout:5000},async()=>{const f=verified();f.setOwner(null);await f.run({provider:'codex',repairTools:true});assert.equal(f.target.workerRoot,'/global-other');assert.equal(f.target.workerPort,9999);assert(f.calls.includes('agents.disconnect:codex'));assert(!f.calls.includes('worker.connect'));});


for(const provider of ['codex','kimi','qwen','deepseek','compatible'])for(const bound of [false,true])test('healthy existing-service '+provider+' account recovery preserves registrations, task-bound='+bound,async()=>{
 const f=verified();if(!bound)f.setOwner(null);
 const original={connection:f.worker.connection,identity:structuredClone(f.worker.identity),task:structuredClone(f.task)};
 f.worker.request=async(method,path)=>{f.calls.push(method+':'+path);throw Error('Account connection must not register sources or discover/adopt environments');};
 const result=await f.run({provider});assert.equal(result.connected,true);
 assert.deepEqual(f.calls,['agent.connect:'+provider,'emit']);
 assert.equal(f.worker.connection,original.connection);assert.deepEqual(f.worker.identity,original.identity);assert.deepEqual(f.task,original.task);
 assert(!f.calls.some(call=>/bindSources|discoverCompute|POST|adopt|worker.connect|agents.close/.test(call)));
});
