import assert from 'node:assert/strict';
import {exerciseFault} from './fault-condition.mjs';

async function openPanel(page,mode){
 await page.evaluate(async mode=>{
  const prior=window.studio.invoke,{default:Panel}=await import('/frontend/features/terminal/SshConnectionPanel.tsx');
  const ref={profileId:'reviewed-profile',profileVersion:3,connectionId:'original-connection'};
  const connection={...ref,schemaVersion:2,revision:1,status:'authenticated',authentication:'verified',capabilities:{multiplex:true},terminalSessionIds:[],serviceIds:[]};
  const record={...ref,kind:'ssh',resourceId:'ssh:reviewed-profile',name:'Original connection',terminalReady:true};
  const hosted=mode.startsWith('service'),receipt={...ref,root:'/fixture/owned',account:'demo',hostname:'original-node',source:'custom',resourceName:record.name,directories:['/fixture/owned/software','/fixture/owned/workfile']};
  const f=window.__test.sshFault={calls:[],scope:'original-chat',service:{...ref,schemaVersion:2,status:'idle',workflowReady:false,serviceActive:false}};
  if(mode==='service-update')f.service.runtimeComparison={status:'different',bundledRuntimeId:'fixture-old',remoteRuntimeId:'fixture-new',release:{order:'remote_newer'}};
  const gate=name=>new Promise((resolve,reject)=>{f[name]=(value,error)=>{delete f[name];if(error)reject(Error(error));else resolve(value);};});
  window.studio.invoke=async(method,data)=>{
   if(method==='diagnostics.frontendError'){f.calls.push({method,data});return {recorded:true};}
   if(!method.startsWith('compute.')&&!method.startsWith('sharedTerminal.')&&method!=='updates.check')return prior(method,data);
   f.calls.push({method,data});
   if(method==='compute.sshConnection.list')return {connections:[connection]};
   if(method==='compute.sshConnection.state')return connection;
   if(method==='compute.managed.snapshot')return {resources:hosted?[record]:[],conversations:[],sources:[]};
   if(method==='sharedTerminal.list')return {sessions:[]};
   if(method==='compute.sshService.status'||method==='compute.managed.serviceStatus'){
    if(data?.connectionId!==ref.connectionId)throw Error('Service for wrong connection');
    if(f.holdStatus)return gate('statusResult');
    return f.service;
   }
   if(method==='updates.check')return gate('updateResult');
   if(['compute.resourceWorkspace.preview','compute.resourceWorkspace.confirm','compute.managed.publish','compute.managed.configureService'].includes(method)){
    if(data.connectionId!==ref.connectionId||data.profileId!==ref.profileId||data.profileVersion!==ref.profileVersion)throw Error('Wrong workspace target '+method);
    if(method==='compute.resourceWorkspace.preview'){await gate('preview');return mode==='direct'?{...receipt,status:'confirmed'}:{...receipt,status:'confirmation_required',confirmationId:'original-confirmation'};}
    if(method==='compute.resourceWorkspace.confirm'){if(data.confirmationId!=='original-confirmation')throw Error('Wrong confirmation');await gate('confirm');return {...receipt,status:'confirmed'};}
    if(method==='compute.managed.publish'){await gate('publish');return record;}
    if(method==='compute.managed.configureService'){const result=await gate('configure');return result||record;}
   }
   return prior(method,data);
  };
  f.notify=()=>window.__test.events.forEach(fn=>fn({method:'studio/sshServiceChanged'}));
  f.mount=()=>window.renderWithProviders(window.React.createElement(Panel,{visible:true,resourceScope:f.scope,provider:'codex',request:{...ref,version:ref.profileVersion,nonce:'review-panel',exact:true},onError:error=>f.error=String(error)}));f.mount();
 },mode);
 await page.getByTestId('ssh-connection-status').waitFor();
}
const pending=(p,key)=>p.waitForFunction(k=>typeof window.__test.sshFault[k]==='function',key);
const finish=(p,key,value=null,error='')=>p.evaluate(([k,v,e])=>window.__test.sshFault[k](v,e),[key,value,error]);

