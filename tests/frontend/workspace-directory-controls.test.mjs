import test from 'node:test';
import assert from 'node:assert/strict';
import {appWorkerHarness} from '../helpers/app-worker-hooks.mjs';
import {conversation,memoryStorage} from '../helpers/agent-hooks.mjs';
import {settingsPageHarness} from '../helpers/settings-page-hooks.mjs';
import {primaryDestination,workspaceModule,workspaceSection} from '../../frontend/app/workspace-navigation.mjs';

const findId=(h,id)=>h.find(node=>node.props?.['data-testid']===id);
const countId=(h,id)=>h.findAll().filter(node=>node.props?.['data-testid']===id).length;
const getDialog=(h,title)=>h.find(node=>node.type==='Modal'&&node.props.title===title);
const absent=(h,selector)=>assert.throws(()=>h.find(selector),/not found/);
const change=(input,value)=>input.props.onChange({target:{value}});
function nodes(value){
 if(Array.isArray(value))return value.flatMap(nodes);
 return value&&typeof value==='object'?[value,...nodes(value.props?.children)]:[];
}

for(const [width,collapsed] of [[1440,false],[1440,true],[640,false]])test(`workspace directory and sidebar actions at ${width}, collapsed=${collapsed}`,async t=>{
 const storage=memoryStorage();storage.setItem('studio.section','tools');
 storage.setItem('studio.pinnedTools','["md"]');
 if(collapsed)storage.setItem('studio.sidebarVisible','false');
 const h=appWorkerHarness({storage,width});t.after(h.unmount);await h.flush();
 const home=h.find(node=>node.props?.className==='home-page'),directory=findId(h,'tools-directory');
 assert.equal(storage.getItem('studio.section'),'home');
 assert(nodes(home).includes(directory));
 const preparation=home.props.children.find(node=>node?.props?.className==='home-section home-preparation');
 assert(preparation);
 assert(home.props.children.indexOf(directory)>home.props.children.indexOf(preparation));
 assert(nodes(directory).some(node=>node.props?.['data-testid']==='directory-pinned-tools'));
 for(const id of ['open-tool-md','open-tool-training','open-directory-extensions','open-directory-ssh','open-directory-skills'])assert(nodes(directory).includes(findId(h,id)),id);
 const resources=findId(h,'tool-directory-resources');assert.equal(resources.props.open,true);
 assert.equal(findId(h,'navigate-home').props['aria-current'],'page');
 const visibleNavigation=h.find(node=>node.type==='nav'&&node.props?.hidden===false);
 assert.equal(visibleNavigation.props.className,width>=1180&&!collapsed?'sidebar':'navigation-rail');
 for(const id of ['new-conversation','open-conversation-search','unified-compute-entry'])assert(nodes(visibleNavigation).includes(findId(h,id)),id);
 for(const id of ['navigate-tools','rail-connect-compute','open-conversation-history','new-computation','settings-search-commands'])assert.equal(countId(h,id),0,id);
 await findId(h,'open-tool-training').props.onClick();await h.flush();
 assert.equal(storage.getItem('studio.section'),'tool:training');
 assert.equal(findId(h,'navigate-home').props['aria-current'],'page');
 await h.find(node=>node.props?.id==='training'&&typeof node.props.onNavigate==='function').props.onNavigate('training');await h.flush();
 assert.equal(storage.getItem('studio.section'),'training');
 await findId(h,'navigate-home').props.onClick();await h.flush();findId(h,'tools-directory');

 for(const id of ['navigate-home','navigate-runs','navigate-compute-resources','open-directory-environments']){
  await findId(h,id).props.onClick();await h.flush();
  assert.equal(countId(h,'new-conversation'),1);
  assert.equal(countId(h,'unified-compute-entry'),1);
  const plug=findId(h,'unified-compute-entry'),resource=findId(h,'navigate-compute-resources');
  const [resourceControl,plugControl]=h.find(node=>node.props?.className==='compute-navigation-entry').props.children;
  assert(nodes(resourceControl).includes(resource));assert(nodes(plugControl).includes(plug));
  const before=h.calls.length,section=storage.getItem('studio.section');plug.props.onClick();await h.flush();
  h.find(node=>node.type==='./ComputeConnectionChooser').props.onClose();await h.flush();
  assert.equal(storage.getItem('studio.section'),section);
  assert(h.calls.slice(before).every(call=>call.method==='compute.resource.status'),'Opening the chooser may observe the current resource but never activates or connects one');
  if(id!=='navigate-home'){await findId(h,'navigate-home').props.onClick();await h.flush();}
 }
 const before=h.calls.length;
 await findId(h,'new-conversation').props.onClick();await h.flush();
 const agent=h.find(node=>node.type==='./Agent').props;
 assert.equal(agent.hidden,false);assert.equal(agent.planningMode,false);assert.equal(agent.sessionSelection.new,true);
 assert.equal(h.calls.slice(before).filter(call=>call.method==='conversation.select'&&call.data.new).length,1);
 assert(!h.calls.slice(before).some(call=>['task.create','task.execute','worker.connect','agent.rpc'].includes(call.method)));
});

