import assert from 'node:assert/strict';
import test from 'node:test';
import {agentTaskPage,agentTaskPageProps,workflowExperienceEnvironment} from '../helpers/workflow-experience-components.mjs';
import {formatOperationReference,parseOperationReference} from '../../contracts/frontend/operation-diagnostics.mjs';
import {followedProjectId} from '../../frontend/app/project-follow.mjs';
import {enqueueSshGuide,takeQueuedSshGuide} from '../../frontend/app/ssh-guide-queue.mjs';
import {createComposerDrafts} from '../../frontend/features/conversations/composer-drafts.mjs';
import {messageMarkup} from '../../frontend/features/conversations/message-markup.mjs';
import {createDiagnosticJournal, diagnosticContext, diagnosticCurrent} from '../../frontend/features/diagnostics/ui-diagnostics.mjs';
import {diagnosticRepairRequest} from '../../frontend/features/diagnostics/repair-request.mjs';
import {parseChartData} from '../../frontend/ui/chart-data.mjs';
import {resumedEffort} from '../../frontend/features/conversations/resume-effort.mjs';
import {appendLogChunks, logText} from '../../frontend/features/runs/log-buffer.mjs';
import {runContinuation} from '../../frontend/features/runs/run-continuation.mjs';
import {DeploymentOutbox} from '../../frontend/features/workflows/deployment-draft.mjs';
import {DraftOutbox,workflowOutbox} from '../../frontend/features/workflows/draft-outbox.mjs';
import {stepMatchesQuery} from '../../frontend/features/workflows/task-step-search.mjs';
import {parameterDisplayLabel, parameterEditNotes} from '../../frontend/ui/parameter-label.mjs';
import {agentHarness, conversation, deferred, memoryStorage} from '../helpers/agent-hooks.mjs';
import {conversationSelectionHarness} from '../helpers/conversation-selection-hooks.mjs';
import {deploymentFixture, deploymentHarness} from '../helpers/deployment-diagnostic-hooks.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {sshUiHarness} from '../helpers/ssh-ui-hooks.mjs';
import {toolWorkflowsHarness, workflowRead, recordedStep, historyFocus} from '../helpers/tool-workflows-components.mjs';

const treeNodes = node => Array.isArray(node) ? node.flatMap(treeNodes) : node && typeof node === 'object' ? [node, ...treeNodes(node.props?.children)] : [];
const letters = 'abcdefghijklmnopqrstuvwxyz';


test('8fa3034f: the workflow remount restores failed edits only in their original scope',()=>{
 const calls=[],errors=[],env=workflowExperienceEnvironment(async(method,data)=>{
  calls.push({method,data});assert.equal(method,'task.edit');throw Error('Fixture disconnected');
 });
 const source='a'.repeat(64),other='b'.repeat(64),scope=id=>JSON.stringify(['worker-source',id]);
 const mount=(task,runSourceScope)=>env.mount(agentTaskPage,agentTaskPageProps(task,{runSourceScope,onError:error=>errors.push(error.message)}));
 async function openForm(page){
  await page.flush();page.find(n=>n.props?.className==='visual-step-heading').props.onClick();await page.flush();
  return ()=>page.find(n=>n.props?.invocation?.id==='inspect'&&n.props.form).props.form;
 }
 return checkGenerated(async ({index,integer})=>{
  calls.length=0;errors.length=0;
  const initial=integer(200,260),value=integer(300,850);
  const task={id:'draft-'+index,provider:'codex',threadId:'draft-thread-'+index,workerSourceId:source,projectId:'project',name:'Draft',workflowVersion:1,
   parameters:{physics:{temperature:initial}},steps:[{id:'inspect',title:'Inspect',fields:[{key:'physics.temperature',type:'number',label:'Temperature',required:false}]}]};
  const original=mount(task,scope(source));let reopened,foreign;
  try{
   const form=await openForm(original);assert.equal(form().parameters.physics.temperature,initial);
   form().onChange('physics.temperature',value);await original.flush();
   assert.equal(form().parameters.physics.temperature,value);
   assert.deepEqual(calls,[{method:'task.edit',data:{id:task.id,changes:{'physics.temperature':value}}}]);
   assert.deepEqual(errors,['Fixture disconnected']);
   assert.equal(JSON.parse(env.storage.getItem('studio.pending.'+task.id))['physics.temperature'].value,value);
   const retry=original.button('重试保存').props.onClick;original.unmount();
   reopened=mount(task,scope(source));const reopenedForm=await openForm(reopened);
   assert.equal(reopenedForm().parameters.physics.temperature,value);
   reopened.props({worker:false,runSourceScope:'offline'});await reopened.flush();
   assert.equal(reopenedForm().parameters.physics.temperature,value);
   reopened.props({worker:true,runSourceScope:scope(source)});await reopened.flush();
   const oldChange=reopenedForm().onChange;
   reopened.props({runSourceScope:scope(other)});await reopened.flush();
   assert.equal(reopenedForm().parameters.physics.temperature,initial);
   oldChange('physics.temperature',value+1);retry();await reopened.flush();
   assert(reopened.nodes().some(n=>reopened.text(n).includes('原来源仍有待保存字段')));
   foreign=mount({...task,workerSourceId:other},scope(other));const foreignForm=await openForm(foreign);
   assert.equal(foreignForm().parameters.physics.temperature,initial);assert.equal(foreignForm().disabled,true);
   foreignForm().onChange('physics.temperature',value+1);await foreign.flush();
   assert.equal(calls.length,1);assert.equal(JSON.parse(env.storage.getItem('studio.pending.'+task.id))['physics.temperature'].value,value);
  }finally{original.unmount();reopened?.unmount();foreign?.unmount();}
 });
});

