import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {agentHarness,conversation,memoryStorage} from '../helpers/agent-hooks.mjs';
import {appWorkerHarness} from '../helpers/app-worker-hooks.mjs';
import {compileFixtureComponent,fixtureDisclosure,fixtureStateHooks} from '../helpers/frontend-component-loader.mjs';
import {messageForItem} from '../../frontend/features/conversations/message-mapping.mjs';
import {diagnosticRepairRequest,diagnosticAttachmentPrompt,generalDiagnosticAttachmentPrompt} from '../../frontend/features/diagnostics/repair-request.mjs';
import {createDiagnostic,diagnosticContext} from '../../frontend/features/diagnostics/ui-diagnostics.mjs';
import {formatOperationReference} from '../../contracts/frontend/operation-diagnostics.mjs';
import packageMetadata from '../../package.json' with {type:'json'};

const require=createRequire(import.meta.url);

const visit=node=>Array.isArray(node)?node.flatMap(visit):node&&typeof node==='object'?[node,...visit(node.props?.children)]:[];
const textOf=node=>Array.isArray(node)?node.map(textOf).join(''):node==null||typeof node==='boolean'?'':typeof node==='object'?textOf(node.props?.children):String(node);
const panel=(h,id)=>h.find(node=>node.props?.['data-testid']==='agent-question-request'&&node.props['data-request-id']===String(id));

test('high-risk elicitation renders red alert card with impact metadata and danger confirmation while normal stays amber',async()=>{
 const h=agentHarness({props:{sessionSelection:{nonce:'risk',conversation:conversation('codex','risk-thread')}}});
 await h.flush();
 try{
  h.emit({
   provider:'codex',id:'high-1',method:'mcpServer/elicitation/request',
   params:{
    threadId:'risk-thread',mode:'form',serverName:'AIMatterLab',
    message:'Write outside workspace?',requestedSchema:{type:'object',properties:{},additionalProperties:false},
    _meta:{
     codex_approval_kind:'mcp_tool_call',risk_level:'high',
     resolved_target:'/etc/outside-target.conf',boundary_reason:'outside_workspace_write',
     impact:'Creates, modifies, or deletes files outside the selected workspace.',
    },
   },
  });
  h.emit({
   provider:'codex',id:'normal-1',method:'mcpServer/elicitation/request',
   params:{
    threadId:'risk-thread',mode:'form',serverName:'AIMatterLab',
    message:'Confirm queue action?',requestedSchema:{type:'object',properties:{},additionalProperties:false},
    _meta:{codex_approval_kind:'mcp_tool_call',risk_level:'normal'},
   },
  });
  await h.flush();

  const high=panel(h,'high-1');
  assert.equal(high.props['data-risk-level'],'high');
  assert(high.props.className.includes('approval-high-risk'));
  assert.match(textOf(high),/高危操作审批/);
  assert.match(textOf(high),/\/etc\/outside-target\.conf/);
  assert.match(textOf(high),/outside_workspace_write/);
  const confirmBtn=visit(high).find(n=>n.type==='button'&&n.props.children==='确认执行高危操作');
  assert.ok(confirmBtn);
  assert.equal(confirmBtn.props.variant,'danger');

  const normal=panel(h,'normal-1');
  assert.equal(normal.props['data-risk-level'],'normal');
  assert(!normal.props.className.includes('approval-high-risk'));
  assert.match(textOf(normal),/需要你的决定/);
 }finally{h.unmount();}
});

test('messageForItem maps subagentActivity states into collapsible tool rows',()=>{
 const running=messageForItem({id:'sub-1',type:'subagentActivity',childSessionId:'child-1',status:'inProgress'});
 assert.equal(running.role,'tool');
 assert.equal(running.toolName,'subagent');
 assert.equal(running.activity.state,'running');
 assert.equal(running.activity.summary,'子代理协作中');

 const completed=messageForItem({id:'sub-1',type:'subagentActivity',childSessionId:'child-1',provider:'spawn',stopReason:'completed',summary:'Logs checked',status:'completed'});
 assert.equal(completed.activity.state,'completed');
 assert.equal(completed.activity.summary,'子代理已完成');
 assert.match(completed.activity.details,/Logs checked/);

 const failed=messageForItem({id:'sub-2',type:'subagentActivity',childSessionId:'child-2',status:'failed'});
 assert.equal(failed.activity.state,'failed');
 assert.equal(failed.activity.summary,'子代理执行失败');
});

