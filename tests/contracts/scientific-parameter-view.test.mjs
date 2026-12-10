import assert from 'node:assert/strict';
import test from 'node:test';
import {applyScientificEdit, projectScientificParameters, scientificFieldDisplay} from '../../contracts/workflows/scientific-parameter-view.mjs';
import {engineFieldDisplay} from '../../contracts/workflows/engine-field-display.mjs';
import {setParameter} from '../../contracts/workflows/task-fields.mjs';

const rows = (view, section) => view.sections.find(item => item.id === section)?.rows ?? [];
const row = (view, section, id, stage) => rows(view, section).find(item => item.id === id && (stage === undefined || item.stage === stage));
const field = (key, extras) => ({key, label: key, type: 'number', required: false, ...extras});
const projectNep = (sourceText, extras) => projectScientificParameters({engine: 'nep.train', sourceName: 'nep.in', sourceText, sourceComplete: true, ...extras});

const nep = '# public NEP fixture\r\ntype 2 8 14 # O, Si\r\n  cutoff  4 3 77\t# untouched note\r\nbasis_size 3  3\r\nneuron 8\r\nlambda_e  2e0\r\nlambda_f 0  # explicit\r\nbatch 6\r\ngeneration 100\r\n';
const datasets = [
  {name: 'train.xyz', path: '/fixture/copper-training.xyz'},
  {name: 'test.xyz', path: '/fixture/validation.xyz'},
  {name: 'holdout.xyz', path: '/fixture/heldout.xyz', role: 'evaluation'},
];

test('file-only NEP preserves complete rows, species spelling/order and actual dataset roles', () => {
  const view = projectNep(nep, {inputs: datasets, sourcePath: '/fixture/nep.in'});
  assert.deepEqual(rows(view, 'model').map(item => item.id), ['elements', 'cutoff', 'basis', 'neuron']);
  const elements = row(view, 'model', 'elements');
  assert.deepEqual(elements.value, ['O', 'Si']);
  assert.deepEqual(elements.source, {kind: 'native', name: 'nep.in', path: '/fixture/nep.in', line: 2});
  assert.equal(elements.raw, undefined);
  assert.equal(row(view, 'model', 'cutoff').raw, '  cutoff  4 3 77\t# untouched note');
  assert.equal(row(view, 'model', 'basis').command, 'basis_size');
  assert.equal(row(view, 'model', 'basis').raw, 'basis_size 3  3');
  assert.equal(row(view, 'model', 'neuron').raw, 'neuron 8');
  assert.equal(row(view, 'train', 'batch').raw, 'batch 6');
  assert.equal(row(view, 'train', 'generation').raw, 'generation 100');
  assert.equal(row(view, 'train', 'training-index').value, '/fixture/copper-training.xyz');
  assert.equal(row(view, 'train', 'training-index').role, 'training');
  assert.equal(row(view, 'train', 'monitoring-index').source.path, '/fixture/validation.xyz');
  assert.equal(row(view, 'train', 'monitoring-index').advanced, true);
  const evaluation = projectScientificParameters({engine: 'nep.eval', sourceText: 'prediction 1', inputs: [
    {name: 'train.xyz', path: '/fixture/heldout.xyz'}, {name: 'nep.txt', path: '/fixture/nep.txt'},
  ]});
  assert.equal(row(evaluation, 'eval', 'evaluation-index').value, '/fixture/heldout.xyz');
  assert.equal(row(evaluation, 'eval', 'evaluation-index').role, 'evaluation');
  assert.equal(row(evaluation, 'train', 'training-index'), undefined);
  assert.equal(row(projectNep('prediction 1\ntype 1 Cu', {inputs: datasets}), 'train', 'training-index').status, 'unknown');
  assert.equal(row(projectNep(nep, {inputs: [...datasets, {role: 'training', path: '/fixture/another.xyz'}]}), 'train', 'training-index').status, 'unknown');
  assert.equal(row(projectNep(nep, {inputs: [{...datasets[0], role: 'evaluation'}]}), 'train', 'training-index').status, 'unknown');
});

