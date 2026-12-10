import * as runReceipts from '../../contracts/compute/run-operation-receipt.mjs';
import {frontendComponentLoader,fixtureControlModule,loadOperationDiagnostics,loadFrontendI18n} from '../helpers/frontend-component-loader.mjs';
import {frontendSource} from "../helpers/frontend-source-paths.mjs";
// Actual RunReview/RunDetail hooks and JSX; controlled API responses, no desktop or run execution.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {randomUUID} from 'node:crypto';
import {ObservedRead} from "../../frontend/api/observed-read.mjs";
import * as logBuffer from "../../frontend/features/runs/log-buffer.mjs";
import * as runReviewDraft from "../../frontend/features/runs/run-review-draft.mjs";
import * as resumeParameters from '../../frontend/features/runs/resume-parameters.mjs';

import {runContinuation} from "../../frontend/features/runs/run-continuation.mjs";

import * as taskFieldsOwner0 from "../../contracts/workflows/task-fields.mjs";
import * as taskFieldsOwner1 from "../../frontend/ui/task-fields.mjs";
import * as taskFieldsOwner2 from "../../frontend/features/conversations/workflow-intent.mjs";
const taskFields={...taskFieldsOwner0,...taskFieldsOwner1,...taskFieldsOwner2};
const {version}=JSON.parse(fs.readFileSync(new URL('../../package.json',import.meta.url),'utf8'));


