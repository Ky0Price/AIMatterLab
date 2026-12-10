import {frontendComponentLoader,fixtureStateHooks,fixtureControlModule,fixtureTreeNodes as nodes,fixtureTreeText as text} from '../helpers/frontend-component-loader.mjs';
const magusText=frontendComponentLoader()('frontend/ui/magus-text.ts');
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {registerManagedRunRecords} from '../../desktop/platform/managed-run-records.mjs';

const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function mount(file,initial,dispatch=async()=>{}){
 const hooks=[],effects=[],timers=new Map(),calls=[],errors=[];let cursor=0,dirty=false,tree,props=initial,disposed=false,now=100000,timerId=0;
 const {useState,useRef}=fixtureStateHooks(hooks,()=>cursor++,()=>{dirty=true;});
 const useEffect=(fn,deps)=>{const i=cursor++,old=hooks[i];if(!old||deps.some((value,j)=>!Object.is(value,old.deps[j]))){hooks[i]={deps,cleanup:old?.cleanup};effects.push(()=>{hooks[i].cleanup?.();hooks[i].cleanup=fn();});}};
 const jsx=(type,props)=>({type,props});
 const api=async(method,target,data,_scope,expectedSourceId)=>{calls.push({method,target,data,expectedSourceId});return dispatch(target,data);};
 const require=name=>name.endsWith('/MagusCollectedFixedModel')?{fixedReport:()=>null}:name.endsWith('/MagusParallelSearch')?{isPa:()=>false}:name.endsWith('/MagusSharedMtp')?{isMtpRecipe:()=>false}:name.endsWith('/magus-text')?magusText:fixtureControlModule(name)??(name==='react'?{useState,useRef,useEffect}:name==='react/jsx-runtime'?{jsx,jsxs:jsx}:name==='lucide-react'?new Proxy({},{get:(_,key)=>key}):name.endsWith('/i18n')||name==='./i18n'?{t:value=>value}:name.endsWith('/worker')?{api}:name.endsWith('/LoadingFeedback')?{default:'LoadingFeedback'}:{});
 const compiled=ts.transpileModule(fs.readFileSync(new URL('../../frontend/'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,module={exports:{}};
 const FakeDate=new Proxy(Date,{get:(target,key)=>key==='now'?()=>now:Reflect.get(target,key)});
 new Function('require','module','exports','Date','setInterval','clearInterval',compiled)(require,module,module.exports,FakeDate,fn=>{timers.set(++timerId,fn);return timerId;},id=>timers.delete(id));
 function render(next={}){props={...props,...next,onError:error=>errors.push(error)};cursor=0;dirty=false;tree=module.exports.default(props);}
 async function flush(){for(let i=0;i<10;i++){while(effects.length)effects.shift()();await new Promise(resolve=>setImmediate(resolve));if(dirty&&!disposed)render();}}
 const find=predicate=>{const value=nodes(tree).find(predicate);assert(value,'component node exists');return value;};
 const button=label=>find(node=>node.type==='button'&&(typeof label==='string'?text(node)===label:label.test(text(node))));
 function unmount(){disposed=true;for(const hook of hooks)hook?.cleanup?.();}
 render();return {render,flush,find,button,calls,errors,timers,text:()=>text(tree),nodes:()=>nodes(tree),advance:async ms=>{now+=ms;for(const fn of timers.values())fn();await flush();},unmount};
}

test('loading feedback acknowledges immediately, preserves real elapsed time across stages, and clears timers',async()=>{
 const h=mount('ui/LoadingFeedback.tsx',{busy:true,label:'Connecting',phase:'Checking identity'});
 try{await h.flush();assert.match(h.text(),/Connecting · Checking identity/);assert.equal(h.find(node=>node.props?.['aria-busy']).props['aria-busy'],'true');assert.equal(h.find(node=>node.props?.role==='status').props['aria-live'],'polite');assert(!h.nodes().some(node=>node.type==='progress'));
  await h.advance(2300);assert.match(h.text(),/2 秒/);h.render({phase:'Reading environments'});await h.flush();await h.advance(2100);assert.match(h.text(),/4 秒/);
  h.render({busy:false});await h.flush();assert.equal(h.text(),'');assert.equal(h.timers.size,0);
  h.render({busy:true});await h.flush();assert.doesNotMatch(h.text(),/4 秒/);
 }finally{h.unmount();}assert.equal(h.timers.size,0);
});

test('measured progress uses confirmed counters only and backend start time remains authoritative',async()=>{
 const h=mount('ui/LoadingFeedback.tsx',{busy:true,label:'Transfer',startedAt:93000,progress:{completed:5,total:20}});
 try{await h.flush();assert.match(h.text(),/7 秒/);assert.equal(h.find(node=>node.type==='progress').props.value,5);assert.equal(h.find(node=>node.type==='progress').props.max,20);
  for(const progress of [{completed:2,total:0},{completed:-1,total:20},{completed:21,total:20},{completed:NaN,total:20}]){h.render({progress});await h.flush();assert(!h.nodes().some(node=>node.type==='progress'));}
 }finally{h.unmount();}
});

const collection={files:[{id:'a',name:'a.txt',size:3,sha256:'a'.repeat(64)},{id:'b',name:'b.txt',size:3,sha256:'b'.repeat(64)}],manifest:{transfer_status:'passed'}};
test('result collection gives immediate feedback and blocks repeated clicks before rerender',async()=>{
 const gate=deferred(),h=mount('features/cluster/ClusterResults.tsx',{run:{id:'run-a',status:'succeeded'}},()=>gate.promise);
 try{await h.flush();const click=h.button('回收结果').props.onClick;click();click();await h.flush();assert.equal(h.calls.length,1);assert(h.button('回收中…').props.disabled);assert(h.find(node=>node.props?.label==='正在回收并校验结果…').props.busy);
  gate.resolve(collection);await h.flush();assert.match(h.text(),/回收完成/);assert.equal(h.button('回收结果').props.disabled,false);
 }finally{h.unmount();}
});

test('reopened read-only history lists and previews existing files only for the verified service and project',async t=>{
 const run={id:'r',project_id:'p',cluster_id:'c',collection_ids:['manifest'],status:'succeeded'},identity={run_id:'r',project_id:'p',cluster_id:'c'};
 const source='a'.repeat(64),other='b'.repeat(64),late=deferred(),file=collection.files[0];
 let lists=0;
 const h=mount('features/cluster/ClusterResults.tsx',{run,sourceId:source,readOnly:true},(_target,data)=>{
  if(data.list)return ++lists===1?{...identity,files:[file]}:late.promise;
  return {name:file.name,size:file.size,sha256:file.sha256,artifact_id:file.id,text:'existing file'};
 });
 t.after(h.unmount);await h.flush();const collect=h.button('回收结果');
 assert.equal(collect.props.disabled,true);collect.props.onClick();const inspect=h.button(/^a\.txt/).props.onClick;inspect();await h.flush();
 assert.deepEqual(h.calls.map(call=>[call.target,call.data,call.expectedSourceId]),[
  ['/api/cluster/result',{...identity,list:true},source],['/api/cluster/result',{...identity,name:file.name},source]]);
 assert.match(h.text(),/existing file/);h.render({sourceId:other});inspect();await h.flush();
 assert.doesNotMatch(h.text(),/existing file|a\.txt/);h.render({connected:false});await h.flush();
 late.resolve({...identity,files:[file]});await h.flush();assert.doesNotMatch(h.text(),/existing file|a\.txt/);assert.equal(h.calls.length,3);
});

test('historical cluster result list and preview use the selected desktop service even when another worker is active',async t=>{
 const handlers=new Map(),requests=[],sourceId='a'.repeat(64),identity={run_id:'r',project_id:'p',cluster_id:'c'};
 const ref={profileId:'profile',connectionId:'connection',profileVersion:2};
 const file=collection.files[0];
 const source={id:sourceId,generation:'gen',request:async(method,route,data)=>{
  requests.push({method,route,data});
  return data.list?{...identity,files:[file]}:{name:file.name,size:file.size,sha256:file.sha256,artifact_id:file.id,text:'original source'};
 }};
 registerManagedRunRecords({handle:(name,fn)=>handlers.set(name,fn),desktopRunSource:()=>source});
 const read=handlers.get('compute.managed.readRun');
 const readRun=operation=>read({...ref,sourceId,generation:'gen',...operation});
 const run={id:'r',project_id:'p',cluster_id:'c',collection_ids:['manifest'],status:'succeeded'};
 const h=mount('features/cluster/ClusterResults.tsx',{run,sourceId,readOnly:true,readRun},()=>assert.fail('Global worker used'));
 t.after(h.unmount);
 await h.flush();
 h.button(/^a\.txt/).props.onClick();
 await h.flush();
 assert.match(h.text(),/original source/);
 assert.deepEqual(requests,[
  {method:'POST',route:'/api/cluster/result',data:{...identity,list:true}},
  {method:'POST',route:'/api/cluster/result',data:{...identity,name:file.name}},
 ]);
 assert.equal(h.button('回收结果').props.disabled,true);
 assert.equal(h.calls.length,0);
 source.generation='replacement';
 await assert.rejects(readRun({kind:'cluster',operation:'registeredFiles',runId:'r',projectId:'p',clusterId:'c'}),/service_changed/);
 assert.equal(requests.length,2);
});

test('only successful explicit inspection refreshes activity for the matching worker source',async()=>{
 const handlers=new Map(),updates=[],requests=[],sourceId='a'.repeat(64);
 const ref={profileId:'profile',connectionId:'connection',profileVersion:2};
 let result={id:'owned',status:'succeeded'};
 const source={id:sourceId,generation:'gen',request:async(_method,path)=>{requests.push(path);return result;}};
 registerManagedRunRecords({handle:(name,fn)=>handlers.set(name,fn),desktopRunSource:()=>source,onInspect:value=>updates.push(value)});
 const check=operation=>handlers.get('compute.managed.readRun')({...ref,sourceId,generation:'gen',kind:'cluster',operation,runId:'owned'});
 await check('observation');await check('log');
 assert.deepEqual(updates,[]);
 assert.equal((await check('inspect')).status,'succeeded');
 result={id:'foreign',status:'succeeded'};
 await check('inspect');
 assert.deepEqual(requests,['/api/cluster/observation','/api/cluster/log','/api/cluster/status','/api/cluster/status']);
 assert.deepEqual(updates,[sourceId]);
});

test('downgrading cluster access clears writable observations and rejects old callbacks and mismatched lists',async t=>{
 const run={id:'r',project_id:'p',cluster_id:'c',collection_ids:['manifest'],status:'succeeded'};
 const h=mount('features/cluster/ClusterResults.tsx',{run,sourceId:'a'.repeat(64)},(target,data)=>target.endsWith('/collect')?collection:{run_id:'r',project_id:'other',cluster_id:'c',files:[{...collection.files[0],name:'foreign.log'}]});
 t.after(h.unmount);await h.flush();const collect=h.button('回收结果').props.onClick;collect();await h.flush();const inspect=h.button(/^a\.txt/).props.onClick;
 h.render({readOnly:true});collect();inspect();await h.flush();
 assert.doesNotMatch(h.text(),/a\.txt|foreign\.log/);assert.match(h.text(),/未能读取已登记/);
 assert.equal(h.calls.filter(call=>call.target.endsWith('/collect')).length,1);assert(!h.calls.some(call=>call.data.name));
});

for(const outcome of ['success','failure'])test('a superseded result preview '+outcome+' cannot replace the selected file or report an old error',async()=>{
 const a=deferred(),b=deferred(),h=mount('features/cluster/ClusterResults.tsx',{run:{id:'run-a',status:'succeeded'}},(target,data)=>target.endsWith('/collect')?Promise.resolve(collection):data.name==='a.txt'?a.promise:b.promise);
 try{await h.flush();h.button('回收结果').props.onClick();await h.flush();const inspectA=h.button(/^a\.txt/).props.onClick;inspectA();inspectA();await h.flush();assert.equal(h.calls.filter(call=>call.target.endsWith('/result')).length,1);
  h.button(/^b\.txt/).props.onClick();await h.flush();assert(h.find(node=>node.props?.label==='正在读取结果预览…').props.busy);
  b.resolve({name:'b.txt',text:'CURRENT PREVIEW'});await h.flush();if(outcome==='success')a.resolve({name:'a.txt',text:'STALE PREVIEW'});else a.reject(Error('STALE ERROR'));await h.flush();assert.match(h.text(),/CURRENT PREVIEW/);assert.doesNotMatch(h.text(),/STALE/);assert.deepEqual(h.errors,[]);
 }finally{h.unmount();}
});

test('old-run collection cannot replace a new run or clear its pending feedback',async()=>{
 const a=deferred(),b=deferred(),h=mount('features/cluster/ClusterResults.tsx',{run:{id:'run-a',status:'succeeded'}},(_target,data)=>data.run_id==='run-a'?a.promise:b.promise);
 try{await h.flush();h.button('回收结果').props.onClick();await h.flush();h.render({run:{id:'run-b',status:'succeeded'}});await h.flush();h.button('回收结果').props.onClick();await h.flush();a.resolve(collection);await h.flush();assert(h.button('回收中…').props.disabled);assert.doesNotMatch(h.text(),/回收完成/);b.resolve({...collection,files:[]});await h.flush();assert.match(h.text(),/回收完成/);assert.deepEqual(h.errors,[]);
 }finally{h.unmount();}
});

test('result collection from an earlier connection cannot publish after reconnecting to the same run id',async()=>{
 const old=deferred(),current=deferred();let collections=0;
 const h=mount('features/cluster/ClusterResults.tsx',{run:{id:'same-run',status:'succeeded'},connected:true,workerGeneration:1},()=>++collections===1?old.promise:current.promise);
 try{
  await h.flush();h.button('回收结果').props.onClick();await h.flush();
  h.render({connected:false});await h.flush();
  const offline=h.button('回收结果');assert.equal(offline.props.disabled,true);offline.props.onClick();
  assert.equal(h.calls.length,1);
  h.render({connected:true,workerGeneration:2});await h.flush();h.button('回收结果').props.onClick();await h.flush();
  old.resolve(collection);await h.flush();
  assert.equal(h.button('回收中…').props.disabled,true);assert.doesNotMatch(h.text(),/回收完成/);
  current.resolve({...collection,files:[]});await h.flush();
  assert.match(h.text(),/回收完成/);assert.equal(h.errors.length,0);
 }finally{h.unmount();}
});

test('MAGUS resource results stay on their explicit callback and never use the global worker',async t=>{
 const calls=[],file=collection.files[0],run={id:'r',project_id:'p',cluster_id:'c',status:'succeeded'};
 const access=async(action,name,frame)=>{calls.push({action,name,frame});return action==='collect'?collection:{name:file.name,text:'resource-private result',sha256:file.sha256,size:file.size};};
 const h=mount('features/cluster/ClusterResults.tsx',{run,access},()=>assert.fail('Global worker used'));
 t.after(h.unmount);await h.flush();h.button('回收结果').props.onClick();await h.flush();h.button(/^a\.txt/).props.onClick();await h.flush();
 assert.match(h.text(),/resource-private result/);assert.deepEqual(calls,[{action:'collect',name:undefined,frame:undefined},{action:'result',name:file.name,frame:undefined}]);assert.equal(h.calls.length,0);
});

test('read-only managed MAGUS trajectories retain the original-source file reader',async t=>{
 const trajectory={id:'traj',name:'simulation/out.traj',size:12,sha256:'b'.repeat(64)},frames={id:'frames',name:'simulation/magus-frames.jsonl',size:13,sha256:'c'.repeat(64)};
 const run={id:'r',project_id:'p',cluster_id:'c',status:'succeeded',collection_ids:['saved']},calls=[];
 const readRun=async operation=>{calls.push(operation);return operation.operation==='registeredFiles'?{run_id:'r',project_id:'p',cluster_id:'c',files:[trajectory,frames]}:{name:trajectory.name,artifact_id:trajectory.id,sha256:trajectory.sha256,size:trajectory.size,text:'original trajectory preview'};};
 const h=mount('features/cluster/ClusterResults.tsx',{run,sourceId:'a'.repeat(64),readOnly:true,readRun},()=>assert.fail('Global worker used'));
 t.after(h.unmount);await h.flush();h.button('查看计算结构').props.onClick();await h.flush();assert.match(h.text(),/original trajectory preview/);assert.equal(calls[1].operation,'registeredFile');assert.equal(calls[1].name,trajectory.name);assert.equal(h.calls.length,0);
});

test('unmounted result requests never report late errors',async()=>{
 const gate=deferred(),h=mount('features/cluster/ClusterResults.tsx',{run:{id:'run-a',status:'succeeded'}},()=>gate.promise);await h.flush();h.button('回收结果').props.onClick();await h.flush();h.unmount();gate.reject(Error('LATE ERROR'));await h.flush();assert.deepEqual(h.errors,[]);
});
