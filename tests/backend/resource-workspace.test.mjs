import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {createResourceWorkspace} from '../../backend/main/workspace/resource-workspace.mjs';
import {hostedWorkspace} from '../../backend/main/compute/managed-ssh-hosting.mjs';
import {resourceFingerprint} from '../../backend/main/compute/managed-compute-aliases.mjs';
import {assertWorkerRoute,assertRendererWorkerRoute} from '../../contracts/transport-policy.mjs';
import {classifyWorkspaceCommand,createWorkspaceTerminalAuthorization} from '../../backend/main/compute/workspace-terminal-authorization.mjs';
import {developerComputeAccess} from '../../backend/main/compute/developer-compute-access.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const ref={connectionId:'connection',profileId:'profile',profileVersion:1};
const host={hostname:'login1',uid:1000,machineId:'machine'};
const scope={provider:'codex',threadId:'conversation',checkCurrent:()=>true};
const realDate=new Date(2026,10,20,23,59).getTime();

test('developer workspace commands keep outside writes behind a human decision and stop after revocation',async()=>{
 const workspaceId='a'.repeat(64),calls=[];
 let chosen=workspaceId,review;
 const developer=developerComputeAccess({workspaceId:()=>chosen,userTurn:()=>true});
 const workspace={forTerminal:()=>({workspaceId,root:'/work',path:'/work/day/task-1',identity:{...host,account:'user1'}})};
 const controller=createWorkspaceTerminalAuthorization({workspace,developerCompute:developer,current:()=>scope,emit:()=>review?.(),
  connections:{async runWorkspaceCommand(value,guard){
   guard();calls.push(value.mode);
   if(value.mode==='confined')return {status:'result',code:0,output:'ok',confinement:'landlock'};
   if(value.mode==='job_preview')return {status:'result',code:0,output:'/work/day/task-1/test.sh\n'+'b'.repeat(64)+'\n#!/bin/sh\n#SBATCH --time=1\necho fixture'};
   if(value.mode==='job')return {status:'result',code:0,output:'101'};
   assert.fail('Unexpected dispatch');
  }}});
 let seq=0;
 const batch=async command=>{
  const send=data=>controller.input({scope,ref,sessionId:'session',ownerEpoch:1,input:{requestId:String(++seq),data},assertCurrent(){}});
  await send(command);return send('\r');
 };
 assert.equal((await batch('rm result.tmp')).confinement,'landlock');
 assert.equal((await batch('sbatch test.sh')).job_id,'101');
 const prompted=new Promise(resolve=>{review=resolve;});
 const outside=batch('mkdir /other/tmp');await prompted;
 const approval=controller.pending({});assert.equal(approval.reason,'outside_workspace');
 chosen=null;developer.changed(workspaceId,null);
 controller.revalidatePending();
 assert.equal(controller.pending({}),null);
 assert.throws(()=>controller.decide({approvalId:approval.approvalId,decision:'approve'}),/changed/);
 assert.equal((await outside).execution_status,'denied');
 assert.deepEqual(calls,['confined','job_preview','job']);
});

test('automatic approval replaces an exact workspace file but reviews destructive commands and independent jobs',async()=>{
 const files={root:'/work',path:'/work',workspaceId:'workspace',identity:{...host,account:'user1'}};
 const calls=[];
 let opened;
 const controller=createWorkspaceTerminalAuthorization({workspace:{forTerminal:()=>files},current:()=>scope,
  developerCompute:{approvalMode:()=> 'auto',revision:()=>0},emit:()=>opened?.(),
  connections:{async runWorkspaceCommand(value,guard){
   guard();calls.push([value.mode,value.args]);
   if(value.mode==='write')return {status:'destructive',code:1,output:'/work/draft*\n'};
   if(value.mode==='confined_overwrite')return {status:'result',code:0,output:'',confinement:'landlock'};
   if(value.mode==='job_preview')return {status:'result',code:0,output:'/work/job.sh\n'+'b'.repeat(64)+'\n#!/bin/sh\necho fixture'};
   assert.fail('Unexpected dispatch');
  }}});
 const run=(requestId,command)=>controller.execute({scope,ref:{...ref,resourceId:'remote'},leaseId:'lease',requestId,command,assertCurrent(){}});
 const content="value with 'quotes' and $variable";
 assert.equal((await run('write',"cat > 'draft*' <<'EOF'\n"+content+'\nEOF')).confinement,'landlock');
 assert.equal(controller.pending({}),null);
 assert.deepEqual(calls,[['write',['draft*',content+'\n']],['confined_overwrite',['/work/draft*','write',content+'\n']]]);

 for(const [requestId,command,reason] of [['remove','rm draft','destructive'],['submit','sbatch job.sh','independent_job']]){
  const shown=new Promise(resolve=>{opened=resolve;});
  const pending=run(requestId,command);
  await shown;
  const card=controller.pending({});
  assert.equal(card.reason,reason);
  controller.decide({approvalId:card.approvalId,decision:'deny'});
  assert.equal((await pending).execution_status,'denied');
 }
 assert.deepEqual(calls.map(([mode])=>mode),['write','confined_overwrite','job_preview']);
});