const binding={schema_version:1,workflow_id:'workflow',execution_id:'execution',step_id:'first',snapshot_sha256:'a'.repeat(64),group_id:'reference',group_version:'b'.repeat(64),configuration_id:'configuration',execution_skill_id:'skill',execution_skill_sha256:'c'.repeat(64)};
const run=(status='draft',bound=false)=>({id:'run',name:'Controlled UI run',project_id:'project',environment_id:'environment',gpu:0,max_seconds:30,directory:'/fixture/run',engine:'gpumd.md',status,validation:{status:status==='ready'?'passed':'not_run'},parameters:{},command:['fixture'],inputs:{'run.in':'snapshot'},created_at:1,updated_at:1,...bound?{studio_workflow_binding:binding}:{}});
const reviewParent={...run(),action_revision:7},reviewChild={...run(),id:'review-child',name:'Reviewed original input',directory:'/fixture/review-child',revision_of:reviewParent.id,action_revision:0,created_at:2,updated_at:2};
const retiredReviewParent={...reviewParent,status:'cancelled',superseded_by:reviewChild.id,action_revision:8};
const reviewSourceId='a'.repeat(64);
const validationScope=frontendComponentLoader()('frontend/features/runs/validation-scope.ts');
const runSource=letter=>JSON.stringify(['worker-source',letter.repeat(64)]);
const fixtureI18n=loadFrontendI18n({getItem:()=>null});
const {default:StatusBadge}=frontendComponentLoader({'./i18n':fixtureI18n})('frontend/ui/StatusBadge.tsx');
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
function harness(t,{component='RunDetail',props={},override,confirm=async()=>true,storageValues=[],storageUnavailable=false}={}){
 const calls=[],errors=[],opened=[],replaced=[],refreshes=[],frames=new Map(),modules=new Map(),effects=[],storage=new Map(storageValues);let active,dirty=false,tree,currentProps,disposed=false;
 const hooks={useId(){return hooks.useRef(randomUUID()).current;},useState(initial){const frame=active,index=frame.cursor++;frame.hooks[index]??={value:typeof initial==='function'?initial():initial};return [frame.hooks[index].value,value=>{if(frame.disposed)return;const before=frame.hooks[index].value;frame.hooks[index].value=typeof value==='function'?value(before):value;if(!Object.is(before,frame.hooks[index].value))dirty=true;}];},useRef(value){const frame=active;return frame.hooks[frame.cursor++]??={current:value};},useEffect(fn,deps){const frame=active,index=frame.cursor++,previous=frame.hooks[index];if(!previous||deps.some((value,i)=>!Object.is(value,previous.deps[i]))){const record={deps,cleanup:previous?.cleanup};frame.hooks[index]=record;effects.push(()=>{if(frame.disposed)return;record.cleanup?.();record.cleanup=fn();});}}};
 const standard=async (target,data)=>target==='/api/run/log'?{offset:1,text:'CONTROLLED LOG BODY'}:target==='/api/run/collect'?{run:'run',artifacts:[{name:'receipt.json',size:5}]}:target==='/api/run/file'?{text:'CONTROLLED ARTIFACT BODY'}:target==='/api/run/revise'?reviewChild:target==='/api/run/validate'?{...run('ready'),id:'revision'}:target==='/api/run/submit'?{...(data.run_id===reviewChild.id?reviewChild:run()),status:'queued',action_revision:1,updated_at:3,submit_attempted:true}:target==='/api/run/resume'?{id:'continuation'}:target==='/api/run/cancel'?run('cancelled'):target==='/api/run/status'?run('unknown'):Promise.reject(Error('Unexpected controlled API '+target));
 const api=async(method,target,data,_options,sourceId)=>{calls.push({method,target,data,sourceId});return override?override(target,data,()=>standard(target,data)):standard(target,data);};
 const invoke=async(method,data)=>{calls.push({method,target:method,data});return {};};
 const diagnostics=loadOperationDiagnostics(invoke);
 function load(name){if(modules.has(name))return modules.get(name);const source=fs.readFileSync(frontendSource(name+'.tsx'),'utf8'),compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,module={exports:{}};modules.set(name,module.exports);
  const require=target=>target==='./validation-scope'?validationScope:target.endsWith('/run-operation-receipt.mjs')?runReceipts:target==='react'?hooks:target==='react/jsx-runtime'?{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props}),Fragment:'fragment'}:target==='../tools/MagusMatterSim'?load('MagusMatterSim'):target==='./RunDetail'?load('RunDetail'):target==='./resume-parameters.mjs'?resumeParameters:target==='./run-review-draft.mjs'?runReviewDraft:target==='./log-buffer.mjs'?logBuffer:["./run-continuation.mjs"].includes(target)?{runContinuation}:["../../api/observed-read.mjs"].includes(target)?{ObservedRead}:["./workflow-intent.mjs","../../../contracts/workflows/task-fields.mjs","../../ui/task-fields.mjs"].includes(target)?taskFields:['../../api/studio','../../api/worker'].includes(target)?{api,invoke}:target==='../../api/operation-diagnostics'?diagnostics:target==='../../ui/i18n'?fixtureI18n:target==='../../ui/Dialogs'?{Badge:StatusBadge,Modal:'Modal'}:target==='../../ui/ConfirmDialog'?{useConfirm:()=>confirm}:target==='../../ui/Toast'?{useToast:()=>({show(){},dismiss(){}}),UNDO_TOAST_DURATION:8000}:fixtureControlModule(target)??new Proxy({},{get:(_value,key)=>String(key)});
  const storagePort={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},windowPort={studio:{onEvent:()=>()=>{}},confirm:()=>true,addEventListener(){},removeEventListener(){},get localStorage(){if(storageUnavailable)throw Error('SecurityError: storage getter blocked');return storagePort;}};
  new Function('require','module','exports','window','localStorage','crypto',compiled)(require,module,module.exports,windowPort,storagePort,{randomUUID});modules.set(name,module.exports);return module.exports;
 }
 const Root=load(component).default,Detail=load('RunDetail').default;
 function dispose(frame){frame.disposed=true;for(const hook of frame.hooks)hook?.cleanup?.();}
 function render(changes={}){currentProps={...currentProps,...changes};const used=new Set();function call(fn,props,key){let frame=frames.get(key);if(!frame||frame.fn!==fn){if(frame)dispose(frame);frame={fn,hooks:[],cursor:0,count:null,disposed:false};frames.set(key,frame);}used.add(key);frame.cursor=0;active=frame;const result=fn(props);if(frame.count!==null)assert.equal(frame.cursor,frame.count,'hook order/count changed in '+key);frame.count=frame.cursor;active=null;return expand(result,key);}
  function expand(value,key){if(Array.isArray(value))return value.map((child,i)=>expand(child,key+'/'+i));if(!value||typeof value!=='object')return value;if(value.type===Detail)return call(Detail,value.props,key+'/RunDetail');if(value.type===StatusBadge)return expand(StatusBadge(value.props),key+'/StatusBadge');const children=value.props?.action?[value.props.children,value.props.action]:value.props?.children;return {...value,props:{...value.props,children:expand(children,key+'/children')}};}
  dirty=false;tree=call(Root,currentProps,'root');for(const [key,frame]of frames)if(!used.has(key)){dispose(frame);frames.delete(key);}
 }
 currentProps={run:run(),connected:true,environments:[{id:'environment',name:'Fixture'}],theme:'dark',onRefresh:()=>refreshes.push('refresh'),onError:value=>errors.push(value),onReplace:value=>replaced.push(value),onOpenWorkflow:id=>opened.push(id),...props};
 function nodes(value=tree){return Array.isArray(value)?value.flatMap(item=>nodes(item??null)):value&&typeof value==='object'?[value,...nodes(value.props?.children??null)]:[];}
 function text(value=tree){return Array.isArray(value)?value.map(item=>text(item??null)).join(''):value&&typeof value==='object'?text(value.props?.children??null):value==null||typeof value==='boolean'?'':String(value);}
 const buttons=()=>nodes().filter(node=>node.type==='button'),find=label=>{const result=buttons().find(node=>text(node)===label);assert(result,'button '+label);return result;};
 async function flush(){for(let i=0;i<12;i++){while(effects.length)effects.shift()();await new Promise(done=>setImmediate(done));if(dirty&&!disposed)render();}}
 const unmount=()=>{disposed=true;for(const frame of frames.values())dispose(frame);frames.clear();};t.after(unmount);render();return {calls,errors,opened,replaced,refreshes,storage,operationErrorReference:diagnostics.operationErrorReference,render,flush,nodes,text,buttons,find,unmount,click:label=>{const button=find(label);if(!button.props.disabled)button.props.onClick();},run:()=>currentProps.run};
}
const mutations=h=>h.calls.filter(call=>/\/api\/run\/(revise|validate|submit|resume|cancel)$/.test(call.target));
const operationButtons=h=>{const area=h.nodes().find(node=>node.props?.className==='run-actions');assert(area);return h.nodes(area).filter(node=>node.type==='button');};
const executeReview=h=>h.buttons().find(button=>button.props['data-testid']==='execute-reviewed');
const readonlyReview=h=>h.nodes().find(node=>node.props?.['data-testid']==='run-readonly-observation');
const displayedRunStatus=h=>{
 const heading=h.nodes().find(node=>node.props?.className==='detail-heading');assert(heading,'visible run detail heading');
 return h.nodes(heading).find(node=>node.props?.['data-status'])?.props['data-status'];
};
function assertNoPendingCheck(h){
 assert.doesNotMatch(h.text(),/执行反馈中断/);
 assert(!h.buttons().some(button=>h.text(button)==='核对原记录'));
}