test('NEP element count, chemical case and 1..118 are checked locally, without promoting n_max to basis', () => {
  assert.deepEqual(row(projectNep('type 4 1 O 118 Cu'), 'model', 'elements').value, ['H', 'O', 'Og', 'Cu']);
  for (const type of ['type 3 1 8', 'type 2 0 O', 'type 2 119 O', 'type 2 Si XX', 'type 2 si O', 'type 1 Cu\ntype 1 H']) {
    const view = projectNep(type + '\ncutoff 4 3\nn_max 3 3');
    assert.equal(row(view, 'model', 'elements').status, 'unknown', type);
    assert.equal(row(view, 'model', 'elements').value, undefined);
    assert.equal(row(view, 'model', 'cutoff').status, 'known');
    assert.equal(row(view, 'model', 'basis'), undefined);
    assert(view.nativeDetails.some(item => item.command === 'n_max' && item.raw === 'n_max 3 3'));
  }
  const [, silicon] = row(projectNep(nep), 'model', 'elements').slots;
  assert.equal(applyScientificEdit(nep, silicon.binding, 'C'), nep.replace('8 14', '8 6'));
  const symbolic = nep.replace('8 14', 'O Si');
  assert.equal(applyScientificEdit(symbolic, row(projectNep(symbolic), 'model', 'elements').slots[1].binding, 6), symbolic.replace('O Si #', 'O C #'));
  const cutoff = row(projectNep(nep), 'model', 'cutoff');
  assert.equal(applyScientificEdit(nep, cutoff.slots[1].binding, 4.25), nep.replace('4 3 77', '4 4.25 77'));
});

test('NEP combined weights preserve omission and only edit the selected slot', () => {
  const view = projectNep(nep);
  const [e, f, v] = row(view, 'train', 'loss-weights').slots;
  assert.deepEqual([e, f, v].map(slot => [slot.id, slot.value, slot.status]), [['energy', 2, 'known'], ['force', 0, 'known'], ['virial', 0, 'omitted']]);
  assert.equal(applyScientificEdit(nep, e.binding, 2), nep);
  assert.equal(applyScientificEdit(nep, f.binding, 0.55), nep.replace('lambda_f 0', 'lambda_f 0.55'));
  const after = applyScientificEdit(nep, v.binding, 0);
  assert.equal(after, nep + 'lambda_v 0\r\n');
  assert.equal(row(projectNep(after), 'train', 'loss-weights').slots[2].status, 'known');
  assert.throws(() => applyScientificEdit(after, v.binding, 0.2), {code: 'scientific_edit_conflict'});
  assert.throws(() => applyScientificEdit(nep.replace('generation 100', 'generation 200'), v.binding, 1), {code: 'scientific_edit_conflict'});
  assert.throws(() => applyScientificEdit(nep.replace('2e0', '2e1'), e.binding, 1), {code: 'scientific_edit_conflict'});
  assert.throws(() => applyScientificEdit(nep.replace('generation 100', 'generation 200'), e.binding, 1), {code: 'scientific_edit_conflict'});
  assert.throws(() => applyScientificEdit(nep, e.binding, '1\nlambda_v 0'), {code: 'scientific_edit_invalid_value'});
  const noEol = 'type 1 Cu\r\n# final comment';
  assert.equal(applyScientificEdit(noEol, row(projectNep(noEol), 'train', 'loss-weights').slots[2].binding, 0.2), noEol + '\r\nlambda_v 0.2');
  const partial = projectNep(nep, {sourceComplete: false});
  assert.deepEqual(row(partial, 'train', 'loss-weights').slots.map(slot => slot.status), ['known', 'known', 'unknown']);
  const unread = projectNep(undefined);
  assert(row(unread, 'train', 'loss-weights').slots.every(slot => slot.status === 'unknown' && slot.value === undefined));
  const malformed = projectNep(nep.replace('lambda_e  2e0', 'lambda_e bad\nlambda_v 1 2'));
  assert.deepEqual(row(malformed, 'train', 'loss-weights').slots.map(slot => slot.status), ['unknown', 'known', 'unknown']);
  assert.throws(() => applyScientificEdit(nep, row(projectNep(nep, {readOnly: true}), 'train', 'loss-weights').slots[0].binding, 3), {code: 'scientific_edit_readonly'});
});

