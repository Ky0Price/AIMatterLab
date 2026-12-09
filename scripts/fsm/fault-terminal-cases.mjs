import assert from 'node:assert/strict';
import {exerciseFault} from './fault-condition.mjs';

async function terminal(page,{kind='local',owner='human',opening=false,service=false}={}){
 await page.evaluate(async({kind,owner,opening,service})=>{
  const prior=window.studio.invoke,ssh=kind==='ssh';
  const ref={profileId:'fixture-profile',profileVersion:3};
  const session={sessionId:'fixture-shell',kind,name:'Fixture original terminal',mode:'interactive',owner,ownerEpoch:4,alive:true,status:'running',sequence:0,...ssh?{resource:{kind:'ssh-terminal',...ref}}:{}};
  const f=window.__test.terminalFault={calls:[],session,started:false,opening,service};
  window.studio.invoke=async(method,data)=>{
   if(!method.startsWith('sharedTerminal.')&&!['compute.resource.status','compute.resource.activate','compute.sshService.status'].includes(method))return prior(method,data);
   f.calls.push({method,data});
   if(method==='compute.resource.status')return {schemaVersion:1,selectionId:'none',status:'none'};
   if(method==='compute.resource.activate')return {...data,schemaVersion:1,selectionId:'fixture',status:'selected',alive:true};
   if(method==='compute.sshService.status'){
    if(f.checkService)return new Promise((resolve,reject)=>f.failService=()=>{f.checkService=false;reject(Error('ssh_service_status_unconfirmed'));});
    return {schemaVersion:1,status:'idle',sessionId:f.started?session.sessionId:null,phase:service?'checking':undefined,serviceActive:false,workflowReady:false,terminalAccess:'available'};
   }
   if(method==='sharedTerminal.list')return {sessions:f.started?[{...session}]:[]};
   if(method==='sharedTerminal.open'){
    if(data.kind!==kind||ssh&&data.profileId!==ref.profileId)throw Error('Unexpected terminal target');
    f.started=true;if(f.opening)await new Promise(resolve=>f.finishOpen=resolve);return {...session};
   }
   if(data.sessionId!==session.sessionId)throw Error('Inexact shell target');
   if(method==='sharedTerminal.resize')return {accepted:true};
   if(method==='sharedTerminal.read')return {...session,cursor:1,output:data.cursor?'':'Fixture terminal ready',dropped:false};
   if(method==='sharedTerminal.owner'||method==='sharedTerminal.close')return new Promise((resolve,reject)=>f.rejectOperation=()=>reject(Error(method.endsWith('.owner')?'terminal_owner_changed':'terminal_unavailable')));
   throw Error('Unexpected terminal operation '+method);
  };
  const {LegacySharedTerminalPanel:Panel}=await import('/frontend/features/terminal/SharedTerminalPanel.tsx');
  window.renderWithProviders(window.React.createElement(Panel,{visible:true,canShare:true,provider:'codex',resourceScope:'test-chat',request:ssh?{nonce:'fixture',kind,mode:'interactive',profileId:ref.profileId,version:ref.profileVersion,connectionMode:service?'independent':'plain'}:undefined,onError:error=>{f.error=String(error);}}));
 },{kind,owner,opening,service});
 if(kind==='local')await page.getByTestId('open-local-shared-terminal').click();
 if(!opening)await page.getByRole('region',{name:'交互终端',exact:true}).waitFor();
}

export async function faultTerminalCases({check}){
 for(const [id,kind,owner,opening] of [['c-0fea566557b4d3b7c0','local','human',true],['c-d097ec1acfabf6871e','local','human'],['c-18823f96d7b4e6eb13','ssh','human'],['c-d75697c85c92303e03','local','agent'],['c-b96748f04a7a9c2f90','ssh','agent']])await check('fault-terminal-unavailable-'+id,async page=>{
  await terminal(page,{kind,owner,opening});const handoff=page.getByTestId('shared-terminal-handoff');
  if(opening)await page.waitForFunction(()=>typeof window.__test.terminalFault.finishOpen==='function');
  else {await page.getByText(owner==='human'?'由你操作':'由 Agent 操作',{exact:true}).waitFor();assert(await handoff.isEnabled());}
  await exerciseFault(page,id,async()=>{
   await page.evaluate(()=>{const f=window.__test.terminalFault;Object.assign(f.session,{alive:false,status:'exited',exitCode:7});f.finishOpen?.();});
   await page.locator('.shared-terminal-caption').getByText(/终端进程已结束/).waitFor();
   assert(await handoff.isDisabled());assert.equal(await page.getByRole('region',{name:'交互终端',exact:true}).getAttribute('data-terminal-paste'),null);
   assert.equal(await page.evaluate(()=>window.__test.terminalFault.calls.filter(c=>c.method==='sharedTerminal.open').length),1);
  });
 });
 for(const [id,kind,operation] of [['c-8015f22bf0b79bdabd','local','owner'],['c-5ef5f60dda870feb12','ssh','owner'],['c-d4d2543471b5cdfc5f','ssh','close']])await check('fault-terminal-rejected-'+id,async page=>{
  await terminal(page,{kind});const button=page.getByTestId(operation==='owner'?'shared-terminal-handoff':'shared-terminal-disconnect');
  await button.click();await page.waitForFunction(()=>typeof window.__test.terminalFault.rejectOperation==='function');assert(await button.isDisabled());
  await exerciseFault(page,id,async()=>{
   await page.evaluate(()=>window.__test.terminalFault.rejectOperation());
   await page.waitForFunction(()=>Boolean(window.__test.terminalFault.error));
   await page.getByText('由你操作',{exact:true}).waitFor();assert(await button.isEnabled());
   const calls=await page.evaluate(()=>window.__test.terminalFault.calls);
   assert.equal(calls.filter(c=>c.method==='sharedTerminal.'+operation&&c.data.sessionId==='fixture-shell').length,1);
   assert.equal(calls.filter(c=>c.method==='sharedTerminal.open').length,1);
  });
 });
 await check('fault-terminal-recheck-service',async page=>{
  await terminal(page,{kind:'ssh',service:true});await page.getByTestId('ssh-service-refresh').waitFor();
  await page.evaluate(()=>window.__test.terminalFault.checkService=true);await page.getByTestId('ssh-service-refresh').click();
  await page.waitForFunction(()=>typeof window.__test.terminalFault.failService==='function');
  await exerciseFault(page,'c-33d247112ea5ee7d84',async()=>{await page.evaluate(()=>window.__test.terminalFault.failService());await page.getByTestId('ssh-service-error').waitFor();});
 });
}