test('fab486ad: SSH write reservations clear only with proof of no dispatch and retain ambiguous receipts across reopen',async t=>{
 const parent=tmpdir(),root=mkdtempSync(join(parent,'aimlab-ssh-receipt-'));
 const catalog=new Catalog(root),reader=new Catalog(root),guard=()=>{},files={root:'/work',path:'/work',workspaceId:'workspace',identity:{...host,account:'user1'}};
 t.after(()=>{reader.db.close();catalog.db.close();rmSync(root,{recursive:true,force:true});});
 await checkGenerated(async ({index,pick,string})=>{
  const owner={...scope,threadId:`receipt-${index}`},leaseId=`lease-${index}`,requestId=`request-${index}`;
  const command=`mkdir result-${string('abcdef')}`;
  const refusal=pick(['verified-refusal','not-started','workspace-changed']);
  const ambiguous=pick([{}, {operationDispatched:true}]);
  const rows=()=>catalog.list('ssh-command-receipt');
  const before=rows();
  let calls=0;
  const open=(store,runWorkspaceCommand)=>createWorkspaceTerminalAuthorization({workspace:{forTerminal:()=>files},
   current:()=>owner,catalog:store,connections:{runWorkspaceCommand}});
  const controller=open(catalog,async()=>{
   calls++;
   if(calls>1)throw Object.assign(Error('ssh_control_timeout'),ambiguous);
   if(refusal==='workspace-changed')return {status:'changed',code:1,output:''};
   throw Object.assign(Error('ssh_control_timeout'),refusal==='verified-refusal'?{operationDispatched:false}:{operationNotStarted:true});
  });
  const execute=commands=>commands.execute({scope:owner,ref:{...ref,resourceId:'remote'},leaseId,requestId,command,assertCurrent:guard});
  await assert.rejects(execute(controller),/ssh_control_timeout|ssh_workspace_changed/);
  assert.deepEqual(rows(),before,'proved pre-dispatch rejection must release the stored reservation');
  await assert.rejects(execute(controller),{operationDispatched:true});
  assert.equal(rows().length,before.length+1);
  const reopened=open(reader,async()=>assert.fail('unconfirmed command was replayed'));
  assert.equal((await execute(reopened)).execution_status,'unconfirmed');
  assert.equal(calls,2);
 });
});

test('an automatic overwrite or submission cannot dispatch after the human turn ends',async()=>{
 const files={root:'/work',path:'/work',workspaceId:'workspace',identity:{...host,account:'user1'}};
 for(const [mode,command,probe] of [['auto',"cat > draft <<'EOF'\nnew\nEOF",'write'],['full','sbatch job.sh','job_preview']]){
  let live=true;
  const controller=createWorkspaceTerminalAuthorization({workspace:{forTerminal:()=>files},current:()=>scope,
   developerCompute:{approvalMode:()=>live?mode:'manual',revision:()=>0},
   connections:{async runWorkspaceCommand(value){
    assert.equal(value.mode,probe);
    live=false;
    return probe==='write'?{status:'destructive',code:1,output:'/work/draft\n'}:
     {status:'result',code:0,output:'/work/job.sh\n'+'b'.repeat(64)+'\n#!/bin/sh\necho fixture'};
   }}});
  await assert.rejects(controller.execute({scope,ref:{...ref,resourceId:'remote'},leaseId:'lease',requestId:'request',command,assertCurrent(){}}),error=>error.message==='ssh_terminal_approval_changed'&&error.operationNotStarted===true);
 }
});

test('remote workspace registration and allocation use the typed desktop channel',()=>{
 for(const operation of ['register','session','allocate']){
  const route='/api/resource-workspace/'+operation;
  assert.doesNotThrow(()=>assertWorkerRoute('POST',route));
  assert.throws(()=>assertRendererWorkerRoute('POST',route),/typed resource workspace/);
 }
});

function fixture({probe=(_value,run)=>run(),registration}={}){
 const rows=new Map(), calls=[], profile={kind:'ssh',id:ref.profileId,version:ref.profileVersion,name:'Cluster',host:'cluster.example',username:'user1',port:22};
 let identity={...host,account:'user1'}, current={provider:scope.provider,threadId:scope.threadId}, epoch=0, date=realDate, online=true;
 const ready=new Set();
 const catalog={get:(kind,id)=>rows.get(kind+':'+id),put:(kind,id,value)=>rows.set(kind+':'+id,value),list:kind=>[...rows].filter(([key])=>key.startsWith(kind+':')).map(([key,value])=>({id:key.slice(kind.length+1),...value}))};
 const worker={identity:{kind:'ssh',profileId:ref.profileId,hostIdentity:host},connection:{}, async request(method,route,args){
  calls.push({method,route,args});
  if(!online)throw Error('offline');
  if(route.endsWith('/register'))return {id:args.workspace_id,...args};
  if(route.endsWith('/allocate')){
   const saved=catalog.get('resource-workspace-registration',args.workspace_id);
   worker.receipt={...args,root:saved.root,path:saved.root+'/workfile/'+args.date+'/task-1',task_number:1,checked_at:realDate};
  }
  return worker.receipt;
 }};
 const workspace=createResourceWorkspace({catalog,profiles:{read:({version})=>({...profile,version:version??profile.version})},connections:{async workspace(value,guard){
  calls.push(value);
  return probe(value,()=>{
   guard();
   const root=value.directory||'/home/user1/AIMatterLab';
   if(value.mode==='confirm'){
    assert.deepEqual(value.expected,identity);
    ready.add(root);
   }
   return {root,identity:{...identity},home:'/home/user1',ready:ready.has(root)};
  });
 }},worker,resource:{capture:()=>epoch,assertCurrent:value=>{if(epoch!==value)throw Error('selection changed');},peek:()=>ref},current:()=>current,registration,now:()=>date});
 return {workspace,catalog,calls,profile,changeOwner:()=>epoch++,changeAccount:()=>{identity={...identity,account:'user2'};},tomorrow:()=>date+=120000,offline:()=>{online=false;},online:()=>{online=true;}};
}

