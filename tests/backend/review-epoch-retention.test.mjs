import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {registerCalculationReview} from '../../backend/main/workspace/task-consumer-ipc.mjs';
import {stageFixture} from '../helpers/consumer-stage-fixture.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {fixture as buildFixture} from '../helpers/local-review-fixture.mjs';

function signal() {
 let resolve;
 const promise = new Promise(done => { resolve = done; });
 return {promise, resolve};
}

async function prepare(engine) {
 if (engine === 'pygas.build') return buildFixture();
 const f = stageFixture(), taskId = f.task().id;
 f.producer.run.directory = '/worker/runs/fixture-producer';
 Object.assign(f.pair, {kind:'pygas-composition', workspace_id:taskId, project_id:'authoring', render_blocked:false,
  catalog:{ports:{status:'passed'}, settings_schema:{status:'passed'}}});
 const stage = await f.api.inspect({taskId, engine}, {});
 const assetId = name => stage.assets.find(item => item.name === name).id;
 const proposal = await f.api.propose({taskId, inspectionId:stage.inspectionId, values:engine === 'gpumd.sampling' ? f.values : {},
  selections:{potentialId:engine === 'gpumd.sampling' ? assetId('nep.txt') : null, historyId:assetId('validation-history.txt')}}, {});
 await f.api.save({taskId, proposalId:proposal.proposalId}, {});
 f.mutate(task => {
  task.consumerArtifact = {assetId:'fixture-copy', path:f.asset.path, name:f.asset.name, sha256:f.asset.sha256,
   size:f.asset.size, producerRunId:f.producer.run.id, producerProjectId:f.producer.run.project_id,
   privateVersions:structuredClone(f.producer.run.private_cv_versions), pair:structuredClone(task.composition.expected)};
 });
 return f;
}

for (const engine of ['pygas.build', 'bias.validate', 'gpumd.sampling']) {
 test(`${engine}: expired reviews stay stale even when their task's generation cache entry is evicted`, async t => {
  const f = await prepare(engine), original = f.task(), consumer = engine !== 'pygas.build';
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aimlab-review-epoch-'));
  const catalog = new Catalog(directory), records = new TaskRecords(catalog, () => {});
  t.after(() => { catalog.db.close(); fs.rmSync(directory, {force:true, recursive:true}); });
  const otherTasks = Array.from({length:272}, (_, index) => ({...original, id:`other-task-${index}`, threadId:`other-thread-${index}`,
   composition:{...original.composition, graphPath:'/outside/ignored-workflow.json'}}));
  catalog.transaction(() => {
   for (const task of [original, ...otherTasks]) {
    catalog.put('agent-task', task.id, task);
    catalog.put('conversation', `codex:${task.threadId}`, {id:`codex:${task.threadId}`, provider:'codex', threadId:task.threadId, taskId:task.id});
   }
  });

  let active = original, pause;
  const baseRequest = f.worker.request.bind(f.worker);
  f.worker.request = async (method, route, args) => {
   if (pause && route === '/api/pygas/composition/read') {
    const gate = pause;
    pause = null;
    gate.entered.resolve();
    await gate.resume.promise;
   }
   if (consumer) {
    if (route === '/api/pygas/composition/read') return args.workspace_id === original.id ? structuredClone(f.pair) : {kind:'fixture-mismatch'};
    if (route === '/api/run/status') return structuredClone(f.producer.run);
    if (route === '/api/run/collect') return {run:f.producer.run.id, artifacts:[structuredClone(f.producer.artifact)]};
    if (route === '/api/workspace/read' && args.name === f.asset.path) return {...f.asset, binary:true, text:null};
   }
   return baseRequest(method, route, args);
  };
  const store = () => ({get:() => null, put:() => assert.fail('The read fixture must not write any receipt')});
  const changes = () => catalog.db.prepare('SELECT total_changes() AS count').get().count;

  await checkGenerated(async ({integer, pick}) => {
   const handlers = new Map();
   registerCalculationReview({handle:(name, handler) => handlers.set(name, handler), records, worker:f.worker,
    current:() => ({provider:active.provider, threadId:active.threadId, taskId:active.id, ...active.authoring, serial:1}),
    assertHuman:() => true, confirm:() => assert.fail('An expired challenge must never open confirmation'),
    receiptStore:store(), consumerReceiptStore:store(), targetReceiptStore:store()});
   const invoke = (method, fields = {}) => handlers.get(`task.localReview.${method}`)({taskId:active.id, ...fields}, {});
   async function holdInspection() {
    assert(!pause);
    const entered = signal(), resume = signal();
    pause = {entered, resume};
    const result = invoke('inspect');
    await Promise.race([entered.promise, result.then(() => assert.fail('Inspection did not reach its read barrier'))]);
    return {result, release:resume.resolve};
   }

   active = original;
   const pending = pick([true, false]) ? await holdInspection() : null;
   const old = pending ? null : await invoke('inspect');
   const read = review => invoke('read', {snapshotId:review.snapshotId, entryId:review.entries.find(item => item.name === 'model.xyz').id});
   const start = integer(0, 8), failed = integer(256, 264), before = changes();
   let replacement;
   try {
    for (const task of otherTasks.slice(start, start + failed)) {
     active = task;
     await assert.rejects(invoke('inspect'), consumer ? /Current authoritative full-bias/ : /Canonical pair paths must remain/);
    }
    active = original;
    if (old) await assert.rejects(read(old), /stale/);
    replacement = await holdInspection();
    if (pending) {
     pending.release();
     await assert.rejects(pending.result, /newer|superseded/i);
    } else {
     await assert.rejects(read(old), /stale/);
    }
    replacement.release();
    const latest = await replacement.result;
    const page = await read(latest);
    assert.equal(page.id, latest.entries.find(item => item.name === 'model.xyz').id);
    assert.equal(typeof page.text, 'string');
    if (old) {
     await assert.rejects(read(old), /stale/);
     await assert.rejects(invoke('confirm', {snapshotId:old.snapshotId}), /stale/);
    }
    assert.equal(changes(), before);
   } finally {
    active = original;
    pending?.release();
    replacement?.release();
    await Promise.allSettled([pending?.result, replacement?.result]);
    f.calls.length = 0;
   }
  });
 });
}
