import test from 'node:test';
import assert from 'node:assert/strict';
import {appWorkerHarness} from '../helpers/app-worker-hooks.mjs';
import {agentHarness,conversation,memoryStorage} from '../helpers/agent-hooks.mjs';
import {settingsPageHarness} from '../helpers/settings-page-hooks.mjs';
import {deferred} from '../helpers/frontend-component-loader.mjs';
import {sshUiHarness} from '../helpers/ssh-ui-hooks.mjs';

const guide=h=>h.find(node=>node.type==='./SetupAssistant');
const shell=h=>h.find(node=>node.props?.className?.startsWith?.('shell workspace-shell'));
const help=h=>h.find(node=>node.props?.['data-testid']==='open-setup-guide');
function fixture(page='welcome',failWrite=false,storage){
 const info={page,directory:'synthetic workspace',directoryKind:'workspace'};
 return appWorkerHarness({storage,override:async(method,data,standard)=>{
  if(method==='state')return {...await standard(method,data),setupGuide:{...info}};
  if(method==='onboarding.progress'){
   if(failWrite)throw Error('write unavailable');
   if(info.page!=='complete')info.page=data.page;
   return {...info};
  }
  return standard(method,data);
 }});
}
test('settings reset needs confirmation, preserves drafts on cancel, and retries a failed or incomplete receipt',async()=>{
 const attempts=[],accepted=[],saving=[];
 const h=settingsPageHarness({onPreferencesReset:result=>accepted.push(result),onSavingChange:value=>saving.push(value)},()=>{
  const gate=deferred();attempts.push(gate);return gate.promise;
 });
 const byId=id=>h.find(node=>node.props?.['data-testid']===id);
 try{
  await h.flush();
  const before={...h.settings};
  const staleSave=h.find(node=>node.type==='button'&&h.text(node)==='保存设置').props.onClick;
  h.external({workerRoot:'~/uncommitted'});
  byId('settings-developer').props.onClick();await h.flush();
  assert.equal(byId('settings-developer').props['aria-current'],'page');
  byId('reset-interface-preferences').props.onClick();await h.flush();
  h.find(node=>node.type==='p'&&h.text(node).includes('尚未保存'));
  byId('cancel-reset-interface-preferences').props.onClick();await h.flush();
  assert.deepEqual(h.calls,[]);assert.equal(h.settings.workerRoot,'~/uncommitted');
  byId('reset-interface-preferences').props.onClick();await h.flush();
  const submit=byId('confirm-reset-interface-preferences').props.onClick;
  submit();submit();staleSave();await h.flush();
  assert.equal(attempts.length,1);
  assert.equal(byId('confirm-reset-interface-preferences').props.loading,true);
  attempts[0].reject(Error('transaction failed'));await h.flush();
  assert.match(h.text(byId('reset-preferences-feedback')),/transaction failed.*@settings\.reset-preferences/);
  assert.deepEqual(accepted,[]);
  byId('confirm-reset-interface-preferences').props.onClick();await h.flush();
  attempts[1].resolve({settings:before,setupGuide:{page:'complete'}});await h.flush();
  assert.match(h.text(byId('reset-preferences-feedback')),/未收到完整的重置结果/);
  assert.deepEqual(accepted,[]);
  byId('confirm-reset-interface-preferences').props.onClick();await h.flush();
  const result={settings:before,setupGuide:{page:'welcome',directory:'fixture',directoryKind:'workspace',preferenceResetId:'current-reset'}};
  attempts[2].resolve(result);await h.flush();
  assert.deepEqual(accepted,[result]);
  assert.deepEqual(saving,[true,false,true,false,true,false]);
  assert.deepEqual(h.calls,Array.from({length:3},()=>({method:'onboarding.resetPreferences',data:undefined})));
  assert.deepEqual(h.saved,[]);
 }finally{h.unmount();}
});
test('reset replaces the active draft, restores workspace layout, and clears only the setup walkthrough',async()=>{
 const storage=memoryStorage();
 const layout={sidebarVisible:['false','true'],sidebarWidth:['400','240'],agent:['false','true'],agentWidth:['444','0'],
  overviewAgentWidth:['515','0'],bottom:['310','300'],terminalExpanded:['true','false']};
 for(const [name,[before]] of Object.entries(layout))storage.setItem('studio.'+name,before);
 const cluster={profileId:'campus',profileVersion:1,name:'Campus',step:'resource-tools'};
 storage.setItem('studio.clusterGuide',JSON.stringify({campus:cluster}));
 storage.setItem('studio.pinnedTools','["md"]');storage.setItem('studio.conversation','retained');
 const h=fixture('complete',false,storage);
 try{
  await h.flush();
  const dialog=h.openSettings(),original={...dialog.settings};
  dialog.onChange({...original,workerRoot:'~/draft',theme:'light'});await h.flush();
  const receipt={settings:{...original,theme:'dark',language:'zh-CN'},setupGuide:{page:'welcome',directory:'workspace',directoryKind:'workspace',preferenceResetId:'current-reset'}};
  dialog.onPreferencesReset(receipt);await h.flush();
  assert.equal(shell(h).props.inert,true);assert.equal(guide(h).props.page,'welcome');
  assert.equal(guide(h).props.clusterGuide,null);assert.deepEqual(guide(h).props.settings,receipt.settings);
  assert.throws(()=>h.find(node=>node.type==='./SettingsPage'));
  dialog.onClose();await h.flush();assert.deepEqual(guide(h).props.settings,receipt.settings);
  for(const [name,[,expected]] of Object.entries(layout))assert.equal(storage.getItem('studio.'+name),expected,name);
  assert.equal(storage.getItem('studio.clusterGuide'),null);
  assert.equal(storage.getItem('studio.appliedPreferenceResetId'),'current-reset');
  assert.equal(storage.getItem('studio.pinnedTools'),'["md"]');assert.equal(storage.getItem('studio.conversation'),'retained');
  assert.ok(!h.calls.some(c=>['settings','worker.connect','agent.login','compute.sshConnection.open','task.execute'].includes(c.method)));
 }finally{h.unmount();}
});
test('startup applies a committed reset once, including after a storage failure, and respects later layout and guide progress',async()=>{
 const storage=memoryStorage();
 const savedGuide=JSON.stringify({campus:{profileId:'campus',profileVersion:1,name:'Campus',step:'resource-tools'}});
 const boot=(preferenceResetId,page)=>appWorkerHarness({storage,override:async(method,data,standard)=>
  method==='state'?{...await standard(method,data),setupGuide:{page,preferenceResetId,directory:'fixture',directoryKind:'workspace'}}:standard(method,data)
 });
 storage.setItem('studio.sidebarWidth','410');storage.setItem('studio.clusterGuide',savedGuide);
 const previous=boot(undefined,'complete');
 try{
  await previous.flush();
  assert.equal(storage.getItem('studio.sidebarWidth'),'410');assert.equal(storage.getItem('studio.clusterGuide'),savedGuide);
  assert.equal(storage.getItem('studio.appliedPreferenceResetId'),null);
 }finally{previous.unmount();}
 const remove=storage.removeItem;
 storage.removeItem=()=>{throw Error('storage unavailable');};
 const interrupted=boot('new-reset','compute');
 try{
  await interrupted.flush();
  assert.equal(guide(interrupted).props.page,'compute');assert.equal(guide(interrupted).props.clusterGuide,null);
  assert.equal(storage.getItem('studio.appliedPreferenceResetId'),null);
 }finally{interrupted.unmount();storage.removeItem=remove;}
 const recovered=boot('new-reset','ready');
 try{
  await recovered.flush();assert.equal(guide(recovered).props.page,'ready');
  assert.equal(storage.getItem('studio.sidebarWidth'),'240');assert.equal(storage.getItem('studio.clusterGuide'),null);
  assert.equal(storage.getItem('studio.appliedPreferenceResetId'),'new-reset');
 }finally{recovered.unmount();}
 storage.setItem('studio.sidebarWidth','322');storage.setItem('studio.clusterGuide',savedGuide);
 const later=boot('new-reset','complete');
 try{
  await later.flush();assert.throws(()=>guide(later));
  assert.equal(storage.getItem('studio.sidebarWidth'),'322');assert.equal(storage.getItem('studio.clusterGuide'),savedGuide);
 }finally{later.unmount();}
});
test('a recovered storage write keeps a later sidebar resize through restart and finishes incomplete cleanup',async t=>{
 for(const blockedKey of ['studio.appliedPreferenceResetId','studio.sidebarWidth','studio.bottom','studio.clusterGuide'])await t.test(blockedKey,async()=>{
  const storage=memoryStorage(),marker='studio.appliedPreferenceResetId',id='committed-reset';
  storage.setItem('studio.sidebarWidth','411');storage.setItem('studio.bottom','327');
  storage.setItem('studio.clusterGuide','{"old":{}}');
  const put=storage.setItem,remove=storage.removeItem;
  let blocked=true;
  storage.setItem=(key,value)=>{if(blocked&&key===blockedKey)throw Error('Quota exceeded');put(key,value);};
  storage.removeItem=key=>{if(blocked&&key===blockedKey)throw Error('Storage unavailable');remove(key);};
  const boot=()=>appWorkerHarness({storage,override:async(method,data,standard)=>method==='state'
   ?{...await standard(method,data),setupGuide:{page:'complete',directory:'workspace',directoryKind:'workspace',preferenceResetId:id}}
   :standard(method,data)});
  const divider=h=>h.find(node=>node.type==='./PaneDivider'&&node.props.pane==='conversation');
  const first=boot();
  try{
   await first.flush();assert.equal(divider(first).props.value,240);assert.equal(storage.getItem(marker),null);
   blocked=false;
   divider(first).props.onChange(322);await first.flush();
   assert.equal(storage.getItem(marker),id);assert.equal(storage.getItem('studio.sidebarWidth'),'322');
   assert.equal(storage.getItem('studio.bottom'),'300');assert.equal(storage.getItem('studio.clusterGuide'),null);
  }finally{first.unmount();}
  const next=boot();
  try{await next.flush();assert.equal(divider(next).props.value,322);}finally{next.unmount();}
 });
});
test('a new SSH lesson replaces stale walkthroughs when the earlier cleanup could not remove the storage key',async()=>{
 const storage=memoryStorage(),old={profileId:'campus',profileVersion:1,name:'Campus',step:'resource-tools',route:'custom'};
 storage.setItem('studio.clusterGuide',JSON.stringify({[JSON.stringify(['campus',1])]:old,other:{...old,profileId:'other'}}));
 storage.removeItem=()=>{throw Error('Removal unavailable');};
 const h=appWorkerHarness({storage,override:async(method,data,standard)=>method==='state'
  ?{...await standard(method,data),setupGuide:{page:'compute',directory:'workspace',directoryKind:'workspace',preferenceResetId:'new-guide'}}
  :standard(method,data)});
 try{
  await h.flush();assert.equal(guide(h).props.clusterGuide,null);
  guide(h).props.onConnect('ssh');await h.flush();
  h.find(node=>node.type==='./ComputeConnectionChooser').props.onSsh({kind:'ssh',id:'campus',version:1,name:'Campus',mode:'key'});await h.flush();
  const rows=Object.values(JSON.parse(storage.getItem('studio.clusterGuide')));
  assert.deepEqual(rows,[{profileId:'campus',profileVersion:1,name:'Campus',step:'ssh-login'}]);
  assert.equal(storage.getItem('studio.appliedPreferenceResetId'),'new-guide');
 }finally{h.unmount();}
});
test('a startup snapshot received after a reset cannot restore the previous guide or preferences',async()=>{
 const startup=deferred();
 const h=appWorkerHarness({override:(method,data,standard)=>method==='state'?startup.promise:standard(method,data)});
 try{
  await h.flush();
  const dialog=h.openSettings(),saved={...h.settings,theme:'dark',language:'zh-CN'};
  const directory={directory:'workspace',directoryKind:'workspace'};
  dialog.onPreferencesReset({settings:saved,setupGuide:{...directory,page:'welcome',preferenceResetId:'current-reset'}});await h.flush();
  startup.resolve({settings:{...saved,theme:'light'},setupGuide:{...directory,page:'ready'}});await h.flush();
  assert.equal(guide(h).props.page,'welcome');assert.deepEqual(guide(h).props.settings,saved);
 }finally{h.unmount();}
});
test('one-step progress, skip and voluntary replay do not connect or send a message',async()=>{
 const h=fixture();try{
  await h.flush();assert.equal(guide(h).props.page,'welcome');assert.equal(shell(h).props.inert,true);
  await guide(h).props.onProgress('agent');await h.flush();
  await guide(h).props.onPreferences({agentProvider:'qwen'});await h.flush();
  assert.equal(h.find(n=>n.type==='./Agent').props.setupProviderChoice.provider,'qwen');
  await guide(h).props.onProgress('complete');await h.flush();assert.equal(shell(h).props.inert,undefined);
  help(h).props.onClick();await h.flush();assert.equal(guide(h).props.page,'welcome');
  assert.ok(!h.calls.some(c=>['agent.login','agent.rpc','worker.connect','compute.connection.connect','compute.sshConnection.open','task.execute'].includes(c.method)));
 }finally{h.unmount();}
});
test('failed progress stays on the current page and a pre-existing profile uses the ordinary workspace',async()=>{
 const h=fixture('compute',true);try{
  await h.flush();await assert.rejects(guide(h).props.onProgress('complete'),/write unavailable/);
  assert.equal(guide(h).props.page,'compute');assert.equal(shell(h).props.inert,true);
 }finally{h.unmount();}
 const existing=fixture('complete');try{await existing.flush();assert.throws(()=>guide(existing));help(existing);}finally{existing.unmount();}
});
test('onboarding offers only SSH or Later; choosing Later changes progress without any connection dispatch',async t=>{
 const steps=[],connections=[];
 const h=sshUiHarness(new URL('../../frontend/features/onboarding/SetupAssistant.tsx',import.meta.url),{
  props:{page:'compute',info:{directory:'fixture',directoryKind:'workspace'},settings:{theme:'dark',language:'zh-CN',agentProvider:'codex'},
   onProgress:page=>steps.push(page),onConnect:()=>connections.push(true)},
  modules:{'../../ui/i18n':{languageText:(english,zh,en)=>english?en:zh},'./guide-steps':{setupPages:['welcome','agent','compute','ready'],setupTour:['assets']}},
  invoke:method=>assert.fail('Unexpected onboarding IPC: '+method),
 });
 t.after(h.unmount);await h.flush();
 const choices=h.all().filter(n=>n.props?.['data-control']==='choice');
 assert.equal(choices.length,2);assert.deepEqual(choices.map(n=>n.props['aria-pressed']),[false,true]);
 const label=n=>Array.isArray(n)?n.map(label).join(''):n&&typeof n==='object'?label(n.props?.children):typeof n==='string'?n:'';
 assert.deepEqual(choices.map(label),['远程集群SSH','暂不连接']);
 const next=()=>h.find(n=>n.type==='button'&&n.props?.className==='setup-primary');
 await next().props.onClick();await h.flush();
 assert.deepEqual(steps,['ready']);assert.deepEqual(connections,[]);assert.deepEqual(h.calls,[]);
 choices[0].props.onClick();await h.flush();next().props.onClick();await h.flush();
 assert.deepEqual(steps,['ready']);assert.deepEqual(connections,[true]);assert.deepEqual(h.calls,[]);
});