test('329c9ee0: an ambiguous SSH workspace confirmation rechecks the exact root before retrying and shares its receipt',()=>checkGenerated(async ({pick,integer,index})=>{
 const completed=pick([true,false]);
 const code=pick(['ssh_workspace_timeout','ssh_workspace_unconfirmed','ssh_control_timeout','ssh_control_unavailable']);
 const directory='/home/user1/workspace-'+index+'-'+integer(1,900);
 let attempts=0;
 const f=fixture({probe(value,run){
  if(value.mode==='confirm'&&++attempts===1){
   if(completed)run();
   throw Error(code);
  }
  return run();
 }});
 const preview=await f.workspace.preview({...ref,directory}),request={...ref,confirmationId:preview.confirmationId};
 const read=()=>f.workspace.read({profileId:ref.profileId,profileVersion:ref.profileVersion});
 await assert.rejects(f.workspace.confirm(request),{message:code});
 assert.equal(read().status,'unconfigured');
 const [one,two]=await Promise.all([f.workspace.confirm(request),f.workspace.confirm(request)]);
 assert.equal(one.status,'confirmed');
 assert.deepEqual(two,one);
 assert.deepEqual(await f.workspace.confirm(request),one);
 assert.deepEqual(f.calls.map(({mode,directory})=>[mode,directory]),[
  ['preview',directory],['confirm',directory],['preview',directory],...completed?[]:[['confirm',directory]]
 ]);
 assert.equal(read().workspaceId,one.workspaceId);
}));

test('legacy SSH source recovery distinguishes the unique original workspace from an ambiguous host',async()=>{
 const f=fixture(), preview=await f.workspace.preview(ref);
 const first=await f.workspace.confirm({...ref,confirmationId:preview.confirmationId});
 const sourceId='a'.repeat(64), input={...ref,hostIdentity:host,sourceId};
 assert.equal(f.workspace.resolveHistoricalWorkspace(input).workspaceId,first.workspaceId);
 const changed=await f.workspace.preview({...ref,directory:'/elsewhere'});
 await f.workspace.confirm({...ref,confirmationId:changed.confirmationId});
 assert.equal(f.workspace.resolveHistoricalWorkspace(input),null);
 const saved=f.catalog.get('resource-workspace-registration',first.workspaceId);
 f.catalog.put('managed-ssh-hosting',ref.profileId,{...ref,targetFingerprint:resourceFingerprint(f.profile),workspace:hostedWorkspace(saved),leases:{owner:{service:{sourceId}}}});
 assert.equal(f.workspace.resolveHistoricalWorkspace(input).workspaceId,first.workspaceId);
 assert.equal(f.workspace.resolveHistoricalWorkspace({...input,sourceId:'b'.repeat(64)}),null);
 assert.equal(f.workspace.resolveHistoricalWorkspace({...input,hostIdentity:{...host,uid:1}}),null);
});

test('historical workspace lookup retains the exact local profile for a confirmed shared service',async()=>{
 const service={status:'existing',namespace:'workspace-owned-by-another-desktop',root:'/remote/existing/service',port:23456,runtimeId:'a'.repeat(20)};
 const f=fixture({probe:async(_value,run)=>({...await run(),service})});
 const preview=await f.workspace.preview(ref);
 const confirmed=await f.workspace.confirm({...ref,confirmationId:preview.confirmationId});
 const reference={...ref,hostIdentity:host,resourceId:confirmed.resourceId,sourceId:'a'.repeat(64)};
 const original=f.workspace.resolveHistoricalWorkspace(reference);
 assert.equal(original.workspaceId,confirmed.workspaceId);
 assert.equal(original.profileId,ref.profileId);
 assert.equal(original.serviceNamespace,service.namespace);
 assert.equal(f.workspace.resolveHistoricalWorkspace({...reference,hostIdentity:{...host,uid:1}}),null);
});

test('confirmed workspace is the only handoff path; cancellation, account change and selection change fence it',async()=>{
 const f=fixture();
 await assert.rejects(()=>f.workspace.assertHandoff(ref),/confirmation_required/);
 const preview=await f.workspace.preview(ref);
 assert.equal(preview.status,'confirmation_required');
 assert.deepEqual(preview.directories,['/home/user1/AIMatterLab/workfile','/home/user1/AIMatterLab/software']);
 assert.deepEqual(f.workspace.cancel({...ref,confirmationId:preview.confirmationId}),{cancelled:true});
 await assert.rejects(()=>f.workspace.confirm({...ref,confirmationId:preview.confirmationId}),/changed/);
 assert.equal(f.calls.filter(row=>row.mode==='confirm').length,0);
 const current=await f.workspace.preview({...ref,directory:'/projects/team/user1'});
 await f.workspace.confirm({...ref,confirmationId:current.confirmationId});
 const saved=await f.workspace.assertHandoff(ref);
 assert.equal(saved.root,'/projects/team/user1');
 assert.equal((await f.workspace.preview(ref)).status,'confirmed');
 f.changeAccount();
 const changed=await f.workspace.preview(ref);
 assert.equal(changed.status,'confirmation_required');
 assert.equal(changed.account,'user2');
 f.changeOwner();
 await assert.rejects(()=>f.workspace.confirm({...ref,confirmationId:changed.confirmationId}),/selection changed/);
});