export async function faultSshWorkspaceCases({check}){
 const phases={preview:['compute.workspace-preview','ssh_workspace_timeout'],confirm:['compute.workspace-confirm','ssh_workspace_changed'],publish:['terminal.ssh-publish','ssh_workspace_changed']};
 for(const mode of ['scope','direct','preview','confirm','publish'])await check('fault-ssh-workspace-'+mode,async page=>{
  await openPanel(page,mode);const review=page.getByTestId('resource-workspace-review');
  await page.getByTestId('ssh-publish-resource').click();await pending(page,'preview');
  if(mode==='direct'){
   await exerciseFault(page,'c-83119c7b44e1ed37a9',async()=>{await finish(page,'preview');await pending(page,'publish');assert.equal(await review.count(),0);});
   await finish(page,'publish');await page.getByTestId('ssh-managed-status').waitFor();
  }else if(mode==='preview'){
   await exerciseFault(page,'c-221d03f8874b14a2f0',async()=>{
    await finish(page,'preview',null,phases.preview[1]);
    await review.getByText('远端工作区需要核对',{exact:true}).waitFor();
    await review.getByText(/工作区核对超时.*@compute\.workspace-preview/).waitFor();
    assert.equal(await review.getByTestId('resource-workspace-confirm').count(),0);
   });
   await review.getByTestId('resource-workspace-preview').click();await pending(page,'preview');await finish(page,'preview');
   await review.getByTestId('resource-workspace-confirm').waitFor();
   assert.equal(await review.getByText(/@compute\.workspace-preview/).count(),0);
  }else{
   await finish(page,'preview');const confirm=review.getByTestId('resource-workspace-confirm');await confirm.waitFor();
   if(mode==='scope'){
    await exerciseFault(page,'c-f722ea7eb135c2faaf',async()=>{await page.evaluate(()=>{const f=window.__test.sshFault;f.scope='different-chat';f.mount();});await review.waitFor({state:'detached'});await page.getByTestId('ssh-connection-status').waitFor();});
   }else{
    await confirm.click();await pending(page,'confirm');
    if(mode==='confirm')await exerciseFault(page,'c-a7854ed390cf3f81a7',async()=>{await finish(page,'confirm',null,phases.confirm[1]);await review.getByText('目录确认待核对',{exact:true}).waitFor();await review.getByText(/远端账号、连接或目录已变化.*@compute\.workspace-confirm/).waitFor();await review.getByTestId('resource-workspace-preview').waitFor();assert.equal(await confirm.count(),0);});
    else{await finish(page,'confirm');await pending(page,'publish');await exerciseFault(page,'c-80c39dd1b94b7e6cba',async()=>{await finish(page,'publish',null,phases.publish[1]);await review.getByText('托管交接需要核对',{exact:true}).waitFor();await review.getByText(/远端账号、连接或目录已变化.*@terminal\.ssh-publish/).waitFor();await review.getByTestId('resource-workspace-preview').waitFor();assert.equal(await confirm.count(),0);});}
   }
  }
  const calls=await page.evaluate(()=>window.__test.sshFault.calls);
  assert.equal(calls.filter(row=>row.method==='compute.managed.publish').length,['direct','publish'].includes(mode)?1:0);
  assert.equal(calls.filter(row=>row.method==='compute.resourceWorkspace.confirm').length,['confirm','publish'].includes(mode)?1:0);
  const expected=phases[mode];
  const diagnosticMessage=mode==='publish'?`${expected[1]} 远端账号、连接或目录已变化。请核对原连接和实际工作区。`:expected?.[1];
  assert.deepEqual(calls.filter(row=>row.method==='diagnostics.frontendError').map(row=>row.data),expected?[{edgeId:expected[0],message:diagnosticMessage}]:[]);
 });
 for(const mode of ['service-configure','service-mismatch','service-error','service-read','service-update'])await check('fault-ssh-'+mode,async page=>{
  await openPanel(page,mode);await page.getByTestId('ssh-managed-status').waitFor();
  const prepare=page.getByTestId('ssh-service-prepare');
  if(['service-configure','service-mismatch'].includes(mode)){
   await prepare.waitFor();
   await exerciseFault(page,'c-c37761592eeae1d477',async()=>{await prepare.click();await pending(page,'configure');assert(await prepare.isDisabled());});
   await exerciseFault(page,'c-fbeadfe2174e422e64',async()=>{if(mode==='service-mismatch')await finish(page,'configure',{kind:'ssh',resourceId:'ssh:other',profileId:'different',profileVersion:1,connectionId:'different'});
    else await finish(page,'configure',null,'ssh_service_status_unconfirmed');
    const detail=page.getByTestId('ssh-diagnostic-toggle');await detail.waitFor();await detail.click();await page.getByTestId('ssh-login-error').waitFor();
    assert.match(await page.getByTestId('ssh-error-operation').textContent(),/@compute\.console-prepare-service$/);
    assert.equal(await page.getByTestId('ssh-connection-status').getAttribute('data-state'),'authenticated');});
  }else if(mode==='service-error'){
   await prepare.waitFor();
   await exerciseFault(page,'c-edbc52442091f249d3',async()=>{await page.evaluate(()=>{const f=window.__test.sshFault;f.service={...f.service,status:'failed',error:{code:'python_unsupported',phase:'python'}};f.notify();});await page.getByTestId('ssh-diagnostic-toggle').waitFor();await page.getByTestId('ssh-diagnostic-toggle').click();await page.getByTestId('ssh-service-retry').waitFor();});
  }else if(mode==='service-read'){
   await prepare.waitFor();await page.evaluate(()=>{const f=window.__test.sshFault;f.holdStatus=true;f.notify();});await pending(page,'statusResult');
   await exerciseFault(page,'c-91db65dd6b3d29936b',async()=>{await page.evaluate(()=>window.__test.sshFault.holdStatus=false);await finish(page,'statusResult',null,'worker_health_invalid');await page.getByTestId('ssh-service-status-retry').waitFor();});
  }else{
   const disclosure=page.getByTestId('ssh-service-version-difference');await disclosure.locator('summary').click();const trigger=page.getByTestId('ssh-check-desktop-update');
   await trigger.click();await pending(page,'updateResult');
   await exerciseFault(page,'c-0e457080a6441b6175',async()=>{await finish(page,'updateResult',{phase:'current'});await disclosure.getByText('当前已是最新版本。',{exact:true}).waitFor();assert(await trigger.isEnabled());});
  }
  const calls=await page.evaluate(()=>window.__test.sshFault.calls);
  assert.equal(calls.filter(row=>row.method==='compute.managed.configureService').length,['service-configure','service-mismatch'].includes(mode)?1:0);
  if(['service-configure','service-mismatch'].includes(mode))assert.equal(calls.find(row=>row.method==='diagnostics.frontendError')?.data.edgeId,'compute.console-prepare-service');
 });
}
