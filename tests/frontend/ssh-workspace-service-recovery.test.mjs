import test from 'node:test';
import assert from 'node:assert/strict';
import {sshUiHarness} from '../helpers/ssh-ui-hooks.mjs';
import {deferred} from '../helpers/agent-hooks.mjs';

const reviewFile=new URL('../../frontend/features/compute/ResourceWorkspaceReview.tsx',import.meta.url);
const entryFile=new URL('../../frontend/features/compute/SshServiceWorkspaceRecovery.tsx',import.meta.url);
const historyFile=new URL('../../frontend/features/compute/WorkspaceMigrationHistory.tsx',import.meta.url);
const target={connectionId:'original-master',profileId:'login2',profileVersion:1};
const root='/home/worker/original-workspace';
const newRoot='/work/previous data';
const reviewReceipt=(discovery,root)=>({...target,resourceName:'login2',account:'worker',hostname:'fixture',
 root,directories:[root+'/workfile',root+'/software'],source:'custom',checkedAt:1,status:'confirmation_required',
 confirmationId:'original-approval',serviceDiscovery:discovery});
const sources=[{hostname:'fixture',root:'/fixture/first'},{hostname:'fixture',root:'/fixture/second'}];
const collision={...reviewReceipt('ambiguous',root),confirmationId:undefined,serviceDiscoveryReason:'competing_service_bindings',serviceMigration:{sourceCount:2,sources}};
const targetRoot=root+'/.aimatterlab/job-service';
const migrationReview=(level,approvalId='ticket-one')=>({root,sources,targetRoot:level==='blocked'?'':targetRoot,level,approvalId:level==='blocked'?undefined:approvalId,
 totalCount:3,unfinishedCount:level==='warning'?1:0,lossCount:level==='danger'?1:0});
const migrated={...reviewReceipt('existing',root),confirmationId:undefined,status:'confirmed',existingServiceRoot:targetRoot,migrationActivation:'ready',retiredSourceCount:2};
const submit=h=>h.find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
const write=h=>h.calls.filter(call=>call.method!=='compute.resourceWorkspace.preview');

for(const status of ['unknown','ambiguous',undefined])test('unconfirmed workspace discovery stays read-only for '+status,async t=>{
 const h=sshUiHarness(reviewFile,{props:{target,resourceName:'login2',changing:true,serviceRecovery:'setup',isCurrent:()=>true,onConfirmed:()=>assert.fail('No directory confirmation')},
  invoke:(method,data)=>{assert.equal(method,'compute.resourceWorkspace.preview');assert.deepEqual(data,target);return reviewReceipt(status,root);}});
 t.after(h.unmount);await h.flush();
 assert.equal(h.find(node=>node.type?.name==='ServiceDiscoveryResult').props.preview.serviceDiscovery,status);
 assert(h.id('resource-workspace-preview'));
 assert(!h.find(node=>node.props?.['data-testid']==='resource-workspace-confirm'));
 assert.deepEqual(write(h),[]);
});

test('conflicting legacy services remain visible but cannot confirm a workspace change',async t=>{
 const h=sshUiHarness(reviewFile,{props:{target,resourceName:'login2',changing:true,initial:collision,isCurrent:()=>true,
  onConfirmed:()=>assert.fail('Conflicting registrations cannot be confirmed')},invoke:(method,data)=>{
   assert.equal(method,'compute.resourceWorkspace.reviewMigration');assert.deepEqual(data,{...target,directory:root});
   return migrationReview('blocked');
  }});
 t.after(h.unmount);await h.flush();
 const discovery=h.find(node=>node.type?.name==='ServiceDiscoveryResult');
 assert.deepEqual(discovery.props.preview.serviceMigration,collision.serviceMigration);
 assert(h.id('resource-workspace-preview'));
 assert(!h.find(node=>node.props?.['data-testid']==='resource-workspace-confirm'));
 assert(!h.find(node=>node.props?.['data-testid']==='workspace-migration-start'));
});