test('3708adfc: a guided new conversation preserves its explicitly selected provider and draft',()=>checkGenerated(async ({index,pick})=>{
 const provider=pick(['codex','kimi','qwen','deepseek','compatible']);
 const draft=pick(['Inspect this structure','核对初始结构'])+' '+index;
 const pending=deferred(),calls=[];
 const harness=conversationSelectionHarness({ports:{invoke:(method,data)=>{
  calls.push([method,data]);
  return pending.promise;
 }}});
 const work=harness.current().newConversation(false,draft,provider);
 assert.deepEqual(calls,[['conversation.select',{new:true,provider}]]);
 assert.equal(harness.render().sessionSelection.pending,true);
 pending.resolve({});
 assert.equal(await work,true);
 const {sessionSelection,planningMode}=harness.render();
 assert.equal(sessionSelection.provider,provider);
 assert.equal(sessionSelection.initialPrompt,draft);
 assert.equal(sessionSelection.new,true);
 assert.equal(planningMode,false);
 assert.equal(harness.errors.length,0);
}));

test('f7c80bc7: a late save acknowledgement from a closed editor does not discard its reopened draft edit',()=>checkGenerated(async ({index,integer})=>{
 const local=memoryStorage(),taskId='workflow-'+index;
 const initial=integer(220,350),next=initial+integer(1,40);
 const before=workflowOutbox(taskId,local),acknowledge=deferred(),sent=[];
 before.stage('temperature',initial);
 const save=before.flush(async ({temperature})=>{
  sent.push(temperature);
  if(temperature===initial)await acknowledge.promise;
  return {id:taskId,parameters:{temperature}};
 });
 const reopened=workflowOutbox(taskId,local);
 try{
  reopened.stage('temperature',next);
  assert.deepEqual(reopened.apply({}),{temperature:next});
 }finally{
  acknowledge.resolve();
  await save;
 }
 assert.deepEqual(sent,[initial,next]);
 assert.equal(reopened.pendingCount,0);
 assert.equal(local.getItem('studio.pending.'+taskId),null);
}));

test('34618532: deployment diagnostics keep the original frontend operation reference after receipt reconciliation',()=>checkGenerated(({index,integer,pick})=>{
 const journal=createDiagnosticJournal();
 const artifactId='run-'+index,version='0.2.'+integer(1,50);
 const config={target:pick(['local','cluster']),targetId:'resource-'+index,projectId:'created-project'};
 const task={id:'workflow-'+index,provider:'codex',threadId:'thread-'+index,execution:{phase:'submitting',artifactId}};
 const reference=formatOperationReference(version,'deployment.execute');
 const context=diagnosticContext(task,config,'execute',artifactId);
 const receipt=journal.add(Error('Fixture awaiting its original receipt'),context,reference);
 assert.equal(receipt.operationReference,reference);
 assert.deepEqual(parseOperationReference(receipt.operationReference),{version,operationId:'deployment.execute'});
 assert.equal(journal.reconcile({...task,execution:{artifactId:'other-run',phase:'confirmed'}})[0].resolution,undefined);
 const resolved=journal.reconcile({...task,execution:{artifactId,phase:'confirmed'}})[0];
 assert.equal(resolved.operationReference,reference);
 assert.equal(resolved.context.taskId,task.id);
 assert.equal(resolved.resolution.phase,'confirmed');
 assert.equal(journal.add(Error('Another operation'),context).operationReference,undefined);
}));

test('32084ff5: a restored provider keeps its explicit supported effort and falls back only to an advertised choice',()=>checkGenerated(({pick,index})=>{
 const values=['low','medium','high','xhigh'],selected=pick(values),other=values.find(value=>value!==selected);
 const provider=pick(['codex','kimi','qwen']),foreign=provider==='codex'?'kimi':'codex';
 const model={supportedReasoningEfforts:[selected,other].map(reasoningEffort=>({reasoningEffort})),defaultReasoningEffort:other};
 const settings={provider,preferences:{[provider]:selected,[foreign]:other},model,serverEffort:other};
 const before=structuredClone(settings);
 assert.equal(resumedEffort(settings),selected);assert.deepEqual(settings,before);
 settings.preferences[provider]=`unsupported-${index}`;
 assert.equal(resumedEffort(settings),other);
 settings.serverEffort=`unsupported-server-${index}`;
 assert.equal(resumedEffort(settings),other);
 settings.model={supportedReasoningEfforts:[],defaultReasoningEffort:other};
 assert.equal(resumedEffort(settings),'');
}));

test('74b791c3: raw chart series retain actual source rows and leave reported missing values empty',()=>checkGenerated(({integer,pick,index})=>{
 const count=integer(3,12),header=['step',`energy-${index}, raw`,`force-${index}`],sep=pick(['\r\n','\n']);
 const values=Array.from({length:count},(_,i)=>[i*integer(1,8),integer(-800,800),i===0?10:pick([null,integer(-50,50)])]);
 const input=[`step,"${header[1]}",${header[2]}`, ...values.map(row=>row.map(value=>value===null?'NaN':value).join(','))].join(sep);
 const result=parseChartData(input,`D:\\output\\column-${index}.csv`);
 assert.deepEqual(result.rows.map(row=>row.values),values);assert.equal(result.xLabel,header[0]);
 assert.deepEqual(result.series.map(row=>row.name),header.slice(1));
 assert.deepEqual(result.series[1].points,values.map(([x,,y],i)=>({x,y,rowIndex:i,sourceLine:i+2})));
 assert.equal(result.missingValues,values.filter(row=>row[2]===null).length);
}));

