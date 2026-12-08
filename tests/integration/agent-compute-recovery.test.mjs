import {taskTransportScope} from "../../backend/main/compute/explicit-worker-binding.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {taskWorkerSource,sameWorkerBinding} from "../../contracts/compute/task-worker-binding.mjs";

import {deferred} from "../helpers/agent-hooks.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {createAgentResourceRouting} from '../../agent/sessions/resource-routing.mjs';
const source=fs.readFileSync(new URL("../../desktop/main.mjs",import.meta.url),'utf8'),parsed=ts.createSourceFile('main.mjs',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
let registration;const visit=node=>{if(ts.isExpressionStatement(node)&&ts.isCallExpression(node.expression)&&node.expression.expression.getText(parsed)==='handle'&&node.expression.arguments[0]?.text==='agent.connect')registration=node;node.forEachChild(visit);};visit(parsed);assert(registration);
const binding={kind:'ssh',version:2,profileId:'owned-ssh',profileVersion:1,hostIdentity:{hostname:'fixture.invalid',uid:1000,machineId:'fixture'},root:'/original',runtime:'/original/runtime',runtimeId:'fixture-runtime'};
const health={root:binding.root,runtime:binding.runtime,hostIdentity:binding.hostIdentity,ssh_service:true};
function fixture(state={}){
 const handlers=new Map(),calls=[];
 let owner={taskId:'flow'},revision=1,task={id:'flow',authoring:{workerBinding:structuredClone(binding)}},status=state.connection?'connected':'disconnected',statusHook;
 const worker={...state,connect:async()=>assert.fail('Repair must not bootstrap')};
 const agents={isBusy:()=>false,sessionIdentity:()=>null,disconnect:provider=>calls.push('agents.disconnect:'+provider),connect:async provider=>{calls.push('agent.connect:'+provider);return {connected:true};}};
 const ports={installationVerifying:false,handle:(name,fn)=>handlers.set(name,fn),providerId:()=>{},agents,worker,settings:{distribution:'Historical local',workerRoot:'/retired',workerPort:9999},
  catalog:{put:(_kind,_key,value)=>value},scientificTools:async()=>({status:'blocked',count:0}),emit:()=>calls.push('emit'),
  workflowContext:{revision:()=>revision,current:()=>owner,selectedOwner:()=>({...(owner||{}),revision})},taskRecords:{read:()=>task},
  taskWorkerSource,taskTransportScope,sameWorkerBinding,readWorkerStatus:async()=>{calls.push('worker.status');return statusHook?statusHook():{status};},
  resourceRouting:createAgentResourceRouting({resource:()=>null})};
 new Function(...Object.keys(ports),'const agentConnectAttempts=new Map();\nconst subscriptionRuntime={envImport:{settings:()=>({defaults:null})}};\n'+registration.getText(parsed))(...Object.values(ports));
 return {run:handlers.get('agent.connect'),calls,worker,setOwner:value=>{owner=value;},get task(){return task;},setTask:value=>{task=value;},setStatus:value=>{status=value;},readLater:fn=>{statusHook=fn;},switch:()=>{revision++;},changeSource:()=>{task={...task,authoring:{workerBinding:{...binding,root:'/changed'}}};}};
}
for(const state of [{},{restoring:Promise.resolve(),connection:{}},{connecting:Promise.resolve(),connection:{}}])test('automatic account/thread recovery never starts/closes compute or reads partial attachment: '+Object.keys(state).join(','),{timeout:5000},async()=>{const f=fixture(state);const result=await f.run({provider:'codex'});assert.equal(result.connected,true);assert.deepEqual(f.calls,['agent.connect:codex','emit']);});
const verified=()=>fixture({connection:{health:structuredClone(health)},connectionEpoch:1,identity:structuredClone(binding)});
test('explicit user tool repair only repairs provider on the verified original source, without bootstrap', {timeout:5000},async()=>{const f=verified();await f.run({provider:'codex',repairTools:true});assert.deepEqual(f.calls,['worker.status','agents.disconnect:codex','agent.connect:codex','emit']);assert(!f.calls.includes('worker.connect'));assert(!f.calls.includes('discoverCompute'));});
for(const scenario of ['offline','wrong-binding','late-owner','late-source'])test('explicit repair refuses '+scenario+' without switching/starting compute or closing provider',{timeout:5000},async()=>{const f=verified();let pending;if(scenario==='offline')f.setStatus('disconnected');if(scenario==='wrong-binding')f.worker.identity.profileVersion++;if(scenario.startsWith('late-')){pending=deferred();f.readLater(()=>pending.promise);}const action=f.run({provider:'codex',repairTools:true});if(pending){if(scenario==='late-owner')f.switch();else f.changeSource();pending.resolve({status:'connected'});}await assert.rejects(action,/连接计算资源/);assert.deepEqual(f.calls,['worker.status']);});

for(const port of [undefined,9012])test('historical local binding remains unchanged and cannot authorize provider repair, port='+port,async()=>{
 const f=verified(),task={id:'flow',deployment:{workerBinding:{distribution:'Fixture',root:'/original',...port===undefined?{}:{port}}}};
 f.setTask(task);const before=structuredClone(task);
 await assert.rejects(f.run({provider:'codex',repairTools:true}),/连接计算资源/);
 assert.deepEqual(f.calls,[]);assert.deepEqual(f.task,before);
});

test('4a4d9c2c: repair observes the exact SSH binding and never changes providers on a mismatched source',()=>checkGenerated(async ({integer,pick,index})=>{
 const provider=pick(['codex','kimi','qwen','deepseek','compatible']),profileVersion=integer(1,60);
 const f=verified();f.worker.identity.profileVersion=profileVersion;
 f.setTask({id:`flow-${index}`,provider,threadId:`thread-${index}`,deployment:{workerBinding:{...binding,profileVersion}}});
 await f.run({provider,repairTools:true});
 assert.deepEqual(f.calls,['worker.status',`agents.disconnect:${provider}`,`agent.connect:${provider}`,'emit']);
 f.calls.length=0;
 if(pick([true,false]))f.worker.identity.profileVersion++;else f.worker.identity.root='/another';
 await assert.rejects(f.run({provider,repairTools:true}),/连接计算资源/);
 assert.deepEqual(f.calls,['worker.status']);
}));

test('selected task without original service cannot read global health or repair provider',async()=>{
 const f=verified();f.setTask({id:'flow',parameters:{temperature:310}});
 await assert.rejects(f.run({provider:'codex',repairTools:true}),/连接计算资源/);assert.deepEqual(f.calls,[]);
});

test('without a selected task, explicit provider repair observes the attached SSH without starting compute',async()=>{
 const f=verified(),original=f.worker.connection;f.setOwner(null);
 await f.run({provider:'codex',repairTools:true});
 assert.equal(f.worker.connection,original);assert.deepEqual(f.calls,['worker.status','agents.disconnect:codex','agent.connect:codex','emit']);
 f.calls.length=0;f.worker.identity={distribution:'Historical local',root:binding.root};
 await assert.rejects(f.run({provider:'codex',repairTools:true}),/连接计算资源/);assert.deepEqual(f.calls,[]);
});

for(const provider of ['codex','kimi','qwen','deepseek','compatible'])for(const bound of [false,true])test('healthy existing-service '+provider+' account recovery preserves registrations, task-bound='+bound,async()=>{
 const f=verified();if(!bound)f.setOwner(null);
 const original={connection:f.worker.connection,identity:structuredClone(f.worker.identity),task:structuredClone(f.task)};
 f.worker.request=async(method,path)=>{f.calls.push(method+':'+path);throw Error('Account connection must not register sources or discover/adopt environments');};
 const result=await f.run({provider});assert.equal(result.connected,true);
 assert.deepEqual(f.calls,['agent.connect:'+provider,'emit']);
 assert.equal(f.worker.connection,original.connection);assert.deepEqual(f.worker.identity,original.identity);assert.deepEqual(f.task,original.task);
 assert(!f.calls.some(call=>/bindSources|discoverCompute|POST|adopt|worker.connect|agents.close/.test(call)));
});