test('diagnosticAttachmentPrompt and App one-click repair create attachment and avoid dumping JSON into user draft',async()=>{
 const task={id:'wf-1',provider:'deepseek',threadId:'orig-1',parameterRevision:2,parameters:{engine:'pydyn.md'}};
 const conv={...conversation('deepseek','orig-1'),taskId:'wf-1'};
 const opRef=formatOperationReference(packageMetadata.version,'deployment.execute');
 const record=createDiagnostic('Boom at line 10',diagnosticContext(task,{target:'local',targetId:'env',projectId:'p'},'execute','r1'),'error',opRef);
 const req=diagnosticRepairRequest(record,task);
 assert(req.evidence);
 const shortPrompt=diagnosticAttachmentPrompt(record,task,'diag-abc-123');
 assert(shortPrompt.length<600);
 assert.match(shortPrompt,/read_diagnostic_attachment\({"diagnostic_id":"diag-abc-123"}\)/);
 assert(!shortPrompt.includes('"currentDraft"'));

 const storage=memoryStorage();
 storage.setItem('studio.section','deployment:wf-1');
 const app=appWorkerHarness({
  storage,
  override:(method,data,standard)=>{
   if(method==='task.list')return [task];
   if(method==='conversation.list')return [conv];
   if(method==='conversation.select')return conv;
   if(method==='diagnostics.create')return {diagnostic_id:'diag-abc-123',operation_ref:opRef,surface:'workflow-deployment',summary:'Boom',evidence_ref:'ref',created_at:1};
   return standard(method,data);
  },
 });
 try{
  await app.flush();
  app.find(n=>n.type==='./DeploymentPanel').props.onRepair(req);
  await app.flush();
  const createdCall=app.calls.find(c=>c.method==='diagnostics.create');
  assert.ok(createdCall);
  assert.equal(createdCall.data.details.diagnostic.error,'Boom at line 10');
  const intent=app.find(n=>n.type==='./Agent').props.intent;
  assert.match(intent.text,/read_diagnostic_attachment\({"diagnostic_id":"diag-abc-123"}\)/);
  assert(intent.text.length<600);
 }finally{app.unmount();}
});

test('Agent renders collapsible composer-diagnostic-tag for diagnosticAttachment and removes on click',async()=>{
 const h=agentHarness({
  props:{
   sessionSelection:{nonce:'diag',conversation:conversation('deepseek','diag-thread')},
   intent:{
    id:'intent-diag-1',provider:'deepseek',threadId:'diag-thread',
    text:'请调用 read_diagnostic_attachment({"diagnostic_id":"diag-tag-1"})',
    diagnosticAttachment:{diagnosticId:'diag-tag-1',operationRef:'0.3.6#global.toast',summary:'Synthetic error summary',surface:'global-toast'},
   },
  },
 });
 await h.flush();
 try{
  const tag=h.find(n=>n.props?.['data-testid']==='composer-diagnostic-tag');
  assert.ok(tag);
  assert.match(textOf(tag),/已附诊断证据.*diag-tag-1/);
  assert.match(textOf(tag),/Synthetic error summary/);
  h.find(n=>n.props?.['data-testid']==='composer-diagnostic-remove').props.onClick();
  await h.flush();
  assert.throws(()=>h.find(n=>n.props?.['data-testid']==='composer-diagnostic-tag'),/Source fixture node not found/);
 }finally{h.unmount();}
});

