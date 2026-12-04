import test from 'node:test';
import assert from 'node:assert/strict';
import {sshUiHarness} from '../helpers/ssh-ui-hooks.mjs';
import {deferred} from '../helpers/agent-hooks.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
const file=new URL('../../frontend/features/compute/IndependentSshServiceSettings.tsx',import.meta.url);
const profile={id:'profile',version:2,kind:'ssh',name:'Fixture',host:'fixture.invalid',username:'fixture',port:22,ssh_client:'/usr/bin/ssh',mode:'interactive'};
const connection={schemaVersion:2,connectionId:'connection',profileId:'profile',profileVersion:2,status:'authenticated',authentication:'verified',capabilities:{multiplex:true},terminalSessionIds:['shell'],serviceIds:[],revision:1};
const configured={status:'configured',profileId:'profile',profileVersion:2,registration:{checkedAt:1}};
const connected={schemaVersion:2,connectionId:'connection',serviceId:'service',attemptId:'attempt',status:'connected',workflowReady:true,operator:'human'};
const disconnected={schemaVersion:2,status:'disconnected',workflowReady:false,serviceActive:false,operator:'human',revision:0};
test('a breaking job format warns before any update, including with only a saved registration',async t=>{
 const h=harness({registration:{...configured,registration:{checkedAt:1,job_record_schema:2}}});t.after(h.unmount);await h.flush();
 assert(h.all().some(node=>String(node.props?.children).includes('升级前将核对原任务的追踪情况')));assert.deepEqual(mutates(h),[]);
});
function harness({registration=configured,connections=[connection],service=disconnected,override,props={}}={}){const logins=[],changes=[];const standard=async(method,data)=>{if(method==='compute.sshService.reviewUpdate')return {level:'ready',unfinishedCount:0,totalCount:3,lossCount:0,approvalId:'test-review'};if(method==='compute.sshService.registration')return registration;if(method==='compute.sshConnection.list')return {connections};if(method==='compute.sshConnection.state')return connections.find(value=>value.connectionId===data.connectionId);if(method==='compute.sshService.status'||method==='compute.sshService.check')return service;if(method==='compute.resource.activate')return {...data,status:'selected'};if(method==='compute.sshService.connect'){service={...connected,connectionId:data.connectionId};registration={...registration,status:'configured'};return service;}if(method==='compute.sshService.disconnect'){service={...connected,status:'disconnected',workflowReady:false,serviceActive:false};return service;}throw Error('Unexpected service settings call '+method);};return {...sshUiHarness(file,{props:{profile,onLogin:value=>logins.push(value),onClose(){},onChanged:()=>changes.push('changed'),...props},invoke:(method,data)=>override?override(method,data,standard):standard(method,data)}),logins,changes};}
const starts=h=>h.calls.filter(call=>call.method==='compute.sshService.connect');
const mutates=h=>h.calls.filter(call=>['compute.sshService.connect','compute.sshService.disconnect','compute.resource.activate','sharedTerminal.input','sharedTerminal.owner','sharedTerminal.close','compute.sshConnection.close'].includes(call.method));

test('a manual SSH service read cannot roll back a newer observation from the current poll',()=>checkGenerated(async ({integer,index})=>{
 const revision=integer(2,4000),latest={...connected,attemptId:`latest-${index}`,revision:revision+2};
 const outdated={...connected,attemptId:`older-${index}`,revision:revision+1,status:'failed',workflowReady:false,serviceActive:false};
 const replies=[];
 const h=harness({override(method,data,standard){
  if(method==='compute.sshService.status'){
   assert.equal(data.connectionId,connection.connectionId);
   const reply=deferred();replies.push(reply);return reply.promise;
  }
  return standard(method,data);
 }});
 const refresh=()=>h.find(node=>node.props?.['aria-label']==='刷新作业服务设置').props.onClick();
 const ready=()=>h.all().some(node=>node.props?.connectionId===connection.connectionId&&node.props?.attemptId===latest.attemptId);
 try{
  await h.flush();replies[0].resolve({...connected,revision});await h.flush();
  refresh();await h.flush();assert.equal(replies.length,2);
  await h.tick(1000);assert.equal(replies.length,3);
  replies[2].resolve(latest);await h.flush();assert(ready());
  replies[1].resolve(outdated);await h.flush();
  assert(ready(),'explicit refresh must not replace the newer observation');
  assert.deepEqual(mutates(h),[]);
 }finally{h.unmount();}
}));

