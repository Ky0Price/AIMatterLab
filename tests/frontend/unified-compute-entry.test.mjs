import test from 'node:test';
import assert from 'node:assert/strict';
import {settingsPageHarness} from '../helpers/settings-page-hooks.mjs';
import {memoryStorage} from "../helpers/agent-hooks.mjs";
import {appWorkerHarness} from "../helpers/app-worker-hooks.mjs";
const savedLocal={id:'fixture-wsl',version:2,kind:'wsl',name:'Fixture local',distribution:'Fixture Linux',root:'/fixture/service',port:9080,intent:'existing'};
const findId=(h,id)=>h.find(n=>n.props?.['data-testid']===id);
const absent=(h,p)=>assert.throws(()=>h.find(p),/not found/);
const forbidden=c=>['worker.connect','compute.connection.connect','ssh.auth.plan','terminal.start','ssh.import'].includes(c.method)||c.method==='settings'||c.method==='worker.request'&&c.data.method==='POST';
test('startup at narrow width exposes primary home actions and one click starts ordinary chat',async()=>{
 const h=appWorkerHarness({width:640});
 try{
  await h.flush();
  const home=h.find(n=>n.props?.className==='home-page');
  assert.equal(h.find(n=>n.type==='./Agent').props.hidden,true);
   const start=findId(h,'new-conversation');
  assert.equal(start.props['data-testid'],'new-conversation');
  const before=h.calls.length;
  await start.props.onClick();await h.flush();
  const agent=h.find(n=>n.type==='./Agent');
  assert.equal(agent.props.hidden,false);
  assert.equal(agent.props.sessionSelection.new,true);
  assert.equal(agent.props.planningMode,false);
  assert.equal(h.calls.slice(before).filter(c=>c.method==='conversation.select'&&c.data.new).length,1);
  assert(!h.calls.slice(before).some(c=>forbidden(c)||c.method==='agent.rpc'||c.method==='task.execute'));
 }finally{h.unmount();}
});
test('home opens the SSH-only list, the new SSH editor, accounts without a separate project',async()=>{
 const h=appWorkerHarness();
 try{
  await h.flush();const from=h.calls.length;
  for(const [id,initialCreate] of [['home-connect-ssh',undefined],['home-configure-ssh','ssh']]){
   findId(h,id).props.onClick();await h.flush();
   const chooser=h.find(n=>n.type==='./ComputeConnectionChooser');
   assert.equal(typeof chooser.props.onSsh,'function');assert.equal(chooser.props.onLocal,undefined);assert.equal(chooser.props.initialCreate,initialCreate);
   chooser.props.onClose();await h.flush();
  }
  findId(h,'open-accounts').props.onClick();await h.flush();
  h.find(n=>n.type==='./AccountCenter');
  h.find(n=>n.type==='Modal'&&n.props.title==='账号与 API').props.onClose();await h.flush();
  absent(h,n=>n.props?.['data-testid']==='home-new-project');
  assert(!h.calls.slice(from).some(c=>forbidden(c)||c.method==='task.execute'||c.method==='compute.profiles.save'));
 }finally{h.unmount();}
});
for(const route of ['resource navigation','settings'])test(route+' SSH entry opens the same canonical editor without connection, auth, probe, grant or save',async()=>{
 const h=appWorkerHarness();await h.flush();const before=h.calls.length;
 if(route==='resource navigation'){findId(h,'unified-compute-entry').props.onClick();await h.flush();h.find(n=>n.type==='./ComputeConnectionChooser').props.onManageSsh();}
 else {const p=h.openSettings();p.onChange({...p.settings,theme:'light',workerRoot:'/unsaved-root'});await h.flush();h.find(n=>n.type==='./SettingsPage').props.onOpenSshCompute();}
 await h.flush();const cluster=h.find(n=>n.type==='./ClusterPage');assert.equal(typeof cluster.props.onAuthenticate,'function');
 assert.equal(cluster.props.settings.workerRoot,'~/saved');assert.equal(cluster.props.settings.theme,'dark');
 assert(!h.calls.slice(before).some(forbidden));assert(!h.calls.slice(before).some(c=>String(c.data?.target||'').includes('probe')));
 absent(h,n=>n.type==='./ComputeConnectionChooser');absent(h,n=>n.type==='./SettingsPage');findId(h,'navigate-home');h.find(n=>n.props?.['aria-label']==='设置');h.unmount();
});
test('chooser cancel has zero connection side effects and resource navigation keeps one chooser',async()=>{
 const h=appWorkerHarness();await h.flush();const before=h.calls.length;findId(h,'unified-compute-entry').props.onClick();await h.flush();h.find(n=>n.type==='./ComputeConnectionChooser').props.onClose();await h.flush();
 absent(h,n=>n.type==='./ComputeConnectionChooser');absent(h,n=>n.props?.['data-testid']==='workspace-project-menu');assert.equal(h.calls.length,before);h.unmount();
});
test('Settings exposes SSH and resource management, without a local-compute or project selector',async()=>{
 let resources=0,ssh=0;const h=settingsPageHarness({onOpenComputeResources:()=>resources++,onOpenSshCompute:()=>ssh++});
 try{await h.flush();h.find(n=>n.type==='button'&&h.text(n)==='计算连接').props.onClick();await h.flush();
  for(const id of ['settings-connect-resources','settings-connect-ssh'])findId(h,id).props.onClick();
  for(const id of ['settings-connect-local','settings-project-management'])assert.throws(()=>findId(h,id));
  assert.deepEqual([resources,ssh],[1,1]);
 }finally{h.unmount();}
});

for(const kind of ['wsl','ssh'])test('the selected '+kind+' workflow opens only its original resource or a read-only notice',async()=>{
 const storage=memoryStorage(),conversation={id:'codex:original',provider:'codex',threadId:'original',name:'Original',taskId:'original-task'};
 const binding=kind==='wsl'?{distribution:savedLocal.distribution,root:savedLocal.root,port:savedLocal.port}:{kind:'ssh',version:2,profileId:'owned-ssh',profileVersion:3};
 const task={id:'original-task',name:'Original task',provider:'codex',threadId:'original',parameters:{},steps:[],artifacts:[],authoring:{workerBinding:binding}};
 storage.setItem('studio.conversation',conversation.id);
 const h=appWorkerHarness({storage,override:(method,data,standard)=>method==='conversation.list'?[conversation]:method==='conversation.select'?conversation:method==='task.list'?[task]:standard(method,data)});
 try{
  await h.flush();const agent=()=>h.find(n=>n.type==='./Agent').props;
  agent().onConnectCompute();await h.flush();
  h.find(n=>n.type==='./ComputeConnectionChooser').props.onClose();await h.flush();
  const before=h.calls.length;await agent().onReviewWorker();await h.flush();
  if(kind==='ssh'){
   const edit=h.find(n=>n.type==='./ComputeConnectionChooser').props.initialEdit;
   assert.equal(edit.profileId,binding.profileId);assert.equal(edit.profileVersion,binding.profileVersion);assert.equal(edit.section,'service');
  }else absent(h,n=>n.type==='./ComputeConnectionChooser');
  absent(h,n=>n.type==='./ComputeConnectionGuide');
  assert.equal(agent().sessionSelection.conversation.taskId,task.id);
  assert(!h.calls.slice(before).some(c=>forbidden(c)||['task.edit','task.authoring.bindWorker','compute.resource.clear','compute.managed.useForWorkflow'].includes(c.method)));
 }finally{h.unmount();}
});