test('destination compatibility maps only the former directory to Workspace, not tool or record details',()=>{
 for(const id of ['home','tools',null,''])assert.equal(workspaceSection(id),'home');
 for(const id of ['tool:md','training','extensions','ssh','environments','task:save','cluster-run:save','compute-resources'])assert.equal(workspaceSection(id),id);
 assert.equal(workspaceModule('tools'),'home');
 assert.equal(workspaceModule('tool:md'),'md');
 assert.equal(primaryDestination('tool:md'),'home');
 assert.equal(primaryDestination('task:save'),'runs');
 assert.equal(primaryDestination('compute-resources'),'compute-resources');
});

test('settings link and Ctrl+K open the same working command search without saving settings',async t=>{
 let opens=0;const settings=settingsPageHarness({onOpenCommands:()=>opens++});t.after(settings.unmount);
 const link=findId(settings,'settings-search-commands');assert.equal(link.props['aria-keyshortcuts'],'Control+K');link.props.onClick();assert.equal(opens,1);
 const h=appWorkerHarness();t.after(h.unmount);await h.flush();
 absent(h,node=>node.type==='button'&&node.props?.['aria-label']==='搜索与命令');
 const draft=h.openSettings();draft.onChange({...draft.settings,theme:'light'});await h.flush();
 const before=h.calls.length;h.find(node=>node.type==='./SettingsPage').props.onOpenCommands();await h.flush();
 absent(h,node=>node.type==='./SettingsPage');
 change(findId(h,'workspace-command-search'),'工具与资源');await h.flush();
 await nodes(getDialog(h,'搜索与命令')).find(node=>node.type==='button'&&h.text(node)==='工作区').props.onClick();await h.flush();
 findId(h,'tools-directory');assert.equal(countId(h,'workspace-command-search'),0);assert(!h.calls.slice(before).some(call=>call.method==='settings'));
 const next=h.openSettings();assert.equal(next.settings.theme,'dark');
 next.onSavingChange(true);await h.flush();h.pressShortcut('k');await h.flush();assert.equal(countId(h,'workspace-command-search'),0);
 next.onSavingChange(false);await h.flush();assert.equal(h.pressShortcut('k'),true);await h.flush();findId(h,'workspace-command-search');
 change(findId(h,'workspace-command-search'),' GPUMD.NEB ');await h.flush();
 await nodes(getDialog(h,'搜索与命令')).find(node=>node.type==='button'&&h.text(node)==='分子动力学引擎').props.onClick();await h.flush();
 assert.equal(h.storage.getItem('studio.section'),'tool:md');
 assert.equal(h.pressShortcut('k'),true);await h.flush();assert.equal(findId(h,'workspace-command-search').props.value,'');
 assert.equal(h.pressShortcut('k'),true);await h.flush();assert.equal(countId(h,'workspace-command-search'),0);
});

