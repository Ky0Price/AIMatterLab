import assert from 'node:assert/strict';
import test from 'node:test';
import {deferred} from '../helpers/agent-hooks.mjs';
import {appWorkerHarness} from '../helpers/app-worker-hooks.mjs';

const automatic={agentApprovalMode:'auto',developerComputeWorkspaceId:null};
const approval=h=>h.find(node=>node.type==='./Agent').props.approvalControl.props;
const settings=h=>h.find(node=>node.type==='./SettingsPage').props;
const button=(h,label)=>h.find(node=>node.type==='button'&&node.props?.['aria-label']===label);

test('a delayed approval receipt preserves unrelated settings and seeds the Settings editor',async()=>{
 const receipt=deferred();
 const h=appWorkerHarness({override:(method,data,standard)=>method==='settings'&&data.agentApprovalMode?receipt.promise:standard(method,data)});
 try{
  await h.flush();
  assert.equal(approval(h).mode,'manual');
  const saving=approval(h).onSave(automatic);
  button(h,'切换主题').props.onClick();
  button(h,'设置').props.onClick();
  await h.flush();
  assert.equal(approval(h).mode,'manual');
  assert.throws(()=>settings(h),/fixture node not found/);
  assert.deepEqual(h.calls.filter(call=>call.method==='settings').map(call=>call.data),[automatic,{theme:'light'}]);

  receipt.resolve({...h.settings,...automatic});
  assert.equal(await saving,true);
  await h.flush();
  assert.equal(settings(h).settings.theme,'light');
  assert.equal(settings(h).settings.agentApprovalMode,'auto');
  settings(h).onChange({...settings(h).settings,agentApprovalMode:'manual'});
  await h.flush();
  assert.equal(approval(h).mode,'auto');
  settings(h).onClose();
  await h.flush();
  assert.equal(approval(h).mode,'auto');
 }finally{h.unmount();}
});

test('an unconfirmed approval write reports the error and rereads the stored mode without retrying the write',async()=>{
 let attempted=false;
 const h=appWorkerHarness({override:async(method,data,standard)=>{
  if(method==='settings'){
   attempted=true;
   throw Error('Fixture lost the settings response');
  }
  const result=await standard(method,data);
  if(method==='state'&&attempted)return {settings:{...result.settings,...automatic}};
  return result;
 }});
 try{
  await h.flush();
  assert.equal(await approval(h).onSave(automatic),false);
  await h.flush();
  assert.equal(approval(h).mode,'auto');
  assert.equal(h.calls.filter(call=>call.method==='settings').length,1);
  assert.equal(h.calls.filter(call=>call.method==='state').length,2);
  assert(h.notifications.some(toast=>toast.testId==='global-diagnostic-toast'));
 }finally{h.unmount();}
});