const md = [
  'potential first.txt', 'potential second.txt 1', 'multiple_potentials sum', 'velocity 280 seed 123', 'ensemble nve',
  'time_step 0.5 0.02 # displacement bound', 'dump_thermo 2', 'dump_restart 11',
  'dump_xyz -1 0 8 nve.xyz force', 'dump_exyz 6 0 1 0 1', 'run 100',
  'ensemble nvt_mttk temp 300 350 tperiod 100', 'time_step 1', 'dump_thermo 2', 'run 250',
  'ensemble npt_mttk temp 350 375 x 1 2 y -3 4 z 5 6 xy -1 -2 tperiod 100 pperiod 250',
  'dump_xyz -1 0 10 first-npt.xyz', 'dump_xyz -1 0 20 second-npt.xyz', 'dump_exyz 40 1', 'run 500',
].join('\r\n') + '\r\n';
const projectMd = (sourceText, extras) => projectScientificParameters({engine: 'gpumd.md', sourceName: 'run.in', sourceText, sourceComplete: true, ...extras});

test('GPUMD multiple stages preserve exact names, initialization roles, time-step conditions and separate trajectory grammars', () => {
  const view = projectMd(md);
  assert.deepEqual(view.stages.map(stage => [stage.id, stage.source.line]), [[1, 11], [2, 15], [3, 20]]);
  assert.deepEqual(rows(view, 'stat').filter(item => item.id === 'ensemble').map(item => item.value), ['nve', 'nvt_mttk', 'npt_mttk']);
  assert.equal(row(view, 'stat', 'temperature', 1).status, 'not-applicable');
  assert.equal(row(view, 'stat', 'pressure', 1).status, 'not-applicable');
  assert.equal(row(view, 'stat', 'velocity-initialization', 1).value, 280);
  assert.equal(row(view, 'stat', 'velocity-initialization', 1).condition, 'only-if-no-input-velocities');
  assert.equal(row(view, 'stat', 'pressure', 2).status, 'not-applicable');
  assert.deepEqual(row(view, 'stat', 'temperature', 2).value, [300, 350]);
  assert.equal(row(view, 'stat', 'temperature', 3).unit, 'K');
  assert.equal(row(view, 'stat', 'pperiod', 3).advanced, true);
  // Release-pin ensemble_mttk.cu:171–233 defines each named stress pair.
  const pressure = row(view, 'stat', 'pressure', 3);
  assert.equal(pressure.status, 'known');
  assert.equal(pressure.source.line, 16);
  assert.deepEqual(pressure.slots.map(slot => [slot.axis, slot.id, slot.value, slot.unit]), [
    ['x', 'x-start', 1, 'GPa'], ['x', 'x-end', 2, 'GPa'], ['y', 'y-start', -3, 'GPa'], ['y', 'y-end', 4, 'GPa'],
    ['z', 'z-start', 5, 'GPa'], ['z', 'z-end', 6, 'GPa'], ['xy', 'xy-start', -1, 'GPa'], ['xy', 'xy-end', -2, 'GPa'],
  ]);
  assert.equal(applyScientificEdit(md, pressure.slots[3].binding, 8), md.replace('y -3 4', 'y -3 8'));
  const dt = row(view, 'simul', 'time-step', 1);
  assert.deepEqual([dt.value, dt.unit, dt.condition, dt.slots[0].value, dt.slots[0].unit], [0.5, 'fs', 'maximum-displacement', 0.02, 'Å']);
  assert.equal(row(view, 'simul', 'time-step', 2).value, 1);
  assert.equal(row(view, 'simul', 'time-step', 3).source.line, 13);
  assert.deepEqual(row(view, 'simul', 'time-step', 3).binding.affectedStages, [2, 3]);
  assert.deepEqual(rows(view, 'simul').filter(item => item.id === 'potential' && item.stage === 1).map(item => [item.value, item.mode]), [['first.txt', 'sum'], ['second.txt', 'sum']]);
  assert.deepEqual(rows(view, 'simul').filter(item => item.id === 'run-steps').map(item => item.value), [100, 250, 500]);
  assert(view.nativeDetails.some(item => item.command === 'dump_restart' && item.source.line === 8));
  assert(view.nativeDetails.some(item => item.command === 'dump_thermo' && item.source.line === 14));
  const trajectories = rows(view, 'simul').filter(item => item.id === 'trajectory');
  assert.deepEqual(trajectories.map(item => [item.stage, item.status, item.value, item.product, item.source.operand]), [
    [1, 'known', 8, 'nve.xyz', 3], [1, 'known', 6, 'dump.<integrated-step>.xyz', 1], [2, 'not-configured', undefined, undefined, undefined],
    [3, 'known', 10, 'first-npt.xyz', 3], [3, 'known', 20, 'second-npt.xyz', 3], [3, 'known', 40, 'dump.xyz', 1],
  ]);
  assert.equal(applyScientificEdit(md, trajectories[0].binding, 16), md.replace('-1 0 8 nve.xyz', '-1 0 16 nve.xyz'));
  assert.equal(applyScientificEdit(md, trajectories[1].binding, 9), md.replace('dump_exyz 6', 'dump_exyz 9'));
});

