import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createComputeSubmitAttempts} from '../../backend/main/compute/managed-compute-attempts.mjs';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {toolAttemptNamespace} from '../../contracts/compute/run-operation-receipt.mjs';

const owner = {provider: 'deepseek', threadId: 'chat', projectId: 'project'};
const original = 'a'.repeat(64);
const replacement = 'b'.repeat(64);
const rpcId = 'reply';
const submitted = new Set(['queued', 'running', 'succeeded', 'failed', 'cancelled', 'unknown']);

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimlab-spec-attempt-'));
  const catalogs = [];
  t.after(() => {
    for (const catalog of catalogs) catalog.db.close();
    fs.rmSync(root, {recursive: true, force: true});
  });
  const open = () => {
    const catalog = new Catalog(root);
    catalogs.push(catalog);
    return catalog;
  };
  return {open};
}

function reference(index) {
  return {sourceId: original, resourceId: 'fixture-resource', runId: 'run-' + index, kind: 'cluster-run'};
}

function toolId(index) {
  return 'dsh-call-' + index.toString(16).padStart(64, '0');
}

function reply(value, {id = rpcId, isError = false} = {}) {
  return {status: 200, data: {jsonrpc: '2.0', id, result: {isError, content: [{type: 'text', text: JSON.stringify(value)}]}}};
}

function runFor(ref, changes = {}) {
  return {id: ref.runId, project_id: owner.projectId, kind: 'cluster-run', job_id: '123', status: 'queued', ...changes};
}

test('correlated submissions can only be confirmed from a matching durable worker reply', t => {
  const {open} = fixture(t);
  const catalog = open();
  const attempts = createComputeSubmitAttempts({catalog});
  const firstAmbiguous = [];
  let count = 0;
  for (const status of ['draft', 'ready', 'queued', 'running', 'succeeded', 'failed', 'cancelled', 'unknown']) {
    for (let mask = 0; mask < 32; mask++) {
      const ref = reference(count);
      const tool = toolId(count++);
      const row = attempts.begin(owner, ref, 'original-turn', tool, 'provider-turn');
      const observation = runFor(ref, {
        status,
        ...(mask & 1 ? {id: 'foreign-run'} : {}),
        ...(mask & 2 ? {project_id: 'foreign-project'} : {}),
        ...(mask & 4 ? {kind: 'run'} : {}),
        ...(mask & 8 ? {job_id: null} : {}),
      });
      // Five independent identifiers must be intact before worker data can
      // confirm the existing allocation.
      const confirmed = submitted.has(status) && mask === 0;
      attempts.finish(row, reply(observation, {id: mask & 16 ? 'other-rpc' : rpcId}), {rpcId});
      const persisted = catalog.get(toolAttemptNamespace, tool);
      assert.equal(persisted.state, confirmed ? 'observed' : 'unconfirmed', JSON.stringify({status, mask}));
      assert.equal(persisted.jobId, confirmed ? '123' : undefined);
      if (!confirmed) firstAmbiguous.push({tool, ref});
    }
  }
  assert.equal(count, 256);
  const reopened = createComputeSubmitAttempts({catalog: open()});
  assert.equal(reopened.list(owner).length, firstAmbiguous.length);
  for (const {tool, ref} of firstAmbiguous) {
    assert.equal(reopened.originalAttempt(owner, ref).toolCallId, tool);
    assert.throws(() => reopened.begin(owner, ref), /action_unconfirmed/);
  }
});

