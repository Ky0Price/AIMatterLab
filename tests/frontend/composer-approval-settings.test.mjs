import assert from 'node:assert/strict';
import test from 'node:test';
import {deferred,memoryStorage} from '../helpers/agent-hooks.mjs';
import {appWorkerHarness} from '../helpers/app-worker-hooks.mjs';

const automatic={agentApprovalMode:'auto',developerComputeWorkspaceId:null};
const approval=h=>h.find(node=>node.type==='./Agent').props.approvalControl.props;
const settings=h=>h.find(node=>node.type==='./SettingsPage').props;
const button=(h,label)=>h.find(node=>node.type==='button'&&node.props?.['aria-label']===label);

test('an unsent draft keeps its approval choice local and saves it only for its first conversation',async()=>{
 const chat={id:'codex:new',threadId:'new',provider:'codex',name:'New'};
 const h=appWorkerHarness({override:(method,data,standard)=>method==='conversation.approvalMode.save'?automatic:standard(method,data)});
 try{
  await h.flush();assert.equal(await approval(h).onSave(automatic),true);await h.flush();
  assert.equal(approval(h).mode,'auto');
  assert.equal(h.calls.some(call=>call.method==='conversation.approvalMode.save'||call.method==='settings'),false);
  const agent=h.find(node=>node.type==='./Agent').props;
  agent.onConversation(chat);await agent.onPrepareConversationApproval(chat);
  await h.flush();assert.deepEqual(h.calls.filter(call=>call.method==='conversation.approvalMode.save').map(call=>call.data),[{provider:'codex',threadId:'new',...automatic}]);
  assert.equal(h.openSettings().settings.agentApprovalMode??'manual','manual');
 }finally{h.unmount();}
});
test('a late approval write cannot change the defaults or another conversation after selection changes',async()=>{
 const storage=memoryStorage(),receipt=deferred(),first={id:'codex:a',threadId:'a',provider:'codex',name:'Chat A'},second={...first,id:'codex:b',threadId:'b',name:'Chat B'};
 storage.setItem('studio.conversation',first.id);
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{
  if(method==='conversation.list')return [first,second];if(method==='conversation.select')return data.id===first.id?first:second;
  if(method==='conversation.approvalMode.read')return {agentApprovalMode:'manual',developerComputeWorkspaceId:null};
  if(method==='conversation.approvalMode.save')return receipt.promise;
  return standard(method,data);
 }});
 try{
  await h.flush();const saving=approval(h).onSave(automatic);
  h.find(node=>node.type==='button'&&node.props?.children?.[0]?.props?.children===second.name).props.onClick();await h.flush();
  receipt.resolve(automatic);await saving;await h.flush();assert.equal(approval(h).mode,'manual');
  assert.deepEqual(h.calls.filter(call=>call.method==='conversation.approvalMode.save').map(call=>call.data),[{provider:'codex',threadId:'a',...automatic}]);
  assert(!h.calls.some(call=>call.method==='settings'&&'agentApprovalMode' in call.data));
 }finally{h.unmount();}
});
