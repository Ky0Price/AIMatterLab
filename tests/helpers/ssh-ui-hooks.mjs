import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {fixtureStateHooks,compileFixtureComponent,fixtureNotice,loadOperationDiagnostics,fixtureTreeNodes as all} from './frontend-component-loader.mjs';
import * as workerJobFormat from '../../contracts/compute/worker-job-format.mjs';
import * as terminalTabs from '../../frontend/features/terminal/terminal-tabs.mjs';
const compile=file=>compileFixtureComponent(fs.readFileSync(file,'utf8'));
const helper={exports:{}};new Function('module','exports',compile(new URL('../../frontend/features/compute/ssh-connection-types.ts',import.meta.url)))(helper,helper.exports);
const presentation={exports:{}};new Function('module','exports',compile(new URL('../../frontend/features/terminal/ssh-service-presentation.ts',import.meta.url)))(presentation,presentation.exports);
const version=JSON.parse(fs.readFileSync(new URL('../../package.json',import.meta.url),'utf8')).version;
const fixtureEmptyState=({title,body,action,...props})=>({type:'div',props:{...props,children:[title,body,action]}});
const fixtureLoadingState=({busy=true,label,...props})=>busy?{type:'span',props:{...props,children:label}}:null;
export function sshUiHarness(file,{props={},invoke,modules={}}={}){
 const hooks=[],effects=[],calls=[],events=[],errors=[],toasts=[],timers=new Map();let nextTimer=0,cursor=0,dirty=false,disposed=false,tree,currentProps=props;
 const {useState,useRef}=fixtureStateHooks(hooks,()=>cursor++,()=>{dirty=true;});
 const useEffect=(fn,deps)=>{const id=cursor++,old=hooks[id];if(!old||!deps||deps.some((value,index)=>!Object.is(value,old.deps[index]))){const entry={deps,cleanup:old?.cleanup};hooks[id]=entry;effects.push(()=>{entry.cleanup?.();entry.cleanup=fn();});}};
 const useCallback=(fn,deps)=>{const id=cursor++,old=hooks[id];if(!old||deps.some((value,index)=>!Object.is(value,old.deps[index])))hooks[id]={fn,deps};return hooks[id].fn;};
 const jsx=(type,props)=>[fixtureNotice,fixtureEmptyState,fixtureLoadingState].includes(type)?type(props):({type,props}),module={exports:{}};
 const call=async(method,data)=>{calls.push({method,data});if(method==='diagnostics.frontendError')return {reference:version+'@'+data.edgeId,recorded:true};return invoke(method,data);};
 const window={confirm:()=>true,studio:{onEvent:fn=>{events.push(fn);return()=>events.splice(events.indexOf(fn),1);}}};
 const operations=loadOperationDiagnostics(call);
 const reviewHook={exports:{}};
 const require=name=>{
  if(Object.hasOwn(modules,name))return modules[name];
  if(name.endsWith('useServiceUpdateReview'))return reviewHook.exports;
  if(name==='../../api/operation-diagnostics')return operations;
   if(name==='./terminal-tabs.mjs')return terminalTabs;
   if(name==='./TerminalTabs')return {default:'TerminalTabs'};
  if(name.endsWith('/worker-job-format.mjs'))return workerJobFormat;
  if(name.endsWith('WorkspaceMigrationHistory'))return {default:'WorkspaceMigrationHistory'};
  if(name.endsWith('ResourceWorkspaceReview'))return {default:'ResourceWorkspaceReview',sameWorkspaceTarget:(a,b)=>['connectionId','profileId','profileVersion'].every(key=>a[key]===b[key]),workspaceFailureMessage:(error,stage)=>operations.operationErrorMessage({preview:'compute.workspace-preview',confirm:'compute.workspace-confirm',handoff:'terminal.ssh-publish'}[stage],error,helper.exports.sshWorkspaceMessage(error,stage)),previewResourceWorkspace:async({connectionId,profileId,profileVersion})=>{
    const ref={connectionId,profileId,profileVersion};calls.push({method:'compute.resourceWorkspace.preview',data:ref});
    if(currentProps.workspacePreviewError)throw currentProps.workspacePreviewError;
    return currentProps.workspacePreview||{...ref,status:'confirmed',account:'worker',hostname:'fixture',root:'/fixture/AIMatterLab'};
  }};
  if(name==='../../api/compute-resources')return {resourceWorkspaces:{
    preview:data=>call('compute.resourceWorkspace.preview',data),confirm:data=>call('compute.resourceWorkspace.confirm',data),cancel:data=>call('compute.resourceWorkspace.cancel',data),
    reviewMigration:data=>call('compute.resourceWorkspace.reviewMigration',data),migrate:data=>call('compute.resourceWorkspace.migrate',data),migrationHistory:data=>call('compute.resourceWorkspace.migrationHistory',data),
  },managedSshServices:{update:data=>call('compute.managed.updateService',data),status:async data=>{
    calls.push({method:'compute.managed.serviceStatus',data});
    return currentProps.managedService||{...data,...await invoke('compute.sshService.status',{connectionId:data.connectionId})};
  }}};
  if(name==='../../ui/ConfirmDialog')return {useConfirm:()=>currentProps.confirm||(()=>Promise.resolve(true))};
  if(name==='../../ui/Button')return {default:'button'};
  if(name==='../../ui/Notice')return {default:fixtureNotice};
  if(name==='../../ui/States')return {
   EmptyState:fixtureEmptyState,
   LoadingState:fixtureLoadingState,
  };
  if(name==='../../ui/Toast')return {useToast:()=>({show:options=>toasts.push(options),dismiss(){}})};
  return name.endsWith('useManagedResources')?{useManagedResources:()=>currentProps.managed||{resources:[],conversations:[],sources:[]}}:name==='react'?{useState,useRef,useEffect,useCallback}:name==='react/jsx-runtime'?{jsx,jsxs:jsx}:name==='../../api/studio'?{invoke:call}:name.endsWith('ssh-connection-types')?helper.exports:name.endsWith('ssh-service-presentation')?presentation.exports:name==='../../ui/i18n'?{t:value=>value}:new Proxy({},{get:(_target,key)=>String(key)});
 };
 new Function('require','module','exports',compile(new URL('../../frontend/features/compute/useServiceUpdateReview.tsx',import.meta.url)))(require,reviewHook,reviewHook.exports);
 new Function('require','module','exports','window','crypto','requestAnimationFrame','setInterval','clearInterval',compile(file))(require,module,module.exports,window,{randomUUID},()=>0,(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,ms});return id;},id=>timers.delete(id));
 const find=predicate=>all(tree).find(predicate),id=value=>{const node=find(node=>node.props?.['data-testid']===value);if(!node)throw Error('Missing UI node '+value);return node;};
 function render(next={}){currentProps={onError:error=>errors.push(String(error)),...currentProps,...next};cursor=0;dirty=false;tree=module.exports.default(currentProps);}
 async function flush(){for(let index=0;index<15;index++){while(effects.length)effects.shift()();await new Promise(resolve=>setImmediate(resolve));if(dirty&&!disposed)render();}}
 render();return {calls,errors,toasts,id,find,all:()=>all(tree),render,flush,tick:async ms=>{for(const timer of [...timers.values()])if(ms===undefined||timer.ms===ms)timer.fn();await flush();},click:name=>{id(name).props.onClick();render();},change:(name,value)=>{id(name).props.onChange({target:{value}});render();},event:event=>events.forEach(fn=>fn(event)),unmount:()=>{disposed=true;for(const hook of hooks)hook?.cleanup?.();}};
}