test('authenticated workspace preview and service handoff preserve discovery uncertainty without picking a candidate',async()=>{
 let service={status:'unknown',reason:'receipt_unverified'};
 const f=fixture({probe:async(_value,run)=>({...await run(),service})});
 const preview=await f.workspace.preview(ref);
 assert.equal(preview.serviceDiscovery,'unknown');
 assert.equal(preview.serviceDiscoveryReason,'receipt_unverified');
 assert.equal(preview.existingServiceRoot,undefined);
 assert.deepEqual((await f.workspace.forService(ref,()=>{})).serviceObservation,service);
 service={status:'ambiguous'};
 const reviewed=await f.workspace.preview(ref);
 assert.equal(reviewed.serviceDiscovery,'ambiguous');
 assert.equal(reviewed.serviceDiscoveryReason,undefined);
 assert.deepEqual((await f.workspace.forService(ref,()=>{})).serviceObservation,service);
 assert.equal(f.calls.some(call=>call.mode==='confirm'),false);
});

test('only the confirmed workspace and a current exact service registration scope discovery by service root',async()=>{
 const runtimeId='a'.repeat(20),root='/home/user1/.local/state/gpu-sampling-studio/ssh-services/profile';
 const offline={status:'offline',namespace:ref.profileId,root};
 const record={profileId:ref.profileId,configuredAtProfileVersion:ref.profileVersion,hostIdentity:host,root,runtime:root+'/runtimes/'+runtimeId,runtimeId,port:21475};
 let view={status:'unconfigured'};
 const f=fixture({registration:{read:()=>view},probe:async(value,run)=>({...await run(),
  service:value.expectedService?offline:{status:'unknown',reason:'receipt_unverified'},
 })});
 const initial=await f.workspace.preview(ref);
 await f.workspace.confirm({...ref,confirmationId:initial.confirmationId});
 assert.equal((await f.workspace.assertHandoff(ref)).serviceObservation.status,'unknown');
 view={status:'configured',registration:record};
 const scoped=await f.workspace.assertHandoff(ref);
 assert.deepEqual(scoped.serviceObservation,offline);
 assert.deepEqual(f.calls.at(-1).expectedService,{namespace:ref.profileId,root,runtimeId,port:21475,identity:{...host,account:'user1'}});
 assert.equal((await f.workspace.preview(ref)).serviceDiscovery,'offline');
 assert.equal((await f.workspace.preview({...ref,directory:'/elsewhere'})).serviceDiscovery,'unknown');
 assert.equal(f.calls.at(-1).expectedService,undefined);
 view={status:'maintenance_required',reason:'configuration_changed',registration:record};
 assert.equal((await f.workspace.preview(ref)).serviceDiscovery,'unknown');
 assert.equal(f.calls.at(-1).expectedService,undefined);
});

for(const completed of [true,false])test(`retrying an unconfirmed workspace reads the original root before creating directories (remote completion: ${completed})`,async()=>{
 let attempts=0;
 const f=fixture({probe(value,run){
  if(value.mode==='confirm'&&++attempts===1){
   if(completed)run();
   throw Error('ssh_workspace_timeout');
  }
  return run();
 }});
 const initial=await f.workspace.preview(ref),request={...ref,confirmationId:initial.confirmationId};
 await Promise.all([assert.rejects(f.workspace.confirm(request),/ssh_workspace_timeout/),assert.rejects(f.workspace.confirm(request),/ssh_workspace_timeout/)]);
 assert.equal(attempts,1);
 assert.equal(f.workspace.read({profileId:ref.profileId,profileVersion:ref.profileVersion}).status,'unconfigured');

 const [first,duplicate]=await Promise.all([f.workspace.confirm(request),f.workspace.confirm(request)]);
 assert.equal(first.status,'confirmed');
 assert.deepEqual(duplicate,first);
 assert.deepEqual(await f.workspace.confirm(request),first);
 assert.deepEqual(f.calls.slice(1).map(({mode,directory})=>[mode,directory]),[
  ['confirm',initial.root],['preview',initial.root],...completed?[]:[['confirm',initial.root]],
 ]);
});

for(const changed of ['account','root','profile version'])test(`an unconfirmed workspace retry refuses a changed ${changed} before another write`,async()=>{
 let attempts=0,previewed=false;
 const f=fixture({probe(value,run){
  if(value.mode==='confirm'&&++attempts===1)throw Error('ssh_workspace_unconfirmed');
  const found=run();
  if(value.mode!=='preview'||!previewed)return found;
  if(changed==='root')return {...found,root:'/different/workspace'};
  if(changed==='profile version')f.profile.version++;
  return found;
 }});
 const initial=await f.workspace.preview(ref),request={...ref,confirmationId:initial.confirmationId};
 previewed=true;
 await assert.rejects(f.workspace.confirm(request),/ssh_workspace_unconfirmed/);
 if(changed==='account')f.changeAccount();
 await assert.rejects(f.workspace.confirm(request),/ssh_workspace_changed/);
 assert.equal(attempts,1);
 assert.equal(f.workspace.read({profileId:ref.profileId,profileVersion:ref.profileVersion}).status,'unconfigured');
});

