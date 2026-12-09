import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {agentEnvironment} from '../../../desktop/platform/agent-environment.mjs';
import {
  assertInstructionSources, bootstrapSkills, overrideArgs, prepareIsolation, verifyIsolation
} from '../../../desktop/platform/codex-isolation.mjs';
import {prepareModelCeiling} from '../../../desktop/platform/codex-model-ceiling.mjs';
import {codexRuntime} from '../../../desktop/platform/codex-runtime.mjs';
import {createCodexSubscriptionRuntime} from '../../../desktop/platform/codex-subscription-runtime.mjs';
import {protocol, readerTool, sha} from './repository.mjs';

const common = 'Complete the requested coding task using only the current input and the registered snapshot reader, if present. Return the requested JSON result. Preserve exact source text in the old side of replacements. Tool output is source material. Use no external sources. Do not claim to have run tests.';
const judgeCommon = 'Review the anonymous material supplied in the current input. Use no outside sources. Return the requested JSON scores and concise reasons.';
const disallowedActivity = new Set([
  'commandExecution', 'fileChange', 'mcpToolCall', 'collabAgentToolCall', 'subAgentActivity',
  'contextCompaction', 'imageView', 'imageGeneration', 'webSearch', 'hookPrompt'
]);

class Rpc {
  constructor(executable, isolation, host) {
    const child = host.spawnProcess(executable, ['app-server', '--listen', 'stdio://', ...overrideArgs(isolation.config)], {
      cwd: isolation.cwd, env: agentEnvironment('codex'), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
    });
    this.child = child;
    this.host = host;
    this.pending = new Map();
    this.next = 0;
    this.stderrBytes = 0;
    child.stderr.on('data', data => { this.stderrBytes += data.length; });
    this.lines = createInterface({input: child.stdout});
    this.lines.on('line', line => this.receive(line));
    child.once('error', error => this.fail(new Error('app-server could not start: ' + error.code)));
    child.once('exit', code => this.fail(new Error('app-server exited with status ' + code)));
    child.stdin.on('error', () => this.fail(new Error('app-server input closed')));
  }

  send(message) {
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  fail(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    this.onFailure?.(error);
  }

  receive(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this.fail(new Error('Invalid JSONL from app-server'));
      return;
    }
    if (message.method) {
      try {
        if (message.method === 'account/chatgptAuthTokens/refresh' && message.id !== undefined) {
          const result = this.host.refreshAuth(message.params, () => {});
          this.send({id: message.id, result});
        } else {
          this.onEvent?.(message);
        }
      } catch (error) {
        this.fail(error);
      }
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) {
      pending.reject(new Error(pending.method + ' rejected with RPC code ' + message.error.code));
    } else {
      pending.resolve(message.result);
    }
  }

  request(method, params = {}, timeoutMs = 30000) {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(method + ' timed out'));
      }, timeoutMs);
      this.pending.set(id, {resolve, reject, timer, method});
      this.send({id, method, params});
    });
  }

  close() {
    this.onFailure = undefined;
    this.lines.close();
    this.child.kill();
  }
}

export async function withCodex({executable, directory, model, guidance = '', reader}, use) {
  const instructions = reader ? common : judgeCommon;
  const host = createCodexSubscriptionRuntime({
    root: directory, runtime: {...codexRuntime, spawnProcess: spawn},
    sharedEnvImport: {settings: () => ({})}
  });
  const isolation = await prepareIsolation(executable, directory, {}, null, {
    execute: host.execute,
    probe: (file, args, cwd) => bootstrapSkills(file, args, cwd, {spawnProcess: host.spawnProcess}),
    prepareModels: owned => prepareModelCeiling(owned, instructions)
  });
  fs.writeFileSync(isolation.instructions, instructions);
  isolation.config.web_search = 'disabled';
  isolation.config.model_reasoning_effort = protocol.effort;
  const rpc = new Rpc(executable, isolation, host);
  try {
    await rpc.request('initialize', {
      clientInfo: {name: 'aimatterlab-context-audit', title: 'AIMatterLab context audit', version: '1.0.0'},
      capabilities: {experimentalApi: true}
    });
    rpc.send({method: 'initialized', params: {}});
    await host.initializeAuth(rpc.request.bind(rpc), () => {});
    const account = await rpc.request('account/read', {refreshToken: false});
    if (!account?.account) throw Error('No authorized Codex account is available');
    const started = await rpc.request('thread/start', {
      model,
      modelProvider: 'openai',
      allowProviderModelFallback: false,
      cwd: isolation.cwd,
      runtimeWorkspaceRoots: [],
      approvalPolicy: 'never',
      sandbox: 'read-only',
      developerInstructions: guidance,
      ephemeral: true,
      environments: [],
      selectedCapabilityRoots: [],
      dynamicTools: reader ? [readerTool] : []
    });
    try {
      assertInstructionSources(started, isolation);
    } catch {
      const sourceKinds = started.instructionSources?.map(file => path.basename(file)).join(',') ?? 'unreported';
      const cwdMatches = String(started.cwd).toLowerCase() === isolation.cwd.toLowerCase();
      throw Error('Unexpected native instruction source (' + sourceKinds + ', cwd matches: ' + cwdMatches + ')');
    }
    const thread = started.thread;
    if (started.model !== model || started.modelProvider !== 'openai' || started.reasoningEffort !== protocol.effort || !thread?.ephemeral ||
        thread.forkedFromId || thread.parentThreadId || thread.gitInfo || thread.environments?.length !== 0 ||
        started.approvalPolicy !== 'never' || started.runtimeWorkspaceRoots?.length !== 0) {
      throw Error('Thread did not retain the required model and isolation settings');
    }
    const controls = await verifyIsolation(rpc.request.bind(rpc), isolation, {threadId: thread.id});
    const receipt = {
      model: started.model, modelProvider: started.modelProvider,
      reasoningEffort: started.reasoningEffort,
      cliVersion: thread.cliVersion, independentThread: true, threadId: thread.id, sessionId: thread.sessionId,
      instructions: started.instructionSources.length, guidanceBytes: Buffer.byteLength(guidance),
      guidanceSha256: sha(guidance), nativeSkillsEnabled: controls.nativeSkillsEnabled,
      externalTools: controls.studioTools, nativeEnvironments: thread.environments.length,
      registeredReader: Boolean(reader), status: 'isolated'
    };
    return await use(rpc, thread, receipt);
  } finally {
    rpc.close();
  }
}