test('GPUMD pin: unread, malformed or unsupported is not absence, and enabled directives have individual sources', () => {
  const bad = projectMd('ensemble npt_mttk temp 300 320 iso P 4 pperiod 250\ndump_xyz 20 upstream.xyz\nrun 50');
  assert.deepEqual(row(bad, 'stat', 'temperature').value, [300, 320]);
  assert.equal(row(bad, 'stat', 'pressure').status, 'unknown');
  assert.equal(row(bad, 'simul', 'trajectory').status, 'unknown');
  assert.equal(row(bad, 'simul', 'run-steps').value, 50);
  assert.equal(row(projectMd(undefined), 'simul', 'trajectory').status, 'unknown');
  assert.equal(row(projectMd('run 50', {sourceComplete: false}), 'simul', 'trajectory').status, 'unknown');
  assert.equal(row(projectMd('dump_trajectory 10\nrun 50'), 'simul', 'trajectory').status, 'unknown');
  assert.equal(row(projectMd('OPES bias.pt GAScfg.yaml\nrun 50'), 'module', 'module').status, 'unknown');
  assert.equal(row(projectMd(undefined, {inputs: [{name: 'bias.pt'}]}), 'module', 'module').status, 'unknown');
  assert.equal(row(projectMd('ensemble nve\nrun 50', {inputs: [{name: 'bias.pt'}]}), 'module', 'module').status, 'not-configured');
  const componentSource = {kind: 'native', path: '/fixture/run.in', line: 1};
  const modules = projectMd('GASMD cv.pt GAScfg.yaml\nOPES bias.pt OPEScfg.yaml\nrun 50\nrun 75', {
    engine: 'gpumd.sampling', sourcePath: componentSource.path,
    components: [{command: 'GASMD', model: 'cv.pt', config: 'GAScfg.yaml', mode: 'cvonly', source: componentSource}],
  });
  assert.deepEqual(rows(modules, 'module').map(item => [item.stage, item.value, item.status, item.appliesBias, item.source.line]), [
    [1, 'GASMD', 'configured', false, 1], [1, 'OPES', 'configured', true, 2], [2, 'GASMD', 'configured', false, 1], [2, 'OPES', 'configured', true, 2],
  ]);
  assert.deepEqual(rows(modules, 'module')[0].sources, [componentSource]);
  assert.deepEqual(rows(modules, 'module')[1].slots.map(item => item.value), ['bias.pt', 'OPEScfg.yaml']);
  assert.equal(projectMd(md, {sourceRevision: 'other-fork'}).supported, false);
});

