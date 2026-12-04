import test from 'node:test';
import assert from 'node:assert/strict';
import {sshUiHarness} from '../helpers/ssh-ui-hooks.mjs';
import {deferred} from '../helpers/agent-hooks.mjs';

const reviewFile=new URL('../../frontend/features/compute/ResourceWorkspaceReview.tsx',import.meta.url);
const entryFile=new URL('../../frontend/features/compute/SshServiceWorkspaceRecovery.tsx',import.meta.url);
const target={connectionId:'original-master',profileId:'login2',profileVersion:1};
const root='/home/worker/original-workspace';
const newRoot='/work/previous data';
const reviewReceipt=(discovery,root)=>({...target,resourceName:'login2',account:'worker',hostname:'fixture',
 root,directories:[root+'/workfile',root+'/software'],source:'custom',checkedAt:1,status:'confirmation_required',
 confirmationId:'original-approval',serviceDiscovery:discovery});
const submit=h=>h.find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
const write=h=>h.calls.filter(call=>call.method!=='compute.resourceWorkspace.preview');

for(const status of ['unknown','ambiguous',undefined])test('unconfirmed workspace discovery stays read-only for '+status,async t=>{
 const h=sshUiHarness(reviewFile,{props:{target,resourceName:'login2',changing:true,serviceRecovery:'setup',isCurrent:()=>true,onConfirmed:()=>assert.fail('No directory confirmation')},
  invoke:(method,data)=>{assert.equal(method,'compute.resourceWorkspace.preview');assert.deepEqual(data,target);return reviewReceipt(status,root);}});
 t.after(h.unmount);await h.flush();
 assert.equal(h.find(node=>node.type?.name==='ServiceDiscoveryResult').props.status,status);
 assert(h.id('resource-workspace-preview'));
 assert(!h.find(node=>node.props?.['data-testid']==='resource-workspace-confirm'));
 assert.deepEqual(write(h),[]);
});

test('rechecking the entered workspace confirms the original login only after a separate action',async t=>{
 const confirmed=[];
 const h=sshUiHarness(reviewFile,{props:{target,resourceName:'login2',changing:true,serviceRecovery:'prepare',isCurrent:()=>true,
  onConfirmed:receipt=>confirmed.push(receipt)},invoke:(method,data)=>{
  if(method==='compute.resourceWorkspace.preview')return data.directory?reviewReceipt('existing',newRoot):reviewReceipt('unknown',root);
  assert.equal(method,'compute.resourceWorkspace.confirm');return {...reviewReceipt('existing',newRoot),status:'confirmed'};
 }});
 t.after(h.unmount);await h.flush();
 h.id('resource-workspace-path').props.onChange({currentTarget:{value:newRoot}});await h.flush();
 submit(h);await h.flush();assert.deepEqual(write(h),[]);
 h.click('resource-workspace-confirm');await h.flush();
 assert.equal(confirmed[0].root,newRoot);
 assert.deepEqual(h.calls,[
  {method:'compute.resourceWorkspace.preview',data:target},
  {method:'compute.resourceWorkspace.preview',data:{...target,directory:newRoot}},
  {method:'compute.resourceWorkspace.confirm',data:{...target,confirmationId:'original-approval'}},
 ]);
});

test('an expired login cannot display or confirm a late workspace result',async t=>{
 const pending=deferred();let current=true;
 const h=sshUiHarness(reviewFile,{props:{target,resourceName:'login2',changing:true,serviceRecovery:'setup',isCurrent:()=>current,
  onConfirmed:()=>assert.fail('No directory confirmation')},invoke:()=>pending.promise});
 t.after(h.unmount);await h.flush();
 current=false;pending.resolve(reviewReceipt('existing',root));await h.flush();
 assert(!h.find(node=>node.props?.['data-testid']==='resource-workspace-confirm'));
 assert.deepEqual(write(h),[]);
});

test('the recovery action discards its dialog when the original SSH login changes',async t=>{
 const h=sshUiHarness(entryFile,{props:{target,resourceName:'login2',entry:'setup'},invoke:()=>assert.fail('Opening is delegated to the scoped review')});
 t.after(h.unmount);await h.flush();
 h.click('ssh-service-review-workspace');await h.flush();
 const dialog=h.find(node=>node.type==='ResourceWorkspaceReview');
 assert.deepEqual(dialog.props.target,target);assert.equal(dialog.props.isCurrent(),true);
 h.render({target:{...target,connectionId:'replacement-master'}});await h.flush();
 assert.equal(dialog.props.isCurrent(),false);
 assert(!h.find(node=>node.type==='ResourceWorkspaceReview'));
});