test('direct job confirmation declines and cannot submit changed drafts or reconnect to another service',async t=>{
 for(const change of ['cancel','revised','reconnected']){
  const pending=deferred(),requests=[],original=run('draft');
  const h=harness(t,{props:{run:original},confirm:options=>{requests.push(options);return pending.promise;}});await h.flush();
  h.click('提交计算');h.click('提交计算');assert.equal(requests.length,1);assert.equal(requests[0].tone,'danger');assert.equal(requests[0].target,original.name+' · '+original.environment_id);
  if(change==='revised')h.render({run:{...original,inputs:{'run.in':'replacement hash'}}});
  if(change==='reconnected'){h.render({connected:false});await h.flush();h.render({connected:true});}
  await h.flush();assert.equal(mutations(h).length,0);pending.resolve(change!=='cancel');await h.flush();assert.equal(mutations(h).length,0);
 }
});

test('local cancel requires confirmation, rejects a changed run, and preserves unknown cancellation receipts',async t=>{
 const decisions=[],original=run('unknown'),message='Original process could not be verified';
 const h=harness(t,{props:{run:original},confirm:options=>{const response=deferred();decisions.push({options,response});return response.promise;},
  override:(target,data,next)=>target==='/api/run/cancel'?{...original,cancellation:{status:'unconfirmed',signal_sent:false,message}}:next()});
 await h.flush();h.click('取消');h.click('取消');assert.equal(decisions.length,1);assert.equal(decisions[0].options.tone,'danger');
 decisions[0].response.resolve(false);await h.flush();assert.equal(mutations(h).length,0);
 h.click('取消');h.render({run:{...original,id:'different'}});await h.flush();decisions[1].response.resolve(true);await h.flush();assert.equal(mutations(h).length,0);
 h.render({run:original});await h.flush();h.click('取消');decisions[2].response.resolve(true);await h.flush();
 assert.deepEqual(mutations(h).map(({target,data})=>({target,data})),[{target:'/api/run/cancel',data:{run_id:original.id}}]);
 assert(h.text().includes(message+' ['+version+'@run.cancel]'));assert(h.find('核对停止状态'));
 assert.deepEqual(h.calls.filter(call=>call.method==='diagnostics.frontendError').map(call=>call.data),[{edgeId:'run.cancel',message}]);
 assert.deepEqual(h.errors,[]);

 const failure=Error('Original cancellation request failed');
 const rejected=harness(t,{props:{run:original},override:(target,data,next)=>{
  if(target==='/api/run/cancel')throw failure;
  return next();
 }});
 await rejected.flush();rejected.click('取消');await rejected.flush();
 assert.deepEqual(mutations(rejected).map(({target,data})=>({target,data})),[{target:'/api/run/cancel',data:{run_id:original.id}}]);
 assert.equal(rejected.errors.length,1);
 const [diagnostic]=rejected.errors;
 assert.equal(diagnostic.cause,failure);
 assert.equal(diagnostic.message,failure.message);
 assert.equal(rejected.operationErrorReference(diagnostic),version+'@run.cancel');
 assert.deepEqual(rejected.calls.filter(call=>call.method==='diagnostics.frontendError').map(call=>call.data),
  [{edgeId:'run.cancel',message:failure.message}]);
});

