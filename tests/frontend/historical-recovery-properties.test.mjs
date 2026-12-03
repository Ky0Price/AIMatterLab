import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {deferred,workflowExperienceEnvironment} from '../helpers/workflow-experience-components.mjs';

test('f8103b6a: a failed history search can retry the original query in the original scope',()=>{
 const timers=new Map();let timerId=0,requests=[];
 const env=workflowExperienceEnvironment((method,data)=>{
  assert.equal(method,'conversation.history.search');
  const reply=deferred();requests.push({data,reply});return reply.promise;
 },{setTimeout(run){const id=++timerId;timers.set(id,run);return id;},clearTimeout:id=>timers.delete(id)});
 async function advance(h){
  await h.flush();const pending=[...timers.values()];timers.clear();for(const run of pending)run();await h.flush();
 }
 return checkGenerated(async ({integer,pick,index})=>{
  requests=[];
  const scope=pick([{projectId:`project-${index}`},{conversationId:`chat-${index}`}]);
  const query=`${pick(['alloy','实验','sampling'])} ${integer(0,999)}`;
  const anchor={conversationId:`chat-${index}`,turnId:`turn-${index}`,itemId:`entry-${index}`},opened=[];
  const h=env.mount('frontend/features/conversations/ConversationHistory.tsx',{scope,onOpen:value=>opened.push(value)},'ConversationHistorySearch');
  try{
   h.find(node=>node.props?.type==='search').props.onChange({target:{value:query}});await advance(h);
   assert.deepEqual(requests.map(request=>request.data),[{query,...scope}]);
   requests[0].reply.reject(Error('Fixture history temporarily unavailable'));await h.flush();
   const error=h.nodes().find(node=>node.props?.title==='聊天搜索暂时不可用。');
   assert.equal(h.text(error?.props.action),'重试');
   error.props.action.props.onClick();await advance(h);
   assert.deepEqual(requests.map(request=>request.data),[{query,...scope},{query,...scope}]);
   requests[1].reply.resolve({matches:[{...anchor,name:'Saved match',snippet:`Result ${index}`,archived:false}],unavailable:0});await h.flush();
   h.find(node=>node.type==='button'&&h.text(node).includes(`Result ${index}`)).props.onClick();
   assert.deepEqual(opened,[anchor]);
  }finally{h.unmount();}
 });
});

test('fcf946be: source editor latency samples work when the browser timeline retains no entries',()=>{
 const monaco=path.dirname(createRequire(import.meta.url).resolve('monaco-editor/package.json'));
 const file=path.join(monaco,'esm/vs/base/browser/performance.js');
 const source=readFileSync(file,'utf8').replace(/^export var inputLatency;$/m,'var inputLatency;');
 return checkGenerated(({integer,pick})=>{
  const marks=new Map(),microtasks=[],tasks=[],samples={keydown:[],input:[],render:[],total:[]};
  let time=0;
  const performance={mark:name=>marks.set(name,time),measure:(_name,from,to)=>({duration:marks.get(to)-marks.get(from)}),
   clearMarks:name=>marks.delete(name),clearMeasures(){},getEntriesByName:()=>[]};
  const flush=queue=>{while(queue.length)queue.shift()();};
  const input=runInNewContext(source+'\ninputLatency;',{
   performance,queueMicrotask:callback=>microtasks.push(callback),setTimeout:callback=>tasks.push(callback),
  },{filename:file});
  const count=integer(1,5);
  for(let i=0;i<count;i++){
   const keydown=integer(1,30),typing=integer(1,30),render=integer(1,30),gap=integer(0,50);
   input.onKeyDown();time+=keydown;flush(microtasks);
   if(pick([true,false]))input.onBeforeInput();
   input.onInput();time+=typing;flush(microtasks);
   time+=gap;input.onRenderStart();time+=render;flush(microtasks);
   if(pick([true,false]))input.onKeyUp();
   else input.onSelectionChange();
   flush(tasks);
   samples.keydown.push(keydown);samples.input.push(typing);samples.render.push(render);samples.total.push(keydown+typing+render+gap);
  }
  const expected=Object.fromEntries(Object.entries(samples).map(([name,values])=>[name,{
   average:values.reduce((sum,value)=>sum+value,0)/count,min:Math.min(...values),max:Math.max(...values),
  }]));
  assert.deepEqual(structuredClone(input.getAndClearMeasurements()),{...expected,sampleCount:count});
  assert.equal(input.getAndClearMeasurements(),undefined);
  assert.equal(marks.size,0);
 });
});
