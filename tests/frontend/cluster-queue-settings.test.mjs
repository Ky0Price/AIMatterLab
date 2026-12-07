import {fixtureStateHooks,fixtureControlModule} from '../helpers/frontend-component-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const source=fs.readFileSync(new URL("../../frontend/features/cluster/ClusterQueueSettings.tsx",import.meta.url),'utf8');
const target=(id,usage='owned')=>({id,queue:id+'-q',usage_class:usage,enabled:true,engines:['pydyn.md'],environment:{executables:{python:'/registered/python'},repositories:{},variables:{}},activation:'source /registered/activate',limits:{cpus:4,gpus:1,memory_mb:8192,max_seconds:600}});
function fixture({legacy=false}={}){
 let props,tree,index=0,dirty=false,disposed=false;const hooks=[],effects=[],calls=[],agents=[],errors=[],validity=[];
 const profile={id:'cluster',version:4,queue:'legacy',environment:target('a').environment,activation:'source /registered/activate',limits:target('a').limits,...legacy?{}:{queue_targets:[target('a'),target('b'),target('paid','paid'),target('unknown','unknown')]}};
 const project={id:'old-project',policy:{cluster_queue_policies:{cluster:{allowed_target_ids:[]}}}};
 const {useState,useRef}=fixtureStateHooks(hooks,()=>index++,()=>{dirty=true;}, {notifyUnchanged:true});
 const useEffect=(fn,deps)=>{const i=index++,old=hooks[i];if(!old||deps.some((v,j)=>v!==old.deps[j])){hooks[i]={deps,cleanup:old?.cleanup};effects.push(()=>{hooks[i].cleanup?.();hooks[i].cleanup=fn();});}};
 const api=async(method,path,data)=>{calls.push({method,path,data:structuredClone(data)});if(path==='/api/environments')return [{id:'env',name:'Registered environment',...target('a').environment}];if(path==='/api/engines')return ['pydyn.md','gpumd.md'];throw Error('Unexpected route '+path);};
 const field=({children,error})=>({type:'div',props:{children:[children({'aria-describedby':error?'field-error':undefined}),error]}});
 const jsx=(type,props)=>type===field?field(props):({type,props}),module={exports:{}};
 new Function('require','module','exports','localStorage',ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText)(n=>fixtureControlModule(n)??(n==='react'?{useState,useRef,useEffect}:n==='react/jsx-runtime'?{jsx,jsxs:jsx}:n==="../../api/worker"?{api}:n==="../../ui/Field"?{default:field}:n==="../../ui/i18n"?{t:v=>v,getLanguage:()=>'zh-CN'}:{default:n}),module,module.exports,{getItem:()=>null});
 props={profile,project,worker:true,busy:false,profileDirty:false,visible:true,environmentText:JSON.stringify(profile.environment),probe:{queues:['detected-only']},onTargets:targets=>{props={...props,profile:{...props.profile,queue_targets:targets},profileDirty:true};dirty=true;},onValidity:v=>validity.push(v),onError:e=>errors.push(String(e)),onQueueTest:text=>agents.push(text)};
 function render(changes={}){props={...props,...changes};index=0;dirty=false;tree=module.exports.default(props);return tree;}
 const all=n=>Array.isArray(n)?n.flatMap(all):n&&typeof n==='object'?[n,...all(n.props?.children)]:[];
 function find(predicate){const n=all(tree).find(predicate);assert(n,'Queue UI node missing');return n;}
 const id=value=>find(n=>n.props?.['data-testid']===value),writes=()=>calls.filter(c=>c.method==='POST');
 async function flush(){for(let i=0;i<12;i++){while(effects.length)effects.shift()();await new Promise(r=>setImmediate(r));if(dirty&&!disposed)render();}}
 function unmount(){disposed=true;for(const h of hooks)h?.cleanup?.();}
 render();return {render,find,id,flush,unmount,calls,agents,errors,validity,writes,profile,project,get props(){return props;}};
}
test('an existing project never exposes global queue authorization in the resource editor',async()=>{
 const h=fixture();try{
  await h.flush();assert.throws(()=>h.id('queue-policy-approve'));assert.throws(()=>h.id('queue-allow-a'));
  h.id('queue-account-0').props.onChange({target:{value:'account'}});await h.flush();
  assert.equal(h.props.profile.queue_targets[0].account,'account');
  assert(!h.calls.some(call=>call.path==='/api/projects'));assert.equal(h.writes().length,0);
 }finally{h.unmount();}
});