for(const status of ['draft','ready','unknown'])test('bound RunReview '+status+' renders the real readonly detail with log/artifacts and an exact original-source return callback',async t=>{
 const h=harness(t,{component:'RunReview',props:{run:run(status,true),draftScope:runSource('a'),workflowOrigin:{sourceId:'a'.repeat(64)}}});await h.flush();assert(h.text().includes('工具组步骤管理'));assert(h.text().includes('CONTROLLED LOG BODY'));assert(!h.buttons().some(button=>button.props['data-testid']==='execute-reviewed'));assert(!operationButtons(h).some(button=>['验证','提交计算','续算','取消'].includes(h.text(button))));
 const before=h.calls.length;h.click('返回所属工具组步骤');await h.flush();assert.deepEqual(h.opened,[{run_id:'run',kind:'local',origin:{sourceId:'a'.repeat(64)},binding}]);assert.equal(h.calls.length,before);h.click('结果');await h.flush();h.click('receipt.json0.0 KB');await h.flush();assert(h.nodes().some(node=>node.props?.value==='CONTROLLED ARTIFACT BODY'));assert.equal(mutations(h).length,0);
});

test('bound detail remains readonly without a navigation callback, and keeps existing queued/running cancellation only',async t=>{
 const absent=harness(t,{props:{run:run('ready',true),onOpenWorkflow:undefined}});await absent.flush();assert(absent.text().includes('工具组步骤管理'));assert(!absent.buttons().some(button=>hText(button)==='返回所属工具组步骤'));assert.equal(mutations(absent).length,0);
 for(const status of ['queued','running']){const h=harness(t,{props:{run:run(status,true)}});await h.flush();h.click('取消');await h.flush();assert.deepEqual(mutations(h).map(call=>call.target),['/api/run/cancel']);assert(!operationButtons(h).some(button=>['验证','提交计算','续算'].includes(h.text(button))));}
 const withoutOrigin=harness(t,{props:{run:run('ready',true),sourceScope:runSource('a')}});await withoutOrigin.flush();
 assert(!withoutOrigin.buttons().some(button=>button.props['data-testid']==='open-tool-workflow-step'));
 function hText(value){return typeof value==='string'?value:Array.isArray(value)?value.map(hText).join(''):value&&typeof value==='object'?hText(value.props?.children):'';}
});