test('SSH authentication is handed to the terminal and its setup page remains available',async()=>{
 const h=fixture('compute');try{
  await h.flush();guide(h).props.onConnect();await h.flush();
  const chooser=h.find(n=>n.type==='./ComputeConnectionChooser');assert.equal(chooser.props.onLocal,undefined);assert.equal(typeof chooser.props.onSsh,'function');
  chooser.props.onSsh({kind:'ssh',id:'saved-example',version:3,name:'Example',mode:'interactive'});await h.flush();
  assert.equal(shell(h).props.inert,undefined);
  const terminal=h.find(n=>n.type==='./SharedTerminalPanel');
  assert.equal(terminal.props.request.profileId,'saved-example');assert.equal(terminal.props.request.version,3);
  const bubble=h.find(n=>n.type==='./SetupLesson');
  assert.equal(bubble.props.lesson.destination,'ssh-login');assert.throws(()=>help(h));
  bubble.props.onReturn();await h.flush();assert.equal(guide(h).props.page,'compute');
  assert.ok(!h.calls.some(c=>c.method==='compute.sshService.connect'||c.method==='task.execute'));
 }finally{h.unmount();}
});

test('cluster walkthrough restores the chosen tool route and exact saved resource after remount',async()=>{
 const storage=memoryStorage(),first=fixture('compute',false,storage);
 try{
  await first.flush();guide(first).props.onConnect();await first.flush();
  first.find(node=>node.type==='./ComputeConnectionChooser').props.onSsh({kind:'ssh',id:'one-campus',version:2,name:'Campus',mode:'key'});await first.flush();
  first.find(node=>node.type==='./SetupLesson').props.onReturn();await first.flush();
  await guide(first).props.onProgress('ready');await first.flush();
  await guide(first).props.onVisit('resource-tools');await first.flush();
  first.find(node=>node.type==='./ResourceToolSetup').props.onRoute('custom');await first.flush();
  assert.equal(first.find(node=>node.type==='./ResourceToolSetup').props.initialRoute,'custom');
  assert(!first.calls.some(call=>call.method==='tools.resource.start'||call.data?.method==='turn/start'));
 }finally{first.unmount();}
 const second=fixture('compute',false,storage);
 try{
  await second.flush();assert.equal(guide(second).props.clusterGuide.route,'custom');
  await guide(second).props.onVisit('resume-cluster');await second.flush();
  const setup=second.find(node=>node.type==='./ResourceToolSetup');
  assert.deepEqual({id:setup.props.resourceId,version:setup.props.profileVersion,route:setup.props.initialRoute},{id:'ssh:one-campus',version:2,route:'custom'});
  assert(!second.calls.some(call=>call.method==='compute.sshConnection.open'||call.method==='tools.resource.start'||call.data?.method==='turn/start'));
 }finally{second.unmount();}
});