test('SSH service status reads retain the verified view when a poll returns another connection or schema',()=>checkGenerated(async ({integer,index})=>{
 const before={...connected,revision:integer(2,1000),attemptId:`original-${index}`};
 let observed=before;
 const h=harness({override(method,data,standard){return method==='compute.sshService.status'?observed:standard(method,data);}});
 const attempt=()=>h.find(node=>node.props?.connectionId===connection.connectionId&&node.props?.attemptId)?.props.attemptId;
 try{
  await h.flush();assert.equal(attempt(),before.attemptId);
  observed={...before,revision:before.revision+1,attemptId:`invalid-${index}`,...index%2===0?{connectionId:`other-${index}`}:{schemaVersion:1}};
  await h.tick(1000);
  assert.equal(attempt(),before.attemptId,'an invalid background reply must not erase or replace the known service');
  observed={...before,revision:before.revision+2,attemptId:`verified-${index}`};
  await h.tick(1000);assert.equal(attempt(),observed.attemptId);
  assert.deepEqual(mutates(h),[]);
 }finally{h.unmount();}
}));

test('a requested original SSH master has priority and may not fall back when it disappears',async t=>{
 const other={...connection,connectionId:'other-master'};
 let list=[connection,other];
 const h=harness({props:{activeResource:{kind:'ssh-connection',...other},initialConnectionId:connection.connectionId},override:(method,data,standard)=>{
  if(method==='compute.sshConnection.list')return {connections:list};
  if(method==='compute.sshService.status')return {...connected,connectionId:data.connectionId};
  return standard(method,data);
 }});
 t.after(h.unmount);await h.flush();
 const picker='ssh-service-connection';
 const observed=()=>h.calls.filter(call=>call.method==='compute.sshService.status').map(call=>call.data.connectionId);
 assert.equal(h.id(picker).props.value,connection.connectionId);
 assert.deepEqual(observed(),[connection.connectionId]);
 list=[other];h.event({method:'studio/sshConnectionChanged'});await h.flush();
 assert.equal(h.id(picker).props.value,'');
 assert(h.id('ssh-service-original-unavailable'));
 assert.equal(h.id('ssh-service-update').props.disabled,true);
 h.click('ssh-service-update');await h.flush();
 assert.deepEqual(observed(),[connection.connectionId]);
 assert.deepEqual(mutates(h),[]);
 h.change(picker,other.connectionId);await h.flush();
 assert.equal(h.id(picker).props.value,other.connectionId);
 assert.deepEqual(observed(),[connection.connectionId,other.connectionId]);
 assert.deepEqual(mutates(h),[]);
});

test('fcf946be: original-service maintenance cannot fall over to an authenticated sibling login',()=>checkGenerated(async ({integer,index,pick})=>{
 const original={...connection,connectionId:`original-${index}`};
 const alternatives=Array.from({length:integer(1,4)},(_,i)=>({...connection,connectionId:`alternate-${index}-${i}`}));
 const active=pick(alternatives),picker='ssh-service-connection';
 let connections=[...alternatives,original];
 const h=harness({props:{activeResource:{kind:'ssh-connection',...active},initialConnectionId:original.connectionId},override(method,data,standard){
  if(method==='compute.sshConnection.list')return {connections};
  if(method==='compute.sshService.status')return {...connected,connectionId:data.connectionId};
  return standard(method,data);
 }});
 try{
  const observed=()=>h.calls.filter(call=>call.method==='compute.sshService.status').map(call=>call.data.connectionId);
  await h.flush();assert.equal(h.id(picker).props.value,original.connectionId);
  connections=alternatives;h.event({method:'studio/sshConnectionChanged'});await h.flush();
  assert.equal(h.id(picker).props.value,'');assert(h.id('ssh-service-original-unavailable'));
  assert.equal(h.id('ssh-service-update').props.disabled,true);h.click('ssh-service-update');await h.flush();
  assert.deepEqual(observed(),[original.connectionId]);assert.deepEqual(mutates(h),[]);
  const alternative=pick(alternatives);h.change(picker,alternative.connectionId);await h.flush();
  assert.deepEqual(observed(),[original.connectionId,alternative.connectionId]);assert.deepEqual(mutates(h),[]);
 }finally{h.unmount();}
}));