test('only explicit not-started evidence releases an attempt without a confirmed allocation', t => {
  const {open} = fixture(t);
  const attempts = createComputeSubmitAttempts({catalog: open()});
  const classification = [
    [undefined, false],
    [{status: 400, data: {status: 'failed', code: 'proof', message: 'No dispatch', operation_state: 'not_started'}}, true],
    [reply({status: 'failed', code: 'proof', message: 'No dispatch', operation_state: 'not_started'}, {isError: true}), true],
    [reply({status: 'failed', code: 'proof', message: 'No dispatch', operation_state: 'not_started'}), false],
    [reply({status: 'unknown', code: 'proof', message: 'Ambiguous', operation_state: 'unconfirmed'}, {isError: true}), false],
    [reply({status: 'unknown', code: 'proof', message: 'Inconsistent', operation_state: 'not_started'}, {isError: true}), false],
    [reply({status: 'failed', code: 'proof', message: 'Foreign RPC', operation_state: 'not_started'}, {isError: true, id: 'other'}), false],
  ];
  for (const [index, [response, released]] of classification.entries()) {
    const ref = reference(index);
    const row = attempts.begin(owner, ref, 'original-turn', toolId(index), 'provider-turn');
    attempts.finish(row, response, {rpcId});
    if (released) assert.doesNotThrow(() => attempts.assertAvailable(ref), 'case ' + index);
    else assert.throws(() => attempts.assertAvailable(ref), /action_unconfirmed/, 'case ' + index);
  }
});

test('the newest captured status read governs persistence for every two-reply sequence', t => {
  const {open} = fixture(t);
  const catalog = open();
  const attempts = createComputeSubmitAttempts({catalog});
  const makeReply = (ref, category) => ({
    matching: reply(runFor(ref)),
    conflicting: reply(runFor(ref, {reconciliation_evidence: {conflict: 'scheduler_state_mismatch'}})),
    foreign: reply(runFor(ref, {project_id: 'another-project'})),
  })[category];
  const categories = ['matching', 'conflicting', 'foreign'];
  let count = 0;
  for (const older of categories) {
    for (const newest of categories) {
      for (const order of [[0, 1], [1, 0]]) {
        const ref = reference(count);
        const tool = toolId(count++);
        attempts.finish(attempts.begin(owner, ref, 'original-turn', tool, 'provider-turn'), undefined);
        const callbacks = [attempts.captureRead(owner, ref), attempts.captureRead(owner, ref)];
        const modelData = [older, newest];
        for (const index of order) callbacks[index](makeReply(ref, modelData[index]), rpcId);
        const persisted = catalog.get(toolAttemptNamespace, tool);
        assert.equal(persisted.state, newest === 'matching' ? 'observed' : 'unconfirmed');
        assert.equal(persisted.reconciliationEvidence?.conflict,
          newest === 'conflicting' ? 'scheduler_state_mismatch' : undefined);
      }
    }
  }
  assert.equal(count, 18);
});

test('a compatible replacement worker owns its conflict evidence without replacing the original source', t => {
  const {open} = fixture(t);
  const catalog = open();
  const attempts = createComputeSubmitAttempts({catalog});
  const ref = reference(1);
  const tool = toolId(1);
  attempts.finish(attempts.begin(owner, ref, 'original-turn', tool, 'provider-turn'), reply(runFor(ref)), {rpcId});
  assert.equal(catalog.get(toolAttemptNamespace, tool).observedSourceId, original);

  const restartedCatalog = open();
  const restarted = createComputeSubmitAttempts({catalog: restartedCatalog});
  for (const wrong of [
    [{...owner, projectId: 'other'}, ref],
    [{...owner, provider: 'other'}, ref],
    [{...owner, threadId: 'other'}, ref],
    [owner, {...ref, sourceId: 'other'}],
    [owner, {...ref, resourceId: 'other'}],
    [owner, {...ref, kind: 'run'}],
  ]) assert.equal(restarted.captureRead(...wrong), undefined);
  // createManagedComputeResources supplies the verified current runtime as
  // observedSourceId while retaining the original source as the lookup key.
  const complete = restarted.captureRead(owner, {...ref, observedSourceId: replacement});
  complete(reply(runFor(ref, {job_id: '456'})), rpcId);
  const stored = restartedCatalog.get(toolAttemptNamespace, tool);
  assert.equal(stored.state, 'unconfirmed');
  assert.equal(stored.sourceId, original);
  assert.equal(stored.observedSourceId, replacement);
  assert.deepEqual(stored.reconciliationEvidence, {conflict: 'job_id_mismatch', job_ids: ['123', '456']});
  assert.deepEqual(restarted.originalAttempt(owner, ref), stored);
  assert.throws(() => restarted.assertAvailable(ref), /action_unconfirmed/);
});
