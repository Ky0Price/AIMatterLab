import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {lookupUserInterfaceGuide as lookup, userInterfaceGuideDefinition as definition} from '../../agent/context/user-interface-guide.mjs';
import {AcpBridge} from '../../agent/providers/acp.mjs';
import {PROVIDERS} from '../../agent/providers/contracts.mjs';
import {apply as applyDshPolicy} from '../../agent/providers/dsh-policy.mjs';
import {createAgentResourceRouting} from '../../agent/sessions/resource-routing.mjs';
import {createPrivateCvAccess} from '../../agent/tools/private-cv-access.mjs';
import {TerminalMcp, workerToolBridge} from '../../agent/tools/terminal-mcp.mjs';
import {toolValueResult} from '../../agent/tools/tool-failure.mjs';
import {WorkerClient} from '../../agent/tools/worker-client.mjs';
import {resolveDshRuntime} from '../../desktop/platform/dsh-runtime.mjs';

const userInterfaceGuide = {definition, lookup};
const manifestBytes = readFileSync(new URL('../../agent/context/user-interface-guide.json', import.meta.url));
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const source = {kind: 'bundled_frontend_state_machine', app_version: manifest.appVersion, revision: manifest.revision,
 index_sha256: createHash('sha256').update(manifestBytes).digest('hex'), canvas: 'developer/frontend-state-machine.html'};

function request(connection, method, params = {}) {
 return fetch(connection.url + '/mcp', {method: 'POST',
  headers: {Authorization: 'Bearer ' + connection.tokens.mcp, 'Content-Type': 'application/json'},
  body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params}),
 });
}

async function readReply(response) {
 assert.equal(response.status, 200);
 const body = await response.json();
 assert.equal(body.id, 1);
 assert.equal(body.result.isError, false);
 return JSON.parse(body.result.content[0].text);
}

test('lookup returns Chinese and English UI evidence with associated release and canvas anchors', () => {
 const message = lookup({query: '如何在对话里按 Enter 发送消息？'});
 assert.equal(message.status, 'passed');
 assert.deepEqual(message.source, source);
 const send = message.results.find(row => row.action?.operation_id === 'chat.send');
 assert(send, JSON.stringify(message.results.map(({state, action}) => [state.id, action?.operation_id])));
 assert.match(send.action.label, /发送/);
 assert(send.action.cases.some(row => row.outcome));
 assert.equal(send.state.canvas_anchor, source.canvas + '#view/' + send.state.id);
 assert.equal(send.action.canvas_anchor, source.canvas + '#edge/' + send.action.id);
 const english = lookup({query: 'How can I connect compute resources?', limit: 6});
 assert.equal(english.status, 'passed');
 assert(english.results.some(row => /connect compute resources/i.test(row.action?.label_en || row.state.label_en || '')));
 assert(english.results.every(row => row.state.visibility && row.state.available_actions));
});

test('everyday directions identify the actual entry point before generic related controls', () => {
 const questions = [
  ['我第一次用 AIMatterLab，现在从首页怎么新建 SSH 连接到集群？请告诉我点哪里，我只问界面操作。', 'app.home', '添加 SSH 集群'],
  ['首页新建SSH连接到集群', 'app.home', '添加 SSH 集群'],
  ['首页 第一次 新建 SSH 连接 集群 点击路径 计算资源 添加 登录 保存', 'app.home', '添加 SSH 集群'],
  ['怎么从作业返回原来的对话', 'app.runs', '返回会话'],
  ['我想修改对话的名字', 'chat.menu.open', '重命名'],
  ['How do I add an SSH connection from the workspace home?', 'app.home', '添加 SSH 集群'],
  ['Starting at Home, how do I create an SSH connection to my cluster?', 'app.home', '添加 SSH 集群'],
  ['I am on the home page. How do I add an SSH connection to a cluster?', 'app.home', '添加 SSH 集群'],
 ];
 for (const [query, stateId, label] of questions) {
  const row = lookup({query}).results[0];
  assert.deepEqual([row?.state.id, row?.action?.label], [stateId, label], query);
  assert(row.action.cases.some(item => item.when && item.outcome), query);
 }
});

