import assert from 'node:assert/strict';
import test from 'node:test';
import {mpQuery} from '../../backend/main/tools/materials-project.mjs';
import {clusterDeploymentChoice, scienceOnly, validDeployment} from '../../contracts/compute/deployment.mjs';
import {validDeploymentDraft} from '../../contracts/compute/deployment-draft.mjs';
import {fieldMissing,setParameter} from '../../contracts/workflows/task-fields.mjs';
import {bindWorkflowInputFields, executionWorkflowParameters, workflowInputRoles} from '../../contracts/workflows/task-input-fields.mjs';
import {knownRunReconcile} from '../../contracts/workflows/known-run-reconcile.mjs';
import {observedRunRevision, workerRunOperationFailure} from '../../contracts/compute/run-operation-receipt.mjs';
import {actualAuthoringWorker, assertTaskWorker, taskWorkerSettings, taskWorkerSource} from '../../contracts/compute/task-worker-binding.mjs';
import {deploymentProjectId, deploymentProjectIssue} from '../../contracts/compute/deployment-authorization.mjs';
import {adapterParameters,engineContracts} from '../../contracts/tools/engine-contracts.mjs';
import {localReviewUnsupportedCode} from '../../contracts/workflows/local-review-eligibility.mjs';
import {consoleMessage} from '../../desktop/platform/verification/console-message.mjs';
import {normalizeSettings} from '../../desktop/settings-schema.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const letters = 'abcdefghijklmnopqrstuvwxyz';
const digits = '0123456789';

test('ceea66f2: required nested workflow lists treat empty controls as missing and keep valid zero values',()=>checkGenerated(({integer,pick})=>{
 const field={key:'controller.values',type:'list',required:true};
 const valid=[[0,integer(1,64)],[false,integer(1,32)]];
 const hole=pick([[],[null],[undefined],[''],[NaN]]);
 const missing=[valid[0],[valid[1],hole]];
 assert.equal(fieldMissing(field,{controller:{values:missing}}),true);
 assert.equal(fieldMissing({...field,required:false},{controller:{values:missing}}),false);
 assert.equal(fieldMissing(field,{controller:{values:valid}}),false);
}));

test('dbc33a2c: an explicit approved queue environment can be retained without restating a legacy partition',()=>checkGenerated(({index,integer,pick})=>{
 const environment='reviewed-environment-'+index,queue='manual-'+index;
 const config={target:'cluster',projectId:'fixture-project',targetId:'fixture-cluster',inputSource:'local',
  maxSeconds:integer(30,120),directoryName:'fixture',gpu:0,
  resources:{cpus:integer(1,8),gpus:0,memory_mb:4096}};
 const selected=validDeployment({...config,queueSelection:'policy',resources:{...config.resources,queue_target_id:environment}});
 assert.equal(selected.queueSelection,'policy');
 assert.equal(selected.resources.queue_target_id,environment);
 assert.equal(Object.hasOwn(selected.resources,'queue'),false);
 const manual=validDeployment({...config,resources:{...config.resources,queue}});
 assert.equal(manual.resources.queue,queue);
 assert.equal(Object.hasOwn(manual.resources,'queue_target_id'),false);
 assert.throws(()=>validDeployment({...config,target:pick(['cluster','local']),resources:{...config.resources,queue,queue_target_id:environment}}),/队列环境目标/);
}));

test('bf7418e5: native NEP prediction and analysis bind the filenames emitted by the actual native contract',()=>checkGenerated(({index,pick})=>{
 const prefix=pick(['/fixture/validation/','/fixture/held-out/'])+index+'/';
 const dataset=prefix+'arbitrary-evaluation.xyz';
 const prediction={'nep.in':prefix+'control.in','train.xyz':dataset,'nep.txt':prefix+'model.txt'};
 assert.deepEqual(adapterParameters('nep.eval',{},prediction),{});
 assert.throws(()=>adapterParameters('nep.eval',{}, {'nep.in':prediction['nep.in'],'evaluation.xyz':dataset,'nep.txt':prediction['nep.txt']}),/train\.xyz/);
 const output={'energy_train.out':prefix+'energy_train.out','force_train.out':prefix+'force_train.out'};
 assert.deepEqual(adapterParameters('nep.analyze',{},output),{});
 const absent=pick(Object.keys(output)),incomplete={...output};
 delete incomplete[absent];
 assert.throws(()=>adapterParameters('nep.analyze',{},incomplete),error=>error.message.includes(absent));
}));

