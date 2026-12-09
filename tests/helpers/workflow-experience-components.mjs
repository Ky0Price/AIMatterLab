import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import * as reactJsx from 'react/jsx-runtime';
import * as icons from 'lucide-react';
import {compileFixtureComponent,fixtureControlModule,fixtureDisclosure,fixtureNotice,fixtureStateNode,fixtureStates,loadFrontendI18n,fixtureTreeNodes as all,fixtureTreeText as text} from './frontend-component-loader.mjs';

// The repository's Node runner supports synchronous require of ESM. Keep the
// owner's module graph (including JSON import attributes) intact rather than
// transpiling it to CJS. Mutable renderer stores remain per environment below.
const nodeRequire=createRequire(import.meta.url);
export const agentTaskPage='frontend/features/workflows/AgentTaskPage.tsx';
export function agentTaskPageProps(task,props={}){
 return {task,worker:true,runSourceScope:'fixture-source',environments:[],theme:'dark',onError:error=>{throw error;},onRun(){},onCluster(){},onSetup(){},onReview(){},onRefresh(){},onAgent(){},onReplace(){},onDeploy(){},...props};
}

// Page and editor state, selectors, hooks, clients and draft stores are real. The
// interactive harness mounts one component at a time; its child props are the
// boundary to mount another view or drive that view's callback. It has no browser.
export function workflowExperienceEnvironment(invoke=async method=>{throw Error('Unexpected IPC '+method);},timers={setTimeout,clearTimeout},{ssr=false}={}){
 const modules=new Map();let active,nextInstance=0;
 const frames=[],toasts=[],dismissedToasts=new Set();
 const toast={show:options=>toasts.push(options),dismiss:id=>dismissedToasts.add(id)};
 const storage=Object.create(null);Object.defineProperties(storage,{getItem:{value:key=>storage[key]??null},setItem:{value:(key,value)=>{storage[key]=String(value);}},removeItem:{value:key=>{delete storage[key];}},key:{value:index=>Object.keys(storage)[index]??null},length:{get:()=>Object.keys(storage).length}});
 const noEventSubscription=()=>()=>{};
 const window={addEventListener(){},removeEventListener(){},studio:{invoke,onEvent:noEventSubscription}};
 const frame=callback=>{frames.push(callback);return callback;};
 const cancelFrame=callback=>{const index=frames.indexOf(callback);if(index>=0)frames.splice(index,1);};
 // These tests only send ASCII identifier tokens to CSS.escape. Fail on a
 // different grammar instead of claiming a general DOM/CSS implementation.
 const css={escape:value=>{assert.match(value,/^[A-Za-z_][\w.:-]*$/,'fixture selector token');return value.replace(/[.:]/g,'\\$&');}};
 class DetailsElement {}
 const sameDeps=(left,right)=>!!left&&!!right&&left.length===right.length&&left.every((value,i)=>Object.is(value,right[i]));
 function slot(kind,init){
  const h=active;
  assert(h,'A fixture hook must run inside a mounted component');
  const i=h.cursor++,item=h.hooks[i]??={kind,...init(h,i)};
  assert.equal(item.kind,kind,`Hook slot ${i} changed in ${h.file}`);
  return item;
 }
 function effect(kind,fn,deps){
  const item=slot(kind,()=>({}));
  if(!sameDeps(deps,item.deps)){
   item.deps=deps;
   // Only the latest uncommitted render owns this slot's effect.
   const ticket=Symbol();item.ticket=ticket;
   active[kind].push(()=>{if(item.ticket===ticket){item.cleanup?.();item.cleanup=fn();}});
  }
 }
 function memo(kind,fn,deps){
  const item=slot(kind,()=>({}));
  if(!sameDeps(deps,item.deps)){item.value=fn();item.deps=deps;}
  return item.value;
 }
 const react={
  createContext:React.createContext,
  useState(initial){const item=slot('state',h=>({value:typeof initial==='function'?initial():initial,set:next=>{
   if(h.disposed)return;
   const value=typeof next==='function'?next(item.value):next;
   if(!Object.is(value,item.value)){item.value=value;h.dirty=true;}
  }}));return [item.value,item.set];},
  useRef:initial=>slot('ref',()=>({ref:{current:initial}})).ref,
  useId:()=>slot('id',(h,i)=>({value:`fixture-${h.id}-${i}`})).value,
  useEffect:(fn,deps)=>effect('effects',fn,deps),
  useLayoutEffect:(fn,deps)=>effect('layout',fn,deps),
  useMemo:(fn,deps)=>memo('memo',fn,deps),
  useCallback:(fn,deps)=>memo('callback',()=>fn,deps),
  useSyncExternalStore(subscribe,snapshot){
   const h=active,item=slot('externalStore',()=>({}));
   item.snapshot=snapshot;item.value=snapshot();
   if(item.subscribe!==subscribe){
    item.subscribe=subscribe;
    h.effects.push(()=>{
     const check=()=>{if(!Object.is(item.value,item.snapshot()))h.dirty=true;};
     item.cleanup?.();item.cleanup=subscribe(check);check();
    });
   }
   return item.value;
  },
 };
 const field=({children})=>children({id:'fixture-field'}); // Legacy render prop, not a mounted hook instance.
 const bar=({status,children,...props})=>({type:'div',props:{...props,children:[status,children]}});
 const create=(type,props,key)=>[fixtureDisclosure,fixtureNotice,field,bar].includes(type)?type(props):Object.values(fixtureStates).includes(type)?fixtureStateNode(type,props):({type,props,key});
 const jsx={jsx:create,jsxs:create,Fragment:'Fragment'};
 const messages=loadFrontendI18n(storage);
 // Load the actual page-bound components that supply named exports or whose
 // props are inspected by these cases. Purely visual child views can stay opaque.
 const interactiveIncludes=new Set(['WorkflowRoadmap','RoadmapGraphic','PygasTaskComposer','WorkflowInvocationEditor','ScientificParameterEditor','EvidenceSelection','LocalInputReview']);
 const observedRead=path.resolve('frontend/api/observed-read.mjs');
 function load(file,{sourceOverride}={}){
  const filename=path.resolve(file);
  // ObservedRead's default scheduler closes over its module realm. Compile that
  // standalone source with the fixture clock; other ESM uses the real loader.
  if(filename.endsWith('.mjs')&&filename!==observedRead)return nodeRequire(filename);
  if(modules.has(filename))return modules.get(filename).exports;
  const compiled=compileFixtureComponent(fs.readFileSync(sourceOverride??filename,'utf8'),filename.endsWith('.mjs')?filename+'.ts':filename);
  const module={exports:{}};modules.set(filename,module);
  const require=name=>{
   const leaf=name.split('/').at(-1),base=path.resolve(path.dirname(filename),name);
   if(name==='react')return ssr?React:react;
   if(name==='react/jsx-runtime')return ssr?reactJsx:jsx;
   if(name==='lucide-react')return ssr?icons:new Proxy({},{get:(_target,key)=>key});
   if(name.endsWith('.css'))return {};
   if(leaf==='i18n'&&name.startsWith('.'))return messages;
   // Run detail (including its deferred chart/structure assets) is never
   // mounted by these page SSR cases; the run view has its own checks.
   if(ssr&&filename===path.resolve(agentTaskPage)&&leaf==='RunDetail')return {default:()=>assert.fail('RunDetail is outside this SSR case')};
   if(!ssr){
    if(leaf==='Field')return {default:field};
    if(leaf==='ActionBar')return {default:bar};
    if(leaf==='Disclosure')return {default:fixtureDisclosure};
    if(leaf==='Notice')return {default:fixtureNotice};
    if(leaf==='Toast')return {useToast:()=>toast,UNDO_TOAST_DURATION:8000};
    if(leaf==='Tooltip')return {default:name,HelpTip:'HelpTip'};
    if(/\/States$/.test(name))return fixtureStates;
    const control=fixtureControlModule(name);if(control)return control;
    if(leaf==='CustomCvNumericScope'){
     // Numeric-scope behavior has separate coverage; don't replace its predicate.
     return {...load(base+'.tsx'),default:'CustomCvNumericScope'};
    }
    if(leaf==='ParameterFields')return {...load(base+'.tsx'),ParameterFields:'ParameterFields',GroupedParameterFields:'GroupedParameterFields'};
   }
   if(!name.startsWith('.'))return nodeRequire(name);
   if(name.endsWith('.mjs'))return load(base);
   if(name.endsWith('.json')){
    if(!modules.has(base)){
     const value=JSON.parse(fs.readFileSync(base,'utf8'));
     modules.set(base,{exports:{...value,default:value}});
    }
    return modules.get(base).exports;
   }
   if(fs.existsSync(base+'.ts'))return load(base+'.ts');
   if(fs.existsSync(base+'.tsx')){
    if(ssr||interactiveIncludes.has(leaf))return load(base+'.tsx');
    return {default:name};
   }
   throw Error('Unresolved workflow fixture import '+name+' in '+filename);
  };
  try{
   new Function('require','module','exports','localStorage','window','setTimeout','clearTimeout','requestAnimationFrame','cancelAnimationFrame','CSS','HTMLDetailsElement',compiled)(
    require,module,module.exports,storage,window,timers.setTimeout,timers.clearTimeout,frame,cancelFrame,css,DetailsElement);
  }catch(error){modules.delete(filename);throw error;}
  return module.exports;
 }
 function mount(file,props,name='default',options){
  assert(!ssr,'Use React SSR for the server fixture');
  const Component=load(file,options)[name];
  assert.equal(typeof Component,'function',`Missing component export ${name} in ${file}`);
  const h={file,id:++nextInstance,hooks:[],layout:[],effects:[],cursor:0,dirty:true,tree:null,props,disposed:false};
  function render(){
   assert(!h.disposed,'Cannot render an unmounted fixture');
   active=h;h.cursor=0;h.dirty=false;
   try{h.tree=Component(h.props);assert.equal(h.cursor,h.hooks.length,`Hook count changed in ${file}`);}
   finally{active=null;}
  }
  const find=predicate=>{const node=all(h.tree).find(predicate);assert(node,'fixture target exists in '+file);return node;};
  async function flush(){
   for(let i=0;i<16;i++){
    while(!h.disposed&&(h.layout.length||h.effects.length))(h.layout.length?h.layout:h.effects).shift()();
    await new Promise(resolve=>setImmediate(resolve));
    if(!h.dirty||h.disposed)return;
    render();
   }
   throw Error('Fixture did not settle: '+file);
  }
  function unmount(){
   if(h.disposed)return;
   h.disposed=true;h.layout.length=0;h.effects.length=0;
   for(const hook of h.hooks)hook.cleanup?.();
  }
  render();return {flush,unmount,find,text,render,props:patch=>{h.props={...h.props,...patch};render();},button:label=>find(node=>node.type==='button'&&text(node)===label),id:id=>find(node=>node.props?.['data-testid']===id),nodes:()=>all(h.tree)};
 }
 return {mount,load,storage,messages,frames,toasts,dismissedToasts};
}
export {deferred} from './frontend-component-loader.mjs';
