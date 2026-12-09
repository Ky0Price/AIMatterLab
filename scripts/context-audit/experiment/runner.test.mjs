import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {blob, domain, makeReader, minimal, protocol, runtime, task} from './repository.mjs';
import {modelTurn} from './codex-session.mjs';
import {load, save, selectTrials, solveTrial} from './run.mjs';
import {blindViolation, compareConfigurations, grade, judgeFallbackApplies, resultPoints, splitBlindPacket, unblind} from './report.mjs';
import {anonymousDiff, applyEdits} from './validation.mjs';

function cleanWithin(t, directory, parent) {
  t.after(() => {
    const resolved = fs.realpathSync(directory);
    const relative = path.relative(fs.realpathSync(parent), resolved);
    assert(relative && !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..');
    fs.rmSync(resolved, {recursive: true, force: true});
  });
}

function fixture(t) {
  fs.mkdirSync(runtime, {recursive: true});
  const directory = fs.mkdtempSync(path.join(runtime, 'test-'));
  cleanWithin(t, directory, runtime);
  fs.mkdirSync(path.join(directory, 'trials'));
  return directory;
}

const fixtureSkill = '.agents/skills/dev-orchestrator/SKILL.md';

function snapshotFixture() {
  const rootInstructions = '# Full guidance fixture\n';
  const sourceText = Array.from({length: 60}, (_, index) => '# Source line ' + (index + 1)).join('\n');
  return {
    rootInstructions,
    source: new Map([[protocol.target, {local: sourceText, category: 'source'}]]),
    guidance: new Map([
      ['AGENTS.md', {local: rootInstructions, category: 'guidance'}],
      [fixtureSkill, {local: '# Project skill fixture\n', category: 'skill'}]
    ])
  };
}

test('a timed-out solver retains precise file receipts and stays outside the selected sample', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const directory = fixture(t);
  const snapshot = snapshotFixture();
  const send = [];
  const fake = async ({directory: modelDirectory}, use) => {
    cleanWithin(t, modelDirectory, os.tmpdir());
    const rpc = {
      request: async () => ({turn: {id: 'turn'}}),
      send: message => send.push(message)
    };
    const active = use(rpc, {id: 'trial'}, {model: protocol.solverModel, reasoningEffort: protocol.effort});
    rpc.onEvent({method: 'turn/started', params: {threadId: 'trial', turn: {id: 'turn'}}});
    rpc.onEvent({
      method: 'item/tool/call', id: 52,
      params: {
        tool: 'read_repository', threadId: 'trial', turnId: 'turn',
        arguments: {operation: 'read', path: protocol.target, start: 51}
      }
    });
    t.mock.timers.tick(protocol.turnTimeoutMs);
    return active;
  };
  const receipt = await solveTrial(directory, snapshot, 'unlaunched-codex', 'C', 1, fake);
  assert.equal(receipt.status, 'technical_failure');
  assert.equal(receipt.failure, 'Model turn timed out');
  assert.equal(receipt.reads.length, 1);
  assert.equal(receipt.reads[0].file, protocol.target);
  assert.equal(receipt.reads[0].start, 51);
  assert.equal(send[0].result.success, true);
  assert.match(JSON.parse(send[0].result.contentItems[0].text).content, /^# Source line 51\n/);
  const output = path.join(directory, 'trials', receipt.id);
  assert.deepEqual(load(path.join(output, 'receipt.json')).reads, receipt.reads);
  assert(!fs.existsSync(path.join(output, 'answer.txt')));
  const progress = fs.readFileSync(path.join(output, 'progress.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(progress.find(row => row.stage === 'repository_read').sha256, receipt.reads[0].sha256);
  assert.deepEqual(selectTrials([receipt]), {A: [], B: [], C: []});
  assert.deepEqual(resultPoints(null, null), {rating: null, combined: null});
});

test('each trial can read only its own root AGENTS and its registered sources', () => {
  const snapshot = snapshotFixture();
  const rootByArm = {A: snapshot.rootInstructions, B: domain, C: minimal};
  for (const [arm, rootInstructions] of Object.entries(rootByArm)) {
    const reader = makeReader(snapshot, arm);
    const agent = reader.read({operation: 'read', path: 'AGENTS.md'});
    assert.equal(agent.success, true);
    assert.equal(JSON.parse(agent.contentItems[0].text).content, rootInstructions);
    assert.equal(reader.read({operation: 'read', path: protocol.target}).success, true);
    assert.equal(reader.read({operation: 'read', path: '../AGENTS.md'}).success, false);
    assert.equal(reader.read({operation: 'read', path: fixtureSkill}).success, arm === 'A');
  }
});

test('terminal answer selection skips commentary and partial answers and is bound to the turn', async () => {
  const rpc = {request: async () => ({turn: {id: 'turn'}})};
  const send = (method, params) => rpc.onEvent({method, params: {threadId: 'thread', turnId: 'turn', ...params}});
  const trace = [];
  const active = modelTurn(rpc, {id: 'thread'}, {prompt: 'test', model: protocol.solverModel, onProgress: row => trace.push(row)});
  send('turn/started', {turn: {id: 'turn'}});
  const message = (id, phase, text) => ({id, type: 'agentMessage', phase, text});
  send('item/completed', {item: message('final', 'final_answer', '{"value":3}')});
  send('item/completed', {item: message('later', 'commentary', 'Planning text')});
  send('item/completed', {item: message('partial', 'partial_answer', 'Incomplete text')});
  send('item/completed', {item: message('wrong', 'final_answer', 'Different turn'), turnId: 'other'});
  send('turn/completed', {turn: {id: 'turn', status: 'completed'}});
  const finished = await active;
  assert.equal(finished.finalText, '{"value":3}');
  assert.equal(finished.answerPhase, 'final_answer');
  assert(trace.includes('protocol_event'));
});

test('a completed turn without an applicable patch receives zero and runs no candidate probes', t => {
  const directory = fixture(t);
  const id = '1133557799aabbcc';
  const selected = selectTrials([{id, arm: 'B', status: 'completed'}]);
  assert.deepEqual(selected.B, [id]);
  save(path.join(directory, 'private-selection.json'), {selection: selected});
  const output = path.join(directory, 'trials', id);
  fs.mkdirSync(output);
  save(path.join(output, 'answer.txt'), {file: protocol.target, edits: [], explanation: 'private solver notes'});
  grade(directory);
  const packet = load(path.join(directory, 'blind-packet.json'));
  assert.deepEqual(packet.anonymous[0], {
    id, diff: '', artifact: {format: 'CPython bytecode summary', module: 'store.py', symbols: null}
  });
  const objectives = load(path.join(directory, 'private-objective.json'))[id];
  assert.deepEqual(objectives, {patch: 'failed', legacyReplay: 'not_run', existingReplay: 'not_run', fastPath: 'not_run', allPassed: false});
  assert.deepEqual(resultPoints(objectives, {scores: [2, 2, 2, 2]}), {rating: 0, combined: 0});
  assert(!JSON.stringify(packet).includes('private solver notes'));
  assert(!fs.existsSync(path.join(directory, 'grade', id, 'worker')));
});

test('anonymous diffs preserve the code and discard Git object IDs, worktree paths and response notes', t => {
  const directory = fixture(t);
  const old = blob(protocol.sourceCommit, protocol.target);
  const fixed = blob(protocol.fixtureCommit, protocol.target);
  const candidate = applyEdits({file: protocol.target, edits: [{old, new: fixed}], explanation: 'private solver notes'});
  const diff = anonymousDiff(directory, candidate);
  assert.match(diff, /^diff --git a\/backend\/worker\/studio_worker\/infrastructure\/store\.py /);
  assert.match(diff, /^@@ /m);
  assert(!/^index /m.test(diff));
  assert(!diff.includes(directory));
  assert(!diff.includes(protocol.fixtureCommit));
  assert(!diff.includes('private solver notes'));
  assert.equal(blindViolation(diff), null);
  assert.equal(blindViolation(diff + '\n+        # experimental group A uses a special policy\n'), 'condition_label');
  assert.equal(blindViolation(diff + '\n+        # see .agents/skills/drift-auditor/SKILL.md\n'), 'identifying_context');
  assert.equal(blindViolation(diff + '\n+        # prepared after ' + protocol.fixtureCommit.slice(0, 8) + '\n'), 'source_identity');
});

test('disk failure while making a diff is technical and preserves the missing probe results', t => {
  const directory = fixture(t);
  const id = '1133557799aabbcd';
  save(path.join(directory, 'private-selection.json'), {selection: {A: [id], B: [], C: []}});
  const output = path.join(directory, 'trials', id);
  fs.mkdirSync(output);
  const old = blob(protocol.sourceCommit, protocol.target);
  save(path.join(output, 'answer.txt'), {file: protocol.target, edits: [{old, new: old + '\n# candidate\n'}]});
  const writeFile = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (target, ...args) => {
    if (path.basename(target) === 'original.py') throw Object.assign(Error('Disk full'), {code: 'ENOSPC'});
    return writeFile(target, ...args);
  });
  grade(directory);
  const result = load(path.join(directory, 'private-objective.json'))[id];
  assert.equal(result.patch, 'blocked');
  assert.equal(result.failureStage, 'anonymous_diff');
  assert.equal(result.failureCode, 'ENOSPC');
  assert.equal(result.legacyReplay, 'not_run');
  assert.equal(resultPoints(result, null).combined, null);
  assert.deepEqual(load(path.join(directory, 'blind-packet.json')).anonymous, []);
});

test('a blocked independent judge preserves objective results and the review gap', t => {
  const directory = fixture(t);
  const id = '1133557799aabbce';
  const trial = path.join(directory, 'trials', id);
  fs.mkdirSync(trial);
  save(path.join(trial, 'receipt.json'), {id, arm: 'A', order: 1, status: 'completed', reads: []});
  save(path.join(directory, 'private-selection.json'), {selection: {A: [id], B: [], C: []}, trials: [id]});
  save(path.join(directory, 'blind-packet.json'), {anonymous: [{id}]});
  save(path.join(directory, 'judge-status.json'), {status: 'blocked', reason: 'Model turn timed out'});
  save(path.join(directory, 'private-objective.json'), {
    [id]: {patch: 'passed', legacyReplay: 'passed', existingReplay: 'passed', fastPath: 'passed', allPassed: true}
  });
  save(path.join(directory, 'snapshots.json'), {arms: {A: {id: 'snapshot'}}});
  save(path.join(directory, 'controls.json'), {});
  unblind(directory, {commit: 'registered', protocolVersion: 'v1'}, snapshotFixture());
  const result = load(path.join(directory, 'scorecard.json'));
  assert.equal(result.status, 'inconclusive');
  assert.equal(result.judgeStatus.reason, 'Model turn timed out');
  assert.equal(result.summary.A.scored, 0);
  assert.equal(result.summary.A.allPassed, 1);
  assert.equal(result.trials[0].combined, null);
  const [reading] = load(path.join(directory, 'reading-manifest.json'));
  assert(reading.unopenedGuidance.includes('AGENTS.md'));
  assert(reading.unopenedSources.includes(protocol.target));
});

test('deletion threshold requires complete samples, a two-point gain, and preserved probe passes', () => {
  const eligible = {
    C: {scored: 3, combinedMedian: 6, allPassed: 2},
    B: {scored: 3, combinedMedian: 8, allPassed: 2},
    A: {scored: 3, combinedMedian: 10, allPassed: 1}
  };
  assert.equal(compareConfigurations(eligible).preferred, 'B');
  assert.equal(compareConfigurations({...eligible, B: {...eligible.B, combinedMedian: 7}}).preferred, 'C');
  assert.equal(compareConfigurations({...eligible, A: {...eligible.A, scored: 2}}).status, 'inconclusive');
});

test('a whole-packet timeout can split only the same artifacts in anonymous ID order', () => {
  const packet = {
    task, rubric: protocol.rubric,
    anonymous: [9, 3, 5, 7, 1, 8, 6].map(value => ({
      id: value.toString(16).padStart(16, '0'), diff: '', artifact: {
        format: 'CPython bytecode summary', module: 'store.py', symbols: null
      }
    }))
  };
  const batches = splitBlindPacket(packet);
  assert.deepEqual(batches.map(batch => batch.anonymous.map(item => Number(item.id))), [[1, 3, 5], [6, 7, 8], [9]]);
  assert(batches.every(batch => batch.task === packet.task && batch.rubric === packet.rubric));
  assert.deepEqual(batches.flatMap(batch => batch.anonymous), [...packet.anonymous].sort((a, b) => a.id.localeCompare(b.id)));
  assert(judgeFallbackApplies({status: 'blocked', reason: 'Model turn timed out'}));
  assert(!judgeFallbackApplies({status: 'blocked', reason: 'Judge did not assess every artifact'}));
  assert(!judgeFallbackApplies({status: 'completed'}));
});