test('TerminalWorkspaceApproval renders red high-risk card for outside/destructive and primary for independent job',async()=>{
 const src=fs.readFileSync(new URL('../../frontend/features/conversations/TerminalWorkspaceApproval.tsx',import.meta.url),'utf8');
 const compiled=compileFixtureComponent(src,'TerminalWorkspaceApproval.tsx');
 let currentApproval=null;
 const hooks=[];let cursor=0;
 const jsxRuntime=require('react/jsx-runtime');
 const mockReq=id=>{
  if(id==='react'){
   const s=fixtureStateHooks(hooks,()=>cursor++,()=>{});
   return {...s,useEffect:()=>{}};
  }
  if(id==='../../ui/Button')return {default:'button'};
  if(id==='../../ui/Notice')return {default:'div'};
  if(id==='lucide-react')return {Shield:'Shield',ShieldAlert:'ShieldAlert'};
  if(id==='../../api/compute-resources')return {terminalWorkspaceApprovals:{pending:async()=>currentApproval,decide:async()=>({status:'approved'})}};
  if(id==='../../ui/i18n')return {t:v=>v};
  throw Error('Unexpected dep '+id);
 };
 const mod={exports:{}};
 new Function('require','module','exports',compiled)(id=>id==='react/jsx-runtime'?jsxRuntime:mockReq(id),mod,mod.exports);
 const Component=mod.exports.default;

 function renderWithApproval(approval){
  cursor=0;
  hooks[0]={value:approval};
  return Component({provider:'deepseek',threadId:'t1',active:true,selection:'s1',isCurrent:()=>true});
 }
 const highEl=renderWithApproval({approvalId:'a1',provider:'deepseek',threadId:'t1',resourceName:'cluster-a',connectionId:'c1',workspaceRoot:'/work',cwd:'/etc',commands:['rm /etc/x'],paths:['/etc/x'],reason:'outside_workspace',expiresAt:Date.now()+60000,riskLevel:'high',resolvedTarget:'/etc/x',boundaryReason:'outside_workspace',impact:'Outside workspace write'});
 assert.equal(highEl.props['data-risk-level'],'high');
 assert(highEl.props.className.includes('approval-high-risk'));
 assert.match(textOf(highEl),/高危操作审批/);
 assert.match(textOf(highEl),/\/etc\/x/);
 const highBtn=visit(highEl).find(n=>n.type==='button'&&n.props?.['data-testid']==='terminal-workspace-approve');
 assert.equal(highBtn.props.variant,'danger');
 assert.equal(highBtn.props.children,'确认执行高危操作');

 const normEl=renderWithApproval({approvalId:'a2',provider:'deepseek',threadId:'t1',resourceName:'cluster-a',connectionId:'c1',workspaceRoot:'/work',cwd:'/work',commands:['bsub < job.sh'],paths:['/work/job.sh'],reason:'independent_job',expiresAt:Date.now()+60000});
 assert.equal(normEl.props['data-risk-level'],'normal');
 assert(!normEl.props.className.includes('approval-high-risk'));
 const normBtn=visit(normEl).find(n=>n.type==='button'&&n.props?.['data-testid']==='terminal-workspace-approve');
 assert.equal(normBtn.props.variant,'primary');
 assert.equal(normBtn.props.children,'确认执行所列操作');
});