test('an original workflow without a proven SSH master requires an explicit choice even with one live candidate',async t=>{
 const h=harness({props:{activeResource:{kind:'ssh-connection',...connection},requireConnectionChoice:true},service:connected});
 t.after(h.unmount);await h.flush();
 const picker='ssh-service-connection';
 const observed=()=>h.calls.filter(call=>call.method==='compute.sshService.status');
 assert.equal(h.id(picker).props.value,'');
 assert.equal(h.id('ssh-service-update').props.disabled,true);
 assert.deepEqual(observed(),[]);
 h.change(picker,connection.connectionId);await h.flush();
 assert.equal(h.id(picker).props.value,connection.connectionId);
 assert.deepEqual(observed().map(call=>call.data),[{connectionId:connection.connectionId}]);
 assert.deepEqual(mutates(h),[]);
});

test('settings only read base-connection evidence and never derive authentication from an alive shell',async()=>{const h=harness();try{await h.flush();assert.equal(h.id('ssh-service-reuse').props.disabled,false);assert.deepEqual(mutates(h),[]);assert(!h.calls.some(call=>call.method.startsWith('sharedTerminal.')));}finally{h.unmount();}});
test('successful maintenance reobserves registration without an event or manual refresh and never repeats the operation',async()=>{const h=harness({registration:{...configured,status:'maintenance_required'}});try{await h.flush();assert(String(h.id('ssh-service-registration').props.children).includes('需要维护'));h.click('ssh-service-update');await h.flush();assert(String(h.id('ssh-service-registration').props.children).includes('已登记'));assert.equal(starts(h).length,1);assert.equal(h.calls.filter(call=>call.method==='compute.sshService.registration').length,2);assert(!h.calls.some(call=>call.method==='sharedTerminal.owner'||call.method==='compute.sshConnection.open'));}finally{h.unmount();}});
test('disconnected registered maintenance enables explicit shipped-source update without an active CAS or login',async()=>{const h=harness({registration:{...configured,status:'maintenance_required'},service:{...connected,status:'disconnected',workflowReady:false,serviceActive:false}});try{await h.flush();assert.equal(h.id('ssh-service-update').props.disabled,false);h.click('ssh-service-update');await h.flush();assert.equal(starts(h).length,1);assert.equal(starts(h)[0].data.mode,'update');assert(!Object.hasOwn(starts(h)[0].data,'expectedAttemptId'));assert(!h.calls.some(call=>call.method.startsWith('sharedTerminal.')||call.method==='compute.sshConnection.open'||call.method==='compute.sshService.disconnect'));}finally{h.unmount();}});
test('a confirmed newer remote worker redirects maintenance to the desktop update check',async()=>{
 const h=harness({service:connected,override:(method,data,standard)=>{
  if(method==='compute.sshService.connect')throw Error('ssh_service_desktop_update_available');
  if(method==='updates.check')return {phase:'available'};
  return standard(method,data);
 }});
 try{
  await h.flush();h.click('ssh-service-update');await h.flush();
  assert.equal(h.id('ssh-service-update').props.disabled,true);
  const update=h.find(node=>node.props?.action?.props?.['data-testid']==='ssh-service-check-desktop').props.action;
  update.props.onClick();await h.flush();
  assert.equal(starts(h).length,1);
  assert.equal(h.calls.filter(call=>call.method==='updates.check').length,1);
  assert(!h.calls.some(call=>['updates.run','compute.sshService.disconnect','compute.sshConnection.close'].includes(call.method)));
 }finally{h.unmount();}
});
test('independent update keeps an unconfirmed result visible and waits for a fresh explicit retry',async t=>{
 let attempts=0;
 const h=harness({service:connected,override:(method,data,standard)=>{
  if(method==='compute.sshService.connect'&&++attempts===1)throw Error('service_request_unconfirmed');
  return standard(method,data);
 }});
 t.after(h.unmount);await h.flush();
 h.click('ssh-service-update');await h.flush();
 assert(h.find(node=>String(node.props?.children).includes('未收到完整的服务请求结果')));
 assert.equal(starts(h).length,1);
 h.find(node=>node.props?.['aria-label']==='刷新作业服务设置').props.onClick();await h.flush();
 assert.equal(starts(h).length,1);
 h.click('ssh-service-update');await h.flush();
 assert.deepEqual(starts(h).map(({data:{requestId,...target}})=>target),Array.from({length:2},()=>({
  connectionId:connection.connectionId,profileId:profile.id,profileVersion:profile.version,mode:'update',expectedAttemptId:connected.attemptId,approvalId:'test-review',
 })));
 assert.equal(new Set(starts(h).map(call=>call.data.requestId)).size,2);
 assert(!h.calls.some(call=>['compute.sshConnection.open','compute.sshService.disconnect','sharedTerminal.close'].includes(call.method)));
});
test('explicit reuse uses exact connection identity and no shell epoch or input',async()=>{const h=harness();try{await h.flush();h.click('ssh-service-reuse');h.click('ssh-service-reuse');await h.flush();assert.equal(starts(h).length,1);assert.deepEqual({...starts(h)[0].data,requestId:'request'},{connectionId:'connection',profileId:'profile',profileVersion:2,requestId:'request',mode:'reuse'});assert.deepEqual(h.calls.find(call=>call.method==='compute.resource.activate').data,{kind:'ssh-connection',connectionId:'connection',profileId:'profile',profileVersion:2});assert(!h.calls.some(call=>call.method.startsWith('sharedTerminal.')));}finally{h.unmount();}});
for(const mode of ['setup','update','check'])test('explicit '+mode+' preserves the selected independent connection',async()=>{const registration=mode==='setup'?{status:'unconfigured',profileId:'profile',profileVersion:2}:mode==='check'?{...configured,status:'maintenance_required'}:configured;const h=harness({registration,...mode==='update'?{service:connected}:{}});try{await h.flush();h.click('ssh-service-'+mode);await h.flush();assert.equal(starts(h).length,1);assert.equal(starts(h)[0].data.mode,mode);assert.equal(starts(h)[0].data.connectionId,'connection');if(mode==='update'){assert.equal(starts(h)[0].data.expectedAttemptId,'attempt');assert(!h.calls.some(call=>call.method==='sharedTerminal.owner'||call.method==='compute.sshConnection.open'));}}finally{h.unmount();}});
for(const changed of [{status:'authenticating',authentication:'pending'},{status:'unsupported',capabilities:{multiplex:false}},{status:'requires_review'},{profileVersion:1}])test('unverified or changed base connection cannot start service '+JSON.stringify(changed),async()=>{const h=harness({connections:[{...connection,...changed}]});try{await h.flush();assert.equal(h.id('ssh-service-reuse').props.disabled,true);h.click('ssh-service-reuse');await h.flush();assert.deepEqual(starts(h),[]);}finally{h.unmount();}});
test('start refreshes authentication before activation and rejects a late lost proof',async()=>{const h=harness({override:(method,data,standard)=>method==='compute.sshConnection.state'?{...connection,status:'unavailable',authentication:'lost'}:standard(method,data)});try{await h.flush();h.click('ssh-service-reuse');await h.flush();assert.deepEqual(mutates(h),[]);}finally{h.unmount();}});
test('closing a connected channel without a legacy activity flag targets the exact attempt and preserves SSH',async()=>{const h=harness({service:connected});try{await h.flush();assert.equal(h.id('ssh-service-stop').props.children,'断开作业服务通道');h.click('ssh-service-stop');await h.flush();assert.deepEqual(mutates(h),[{method:'compute.sshService.disconnect',data:{connectionId:'connection',attemptId:'attempt'}}]);assert(!h.find(node=>node.props?.['data-testid']==='ssh-service-return'));assert.deepEqual(h.toasts,[{message:'此连接的作业服务通道已断开，SSH 终端仍可使用。'}]);}finally{h.unmount();}});
test('failed workspace discovery supplies a recovery entry without a misleading stop action',async t=>{
 const h=harness({registration:{...configured,status:'unconfigured',registration:undefined},service:{...connected,status:'failed',workflowReady:false,serviceActive:false,
  error:{code:'ssh_service_discovery_unconfirmed',phase:'preparing_local'}}});
 t.after(h.unmount);await h.flush();
 assert(h.find(node=>node.type==='default'&&node.props?.entry==='setup'));
 assert(!h.find(node=>node.props?.['data-testid']==='ssh-service-stop'));
 assert.deepEqual(mutates(h),[]);assert.deepEqual(h.toasts,[]);
});
test('a saved registration mismatch opens recovery for the authenticated original SSH connection',async t=>{
 const h=harness({registration:configured,service:{...connected,status:'failed',workflowReady:false,serviceActive:false,
  error:{code:'ssh_service_registration_identity_changed',phase:'preparing_local'}}});
 t.after(h.unmount);await h.flush();
 const entry=h.find(node=>node.props?.entry==='settings');
 assert.deepEqual(entry.props.target,{connectionId:'connection',profileId:'profile',profileVersion:2});
 assert(!h.find(node=>node.props?.['data-testid']==='ssh-service-stop'));
 assert.deepEqual(mutates(h),[]);
});
for(const state of [
 {status:'connecting',serviceActive:false,label:'取消作业服务接入',message:'已取消这次作业服务接入，SSH 终端仍可使用。'},
 {status:'unknown',label:'核对并关闭服务通道',message:'此连接的作业服务通道已断开，SSH 终端仍可使用。'},
 {status:'failed',serviceActive:true,label:'核对并关闭服务通道',message:'此连接的作业服务通道已断开，SSH 终端仍可使用。'},
])test('the service can be canceled or closed after evidence of '+state.status,async t=>{
 const {label,message,...observed}=state;
 const h=harness({service:{...connected,...observed,workflowReady:false}});
 t.after(h.unmount);await h.flush();
 assert.equal(h.id('ssh-service-stop').props.children,label);
 h.click('ssh-service-stop');await h.flush();
 assert.deepEqual(mutates(h),[{method:'compute.sshService.disconnect',data:{connectionId:'connection',attemptId:'attempt'}}]);
 assert.deepEqual(h.toasts,[{message}]);
});
for(const after of [{status:'failed',serviceActive:false},{status:'connected',serviceActive:true}])test('a cancel click rechecks activity and does not stop a changed '+after.status+' attempt',async t=>{
 let reads=0;const h=harness({override:(method,data,standard)=>method==='compute.sshService.status'?
  {...connected,...(reads++?after:{status:'connecting',serviceActive:false}),workflowReady:false}:standard(method,data)});
 t.after(h.unmount);await h.flush();h.click('ssh-service-stop');await h.flush();
 assert.deepEqual(mutates(h),[]);
 assert(h.all().some(node=>String(node.props?.children).includes('作业服务状态已变化')));
});
test('a replacement service attempt cannot be stopped by a stale view',async()=>{let reads=0;const h=harness({service:connected,override:(method,data,standard)=>method==='compute.sshService.status'?{...connected,attemptId:reads++?'new-attempt':'attempt'}:standard(method,data)});try{await h.flush();h.click('ssh-service-stop');await h.flush();assert.deepEqual(mutates(h),[]);}finally{h.unmount();}});
test('another connection service does not lock selection or starting this connection service',async()=>{const h=harness({service:{...connected,connectionId:'other'}});try{await h.flush();assert.equal(h.id('ssh-service-connection').props.disabled,false);assert.equal(h.id('ssh-service-reuse').props.disabled,false);}finally{h.unmount();}});
test('unmount during proof refresh never starts a service',async()=>{const gate=deferred(),h=harness({override:(method,data,standard)=>method==='compute.sshConnection.state'?gate.promise:standard(method,data)});await h.flush();h.click('ssh-service-reuse');h.unmount();gate.resolve(connection);await h.flush();assert.deepEqual(mutates(h),[]);});
test('login opens the profile authentication view without sending credentials or starting service',async()=>{const h=harness({connections:[]});try{await h.flush();h.click('ssh-service-login');await h.flush();assert.deepEqual(h.logins,[profile]);assert.deepEqual(mutates(h),[]);}finally{h.unmount();}});
test('unknown stop acknowledgement records its reference without claiming service shutdown',async t=>{
 const h=harness({service:connected,override:(method,data,standard)=>method==='compute.sshService.disconnect'
  ?{...connected,status:'unknown',workflowReady:false,serviceActive:true,error:{code:'stop_timeout'}}:standard(method,data)});
 t.after(h.unmount);await h.flush();h.click('ssh-service-stop');await h.flush();
 assert(h.all().some(node=>node.props?.role==='status'&&/服务停止尚未确认.*@compute\.ssh-service-disconnect/.test(String(node.props.children))));
 assert.deepEqual(h.calls.filter(call=>call.method==='diagnostics.frontendError').map(call=>call.data),[{edgeId:'compute.ssh-service-disconnect',message:'stop_timeout'}]);
 assert.deepEqual(h.toasts,[]);
});