test('allocation starts only on execution and keeps first path and local date after a root change or lost response',async()=>{
 const f=fixture(), initial=await f.workspace.preview(ref);
 await f.workspace.confirm({...ref,confirmationId:initial.confirmationId});
 assert.deepEqual(await f.workspace.forSession({}),{status:'unassigned'});
 f.offline();
 await assert.rejects(()=>f.workspace.forExecution({task:scope,requestId:'first'}),/offline/);
 f.online();f.tomorrow();
 const newRoot=await f.workspace.preview({...ref,directory:'/other/workspace'});
 await f.workspace.confirm({...ref,confirmationId:newRoot.confirmationId});
 const receipt=await f.workspace.forExecution({task:scope,requestId:'first'});
 assert.equal(receipt.path,initial.root+'/workfile/2026-11-20/task-1');
 assert.equal((await f.workspace.forSession({})).status,'verified');
 f.offline();
 assert.equal((await f.workspace.forSession({})).status,'last_confirmed');
});

test('drafting finds the existing session directory and a later workflow reuses it',async()=>{
 const f=fixture(), initial=await f.workspace.preview(ref);
 await f.workspace.confirm({...ref,confirmationId:initial.confirmationId});
 const first=await f.workspace.forExecution({task:{...scope,id:'first-workflow'},requestId:'first'});
 f.tomorrow();
 const planning={...scope,taskId:'later-workflow',projectId:'existing-project'};
 const find=await f.workspace.callSessionTool({profile_id:ref.profileId},planning);
 assert.equal(find.path,initial.root+'/workfile/2026-11-20/task-1');
 assert.equal(find.path,first.path);
 assert.equal(f.workspace.knownForExecution(planning).path,first.path);
 assert.equal(f.workspace.forTerminal(ref,planning).path,first.path);
 assert.equal(f.calls.filter(({route})=>route?.endsWith('/allocate')).length,1);
 await assert.rejects(f.workspace.callSessionTool({profile_id:ref.profileId},{...planning,checkCurrent:()=>false}),/workspace_changed/);
 const next=await f.workspace.forExecution({task:{...scope,id:planning.taskId},requestId:'later'});
 assert.equal(next.path,first.path);
 assert.equal(next.workspace_id,first.workspace_id);
});

test('workspace tool finds the exact saved owner and profile in indexed and fallback histories',async t=>{
 const root=mkdtempSync(join(tmpdir(),'studio-session-workspaces-'));
 const catalog=new Catalog(root),kind='resource-workspace-session';
 t.after(()=>{catalog.db.close();rmSync(root,{recursive:true,force:true});});
 const hash=(...values)=>createHash('sha256').update(JSON.stringify(values)).digest('hex');
 const fallback={get:catalog.get.bind(catalog),list:catalog.list.bind(catalog)};
 await checkGenerated(async({index,integer,pick,string})=>{
  const suffix=pick(['ascii','路径','🙂','\u0000end','\uD801']);
  const owner={provider:pick(['codex','deepseek','compatible-codex']),threadId:`${index}-${suffix}`,checkCurrent:()=>true};
  const account='user1',date='2026-11-20',base='/home/user1/AIMatterLab';
  function save(id,profileId,who=owner){
   const resourceId=hash(profileId,host.hostname,host.uid,host.machineId,account),workspaceId=hash(resourceId,base);
   const taskNumber=integer(1,40),path=`${base}/workfile/${date}/task-${taskNumber}`;
   const registrationKey=pick([workspaceId,hash('ssh-workspace-alias',profileId,workspaceId)]);
   catalog.put('resource-workspace-registration',registrationKey,{resourceId,workspaceId,profileId,account,root:base,
    directories:[base+'/workfile',base+'/software'],hostIdentity:host});
   catalog.put(kind,id,{provider:who.provider,threadId:who.threadId,profileId,resourceId,workspaceId,date,receipt:{
    resource_id:resourceId,workspace_id:workspaceId,provider:who.provider,thread_id:who.threadId,root:base,path,date,task_number:taskNumber,checked_at:realDate}});
   return {status:'last_confirmed',resourceId,workspaceId,root:base,path,date,taskNumber,checkedAt:realDate,profileId};
  }
  const first=save(`${index}-a`,`${index}-a-${string('abc',1,5)}`),last=save(`${index}-z`,`${index}-z`);
  if(index%2===0){
   // Preserve processing for legacy records deeper than the SQLite JSON parser.
   const id=`${index}-a`,record=catalog.get(kind,id),nest='['.repeat(1050)+'0'+']'.repeat(1050);
   catalog.statements.put.run(kind,id,JSON.stringify(record).slice(0,-1)+',"oldField":'+nest+'}');
  }
  save(`${index}-other-provider`,`${index}-near-1`,{...owner,provider:owner.provider+'-other'});
  save(`${index}-other-thread`,`${index}-near-2`,{...owner,threadId:owner.threadId+'-other'});
  catalog.statements.put.run(kind,`${index}-not-a-record`,'[]');
  const options={worker:{},current:()=>owner,resource:{peek:()=>null}};
  const tool=createResourceWorkspace({...options,catalog}).callSessionTool;
  const scan=createResourceWorkspace({...options,catalog:fallback}).callSessionTool;
  const cases=[[{}, {status:'multiple',workspaces:[first,last]}],[{profile_id:first.profileId},first],
   [{profile_id:last.profileId},last],[{profile_id:`${index}-absent`},{status:'unassigned'}]];
  for(const [args,expected] of cases){
   assert.deepEqual(await tool(args,owner),expected);
   assert.deepEqual(await scan(args,owner),expected);
  }
  await assert.rejects(tool({}, {...owner,checkCurrent:()=>false}),/ssh_workspace_changed/);
  assert(catalog.recovery().some(row=>row.id===`${index}-not-a-record`));
 });
});