for(const width of [1440,640])test(`conversation search preserves matches, archive and original selection at ${width}`,async t=>{
 const project={id:'compute-project',name:'Surface study',policy:{gpus:[]}};
 const first={...conversation('codex','first'),name:'Copper scan',projectId:project.id,groupId:'one'},other={...conversation('codex','other'),name:'Different chat'},archived={...conversation('codex','old'),name:'Old copper notes',archived:true};
 const chats=[first,other,archived];
 const h=appWorkerHarness({width,historyEnabled:true,override:(method,data,standard)=>{
  if(method==='conversation.list')return chats;
  if(method==='conversation.groups')return [{id:'one',name:'One'}];
  if(method==='worker.request'&&data.target==='/api/projects')return [project];
  if(method==='conversation.select')return chats.find(chat=>chat.id===data.id);
  if(method==='conversation.history.archive')return {...archived,archived:data.archived};
  return standard(method,data);
 }});t.after(h.unmount);await h.flush();
 if(width<1180)assert.equal(h.pressShortcut('b'),true);else findId(h,'open-conversation-search').props.onClick();
 await h.flush();getDialog(h,'搜索会话');
 change(findId(h,'conversation-search-input'),'nothing here');await h.flush();
 assert.match(h.text(findId(h,'conversation-search-results')),/没有匹配的会话/);
 change(findId(h,'conversation-search-input'),'  SURFACE STUDY  ');await h.flush();
 assert.match(h.text(findId(h,'conversation-search-results')),/Copper scan/);
 assert.doesNotMatch(h.text(findId(h,'conversation-search-results')),/Old copper notes|Different chat/);
 change(findId(h,'conversation-search-input'),'  COPPER  ');await h.flush();
 const results=findId(h,'conversation-search-results');
 assert.match(h.text(results),/Copper scan/);assert.match(h.text(results),/Old copper notes/);assert.doesNotMatch(h.text(results),/Different chat/);
 if(width>=1180)assert.match(h.text(findId(h,'conversation-sidebar')),/Different chat/,'modal filter must not hide conversations in the persistent list');
 const messages=nodes(getDialog(h,'搜索会话')).find(node=>node.type==='button'&&h.text(node)==='搜索聊天正文');messages.props.onClick();await h.flush();
 const body=h.find(node=>node.type==='ConversationHistorySearch');assert.deepEqual(body.props.scope,{projectId:null});assert.deepEqual(body.props.conversations,chats);
 if(width<1180){
  assert.equal(h.pressShortcut('b'),true);await h.flush();assert.equal(countId(h,'conversation-search-surface'),0);
  findId(h,'open-conversation-search').props.onClick();await h.flush();
 }else{
  h.find(node=>node.props?.className==='text-button'&&node.props?.['aria-expanded']===true).props.onClick();await h.flush();
 }
 assert.equal(findId(h,'conversation-search-input').props.value,'  COPPER  ');
 nodes(findId(h,'conversation-search-results')).find(node=>node.type==='button'&&h.text(node)==='恢复归档会话').props.onClick();await h.flush();
 assert.deepEqual(h.calls.filter(call=>call.method==='conversation.history.archive').map(call=>call.data),[{id:archived.id,archived:false}]);
 assert.match(h.text(findId(h,'conversation-search-results')),/Old copper notes/);
 nodes(findId(h,'conversation-search-results')).find(node=>node.type==='button'&&h.text(node)==='Copper scan').props.onClick();await h.flush();
 assert.equal(countId(h,'conversation-search-input'),0);assert.equal(h.storage.getItem('studio.conversation'),first.id);
 assert.deepEqual(h.calls.filter(call=>call.method==='conversation.select').map(call=>call.data),[{id:first.id}]);
 findId(h,'open-conversation-search').props.onClick();await h.flush();
 nodes(getDialog(h,'搜索会话')).find(node=>node.type==='button'&&h.text(node)==='搜索聊天正文').props.onClick();await h.flush();
 const scoped=h.find(node=>node.type==='ConversationHistorySearch').props;
 assert.deepEqual(scoped.scope,{projectId:project.id});
 const anchor={conversationId:first.id,turnId:'saved-turn',itemId:'saved-item'};
 scoped.onOpen(anchor);await h.flush();
 const {nonce,...target}=h.find(node=>node.type==='./Agent').props.historyTarget;
 assert(nonce);assert.deepEqual(target,anchor);assert.equal(countId(h,'conversation-search-surface'),0);
 assert.equal(h.calls.filter(call=>call.method==='conversation.select').length,1,'a body hit in the selected chat retains the exact selection');
 assert(!h.calls.some(call=>['conversation.delete','task.execute','task.create'].includes(call.method)));
});
