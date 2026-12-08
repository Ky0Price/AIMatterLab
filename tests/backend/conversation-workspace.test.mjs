import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {downloadClusterFile} from '../../backend/main/compute/cluster-file-download.mjs';
import {createConversationWorkspace} from '../../backend/main/workspace/conversation-workspace.mjs';
import {restoreConversationWorker} from '../../backend/main/compute/worker-restore.mjs';
import {assertWorkerRoute,assertRendererWorkerRoute} from '../../contracts/transport-policy.mjs';
import {conversationInputRoot} from '../../backend/main/workspace/conversation-input-root.mjs';

test('manual workspace and native draft use the original chat and worker across reopen',async()=>{
 const scope={provider:'codex',threadId:'one',projectId:null};
 const current={context:scope,revision:1};
 const data=new Map(),catalog={put:(k,id,v)=>data.set(k+id,v),get:(k,id)=>data.get(k+id)};
 const records={conversation:()=>scope,bound:()=>null,deleted:()=>false};
 const binding={kind:'ssh',version:3,connectionId:'original-login',profileId:'saved-host',profileVersion:1,hostIdentity:{hostname:'fixture',uid:1000,machineId:'machine-one'},root:'/worker',runtime:'/runtime',runtimeId:'runtime-one'};
 const health={root:binding.root,runtime:binding.runtime,runtimeId:binding.runtimeId,hostIdentity:binding.hostIdentity,ssh_service:true,name:'gpu-sampling-studio'};
 const settings=()=>({}),calls=[];
 const worker={identity:binding,connection:{health,transport:'ssh-connection'},connectionTarget:{kind:'ssh',version:3,connectionId:binding.connectionId},connectionEpoch:1,
  async request(method,route,args){
   calls.push({method,route,args});
   if(route==='/api/health')return health;
   if(route==='/api/authoring/context')return {project:{id:'draft-'+args.workspace_id,authoring_only:true,authoring_task_id:args.workspace_id,
    policy:{engines:[],clusters:[],input_roots:[conversationInputRoot(scope,binding.root)]}}};
   if(route==='/api/environments')return [{id:'env'}];
   if(route==='/api/projects')return structuredClone(args);
   if(route==='/api/runs/prepare')return {id:'original-draft',...args.spec};
   assert.fail(route);
  }};
 const files=createConversationWorkspace({catalog,records,worker,getSettings:settings,selected:()=>structuredClone(current)});
 const ref={conversationId:'codex:one'},first=await files.ensure(ref);
 assert.equal(first.project.authoring_only,true);
 assert.deepEqual(first,await files.ensure(ref));
 const spec={engine:'installation.check',environment_id:'env',gpu:0,max_seconds:10,inputs:{'check.py':'check.py'},idempotency_key:'request'};
 await assert.rejects(files.prepare({...ref,spec:{...spec,project_id:'other-project'}}),/执行范围/);
 const run=await files.prepare({...ref,spec});
 assert.match(run.project_id,/^workflow-scope-/);
 assert.equal(run.inputs['check.py'],conversationInputRoot(scope,binding.root)+'/check.py');
 assert(!calls.some(entry=>entry.route.endsWith('/submit')));
 worker.restore=async()=>assert.fail('Reopening must not start or replace a service');
 const previous=calls.length,seen=await restoreConversationWorker({records,catalog,worker,settings,selection:()=>scope},ref);
 assert.equal(seen.status,'connected');assert.equal(seen.connectionId,binding.connectionId);assert.equal(seen.sourceKind,'ssh');
 assert.deepEqual(calls.slice(previous).map(({method,route})=>[method,route]),[['GET','/api/health']]);
 scope.threadId='two';
 await assert.rejects(files.ensure(ref),/所属的会话/);
 assert.equal((await restoreConversationWorker({records,catalog,worker,settings,selection:()=>scope},{conversationId:'codex:two'})).reason,'conversation_service_unbound');
});

test('deployment scope records are available through the privileged worker channel only',()=>{
 for(const route of ['/api/desktop/deployment-scope/read','/api/desktop/cluster-files/browse','/api/desktop/cluster-files/skill']){
  assert.doesNotThrow(()=>assertWorkerRoute('POST',route));
  assert.throws(()=>assertRendererWorkerRoute('POST',route),/main-owned/);
 }
});

test('a conversation download publishes the checked file and drops data from a changed source',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'cluster-download-')),file=path.join(root,'sample.xyz');
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const digest=createHash('sha256').update('abcdef').digest('hex');
 const ref={relative:'sample.xyz',expected_sha256:digest};
 const read=async offset=>({base64:Buffer.from(offset?'def':'abc').toString('base64'),size:6,sha256:digest,offset:offset+3});
 const choose=async()=>({filePath:file,canceled:false});
 assert.equal((await downloadClusterFile(ref,read,choose,()=>{})).bytes,6);
 assert.equal(await fs.readFile(file,'utf8'),'abcdef');
 let changed=false;
 await assert.rejects(downloadClusterFile(ref,async offset=>{if(offset)changed=true;return read(offset);},choose,()=>{
  if(changed)throw Error('source changed');
 }),/source changed/);
 assert.deepEqual(await fs.readdir(root),['sample.xyz']);assert.equal(await fs.readFile(file,'utf8'),'abcdef');
});