test('a rejected service update records the original operation and still offers workspace recovery',async t=>{
 const h=harness({service:connected,override:(method,data,standard)=>{
  if(method==='compute.sshService.connect')throw Error('ssh_service_discovery_unconfirmed');
  return standard(method,data);
 }});
 t.after(h.unmount);await h.flush();h.click('ssh-service-update');await h.flush();
 assert(h.all().some(node=>node.props?.role==='status'&&/尚无法从此工作区唯一确定原作业服务.*@compute\.ssh-service-update/.test(String(node.props.children))));
 assert(h.find(node=>node.type==='default'&&node.props?.entry==='settings'));
 assert.deepEqual(h.calls.filter(call=>call.method==='diagnostics.frontendError').map(call=>call.data),[{edgeId:'compute.ssh-service-update',message:'ssh_service_discovery_unconfirmed'}]);
 assert.equal(starts(h).length,1);
 assert(!h.calls.some(call=>call.method==='compute.sshService.disconnect'));
});

test('cce53879: a failed SSH maintenance operation retains its diagnostic after a failed readback',()=>checkGenerated(async ({pick,string})=>{
 const mode=pick(['update','stop']);
 const write=mode==='update'?'compute.sshService.connect':'compute.sshService.disconnect';
 const operation=mode==='update'?'compute.ssh-service-update':'compute.ssh-service-disconnect';
 const read=pick(['compute.sshService.registration','compute.sshService.status']);
 const code=mode==='update'?pick(['worker_health_invalid','ssh_service_discovery_unconfirmed']):'stop_timeout';
 const later='Readback failed '+string('abcxyz',4,12);
 let operated=false,readbacks=0;
 const h=harness({service:connected,override(method,data,standard){
  if(method===write){
   operated=true;
   return {...connected,status:'unknown',workflowReady:false,serviceActive:true,error:{code}};
  }
  if(operated&&method===read){readbacks++;throw Error(later);}
  return standard(method,data);
 }});
 try{
  await h.flush();h.click('ssh-service-'+mode);await h.flush();
  assert.equal(readbacks,1);
  const relevant=h.all().filter(node=>node.props?.role==='status').map(node=>String(node.props.children));
  assert(relevant.some(text=>text.includes('@'+operation)),'the original maintenance failure must remain visible after failed readback');
  assert(!relevant.some(text=>text.includes(later)));
  assert.deepEqual(h.calls.filter(call=>call.method==='diagnostics.frontendError').map(call=>call.data),[{edgeId:operation,message:code}]);
  assert.deepEqual(h.calls.filter(call=>['compute.sshService.connect','compute.sshService.disconnect'].includes(call.method)).map(call=>call.method),[write]);
  assert.deepEqual(h.toasts,[]);
 }finally{h.unmount();}
}));