test('structured drafts use their actual fields after exact node scoping; native file authority is not guessed', () => {
  const options = {engine: 'gpumd.md', node: {parameter_field: 'calls.md'}, fields: [
    field('calls.md.ensemble', {type: 'text'}), field('calls.md.time_step_fs'), field('calls.md.temperature'),
    field('calls.md.steps'), field('calls.other.steps'), field('calls.md.seed'),
  ], parameters: {calls: {md: {ensemble: 'nvt_mttk', temperature: 330, steps: 41, time_step_fs: 1, seed: 4}, other: {steps: 77}}}};
  const before = structuredClone(options), view = projectScientificParameters(options);
  assert.equal(row(view, 'stat', 'temperature').value, 330);
  assert.equal(row(view, 'stat', 'temperature').unit, 'K');
  const timeStep = row(view, 'simul', 'time-step');
  assert.equal(timeStep.binding.key, 'calls.md.time_step_fs');
  assert.equal(timeStep.source.key, timeStep.field.key);
  const edited = setParameter(options.parameters, timeStep.binding.key, 2);
  assert.equal(row(projectScientificParameters({...options, parameters: edited}), 'simul', 'time-step').value, 2);
  assert.equal(edited.calls.other.steps, 77);
  assert.deepEqual(options, before);
  assert.equal(view.details.find(item => item.field.key === 'calls.md.seed').display.advanced, true);
  assert.equal(view.details.find(item => item.field.key === 'calls.other.steps').display, undefined);
  const notRead = projectScientificParameters({...options, sourcePath: '/fixture/run.in'});
  assert.equal(row(notRead, 'simul', 'time-step').status, 'unknown');
  assert.equal(row(notRead, 'simul', 'time-step').source.path, '/fixture/run.in');
  const file = {...options, sourceText: 'time_step 0.5\nensemble nve\nrun 20', sourceComplete: true};
  const noMirror = projectScientificParameters({...file, parameters: {}});
  assert.equal(row(noMirror, 'simul', 'time-step').binding.kind, 'native');
  // The production roadmap consumer rejects a declared, divergent timestep.
  assert.equal(row(projectScientificParameters(file), 'simul', 'time-step').status, 'unknown');
  const explicit = projectScientificParameters({...file, fieldBindings: {'time-step': 'calls.md.time_step_fs'}});
  assert.deepEqual([row(explicit, 'simul', 'time-step').status, row(explicit, 'simul', 'time-step').binding], ['unknown', undefined]);
  assert.throws(() => applyScientificEdit(file.sourceText, row(explicit, 'simul', 'time-step').binding, 3), {code: 'scientific_edit_readonly'});
  const multiStage = projectScientificParameters({...file, sourceText: md, fieldBindings: {'2:time-step': 'calls.md.time_step_fs'}});
  assert.equal(row(multiStage, 'simul', 'time-step', 1).binding.kind, 'native');
  assert.deepEqual([row(multiStage, 'simul', 'time-step', 2).value, row(multiStage, 'simul', 'time-step', 2).source.line], [1, 13]);
  assert.equal(row(multiStage, 'simul', 'time-step', 2).binding, undefined);
  assert.equal(row(multiStage, 'simul', 'time-step', 3).binding, undefined); // Same original operand; no one-sided write.

  const training = {config: {type: [2, 29, 'O'], basis_size: [3, 4], lambda_e: 2, lambda_f: 0, generation: 10}, train_file: '/fixture/train.xyz'};
  const structuredNep = projectScientificParameters({engine: 'nep.train', node: {parameter_field: 'node-a'}, parameters: {'node-a': {training}},
    fields: ['config.type', 'config.basis_size', 'train_file', 'config.lambda_e', 'config.lambda_f', 'config.generation'].map(key => field('node-a.training.' + key)),
  });
  assert.deepEqual(row(structuredNep, 'model', 'elements').value, ['Cu', 'O']);
  assert.deepEqual(row(structuredNep, 'model', 'basis').value, [3, 4]);
  assert.equal(row(structuredNep, 'train', 'generation').binding.key, 'node-a.training.config.generation');
  assert.equal(row(structuredNep, 'train', 'training-index').binding.key, 'node-a.training.train_file');
  assert.deepEqual(row(structuredNep, 'train', 'loss-weights').slots.map(slot => [slot.status, slot.value, slot.binding?.key]), [
    ['known', 2, 'node-a.training.config.lambda_e'], ['known', 0, 'node-a.training.config.lambda_f'], ['unknown', undefined, undefined],
  ]);
});