test('RunReview shows the confirmed child immediately and fences stale parent and child across host handoff',async t=>{
 const draftScope=runSource('a'),submitting=deferred(),h=harness(t,{component:'RunReview',props:{run:reviewParent,draftScope},
  override:(target,data,next)=>target==='/api/run/submit'?submitting.promise:next()});
 await h.flush();const execute=executeReview(h).props.onClick;execute();execute();await h.flush();
 h.render({run:retiredReviewParent});await h.flush();
 assert.equal(executeReview(h)?.props.disabled,true);
 assert.match(h.text(executeReview(h)),/正在核对输入并提交/);
 const queued={...reviewChild,status:'queued',action_revision:1,updated_at:3,submit_attempted:true};
 submitting.resolve(queued);await h.flush();
 const assertChild=(status,label)=>{
  assert.equal(displayedRunStatus(h),status);assert.match(h.text(),new RegExp(label));
  assert.match(h.text(),/Reviewed original input/);assert(!executeReview(h));
  assert(!operationButtons(h).some(button=>h.text(button)==='提交计算'));assertNoPendingCheck(h);
 };
 assertChild('queued','排队中');assert.deepEqual(h.replaced,[queued]);assert.deepEqual(h.errors,[]);
 h.render({run:reviewParent});await h.flush();execute();assertChild('queued','排队中');
 h.render({run:{...reviewParent,parameters:{temperature:310},action_revision:8}});await h.flush();
 assert(!executeReview(h));assert(readonlyReview(h));assertNoPendingCheck(h);
 h.render({run:{...queued,status:'running',action_revision:2,updated_at:4}});await h.flush();assertChild('running','运行中');
 h.render({run:queued});await h.flush();assertChild('running','运行中');
 h.render({run:reviewChild});await h.flush();assertChild('running','运行中');
 h.render({run:retiredReviewParent});await h.flush();assertChild('running','运行中');
 const other={...run('ready'),id:'independent',directory:'/fixture/independent',name:'Independent draft',created_at:5,action_revision:3};
 h.render({run:other});await h.flush();assertNoPendingCheck(h);assert.equal(executeReview(h)?.props.disabled,false);
 const name=h.nodes().find(node=>node.type==='input'&&node.props.value===other.name);assert(name&&!name.props.disabled);
 name.props.onChange({target:{value:'My separate inputs'}});await h.flush();
 assert(h.nodes().some(node=>node.type==='input'&&node.props.value==='My separate inputs'));
 assert.doesNotMatch(h.text(),/Reviewed original input/);
 for(const changed of [{run:{...reviewParent,directory:'/another/run'}},{run:{...reviewParent,project_id:'another'}},{run:reviewParent,draftScope:runSource('b')}]){
  h.render(changed);await h.flush();execute();assert.doesNotMatch(h.text(),/Reviewed original input/);assertNoPendingCheck(h);
 }
 h.render({run:reviewParent,draftScope});await h.flush();execute();assertChild('running','运行中');
 assert.deepEqual(h.replaced,[queued]);
 assert.deepEqual(mutations(h).map(({target,data,sourceId})=>[target,data.run_id,data.expected_revision,sourceId]),[
  ['/api/run/revise',reviewParent.id,7,reviewSourceId],['/api/run/submit',reviewChild.id,0,reviewSourceId],
 ]);
});

test('an early child selection cannot re-execute while the original submit receipt is delayed',async t=>{
 const submitting=deferred(),h=harness(t,{component:'RunReview',props:{run:reviewParent,draftScope:runSource('a')},
  override:(target,data,next)=>target==='/api/run/submit'?submitting.promise:next()});
 await h.flush();const execute=executeReview(h).props.onClick;execute();await h.flush();
 h.render({run:reviewChild});await h.flush();execute();
 assert(!executeReview(h));assert(readonlyReview(h));assertNoPendingCheck(h);
 assert.equal(h.find('提交计算').props.disabled,true);
 assert(h.nodes().some(node=>node.props?.busy&&node.props.label==='正在核对输入并提交…'));
 const queued={...reviewChild,status:'queued',action_revision:1,updated_at:3,submit_attempted:true};
 submitting.resolve(queued);await h.flush();execute();
 assert.equal(displayedRunStatus(h),'queued');assertNoPendingCheck(h);assert.deepEqual(h.replaced,[]);
 assert.deepEqual(mutations(h).map(call=>[call.target,call.data.run_id]),[
  ['/api/run/revise',reviewParent.id],['/api/run/submit',reviewChild.id],
 ]);
});