test('35882d7d: repair requests keep the task and original run identities and bound the evidence attached to the existing chat',()=>checkGenerated(({integer,pick,index})=>{
 const provider=pick(['codex','kimi','qwen']),threadId=`chat-${index}`,taskId=`owned-${index}`,runId=`run-${index}`;
 const task={id:taskId,provider,threadId,parameterRevision:integer(1,50),parameters:{temperature:integer(100,800)}};
 const record={id:`diagnostic-${index}`,context:{taskId,provider,threadId,runId},raw:'Observed status: '+'x'.repeat(integer(12_050,14_000))};
 const matched=pick([true,false]),run={id:matched?runId:`foreign-run-${index}`,status:'unknown',error:`deliberate marker ${index}`};
 const request=diagnosticRepairRequest(record,task,run);
 assert.deepEqual([request.taskId,request.provider,request.threadId],[taskId,provider,threadId]);
 const evidence=JSON.parse(request.text.split('\n\n').at(-1));
 assert.equal(evidence.runDetailsLoaded,matched);assert.equal(evidence.run?.id,matched?runId:undefined);
 assert(!request.text.includes(`foreign-run-${index}`));assert(request.text.length<29_000);
 assert.equal(diagnosticRepairRequest(record,{...task,[pick(['id','threadId','provider'])]:'unrelated'},run),null);
}));

test('54d121d5: compact tool summaries preserve every activity and its order across visible replies', () => checkGenerated(async ({integer,pick,index})=>{
  const count=integer(2,6), turn=`turn-${index}`, id=`compact-chat-${index}`;
  const expected=Array.from({length:count},(_,i)=>Array.from({length:integer(2,8)},(_,j)=>`call-${i}-${j}`));
  const items=expected.flatMap((group,i)=>[
    ...group.map(toolId=>({id:toolId,type:'mcpToolCall',tool:pick(['list_runs','list_environments','inspect_task']),status:'completed'})),
    {id:`summary-${i}`,type:'agentMessage',text:`工具结果 ${i}`},
  ]);
  const h=agentHarness({props:{sessionSelection:{nonce:id,conversation:conversation('codex',id)}},
    override:(method,data,standard)=>method==='agent.rpc'&&data.method==='thread/read'?{thread:{id,turns:[{id:turn,items}]}}:standard(method,data)});
  try{
    await h.flush();
    const nodes=treeNodes(h.find(node=>node.props?.className==='chat-scroll'));
    const groups=nodes.filter(node=>node.props?.['data-testid']==='tool-group');
    assert.deepEqual(groups.map(group=>treeNodes(group).filter(node=>node.type==='./ChatMessage').map(node=>node.props.message.id)),expected);
    for(const [i,group] of groups.entries()){
      const summary=treeNodes(group).find(node=>node.type==='summary');
      assert.match(summary.props.title,new RegExp(` ${expected[i].length}$`));
      assert.equal(summary.props['data-message-id'],`tool-group:${expected[i][0]}`);
    }
    assert.deepEqual(nodes.filter(node=>node.type==='./ChatMessage'&&node.props.message.role==='agent').map(node=>node.props.message.id),expected.map((_,i)=>`summary-${i}`));
  }finally{h.unmount();}
}));

test('a8192773: a blank provider item never splits terminal calls, while its later reply creates a real boundary', () => checkGenerated(async ({integer, pick, index}) => {
  const count = integer(2, 12), split = integer(1, count - 1);
  const tools = ['list_shared_terminals', 'read_shared_terminal', 'write_shared_terminal'];
  const items = Array.from({length:count}, (_, step) => [
    {id:`assistant-${step}`, type:'agentMessage', text:pick(['', ' ', '\t\n', '\u3000'])},
    {id:`tool-${step}`, type:'mcpToolCall', tool:pick(tools), status:'completed', result:{content:[{type:'text', text:`tool output ${step}`}]}},
  ]).flat();
  const id = `terminal-thread-${index}`;
  const history = index % 2 === 0;
  const h = agentHarness({
    props:{sessionSelection:{nonce:id, conversation:conversation('codex', id)}},
    override:(method, data, standard) => history && method === 'agent.rpc' && data.method === 'thread/read'
      ? {thread:{id, turns:[{items}]}} : standard(method, data),
  });
  try {
    await h.flush();
    const emit = (method, params) => h.emit({provider:'codex', method, params:{threadId:id, ...params}});
    if (!history) {
      for (const item of items) emit('item/completed', {item});
      await h.flush();
    }
    const chat = () => treeNodes(h.find(node => node.props?.className === 'chat-scroll'));
    const groupMembers = () => chat().filter(node => node.props?.['data-testid'] === 'tool-group')
      .map(group => treeNodes(group).filter(node => node.type === './ChatMessage').map(node => node.props.message.id));
    const expected = items.filter(item => item.type === 'mcpToolCall').map(item => item.id);
    assert.deepEqual(groupMembers(), [expected]);
    emit('item/agentMessage/delta', {itemId:`assistant-${split}`, delta:'已检查终端输出'});
    await h.flush();
    assert.deepEqual(groupMembers(), [expected.slice(0, split), expected.slice(split)]);
  } finally {
    h.unmount();
  }
}));

