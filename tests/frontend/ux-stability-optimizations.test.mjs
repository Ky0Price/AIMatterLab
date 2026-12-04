import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {agentHarness,conversation,memoryStorage} from '../helpers/agent-hooks.mjs';
import {appWorkerHarness} from '../helpers/app-worker-hooks.mjs';
import {compileFixtureComponent,frontendComponentLoader} from '../helpers/frontend-component-loader.mjs';
import {runDetailHarness} from '../helpers/run-detail-hooks.mjs';
import {createReadingPositions,readingKey} from '../../frontend/features/conversations/reading-position.mjs';
import {boundJobConversation,createJobConversationLookup} from '../../frontend/app/workspace-shell.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {readSelectedServiceRecords,selectedRecordScope} from '../../frontend/features/runs/selected-service-records.mjs';
import {messageForItem} from '../../frontend/features/conversations/message-mapping.mjs';
import {attachmentHeader} from '../../contracts/agent/chat-attachments.mjs';
import {titleReviewPrefix,titleReviewToolName} from '../../contracts/agent/conversation-title.mjs';

const treeNodes=node=>Array.isArray(node)?node.flatMap(treeNodes):node&&typeof node==='object'?[node,...treeNodes(node.props?.children)]:[];

test('58d928e3: a resize burst samples the final workspace width once and discards a queued frame on unmount',()=>{
 const file=new URL('../../frontend/app/useWorkspaceLayout.ts',import.meta.url);
 const load=new Function('require','exports','window','requestAnimationFrame','cancelAnimationFrame',compileFixtureComponent(fs.readFileSync(file,'utf8'),file.pathname));
 return checkGenerated(({integer,pick})=>{
  const widths=Array.from({length:integer(2,14)},()=>integer(320,2560));
  for(const withFrames of [true,false]){
   const pending=new Map(),listeners=new Map(),updates=[],cleanups=[];
   let counter=0;
   const window={innerWidth:integer(320,2560),
    addEventListener:(type,callback)=>listeners.set(type,callback),
    removeEventListener(type,callback){assert.equal(listeners.get(type),callback);listeners.delete(type);}};
   const react={useState:initialize=>[initialize(),value=>updates.push(value)],useEffect:(effect)=>{const stop=effect();if(stop)cleanups.push(stop);}};
   const imports={react,'../ui/preference-storage':{readPreference:()=>null,writePreference:()=>{}},'./workspace-shell.mjs':{initialBottomExpanded:()=>false}};
   const exports={};
   load(name=>{assert(Object.hasOwn(imports,name),name);return imports[name];},exports,window,
    withFrames?callback=>{pending.set(++counter,callback);return counter;}:undefined,
    withFrames?id=>assert.equal(pending.delete(id),true):undefined);
   const initial=window.innerWidth;
   assert.equal(exports.useWorkspaceLayout().windowWidth,initial);
   const resize=()=>listeners.get('resize')();
   for(const width of widths){window.innerWidth=width;resize();}
   if(withFrames){
    assert.equal(pending.size,1,'same-frame resizing schedules one layout sample');
    assert.deepEqual(updates,[initial]);
    const [frame,read]=pending.entries().next().value;pending.delete(frame);read();
    assert.deepEqual(updates,[initial,widths.at(-1)]);
    window.innerWidth=pick(widths);resize();
   }else assert.deepEqual(updates,[initial,...widths]);
   for(const dispose of cleanups)dispose();
   assert.equal(listeners.size,0);
   assert.equal(pending.size,0);
   assert.deepEqual(updates,withFrames?[initial,widths.at(-1)]:[initial,...widths]);
  }
 });
});