test('a late confirmed receipt never navigates away from an independent draft or sends its data there',async t=>{
 const submitting=deferred(),h=harness(t,{component:'RunReview',props:{run:reviewParent,draftScope:runSource('a')},
  override:(target,data,next)=>target==='/api/run/submit'?submitting.promise:next()});
 await h.flush();h.click('确认并执行');await h.flush();
 const other={...run(),id:'other',directory:'/fixture/other',name:'Next independent draft',created_at:3};
 h.render({run:other});await h.flush();
 submitting.resolve({...reviewChild,status:'queued',action_revision:1,updated_at:3,submit_attempted:true});await h.flush();
 assert(h.nodes().some(node=>node.type==='input'&&node.props.value===other.name&&!node.props.disabled));
 assert.doesNotMatch(h.text(),/Reviewed original input/);assertNoPendingCheck(h);
 assert.deepEqual(h.replaced,[]);assert.deepEqual(h.refreshes,[]);
 h.render({run:retiredReviewParent});await h.flush();
 assert.equal(displayedRunStatus(h),'queued');assertNoPendingCheck(h);
 assert.deepEqual(mutations(h).map(call=>call.target),['/api/run/revise','/api/run/submit']);
});

test('RunReview keeps hook order while switching independent, workflow-bound and read-only records',async t=>{
 const draft={...run('ready'),id:'separate-draft',directory:'/fixture/separate-draft',action_revision:2};
 const bound={...run('ready',true),id:'bound',directory:'/fixture/bound'};
 const history={...run(),id:'history',directory:'/fixture/history',migration_origin:{run_id:'original-history'}};
 const unknown={...run('unknown'),id:'unknown',directory:'/fixture/unknown',action_revision:2};
 const h=harness(t,{component:'RunReview',props:{run:draft,draftScope:runSource('a')}});await h.flush();
 const execute=executeReview(h).props.onClick;
 for(const record of [bound,history,unknown]){
  h.render({run:record});await h.flush();execute();assert(!executeReview(h));assert.equal(displayedRunStatus(h),record.status);
  if(record===bound)assert.match(h.text(),/工具组步骤管理/);
  if(record===history){assert(readonlyReview(h));const submit=h.find('提交计算');assert.equal(submit.props.disabled,true);submit.props.onClick();}
  if(record===unknown){assert.match(h.text(),/状态未知/);assert(!operationButtons(h).some(button=>['验证','提交计算'].includes(h.text(button))));}
 }
 h.render({run:draft});await h.flush();assert.equal(executeReview(h)?.props.disabled,false);
 assert.deepEqual(mutations(h),[]);
});

test('review completed while hidden shows inspection, not interrupted submission',async t=>{
 const saving=deferred(),h=harness(t,{component:'RunReview',props:{run:reviewParent,draftScope:runSource('a')},
  override:(target,data,next)=>target==='/api/run/revise'?saving.promise:next()});
 await h.flush();const execute=executeReview(h).props.onClick;execute();await h.flush();
 h.render({run:retiredReviewParent,viewActive:false});await h.flush();saving.resolve(reviewChild);await h.flush();
 assertNoPendingCheck(h);assert.match(h.text(),/此草稿已被审阅版本替换 · 未提交/);
 assert.match(h.text(),/Reviewed original input/);assert.equal(displayedRunStatus(h),'draft');assert(readonlyReview(h));
 assert.equal(h.find('提交计算').props.disabled,true);
 assert(!executeReview(h));assert.deepEqual(h.replaced,[]);
 h.render({viewActive:true});await h.flush();execute();assertNoPendingCheck(h);
 assert.equal(h.find('提交计算').props.disabled,true);
 assert.deepEqual(mutations(h).map(call=>call.target),['/api/run/revise']);
});