const review = new URL('../../frontend/features/compute/ResourceWorkspaceReview.tsx', import.meta.url);
const diagnosticEdge = {preview:'compute.workspace-preview', confirm:'compute.workspace-confirm', handoff:'terminal.ssh-publish'};
const workspaceReceipt = (target, root) => ({...target, resourceName:'fixture', account:'fixture', hostname:'fixture.invalid', root,
  directories:[`${root}/workfile`, `${root}/software`], source:'custom', checkedAt:1, status:'confirmation_required', confirmationId:'confirm-fixture', serviceDiscovery:'existing'});

test('cce53879: SSH preview, confirmation and handoff errors record the operation that actually failed', () => checkGenerated(async ({integer, pick, string, index}) => {
  const stage = ['preview', 'confirm', 'handoff'][index % 3];
  const target = {connectionId:`connection-${index}`, profileId:'profile', profileVersion:integer(1, 10)};
  const root = `/shared/${string('abcdefghijklmnopqrstuvwxyz')}`;
  const code = pick(['ssh_workspace_timeout', 'ssh_workspace_changed', 'ssh_workspace_unconfirmed']);
  const error = Error(code);
  const receipt = workspaceReceipt(target, root);
  const h = sshUiHarness(review, {
    props:{target, resourceName:'fixture', initial:stage === 'preview' ? undefined : receipt, isCurrent:() => true,
      async onConfirmed() { assert.equal(stage, 'handoff'); throw error; }},
    invoke(method, data) {
      if (stage === 'preview' && method === 'compute.resourceWorkspace.preview') {
        assert.deepEqual(data, {...target, directory:root});
        throw error;
      }
      assert.equal(method, 'compute.resourceWorkspace.confirm');
      assert.deepEqual(data, {...target, confirmationId:receipt.confirmationId});
      if (stage === 'confirm') throw error;
      return {...receipt, status:'confirmed'};
    },
  });
  try {
    if (stage === 'preview') {
      h.id('resource-workspace-path').props.onChange({currentTarget:{value:root}});
      await h.flush();
      h.find(node => node.type === 'form').props.onSubmit({preventDefault(){}});
    } else {
      h.click('resource-workspace-confirm');
    }
    await h.flush();
    const operation = diagnosticEdge[stage];
    const expectedMethod = stage === 'preview' ? 'compute.resourceWorkspace.preview' : 'compute.resourceWorkspace.confirm';
    assert.deepEqual(h.calls.map(call => call.method), [expectedMethod, 'diagnostics.frontendError']);
    assert.deepEqual(h.calls.at(-1).data, {edgeId:operation, message:code});
    const notice = h.find(node => node.props?.role === 'alert');
    assert(treeNodes(notice).some(node => typeof node.props?.children === 'string' && node.props.children.endsWith(`@${operation}]`)));
    assert.equal(h.id('resource-workspace-path').props.value, root);
  } finally {
    h.unmount();
  }
}));

test('fcf946be: late workspace receipts after target invalidation never offer confirmation', () => checkGenerated(async ({integer, string, index}) => {
  const target = {connectionId:`connection-${index}`, profileId:'profile', profileVersion:integer(1, 10)};
  const root = `/shared/${string('abcdefghijklmnopqrstuvwxyz')}`;
  const response = deferred();
  let current = true;
  const h = sshUiHarness(review, {
    props:{target, resourceName:'fixture', changing:true, serviceRecovery:'setup', isCurrent:() => current,
      onConfirmed:() => assert.fail('A receipt from an expired connection cannot be confirmed')},
    invoke(method, data) {
      assert.equal(method, 'compute.resourceWorkspace.preview');
      assert.deepEqual(data, target);
      return response.promise;
    },
  });
  try {
    await h.flush();
    current = false;
    response.resolve(workspaceReceipt(target, root));
    await h.flush();
    assert.equal(h.find(node => node.props?.['data-testid'] === 'resource-workspace-confirm'), undefined);
    assert.equal(h.find(node => node.props?.['data-testid'] === 'resource-workspace-resolved'), undefined);
    assert.equal(h.calls.length, 1);
  } finally {
    h.unmount();
  }
}));

test('e8ba66a7: reopening and acknowledging a draft affect only its original owner and revision', () => checkGenerated(({pick, string, index}) => {
  const memory = memoryStorage(), storage = () => memory;
  const provider = pick(['codex','kimi','qwen','deepseek','compatible']);
  const owner = `draft:${index}`, other = `other:${index}`;
  const values = [0, 1, 2].map(n => `${n}: ${string('abc字🙂 ')} sample`);
  const current = createComposerDrafts(storage);
  current.activate(provider, owner);
  current.edit(values[0]);
  const outgoing = current.capture();
  current.edit(values[1]);
  current.activate(provider, other);
  current.edit(values[2]);
  assert.equal(current.acknowledge(outgoing), false);
  assert.equal(current.text(), values[2]);
  const reopened = createComposerDrafts(storage);
  assert.equal(reopened.activate(provider, owner), values[1]);
  const confirmed = reopened.capture();
  assert.equal(reopened.activate(provider, other), values[2]);
  assert.equal(reopened.acknowledge(confirmed), true);
  assert.equal(reopened.text(), values[2]);
  assert.equal(createComposerDrafts(storage).activate(provider, owner), '');
}));

