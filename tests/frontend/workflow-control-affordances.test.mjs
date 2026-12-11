import {compileFixtureComponent,frontendComponentLoader,loadFrontendI18n,fixtureTreeNodes} from '../helpers/frontend-component-loader.mjs';
import {agentTaskPage,agentTaskPageProps,workflowExperienceEnvironment} from '../helpers/workflow-experience-components.mjs';
import {validateRoadmap} from '../../contracts/workflows/roadmap.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

import fs from 'node:fs';import assert from 'node:assert/strict';import test from 'node:test';import ts from 'typescript';import React from 'react';import {renderToStaticMarkup as render} from 'react-dom/server';
const source=fs.readFileSync(new URL("../../frontend/features/workflows/AgentTaskPage.tsx",import.meta.url),'utf8'),ast=ts.createSourceFile('AgentTaskPage.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
function find(n,p){if(p(n))return n;let result;ts.forEachChild(n,c=>{if(!result)result=find(c,p);});return result;}
const artifacts=find(ast,n=>ts.isJsxElement(n)&&n.openingElement.attributes.properties.some(a=>ts.isJsxAttribute(a)&&a.name.getText(ast)==='className'&&a.initializer?.text==='flow-artifacts'));
const icon=()=>React.createElement('svg',{'aria-hidden':true});function evalNode(node,bindings){const code=ts.transpileModule('return ('+node.getText(ast)+');',{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText;return new Function('React','Button','Notice','Disclosure',...Object.keys(bindings),code)(React,load('frontend/ui/Button.tsx').default,load('frontend/ui/Notice.tsx').default,load('frontend/ui/Disclosure.tsx').default,...Object.values(bindings));}
const i18n={exports:loadFrontendI18n({getItem:()=>null,setItem:()=>{}})};
const load=frontendComponentLoader();
const all=n=>Array.isArray(n)?n.flatMap(all):React.isValidElement(n)?[n,...all(n.props.children)]:[];

const paneHelperFile='frontend/ui/scrollInPane.ts';
const paneHelperCode=compileFixtureComponent(fs.readFileSync(new URL('../../'+paneHelperFile,import.meta.url),'utf8'),paneHelperFile);

function locateInPane(env,view,body){
 const events=[],directScroll=()=>assert.fail('A field locator must not scroll ancestor viewports');
 const pane={clientTop:0,clientHeight:400,scrollHeight:1400,scrollTop:120,
  contains:node=>node===control||node===pinnedHeading||node===fieldElement,
  getBoundingClientRect:()=>({top:60,bottom:460}),
  scrollTo({top,behavior}){this.scrollTop=top;events.push(['pane scroll',behavior]);}};
 const pinnedHeading={offsetHeight:80,contains:()=>false};
 const bodyElement={querySelector:key=>key==='[data-field="temperature"]'&&!body().props.hidden?fieldElement:null};
 const page={getClientRects:()=>[{}],querySelector(selector){
  if(selector==='[data-task-step="step"] .visual-step-body')return bodyElement;
  if(selector===':scope > .workflow-pinned-heading:not([data-roadmap-scroll="natural"])')return pinnedHeading;
  return null;
 }};
 bodyElement.parentElement=page;
 const closest=selector=>selector==='.workspace-content'?pane:selector==='.agent-task-page'?page:null;
 const fieldElement={parentElement:bodyElement,closest,scrollIntoView:directScroll,
  querySelector:selector=>selector==='.aml-field-control :is(input,textarea,select,button):enabled'?control:null,
  getClientRects(){return [this.getBoundingClientRect()];},
  getBoundingClientRect(){return {top:60+770-pane.scrollTop,bottom:60+860-pane.scrollTop};},
 };
 const control={parentElement:fieldElement,closest,scrollIntoView:directScroll,
  getClientRects(){return [this.getBoundingClientRect()];},
  getBoundingClientRect(){const top=60+810-pane.scrollTop;return {top,bottom:top+20};},
  focus:options=>events.push(['control focus',options]),
 };
 view.id('agent-task-page').props.ref.current=page;
 const module={exports:{}};
 const computedStyle=node=>{
  assert(node===pinnedHeading||node===control||node===fieldElement);
  return {position:node===pinnedHeading?'sticky':'static',scrollMarginTop:'0px',scrollMarginBottom:'0px'};
 };
 new Function('module','exports','window','getComputedStyle',paneHelperCode)(module,module.exports,
  {innerHeight:800,scrollTo:directScroll},computedStyle);
 // The mounted page already holds this CommonJS export object. Supply the
 // real helper with fixture layout globals, leaving the page's IPC realm alone.
 Object.assign(env.load(paneHelperFile),module.exports);
 return {events,pane,pinnedHeading,control,flushFrames(){while(env.frames.length)env.frames.shift()();}};
}

test('4eb8be49: saved workflow evidence retains order and exposes actions only for recognized run and setup records',()=>checkGenerated(({integer,pick,index})=>{
 const actions=new Map([['run','run'],['cluster-run','cluster'],['cluster-setup','setup']]);
 const kinds=['run','cluster-run','cluster-setup','workflow',`future-${index}`];
 const values=Array.from({length:integer(5,13)},(_,i)=>({id:`record-${index}-${i}`,kind:kinds[i]??pick(kinds),name:`Evidence ${index}/${i}`}));
 const calls=[];
 const rows=all(evalNode(artifacts,{t:i18n.exports.t,task:{artifacts:values},ArrowUpRight:icon,
  onRun:id=>calls.push(['run',id]),onCluster:id=>calls.push(['cluster',id]),onSetup:id=>calls.push(['setup',id]),
 })).filter(node=>['tool-card','tool-card artifact-record'].includes(node.props.className));
 const label=node=>React.Children.toArray(node.props.children).filter(child=>typeof child==='string').join('');
 assert.deepEqual(rows.map(label),values.map(value=>value.name));
 for(const [i,row] of rows.entries()){
  const action=actions.get(values[i].kind);
  assert.equal(row.type,action?'button':'div');
  if(action)row.props.onClick();else assert.equal(row.props.onClick,undefined);
 }
 assert.deepEqual(calls,values.filter(value=>actions.has(value.kind)).map(value=>[actions.get(value.kind),value.id]));
}));
for(const language of ['zh-CN','en']){
 test(language+' artifact history preserves order and routes only actionable records',()=>{
  i18n.exports.setLanguage(language);
  const values=[
   {id:'w',kind:'workflow',name:'Saved workflow record'},
   {id:'shared-run',kind:'run',name:'Local run'},
   {id:'u',kind:'future-kind',name:'Future record'},
   {id:'shared-run',kind:'cluster-run',name:'Cluster run'},
   {id:'s',kind:'cluster-setup',name:'Cluster setup'},
   {id:'f',kind:'unknown'},
  ];
  const before=structuredClone(values),calls=[];
  const element=evalNode(artifacts,{
   t:i18n.exports.t,task:{artifacts:values},ArrowUpRight:icon,
   onRun:id=>calls.push(['run',id]),onCluster:id=>calls.push(['cluster',id]),onSetup:id=>calls.push(['setup',id]),
  });
  const rows=all(element).filter(node=>['tool-card','tool-card artifact-record'].includes(node.props.className));
  const label=node=>React.Children.toArray(node.props.children).filter(child=>typeof child==='string').join('');
  assert.deepEqual(rows.map(label),values.map(value=>value.name||value.kind));
  assert.equal(new Set(rows.map(node=>node.key)).size,values.length);

  const buttons=rows.filter(node=>node.type==='button');
  assert.deepEqual(buttons.map(label),['Local run','Cluster run','Cluster setup']);
  const records=rows.filter(node=>node.props.className==='tool-card artifact-record');
  assert.deepEqual(records.map(label),['Saved workflow record','Future record','unknown']);
  assert(records.every(node=>node.type==='div'&&node.props.onClick===undefined&&node.props.onKeyDown===undefined&&node.props.tabIndex===undefined&&node.props.role===undefined));
  for(const button of buttons)button.props.onClick();
  assert.deepEqual(calls,[['run','shared-run'],['cluster','shared-run'],['setup','s']]);
  assert.deepEqual(values,before);

  const html=render(element);
  assert(html.includes(i18n.exports.t('模块草稿与输入记录')));
  for(const value of values)assert(html.includes(value.name||value.kind));
  assert.equal((html.match(/<button/g)||[]).length,3);
  assert.equal((html.match(/<svg/g)||[]).length,4);assert.match(html,/aml-disclosure-arrow/);
 });
 for(const missing of [false,true])test(language+' module header has a keyboard action and only a missing field gets a locator: '+missing,async t=>{
  const calls=[],field={key:'temperature',label:'Temperature',required:true,type:'number'},parameters={temperature:missing?null:300};
  const task={id:'header-task',name:'Module controls',provider:'codex',threadId:'header-thread',workflowVersion:2,parameters,missingFields:[],artifacts:[],
   steps:[{id:'other',title:'Other module',fields:[{...field,key:'other'}]},{id:'step',title:'参数',fields:[field]}]};
  const invoke=async(method,data)=>{calls.push({method,data});throw Error('Unexpected IPC '+method);};
  const props=agentTaskPageProps(task,{worker:false});
  const env=workflowExperienceEnvironment(invoke);env.messages.setLanguage(language);
  const h=env.mount(agentTaskPage,props);t.after(h.unmount);await h.flush();
  const module=id=>h.find(n=>n.props?.['data-task-step']===id);
  const header=()=>fixtureTreeNodes(module('step')).find(n=>n.props?.className==='visual-step-header');
  const heading=(id='step')=>fixtureTreeNodes(module(id)).find(n=>n.props?.className==='visual-step-heading');
  const nodes=fixtureTreeNodes(header()),status=nodes.find(n=>n.props.className?.split(' ').includes('module-missing-action'));
  const body=()=>fixtureTreeNodes(module('step')).find(n=>n.props?.className==='visual-step-body');
  const bodyId=heading().props['aria-controls'];
  assert.equal(heading().type,'button');assert.equal(heading().props.type,'button');assert.equal(heading().props['aria-expanded'],false);
  assert.equal(body().props.id,bodyId);
  assert.equal(status.props['aria-label'].split(' · ')[0],language==='en'?(missing?'Locate missing module input':'Module parameters complete'):(missing?'定位模块缺项':'模块参数齐全'));
  assert.equal(nodes.find(n=>n.props.className==='flow-dot '+(missing?'missing':'ready')).props['aria-hidden'],'true');
  if(missing){
   assert.equal(status.type,'button');
   const {events,pane,pinnedHeading,control,flushFrames}=locateInPane(env,h,body);
   assert(control.getBoundingClientRect().top>pane.getBoundingClientRect().bottom);
   const missingFilter=()=>h.find(n=>n.type==='input'&&n.props.type==='checkbox');
   missingFilter().props.onChange({target:{checked:true}});await h.flush();
   assert.equal(missingFilter().props.checked,true);
   status.props.onClick();await h.flush();flushFrames();
   assert(fixtureTreeNodes(module('step')).some(n=>n.type?.name==='WorkflowInvocationEditor'&&n.props.invocation.id==='step'));
   assert.deepEqual(events,[['pane scroll','smooth'],['control focus',{preventScroll:true}]]);
   const target=control.getBoundingClientRect(),viewport=pane.getBoundingClientRect();
   assert.equal((target.top+target.bottom)/2,(viewport.top+pinnedHeading.offsetHeight+viewport.bottom)/2,
    'center the control in the viewport below the pinned heading');
   assert.equal(heading('other').props['aria-expanded'],false);assert.equal(heading().props['aria-expanded'],true);
   assert.equal(missingFilter().props.checked,false);
   heading().props.onClick();await h.flush();assert.equal(heading().props['aria-expanded'],false);
  }else{assert.equal(status.type,'span');assert.equal(status.props.onClick,undefined);assert.equal(status.props.tabIndex,undefined);}
  heading().props.onClick();await h.flush();assert.equal(heading().props['aria-expanded'],true);assert.equal(heading().props['aria-controls'],bodyId);
  const server=workflowExperienceEnvironment(invoke,undefined,{ssr:true});server.messages.setLanguage(language);
  const {ToastProvider}=server.load('frontend/ui/Toast.tsx');
  // Native button markup supplies Enter/Space activation; the hook fixture
  // above checks the resulting callback/state, not browser event dispatch.
  const html=render(React.createElement(ToastProvider,null,React.createElement(server.load(agentTaskPage).default,props)));
  const headings=[...html.matchAll(/<div class="visual-step-header">(.*?)<\/div>/g)];assert.equal(headings.length,2);
  const actualHeader=headings[1][1];
  assert.match(actualHeader,/<button\b(?=[^>]*type="button")(?=[^>]*class="[^"]*\bvisual-step-heading\b[^"]*")(?=[^>]*aria-expanded="false")[^>]*>/);
  assert(actualHeader.includes(status.props['aria-label']));
  assert.equal((actualHeader.match(/<button/g)||[]).length,missing?2:1);
  assert.deepEqual(calls,[]);assert.deepEqual(parameters,{temperature:missing?null:300});
 });
}

test('graph and list entries share the same group members, and one member opens in only one place',async t=>{
 const calls=[],env=workflowExperienceEnvironment(async(method,data)=>{calls.push({method,data});throw Error('Unexpected IPC '+method);});
 const groupId='scan',members=['cold','warm'],parameters={cold:{value:260},warm:{value:285}};
 const steps=members.map(id=>({id,title:id,fields:[{key:id+'.value',label:id,type:'number',required:true}]}));
 const roadmap=validateRoadmap({schema_version:1,inputs:[],outputs:[],resources:[],
  steps:members.map(id=>({id,label:id,tool:'example.scan',parameter_field:id,inputs:[],outputs:[]})),
  display_groups:[{id:groupId,label:'Temperature scan',members}]});
 const task={id:'scan-task',name:'Temperature scan',threadId:'scan-thread',provider:'codex',workflowVersion:2,parameters,steps,roadmap,missingFields:[],artifacts:[]};
 const h=env.mount(agentTaskPage,agentTaskPageProps(task,{worker:false}));t.after(h.unmount);await h.flush();
 const graph=()=>h.find(n=>n.type?.name==='WorkflowRoadmap'),group=()=>h.find(n=>n.type?.name==='WorkflowInvocationGroup');
 const heading=id=>fixtureTreeNodes(h.find(n=>n.props?.['data-task-step']===id)).find(n=>n.props?.className==='visual-step-heading');
 const focused=[],trigger={isConnected:true,getClientRects:()=>[{}],focus:options=>focused.push(options)};
 const groupView='frontend/features/workflows/WorkflowInvocationEditor.tsx';
 const openMembers=view=>view.find(n=>n.props?.className==='invocation-group-members').props.onToggle({currentTarget:{open:true}});
 const displayed=view=>view.nodes().flatMap(n=>n.props?.['data-group-member']?[n.props['data-group-member']]:[]);
 const drawing=env.mount('frontend/features/workflows/WorkflowRoadmap.tsx',graph().props);t.after(drawing.unmount);await drawing.flush();
 const graphButton=()=>drawing.find(n=>n.props?.['data-roadmap-group']===groupId);
 assert.equal(graphButton().props['aria-expanded'],false);
 graphButton().props.onClick({currentTarget:trigger});await h.flush();drawing.props(graph().props);await drawing.flush();
 const graphPanel=h.id('roadmap-invocation-editor');assert.equal(graphButton().props['aria-expanded'],true);
 assert.equal(graphButton().props['aria-controls'],graphPanel.props.id);
 const underneath=env.mount(groupView,group().props,'WorkflowInvocationGroup');t.after(underneath.unmount);await underneath.flush();
 assert.deepEqual(displayed(underneath),[]);openMembers(underneath);await h.flush();underneath.props(group().props);await underneath.flush();
 assert.deepEqual(displayed(underneath),members);
 assert(members.every(id=>heading(id).props['aria-expanded']===false));
 let stopped=false;graphPanel.props.onKeyDown({key:'Escape',stopPropagation(){stopped=true;}});await h.flush();while(env.frames.length)env.frames.shift()();
 assert.equal(stopped,true);assert.deepEqual(focused,[{preventScroll:true}]);assert(!h.nodes().some(n=>n.props?.['data-testid']==='roadmap-invocation-editor'));
 drawing.props(graph().props);await drawing.flush();assert.equal(graphButton().props['aria-expanded'],false);
 const listButton=()=>h.find(n=>n.props?.['data-module-group']===groupId);
 const listFocus=[],listTrigger={...trigger,focus:options=>listFocus.push(options)};
 assert.equal(listButton().props['aria-expanded'],false);
 listButton().props.onClick({currentTarget:listTrigger});await h.flush();assert.equal(listButton().props['aria-controls'],h.id('module-group-editor').props.id);
 assert.notEqual(listButton().props['aria-controls'],graphPanel.props.id);
 assert.equal(group().props.membersOpen,true);
 const otherPage=env.mount(agentTaskPage,agentTaskPageProps(task,{worker:false}));t.after(otherPage.unmount);await otherPage.flush();
 assert.notEqual(otherPage.find(n=>n.type?.name==='WorkflowRoadmap').props.invocationPanelId,graphPanel.props.id);
 const inList=env.mount(groupView,group().props,'WorkflowInvocationGroup');t.after(inList.unmount);await inList.flush();
 assert.deepEqual(displayed(inList),members);assert.equal(heading('cold').props['aria-expanded'],false);
 const listMembers=inList.find(n=>n.props?.className==='invocation-group-members');
 listMembers.props.onToggle({currentTarget:{open:false}});await h.flush();inList.props(group().props);
 assert.deepEqual(displayed(inList),[]);
 openMembers(inList);await h.flush();inList.props(group().props);assert.deepEqual(displayed(inList),members);
 stopped=false;h.id('module-group-editor').props.onKeyDown({key:'Escape',stopPropagation(){stopped=true;}});await h.flush();while(env.frames.length)env.frames.shift()();
 assert.equal(stopped,true);assert.deepEqual(listFocus,[{preventScroll:true}]);assert.equal(listButton().props['aria-expanded'],false);
 listButton().props.onClick({currentTarget:listTrigger});await h.flush();assert.equal(group().props.membersOpen,true);
 heading('cold').props.onClick();await h.flush();assert(!h.nodes().some(n=>n.props?.['data-testid']==='module-group-editor'));
 assert.equal(heading('cold').props['aria-expanded'],true);assert.equal(heading('warm').props['aria-expanded'],false);
 graph().props.onInvocation({kind:'step',id:'cold',trigger});await h.flush();assert.equal(heading('cold').props['aria-expanded'],false);
 heading('cold').props.onClick();await h.flush();assert.equal(heading('cold').props['aria-expanded'],true);
 assert(!h.nodes().some(n=>n.props?.['data-testid']==='roadmap-invocation-editor'));
 assert.deepEqual(calls,[]);assert.deepEqual(parameters,{cold:{value:260},warm:{value:285}});
});
