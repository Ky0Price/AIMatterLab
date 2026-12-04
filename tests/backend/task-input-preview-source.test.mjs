import assert from 'node:assert/strict';
import test from 'node:test';
import {registerWorkspaceTaskRoutes} from '../../backend/main/workspace/routes.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

function previewFixture({integer, string, index}) {
  const suffix = string('abcdefghjkmnpqrstuvwxyz0123456789', 5, 12);
  const initial = index % 2 ? {
    kind: 'ssh', version: 2, profileId: `ssh-${suffix}`, profileVersion: integer(1, 9),
    hostIdentity: {hostname: `host-${suffix}`, uid: integer(1000, 2000), machineId: suffix},
    root: `/worker-${suffix}`, runtime: `/runtime-${suffix}`, runtimeId: suffix,
  } : {distribution: `wsl-${suffix}`, root: `/worker-${suffix}`, port: integer(1024, 45000)};
  const request = {taskId: `task-${suffix}`, path: `/inputs/train-${suffix}.yaml`};
  const projectId = `project-${suffix}`;
  let task = {
    id: request.taskId, projectId, parameterRevision: integer(1, 500),
    steps: [{id: 'inputs', title: 'Inputs', fields: [{key: 'file', type: 'file', label: 'File', required: true}]}],
    parameters: {file: request.path}, authoring: {workerBinding: structuredClone(initial)},
  };
  const replies = [], reads = [];
  const worker = {
    connectionEpoch: 0,
    request(...args) {
      reads.push(args);
      return new Promise(resolve => replies.push(resolve));
    },
  };
  function connect(source) {
    worker.identity = structuredClone(source);
    worker.connectionTarget = {port: source.port};
    const health = {root: source.root};
    if (source.kind === 'ssh') Object.assign(health, {ssh_service: true, hostIdentity: source.hostIdentity, runtime: source.runtime});
    worker.connection = {health};
    worker.connectionEpoch++;
  }
  connect(initial);
  const routes = new Map();
  registerWorkspaceTaskRoutes({handle: (name, route) => routes.set(name, route),
    records: {read(id) { assert.equal(id, request.taskId); return structuredClone(task); }}, worker});
  const other = structuredClone(initial);
  if (index % 6 === 0) other.root += '-other';
  if (index % 6 === 1) other.hostIdentity.uid++;
  if (index % 6 === 2) other.port++;
  if (index % 6 === 3) other.profileVersion++;
  if (index % 6 === 4) other.distribution += '-other';
  if (index % 6 === 5) other.runtimeId += '-other';
  const expectedCall = ['POST', '/api/workspace/read', {project_id: projectId, name: request.path}];
  return {
    initial, other, connect, worker, reads, expectedCall,
    preview: () => routes.get('task.input.read')(request),
    reply(text) { for (const resolve of replies.splice(0)) resolve({path: request.path, text}); },
    taskBinding(binding) { task = {...task, authoring: binding ? {workerBinding: structuredClone(binding)} : {}}; },
  };
}

test('task-input preview requires the saved Worker before it reads the same path on another service', () =>
  checkGenerated(async sample => {
    const f = previewFixture(sample);
    f.connect(f.other);
    const foreign = f.preview();
    f.reply('contents from the other project namespace');
    await assert.rejects(foreign, /恢复原服务/);
    assert.deepEqual(f.reads, []);

    f.connect(f.initial);
    const original = f.preview();
    f.reply('contents from the saved source');
    assert.equal((await original).text, 'contents from the saved source');
    assert.deepEqual(f.reads, [f.expectedCall]);
  }));

test('task-input preview discards a completed read if its connection or saved binding changed in flight', () =>
  checkGenerated(async sample => {
    const f = previewFixture(sample), change = sample.index % 4;
    if (change === 3) f.taskBinding(null);
    const pending = f.preview();
    assert.deepEqual(f.reads, [f.expectedCall]);
    switch (change) {
      case 0: f.connect(f.other); break;
      case 1: f.connect(f.other); f.connect(f.initial); break;
      case 2: f.taskBinding(f.other); break;
      case 3: f.connect(f.initial); break;
    }
    f.reply('late bytes from the previous observation');
    await assert.rejects(pending, /changed while loading/);

    f.taskBinding(change === 3 ? null : f.initial);
    f.connect(f.initial);
    const next = f.preview();
    f.reply('fresh bytes');
    assert.equal((await next).text, 'fresh bytes');
    assert.deepEqual(f.reads, [f.expectedCall, f.expectedCall]);
  }));
