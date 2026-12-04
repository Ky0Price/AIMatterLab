import test from 'node:test';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {CodexBridge} from "../../agent/providers/codex.mjs";
import {Catalog} from "../../backend/main/workspace/catalog.mjs";
import {assertWorkerRoute,assertRpc,linuxPath,quoteShell,sshAlias} from "../../contracts/transport-policy.mjs";

test('IPC rejects credential and arbitrary process APIs',()=>{
 assert.throws(()=>assertRpc('config/value/write'));
 assert.throws(()=>assertWorkerRoute('POST','http://evil.example/api/projects'));
 assert.throws(()=>assertWorkerRoute('POST','/mcp'));
 assertWorkerRoute('GET','/api/runs');
 assertWorkerRoute('POST','/api/run/submit');
});
test('Windows paths and SSH shell arguments remain literal',()=>{
 assert.equal(linuxPath('D:\\data\\hello.py'),'/mnt/d/data/hello.py');
 assert.throws(()=>sshAlias('-oProxyCommand=attack'));
 assert.throws(()=>sshAlias('a; touch file'));
 assert.equal(quoteShell("x'$(touch y)"),"'x'\\''$(touch y)'");
});
test('Codex results, errors, timeout and server requests are separate',async()=>{
 const bridge=new CodexBridge(),sent=[];
 bridge.process={stdin:{write:value=>sent.push(JSON.parse(value))}};
 const result=bridge.request('model/list');
 bridge.receive({id:sent[0].id,result:{data:[]}});
 assert.deepEqual(await result,{data:[]});
 const error=bridge.request('thread/start');
 bridge.receive({id:sent[1].id,error:{message:'denied'}});
 await assert.rejects(error,/denied/);
 const messages=[];bridge.on('event',m=>messages.push(m));
 bridge.receive({method:'item/commandExecution/requestApproval',id:'server-1',params:{threadId:'t'}});
 bridge.respond('server-1',{decision:'decline'});
 assert.equal(sent.at(-1).id,'server-1');
 assert.throws(()=>bridge.respond('server-1',{}),/resolved/);
 await assert.rejects(bridge.request('slow',{},10),/timed out/);
 assert.equal(messages.length,1);
});
test('disconnect rejects pending requests instead of reporting completion',async()=>{
 const bridge=new CodexBridge();
 bridge.process={stdin:{write:()=>{}}};
 const request=bridge.request('turn/start');
 bridge.fail(new Error('lost connection'));
 await assert.rejects(request,/lost connection/);
});
test('desktop SQLite catalog survives reopening',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-catalog-'));
 try{
  const one=new Catalog(root);one.put('thread','t1',{preview:'science'});one.db.close();
  const two=new Catalog(root);assert.equal(two.get('thread','t1').preview,'science');two.db.close();
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('Agent context settings are scoped and validated',async()=>{
 const {agentConfig,STUDIO_INSTRUCTIONS,AUTHORIZED_ITERATION_INSTRUCTIONS}=await import("../../agent/context/agent-settings.mjs");
 assert.deepEqual(agentConfig({contextWindow:131072,compactLimit:98304}),{
  'features.shell_tool':false,'features.unified_exec':false,model_context_window:131072,model_auto_compact_token_limit:98304});
 assert.throws(()=>agentConfig({contextWindow:8192,compactLimit:8192}));
 assert.throws(()=>agentConfig({contextWindow:'131072'}));
 assert.match(STUDIO_INSTRUCTIONS,/explicitly delegated/);
 assert.match(AUTHORIZED_ITERATION_INSTRUCTIONS,/current user-delegated goal/);
 assertWorkerRoute('POST','/api/run/revise');
 assertWorkerRoute('POST','/api/run/input');
});


test('Account-first connections rebind tools and coalesce concurrent starts without restarting live turns',async()=>{
 const bridge=new CodexBridge();let launches=0,kills=0,release;
 bridge.launch=async()=>{launches++;await new Promise(r=>release=r);bridge.process={stdin:{},kill:()=>kills++};return bridge.info={ready:true};};
 const account=bridge.start('fixture',null);release();await account;
 const worker={url:'http://127.0.0.1:1',tokens:{mcp:'private-test-token'}};
 const first=bridge.start('fixture',worker),second=bridge.start('fixture',worker);release();await Promise.all([first,second]);
 assert.equal(launches,2);assert.equal(kills,1);
 bridge.receive({method:'turn/started',params:{threadId:'t',turn:{id:'turn-1'}}});
 await assert.rejects(bridge.start('fixture',{...worker,url:'http://127.0.0.1:2'}),/Stop/);assert.equal(kills,1);
 bridge.receive({method:'turn/completed',params:{threadId:'t',turn:{id:'turn-1'}}});const changed=bridge.start('fixture',{...worker,url:'http://127.0.0.1:2'});release();await changed;assert.equal(launches,3);bridge.close();
});

test('6ae1ac0d: the same observed scientific tool endpoint coalesces reconnects and an active turn fences endpoint changes',()=>checkGenerated(async ({integer,index})=>{
 const bridge=new CodexBridge(),launches=[],killed=[];
 bridge.launch=async(executable,worker)=>{
  const session=launches.push({executable,url:worker?.url});
  await new Promise(setImmediate);
  bridge.process={stdin:{},kill:()=>killed.push(session)};
  return bridge.info={session};
 };
 const endpoint=port=>({url:`http://127.0.0.1:${port}`,tokens:{mcp:`isolated-${index}`}});
 const port=integer(10_000,60_000),first=endpoint(port),second=endpoint(port+1),threadId=`chat-${index}`;
 try{
  assert.equal((await bridge.start('fake',null)).session,1);
  const added=await Promise.all(Array.from({length:integer(2,10)},()=>bridge.start('fake',first)));
  assert.deepEqual(added.map(value=>value.session),Array(added.length).fill(2));
  assert.deepEqual(launches.map(row=>row.url),[undefined,first.url]);
  bridge.receive({method:'turn/started',params:{threadId,turn:{id:`turn-${index}`}}});
  await assert.rejects(bridge.start('fake',second),/Stop the current reply/);
  assert.deepEqual(killed,[1]);
  bridge.receive({method:'turn/completed',params:{threadId,turn:{id:`turn-${index}`}}});
  assert.equal((await bridge.start('fake',second)).session,3);
  assert.deepEqual(killed,[1,2]);
 }finally{bridge.close();}
}));
