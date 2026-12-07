import test from 'node:test';
import assert from 'node:assert/strict';
import {frontendComponentLoader,fixtureControlModule,fixtureStateHooks,fixtureTreeNodes} from '../helpers/frontend-component-loader.mjs';
import * as jsonDraft from '../../frontend/ui/json-draft.mjs';

// Observe the real resource panel's child identity and IPC without an Electron window.
function panelFixture(t,workspaceId){
 const hooks=[],effects=[],events=new Set(),calls=[];let cursor=0,dirty=false,tree;
 const {useState,useRef}=fixtureStateHooks(hooks,()=>cursor++,()=>{dirty=true;});
 const useEffect=(fn,deps)=>{const index=cursor++,previous=hooks[index];if(!previous||deps.some((value,i)=>!Object.is(value,previous.deps[i]))){hooks[index]={deps,cleanup:previous?.cleanup};effects.push(()=>{hooks[index].cleanup?.();hooks[index].cleanup=fn();});}};
 const jsx=(type,props,key)=>({type,props,key});
 const state={workspaceId};
 const invoke=async(method,data)=>{calls.push({method,data});assert.equal(method,'tools.resource.list');return {workspace_id:state.workspaceId,setups:[],targets:[],magus_jobs:[],magus_recipes:[]};};
 const oldWindow=globalThis.window;
 globalThis.window={studio:{onEvent:callback=>{events.add(callback);return()=>events.delete(callback);}}};
 const overrides={react:{useState,useRef,useEffect,useLayoutEffect:useEffect,useCallback:fn=>fn},'react/jsx-runtime':{jsx,jsxs:jsx},
  'lucide-react':{},'../../api/studio':{invoke},'../../ui/i18n':{t:value=>value},'../../ui/json-draft.mjs':jsonDraft,
  './ResourceToolInterfaceEditor':{default:'Interface'},'./MagusResourceJobs':{default:'MagusResourceJobs'},'./MagusResourceInputs':{default:'Inputs'}};
 for(const name of ['../../ui/Button','../../ui/Disclosure','../../ui/Notice','../../ui/States'])overrides[name]=fixtureControlModule(name);
 const Component=frontendComponentLoader(overrides)('frontend/features/tools/ResourceToolSetup.tsx').default;
 function render(){cursor=0;dirty=false;const panel=Component({resourceId:'ssh:fixture',profileVersion:1,resourceName:'Fixture',onClose(){}});tree=panel.type(panel.props);}
 async function flush(){for(let i=0;i<5;i++){while(effects.length)effects.shift()();await new Promise(resolve=>setImmediate(resolve));if(dirty)render();}}
 t.after(()=>{for(const hook of hooks)hook?.cleanup?.();if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;});
 render();return {state,calls,flush,jobs:()=>fixtureTreeNodes(tree).find(node=>node.type==='MagusResourceJobs'),refresh:()=>{for(const callback of events)callback({method:'studio/resourceToolSetupChanged',params:{resource_id:'ssh:fixture'}});}};
}

test('MAGUS child carries the confirmed physical workspace and remounts after a same-profile directory switch',async t=>{
 const f=panelFixture(t,'a'.repeat(64));await f.flush();const original=f.jobs();
 assert.equal(original.props.resource.workspace_id,'a'.repeat(64));
 f.state.workspaceId='b'.repeat(64);f.refresh();await f.flush();const current=f.jobs();
 assert.equal(current.props.resource.workspace_id,'b'.repeat(64));assert.notEqual(current.key,original.key);
 assert.deepEqual(f.calls.map(call=>call.data),Array(f.calls.length).fill({resource_id:'ssh:fixture',profile_version:1}));
});

test('resource panel keeps the legacy MAGUS reference usable when workspace evidence is absent',async t=>{
 const f=panelFixture(t,undefined);await f.flush();assert.deepEqual(f.jobs().props.resource,{resource_id:'ssh:fixture',profile_version:1});
});