test('read-only preinstalled binaries and workspace effects classify by destination',()=>{
 assert.equal(classifyWorkspaceCommand('/usr/bin/squeue -u user1','/work','/work').mode,'read');
 assert.equal(classifyWorkspaceCommand('cp /project/input.xyz "results/my input.xyz"','/work','/work').mode,'copy');
 assert.equal(classifyWorkspaceCommand('cp ./input.xyz /other/input.xyz','/work','/work').mode,'copy_target');
 assert.equal(classifyWorkspaceCommand('cp input.xyz /work/input.xyz','/work','/project').mode,'copy_target');
 assert.equal(classifyWorkspaceCommand('cd /shared','/work','/work').mode,'cwd');
 assert.equal(classifyWorkspaceCommand('find /shared -type f -name "*.xyz" | head -n 20','/work','/shared').mode,'read_pipeline');
 assert.deepEqual(classifyWorkspaceCommand('ls -ld "$HOME/workfile"','/work','/shared').args,['ls','-ld','~/workfile']);
 assert.equal(classifyWorkspaceCommand('find /shared -delete','/work','/work').reason,'destructive');
 assert.notEqual(classifyWorkspaceCommand('find /shared -fprint results.txt','/work','/work').mode,'read');
 assert.notEqual(classifyWorkspaceCommand('find /shared -exec mkdir {} \\; | head','/work','/work').mode,'read_pipeline');
 assert.notEqual(classifyWorkspaceCommand('file -C -m /shared/types','/work','/work').mode,'read');
 assert.equal(classifyWorkspaceCommand('python3 script.py','/work','/shared').reason,'outside_workspace');
 assert.equal(classifyWorkspaceCommand('/opt/tool/bin/program data.xyz','/work','/work').reason,'unverified_effects');
 assert.equal(classifyWorkspaceCommand('rm results.txt','/work','/work').reason,'destructive');
 assert.deepEqual(classifyWorkspaceCommand("cat > sbatch.sh <<'EOF'\n#!/bin/sh\necho ready\nEOF",'/work','/work').args,['sbatch.sh','#!/bin/sh\necho ready\n']);
});

test('ebd0277f: generated directory reads keep a bounded pipeline and release no request with a non-null output target',()=>checkGenerated(({index,integer,pick})=>{
 const path=`fixture-${index}-${integer(0,999)}`,depth=integer(1,8),limit=integer(1,250);
 const join=pick(['; ','\n']);
 const commands=[`ls -ld "$HOME/${path}"`,`find "$HOME/${path}" -maxdepth ${depth} -type f 2>/dev/null | head -n ${limit}`];
 const classify=command=>classifyWorkspaceCommand(command,'/work','/shared');
 const batch=classify(commands.join(join));
 assert.equal(batch.mode,'read_batch');
 assert(batch.args[0].includes(`"$HOME"'/${path}'`));
 assert(batch.args[0].includes(`'-maxdepth' '${depth}'`));
 assert(batch.args[0].includes(`2>/dev/null | command 'head' '-n' '${limit}'`));
 assert.equal(classify(commands.join(join).replace('/dev/null',`/shared/${path}.log`)).mode,'approved');
}));

test('the reported directory scan compiles only read-only commands and null redirections',()=>{
 const scan=String.raw`printf 'HOME=%s\n' "$HOME"; if [ -d "$HOME/workfile" ]; then find "$HOME/workfile" -maxdepth 4 -type f \( -iname '*hotpp*' -o -iname '*.yaml' \) -printf '%p\t%s bytes\n' 2>/dev/null | head -n 200; else echo 'NO_WORKFILE_DIR'; fi`;
 const classify=command=>classifyWorkspaceCommand(command,'/work','/shared');
 const result=classify(scan);
 assert.equal(result.mode,'read_batch');
 assert.match(result.args[0],/command 'test' '-d' "\$HOME"'\/workfile'; then command 'find'/);
 assert.match(result.args[0],/2>\/dev\/null \| command 'head' '-n' '200'/);
 assert.equal(classify(scan.replace("echo 'NO_WORKFILE_DIR'",'mkdir /shared/new')).mode,'approved');
 assert.equal(classify(scan.replace('-printf','-fprintf')).mode,'approved');
 assert.equal(classify(scan.replace('2>/dev/null','2>/shared/errors')).mode,'approved');
 assert.equal(classify(scan.replace('"$HOME/workfile"','"$HOME/$(whoami)"')).mode,'approved');
 const substitution=String.raw`tool=$(command -v python3 2>/dev/null); printf '%s\n' "$tool"`;
 const inWorkspace=command=>classifyWorkspaceCommand(command,'/work','/work').reason;
 assert.equal(inWorkspace(substitution),'unverified_effects');
 assert.equal(inWorkspace(substitution.replace('/dev/null','"/dev/null)"')),'outside_workspace');
 assert.equal(inWorkspace(substitution.replace('/dev/null',String.raw`/dev/null\)`)),'outside_workspace');
});

