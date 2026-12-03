import assert from 'node:assert/strict';
import test from 'node:test';
import {mpQuery} from '../../backend/main/tools/materials-project.mjs';
import {clusterDeploymentChoice, scienceOnly, validDeployment} from '../../contracts/compute/deployment.mjs';
import {validDeploymentDraft} from '../../contracts/compute/deployment-draft.mjs';
import {setParameter} from '../../contracts/workflows/task-fields.mjs';
import {bindWorkflowInputFields, executionWorkflowParameters, workflowInputRoles} from '../../contracts/workflows/task-input-fields.mjs';
import {knownRunReconcile} from '../../contracts/workflows/known-run-reconcile.mjs';
import {observedRunRevision, workerRunOperationFailure} from '../../contracts/compute/run-operation-receipt.mjs';
import {consoleMessage} from '../../desktop/platform/verification/console-message.mjs';
import {normalizeSettings} from '../../desktop/settings-schema.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const letters = 'abcdefghijklmnopqrstuvwxyz';
const digits = '0123456789';

test('26c5106d: exact Materials Project numeric IDs and AlphaIDs select the same query field', () => checkGenerated(({string, pick}) => {
  for (const suffix of [string(digits, 1, 77), string(letters, 1, 77)]) {
    const id = `mp-${suffix}`;
    const withStructure = pick([true, false]);
    const {searchParams} = mpQuery(id, withStructure);
    assert.equal(searchParams.get('material_ids'), id);
    assert.equal(searchParams.has('formula'), false);
    assert.equal(searchParams.get('_fields').split(',').includes('structure'), withStructure);
  }
  assert.throws(() => mpQuery(`mp-${string(letters)}${string(digits)}`), /exact formula or mp-ID/);
}));

test('e47df3cc: both supported Electron console-message signatures preserve level and text', () => checkGenerated(({integer, string}) => {
  const level = integer(0, 3), message = string('a字🧪\n\r! ', 0, 100);
  const expected = {level, message};
  assert.deepEqual(consoleMessage([{}, level, message]), expected);
  assert.deepEqual(consoleMessage([{}, {level, message, lineNumber:integer(0, 9000)}, 'positional noise']), expected);
}));

test('5e919f4b: a generated unknown settings field rejects the entire otherwise valid update', () => checkGenerated(({string, pick, integer}) => {
  const current = {theme:'dark', language:'zh-CN', distribution:'Ubuntu', workerPort:8767, workerRoot:'/fixture', skillRoots:[]};
  const valid = {theme:'light', language:'en'};
  const key = `unregistered_${string(letters + digits)}`;
  assert.deepEqual(normalizeSettings(current, valid), {...current, ...valid});
  assert.throws(() => normalizeSettings(current, {...valid, [key]:pick([null, true, integer(0, 50), {}])}), /Unknown settings/);
  assert.equal(current.theme, 'dark');
  assert.equal(current.language, 'zh-CN');
  assert.equal(Object.hasOwn(current, key), false);
}));

test('c73e29f3: scheduler QoS survives Slurm deployment normalization and stays outside scientific parameters', () => checkGenerated(({integer, pick, string}) => {
  const qos = string(letters + digits + '_') + string(letters + digits + '_-.', 0, 100);
  const resources = {cpus:integer(1, 64), gpus:integer(0, 8), memory_mb:4096, queue:'debug', account:'', qos};
  const config = {target:'cluster', projectId:'fixture-project', targetId:'cluster', inputSource:'local', maxSeconds:60, directoryName:'generated', gpu:0, resources};
  const slurm = {scheduler:'slurm', queue:'debug', ...pick([{}, {queue_targets:[]}])};
  const choice = clusterDeploymentChoice(resources, slurm);
  for (const validate of [validDeploymentDraft, validDeployment]) {
    assert.equal(validate({...config, ...choice}).resources.qos, qos);
    assert.throws(() => validate({...config, resources:{...resources, qos:qos + ' ' + qos}}), /QoS/);
  }
  assert.equal(clusterDeploymentChoice(resources, {scheduler:'lsf'}).resources.qos, undefined);
  assert.deepEqual(scienceOnly({qos, temperature:300}).parameters, {temperature:300});
}));

const inputSteps = [{title:'Training', fields:[
  {key:'training.primary', type:'file'},
  {key:'training.secondary', type:'file'},
  {key:'provenance.origin_file', type:'file', reference_only:true},
  {key:'files', type:'files', reference_only:true},
]}];