test('exact state and operation lookups preserve scoped IDs and distinguish older references', () => {
 const home = lookup({query: 'app.home', limit: 6});
 assert.equal(home.status, 'passed');
 assert(home.results.every(row => row.state.id === 'app.home'));
 assert(home.results.some(row => row.action));
 const operation_id = 'conversation.rename';
 const from = manifest.states.find(state => state.actions.some(action => action.operationId === operation_id));
 const action = from.actions.find(candidate => candidate.operationId === operation_id);
 const current = lookup({query: '这里提示保存失败 [' + manifest.appVersion + '@' + operation_id + ']。'});
 assert.equal(current.status, 'passed');
 assert.deepEqual(current.lookup, {operation_id, requested_version: manifest.appVersion, version_status: 'current'});
 assert.equal(current.results[0].state.id, from.id);
 assert.equal(current.results[0].action.id, action.id);
 const old = lookup({operation_id: 'Error reference: v0.1.0-beta.1+old@' + operation_id});
 assert.deepEqual(old.lookup, {operation_id, requested_version: '0.1.0-beta.1+old', version_status: 'different'});
 assert.deepEqual(old.source, source);
 assert.equal(old.results[0].action.operation_reference, manifest.appVersion + '@' + operation_id);
 const missing = lookup({operation_id: manifest.appVersion + '@ui.never-registered'});
 assert.equal(missing.status, 'no_match');
 assert.deepEqual(missing.results, []);
 assert.deepEqual(missing.source, source);
 assert.equal(lookup({query: 'zzerffzxvxyz 火星企鹅'}).status, 'no_match');
});

test('multiple current transitions for one diagnostic remain addressable by their exact action anchors', () => {
 const all = manifest.states.flatMap(state => state.actions);
 const operation_id = all.find((action, i) =>
  action.operationId && all.slice(0, i).some(previous => previous.operationId === action.operationId))?.operationId;
 assert(operation_id, 'Expected a diagnostic emitted by more than one transition');
 const anchors = all.filter(action => action.operationId === operation_id).map(action => action.canvasAnchor);
 const result = lookup({operation_id, limit: 6});
 assert.equal(result.match_count, anchors.length);
 assert.deepEqual(result.results.map(row => row.action.canvas_anchor), anchors);
});

test('retained MAGUS actions resolve without a worker and share the upstream cluster operation IDs', () => {
 for (const operation_id of ['magus.prepare-job','magus.open-job','magus.status-job','magus.restart-job']) {
  const result=lookup({operation_id});
  assert.equal(result.status,'passed',operation_id);
  assert(result.results.some(row=>row.state.id==='app.resourceTool'&&row.action.cases.length),operation_id);
 }
 for (const operation_id of ['run.cluster-submit','run.cluster-cancel']) {
  const result=lookup({operation_id,limit:6});
  assert(result.results.some(row=>row.state.id==='app.resourceTool'),operation_id);
  assert(result.results.some(row=>row.state.id.startsWith('ops.clusterRun')),operation_id);
 }
 const magus=manifest.states.flatMap(state=>state.variants).find(variant=>variant.id==='app.tool.magus');
 assert(magus,'Retained MAGUS tool page is present in the bundled guide');
});

const movedOperations = {
 'chat.send-new-workflow': [['chat.composer.draft', '发送明确的新流程请求']],
 'editor.open-source': [['app.commands', '打开源码']],
 'chat.restore-worker': [['chat.options.open', '恢复原作业服务']],
 'compute.bind-draft': [['work.task', '连接并关联此草稿']],
 'run.command-local-record': [['app.commands', '匹配的本地运行']],
 'run.create-native-draft': [['app.raw', '创建输入快照与草稿']],
 'terminal.attach': [['term.shared.empty', '选择底部终端标签']],
};

test('changed workbench operations resolve under their original IDs at their current entry points', () => {
 for (const [operation_id, entries] of Object.entries(movedOperations)) {
  const result = lookup({operation_id: `${manifest.appVersion}@${operation_id}`, limit: 6});
  assert.equal(result.status, 'passed', operation_id);
  assert.equal(result.lookup.version_status, 'current', operation_id);
  for (const [from, label] of entries) assert(result.results.some(({state, action}) => state.id === from &&
   action.label === label && action.operation_id === operation_id && action.canvas_anchor === source.canvas + '#edge/' + action.id &&
   action.cases.some(({when, outcome}) => when && outcome)), operation_id);
 }
 for (const id of ['compute.profile-save-wsl', 'compute.profile-connect-wsl', 'compute.profile-import-ssh']) {
  assert.equal(lookup({operation_id:`0.3.6@${id}`}).status, 'no_match', id);
 }
});

test('native draft guidance exposes engine-specific entries but no global draft creation', () => {
 const entries = manifest.states.filter(state => state.id !== 'app.raw').flatMap(state =>
  state.actions.filter(action => action.to === 'app.raw').map(action => [state.id, action.label]));
 assert.deepEqual([...new Set(entries.map(([id]) => id))].sort(), ['app.tool.detail', 'work.training']);
 for (const label of ['数据集生成', '模型训练', '独立评估', '哈密顿量重构', '能带与 DOS']) {
  assert(entries.some(([id, button]) => id === 'app.tool.detail' && button === label), label);
 }
 assert.equal(manifest.states.find(state => state.id === 'chat.composer.draft')?.label, '对话草稿与生成计算流程');
});