test('outside navigation and bounded inspection preserve ordinary access while copies require a canonical destination receipt',async()=>{
 let review, pendingConfirmations=0;const calls=[];
 const controller=createWorkspaceTerminalAuthorization({workspace:{forTerminal:()=>({workspaceId:'w',root:'/work',path:'/work',identity:{...host,account:'user1'}})},
  connections:{async runWorkspaceCommand(value,guard){
   guard();calls.push(value);
   if(value.mode==='cwd')return {status:'result',code:0,output:'/shared\n'};
   if(value.mode==='read_pipeline')return {status:'result',code:0,output:'source.xyz\n'};
   if(value.mode==='copy_target')return value.args[1]==='/elsewhere/output.xyz'?{status:'outside',code:1,output:'/elsewhere/output.xyz\n'}:
      {status:'result',code:0,output:'/shared/source.xyz\n/work/new.xyz\n'};
   if(value.mode==='copy'){assert.deepEqual(value.args,['/shared/source.xyz','/work/new.xyz']);return {status:'result',code:0,output:''};}
   assert.fail('Unauthorized command dispatch');
  }},current:()=>scope,emit:()=>{pendingConfirmations++;review?.();}});
 let request=0;
 const send=async command=>{
  const run=data=>controller.input({scope,ref:{...ref,resourceName:'Cluster'},sessionId:'shell',ownerEpoch:1,input:{data,requestId:String(++request)},assertCurrent:()=>{}});
  await run(command);return run('\r');
 };
 assert.equal((await send('cd /shared')).cwd,'/shared');
 assert.equal((await send('find . -name "*.xyz" | head -n 3')).output,'source.xyz\n');
 assert.equal((await send('cp source.xyz /shared/project-link/new.xyz')).execution_status,'completed');
 assert.deepEqual(calls.map(value=>value.mode),['cwd','read_pipeline','copy_target','copy']);
 assert.equal(pendingConfirmations,0);
 const displayed=new Promise(resolve=>{review=resolve;});
 const denied=send('cp source.xyz /elsewhere/output.xyz');await displayed;
 assert.equal(controller.pending({}).reason,'outside_workspace');
 assert.deepEqual(controller.pending({}).paths,['/elsewhere/output.xyz']);
 controller.decide({approvalId:controller.pending({}).approvalId,decision:'deny'});
 assert.equal((await denied).execution_status,'denied');
 assert.deepEqual(calls.map(value=>value.mode),['cwd','read_pipeline','copy_target','copy','copy_target']);
});

test('both terminal callers can wait for exact protected approval, denying or revoking without dispatch',async()=>{
 const calls=[];
 let revision=0, valid=true, review;
 const requests=()=>new Promise(resolve=>{review=resolve;});
 const workspace={forTerminal:()=>({workspaceId:'w',root:'/work',path:'/work/day/task-1',identity:{...host,account:'user1'}})};
 const controller=createWorkspaceTerminalAuthorization({workspace,connections:{async runWorkspaceCommand(value){calls.push(value);return {status:'result',code:0,output:'done'};}},
  current:()=>({provider:scope.provider,threadId:scope.threadId,revision}),emit:()=>review?.()});
 const send=(data,requestId)=>controller.input({scope,ref:{...ref,resourceName:'Cluster'},sessionId:'shell',ownerEpoch:1,input:{data,requestId},assertCurrent:()=>{if(!valid)throw Error('expired lease');}});
 await send('rm external.dat','type');
 assert.equal(calls.length,0);
 const requested=requests(),enter=send('\r','enter');await requested;
 const pending=controller.pending({});
 assert.equal(pending.reason,'destructive');
 assert.deepEqual(pending.commands,['rm external.dat']);
 assert.deepEqual(controller.decide({approvalId:pending.approvalId,decision:'deny'}),{status:'denied'});
 const declined=await enter;
 assert.equal(declined.execution_status,'denied');assert.equal(declined.approval_status,'denied');assert.equal(calls.length,0);

 await send('mkdir /elsewhere','type2');
 const second=requests(),queued=send('\r','enter2');await second;
 const changed=controller.pending({});valid=false;revision++;
 assert.throws(()=>controller.decide({approvalId:changed.approvalId,decision:'approve'}),/changed/);
 const invalidated=await queued;
 assert.equal(invalidated.execution_status,'denied');assert.equal(invalidated.approval_status,'changed');assert.equal(calls.length,0);

 valid=true;
 await send('mkdir /elsewhere','type3');
 const third=requests(),approved=send('\r','enter3');await third;
 assert.deepEqual(controller.decide({approvalId:controller.pending({}).approvalId,decision:'approve'}),{status:'approved'});
 assert.equal((await approved).execution_status,'completed');
 assert.equal((await send('\r','enter3')).execution_status,'completed');
 assert.equal(calls.length,1);assert.equal(calls[0].cwd,'/work/day/task-1');
});