test('fcf946be: role edits respect full paths, shared ownership and reference-only inputs', () => checkGenerated(({pick, string}) => {
  const basename = `${string(letters)}.xyz`;
  const shared = pick([true, false]);
  const original = `/old/${basename}`, other = `/other/${basename}`, edited = `/edited/${basename}`;
  const reference = `/references/${basename}`;
  const prior = {engine:'hotpp.train', files:[original, other], training:{primary:original, secondary:shared ? original : other}, provenance:{origin_file:reference}};
  const before = structuredClone(prior);
  const key = 'training.primary';
  const bound = bindWorkflowInputFields(inputSteps, setParameter(prior, key, edited), {previous:prior, changes:{[key]:edited}});
  assert.deepEqual(bound.files, shared ? [original, other, edited] : [other, edited]);
  assert.equal(bound.training.secondary, prior.training.secondary);
  assert.deepEqual(workflowInputRoles(inputSteps, bound).get(edited), [{key, value:edited}]);
  assert.deepEqual(executionWorkflowParameters(inputSteps, bound.engine, bound), {
    engine:bound.engine, files:bound.files, training:bound.training,
  });
  assert.deepEqual(prior, before);
}));

test('fcf946be: unrelated parameter edits leave a legacy manifest untouched', () => checkGenerated(({integer, string}) => {
  const files = [`/manifest/${string(letters)}.xyz`];
  const prior = {engine:'hotpp.train', files, training:{primary:`/legacy/${string(letters)}.xyz`}, budget:20};
  const budget = integer(21, 150);
  const updated = bindWorkflowInputFields(inputSteps, setParameter(prior, 'budget', budget), {previous:prior, changes:{budget}});
  assert.deepEqual(updated, {...prior, budget});
}));

test('5ed66f53: reconciliation requires one exact linked run and a matching saved preparation', () => checkGenerated(({integer, pick, string}) => {
  const runId = `run-${string(letters)}`, taskId = `task-${string(letters)}`;
  const revision = integer(1, 1000), parameterRevision = integer(0, 1000);
  const phase = pick(['validating', 'submitting', 'unknown']), kind = pick(['run', 'cluster-run']);
  const prepared = {artifactId:runId, parameterRevision, deploymentRevision:revision};
  const task = {id:taskId, workflowVersion:2, execution:{phase, artifactId:runId},
    deployment:{revision, prepared}, artifacts:[{id:runId, kind}]};
  assert.deepEqual(knownRunReconcile(task), {request:{taskId, runId, kind, expectedPrepared:prepared}, uncertain:true});
  for (const change of [
    {deployment:{revision}},
    {deployment:{revision:revision+1, prepared}},
    {artifacts:[...task.artifacts, {id:runId, kind}]},
    {artifacts:[{id:runId, kind:'plot'}]},
    {execution:{phase, artifactId:`${runId}-foreign`}},
    {execution:{phase, artifactId:runId, status:pick(['succeeded','failed','cancelled'])}},
  ]) assert.equal(knownRunReconcile({...task, ...change}), null);
}));

test('d7ae55c9: a recognized lost-response receipt cannot authorize automatic retry', () => checkGenerated(({integer, string, pick}) => {
  const id = string(letters), code = `receipt_${string(letters)}`;
  const data = {status:'unknown', operation_state:'unconfirmed', code, message:'x'.repeat(integer(1, 4500)), next_step:'y'.repeat(integer(1, 2500)), automatic_retry:true};
  const response = (id, value) => ({status:200, data:{jsonrpc:'2.0', id, result:{isError:true, content:[{type:'text', text:JSON.stringify(value)}]}}});
  const observed = workerRunOperationFailure(response(id, data), id);
  assert.deepEqual(observed, {...data, message:data.message.slice(0, 4000), next_step:data.next_step.slice(0, 2000), automatic_retry:false});
  assert.equal(workerRunOperationFailure(response(id+'-stale', data), id), null);
  assert.equal(workerRunOperationFailure(response(id, {...data, operation_state:pick(['not_started','read_started'])}), id), null);
  const revision = integer(0, 1_000_000_000);
  for (const valid of [revision, Number.MAX_SAFE_INTEGER]) assert.deepEqual(observedRunRevision(valid), {expected_revision:valid});
  for (const invalid of [String(revision), Number.MAX_SAFE_INTEGER+1]) assert.deepEqual(observedRunRevision(invalid), {});
}));