test('setting a new default preserves the open chat and its draft; the setup test starts in the chosen provider',async()=>{
 const h=agentHarness();try{
  await h.flush();h.render({sessionSelection:{nonce:'existing',conversation:conversation('codex','example')}});await h.flush();
  h.type('Keep this draft');const start=h.calls.length;
  h.render({setupProviderChoice:{nonce:'choice',provider:'qwen'}});await h.flush();
  assert.equal(h.textarea().props.value,'Keep this draft');
  assert.equal(h.find(node=>node.props?.['data-testid']==='agent-provider').props.value,'codex');
  assert.ok(!h.calls.slice(start).some(c=>c.method==='agent.disconnect'));
  h.render({sessionSelection:{nonce:'test',new:true,provider:'qwen',initialPrompt:'Reply OK'}});await h.flush();
  assert.equal(h.find(node=>node.props?.['data-testid']==='agent-provider').props.value,'qwen');
  assert.equal(h.textarea().props.value,'Reply OK');assert.ok(!h.calls.slice(start).some(c=>c.data?.method==='turn/start'));
 }finally{h.unmount();}
});

test('a failed conversation handoff keeps the lesson and a successful handoff retains the selected check',async()=>{
 const h=fixture('ready');try{
  await h.flush();await guide(h).props.onVisit('short-check','pydyn-md');await h.flush();
  const bubble=h.find(n=>n.type==='./SetupLesson');assert.deepEqual(bubble.props.lesson,{destination:'short-check',shortCase:'pydyn-md'});
  assert.equal(shell(h).props.inert,undefined);bubble.props.onReturn();await h.flush();
  assert.equal(shell(h).props.inert,true);assert.equal(guide(h).props.page,'ready');
 }finally{h.unmount();}
 const failed=appWorkerHarness({override:async(method,data,standard)=>{
  if(method==='state')return {...await standard(method,data),setupGuide:{page:'agent',directory:'workspace',directoryKind:'workspace'}};
  if(method==='conversation.select')throw Error('Chat unavailable');
  return standard(method,data);
 }});try{
  await failed.flush();await guide(failed).props.onVisit('model-test');await failed.flush();
  assert.equal(shell(failed).props.inert,true);assert.throws(()=>failed.find(n=>n.type==='./SetupLesson'));
 }finally{failed.unmount();}
});