test('3f2bcdb1: local deployment preserves explicit GPU IDs and rejects invalid selections instead of moving them to GPU zero',()=>checkGenerated(({index,integer,pick})=>{
 const config={target:'local',projectId:'fixture-'+index,targetId:'environment',maxSeconds:60,directoryName:'fixture',
  resources:{cpus:integer(1,16),gpus:1,memory_mb:4096}};
 const gpu=integer(0,64),invalid=pick([-1-integer(0,20),gpu+0.5,String(gpu),null,Number.MAX_SAFE_INTEGER+1]);
 assert.equal(validDeployment({...config,gpu}).gpu,gpu);
 assert.equal(validDeployment(config).gpu,0);
 assert.throws(()=>validDeployment({...config,gpu:invalid}),/无效的部署资源：gpu/);
}));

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
  assert.deepEqual(observedRunRevision(String(revision)), {});
  assert.throws(()=>observedRunRevision(Number.MAX_SAFE_INTEGER+1),/cannot verify/);
}));

test('d01f8f8b: restoring an authoring draft uses its recorded worker root and port', () => checkGenerated(({integer, string, index}) => {
  const recorded = {distribution:`Saved-${index}`, root:`/work/${string(letters)}`, port:integer(1024, 65534)};
  const globalSettings = {distribution:'Other', workerRoot:'/other', workerPort:9972, theme:'dark'};
  const task = {id:`task-${index}`, workflowVersion:2, authoring:{projectId:'project', workerBinding:recorded}};
  const worker = {identity:{distribution:recorded.distribution, root:recorded.root}, connectionTarget:{port:recorded.port}, connection:{health:{root:recorded.root}}};
  assert.deepEqual(taskWorkerSource(task), {source:'authoring', binding:recorded});
  assert.deepEqual(actualAuthoringWorker(worker), recorded);
  assert.deepEqual(taskWorkerSettings(task, globalSettings), {...globalSettings, distribution:recorded.distribution, workerRoot:recorded.root, workerPort:recorded.port});
  assert.doesNotThrow(() => assertTaskWorker(task, worker));
  assert.throws(() => assertTaskWorker(task, {...worker, connectionTarget:{port:recorded.port+1}}), /当前作业服务与此流程来源不同/);
  assert.throws(() => assertTaskWorker({...task, authoring:{workerBinding:{...recorded, port:1023}}}, worker), /当前作业服务与此流程来源不同/);
}));

test('0a881115: any selected OPES alias keeps local private-bias review outside its supported mode', () => checkGenerated(({pick}) => {
  const engine = pick(['bias.validate','gpumd.sampling']);
  const options = ['mode', ...engineContracts.engines[engine].aliases.mode];
  const source = pick(options);
  const baseline = {mode:'metad'};
  const applied = setParameter({}, source, 'opes');
  assert.equal(localReviewUnsupportedCode(engine, applied), 'LOCAL_REVIEW_UNSUPPORTED_OPES');
  assert.equal(localReviewUnsupportedCode(engine, baseline, 'opes'), 'LOCAL_REVIEW_UNSUPPORTED_OPES');
  assert.equal(localReviewUnsupportedCode(engine, baseline), null);
  if (source!=='mode') assert.equal(localReviewUnsupportedCode(engine, {...applied,...baseline}), 'LOCAL_REVIEW_PARAMETER_CONFLICT');
}));

test('c59b63b2: draft workspaces cannot stand in for authorized compute projects', () => checkGenerated(({pick, integer, string, index}) => {
  const target = pick(['local','cluster']), engine = pick(['pydyn.md','gpumd.md','nep.train']);
  const config = {target, targetId:`target-${index}`, gpu:integer(0, 6), maxSeconds:integer(1, 900)};
  const authorization = {engines:[engine], clusters:[config.targetId], environments:[config.targetId], gpus:[config.gpu],max_seconds:config.maxSeconds};
  const draft = {id:`draft-${string(letters)}`,authoring_only:true,policy:authorization};
  const accepted = {id:`accepted-${index}`,policy:authorization};
  const explicitlyChosen = {id:`chosen-${index}`,policy:{...authorization,engines:[]}};
  assert.equal(deploymentProjectIssue(draft,config,engine).code,'compute-project-required');
  assert.equal(deploymentProjectIssue(accepted,config,engine),null);
  assert.equal(deploymentProjectId([draft,accepted,explicitlyChosen],draft.id,config,engine),accepted.id);
  assert.equal(deploymentProjectId([draft,accepted,explicitlyChosen],explicitlyChosen.id,config,engine),explicitlyChosen.id);
  assert.equal(deploymentProjectId([draft,accepted,{...accepted,id:'also-authorized'}],draft.id,config,engine),'');
}));
