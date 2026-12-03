import assert from 'node:assert/strict';
import test from 'node:test';
import {
  requestClusterDetailFromSource, requestLocalRunFromSource, workerObservationEvidence,
} from '../../backend/main/compute/worker-service-version.mjs';
import {
  readSelectedServiceRecords, selectedRecordScope,
} from '../../frontend/features/runs/selected-service-records.mjs';

function workerFor(invoke) {
  const hostIdentity = {hostname: 'fixture', machineId: 'fixture-machine', uid: 1000};
  const identity = {
    kind: 'ssh', version: 3, connectionId: 'fixture-connection',
    profileId: 'fixture-profile', profileVersion: 1,
    hostIdentity, root: '/fixture', runtime: '/fixture/runtimes/first', runtimeId: 'first',
  };
  return {
    identity,
    connection: {
      transport: 'ssh-connection',
      health: {ssh_service: true, hostIdentity, root: identity.root, runtime: identity.runtime},
    },
    connectionTarget: {kind: 'ssh', version: 3, connectionId: identity.connectionId},
    connectionEpoch: 1,
    request: invoke,
  };
}

function index(worker, current, readStatus = async () => ({status: 'connected', ...workerObservationEvidence(worker)})) {
  const scope = selectedRecordScope({...worker.identity, kind: 'ssh-connection'}, 1);
  return readSelectedServiceRecords({
    scope, current, readStatus,
    read: (target, sourceId) => target === '/api/runs'
      ? requestLocalRunFromSource(worker, 'GET', target, undefined, sourceId)
      : requestClusterDetailFromSource(worker, 'GET', target, undefined, sourceId),
  });
}

test('run lists survive only same-generation worker responses in both reply orders', async () => {
  const cases = [
    ['unchanged', () => {}, 'ready', 'fulfilled'],
    ['new epoch of same worker', worker => {worker.connectionEpoch++;}, 'ready', 'rejected'],
    ['different connection object for same worker', worker => {worker.connection = {...worker.connection};}, 'ready', 'rejected'],
    ['compatible new runtime of same workspace', worker => {
      worker.identity = {...worker.identity, runtime: '/fixture/runtimes/second', runtimeId: 'second'};
      worker.connection = {...worker.connection, health: {...worker.connection.health, runtime: worker.identity.runtime}};
    }, 'unavailable', undefined],
    ['new UI selection', (_worker, selection) => {selection.current = false;}, null, undefined],
  ];
  for (const [name, change, phase, recordStatus] of cases) {
    for (const localFirst of [true, false]) {
      for (const localResponseSucceeds of [true, false]) {
        const inFlight = new Map();
        const waiting = Promise.withResolvers();
        const worker = workerFor((method, target) => {
          assert.equal(method, 'GET');
          const gate = Promise.withResolvers();
          inFlight.set(target, gate);
          if (inFlight.size === 2) waiting.resolve();
          return gate.promise;
        });
        const selection = {current: true};
        const result = index(worker, () => selection.current);
        await waiting.promise;
        change(worker, selection);
        const responses = [['/api/runs', localResponseSucceeds], ['/api/cluster-runs', true]];
        for (const [target, succeed] of localFirst ? responses : responses.reverse()) {
          const gate = inFlight.get(target);
          if (succeed) gate.resolve([{id: 'same-id', label: target}]);
          else gate.reject(Error('fixture response unavailable'));
        }
        const observed = await result;
        if (phase === null) {
          assert.equal(observed, null, name);
        } else if (phase === 'unavailable') {
          assert.deepEqual(observed, {phase, sourceChanged: true}, name);
        } else {
          assert.equal(observed.phase, phase, name);
          assert.deepEqual(observed.records.map(row => row.status),
            [localResponseSucceeds ? recordStatus : 'rejected', recordStatus], name);
          assert.equal(observed.records[1].value?.[0]?.label,
            recordStatus === 'fulfilled' ? '/api/cluster-runs' : undefined, name);
        }
      }
    }
  }
});

test('selection changes before the first service observation prevent both worker requests', async () => {
  const worker = workerFor(() => assert.fail('stale selection must not dispatch reads'));
  const paused = Promise.withResolvers();
  const selection = {current: true};
  const result = index(worker, () => selection.current, () => paused.promise);
  selection.current = false;
  paused.resolve({status: 'connected', ...workerObservationEvidence(worker)});
  assert.equal(await result, null);
});