test('e8ba66a7: a stored thread draft has an explicit restore action before it can send',()=>checkGenerated(async ({index,string})=>{
  const storage=memoryStorage(), id=`existing-${index}-${string(letters)}`;
  const text=`Keep ${string('abc字🙂 ')} in its original draft`;
  storage.setItem('studio.conversation',`codex:${id}`);
  const original=createComposerDrafts(()=>storage);
  original.activate('codex',id);
  original.edit(text);
  const h=agentHarness({storage});
  const turns=()=>h.calls.filter(call=>call.method==='agent.rpc'&&call.data.method==='turn/start');
  try{
    await h.flush(); h.click('agent-connect'); await h.flush();
    assert.equal(h.textarea().props.value,text);
    assert.equal(turns().length,0);
    assert.doesNotThrow(()=>h.find(node=>node.props?.['data-testid']==='agent-restore-draft'),
      'A stored draft offers explicit restoration before sending');
    h.click('agent-restore-draft'); await h.flush();
    assert.equal(h.textarea().props.value,text);
    assert.equal(turns().length,0);
    h.send(); await h.flush();
    assert.deepEqual(turns().map(call=>call.data.params.threadId),[id]);
  }finally{h.unmount();}
}));

test('6174f825: fresh conversation identity waits for main and rejects obsolete callbacks', () => checkGenerated(async ({pick, string, index}) => {
  const old = conversation(pick(['codex','kimi','qwen','deepseek','compatible']), `old-${index}`);
  const next = conversation(old.provider, `new-${index}`);
  const seed = `seed ${string(letters)}`, planning = pick([true,false]);
  const receipt = deferred(), nonce = `previous-${index}`;
  const h = conversationSelectionHarness({ports:{invoke:() => receipt.promise}});
  try {
    h.current().conversationChanged(old);
    h.current().setSessionSelection({nonce, conversation:old});
    h.render();
    const oldCallback = h.current().acceptAgentConversation;
    const start = h.current().newConversation(planning, seed);
    h.render();
    oldCallback(next, nonce);
    assert.equal(h.current().selectedConversationRef.current, old);
    assert.equal(h.current().sessionSelection.pending, true);
    assert.equal(h.current().sessionSelection.initialPrompt, undefined);
    receipt.resolve({fresh:true});
    await start;
    h.render();
    oldCallback(old, nonce);
    assert.equal(h.storage.getItem('studio.conversation'), null);
    assert.equal(h.current().sessionSelection.initialPrompt, seed);
    h.current().acceptAgentConversation(next, h.current().sessionSelection.nonce);
    h.render();
    assert.equal(h.current().selectedConversationRef.current, next);
    assert.equal(h.storage.getItem('studio.conversation'), next.id);
  } finally {
    h.unmount();
  }
}));

test('55b0a79d: deployment draft retry preserves the newer saved input and original mutation', () => checkGenerated(async ({integer, string, index}) => {
  const storage = memoryStorage(), id = `workflow-${index}`, revision = integer(1, 1000);
  const outbox = new DeploymentOutbox(id, storage);
  const task = {id, deploymentDraft:{revision}};
  const first = {target:'local', projectId:'project', targetId:`env-${index}`, inputSource:'local', directoryName:'first', maxSeconds:integer(1, 3600), gpu:0,
    resources:{queue:'', account:'', cpus:integer(1, 4), gpus:0, memory_mb:4096}};
  const latest = {...first, directoryName:`latest-${string(letters)}`};
  outbox.stage(first, task);
  const gate = deferred(), calls = [];
  const saved = (request, revision) => ({id, deploymentDraft:{revision, lastMutationId:request.mutationId, config:request.value}});
  const work = outbox.flush(request => { calls.push(request); return calls.length===1 ? gate.promise : saved(request, revision+2); });
  outbox.stage(latest, task);
  const reopened = new DeploymentOutbox(id, storage);
  const mutationId = reopened.pending.mutationId;
  assert.deepEqual(reopened.current(task), latest);
  gate.resolve(saved(calls[0], revision+1));
  assert.deepEqual((await work).deploymentDraft.config, latest);
  assert.deepEqual(calls.map(request => [request.expectedRevision, request.value]), [[revision,first],[revision+1,latest]]);
  assert.equal(calls[1].mutationId, mutationId);
  assert.equal(new DeploymentOutbox(id, storage).pending, null);
}));

test('37697805: unrelated draft edits do not redirect or stop the explicitly selected historical polling',()=>checkGenerated(async ({index,integer,string})=>{
  const id='execution-A',h=toolWorkflowsHarness({focus:historyFocus(id)});
  h.data.executions.set(id,recordedStep(workflowRead({id}),{status:'running'}));
  try{
    await h.flush();assert.equal(h.timers.size,1);
    const before=h.calls.length, count=integer(1,4);
    for(let step=0;step<count;step++){
      h.update({task:{...h.props.task,name:`draft-${index}-${step}-${string(letters)}`}});
      await h.flush();h.tick();await h.flush();
      const observed=h.calls.slice(before).filter(call=>call.method==='tools.workflows.status');
      assert.deepEqual(observed.map(call=>call.data.execution_id),Array(step+1).fill(id));
      assert.equal(h.timers.size,1);
    }
    assert(h.calls.slice(before).every(call=>['tools.workflows.context','tools.workflows.status'].includes(call.method)));
  }finally{h.unmount();}
}));