test('a4c15875: the conversation workspace divider exposes keyboard operations and clamps to the visible bounds',()=>{
 const jsx=(type,props)=>({type,props});
 const render=frontendComponentLoader({
  react:{useRef:current=>({current}),useLayoutEffect:()=>{}},
  'react/jsx-runtime':{jsx,jsxs:jsx},'./i18n':{t:value=>value},
 })('frontend/ui/PaneDivider.tsx').default;
 return checkGenerated(({index,integer,pick})=>{
  const min=integer(210,340),max=min+integer(5,90),value=integer(min,max),reverse=pick([true,false]);
  const label='Workspace divider '+index,values=[];
  const {props}=render({pane:'agent',label,value,min,max,onChange:next=>values.push(next),reverse});
  assert.equal(props.role,'separator');
  assert.equal(props['aria-label'],label);
  assert.equal(props['aria-valuenow'],value);
  assert.equal(props.tabIndex,0);
  const clamp=next=>Math.min(max,Math.max(min,next));
  const event=(key,preventDefault=()=>{})=>props.onKeyDown({key,preventDefault});
  let consumed=0;
  for(const key of ['ArrowLeft','ArrowRight','Home','End'])event(key,()=>{consumed++;});
  event('Enter',()=>assert.fail('An unrelated key was consumed'));
  const step=reverse?-32:32;
  assert.equal(consumed,4);
  assert.deepEqual(values,[clamp(value-step),clamp(value+step),min,max]);
 });
});

test('255b770e: dismissing a first-run highlight preserves the current lesson and its return action',()=>{
 const shim=(type,props)=>({type,props});
 const component=frontendComponentLoader({
  react:{useRef:current=>({current}),useState:value=>[value,()=>{}]},
  'react/jsx-runtime':{Fragment:'fragment',jsx:shim,jsxs:shim},
  '../../ui/i18n':{languageText:(_english,value)=>value},
  '../../ui/Tooltip':{default:'tooltip'},
  './GuideSpotlight':{default:'spotlight'},
  './guide-steps':{guideStep:()=>({heading:'Fixture lesson'}),setupLessonProgress:()=>({kind:'setup',current:1,total:3})},
 })('frontend/features/onboarding/SetupLesson.tsx').default;
 return checkGenerated(({pick})=>{
  const lesson={destination:pick(['assets','runs','model-test','environments'])},english=pick([true,false]);
  let shown=true,dismissed=0,returned=0;
  const render=()=>treeNodes(component({lesson,english,showFocus:shown,
   onDismiss:()=>{shown=false;dismissed++;},onReturn:()=>{returned++;}}));
  const open=render().find(node=>node.type==='spotlight');
  assert.equal(open?.props.step,lesson.destination);
  open.props.onDismiss();
  const remaining=render(),back=remaining.find(node=>node.props?.['data-testid']==='setup-lesson');
  assert.equal(remaining.some(node=>node.type==='spotlight'),false);
  assert.equal(back?.props['data-lesson'],lesson.destination);
  back.props.onClick();
  assert.deepEqual([dismissed,returned],[1,1]);
 });
});

test('f7c80bc7: offline run logs display their state and retain previously read output',()=>checkGenerated(async ({index,pick})=>{
 const line=pick(['sample finished','计算记录'])+' '+index+'\n';
 const width=Buffer.byteLength(line);
 const harness=runDetailHarness({observeLogs:true,props:{connected:false},request:async (target,data)=>{
  assert.equal(target,'/api/run/log');
  return data.offset===0?{offset:width,text:line}:{offset:width,text:''};
 }});
 const notice=()=>harness.nodes().find(node=>node.props?.['data-testid']==='run-log-observation');
 try{
  await harness.flush();
  assert.match(harness.text(notice()??null),/日志连接暂不可用/);
  assert.equal(harness.calls.length,0);
  harness.render({connected:true});
  await harness.flush();
  assert.equal(notice(),undefined);
  assert.match(harness.text(),new RegExp(line.trim()));
  const calls=harness.calls.length;
  harness.render({connected:false});
  harness.tick();
  await harness.flush();
  assert.match(harness.text(notice()??null),/日志连接暂不可用/);
  assert.match(harness.text(),new RegExp(line.trim()));
  assert.equal(harness.calls.length,calls);
 }finally{harness.unmount();}
}));

