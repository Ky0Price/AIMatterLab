import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import ts from 'typescript';import {randomUUID} from 'node:crypto';import {deferred} from "../helpers/agent-hooks.mjs";
import {loadOperationDiagnostics} from '../helpers/frontend-component-loader.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
const operationDiagnostics=loadOperationDiagnostics();
const compiled=ts.transpileModule(fs.readFileSync(new URL("../../frontend/features/compute/ComputeConnectionGuide.tsx",import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const review=()=>({planId:'plan',status:'review',phase:'review',scope:'task',taskId:'flow',ownerName:'Original',locked:true,distributions:['Original'],target:{distribution:'Original',root:'/original',port:8888},connection:'not_run',discovery:'not_run',finished:false});
function harness({plan=review(),connect,cancel,props={}}={}){
 const hooks=[],effects=[],frames=new Map(),intervals=new Map(),calls=[],focus=[],closed=[],toasts=[];let cursor=0,tree,dirty=false,alive=true,frame=0;
 const useState=initial=>{const i=cursor++;if(!hooks[i])hooks[i]={value:typeof initial==='function'?initial():initial};return [hooks[i].value,next=>{hooks[i].value=typeof next==='function'?next(hooks[i].value):next;dirty=true;}];};const useRef=initial=>{const i=cursor++;return hooks[i]??(hooks[i]={current:initial});};const useEffect=(fn,deps)=>{const i=cursor++,old=hooks[i];if(!old||deps.some((value,k)=>value!==old.deps[k])){hooks[i]={deps,cleanup:old?.cleanup};effects.push(()=>{hooks[i].cleanup?.();hooks[i].cleanup=fn();});}};
 const jsx=(type,props)=>{if(props?.ref&&!props.ref.current)props.ref.current={focus:()=>focus.push(type)};return type==='Notice'?{type,props:{...props,role:props.severity==='error'?'alert':'status'}}:{type,props};};
 const invoke=async(method,data)=>{calls.push({method,data});if(method==='compute.connection.plan')return typeof plan==='function'?await plan(data):await plan;if(method==='compute.connection.connect')return connect?await connect:{...review(),status:'connected',phase:'finished',connection:'connected',discovery:'failed',finished:true,error:{code:'discovery_failed',message:'partial'}};if(method==='compute.connection.cancel')return cancel||{...review(),status:'cancelled',connection:'not_run',finished:true};if(method==='compute.connection.status')return {...review(),status:'connecting',phase:'verifying_service'};throw Error('Unexpected IPC');};
 const require=name=>name==='react'?{useState,useRef,useEffect}:name==='react/jsx-runtime'?{jsx,jsxs:jsx,Fragment:'fragment'}:name==="../../api/studio"?{invoke}:name==='../../api/operation-diagnostics'?operationDiagnostics:name==="../../ui/Dialogs"?{Modal:'Modal'}:name==="../../ui/Notice"?{default:"Notice"}:name==="../../ui/Disclosure"?{default:"details"}:name==="../../ui/Toast"?{useToast:()=>({show:value=>toasts.push(value)})}:name==='../../ui/States'?{ErrorState:'ErrorState',LoadingState:'LoadingState'}:{};const module={exports:{}};
 new Function('require','module','exports','crypto','requestAnimationFrame','cancelAnimationFrame','setInterval','clearInterval',compiled)(require,module,module.exports,{randomUUID},fn=>{frames.set(++frame,fn);return frame;},id=>frames.delete(id),fn=>{intervals.set(++frame,fn);return frame;},id=>intervals.delete(id));
 function render(){cursor=0;dirty=false;tree=module.exports.default({taskId:'flow',onClose:value=>closed.push(value),...props});}async function flush(){for(let i=0;i<12;i++){while(effects.length)effects.shift()();await new Promise(resolve=>setImmediate(resolve));if(dirty&&alive)render();for(const [id,fn]of frames){frames.delete(id);fn();}}}function all(node){return Array.isArray(node)?node.flatMap(all):node&&typeof node==='object'?[node,...all(node.props?.children)]:[];}function find(predicate){const value=all(tree).find(predicate);assert(value,'Guide source node missing');return value;}function text(node){return Array.isArray(node)?node.map(text).join(''):node&&typeof node==='object'?text(node.props?.children):node===null||node===undefined||typeof node==='boolean'?'':String(node);}function unmount(){alive=false;for(const hook of hooks)hook?.cleanup?.();}render();return {calls,focus,closed,toasts,flush,find,text,unmount,interact:()=>tree.props.onKeyDownCapture(),poll:async()=>{for(const fn of intervals.values())await fn();}};
}

test('3c164781: a failed initial WSL plan keeps a single recovery action on the original target',()=>checkGenerated(async ({pick,integer,index})=>{
 const taskId='workflow-'+index,profile={id:'profile-'+index,version:integer(1,50)},language=pick(['zh','en']);
 const props=pick([{taskId},{taskId:undefined,profile}]);
 const expected={...props.taskId?{taskId}:{profileId:profile.id,profileVersion:profile.version}};
 let attempts=0;
 const h=harness({props:{...props,language},plan:()=>{
  if(++attempts===1)throw Error('Synthetic plan read failure '+index);
  return {...review(),...props.taskId?{taskId}:{}};
 }});
 try{
  await h.flush();
  const alert=h.find(node=>node.type==='ErrorState');
  assert.equal(alert.props.action.props['data-guide-target'],'wsl-review');
  assert.equal(alert.props.action.props.disabled,false);
  assert.throws(()=>h.find(node=>node.type==='button'&&node.props['data-guide-target']==='wsl-review'));
  const readCalls=()=>h.calls.filter(call=>call.method==='compute.connection.plan').map(({data})=>data);
  assert.deepEqual(readCalls(),[expected]);
  alert.props.action.props.onClick();
  await h.flush();
  assert.deepEqual(readCalls(),[expected,expected]);
  assert.throws(()=>h.find(node=>node.type==='ErrorState'));
  assert.equal(h.find(node=>node.props?.className==='connection-review').type,'section');
  assert.equal(h.calls.filter(call=>call.method==='compute.connection.connect').length,0);
 }finally{h.unmount();}
}));

test('read-only planning and refresh do not invalidate recovery, but one explicit commit notifies before dispatch',async()=>{let starts=0,h;h=harness({props:{onConnectStart:()=>{assert.equal(h.calls.filter(c=>c.method==='compute.connection.connect').length,0);starts++;}}});try{await h.flush();assert.equal(starts,0);h.find(n=>n.type==='button'&&h.text(n)==='重新读取').props.onClick();await h.flush();assert.equal(starts,0);assert.deepEqual(h.toasts,[{message:'连接摘要已重新读取',testId:'connection-reread-feedback'}]);const commit=h.find(n=>n.type==='button'&&n.props.className==='button primary').props.onClick;commit();commit();await h.flush();assert.equal(starts,1);assert.equal(h.calls.filter(c=>c.method==='compute.connection.connect').length,1);}finally{h.unmount();}});
for(const abandoned of ['cancelled','unmounted'])test('a captured connection action cannot dispatch after its guide is '+abandoned,async()=>{let starts=0;const h=harness({props:{onConnectStart:()=>starts++}});try{await h.flush();const commit=h.find(n=>n.type==='button'&&n.props.className==='button primary').props.onClick;if(abandoned==='cancelled'){h.find(n=>n.type==='button'&&h.text(n)==='取消').props.onClick();await h.flush();}else h.unmount();commit();await h.flush();assert.equal(starts,0);assert(!h.calls.some(c=>c.method==='compute.connection.connect'));}finally{h.unmount();}});
test('failure and a late result after cancel never replay the explicit connection or emit another start',async()=>{const wait=deferred();let starts=0;const h=harness({connect:wait.promise,props:{onConnectStart:()=>starts++}});try{await h.flush();h.find(n=>n.type==='button'&&n.props.className==='button primary').props.onClick();await h.flush();assert.equal(starts,1);h.find(n=>n.type==='button'&&h.text(n)==='取消').props.onClick();await h.flush();wait.resolve({...review(),status:'failed',connection:'unknown',finished:true});await h.flush();assert.equal(starts,1);assert.equal(h.calls.filter(c=>c.method==='compute.connection.connect').length,1);assert.deepEqual(h.closed,[false]);}finally{h.unmount();}});
test('async plan load focuses one meaningful confirm CTA; polling never resets focus',async()=>{const wait=deferred(),connection=deferred(),h=harness({plan:wait.promise,connect:connection.promise});await h.flush();assert.equal(h.focus.length,0);wait.resolve(review());await h.flush();assert.deepEqual(h.focus,['button']);h.find(node=>node.type==='button'&&node.props.className==='button primary').props.onClick();await h.flush();await h.poll();await h.flush();assert.deepEqual(h.focus,['button']);assert.equal(h.calls.filter(call=>call.method==='compute.connection.connect').length,1);assert.deepEqual(Object.keys(h.calls.find(call=>call.method==='compute.connection.connect').data).sort(),['planId','requestId']);connection.resolve({...review(),status:'connected',connection:'connected',phase:'finished',finished:true});await h.flush();h.unmount();});
test('a user interacting during async load keeps their focus',async()=>{const wait=deferred(),h=harness({plan:wait.promise});await h.flush();h.interact();wait.resolve(review());await h.flush();assert.equal(h.focus.length,0);h.unmount();});
test('multiple unselected distros focus the choice and require review before connect',async()=>{const h=harness({plan:{...review(),scope:'global',locked:false,target:{distribution:'',root:'/default',port:8767},distributions:['One','Two'],status:'blocked',error:{code:'choose_distribution',message:'choose'}}});await h.flush();assert.deepEqual(h.focus,['select']);assert.equal(h.find(node=>node.type==='button'&&node.props.className==='button primary').props.disabled,true);assert(!h.calls.some(call=>call.method==='compute.connection.connect'));h.unmount();});
test('late plan read after unmount is cancelled and never connects',async()=>{const wait=deferred(),h=harness({plan:wait.promise});await h.flush();h.unmount();wait.resolve(review());await h.flush();assert.deepEqual(h.calls.map(call=>call.method),['compute.connection.plan','compute.connection.cancel']);assert.equal(h.closed.length,0);});
test('explicit management keeps an already verified live worker open without reconnecting',async()=>{const h=harness({plan:{...review(),status:'connected',phase:'connected',connection:'connected',mode:'already_connected',serviceVersion:'current',finished:true}});await h.flush();assert.deepEqual(h.calls.map(call=>call.method),['compute.connection.plan']);assert.equal(h.closed.length,0);assert(!h.calls.some(call=>call.method==='compute.connection.connect'));h.unmount();});
test('partial discovery stays explicit and English guidance does not change the UI language',async()=>{const h=harness({props:{language:'en'}});await h.flush();h.find(node=>node.type==='button'&&node.props.className==='button primary').props.onClick();await h.flush();const status=h.find(node=>node.props?.className==='connection-progress');assert.match(h.text(status),/Connected/);assert.match(h.text(status),/Discovery incomplete/);assert.match(h.text(status),/Not run/);assert(!h.calls.some(call=>call.method==='settings'));h.unmount();});
test('primary connection review is friendly; exact root and port stay in advanced controls',async()=>{const h=harness();await h.flush();const summary=h.find(node=>node.props?.className==='connection-review');assert.match(h.text(summary),/当前流程原服务/);assert.equal(h.text(summary).includes('/original'),false);assert.equal(h.text(summary).includes('8888'),false);assert.equal(h.find(node=>node.type==='input'&&node.props.value==='/original').props.readOnly,true);assert.equal(h.find(node=>node.type==='input'&&node.props.value==='8888').props.readOnly,true);assert.equal(h.find(node=>node.type==='details').props.open,undefined);h.unmount();});
test('first-time distribution selection retains its value and focus while a new plan loads',async()=>{const pending=deferred(),initial={...review(),scope:'global',locked:false,target:{distribution:'',root:'/default',port:8767},distributions:['One','Two'],status:'blocked',error:{code:'choose_distribution',message:'choose'}},h=harness({plan:data=>data.distribution?pending.promise:initial});await h.flush();h.interact();h.find(node=>node.type==='select').props.onChange({target:{value:'Two'}});await h.flush();assert.equal(h.find(node=>node.type==='select').props.value,'Two');assert.equal(h.find(node=>node.type==='select').props.disabled,false);assert.deepEqual(h.focus,['select']);pending.resolve({...initial,planId:'second',status:'review',error:undefined,target:{distribution:'Two',root:'/default',port:8767}});await h.flush();assert.equal(h.find(node=>node.type==='select').props.value,'Two');assert.deepEqual(h.focus,['select']);h.unmount();});


for(const version of ['different','unconfirmed'])test('live '+version+' guide remains inspectable and update requires the explicit same-source CTA',async()=>{
 const p={...review(),connection:'connected',serviceVersion:version,canUpdate:true,mode:'version_review'},h=harness({plan:p,connect:{...p,status:'connected',serviceVersion:'current',canUpdate:false,phase:'finished',finished:true}});await h.flush();assert.equal(h.closed.length,0);assert.equal(h.calls.length,1);const button=h.find(node=>node.type==='button'&&node.props.className==='button primary');assert.match(h.text(button),/按原来源更新作业服务/);assert.equal(button.props.disabled,false);assert.match(h.text(h.find(node=>node.type==='div'&&node.props.className==='compute-connection-guide')),/短暂中断监控连接/);button.props.onClick();await h.flush();const sent=h.calls.find(call=>call.method==='compute.connection.connect');assert.equal(sent.data.update,true);assert.deepEqual(Object.keys(sent.data).sort(),['planId','requestId','update']);assert.equal(h.closed.length,0);h.unmount();
});
test('a stale already-connected label cannot auto-close an unconfirmed version; Done retains only the checked service',async()=>{
 const p={...review(),connection:'connected',serviceVersion:'unconfirmed',mode:'already_connected',status:'review',canUpdate:true},h=harness({plan:p,cancel:{...p,status:'cancelled'}});await h.flush();assert.equal(h.closed.length,0);h.find(node=>node.type==='button'&&h.text(node)==='完成').props.onClick();await h.flush();assert.deepEqual(h.closed,[true]);assert(!h.calls.some(call=>call.method==='compute.connection.connect'));h.unmount();
});
test('choosing another source is a distinct no-task intent and remains explicit across distro replans',async()=>{
 const missing={...review(),scope:'saved-global',taskId:null,canChooseSource:true,status:'blocked',error:{code:'distribution_missing',message:'original missing'}},other={...review(),scope:'global',taskId:null,locked:false,canChooseSource:false,target:{distribution:'Other',root:'/local',port:8767},distributions:['Other']},h=harness({props:{taskId:undefined},plan:data=>data.newSource?other:missing});await h.flush();assert(!h.calls[0].data.newSource);h.find(node=>node.type==='button'&&h.text(node)==='选择其他本地来源').props.onClick();await h.flush();assert.equal(h.calls[1].data.newSource,true);assert(!h.calls[1].data.taskId);h.find(node=>node.type==='select').props.onChange({target:{value:'Other'}});await h.flush();assert.equal(h.calls[2].data.newSource,true);assert.equal(h.calls[2].data.distribution,'Other');assert(!h.calls.some(call=>call.method==='compute.connection.connect'));h.unmount();
});

test('legacy original port input is blank, focused, locked to source and explicitly replanned before Connect',async()=>{const unknown={...review(),status:'blocked',needsLegacyPort:true,portSource:'unknown',target:{distribution:'Original',root:'/original',port:null},error:{code:'legacy_port_unknown',message:'legacy'}},h=harness({plan:data=>data.legacyPort?{...review(),portSource:'human-confirmed',target:{distribution:'Original',root:'/original',port:data.legacyPort.port}}:unknown});await h.flush();const input=h.find(n=>n.type==='input'&&n.props['aria-label']==='核对原服务端口');assert.equal(input.props.value,'');assert.deepEqual(h.focus,['input']);assert.equal(h.find(n=>n.type==='select').props.disabled,true);input.props.onChange({target:{value:'22'}});await h.flush();assert(h.find(n=>n.type==='button'&&h.text(n)==='核对端口并更新摘要').props.disabled);h.find(n=>n.type==='input'&&n.props['aria-label']==='核对原服务端口').props.onChange({target:{value:'9012'}});await h.flush();h.find(n=>n.type==='button'&&h.text(n)==='核对端口并更新摘要').props.onClick();await h.flush();assert.deepEqual(h.calls.filter(c=>c.method==='compute.connection.plan')[1].data,{taskId:'flow',legacyPort:{planId:'plan',port:9012}});assert(!h.calls.some(c=>c.method==='compute.connection.connect'));h.find(n=>n.type==='button'&&n.props.className==='button primary').props.onClick();await h.flush();assert.equal(h.calls.filter(c=>c.method==='compute.connection.connect').length,1);assert(!h.calls.some(c=>c.method==='settings'||c.method==='task.execute'));h.unmount();});
test('late original-port replan is cancelled after guide closure without connecting or changing source',async()=>{const wait=deferred(),unknown={...review(),status:'blocked',needsLegacyPort:true,target:{distribution:'Original',root:'/original',port:null}},h=harness({plan:data=>data.legacyPort?wait.promise:unknown});await h.flush();h.find(n=>n.type==='input'&&n.props['aria-label']==='核对原服务端口').props.onChange({target:{value:'9012'}});await h.flush();h.find(n=>n.type==='button'&&h.text(n)==='核对端口并更新摘要').props.onClick();await h.flush();h.unmount();wait.resolve({...review(),planId:'late'});await h.flush();assert(h.calls.some(c=>c.method==='compute.connection.cancel'&&c.data.planId==='late'));assert(!h.calls.some(c=>c.method==='compute.connection.connect'));});

test('healthy saved global stays open with other-source choice; existing intent persists across summary edits',async()=>{
 const saved={...review(),scope:'saved-global',taskId:null,canChooseSource:true,status:'connected',connection:'connected',mode:'already_connected',serviceVersion:'current'},fresh={...review(),scope:'global',taskId:null,locked:false,intent:'standard'},h=harness({props:{taskId:undefined},plan:data=>data.newSource?{...fresh,intent:data.intent||'standard'}:saved});await h.flush();assert.equal(h.closed.length,0);h.find(n=>n.type==='button'&&h.text(n)==='选择其他本地来源').props.onClick();await h.flush();h.find(n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});await h.flush();assert.equal(h.calls.filter(c=>c.method==='compute.connection.plan').at(-1).data.intent,'existing');h.find(n=>n.type==='select').props.onChange({target:{value:'Original'}});await h.flush();assert.equal(h.calls.filter(c=>c.method==='compute.connection.plan').at(-1).data.intent,'existing');assert(!h.calls.some(c=>c.method==='compute.connection.connect'));h.unmount();
});

for(const [scope,intent,label] of [['global','existing','Existing local connection'],['global','standard','New local connection'],['task','existing','Original workflow service']])test('connection summary identifies actual scope and intent '+scope+'/'+intent,async()=>{
 const h=harness({plan:{...review(),scope,intent},props:{language:'en'}});await h.flush();
 const summary=h.find(n=>n.props?.className==='connection-review');assert.match(h.text(summary),new RegExp(label));
 assert(!h.calls.some(c=>c.method==='compute.connection.connect'));h.unmount();
});


test('manual reread announces only successful current summary; blocked plan is not success',async()=>{
 let value=review();const h=harness({plan:()=>value});await h.flush();assert.equal(h.toasts.length,0);
 const reread=()=>h.find(n=>n.type==='button'&&h.text(n)==='重新读取').props.onClick();reread();await h.flush();assert.deepEqual(h.toasts,[{message:'连接摘要已重新读取',testId:'connection-reread-feedback'}]);
 value={...review(),status:'blocked',error:{code:'binding_missing',message:'source missing'}};reread();await h.flush();assert.equal(h.toasts.length,1);assert(!h.calls.some(c=>c.method==='compute.connection.connect'));h.unmount();
});
test('cancelled late reread cannot announce completion',async()=>{
 const wait=deferred();let first=true;const h=harness({plan:()=>{if(first){first=false;return review();}return wait.promise;}});await h.flush();h.find(n=>n.type==='button'&&h.text(n)==='重新读取').props.onClick();await h.flush();h.find(n=>n.type==='button'&&h.text(n)==='取消').props.onClick();await h.flush();wait.resolve({...review(),planId:'late'});await h.flush();assert.equal(h.toasts.length,0);assert.deepEqual(h.closed,[false]);h.unmount();
});

for(const language of ['zh','en'])for(const status of ['blocked','failed'])test('WSL access denial gives safe '+language+' guidance and requires an explicit refresh from '+status,async()=>{
 const raw='Command failed: wsl.exe -d PrivateDistro; C:\\private\\fixture-secret; Wsl/EnumerateDistros/Service/E_ACCESSDENIED';
 const denied={...review(),status,phase:'finished',finished:true,connection:'unknown',error:{code:'wsl_access_denied',message:raw}},h=harness({plan:denied,props:{language}});
 await h.flush();
 const alert=h.text(h.find(n=>n.props?.role==='alert'));
 if(language==='en'){
  assert.match(alert,/execution context is not permitted to access WSL/);
  assert.match(alert,/normal desktop of the Windows account that installed this distribution/);
  assert.match(alert,/execution environment administrator to configure WSL access/);
 }else assert.equal(alert,'当前执行身份无权访问 WSL。请从安装该发行版的 Windows 账户正常桌面启动，或由执行环境管理员配置 WSL 访问权限。');
 assert(!alert.includes('fixture-secret'));assert(!alert.includes('PrivateDistro'));assert(!alert.includes('Command failed'));
 assert(!/run as administrator|administrator mode|reinstall|recreate/i.test(alert));
 const confirm=h.find(n=>n.type==='button'&&n.props.className==='button primary');assert.equal(confirm.props.disabled,true);
 assert.equal(h.calls.filter(c=>c.method==='compute.connection.plan').length,1);
 confirm.props.onClick();await h.flush();await h.poll();await h.flush();
 assert.equal(h.calls.filter(c=>c.method==='compute.connection.plan').length,1);
 assert(!h.calls.some(c=>c.method==='compute.connection.connect'||c.method==='compute.connection.status'));
 const refresh=h.find(n=>n.type==='button'&&h.text(n)===(language==='en'?'Refresh':'重新读取'));assert.equal(refresh.props.disabled,false);
 refresh.props.onClick();await h.flush();
 assert.equal(h.calls.filter(c=>c.method==='compute.connection.plan').length,2);
 assert(!h.calls.some(c=>c.method==='compute.connection.connect'||c.method==='compute.connection.status'));
 assert.equal(h.toasts.length,0);
 h.unmount();
});


test('connecting acknowledges pending work and blocks duplicate clicks before rerender',async()=>{
 const gate=deferred(),h=harness({connect:gate.promise});await h.flush();const click=h.find(node=>node.type==='button'&&node.props.className==='button primary').props.onClick;click();click();await h.flush();assert.equal(h.calls.filter(call=>call.method==='compute.connection.connect').length,1);assert(h.find(node=>node.props?.label==='连接中…').props.busy);gate.resolve({...review(),status:'connected',connection:'connected',finished:true});await h.flush();h.unmount();
});