test('8767e6b3: a superseded history callback cannot act on the previous workflow execution', () => checkGenerated(async ({string,index}) => {
  const page=toolWorkflowsHarness({withWorkflow:true,focus:historyFocus()}),nextId=`execution-${index}-${string(letters)}`;
  const bundle=recordedStep(workflowRead({id:nextId}),{stepId:'step-2'}),step=bundle.execution.steps.find(row=>row.id==='step-2');
  bundle.execution.snapshot_sha256='9'.repeat(64);
  const nextRun='second-run-'+index;
  step.review.directory=step.review.directory.replace(step.run_id,nextRun);
  step.review.working_directory=step.review.working_directory.replace(step.run_id,nextRun);
  step.review.run_id=step.run_id=nextRun;bundle.workflow.run_ids=[nextRun];
  page.data.executions.set(nextId,bundle);
  const focus={...historyFocus(nextId,'step-2','navigation-'+index),snapshot_sha256:bundle.execution.snapshot_sha256,run_id:nextRun};
  const observe=()=>page.find(node=>node.type==='button'&&page.text(node)==='核对原流程状态').props.onClick;
  try{
    await page.flush();const stale=observe();
    page.update({toolWorkflowFocus:{...focus,step_id:'step-1'}});await page.flush();
    assert.match(page.text(page.find(node=>node.props?.['data-testid']==='tool-workflow-error')),/暂时无法核对工具组流程/);
    assert.throws(observe,/missing|not found/i);
    page.update({toolWorkflowFocus:focus});await page.flush();
    const exact=page.find(node=>node.props?.['data-testid']==='tool-workflow-step-step-2');
    assert.equal(exact.props['data-focused'],true);assert(page.text(exact).includes(nextRun));
    const before=page.calls.length;
    stale();await page.flush();assert.equal(page.calls.length,before);
    observe()();await page.flush();
    assert.deepEqual(page.calls.slice(before).filter(call=>call.method==='tools.workflows.status').map(call=>call.data),[{task_id:'task-A',execution_id:nextId}]);
    assert(page.calls.every(call=>['tools.workflows.context','tools.workflows.read','tools.workflows.status','tools.groups.read'].includes(call.method)));
  }finally{page.unmount();}
}));

test('086d6962: generated Unicode log appends keep the largest complete suffix within the bound', () => checkGenerated(({integer, string}) => {
  const width = integer(1, 50);
  let observed = [], expected = '';
  for (let batch = 0; batch < 10; batch++) {
    const text = string('abc字\n🙂🧪', 0, 35);
    let exact = expected + text;
    const overflow = exact.length > width;
    while (exact.length > width) exact = [...exact].slice(1).join('');
    const original = Object.freeze([...observed]);
    const result = appendLogChunks(original, text, width);
    assert.equal(logText(result.chunks), exact);
    assert.equal(result.truncated, overflow);
    assert.deepEqual(observed, original);
    observed = result.chunks;
    expected = exact;
  }
}));

test('bf3ccccf: headings keep their level and generated tables preserve each declared alignment', () => checkGenerated(({integer, pick, string}) => {
  const level = integer(1, 6), title = `参数 ${string(letters)}`;
  const markers = {left:':---', center:':---:', right:'---:'};
  const align = Array.from({length:integer(2, 8)}, () => pick(Object.keys(markers)));
  const row = align.map((_, idx) => `phase ${idx} ${string(letters)}`);
  const head = align.map((_, idx) => `value ${idx}`);
  const line = cells => `| ${cells.join(' | ')} |`;
  const table = [line(head), line(align.map(value => markers[value])), line(row)].join('\n');
  const [heading, rendered] = messageMarkup(`${'#'.repeat(level)} ${title}\n\n${table}`);
  assert.deepEqual(heading, {type:'heading', level, text:title});
  assert.deepEqual(rendered.align, align);
  assert.deepEqual(rendered.header, head);
  assert.deepEqual(rendered.rows, [row]);
}));

test('58f3d61d: field labels and notes never treat a text parameter as metadata', () => checkGenerated(({string, integer, pick}) => {
  const key = `md.${string(letters)}`, label = `参数 ${string(letters)}`;
  const description = `说明 ${string('xyz字🙂 ')}`;
  const field = {key, label, description, type:'text'};
  const changes = {[key]:pick([0, integer(1, 999), `新值 ${string(letters)}`])};
  assert.equal(parameterDisplayLabel(field), label);
  assert.deepEqual(parameterEditNotes(field, changes), {key, originalDescription:description});
  assert.equal(parameterEditNotes(field, {other:changes[key]}), null);
  assert.equal(parameterDisplayLabel({...field, label:''}), key);
}));

test('339d9884: an open SSH guide keeps its original destination and later opens the newest distinct request', () => checkGenerated(({integer, string, index}) => {
  const initial = {request:{kind:'original-run', runId:`run-${index}`, taskId:`origin-${index}`}};
  const first = enqueueSshGuide(null, null, initial);
  let pending = first;
  const changes = Array.from({length:integer(1, 12)}, (_, step) => ({request:{kind:'saved-profile', clusterId:`new-${step}`, version:integer(1, 10), name:string(letters)}}));
  for (const request of changes) {
    pending = enqueueSshGuide(pending.current, pending.queued, request);
    pending = enqueueSshGuide(pending.current, pending.queued, structuredClone(initial));
    assert.equal(pending.current, initial);
    assert.equal(pending.queued, request);
  }
  assert.deepEqual(takeQueuedSshGuide(null, pending.queued), {current:changes.at(-1), queued:null});
}));