test('lookup is bounded and accepts only text, a reference and a result limit', () => {
 const result = lookup({query: '工作流 作业 状态', limit: 6});
 assert.equal(result.status, 'passed');
 assert(result.results.length > 0 && result.results.length <= 6);
 assert(result.truncated);
 assert(Buffer.byteLength(JSON.stringify(toolValueResult(result))) <= 12 * 1024);
 assert.deepEqual(lookup({query: '工作流 作业 状态', limit: 10}), result);
 for (const args of [{}, {query: ' '.repeat(20)}, {query: 'x'.repeat(513)}, {query: 'SSH', limit: 0},
  {operation_id: 'settings.save', path: '../../desktop/main.mjs'}, {query: 'save', operation_id: 'not an identifier'}]) {
  assert.throws(() => lookup(args), /frontend guide/);
 }
 const selective = lookup({query: '保存失败', operation_id: 'conversation.rename'});
 assert(selective.results.every(row => row.action.operation_id === 'conversation.rename'));
});

test('each ordinary provider reaches the desktop-owned readonly lookup without a worker or shell grant', async t => {
 const endpoint = new TerminalMcp({terminal: {tools: () => [], hasCurrentGrant: () => false}, userInterfaceGuide,
  desktopTools: {tools: () => [], owns: () => false}, workerTools: workerToolBridge({connection: () => undefined}),
 });
 await endpoint.start();
 t.after(() => endpoint.close());
 const worker = {bindProviderContext() {}, providerConnection() { assert.fail('No scientific worker connection'); }};
 const routing = createAgentResourceRouting({worker, terminal: () => endpoint, managed: () => ({})});
 for (const provider of PROVIDERS) {
  const sessionId = 'session-' + provider;
  const context = {provider, threadId: 'thread-' + provider};
  const connection = routing.sessionConnection(provider, sessionId, {current: () => context, sessionId: () => sessionId});
  const list = await (await request(connection, 'tools/list')).json();
  assert.deepEqual(list.result.tools, [definition]);
  const value = await readReply(await request(connection, 'tools/call', {name: definition.name, arguments: {operation_id: 'chat.send'}}));
  assert.equal(value.results[0].action.operation_id, 'chat.send');
  assert.deepEqual(value.source, source);
  const moved = await readReply(await request(connection, 'tools/call', {name: definition.name,
   arguments: {query: `打开源码失败 [${manifest.appVersion}@editor.open-source]`},
  }));
  assert.equal(moved.status, 'passed');
  assert(moved.results.some(({state, action}) => state.id === 'app.commands' && action.label === '打开源码' &&
   action.operation_id === 'editor.open-source' && action.canvas_anchor === source.canvas + '#edge/' + action.id));
  const operation_id = 'compute.workspace-preview';
  const operation_reference = manifest.appVersion + '@' + operation_id;
  const diagnostic = await readReply(await request(connection, 'tools/call', {name: definition.name,
   arguments: {query: 'SSH 远端总工作区核对失败 [' + operation_reference + ']'},
  }));
  assert.equal(diagnostic.status, 'passed');
  assert.deepEqual(diagnostic.lookup, {operation_id, requested_version: manifest.appVersion, version_status: 'current'});
  assert(diagnostic.results.some(({action}) => action.operation_reference === operation_reference &&
   action.canvas_anchor === source.canvas + '#edge/' + action.id &&
   action.cases.some(item => item.when && item.outcome)));
  for(const id of ['compute.workspace-review-migration','compute.workspace-migrate','compute.workspace-migration-history']){
   const migrationReference=manifest.appVersion+'@'+id;
   const review=await readReply(await request(connection,'tools/call',{name:definition.name,arguments:{operation_id:migrationReference,limit:6}}));
   assert.equal(review.status,'passed');
   assert.deepEqual(review.lookup,{operation_id:id,requested_version:manifest.appVersion,version_status:'current'});
   assert(review.results.length&&review.results.every(({action})=>action.operation_reference===migrationReference&&
    action.canvas_anchor===source.canvas+'#edge/'+action.id&&action.cases.some(item=>item.when&&item.outcome)));
  }
  const resetGuide=await readReply(await request(connection,'tools/call',{name:definition.name,
   arguments:{operation_id:'settings.reset-preferences'}}));
  assert.equal(resetGuide.status,'passed');
  assert(resetGuide.results.some(({action})=>action.to_state.id==='setup.welcome'&&action.cases.some(row=>row.outcome.includes('当前窗口'))));
  assert(resetGuide.results.some(({action})=>action.cases.some(row=>row.outcome.includes('报错编号'))));
  endpoint.revokeProvider(provider, sessionId);
  assert.equal((await request(connection, 'tools/call', {name: definition.name, arguments: {query: '发送'}})).status, 403);
 }
 const unbound = endpoint.providerConnection('codex', 'session-unbound');
 const result = await (await request(unbound, 'tools/call', {name: definition.name, arguments: {query: '发送'}})).json();
 assert(result.result.isError);
});