test('542fde26: recurring workspace refresh only loads assets in their own view',()=>{
 const source=fs.readFileSync(new URL('../../frontend/app/App.tsx',import.meta.url),'utf8');
 const ast=ts.createSourceFile('App.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 let loadAll;
 function visit(node){
  if(ts.isFunctionDeclaration(node)&&node.name?.text==='loadAll')loadAll=node.getText(ast);
  ts.forEachChild(node,visit);
 }
 visit(ast);assert(loadAll);
 const {outputText}=ts.transpileModule(loadAll,{compilerOptions:{target:ts.ScriptTarget.ES2022}});
 return checkGenerated(async ({pick,integer,index})=>{
  const hidden=pick(['home','runs','ssh','environments','skills']),seq=integer(1,99),rejectAssets=pick([false,true]);
  const asset={id:'asset-'+index};
  for(const section of [hidden,'assets']){
   const requests=[],assetUpdates=[],feedback=[];
   const noop=()=>{};
   const ports={section,mounted:{current:true},refreshSeq:{current:seq},workerHydrationEpoch:{current:1},
    sourceGeneration:{current:1},recordScopeRef:{current:null},sourceFailures:{current:new Map()},
    referenceReads:{current:new Map()},latestRefresh:{current:Promise.resolve()},verifiedExecutionSource:{current:'fixture'},
    setProjects:noop,setEnvironments:noop,setRuns:noop,setAssets:value=>assetUpdates.push(value),
    setClusterRuns:noop,setDisconnected:noop,setRunSourceEpoch:noop,setRecordObservations:noop,invoke:async()=>{},
    setRefreshFeedback:update=>feedback.push(update({seq,status:'loading'}).status),
    api:async(method,target)=>{
     requests.push([method,target]);
     if(target==='/api/assets'&&rejectAssets)throw Error('Synthetic asset read failure');
     return target==='/api/assets'?[asset]:[];
    }
   };
   const run=new Function(...Object.keys(ports),outputText+'return loadAll;')(...Object.values(ports));
   await run(seq,false);
   const visible=section==='assets';
   assert.deepEqual(requests.filter(([,target])=>target==='/api/assets'),visible?[['GET','/api/assets']]:[]);
   assert(requests.some(([method,target])=>method==='GET'&&target==='/api/runs'));
   assert.deepEqual(assetUpdates,visible&&!rejectAssets?[[asset]]:[]);
   assert.deepEqual(feedback,[visible&&rejectAssets?'partial':'complete']);
  }
 });
});

test('e57aa229: fallback record reads are pinned to the verified service even when the selected profile remains the same',()=>checkGenerated(async ({integer,pick,index})=>{
 const reference={connectionId:'active-'+index,profileId:'profile-'+index,profileVersion:integer(1,80)};
 const scope=selectedRecordScope({kind:'ssh-connection',...reference},integer(1,90));
 const sourceId=index.toString(16).padStart(64,'a'),changedId=index.toString(16).padStart(64,'b');
 const original={...reference,sourceId,sourceKind:'ssh',status:'connected',serviceVersion:pick(['current','different'])};
 for(const changed of [false,true]){
  const calls=[];
  let checks=0;
  const result=await readSelectedServiceRecords({scope,current:()=>true,readHosted:async ref=>{assert.deepEqual(ref,reference);return null;},
   readStatus:async()=>++checks===1||!changed?original:{...original,sourceId:changedId},
   read:async (target,pinnedSource)=>{
    calls.push([target,pinnedSource]);
    if(target==='/api/cluster-runs')throw Error('Isolated list unavailable');
    return [{id:'run-'+index}];
   }});
  assert.deepEqual(calls,[['/api/runs',sourceId],['/api/cluster-runs',sourceId]]);
  if(changed)assert.deepEqual(result,{phase:'unavailable',sourceChanged:true});
  else{
   assert.deepEqual([result.phase,result.sourceId,result.serviceVersion],['ready',sourceId,original.serviceVersion]);
   assert.deepEqual(result.records.map(record=>[record.status,record.value]),[['fulfilled',[{id:'run-'+index}]],['rejected',undefined]]);
  }
 }
}));

test('33c0dbce: run observation distinguishes a replaced connected service from an offline service',()=>checkGenerated(async ({index,integer,pick})=>{
 const ref={connectionId:'connection-'+index,profileId:'profile-'+index,profileVersion:integer(1,30)};
 const scope=selectedRecordScope({kind:'ssh-connection',...ref},index);
 const current={...ref,status:'connected',sourceKind:'ssh',sourceId:index.toString(16).padStart(64,'a')};
 const changes=[{connectionId:'another'},{profileId:'other-profile'},{profileVersion:ref.profileVersion+1}];
 const foreign={...current,...pick(changes)};
 for(const observed of [foreign,{status:'disconnected'}]){
  for(const stage of ['before','after']){
   let checks=0;
   const calls=[];
   const result=await readSelectedServiceRecords({scope,current:()=>true,
    readStatus:async()=>++checks===1&&stage==='after'?current:observed,
    read:async (target,sourceId)=>{calls.push([target,sourceId]);return [{id:'old-observation'}];}});
   assert.deepEqual(result,{phase:'unavailable',...observed.status==='connected'?{sourceChanged:true}:{}});
   assert.deepEqual(calls,stage==='before'?[]:[['/api/runs',current.sourceId],['/api/cluster-runs',current.sourceId]]);
  }
 }
}));

test('7fce01b4: a pyGAS constructor path supplied by the graph is not requested as a manual parameter',()=>{
 const {nodeMissing}=frontendComponentLoader()('frontend/features/pygas/pygas-composer-state.ts');
 return checkGenerated(({index,pick,integer})=>{
  const name='FixtureCV'+index,atoms='atoms_path',file='pygas/base/colvar.py';
  const entry={kind:'cv',name,source:{name:file,sha256:'a'.repeat(64)},params:[
   {name:atoms,required:true,graph_supplied:'settings.atoms_path'},
   {name:'samples',required:true,type_hint:'int'}
  ]};
  const options=pick([{}, {[atoms]:''}]),node={id:'cv-'+index,kind:'cv',class_name:name,params:{...options,samples:integer(1,80)}};
  const graph={nodes:[node],edges:[]};
  assert.deepEqual(nodeMissing(node,entry,graph),[]);
  const manual={...node,params:{...node.params,[atoms]:'/fixture/wrong-'+index+'.xyz'}};
  assert.deepEqual(nodeMissing(manual,entry,{...graph,nodes:[manual]}),[atoms]);
  const invalid={...node,params:{...options,samples:1.5}};
  assert.deepEqual(nodeMissing(invalid,entry,{...graph,nodes:[invalid]}),['samples']);
 });
});

test('a66a23d1: restored history omits title-review control blocks and preserves user text and ordinary tool cards',()=>checkGenerated(({string,pick,index})=>{
 const hex='0123456789abcdef';
 const uuid=[8,4,4,4,12].map(length=>string(hex,length,length)).join('-');
 const user=pick(['整理本次结构文件','Keep the latest project summary','核对计算记录'])+' '+index;
 const fragment=titleReviewPrefix+uuid+' while answering this turn. Internal metadata only.';
 const datum=text=>({type:'text',text});
 for(const content of [[datum(user),datum(fragment)],[datum(user+'\n'+fragment)]]){
  const item=messageForItem({id:'human-'+index,type:'userMessage',content});
  assert.deepEqual(item,{id:'human-'+index,role:'user',text:user});
 }
 const literal=user+'\n'+titleReviewPrefix+'example shown verbatim';
 assert.equal(messageForItem({id:'literal-'+index,type:'userMessage',content:[datum(literal)]}).text,literal);
 const toolId='review-'+index;
 assert.equal(messageForItem({id:toolId,type:'mcpToolCall',tool:titleReviewToolName,status:'completed'}),null);
 assert.equal(messageForItem({id:toolId,type:'mcpToolCall',tool:'list_environments',status:'completed'}).id,toolId);
}));

test('collapsed tool groups hoist workflow and run CTAs and error groups auto-open with manual toggle override',async()=>{
 const opened=[];
 const h=agentHarness({
  props:{
   sessionSelection:{nonce:'tools',conversation:conversation('codex','t1')},
   onOpenTask:id=>opened.push(['workflow',id]),
   onOpenRun:id=>opened.push(['run',id]),
  },
 });
 try{
  await h.flush();
  h.emit({provider:'codex',method:'item/completed',params:{threadId:'t1',item:{id:'call-1',type:'mcpToolCall',tool:'present_task',status:'completed',result:{content:[{type:'text',text:JSON.stringify({id:'wf-1',kind:'task-parameters',name:'Flow'})}]}}}});
  h.emit({provider:'codex',method:'item/completed',params:{threadId:'t1',item:{id:'call-2',type:'mcpToolCall',tool:'prepare_run',status:'completed',result:{content:[{type:'text',text:JSON.stringify({id:'run-1',engine:'gpumd.md'})}]}}}});
  await h.flush();
  const scroll=()=>treeNodes(h.find(node=>node.props?.className==='chat-scroll'));
  const group=()=>scroll().find(node=>node.props?.['data-testid']==='tool-group');
  assert.equal(group().props.open,undefined,'completed group stays collapsed by default');
  const openWorkflow=scroll().find(node=>node.props?.['data-testid']==='tool-group-open-workflow');
  const openRun=scroll().find(node=>node.props?.['data-testid']==='tool-group-open-run');
  openWorkflow.props.onClick();
  openRun.props.onClick();
  assert.deepEqual(opened,[['workflow','wf-1'],['run','run-1']]);

  h.emit({provider:'codex',method:'item/completed',params:{threadId:'t1',item:{id:'call-err',type:'mcpToolCall',tool:'probe_environment',status:'failed',error:{message:'runtime missing'}}}});
  await h.flush();
  assert.equal(group().props.open,true,'error severity auto-opens tool group');
  group().props.onToggle({currentTarget:{open:false}});
  await h.flush();
  assert.equal(group().props.open,false,'user can manually collapse an auto-opened error group');
 }finally{h.unmount();}
});

test('58d928e3: following generated chat growth performs one saved-position write and preserves manual reading anchors',()=>checkGenerated(({integer,pick,index})=>{
 const storage=memoryStorage(),provider=pick(['codex','kimi','qwen','deepseek']);
 const key=readingKey(provider,`chat-${index}`),turnId=`turn-${index}`,anchor=`message-${index}`;
 let writes=0,scans=0,top=0;
 const tracked={getItem:k=>storage.getItem(k),removeItem:k=>storage.removeItem(k),setItem:(k,v)=>{writes++;storage.setItem(k,v);}};
 const item={dataset:{messageId:anchor,turnId},getBoundingClientRect:()=>({top,bottom:top+12})};
 const node={scrollTop:0,scrollHeight:1,getBoundingClientRect:()=>{scans++;return {top:0};},
  querySelectorAll:()=>{scans++;return [item];},scrollTo({top:value}){this.scrollTop=value;}};
 const positions=createReadingPositions(()=>tracked);
 for(let part=0,count=integer(2,30);part<count;part++){
  node.scrollHeight+=integer(1,300);node.scrollTop=node.scrollHeight-integer(0,1);positions.save(key,node,true);
 }
 assert.deepEqual([writes,scans],[1,0]);assert.equal(positions.read(key).top,node.scrollTop);
 const restored=createReadingPositions(()=>tracked);node.scrollTop=0;
 assert.equal(restored.restore(key,node),true);assert.equal(node.scrollTop,node.scrollHeight);
 top=integer(0,20);node.scrollTop=integer(40,200);
 const manual=positions.save(key,node,false);assert.deepEqual([manual.anchor,manual.turnId,manual.offset],[anchor,turnId,top]);
 positions.save(key,node,false);assert.equal(writes,2);
 const original=node.scrollTop,offset=integer(1,50);top+=offset;
 assert.equal(createReadingPositions(()=>tracked).restore(key,node),false);assert.equal(node.scrollTop,original+offset);
}));

test('reading positions skip DOM anchor queries and repeated storage writes while following latest messages',()=>{
 const storage=memoryStorage();
 let setCalls=0,domQueries=0;
 const tracked={getItem:k=>storage.getItem(k),removeItem:k=>storage.removeItem(k),setItem:(k,v)=>{setCalls++;storage.setItem(k,v);}};
 const positions=createReadingPositions(()=>tracked),key=readingKey('codex','stream');
 const node={scrollTop:1200,scrollHeight:1600,getBoundingClientRect:()=>{domQueries++;return {top:0};},querySelectorAll:()=>{domQueries++;return [];},scrollTo({top}){this.scrollTop=top;}};
 positions.save(key,node,true);
 assert.equal(domQueries,0);
 assert.equal(setCalls,1);
 node.scrollTop=1400;
 positions.save(key,node,true);
 node.scrollTop=1600;
 positions.save(key,node,true);
 assert.equal(domQueries,0);
 assert.equal(setCalls,1,'subsequent follow=true saves skip redundant localStorage writes');
});

test('indexed job-conversation lookup matches boundJobConversation across local, cluster, source-scoped and ambiguous bindings',()=>{
 const tasks=[
  {id:'t1',provider:'codex',threadId:'th1',workerSourceId:'src-a',artifacts:[{id:'r1',kind:'run'},{id:'c1',kind:'cluster-run'}]},
  {id:'t2',provider:'deepseek',threadId:'th2',artifacts:[{id:'r2',kind:'run'}]},
  {id:'t3',provider:'codex',threadId:'th3',workerSourceId:'src-a',artifacts:[{id:'dup',kind:'run'}]},
  {id:'t4',provider:'kimi',threadId:'th4',workerSourceId:'src-a',artifacts:[{id:'dup',kind:'run'}]},
 ];
 const conversations=[
  {id:'codex:th1',provider:'codex',threadId:'th1',taskId:'t1',name:'C1'},
  {id:'deepseek:th2',provider:'deepseek',threadId:'th2',taskId:'t2',name:'C2'},
  {id:'codex:th3',provider:'codex',threadId:'th3',taskId:'t3',name:'C3'},
  {id:'kimi:th4',provider:'kimi',threadId:'th4',taskId:'t4',name:'C4'},
 ];
 const lookup=createJobConversationLookup(tasks,conversations);
 const cases=[
  [{location:'local',run:{id:'r1'}},'src-a'],
  [{location:'local',run:{id:'r1'}},'src-b'],
  [{location:'cluster',run:{id:'c1'}},'src-a'],
  [{location:'local',run:{id:'r2'}},undefined],
  [{location:'local',run:{id:'dup'}},'src-a'],
 ];
 for(const [job,sourceId] of cases){
  assert.deepEqual(lookup(job,sourceId),boundJobConversation(job,tasks,conversations,sourceId));
 }
});
test('86b3b5c9: restoring attached messages keeps only user prose in the bubble and file references beside it',()=>checkGenerated(({index,integer,pick,string})=>{
 const text=pick(['Inspect these results','核对这些结构'])+' '+index;
 const refs=Array.from({length:integer(1,4)},(_,position)=>{
  const [kind,mimeType,extension]=pick([['text','text/plain','txt'],['image','image/png','png']]);
  const hex='0123456789abcdef';
  const id=[8,4,4,4,12].map(length=>string(hex,length,length)).join('-');
  return {id,kind,mimeType,name:`fixture-${position}.${extension}`,size:integer(1,600)};
 });
 const serialized=attachmentHeader+'\n'+JSON.stringify(refs)+'\nLocal attachment context';
 const data=text=>({type:'text',text});
 const project=content=>messageForItem({id:'user-'+index,type:'userMessage',content});
 for(const content of [[data(text),data(serialized)],[data(text+'\n'+serialized)]]){
  const bubble=project(content);
  assert.equal(bubble.text,text);
  assert.deepEqual(bubble.files,refs);
 }
 const ordinary=text+'\n'+attachmentHeader+'\nIllustrative heading';
 const bubble=project([data(ordinary)]);
 assert.equal(bubble.text,ordinary);
 assert.equal(bubble.files,undefined);
}));

test('436020f3: the workspace mounts the terminal on first use and retains its request across queue changes',()=>checkGenerated(async ({pick,integer})=>{
 const width=pick([integer(640,780),integer(1150,1600)]);
 const h=appWorkerHarness({width});
 const terminal=()=>h.find(node=>node.type==='./SharedTerminalPanel');
 const queue=()=>h.find(node=>node.props?.['aria-controls']==='workspace-queue');
 const tab=()=>h.find(node=>node.props?.['aria-controls']==='workspace-terminal');
 try{
  await h.flush();
  queue().props.onClick();
  await h.flush();
  assert.throws(terminal,/App fixture node not found/);
  const openLocal=()=>h.find(node=>node.props?.className==='dock-new-terminal').props.onClick();
  if(pick([true,false])){
   tab().props.onClick();
   await h.flush();
   assert.equal(terminal().props.request,undefined);
  }
  openLocal();
  await h.flush();
  const request=terminal().props.request;
  assert.equal(request.kind,'local');
  assert.equal(terminal().props.visible,true);
  const visits=integer(1,3);
  for(let i=0;i<visits;i++){
   queue().props.onClick();
   await h.flush();
   assert.equal(terminal().props.request,request);
   assert.equal(terminal().props.visible,false);
   tab().props.onClick();
   await h.flush();
   assert.equal(terminal().props.request,request);
   assert.equal(terminal().props.visible,true);
  }
  assert.equal(h.calls.filter(({method})=>method==='sharedTerminal.open').length,0);
 }finally{h.unmount();}
}));

test('6a335f27: rebranded and legacy workspace context stay out of recovered user text',()=>checkGenerated(({index,pick})=>{
 const prose=pick(['继续这次核对','Inspect the sample again'])+' '+index;
 const tag=pick(['AIMatterLab','Studio']);
 const label='['+tag+' workspace context]';
 const metadata=label+'\n'+JSON.stringify({environments:['local-'+index],workflow:{id:'task-'+index}});
 const datum=text=>({type:'text',text});
 const project=content=>messageForItem({type:'userMessage',id:'human-'+index,content}).text;
 assert.equal(project([datum(prose),datum(metadata)]),prose);
 assert.equal(project([datum(prose+'\n\n'+metadata)]),prose);
 const example=prose+'\n\n'+label+'\n'+JSON.stringify({example:'human-authored'});
 assert.equal(project([datum(example)]),example);
}));

test('d984bf75: fresh outgoing messages carry send feedback while reopened messages retain ordinary text',()=>{
 const jsx=(type,props)=>({type,props});
 const label=value=>value;
 const render=frontendComponentLoader({
  react:{memo:component=>component},'react/jsx-runtime':{jsx,jsxs:jsx},
  '../../ui/i18n':{t:label,tr:label},'../../ui/Button':{default:'button'},
  '../../../contracts/product.json':{default:{name:'AIMatterLab'}},
  './ToolActivity':{default:'activity'},'./MessageText':{default:'message'},'./ChatFiles':{ChatFiles:'files'},
 })('frontend/features/conversations/ChatMessage.tsx').default;
 return checkGenerated(({index,pick})=>{
  const id='message-'+index,text=pick(['Original sample','原始结构'])+' '+index;
  const restored=messageForItem({id,type:'userMessage',content:[{type:'text',text}]});
  const fresh=render({message:{...restored,justSent:true},actions:{}}),history=render({message:restored,actions:{}});
  assert.equal(fresh.props['data-just-sent'],true);
  assert.equal(history.props['data-just-sent'],undefined);
  for(const node of [fresh,history]){
   assert.equal(node.props['data-message-id'],id);
   assert.equal(treeNodes(node).find(item=>item.props?.className==='message-text')?.props.children,text);
  }
 });
});

test('28da774e: editor, chart and structure load only when their own panel opens',()=>{
 const source=fs.readFileSync(new URL('../../frontend/ui/widgets.tsx',import.meta.url),'utf8');
 const {outputText}=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}});
 const evaluate=new Function('module','exports','require','self','window',outputText);
 const panels=['CodeEditor','Chart','Structure'];
 const modules={'CodeEditor':'./heavy/code-editor','Chart':'./heavy/chart','Structure':'./heavy/structure'};
 const heavy=/^\.\/heavy\/|monaco-editor|^(?:echarts|three)(?:$|\/)/;
 const jsx=(type,props)=>({type,props});
 return checkGenerated(async ({index,pick})=>{
  const module={exports:{}},loaded=[];
  const dependencies={
   react:{lazy:load=>({load}),Suspense:'suspense'},'react/jsx-runtime':{jsx,jsxs:jsx},
   './i18n':{tr:value=>value},'./States':{LoadingState:'loading'},
  };
  const require=name=>{loaded.push(name);return dependencies[name]??{default:name};};
  evaluate(module,module.exports,require,{},{addEventListener(){}});
  assert.deepEqual(loaded.filter(name=>heavy.test(name)),[]);
  const panel=pick(panels),options={
   CodeEditor:{value:'line '+index,onChange:()=>{}},
   Chart:{name:'lines-'+index,text:'0 1\n1 2\n'},
   Structure:{data:{positions:[[index,0,0]],symbols:['Si'],n_atoms:1}}
  }[panel];
  const frame=module.exports[panel](options);
  assert.equal(frame.type,'suspense');
  assert.deepEqual(frame.props.children.props,options);
  assert.deepEqual(loaded.filter(name=>heavy.test(name)),[]);
  assert.equal((await frame.props.children.type.load()).default,modules[panel]);
  assert.deepEqual(loaded.filter(name=>heavy.test(name)),[modules[panel]]);
 });
});
