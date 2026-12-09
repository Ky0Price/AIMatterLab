import {fixtureStateHooks,fixtureControlModule} from '../helpers/frontend-component-loader.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import ts from 'typescript';
import {appWorkerHarness} from "../helpers/app-worker-hooks.mjs";import {deferred,memoryStorage} from "../helpers/agent-hooks.mjs";import {workspacePresentation} from "../../frontend/features/workflows/workspace-presentation.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';

const feedback=h=>h.text(h.find(n=>n.props?.['data-testid']==='manual-refresh-feedback'));
const refreshToasts=h=>h.notifications.filter(entry=>entry.testId==='manual-refresh-feedback');
const oldChat={id:'codex:refresh-owner',provider:'codex',threadId:'refresh-owner',name:'Refresh owner',projectId:null,taskId:null};
function ownedRefresh(override){
 const storage=memoryStorage();storage.setItem('studio.conversation',oldChat.id);
 return appWorkerHarness({storage,override:(method,data,standard)=>{
  if(method==='conversation.list')return [oldChat];
  if(method==='conversation.select'&&data?.id===oldChat.id)return oldChat;
  return override(method,data,standard);
 }});
}
async function changeRefreshOwner(h){
 assert.equal(h.storage.getItem('studio.conversation'),oldChat.id);
 h.find(n=>n.props?.['data-testid']==='new-conversation').props.onClick();
 await h.flush();
 assert(h.calls.some(call=>call.method==='conversation.select'&&call.data?.new===true),'the new owner was selected');
 assert.notEqual(h.storage.getItem('studio.conversation'),oldChat.id);
 assert.throws(()=>feedback(h),'owner change clears pending inline feedback before the old read settles');
}
test('App explicit toolbar and Jobs sync share refresh feedback; startup does not claim manual completion',async()=>{
 const h=appWorkerHarness();await h.flush();assert.throws(()=>feedback(h));
 assert.deepEqual(refreshToasts(h),[]);
 h.find(n=>n.type==='button'&&n.props?.['aria-label']==='刷新').props.onClick();await h.flush();
 const receipt={severity:'success',message:'记录已刷新',testId:'manual-refresh-feedback'};
 assert.deepEqual(refreshToasts(h),[receipt]);assert.throws(()=>feedback(h));
 const before=h.calls.filter(c=>c.method==='worker.request').length;h.find(n=>n.type==='./JobsPage').props.onRefresh();await h.flush();assert.equal(h.calls.filter(c=>c.method==='worker.request').length-before,4);assert.deepEqual(refreshToasts(h),[receipt,receipt]);h.unmount();
 const storage=memoryStorage();storage.setItem('studio.section','assets');const assets=appWorkerHarness({storage});await assets.flush();assert(assets.calls.some(c=>c.method==='worker.request'&&c.data.target==='/api/assets'),'assets are read when the assets section is visible');assets.unmount();
});
test('App refresh partial/all failures do not claim complete and old owner cannot report success',async()=>{
 let fail='',wait=null;const h=ownedRefresh((m,d,standard)=>{if(m==='worker.request'){if(wait&&d.target==='/api/projects')return wait.promise;if(fail==='all'||fail===d.target)throw Error('read failed');}return standard(m,d);});await h.flush();
 const click=()=>h.find(n=>n.type==='button'&&n.props?.['aria-label']==='刷新').props.onClick();
 fail='/api/runs';click();await h.flush();assert.match(feedback(h),/部分记录未刷新/);assert.doesNotMatch(feedback(h),/^记录已刷新/);
 assert.deepEqual(refreshToasts(h),[]);
 fail='all';click();await h.flush();assert.match(feedback(h),/记录刷新失败/);assert.deepEqual(refreshToasts(h),[]);
 fail='';wait=deferred();click();await h.flush();assert.match(feedback(h),/正在同步/);
 const previous=wait;await changeRefreshOwner(h);wait=null;
  previous.resolve([]);await h.flush();assert.throws(()=>feedback(h));assert.deepEqual(refreshToasts(h),[]);
 click();await h.flush();assert.deepEqual(refreshToasts(h),[{severity:'success',message:'记录已刷新',testId:'manual-refresh-feedback'}]);h.unmount();
});

test('19677f5d: manual refresh reports partial reads and discards late feedback from the previous owner', () => checkGenerated(async ({pick})=>{
 let readFailure='',pending;
 const h=ownedRefresh((method,data,standard)=>{
  if(method==='worker.request'&&readFailure===data.target)throw Error('Synthetic inventory read failed');
  if(method==='worker.request'&&data.target==='/api/projects'&&pending)return pending.promise;
  return standard(method,data);
 });
 try{
  await h.flush();
  const click=()=>h.find(node=>node.type==='button'&&node.props?.['aria-label']==='刷新').props.onClick();
  readFailure=pick(['/api/runs','/api/projects','/api/environments']);
  click();await h.flush();assert.match(feedback(h),/部分记录未刷新/);
  readFailure='';pending=deferred();click();await h.flush();assert.match(feedback(h),/正在同步/);
  const previous=pending;await changeRefreshOwner(h);pending=undefined;
  previous.resolve([]);await h.flush();
  assert.throws(()=>feedback(h));assert.deepEqual(refreshToasts(h),[]);
 }finally{pending?.resolve([]);h.unmount();}
}));