test('legacy detail still validates/submits/resumes, and bound mode blocks captured stale generic handlers',async t=>{
 const h=harness(t,{props:{run:run('ready')}});await h.flush();const validate=h.find('验证'),submit=h.find('提交计算');h.click('验证');await h.flush();h.click('提交计算');await h.flush();assert.deepEqual(mutations(h).map(call=>call.target),['/api/run/validate','/api/run/submit']);const before=mutations(h).length;h.render({run:run('ready',true)});await h.flush();validate.props.onClick();submit.props.onClick();await h.flush();assert.equal(mutations(h).length,before);
 const resume=harness(t,{props:{run:run('failed')},storageValues:[['studio.resume.run',JSON.stringify({key:'existing-attempt',parameters:{checkpoint_files:['restart.xyz']}})]]});await resume.flush();resume.click('续算');await resume.flush();resume.click('重试同一续算请求');await resume.flush();assert.equal(mutations(resume)[0].target,'/api/run/resume');assert.equal(mutations(resume)[0].data.parameters.idempotency_key,'existing-attempt');
});

test('bound transition blocks a captured Review execute and an in-flight legacy revision before validation/submission',async t=>{
 const props={run:reviewParent,draftScope:runSource('a')},bound={...reviewParent,studio_workflow_binding:binding};
 const h=harness(t,{component:'RunReview',props});await h.flush();const execute=h.find('确认并执行');h.render({run:bound});await h.flush();execute.props.onClick();await h.flush();assert.equal(mutations(h).length,0);
 const gate=deferred(),entered=deferred(),pending=harness(t,{component:'RunReview',props,override:(target,data,next)=>{if(target==='/api/run/revise'){entered.resolve();return gate.promise;}return next();}});await pending.flush();pending.click('确认并执行');await entered.promise;pending.render({run:bound});await pending.flush();gate.resolve(reviewChild);await pending.flush();assert.deepEqual(mutations(pending).map(call=>call.target),['/api/run/revise']);assert.equal(pending.replaced.length,0);
});

test('bound transition hides a cached continuation dialog, prevents its stale handler, and preserves the old attempt record',async t=>{
 const cached=JSON.stringify({key:'unknown-attempt',parameters:{checkpoint_files:['restart.xyz']}}),h=harness(t,{props:{run:run('failed')},storageValues:[['studio.resume.run',cached]]});await h.flush();h.click('续算');await h.flush();const retry=h.find('重试同一续算请求');h.render({run:run('failed',true)});await h.flush();assert(!h.buttons().some(button=>['续算','重试同一续算请求','创建续算草稿'].includes(h.text(button))));retry.props.onClick();await h.flush();assert.equal(mutations(h).length,0);assert.equal(h.storage.get('studio.resume.run'),cached);
});

test('actual Review remount restores resources, scientific parameters, input paths and source edits without worker writes',async t=>{
 const props={draftScope:runSource('a')},override=(target,data,next)=>target==='/api/run/input'?{editable:true,text:'Original input',sha256:'a'.repeat(64)}:next();
 const first=harness(t,{component:'RunReview',props,override});await first.flush();
 const change=(predicate,value)=>{const node=first.nodes().find(predicate);assert(node,'editable target');node.props.onChange({target:{value}});};
 change(node=>node.type==='input'&&node.props.value==='Controlled UI run','My unsent revision');await first.flush();
 change(node=>node.type==='input'&&node.props.value===30,'120');await first.flush();
 first.nodes().find(node=>node.type==='ParameterFields').props.onChange('temperature',350);await first.flush();
 first.click('run.in');await first.flush();first.nodes().find(node=>node.type==='CodeEditor').props.onChange('Edited scientific input');await first.flush();
 assert(first.text().includes('本地编辑草稿已保留'));assert.equal(mutations(first).length,0);const saved=[...first.storage];first.unmount();
 const reopened=harness(t,{component:'RunReview',props,override,storageValues:saved});await reopened.flush();
 assert(reopened.nodes().some(node=>node.type==='input'&&node.props.value==='My unsent revision'));assert(reopened.nodes().some(node=>node.type==='input'&&node.props.value===120));assert.equal(reopened.nodes().find(node=>node.type==='ParameterFields').props.parameters.temperature,350);
 assert(first.calls.some(call=>call.target==='/api/run/input'&&call.sourceId==='a'.repeat(64)));
 reopened.click('run.in *');await reopened.flush();assert.equal(reopened.nodes().find(node=>node.type==='CodeEditor').props.value,'Edited scientific input');
 reopened.render({draftScope:runSource('b')});await reopened.flush();assert(reopened.nodes().some(node=>node.type==='input'&&node.props.value==='Controlled UI run'));
 reopened.render(props);await reopened.flush();assert(reopened.nodes().some(node=>node.type==='input'&&node.props.value==='My unsent revision'));assert.equal(mutations(reopened).length,0);
 reopened.click('丢弃本地草稿');await reopened.flush();assert(reopened.nodes().some(node=>node.type==='input'&&node.props.value==='Controlled UI run'));assert(!reopened.text().includes('本地编辑草稿已保留'));assert.equal(mutations(reopened).length,0);
});