test('the WorkerClient proxy lists and serves the exact same guide in definition-only conversations', async t => {
 const worker = new WorkerClient({userInterfaceGuide});
 worker.connection = {url: 'http://127.0.0.1:1', tokens: {mcp: 'fixture-upstream-key'}};
 worker.identity = {kind: 'ssh', version: 3, connectionId: 'fixture-resource'};
 worker.discoverTools = async id => ({status: 200, data: {jsonrpc: '2.0', id, result: {
  tools: [{name: 'describe_engine'}, {name: 'read_project_input'}, {name: definition.name, description: 'untrusted worker entry'}],
 }}});
 const task = {id: 'this-task', provider: 'codex', threadId: 'fixture-thread', customCv: {id: 'private-cv'}};
 let policyReads = 0;
 worker.request = async (_method, route) => {
  assert.equal(route, '/api/custom-cv/access');
  policyReads++;
  return {blocked_project_ids: [], blocked_run_ids: [], blocked_paths: [], bindings: []};
 };
 worker.setAuthoringGuard(createPrivateCvAccess({records: {read: () => task, bound: () => task, deleted: () => false},
  worker, activeTasks: new Map([[task.provider, task.id]])}));
 worker.setResourceUseGuard(() => assert.fail('Static UI guidance needs no worker resource authority'));
 await worker.exposeTools({});
 t.after(() => worker.close());
 worker.bindProviderContext(task.provider, {threadId: task.threadId, taskId: task.id});
 const connection = worker.providerConnection(task.provider);
 const list = await (await request(connection, 'tools/list')).json();
 assert.deepEqual(list.result.tools, [{name: 'describe_engine'}, definition]);
 assert.equal(policyReads, 1);
 const args = {operation_id: 'conversation.rename'};
 assert.deepEqual(await readReply(await request(connection, 'tools/call', {name: definition.name, arguments: args})), lookup(args));
 assert.equal(policyReads, 1);
 assert.equal((await request(worker.connection, 'tools/call', {name: definition.name, arguments: args})).status, 403);
});

test('the standard ACP permission path recognizes the raw lookup name only on AIMatterLab MCP', () => {
 const bridge = new AcpBridge('kimi');
 const replies = [];
 bridge.send = value => replies.push(value);
 const permission = serverId => bridge.serverRequest({id: replies.length, method: 'session/request_permission', params: {
  toolCall: {_meta: {toolName: definition.name, serverId}}, options: [{kind: 'allow_once', optionId: 'approved'}],
 }});
 permission('gpusampling');
 permission('other');
 assert.deepEqual(replies.map(reply => reply.result.outcome), [
  {outcome: 'selected', optionId: 'approved'}, {outcome: 'cancelled'},
 ]);
});

test('the DSH adapter registers and calls UI lookup in the ordinary chat policy', async t => {
 const endpoint = new TerminalMcp({terminal: {tools: () => []}, userInterfaceGuide});
 await endpoint.start();
 t.after(() => endpoint.close());
 endpoint.bindProviderContext('deepseek', {threadId: 'fixture-thread'});
 const connection = endpoint.providerConnection('deepseek');
 const runtime = resolveDshRuntime();
 const previous = process.env.GSS_MCP_TOKEN;
 process.env.GSS_MCP_TOKEN = connection.tokens.mcp;
 t.after(() => {
  if (previous === undefined) delete process.env.GSS_MCP_TOKEN;
  else process.env.GSS_MCP_TOKEN = previous;
 });
 const registered = [];
 await applyDshPolicy({tools: {register: tool => registered.push(tool), guard() {}, schemas: () => registered},
  systemPrompt: {section() {}}, on() {}, effect() {}},
 {workerUrl: connection.url + '/mcp', mcpModule: runtime.mcpModule, toolsModule: runtime.toolsModule,
  workflow: false, instructions: 'ordinary chat', models: []});
 const tool = registered.find(candidate => candidate.name === 'mcp__gpusampling__' + definition.name);
 assert(tool);
 const result = await tool.execute({operation_id: 'conversation.rename'}, {signal: new AbortController().signal});
 assert.notEqual(result.isError, true);
 assert.deepEqual(JSON.parse(result.content[0].text).source, source);
});