test('editing queue targets preserves the site walltime rule and omits an empty default duration',async()=>{
 const h=fixture();try{
  const first={...h.props.profile.queue_targets[0],requires_walltime:true,default_seconds:180};
  h.render({profile:{...h.props.profile,queue_targets:[first]}});await h.flush();
  assert.equal(h.id('queue-requires-walltime-0').props.checked,true);assert.equal(h.id('queue-default-seconds-0').props.value,180);
  h.id('queue-account-0').props.onChange({target:{value:'account-a'}});await h.flush();
  assert.equal(h.props.profile.queue_targets[0].default_seconds,180);
  h.id('queue-default-seconds-0').props.onChange({target:{value:'601'}});await h.flush();assert.equal(h.validity.at(-1),false);
  h.id('queue-default-seconds-0').props.onChange({target:{value:''}});await h.flush();assert.equal(h.validity.at(-1),true);
  assert.equal(Object.hasOwn(h.props.profile.queue_targets[0],'default_seconds'),false);
  h.id('queue-requires-walltime-0').props.onChange({target:{checked:false}});await h.flush();
  assert.equal(h.props.profile.queue_targets[0].requires_walltime,false);assert.equal(h.writes().length,0);
  const limit=()=>h.find(node=>node.props?.['aria-label']==='max_seconds 0');
  limit().props.onChange({target:{value:''}});await h.flush();
  assert.equal(limit().props.value,'');assert.equal(Object.hasOwn(h.props.profile.queue_targets[0].limits,'max_seconds'),false);
  h.id('queue-requires-walltime-0').props.onChange({target:{checked:true}});await h.flush();
  h.id('queue-default-seconds-0').props.onChange({target:{value:'3000'}});await h.flush();
  assert.equal(h.props.profile.queue_targets[0].default_seconds,3000);assert.equal(h.validity.at(-1),true);
  const stored={...h.props.profile.queue_targets[0],limits:{...h.props.profile.queue_targets[0].limits,max_seconds:null}};
  h.render({profile:{...h.props.profile,queue_targets:[stored]}});await h.flush();
  assert.equal(limit().props.value,'');assert.equal(h.validity.at(-1),true);
 }finally{h.unmount();}
});
test('detected queue fills an unknown, unapproved draft with registered environment, never saves',async()=>{
 const h=fixture();await h.flush();h.find(n=>n.type==="../compute/QueueChoices").props.onChange('detected-only');await h.flush();const added=h.props.profile.queue_targets.at(-1);assert.equal(added.queue,'detected-only');assert.equal(added.usage_class,'unknown');assert.deepEqual(added.environment,h.profile.environment);assert.equal(added.activation,h.profile.activation);assert.equal(added.engines.length,0);assert.equal(h.writes().length,0);assert.equal(h.validity.at(-1),false);h.unmount();
});

test('a pending environment edit cannot clone a previous environment into a queue target',async()=>{
 const h=fixture({legacy:true});
 try{
  await h.flush();h.render({environmentText:null});
  h.id('queue-add').props.onClick();await h.flush();
  assert.equal(h.props.profile.queue_targets,undefined);
  assert(h.find(node=>node.props?.compact&&String(node.props.children).includes('请先填写有效环境。')));
  assert.equal(h.writes().length,0);
 }finally{h.unmount();}
});
test('bounded test creates natural-language review draft only, bounded by the saved queue',async()=>{
 const h=fixture();await h.flush();assert.equal(h.id('queue-test-0').props.disabled,false);h.id('queue-test-0').props.onClick();assert.equal(h.agents.length,1);assert.match(h.agents[0],/queue_target_id=a/);assert.match(h.agents[0],/"max_seconds":60/);assert.match(h.agents[0],/仅起草，不提交/);assert.equal(h.id('queue-test-2').props.disabled,false);assert.equal(h.id('queue-test-3').props.disabled,false);h.render({project:undefined});await h.flush();h.id('queue-test-2').props.onClick();assert.match(h.agents[1],/queue_target_id=paid/);assert.equal(h.writes().length,0);assert(!h.calls.some(c=>/submit|prepare|probe|auth/.test(c.path)));h.unmount();
});
test('invalid advanced environment blocks save validity and legacy has no opt-in field until edited',async()=>{
 const h=fixture();await h.flush();h.find(n=>n.type==='textarea'&&n.props?.['aria-invalid']===false).props.onChange({target:{value:'{invalid'}});await h.flush();assert.equal(h.validity.at(-1),false);assert.equal(h.writes().length,0);h.unmount();const legacy=fixture({legacy:true});await legacy.flush();assert.equal(legacy.props.profile.queue_targets,undefined);assert.equal(legacy.writes().length,0);legacy.unmount();
});


test('clearing optional scheduler account removes its field instead of storing an invalid empty string',async()=>{
 const h=fixture();await h.flush();h.id('queue-account-0').props.onChange({target:{value:'reviewed-account'}});await h.flush();assert.equal(h.props.profile.queue_targets[0].account,'reviewed-account');h.id('queue-account-0').props.onChange({target:{value:''}});await h.flush();assert.equal(Object.hasOwn(h.props.profile.queue_targets[0],'account'),false);assert.equal(h.writes().length,0);h.unmount();
});
test('saved opt-in cannot escape to legacy; only a new unsaved opt-in has a local cancel action',async()=>{
 const text=n=>Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?text(n.props?.children):typeof n==='string'?n:'';
 const h=fixture();await h.flush();assert.throws(()=>h.find(n=>n.type==='button'&&text(n)==='取消新队列配置'));h.render({canCancelOptIn:true});h.find(n=>n.type==='button'&&text(n)==='取消新队列配置').props.onClick();await h.flush();assert.equal(h.props.profile.queue_targets,undefined);assert.deepEqual(h.project.policy.cluster_queue_policies.cluster.allowed_target_ids,[]);assert.equal(h.writes().length,0);h.unmount();
});


test('remove and re-add draft target id cannot show deleted advanced JSON for a new environment',async()=>{
 const h=fixture();await h.flush();const walk=n=>Array.isArray(n)?n.flatMap(walk):n&&typeof n==='object'?[n,...walk(n.props?.children)]:[];
 const editor=()=>walk(h.find(n=>n.type==='fieldset'&&n.props['aria-label']==='queue-5')).find(n=>n.type==='textarea'&&n.props['aria-invalid']!==undefined);
 h.id('queue-add').props.onClick();await h.flush();editor().props.onChange({target:{value:JSON.stringify({executables:{python:'/draft/deleted/python'}})}});await h.flush();h.id('queue-remove-4').props.onClick();await h.flush();h.id('queue-add').props.onClick();await h.flush();const fresh=h.props.profile.queue_targets.at(-1);assert.equal(fresh.id,'queue-5');assert.equal(fresh.environment.executables.python,'/registered/python');assert.equal(JSON.parse(editor().props.value).executables.python,fresh.environment.executables.python);assert.equal(h.writes().length,0);h.unmount();
});