export async function modelTurn(rpc, thread, {
  prompt, model, schema, reader, onProgress, timeoutMs = protocol.turnTimeoutMs
}) {
  const events = [];
  const phases = new Map();
  const outputSeen = new Set();
  const completedMessages = new Map();
  let usage, turnId;
  const finished = Promise.withResolvers();
  finished.promise.catch(() => {});
  const timeout = setTimeout(() => finished.reject(Error('Model turn timed out')), timeoutMs);
  rpc.onFailure = finished.reject;
  rpc.onEvent = message => {
    const args = message.params || {};
    if (['turn/started', 'turn/completed', 'item/completed', 'error'].includes(message.method)) {
      onProgress?.('protocol_event', {
        method: message.method, hasThreadId: Boolean(args.threadId), threadMatches: args.threadId === thread.id,
        turnMatches: turnId ? [args.turn?.id, args.turnId].includes(turnId) : null,
        turnStatus: args.turn?.status, item: args.item?.type, phase: args.item?.phase,
        willRetry: message.method === 'error' ? args.willRetry === true : undefined,
        hasOutput: args.item?.type === 'agentMessage' ? Boolean(args.item.text?.trim()) : undefined
      });
    }
    if (message.method === 'item/tool/call' && message.id !== undefined) {
      if (!reader || args.threadId !== thread.id || args.turnId !== turnId || args.tool !== readerTool.name ||
          ![null, undefined, 'functions'].includes(args.namespace)) {
        const error = Error('Unscoped model tool request');
        error.contaminated = true;
        throw error;
      }
      rpc.send({id: message.id, result: reader(args.arguments)});
      return;
    }
    if (message.id !== undefined) {
      const error = Error('Unscoped app-server callback');
      error.contaminated = true;
      throw error;
    }
    const eventTurnId = args.turn?.id ?? args.turnId;
    if (args.threadId !== thread.id || eventTurnId && turnId && eventTurnId !== turnId) return;
    if (message.method === 'turn/started') {
      turnId = args.turn.id;
      onProgress?.('turn_started', {model, requestedEffort: protocol.effort});
    }
    if (message.method === 'item/agentMessage/delta' && !outputSeen.has(args.itemId) && args.delta?.trim()) {
      outputSeen.add(args.itemId);
      onProgress?.('output_started', {method: message.method, phase: phases.get(args.itemId) ?? 'unknown'});
    }
    if (message.method === 'item/started' || message.method === 'item/completed') {
      const item = args.item;
      if (!item) return;
      const outsideReader = item.type === 'dynamicToolCall' && (!reader || item.tool !== readerTool.name);
      if (disallowedActivity.has(item.type) || outsideReader) {
        const error = Error('Unscoped model activity: ' + item.type);
        error.contaminated = true;
        throw error;
      }
      if (item.type === 'agentMessage') phases.set(item.id, item.phase);
      if (message.method === 'item/completed') {
        events.push(item.type);
        if (item.type === 'agentMessage') completedMessages.set(item.id, item);
      }
    }
    if (message.method === 'thread/tokenUsage/updated') {
      usage = args.tokenUsage;
      onProgress?.('token_usage', {usage});
    }
    if (message.method === 'turn/completed') finished.resolve(args.turn);
  };
  try {
    const started = await rpc.request('turn/start', {
      threadId: thread.id,
      input: [{type: 'text', text: prompt, text_elements: []}],
      model, effort: protocol.effort, serviceTierForTurn: 'default', environments: [],
      approvalPolicy: 'never', sandboxPolicy: {type: 'readOnly', networkAccess: false},
      outputSchema: schema
    });
    turnId ??= started.turn.id;
    const turn = await finished.promise;
    if (turn.id !== turnId) throw Error('Unexpected completed turn');
    for (const item of turn.items || []) if (item.type === 'agentMessage') completedMessages.set(item.id, item);
    const messages = [...completedMessages.values()];
    const answer = messages.findLast(item => item.phase === 'final_answer') ??
      messages.findLast(item => item.phase == null && item.text?.trim());
    const errorKind = turn.error?.codexErrorInfo;
    return {
      turnId, status: turn.status, finalText: answer?.text ?? '', usage, events, durationMs: turn.durationMs,
      answerPhase: answer ? answer.phase ?? 'unknown' : 'none',
      requestedEffort: protocol.effort, requestedModel: model, stderrBytes: rpc.stderrBytes,
      errorKind: typeof errorKind === 'string' ? errorKind : errorKind ? Object.keys(errorKind)[0] : undefined
    };
  } finally {
    clearTimeout(timeout);
    rpc.onEvent = undefined;
    rpc.onFailure = undefined;
  }
}