test('changing the source path asks before discarding file edits and cannot apply a stale confirmation',async t=>{
 const pending=[],h=harness(t,{component:'RunReview',props:{draftScope:runSource('a')},
  confirm:options=>{const answer=deferred();pending.push({answer,options});return answer.promise;},
  override:(target,data,next)=>target==='/api/run/input'?{editable:true,text:'Original'}:next()});
 await h.flush();h.click('run.in');await h.flush();h.nodes().find(n=>n.type==='CodeEditor').props.onChange('Unsaved input edits');await h.flush();
 const field=()=>h.nodes().find(n=>n.props?.['aria-label']==='run.in');
 field().props.onChange({target:{value:'/fixture/replacement.in'}});assert.equal(pending[0].options.target,'run.in');
 pending[0].answer.resolve(false);await h.flush();assert.equal(field().props.value,'/fixture/run/simulation/run.in');
 assert.equal(h.nodes().find(n=>n.type==='CodeEditor').props.value,'Unsaved input edits');
 field().props.onChange({target:{value:'/fixture/replacement.in'}});
 h.render({draftScope:runSource('b')});await h.flush();pending[1].answer.resolve(true);await h.flush();
 assert.equal(field().props.value,'/fixture/run/simulation/run.in');assert.equal(mutations(h).length,0);
});

test('Review baseline conflicts expose the retained draft and block execution until explicit discard',async t=>{
 const h=harness(t,{component:'RunReview',props:{draftScope:'same-source'}});await h.flush();h.nodes().find(node=>node.type==='input'&&node.props.value==='Controlled UI run').props.onChange({target:{value:'Important old edit'}});await h.flush();h.render({run:{...run(),parameters:{temperature:400}}});await h.flush();assert(h.text().includes('原始记录已变化'));assert(h.text().includes('Important old edit'));assert.equal(h.find('确认并执行').props.disabled,true);h.find('确认并执行').props.onClick();await h.flush();assert.equal(mutations(h).length,0);
 h.click('丢弃本地草稿');await h.flush();assert.equal(h.find('确认并执行').props.disabled,false);assert.equal(h.nodes().find(node=>node.type==='ParameterFields').props.parameters.temperature,400);assert.equal(mutations(h).length,0);
});

test('Review remains editable when the localStorage getter throws and reports memory-only drafts',async t=>{
 const props={draftScope:'blocked-storage-source'},first=harness(t,{component:'RunReview',props,storageUnavailable:true});await first.flush();assert(first.text().includes('本地持久化失败'));first.nodes().find(node=>node.type==='input'&&node.props.value==='Controlled UI run').props.onChange({target:{value:'Memory-only edit'}});await first.flush();assert(first.nodes().some(node=>node.type==='input'&&node.props.value==='Memory-only edit'));first.unmount();const remounted=harness(t,{component:'RunReview',props,storageUnavailable:true});await remounted.flush();assert(remounted.nodes().some(node=>node.type==='input'&&node.props.value==='Memory-only edit'));assert(remounted.text().includes('本地持久化失败'));assert.equal(mutations(first).length+mutations(remounted).length,0);
});


test('pending run validation gives feedback and excludes a second dispatch before rerender',async t=>{
 const gate=deferred(),h=harness(t,{props:{run:run('ready')},override:(target,_data,standard)=>target==='/api/run/validate'?gate.promise:standard()});await h.flush();const click=h.find('验证').props.onClick;click();click();await h.flush();assert.equal(h.calls.filter(call=>call.target==='/api/run/validate').length,1);assert(h.nodes().find(node=>node.props?.label==='正在验证输入…')?.props.busy);gate.resolve(run('ready'));await h.flush();assert.equal(h.find('验证').props.disabled,false);
});