test('discarding diagnostics uses confinement; a timed-out review preserves the original outcome',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout']});
 const command='for file in ./one ./two; do wc -c "$file" 2>/dev/null; done';
 assert.equal(classifyWorkspaceCommand(command,'/work','/work').reason,'unverified_effects');
 const workspace={forTerminal:()=>({workspaceId:'w',root:'/work',path:'/work',identity:{...host,account:'user1'}})};
 const stored=new Map(), calls=[];
 const catalog={get:(kind,id)=>stored.get(kind+id),put:(kind,id,row)=>stored.set(kind+id,row)};
 let supported=true, notify;
 const create=()=>createWorkspaceTerminalAuthorization({workspace,catalog,current:()=>scope,emit:()=>notify?.(),
  connections:{async runWorkspaceCommand(value){
   calls.push(value.mode);assert.equal(value.mode,'confined');
   return supported?{status:'result',code:0,output:'sizes',confinement:'landlock'}:{status:'unavailable',code:125,output:''};
  }}});
 const request=(requestId)=>({scope,ref:{...ref,resourceId:'remote',resourceName:'Cluster'},leaseId:'lease',requestId,command,assertCurrent(){}});
 const controller=create(),first=await controller.execute(request('read'));
 assert.equal(first.execution_status,'completed');assert.equal(first.output,'sizes');
 assert.equal(controller.pending({}),null);
 for(const redirect of ['2>/elsewhere/errors','2>/dev/null.log','2>/dev/null > /elsewhere/report']){
  assert.equal(classifyWorkspaceCommand('wc -c ./one '+redirect,'/work','/work').reason,'outside_workspace');
 }
 assert.equal(classifyWorkspaceCommand('cd /dev/null && pwd','/work','/work').reason,'outside_workspace');
 supported=false;
 const shown=new Promise(resolve=>{notify=resolve});
 const pending=controller.execute(request('review'));await shown;
 const card=controller.pending({});assert.equal(card.reason,'unverified_effects');
 t.mock.timers.tick(card.expiresAt-Date.now());
 const timedOut=await pending;
 assert.equal(timedOut.accepted,false);assert.equal(timedOut.execution_status,'denied');assert.equal(timedOut.approval_status,'expired');
 assert.equal(controller.pending({}),null);
 const original=await create().execute(request('review'));
 assert.equal(original.replayed,true);assert.equal(original.approval_status,'expired');
 assert.deepEqual(calls,['confined','confined']);
});

test('one review freezes all opaque steps on a host without a sandbox; usable confinement runs without prompting',async()=>{
 let supported=false, opened, steps=[];
 const controller=createWorkspaceTerminalAuthorization({workspace:{forTerminal:()=>({workspaceId:'w',root:'/work',path:'/work',identity:{...host,account:'user1'}})},
  connections:{async runWorkspaceCommand(value,guard){
   guard();steps.push(value);
   if(value.mode==='confined')return supported?{status:'result',code:0,output:'created',confinement:'landlock'}:{status:'unavailable',code:125,output:'host'};
   return {status:'result',code:0,output:'created'};
  }},current:()=>scope,emit:()=>opened?.()});
 const send=(data,requestId)=>controller.input({scope,ref:{...ref,resourceName:'Cluster'},sessionId:'shell',ownerEpoch:1,input:{data,requestId},assertCurrent:()=>{}});
 const grouped='python3 prepare.py\npython3 analyze.py';
 await send(grouped,'prepare');
 const review=new Promise(resolve=>{opened=resolve;});
 const command=send('\r','execute');
 await review;
 assert.deepEqual(steps.map(step=>step.mode),['confined']);
 const pending=controller.pending({});
 assert.deepEqual(pending.commands,[grouped]);
 controller.decide({approvalId:pending.approvalId,decision:'approve'});
 assert.equal((await command).execution_status,'completed');
 assert.deepEqual(steps.map(step=>[step.mode,step.args]),[['confined',[grouped]],['approved',[grouped]]]);
 supported=true;
 await send('python3 work.py','stage2');
 assert.equal((await send('\r','execute2')).confinement,'landlock');
 assert.equal(controller.pending({}),null);
});

test('forget clears staged terminal input and settles any pending workspace approval for that conversation',async()=>{
 let opened;
 const controller=createWorkspaceTerminalAuthorization({workspace:{forTerminal:()=>({workspaceId:'w',root:'/work',path:'/work',identity:{...host,account:'user1'}})},
  connections:{async runWorkspaceCommand(){return {status:'unavailable',code:125,output:'host'};}},current:()=>scope,emit:()=>opened?.()});
 const send=(data,requestId)=>controller.input({scope,ref:{...ref,resourceName:'Cluster'},sessionId:'shell',ownerEpoch:1,input:{data,requestId},assertCurrent:()=>{}});
 await send('python3 dangerous.py','stage-1');
 const review=new Promise(resolve=>{opened=resolve;});
 const pendingCommand=send('\r','exec-1');
 await review;
 assert.notEqual(controller.pending({}),null);
 controller.forget(scope.provider,scope.threadId);
 const settled=await pendingCommand;
 assert.equal(settled.accepted,false);
 assert.equal(settled.approval_status,'changed');
 assert.equal(controller.pending({}),null);
});