for(const mode of ['reuse','check'])test('a background connected service can explicitly '+mode+' its existing channel without setup or update',async()=>{const h=harness({service:{...connected,workflowReady:false}});try{await h.flush();assert.equal(h.id('ssh-service-'+mode).props.disabled,false);assert.equal(h.id('ssh-service-update').props.disabled,true);h.click('ssh-service-'+mode);await h.flush();assert.deepEqual(starts(h).map(call=>call.data.mode),[mode]);assert.equal(starts(h)[0].data.connectionId,'connection');assert(!h.calls.some(call=>call.method==='compute.sshConnection.open'||call.method.startsWith('sharedTerminal.')));}finally{h.unmount();}});
test('an unknown background service cannot attach, update or implicitly start another channel',async()=>{const h=harness({service:{...connected,status:'unknown',workflowReady:false}});try{await h.flush();for(const mode of ['reuse','check','update']){assert.equal(h.id('ssh-service-'+mode).props.disabled,true);h.click('ssh-service-'+mode);await h.flush();}assert.deepEqual(starts(h),[]);}finally{h.unmount();}});

test('an explicit check of a previously ready current service targets only its original attempt',async()=>{
 const lost={...connected,status:'unknown',workflowReady:false,serviceActive:true,phase:'ready',profileId:profile.id,profileVersion:profile.version};
 const activeResource={kind:'ssh-connection',status:'selected',authentication:'verified',connectionId:'connection',profileId:profile.id,profileVersion:profile.version};
 const h=harness({service:lost,props:{activeResource},override:(method,data,standard)=>method==='compute.sshService.check'?connected:standard(method,data)});
 try{
  await h.flush();assert.equal(h.id('ssh-service-check').props.disabled,false);
  assert.equal(h.id('ssh-service-reuse').props.disabled,true);assert.equal(h.id('ssh-service-update').props.disabled,true);
  h.click('ssh-service-check');await h.flush();
  assert.deepEqual(h.calls.filter(c=>c.method==='compute.sshService.check').map(c=>c.data),[{connectionId:'connection',attemptId:'attempt'}]);
  assert.deepEqual(mutates(h),[]);
 }finally{h.unmount();}
});

