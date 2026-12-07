import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createWorkspaceTerminalAuthorization} from '../../backend/main/compute/workspace-terminal-authorization.mjs';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';

const base = {provider: 'codex', threadId: 'conversation', projectId: null, taskId: null, environmentId: null, inputRoot: null};
const ref = {connectionId: 'fixture-connection', profileId: 'fixture-profile', profileVersion: 1};
const workspace = {workspaceId: 'workspace', root: '/fixture', path: '/fixture/conversation',
  identity: {hostname: 'fixture', uid: 1000, machineId: 'fixture-id', account: 'fixture'}};

function harness() {
  let current = base;
  const calls = [];
  let requestId = 0;
  const boundary = createWorkspaceTerminalAuthorization({
    current: () => current,
    workspace: {forTerminal: () => workspace},
    connections: {
      async runWorkspaceCommand(request, guard) {
        guard();
        calls.push(request);
        return {status: 'result', code: 0, output: request.mode === 'cwd' ? '/fixture/conversation/other\n' : ''};
      },
    },
  });
  const input = (data, owner = {}, keys = {}) => {
    const captured = current;
    const assertCurrent = () => {
      if (captured !== current) throw Error('terminal_context_changed');
    };
    return boundary.input({
      scope: {...captured, checkCurrent: () => captured === current, ...owner},
      ref, sessionId: 'fixture-shell', ownerEpoch: 7,
      input: {data, requestId: String(++requestId)}, assertCurrent, ...keys,
    });
  };
  return {calls, input, change(fields) {current = {...current, ...fields};}};
}

test('the same PTY grant cannot carry staged input across any trusted authoring-context fill', async () => {
  const fields = {taskId: 'new-task', projectId: 'new-project', environmentId: 'bound-environment', inputRoot: '/fixture/bound-inputs'};
  const keys = Object.keys(fields);
  for (let mask = 0; mask < 2 ** keys.length; mask++) {
    const fixture = harness();
    assert.equal((await fixture.input('mkdir first-directory')).execution_status, 'staged');
    fixture.change(Object.fromEntries(keys.filter((_, index) => (mask >> index) & 1).map(key => [key, fields[key]])));
    const enter = await fixture.input('\r');
    assert.equal(enter.execution_status, mask === 0 ? 'completed' : 'empty', 'context mask ' + mask);
    assert.equal(fixture.calls.length, mask === 0 ? 1 : 0, 'context mask ' + mask);
    assert.equal((await fixture.input('mkdir second-directory')).execution_status, 'staged');
    assert.equal((await fixture.input('\r')).execution_status, 'completed');
    assert.deepEqual(fixture.calls.at(-1).args, ['second-directory']);
  }
});

test('the new authorized context starts in its registered workspace directory', async () => {
  const fixture = harness();
  await fixture.input('cd other');
  assert.equal((await fixture.input('\r')).cwd, '/fixture/conversation/other');
  fixture.change({taskId: 'new-task', projectId: 'new-project'});
  await fixture.input('mkdir location');
  const observed = await fixture.input('\r');
  assert.equal(observed.cwd, workspace.path);
  assert.equal(fixture.calls.at(-1).cwd, workspace.path);
});

test('changing owner epoch or conversation alone also isolates staged input', async () => {
  const fixture = harness();
  await fixture.input('mkdir supposed-to-stay-staged');
  assert.equal((await fixture.input('\r', {}, {ownerEpoch: 8})).execution_status, 'empty');
  assert.equal((await fixture.input('\r', {threadId: 'separate'})).execution_status, 'empty');
  assert.equal((await fixture.input('\r', {provider: 'kimi'})).execution_status, 'empty');
  assert.equal(fixture.calls.length, 0);
  assert.equal((await fixture.input('\r')).execution_status, 'completed');
  assert.equal(fixture.calls.length, 1);
});

test('the channel retains retired request IDs as a guard against replay', async () => {
  const fixture = harness();
  const stage = {input: {requestId: 'stable-stage', data: 'mkdir once'}};
  const enter = {input: {requestId: 'stable-enter', data: '\r'}};
  await fixture.input(null, {}, stage);
  assert.equal((await fixture.input(null, {}, enter)).execution_status, 'completed');
  assert.equal((await fixture.input(null, {}, enter)).execution_status, 'completed');
  fixture.change({taskId: 'new-task', projectId: 'new-project'});
  await assert.rejects(fixture.input(null, {}, stage), /terminal_context_changed/);
  await assert.rejects(fixture.input(null, {}, enter), /terminal_context_changed/);
  assert.equal((await fixture.input('\r')).execution_status, 'empty');
  assert.equal(fixture.calls.length, 1);
});

test('independent desktop record readers preserve the original structured write reservation', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aimlab-spec-write-reservation-'));
  const writers = [new Catalog(directory), new Catalog(directory)];
  t.after(() => {
    for (const writer of writers) writer.db.close();
    fs.rmSync(directory, {recursive: true, force: true});
  });
  const scope = {...base, checkCurrent: () => true};
  for (const [id, result] of ['completed', 'unconfirmed', 'before-dispatch'].entries()) {
    const reached = Promise.withResolvers();
    const remote = Promise.withResolvers();
    const effects = [];
    const make = (catalog, transact) => createWorkspaceTerminalAuthorization({
      current: () => scope, workspace: {forTerminal: () => workspace}, catalog,
      connections: {runWorkspaceCommand: transact},
    });
    const first = make(writers[0], (request, guard) => {
      guard();
      if (result !== 'before-dispatch') effects.push(request.args);
      reached.resolve();
      return remote.promise;
    });
    const second = make(writers[1], async (request, guard) => {
      guard();
      effects.push(request.args);
      return {status: 'result', code: 0, output: 'fixture'};
    });
    const command = 'mkdir result-' + id;
    const execute = (controller, lease, value = command) => controller.execute({
      scope, ref: {...ref, resourceId: 'fixture-resource'}, leaseId: lease,
      requestId: 'write-reservation-' + id, command: value, assertCurrent() {},
    });
    const initial = execute(first, 'initial');
    await reached.promise;
    assert.deepEqual(await execute(second, 'other-reader'),
      {accepted: true, execution_status: 'unconfirmed', cwd: workspace.path, replayed: true, request_id: 'write-reservation-' + id});
    await assert.rejects(execute(second, 'other-intent', 'mkdir different'), /invalid_request/);

    if (result === 'completed') {
      remote.resolve({status: 'result', code: 0, output: 'fixture'});
      assert.equal((await initial).execution_status, 'completed');
    } else {
      remote.reject(Object.assign(Error('fixture transport unavailable'),
        {operationDispatched: result !== 'before-dispatch'}));
      await assert.rejects(initial, /fixture transport unavailable/);
    }
    const replay = await execute(second, 'another-generation');
    assert.equal(replay.execution_status, result === 'unconfirmed' ? 'unconfirmed' : 'completed');
    assert.equal(Boolean(replay.replayed), result !== 'before-dispatch');
    assert.deepEqual(effects, [['result-' + id]]);
  }
});