for(const n of [1,2])test('migration of '+n+' verified sources waits for one explicit click and passes only its ticket',async t=>{
 const selected=sources.slice(0,n);
 const receipt={...migrated,retiredSourceCount:n};
 const accepted=[];
 const h=sshUiHarness(reviewFile,{props:{target,resourceName:'login2',changing:true,serviceRecovery:'terminal',isCurrent:()=>true,
  onConfirmed:(receipt,action)=>accepted.push({receipt,action})},invoke:(method,data)=>{
   if(method==='compute.resourceWorkspace.preview')return {...collision,serviceMigration:{sourceCount:n,sources:selected}};
   if(method==='compute.resourceWorkspace.reviewMigration')return {...migrationReview('ready'),sources:selected};
   assert.equal(method,'compute.resourceWorkspace.migrate');assert.deepEqual(data,{...target,approvalId:'ticket-one'});
   return receipt;
  }});
 t.after(h.unmount);await h.flush();
 assert.deepEqual(h.calls.map(call=>call.method),['compute.resourceWorkspace.preview','compute.resourceWorkspace.reviewMigration']);
 const click=h.id('workspace-migration-start').props.onClick;
 click();click();await h.flush();
 assert.deepEqual(h.calls.filter(call=>call.method==='compute.resourceWorkspace.migrate').map(call=>call.data),[{...target,approvalId:'ticket-one'}]);
 assert.equal(h.id('workspace-migration-complete').props.severity,'success');assert.deepEqual(accepted,[]);
 h.click('resource-workspace-return');await h.flush();
 assert.deepEqual(accepted,[{receipt,action:'migration'}]);
});

test('no target startup receipt does not repeat retirement and still exposes history',async t=>{
 const accepted=[];
 const activation={...migrated,serviceDiscovery:'offline',migrationActivation:'needs_attention'};
 const h=sshUiHarness(reviewFile,{props:{target,resourceName:'login2',changing:true,serviceRecovery:'settings',isCurrent:()=>true,
  onConfirmed:(receipt,action)=>accepted.push({receipt,action})},invoke:(method)=>{
   if(method==='compute.resourceWorkspace.preview')return collision;
   if(method==='compute.resourceWorkspace.reviewMigration')return migrationReview('ready');
   assert.equal(method,'compute.resourceWorkspace.migrate');return activation;
  }});
 t.after(h.unmount);await h.flush();
 h.click('workspace-migration-start');await h.flush();
 const completion=h.id('workspace-migration-complete');
 assert.equal(completion.props.severity,'warning');
 assert.match(JSON.stringify(completion),/连接已登记服务/);
 assert(!h.find(n=>n.props?.['data-testid']==='workspace-migration-start'));
 assert(h.find(n=>n.type==='WorkspaceMigrationHistory'));
 h.click('resource-workspace-return');await h.flush();
 assert.deepEqual(accepted,[{receipt:activation,action:'migration'}]);
 assert.deepEqual(h.calls.map(c=>c.method),['compute.resourceWorkspace.preview','compute.resourceWorkspace.reviewMigration','compute.resourceWorkspace.migrate']);
});

test('takeover history waits for disclosure and discards pages received after the login changes',async t=>{
 const pending=deferred();let current=true;
 const h=sshUiHarness(historyFile,{props:{target,root,isCurrent:()=>current},invoke:(method,data)=>{
  assert.equal(method,'compute.resourceWorkspace.migrationHistory');assert.deepEqual(data,{...target,directory:root,offset:0});return pending.promise;
 }});
 t.after(h.unmount);await h.flush();assert.deepEqual(h.calls,[]);
 const toggle=h.id('workspace-migration-history').props.onToggle;
 toggle({currentTarget:{open:true}});toggle({currentTarget:{open:true}});
 assert.equal(h.calls.length,1);
 current=false;pending.resolve({root,total:1,offset:0,items:[{sourceRoot:sources[0].root,id:'late-record',kind:'managed-schedule',lastStatus:'running',trackingLost:true}],truncated:false});
 await h.flush();assert(!JSON.stringify(h.all()).includes('late-record'));
});