test('39bfe1aa: a later conversation observation cannot override an explicitly selected unrelated project', () => checkGenerated(({integer, string, index}) => {
  const chosen = `manual-project-${index}`;
  const observed = Array.from({length:integer(2, 12)}, (_, step) => `${step}-${string(letters)}`);
  let followed = null, pinned = chosen, previous = null;
  for (const project of observed) {
    followed = followedProjectId(followed, previous, project);
    pinned = followedProjectId(pinned, previous, project);
    assert.equal(followed, project);
    assert.equal(pinned, chosen);
    assert.equal(followedProjectId(pinned, project, null), chosen);
    previous = project;
  }
}));

test('ffc96c2a: malformed persisted parameter drafts are preserved and isolated from subsequent edits', () => checkGenerated(({integer, pick, string, index}) => {
  const storage = memoryStorage(), id = `task-${index}`, key = `studio.pending.${id}`;
  const payload = pick(['{"incomplete":', '[]', 'null', JSON.stringify({temperature:{seq:0,value:300}}), JSON.stringify({temperature:{seq:1.5,value:300}})]);
  storage.setItem(key, payload);
  const outbox = new DraftOutbox(id, storage);
  assert.equal(outbox.pendingCount, 0);
  assert.equal(outbox.corrupt, payload);
  assert.equal(storage.getItem(key + '.corrupt'), payload);
  assert.equal(storage.getItem(key), null);
  const field = `input.${string(letters)}`, value = integer(0, 1000);
  outbox.stage(field, value);
  const reopened = new DraftOutbox(id, storage);
  assert.equal(reopened.pendingCount, 1);
  assert.deepEqual(reopened.apply({}), {input:{[field.split('.').at(-1)]:value}});
  assert.equal(storage.getItem(key + '.corrupt'), payload);
}));

test('ac276106: deployment diagnostics can resolve only from the original task execution', () => checkGenerated(({integer, pick, string, index}) => {
  const id = `task-${index}`, artifactId = `run-${string(letters)}`;
  const config = {target:'cluster', targetId:`cluster-${index}`, projectId:'project'};
  const task = {id, provider:'codex', threadId:`thread-${index}`, parameters:{temperature:integer(250, 390)}, parameterRevision:2,
    deployment:{revision:3, prepared:{artifactId}}, execution:{phase:'submitting', artifactId}};
  const context = diagnosticContext(task, config, 'execute');
  const journal = createDiagnosticJournal();
  const diagnostic = journal.add(Error('lost receipt'), context);
  assert(diagnosticCurrent(diagnostic,task,config));
  assert(!diagnosticCurrent(diagnostic,task,{...config, targetId:'switched'}));
  const phase = pick(['blocked','confirmed']);
  journal.reconcile({...task,id:'unrelated',execution:{phase,artifactId}});
  journal.reconcile({...task,execution:{phase,artifactId:'another-run'}});
  assert.equal(journal.list(id)[0].resolution, undefined);
  const settled = journal.reconcile({...task,execution:{phase,artifactId}});
  assert.equal(settled[0].resolution.phase, phase);
  assert.equal(settled[0].context.targetId, config.targetId);
  assert.deepEqual(settled[0].context.inputParameters, task.parameters);
}));

test('c487d4f1: continuation affordance follows the checkpoint route and rejects incompatible GPUMD modes', () => checkGenerated(({pick, string}) => {
  const valid = pick(['gpumd.md','hotpp.train','pydyn.md','pydyn.sampling']);
  const unsupported = pick(['gpumd.neb','nep.train','bias.validate',`other.${string(letters)}`]);
  const mode = pick(['opes','metad','wtmetad','static',undefined]);
  assert.deepEqual(runContinuation(valid,mode), {allowed:true, reason:null});
  assert.equal(runContinuation(unsupported,mode).allowed, false);
  assert.equal(runContinuation('gpumd.sampling',mode).allowed, mode==='static');
}));

test('190b1f47: step search includes only the owning field and current file basename', () => checkGenerated(({string, pick}) => {
  const suffix = `${string(letters)}.xyz`, old = `/old/legacy-${suffix}`;
  const current = pick([`/data/current-${suffix}`,`C:\\data\\current-${suffix}`]);
  const type = pick(['file','files']);
  const step = {id:'prepare', title:'input review', fields:[{key:'md.structure', label:'Structure', type}]};
  const other = {...step, id:'other', fields:[{key:'md.reference', label:'Reference', type}]};
  const owned = type==='file' ? current : [`/data/companion-${suffix}`,current];
  const parameters = {md:{structure:owned, reference:type==='file'?old:[old]}, files:[old], notes:`old ${suffix}`};
  const filename = `current-${suffix}`;
  assert(stepMatchesQuery(step, parameters, filename.toUpperCase()));
  assert(!stepMatchesQuery(other, parameters, filename));
  assert(!stepMatchesQuery(step, parameters, `legacy-${suffix}`));
  assert(stepMatchesQuery(other,parameters,'reference'));
}));