test('PyDyn does not run or guess Python, uses units from actual fields or audited static declarations', () => {
  const source = {kind: 'native', name: 'run.py', path: '/fixture/run.py', line: 4};
  const options = {engine: 'pydyn.md', sourcePath: source.path,
    sourceText: "raise Exception('must never execute')\nsim = make_dynamics()\n\nsim.run(200)\n", sourceComplete: true};
  const unread = projectScientificParameters(options);
  assert.equal(row(unread, 'simul', 'time-step').status, 'unknown');
  assert.equal(row(unread, 'simul', 'time-step').source.path, source.path);
  assert.equal(row(unread, 'module', 'module').status, 'unknown');
  const actual = projectScientificParameters({...options, fields: [field('dt_ps')], parameters: {dt_ps: 0.001},
    staticParameters: [{id: 'run-steps', value: 200, unit: 'step', source}, {id: 'pressure', value: 100, source: {...source, line: 2}}],
    components: [{enabled: true, name: 'CV observer', mode: 'cvonly', source: {...source, line: 2}}],
  });
  assert.deepEqual([row(actual, 'simul', 'time-step').value, row(actual, 'simul', 'time-step').unit], [0.001, 'ps']);
  assert.equal(row(actual, 'simul', 'run-steps').binding, undefined);
  assert.equal(row(actual, 'simul', 'run-steps').source.line, 4);
  assert.equal(row(actual, 'stat', 'pressure').status, 'unknown');
  assert.equal(row(actual, 'module', 'module').appliesBias, false);
  const staticDt = projectScientificParameters({...options, sourceText: options.sourceText.replace('make_dynamics()', 'make_dynamics(dt=0.05)'),
    staticParameters: [{id: 'time-step', value: 0.05, unit: 'ps', source: {...source, line: 2}}]});
  assert.equal(row(staticDt, 'simul', 'time-step').unit, 'ps');
  const explicitUnit = projectScientificParameters({engine: 'pydyn.md', fields: [field('dt', {unit: 'fs'})], parameters: {dt: 1}});
  assert.equal(row(explicitUnit, 'simul', 'time-step').unit, 'fs');
  const unlabelled = projectScientificParameters({engine: 'pydyn.md', fields: [field('custom')], parameters: {custom: 1}, fieldBindings: {'time-step': 'custom'}});
  assert.equal(row(unlabelled, 'simul', 'time-step').status, 'unknown');
});

test('exact provider display overrides task hints but never lends its metadata or a first-party fallback to another binding', () => {
  const toolFunction = {package_id: 'example', package_version: 'a'.repeat(64), function_id: 'simulate'};
  const hint = {priority: 20, advanced: false}, provided = {priority: 90, advanced: true};
  const options = {engine: 'gpumd.md', toolFunction, fields: [field('steps', {display: hint}), field('temperature_K')],
    provider: {binding: toolFunction, fields: [{key: 'steps', display: provided}, {key: 'not-authored', display: provided}]},
    parameters: {steps: 40, temperature_K: 320}, sourceText: 'time_step 0.5\nrun 40', sourceComplete: true};
  const exact = projectScientificParameters(options);
  assert.equal(exact.supported, false);
  assert.deepEqual(exact.sections, []);
  assert.deepEqual(exact.details.map(item => [item.field.key, item.display]), [['steps', provided], ['temperature_K', undefined]]);
  for (const mismatch of [{package_id: 'different'}, {package_version: 'b'.repeat(64)}, {function_id: 'other'}]) {
    assert.deepEqual(projectScientificParameters({...options, toolFunction: {...toolFunction, ...mismatch}}).details[0].display, hint);
  }
  assert.equal(scientificFieldDisplay('gpumd.md', 'steps', {toolFunction}), undefined);
  const verifiedAdapter = {binding: toolFunction, engine: 'gpumd.md', sourceRevision: 'bd719b98f1608e25477c63238c1f42d9a63d3bd1'};
  const firstParty = projectScientificParameters({...options, verifiedAdapter, fieldBindings: {'run-steps': 'steps'}});
  assert.equal(firstParty.supported, true);
  assert.equal(row(firstParty, 'simul', 'run-steps').advanced, true); // Exact provider beats task hint and first-party fallback.
  assert.equal(firstParty.details[1].display.advanced, false); // Missing declaration may use the verified adapter rule.
  const nativeFirstParty = row(projectScientificParameters({...options, verifiedAdapter}), 'simul', 'run-steps');
  assert.equal(nativeFirstParty.advanced, true);
  assert.equal(nativeFirstParty.binding.kind, 'native');
  assert.equal(projectScientificParameters({...options, verifiedAdapter, toolFunction: {...toolFunction, function_id: 'other'}}).supported, false);
  assert.equal(engineFieldDisplay('gpumd.md', 'time_step_fs').advanced, false);
  assert.equal(engineFieldDisplay('gpumd.md', 'time_step_fs', {sourceRevision: 'upstream'}), undefined);
  assert.equal(engineFieldDisplay('gpumd.md', 'seed').advanced, true);
  assert.equal(engineFieldDisplay('third-party', 'steps'), undefined);
});