test('stale migration approval refreshes the original workspace and waits for a new explicit decision',async t=>{
 const accepted=[];let reviewCount=0;
 const h=sshUiHarness(reviewFile,{props:{target,resourceName:'login2',changing:true,serviceRecovery:'settings',isCurrent:()=>true,
  onConfirmed:(receipt,action)=>accepted.push({receipt,action})},invoke:(method,data)=>{
   if(method==='compute.resourceWorkspace.preview')return collision;
   if(method==='compute.resourceWorkspace.reviewMigration')return ++reviewCount===1?migrationReview('warning'):migrationReview('danger','fresh-ticket');
   assert.equal(method,'compute.resourceWorkspace.migrate');
   if(data.approvalId==='ticket-one')throw Error('workspace_migration_review_changed');
   assert.equal(data.approvalId,'fresh-ticket');return migrated;
  }});
 t.after(h.unmount);await h.flush();
 const confirm=()=>h.find(node=>node.type?.name==='WorkspaceMigrationConfirmation');
 const mutations=()=>h.calls.filter(call=>call.method==='compute.resourceWorkspace.migrate').map(call=>call.data.approvalId);
 h.click('workspace-migration-start');assert.equal(confirm().props.migration.review.level,'warning');
 confirm().props.onCancel();await h.flush();assert.deepEqual(mutations(),[]);
 h.click('workspace-migration-start');confirm().props.onConfirm();await h.flush();
 assert.equal(reviewCount,2);assert.deepEqual(mutations(),['ticket-one']);assert(!confirm());assert.equal(accepted.length,0);
 h.click('workspace-migration-start');assert.equal(confirm().props.migration.review.level,'danger');
 confirm().props.onConfirm();await h.flush();
 assert.deepEqual(mutations(),['ticket-one','fresh-ticket']);assert(h.id('workspace-migration-complete'));
 h.click('resource-workspace-return');await h.flush();assert.equal(accepted.length,1);
});

test('migration offer received after losing the original login cannot be used',async t=>{
 const result=deferred();let current=true;
 const h=sshUiHarness(reviewFile,{props:{target,resourceName:'login2',changing:true,serviceRecovery:'settings',isCurrent:()=>current,
  onConfirmed:()=>assert.fail('The expired workspace cannot be changed')},invoke:(method)=>{
   if(method==='compute.resourceWorkspace.preview')return collision;
   assert.equal(method,'compute.resourceWorkspace.reviewMigration');return result.promise;
  }});
 t.after(h.unmount);await h.flush();
 current=false;result.resolve(migrationReview('ready'));await h.flush();
 assert(!h.find(node=>node.props?.['data-testid']==='workspace-migration-start'));
});

test('the first hosted handoff offers explicit continuation after migration',async t=>{
 const continued=[];
 const h=sshUiHarness(reviewFile,{props:{target,resourceName:'login2',initial:collision,isCurrent:()=>true,
  onConfirmed:(receipt,action)=>continued.push({receipt,action})},invoke:(method)=>{
   if(method==='compute.resourceWorkspace.reviewMigration')return migrationReview('ready');
   assert.equal(method,'compute.resourceWorkspace.migrate');return migrated;
  }});
 t.after(h.unmount);await h.flush();
 h.click('workspace-migration-start');await h.flush();
 assert.deepEqual(continued,[]);
 assert.equal(h.id('resource-workspace-confirm').props.children,'继续交接');
 h.click('resource-workspace-confirm');await h.flush();
 assert.deepEqual(continued,[{receipt:migrated,action:undefined}]);
 assert.deepEqual(h.calls.map(row=>row.method),['compute.resourceWorkspace.reviewMigration','compute.resourceWorkspace.migrate']);
});

test('a mismatched workspace migration offer is read only and reports its own diagnostic',async t=>{
 const h=sshUiHarness(reviewFile,{props:{target,resourceName:'login2',initial:collision,isCurrent:()=>true,
  onConfirmed:()=>assert.fail('Another workspace cannot be migrated')},invoke:(method)=>{
   assert.equal(method,'compute.resourceWorkspace.reviewMigration');
   return {...migrationReview('ready'),root:newRoot};
  }});
 t.after(h.unmount);await h.flush();
 assert(h.id('workspace-migration-diagnostic'));
 assert(!h.find(node=>node.props?.['data-testid']==='workspace-migration-start'));
 assert.deepEqual(h.calls.filter(call=>call.method==='diagnostics.frontendError').map(call=>call.data.edgeId),['compute.workspace-review-migration']);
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