test('InlineDiagnostic supports onRepair and App global toast repairs in ordinary workerless chat',async()=>{
 const diagSrc=fs.readFileSync(new URL('../../frontend/features/diagnostics/DiagnosticNotice.tsx',import.meta.url),'utf8');
 const diagCompiled=compileFixtureComponent(diagSrc,'DiagnosticNotice.tsx');
 const jsxRuntime=require('react/jsx-runtime');
 const diagMod={exports:{}};
 new Function('require','module','exports',diagCompiled)(id=>{
  if(id==='react/jsx-runtime')return jsxRuntime;
  if(id==='./ui-diagnostics.mjs')return {createDiagnostic:err=>createDiagnostic(err,null,'error','ref-1'),diagnosticContext:()=>null,diagnosticCurrent:()=>true,diagnosticPending:()=>false,diagnosticPhase:()=>'failed',diagnosticSeverity:()=>'error',diagnosticSummary:r=>r.raw};
  if(id==='./repair-request.mjs')return {diagnosticRepairRequest:()=>null};
  if(id==='../../../contracts/agent/transcript-sanitizer.mjs')return {sanitizeTranscript:v=>v};
  if(id==='../../api/operation-diagnostics')return {operationErrorReference:()=>'ref-1'};
  if(id==='../../ui/Button')return {default:'button'};
  if(id==='../../ui/Notice')return {default:'notice'};
  if(id==='../../ui/Disclosure')return {default:fixtureDisclosure};
  if(id==='../../ui/i18n')return {t:v=>v};
  if(id==='./diagnostic-repair-context')return {useDiagnosticRepair:()=>globalRepairFn};
  if(id==='./diagnostics.css')return {};
  throw Error('Unexpected dep '+id);
 },diagMod,diagMod.exports);
 let globalRepairFn=null;
 let clicked=null;
 const inline=diagMod.exports.InlineDiagnostic({error:'SSH connection timed out',onRepair:r=>{clicked=r;}});
 const renderedInline=diagMod.exports.default(inline.props);
 const repairBtn=visit(renderedInline).find(n=>n.type==='button'&&n.props?.['data-testid']==='diagnostic-repair');
 assert.ok(repairBtn);
 repairBtn.props.onClick();
 assert.equal(clicked.raw,'SSH connection timed out');

 // InlineDiagnostic uses context repair automatically when onRepair prop is omitted
 const standaloneInline=diagMod.exports.default(diagMod.exports.InlineDiagnostic({error:'Standalone error'}).props);
 assert.equal(visit(standaloneInline).some(n=>n.props?.['data-testid']==='diagnostic-repair'),false);
 const ctxCalls=[];
 globalRepairFn=(record,surface)=>ctxCalls.push({record,surface});
 const contextInline=diagMod.exports.default(diagMod.exports.InlineDiagnostic({error:'Context error',surface:'cluster-page'}).props);
 const ctxBtn=visit(contextInline).find(n=>n.type==='button'&&n.props?.['data-testid']==='diagnostic-repair');
 assert.ok(ctxBtn);
 ctxBtn.props.onClick();
 assert.equal(ctxCalls[0].record.raw,'Context error');
 assert.equal(ctxCalls[0].surface,'cluster-page');

 // ErrorState exposes error-state-repair only when DiagnosticRepairContext provides a handler
 const statesSrc=fs.readFileSync(new URL('../../frontend/ui/States.tsx',import.meta.url),'utf8');
 const statesCompiled=compileFixtureComponent(statesSrc,'States.tsx');
 const statesMod={exports:{}};
 new Function('require','module','exports',statesCompiled)(id=>{
  if(id==='react/jsx-runtime')return jsxRuntime;
  if(id==='lucide-react')return {CircleAlert:'CircleAlert',Inbox:'Inbox'};
  if(id==='./Button')return {default:'button'};
  if(id==='./Disclosure')return {default:fixtureDisclosure};
  if(id==='./LoadingFeedback')return {default:'loading'};
  if(id==='../features/diagnostics/diagnostic-repair-context')return {useDiagnosticRepair:()=>stateRepairFn};
  if(id==='../features/diagnostics/ui-diagnostics.mjs')return {createDiagnostic};
  if(id==='./i18n')return {t:v=>v};
  if(id==='./components/states.css')return {};
  throw Error('Unexpected dep '+id);
 },statesMod,statesMod.exports);
 let stateRepairFn=null;
 const plainError=statesMod.exports.ErrorState({title:'Cluster failed'});
 assert.equal(visit(plainError).some(n=>n.props?.['data-testid']==='error-state-repair'),false);
 const stateRepairCalls=[];
 stateRepairFn=(record,surface)=>stateRepairCalls.push({record,surface});
 const wiredError=statesMod.exports.ErrorState({title:'Cluster failed',retained:'Draft preserved',repairSurface:'cluster-run'});
 const errBtn=visit(wiredError).find(n=>n.props?.['data-testid']==='error-state-repair');
 assert.ok(errBtn);
 errBtn.props.onClick();
 assert.match(stateRepairCalls[0].record.raw,/Cluster failed — Draft preserved/);
 assert.equal(stateRepairCalls[0].surface,'cluster-run');

 const conv=conversation('deepseek','ordinary-1');
 const storage=memoryStorage();
 storage.setItem('studio.conversation',conv.id);
 const app=appWorkerHarness({
  storage,
  override:(method,data,standard)=>{
   if(method==='conversation.list')return [conv];
   if(method==='conversation.select')return conv;
   if(method==='worker.status')return {status:'disconnected',checkedAt:1};
   if(method==='diagnostics.create')return {diagnostic_id:'diag-global-1',operation_ref:data.operationRef,surface:data.surface,summary:data.summary,evidence_ref:'ref',created_at:1};
   return standard(method,data);
  },
 });
 try{
  await app.flush();
  app.find(n=>n.type==='./Agent').props.onError(new Error('No worker failure'));
  await app.flush();
  const toast=app.notifications.find(n=>n.testId==='global-diagnostic-toast');
  assert.ok(toast);
  assert.equal(typeof toast.message.props.onRepair,'function');
  toast.message.props.onRepair();
  await app.flush();
  const createdCall=app.calls.find(c=>c.method==='diagnostics.create');
  assert.ok(createdCall);
  assert.equal(createdCall.data.scope.threadId,'ordinary-1');
  const intent=app.find(n=>n.type==='./Agent').props.intent;
  assert.match(intent.text,/read_diagnostic_attachment\({"diagnostic_id":"diag-global-1"}\)/);
  assert.equal(intent.diagnosticAttachment.diagnosticId,'diag-global-1');
  assert.match(generalDiagnosticAttachmentPrompt({raw:'err'},'diag-global-1'),/read_diagnostic_attachment/);
 }finally{app.unmount();}
});