function workspaceHarness(invoke){
 const hooks=[],effects=[],errors=[],toasts=[];const toast={show:entry=>toasts.push(entry)};let cursor=0,dirty=false,tree,alive=true,props={task:{id:'one',provider:'codex',threadId:'thread',parameters:{},workspaceChoice:'draft',authoring:{inputRoot:'/owned'}},worker:true,busy:false,onRefresh:()=>{},onError:e=>errors.push(e)};
 const {useState,useRef}=fixtureStateHooks(hooks,()=>cursor++,()=>{dirty=true;}, {notifyUnchanged:true});
 const useEffect=(fn,deps)=>{const i=cursor++,old=hooks[i];if(!old||deps.some((v,j)=>v!==old.deps[j])){hooks[i]={deps,cleanup:old?.cleanup};effects.push(()=>{hooks[i].cleanup?.();hooks[i].cleanup=fn();});}};
 const jsx=(type,props)=>({type,props}),module={exports:{}};const imports={'react':{useState,useRef,useEffect},'react/jsx-runtime':{jsx,jsxs:jsx},"../../api/studio":{invoke},"../../ui/i18n":{t:x=>x},"./workspace-presentation.mjs":{workspacePresentation},"../../ui/Toast":{useToast:()=>toast}};
 const code=ts.transpileModule(fs.readFileSync(new URL("../../frontend/features/workflows/WorkspacePanel.tsx",import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','module','exports',code)(name=>imports[name]||fixtureControlModule(name)||new Proxy({default:name},{get:(o,k)=>o[k]||String(k)}),module,module.exports);
 function render(){cursor=0;dirty=false;tree=module.exports.default(props);}const all=n=>Array.isArray(n)?n.flatMap(all):n&&typeof n==='object'?[n,...all(n.props?.children)]:[];const text=n=>Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?text(n.props?.children):n==null||typeof n==='boolean'?'':String(n);const find=p=>{const n=all(tree).find(p);assert(n);return n;};
 async function flush(){for(let i=0;i<12;i++){while(effects.length)effects.shift()();await new Promise(r=>setImmediate(r));if(dirty&&alive)render();}}
 render();return{flush,find,text,errors,toasts,change:next=>{props={...props,...next};render();},unmount:()=>{alive=false;hooks.forEach(h=>h.cleanup?.());}};
}
test('Workspace manual refresh announces current empty-list completion; failed and superseded reads do not',async()=>{
 let answer={status:'ready',taskId:'one',workspaces:[]};const h=workspaceHarness(async()=>{if(answer instanceof Error)throw answer;return answer;});await h.flush();const status=()=>h.find(n=>n.props?.['data-testid']==='workspace-list-state');assert.equal(status().props['aria-live'],undefined);assert.equal(h.toasts.length,0);
 const click=()=>h.find(n=>n.type==='button'&&h.text(n)==='刷新工作区列表').props.onClick();click();await h.flush();assert.match(h.text(status()),/工作区列表已刷新 · /);assert.deepEqual(h.toasts,[{message:'工作区列表已刷新'}]);
 answer=new Error('failed');click();await h.flush();assert.match(status().props.title,/读取失败/);assert.equal(h.toasts.length,1);
 answer={status:'superseded',taskId:'one'};status().props.action.props.onClick();await h.flush();assert.match(h.text(status()),/待刷新/);assert.doesNotMatch(h.text(status()),/已刷新/);answer={status:'ready',taskId:'two',workspaces:[]};h.change({task:{id:'two',provider:'codex',threadId:'second',parameters:{},workspaceChoice:'draft',authoring:{inputRoot:'/second'}}});await h.flush();assert.match(h.text(status()),/已读取/);assert.doesNotMatch(h.text(status()),/已刷新/);h.unmount();
});
test('Workspace late previous-task result cannot acquire a refresh receipt for the new task',async()=>{
 const old=deferred();const h=workspaceHarness((_m,d)=>d.taskId==='one'?old.promise:Promise.resolve({status:'ready',taskId:'two',workspaces:[]}));await h.flush();h.change({task:{id:'two',provider:'codex',threadId:'second',parameters:{},workspaceChoice:'draft',authoring:{inputRoot:'/second'}}});await h.flush();old.resolve({status:'ready',taskId:'one',workspaces:[{id:'OLD'}]});await h.flush();assert.doesNotMatch(h.text(h.find(n=>n.props?.['data-testid']==='workspace-choice')),/OLD|已刷新/);h.unmount();
});
for(const transition of ['workspace-ABA','offline-online'])test('Workspace abandoned manual ticket does not survive '+transition,async()=>{
 const pending=deferred();let reads=0;const h=workspaceHarness(()=>{reads++;return reads===2?pending.promise:Promise.resolve({status:'ready',taskId:'one',workspaces:[]});});
 await h.flush();h.find(n=>n.type==='button'&&h.text(n)==='刷新工作区列表').props.onClick();await h.flush();assert.equal(reads,2);
 if(transition==='workspace-ABA'){
  const task={id:'one',provider:'codex',threadId:'thread',parameters:{},workspaceChoice:'draft',authoring:{inputRoot:'/owned'}};
  h.change({task:{...task,workspace:{id:'B'}}});await h.flush();h.change({task});
 }else{h.change({worker:false});await h.flush();h.change({worker:true});}
 await h.flush();const status=()=>h.text(h.find(n=>n.props?.['data-testid']==='workspace-list-state'));
 assert.match(status(),/已读取/);assert.doesNotMatch(status(),/已刷新/);
 pending.resolve({status:'ready',taskId:'one',workspaces:[{id:'abandoned'}]});await h.flush();assert.match(status(),/已读取/);assert.doesNotMatch(h.text(h.find(n=>n.props?.['data-testid']==='workspace-choice')),/abandoned|已刷新/);h.unmount();
});