test('5ed66f53: deployment shows a reconciliation action only for a saved prepared run',()=>checkGenerated(async ({index,integer,string})=>{
  const initial=deploymentFixture(`known-${index}-${string(letters)}`);
  initial.task.deployment.revision=integer(1,50);
  initial.task.deployment.prepared.deploymentRevision=initial.task.deployment.revision;
  const h=deploymentHarness({initial});
  const reconcile=node=>node.props?.['data-testid']==='reconcile-deployment-run'||node.type==='button'&&h.text(node)==='核对运行状态';
  try{
    await h.flush();
    assert.equal(h.find(reconcile).props.disabled,false);
    const before=h.calls.length;
    h.setTask({...initial.task,deployment:{...initial.task.deployment,prepared:null}});
    await h.flush();
    assert.throws(()=>h.find(reconcile),/node not found/);
    assert(!h.calls.slice(before).some(call=>['task.execute','task.deployment.prepare','worker.request'].includes(call.method)));
  }finally{h.unmount();}
}));

test('34e81527: a deployment catalog for a different task shows a retryable error',()=>checkGenerated(async ({index,string})=>{
  const initial=deploymentFixture(`requested-${index}-${string(letters)}`);
  const foreign=`foreign-${string(letters)}`;
  let reads=0;
  const h=deploymentHarness({initial,override:async(method,data,standard)=>{
    const value=await standard(method,data);
    if(method!=='task.deployment.context'||++reads!==1)return value;
    return {...value,taskId:foreign,environments:[{id:'foreign',name:foreign}]};
  }});
  const context=()=>h.find(node=>node.props?.['data-testid']==='deployment-context-state');
  try{
    await h.flush();
    const notice=context();
    assert.match(h.text(notice),/暂时无法读取此流程的计算环境/);
    assert(!h.text(notice).includes(foreign));
    assert.equal(h.find(node=>node.props?.['data-testid']==='execute-deployment').props.disabled,true);
    h.find(node=>node.props?.onClick&&h.text(node)==='重新读取').props.onClick();
    await h.flush();
    assert.throws(context,/node not found/);
    assert.equal(reads,2);
    assert(!h.calls.some(call=>['task.execute','task.deployment.prepare','task.deployment.save','task.deployment.draft'].includes(call.method)));
  }finally{h.unmount();}
}));

test('ac276106: completion of a deployment draft leaves a different task and its saving state untouched',()=>checkGenerated(async ({index,pick,string})=>{
  const before=deploymentFixture(`before-${index}-${string(letters)}`);
  const after=deploymentFixture(`after-${index}-${string(letters)}`);
  const old=deferred(), current=deferred();
  const h=deploymentHarness({initial:before,override:(method,data,standard)=>method==='task.deployment.draft'
    ?(data.taskId===before.task.id?old.promise:current.promise):standard(method,data)});
  const saving=()=>h.text(h.find(node=>node.props?.['data-testid']==='deployment-draft-status')).includes('正在保存');
  try{
    await h.flush(); h.target('env-B'); await h.flush();
    assert(saving());
    h.setTask(after.task,after.run); await h.flush();
    assert.equal(saving(),false);
    h.target('env-B'); await h.flush();
    assert(saving());
    const request=h.calls.find(call=>call.method==='task.deployment.draft'&&call.data.taskId===before.task.id).data;
    const refreshes=h.refreshes();
    if(pick([true,false])) old.resolve({...before.task,deploymentDraft:{revision:request.expectedRevision+1,config:request.value,lastMutationId:request.mutationId}});
    else old.reject(Error(`Previous task failed ${index}`));
    await h.flush();
    assert(saving());
    assert.equal(h.props.task.id,after.task.id);
    assert.equal(h.refreshes(),refreshes);
    assert.equal(h.journal.list(after.task.id).length,0);
  }finally{old.resolve(undefined); current.resolve(undefined); await h.flush(); h.unmount();}
}));

test('ac276106: a late execution error remains readable only under its original task and target',()=>checkGenerated(async ({index,integer,string})=>{
  const first=deploymentFixture(`original-${index}-${string(letters)}`);
  const next=deploymentFixture(`replacement-${index}-${string(letters)}`);
  const temperature=integer(250,600);
  first.task.parameters={...first.task.parameters,temperature};
  const pending=deferred(), raw=`Lost execution receipt for ${first.run.id}`;
  const h=deploymentHarness({initial:first,override:(method,data,standard)=>method==='task.execute'?pending.promise:standard(method,data)});
  try{
    await h.flush(); h.review(); h.click('execute-deployment'); await h.flush();
    assert.equal(h.calls.filter(call=>call.method==='task.execute').length,1);
    h.setTask(next.task,next.run); await h.flush();
    pending.reject(Error(raw)); await h.flush();
    assert.equal(h.props.task.id,next.task.id);
    assert.deepEqual(h.diagnosticProps().records,[]);
    const [diagnostic]=h.journal.list(first.task.id);
    assert(diagnostic,'The original task retains a diagnostic after changing tasks');
    assert.equal(diagnostic.raw,raw);
    assert.equal(diagnostic.context.runId,first.run.id);
    assert.equal(diagnostic.context.targetId,first.task.deployment.config.targetId);
    assert.equal(diagnostic.context.inputParameters.temperature,temperature);
    assert.deepEqual(h.externalErrors,[]);
  }finally{pending.resolve(undefined); h.unmount();}
}));