test('unknown service health keeps authentication evidence and allows a read-only refresh without starting update',async()=>{const h=harness({service:{...connected,status:'unknown',workflowReady:false,error:{code:'worker_health_invalid',phase:'checking_health'}}});try{await h.flush();assert.equal(h.id('ssh-service-update').props.disabled,true);assert.equal(h.id('ssh-service-login').props.disabled,false);const before=h.calls.length;h.find(n=>n.type==='button'&&n.props?.['aria-label']==='刷新作业服务设置').props.onClick();await h.flush();assert(h.calls.slice(before).some(c=>c.method==='compute.sshService.status'));assert.deepEqual(mutates(h),[]);}finally{h.unmount();}});

for(const state of [{status:'connecting',workflowReady:false},{status:'connecting',workflowReady:true},{status:'connected',workflowReady:false},{status:'unknown',workflowReady:false}])test('service operator is not presented as available before connected readiness '+JSON.stringify(state),async()=>{const h=harness({service:{...connected,...state,operator:'agent'}});try{await h.flush();const statuses=h.all().filter(n=>n.props?.role==='status');assert(!JSON.stringify(statuses).includes('Agent 使用服务'));assert.deepEqual(mutates(h),[]);}finally{h.unmount();}});
test('a connected ready service presents its observed operator',async()=>{const h=harness({service:{...connected,operator:'agent'}});try{await h.flush();assert(JSON.stringify(h.all().filter(n=>n.props?.role==='status')).includes('Agent 使用服务'));assert.deepEqual(mutates(h),[]);}finally{h.unmount();}});
