import assert from 'node:assert/strict';
import test from 'node:test';
import {applyScientificEdit, projectScientificParameters as project} from '../../contracts/workflows/scientific-parameter-view.mjs';

const rows = (view, section, id) => view.sections.find(item => item.id === section)?.rows.filter(item => item.id === id) ?? [];
const row = (view, section, id, stage) => rows(view, section, id).find(item => stage == null || item.stage === stage);
const field = (key, extra) => ({key, label: key, type: 'number', required: false, ...extra});
const gpumd = (sourceText, options) => project({engine: 'gpumd.md', sourceName: 'run.in', sourcePath: '/A/run.in', sourceText, sourceComplete: true, ...options});
const sampling = (sourceText, options) => gpumd(sourceText, {engine: 'gpumd.sampling', ...options});

// Synthetic text and binding receipts only. These are not execution or scientific-validation fixtures.
test('NEP control provenance uses exact mounted identity, not a shared basename', () => {
  const sourceText = 'type 1 O\r\ngeneration 40\r\n';
  const options = {engine: 'nep.train', sourceText, sourceComplete: true, inputs: [
    {name: 'nep.in', path: '/A/nep.in', source: {kind: 'input', resourceId: 'control-a', port: 'control'}},
    {name: 'train.xyz', path: '/A/training.xyz'},
  ]};
  for (const extra of [{sourceName: '/B/nep.in'}, {sourceName: '/B/nep.in', sourcePath: '/A/nep.in'}, {sourceName: 'nep.in', sourcePath: '/B/nep.in'}]) {
    const view = project({...options, ...extra});
    const elements = row(view, 'model', 'elements');
    assert.equal(view.sourceRead, false);
    assert.equal(view.sourceComplete, false);
    assert.equal(view.source.path, '/A/nep.in');
    assert.equal(elements.status, 'unknown');
    assert.equal(elements.value, undefined);
    assert.equal(elements.slots, undefined);
    assert.equal(row(view, 'train', 'training-index').sources[0].path, '/A/training.xyz');
  }
  for (const extra of [{sourceName: '/A/nep.in'}, {sourceName: 'nep.in', sourcePath: '/A/nep.in'}]) {
    const view = project({...options, ...extra});
    const [oxygen] = row(view, 'model', 'elements').slots;
    assert.deepEqual(oxygen.source, {kind: 'native', name: 'nep.in', path: '/A/nep.in', resourceId: 'control-a', port: 'control', line: 1, operand: 2});
    assert.equal(applyScientificEdit(sourceText, oxygen.binding, 'Si'), sourceText.replace('1 O', '1 Si'));
    assert.equal(row(view, 'train', 'training-index').value, '/A/training.xyz');
  }
  const input = {name: 'nep.in', path: '/A/renamed.in', source: {kind: 'input', port: 'control'}};
  assert.equal(project({...options, sourceName: '/A/renamed.in', inputs: [input]}).sourceRead, true);
  assert.equal(project({...options, sourceName: 'nep.in', sourcePath: '/A/nep.in', inputs: [options.inputs[0], options.inputs[0]]}).sourceRead, false);
});

test('GASMD mode requires same native identity, line and explicit evidence; stage annotations cannot give one line two modes', () => {
  const text = 'potential nep.txt\nGASMD cv.pt GAScfg.yaml\nensemble nve\nrun 12\nrun 9';
  const source = {kind: 'native', path: '/A/run.in', resourceId: 'run-a', port: 'control', line: 2};
  const cv = {command: 'GASMD', model: 'cv.pt', config: 'GAScfg.yaml', mode: 'cvonly', source};
  const inputs = [{name: 'run.in', path: '/A/run.in', source: {kind: 'input', resourceId: 'run-a', port: 'control'}}];
  const view = components => sampling(text, {inputs, components});
  for (const annotation of [
    {...cv, source: {...source, path: '/B/run.in'}},
    {...cv, source: {...source, resourceId: 'run-b'}},
    {...cv, source: {...source, port: 'other-control'}},
    {...cv, source: {...source, line: 3}},
    {...cv, source: {kind: 'input', name: 'GAScfg.yaml', path: '/B/GAScfg.yaml'}},
    {...cv, config: 'other.yaml'},
    {...cv, mode: undefined, appliesBias: false},
  ]) {
    const projected = view([annotation]);
    assert.deepEqual(rows(projected, 'module', 'module').map(item => [item.status, item.mode, item.appliesBias, item.source.line]),
      [['configured', undefined, undefined, 2], ['configured', undefined, undefined, 2]]);
    assert.equal(row(projected, 'simul', 'run-steps', 2).value, 9);
  }
  for (const annotation of [cv, {...cv, command: 'MetaD'}, {...cv, source: {kind: 'native', resourceId: 'run-a', line: 2}}]) {
    assert.deepEqual(rows(view([annotation]), 'module', 'module').map(item => [item.mode, item.appliesBias, item.sources[0]]),
      [['cvonly', false, annotation.source], ['cvonly', false, annotation.source]]);
  }
  const contradictory = view([{...cv, stage: 1}, {...cv, stage: 2, mode: 'metad', appliesBias: true}]);
  assert(rows(contradictory, 'module', 'module').every(item => item.status === 'configured' && item.mode === undefined && item.appliesBias === undefined));
  assert.equal(row(view([{...cv, mode: 'metad'}]), 'module', 'module').appliesBias, true);
});

test('GPUMD time-step mirrors locate both sources without masking or authorizing divergent writes', () => {
  const key = 'calls.md.time_step_fs';
  const options = {engine: 'gpumd.md', node: {parameter_field: 'calls.md'}, fields: [field(key)], fieldBindings: {'time-step': key}};
  const parameters = value => ({calls: {md: {time_step_fs: value}}});
  const text = 'time_step 0.5 0.02 # displacement limit\nensemble nve\nrun 12';
  for (const [value, expected] of [[0.5, 'known'], [1, 'unknown'], ['0.5', 'unknown']]) {
    const projected = gpumd(text, {...options, parameters: parameters(value)});
    const dt = row(projected, 'simul', 'time-step');
    assert.equal(dt.status, expected);
    assert.equal(dt.value, expected === 'known' ? 0.5 : undefined);
    assert.deepEqual([dt.source.path, dt.source.line, dt.source.operand, dt.sources[0].key], ['/A/run.in', 1, 1, key]);
    assert.equal(dt.binding, undefined);
    assert.equal(dt.slots[0].value, 0.02);
    assert.throws(() => applyScientificEdit(text, dt.binding, 3), {code: 'scientific_edit_readonly'});
    assert.equal(row(projected, 'simul', 'run-steps').value, 12);
  }
  const draft = project({...options, parameters: parameters(1)});
  assert.equal(row(draft, 'simul', 'time-step').binding.key, key);
  const unread = gpumd(undefined, {...options, parameters: parameters(1)});
  assert.equal(row(unread, 'simul', 'time-step').status, 'unknown');
  assert.equal(row(unread, 'simul', 'time-step').binding, undefined);
  const stagedText = text + '\ntime_step 1\nrun 9\ntime_step 2\nrun 5';
  const mirroredGraph = gpumd(stagedText, {...options, parameters: parameters(1)});
  assert.deepEqual(rows(mirroredGraph, 'simul', 'time-step').map(item => item.status), ['unknown', 'known', 'unknown']);
  const isolated = gpumd(stagedText, {...options, parameters: parameters(1), fieldBindings: {'2:time-step': key}});
  assert.deepEqual(rows(isolated, 'simul', 'time-step').map(item => [item.value, item.binding?.kind, item.sources?.[0].key]),
    [[0.5, 'native', undefined], [1, undefined, key], [2, 'native', undefined]]);
  assert.equal(applyScientificEdit(stagedText, row(isolated, 'simul', 'time-step', 3).binding, 2.5), stagedText.replace('time_step 2', 'time_step 2.5'));
});

test('NEP dataset roles follow reserved ports and the consumed prediction mode, never a same-directory guess', () => {
  const training = {name: 'train.xyz', path: '/A/train.xyz'};
  const monitoring = {name: 'test.xyz', path: '/A/test.xyz'};
  const held = {name: 'holdout.xyz', path: '/A/held.xyz', role: 'evaluation'};
  const model = {name: 'nep.txt', path: '/A/nep.txt'};
  const train = (sourceText, options) => project({engine: 'nep.train', sourceText, sourceComplete: true, ...options});
  const evalView = (sourceText, options) => project({engine: 'nep.eval', sourceText, sourceComplete: true, ...options});
  const options = {fields: [field('train_file', {type: 'file'})], parameters: {train_file: held.path}};
  const mislabelled = {...held, name: 'train.xyz'};
  const draftConflict = row(project({engine: 'nep.train', ...options, inputs: [mislabelled]}), 'train', 'training-index');
  assert.equal(draftConflict.status, 'unknown');
  assert.equal(draftConflict.binding, undefined);
  for (const inputs of [[mislabelled], [training, monitoring, held]]) {
    const projected = train('type 1 O\nprediction 0', {...options, inputs});
    const index = row(projected, 'train', 'training-index');
    assert.equal(index.status, 'unknown');
    assert.equal(index.reason, 'conflicting-input-role');
    assert.equal(index.binding, undefined);
    assert(index.sources.some(source => source.path === held.path));
    assert.deepEqual(row(projected, 'model', 'elements').value, ['O']);
  }
  const valid = train('type 1 O\nprediction 0', {inputs: [training, monitoring, held]});
  assert.deepEqual([row(valid, 'train', 'training-index').value, row(valid, 'train', 'monitoring-index').value], [training.path, monitoring.path]);
  const evaluationInputs = [{name: 'train.xyz', path: held.path, role: 'evaluation'}, monitoring, model];
  for (const mode of ['', 'prediction 0', 'prediction 01', 'prediction 1\nprediction 0']) {
    const projected = evalView('type 1 O\n' + mode, {inputs: evaluationInputs});
    assert.equal(row(projected, 'eval', 'evaluation-index').status, 'unknown');
    assert.equal(row(projected, 'model', 'potential').value, model.path);
  }
  const wrongRole = evalView('prediction 1', {inputs: [{...training, role: 'training'}, monitoring, model]});
  assert.equal(row(wrongRole, 'eval', 'evaluation-index').status, 'unknown');
  const prediction = evalView('type 1 O\nprediction 1 # native prediction', {inputs: evaluationInputs});
  assert.equal(row(prediction, 'eval', 'evaluation-index').value, held.path);
  assert.equal(row(prediction, 'train', 'training-index'), undefined);
});

test('GPUMD comments are token-start only; invalid literals do not fabricate paths or hide independent controls', () => {
  const gold = '\uFEFF# original\r\npotential nep.txt\t# source\r\nensemble nve  # constant energy\r\ndump_xyz -1 0 200 traj.xyz # output\r\ntime_step 1\r\nrun 12\r\n';
  const good = gpumd(gold);
  assert.equal(row(good, 'stat', 'ensemble').value, 'nve');
  assert.equal(row(good, 'stat', 'pressure').status, 'not-applicable');
  assert.equal(row(good, 'simul', 'potential').value, 'nep.txt');
  const trajectory = row(good, 'simul', 'trajectory');
  assert.equal(trajectory.product, 'traj.xyz');
  assert.equal(trajectory.sources[0].operand, 4);
  assert.equal(applyScientificEdit(gold, trajectory.binding, 100), gold.replace('200 traj', '100 traj'));
  for (const [original, replacement, section, id, line] of [
    ['nve  #', 'nve#suffix  #', 'stat', 'ensemble', 3],
    ['nep.txt\t#', 'nep.txt#suffix\t#', 'simul', 'potential', 2],
    ['nep.txt\t#', 'nep.txt unverified_option\t#', 'simul', 'potential', 2],
    ['traj.xyz #', 'traj.xyz#suffix #', 'simul', 'trajectory', 4],
    ['traj.xyz #', 'traj.xyz unverified_option #', 'simul', 'trajectory', 4],
  ]) {
    const projected = gpumd(gold.replace(original, replacement));
    const bad = row(projected, section, id);
    assert.deepEqual([bad.status, bad.value, bad.source.line, bad.binding, bad.product], ['unknown', undefined, line, undefined, undefined]);
    assert.equal(row(projected, 'simul', 'run-steps').value, 12);
    assert.equal(row(projected, 'simul', 'time-step').value, 1);
    if (id === 'ensemble') assert.equal(row(projected, 'stat', 'temperature').status, 'unknown');
  }
  const masked = gpumd(gold.replace('nve  #', 'nve#suffix  #'), {fields: [field('ensemble', {type: 'text'})],
    parameters: {ensemble: 'nve'}, fieldBindings: {ensemble: 'ensemble'}});
  assert.equal(row(masked, 'stat', 'ensemble').status, 'unknown');
  assert.equal(row(masked, 'stat', 'ensemble').binding, undefined);
  const unrecognizedRun = gpumd(gold.replace('run 12', 'run#suffix 12'));
  assert.equal(row(unrecognizedRun, 'simul', 'run-steps').source.line, 6);
  assert.equal(row(unrecognizedRun, 'simul', 'run-steps').status, 'unknown');
  assert.equal(unrecognizedRun.stages[0].status, 'pending');
  assert.equal(row(unrecognizedRun, 'simul', 'trajectory').value, 200);
  const nepText = '\uFEFFtype 1 O# retained compact NEP comment\r\nlambda_e 1 # note\r\n';
  const nep = project({engine: 'nep.train', sourceName: 'nep.in', sourceText: nepText, sourceComplete: true});
  assert.equal(applyScientificEdit(nepText, row(nep, 'model', 'elements').slots[0].binding, 'Si'), nepText.replace('O#', 'Si#'));
  assert.equal(applyScientificEdit(nepText, row(nep, 'train', 'loss-weights').slots[2].binding, 0), nepText + 'lambda_v 0\r\n');
});

test('pinned MTTK keeps independent clauses, exactly two hydrostatic operands and ordered named stress endpoints', () => {
  const script = (temp, pressure) => `ensemble npt_mttk ${temp} ${pressure} tperiod 100 pperiod 250\ntime_step 0.5\nrun 10\n`;
  // ensemble_mttk.cu:130–158,171–233,307–310 and ensemble_mttk.rst:23–39,54–94.
  for (const flag of ['aniso', 'tri']) {
    const text = script('temp 300 320', `${flag} -2 3`);
    const pressure = row(gpumd(text), 'stat', 'pressure');
    assert.deepEqual(pressure.slots.map(item => [item.axis, item.value, item.unit, item.source.operand]),
      [[flag, -2, 'GPa', 6], [flag, 3, 'GPa', 7]]);
    assert.equal(applyScientificEdit(text, pressure.slots[1].binding, 7), text.replace(`${flag} -2 3`, `${flag} -2 7`));
  }
  const axes = ['yz', 'x', 'xz', 'z', 'xy', 'y'];
  const named = script('temp 300 320', axes.map((axis, index) => `${axis} ${index} ${-index - 1}`).join(' '))
    .replace('pperiod 250', 'pperiod 250 # 文本原样').replaceAll('\n', '\r\n');
  const pNamed = row(gpumd(named), 'stat', 'pressure');
  assert.deepEqual(pNamed.slots.map(item => [item.axis, item.source.line, item.source.operand, item.value]),
    axes.flatMap((axis, index) => [[axis, 1, 6 + index * 3, index], [axis, 1, 7 + index * 3, -index - 1]]));
  const editedNamed = applyScientificEdit(named, pNamed.slots[9].binding, -9);
  assert.equal(editedNamed, named.replace('xy 4 -5', 'xy 4 -9'));
  assert.equal(row(gpumd(editedNamed), 'stat', 'pressure').slots[9].value, -9);
  for (const [temp, status, pressureOperand] of [['temp 300 320', 'known', 6], ['temp 300', 'unknown', 5], ['temp 300 invalid', 'unknown', 6]]) {
    const text = script(temp, 'iso 1 2'), view = gpumd(text);
    assert.equal(row(view, 'stat', 'temperature').status, status);
    const p = row(view, 'stat', 'pressure');
    assert.deepEqual([p.status, p.value, p.unit, p.source.line], ['known', [1, 2], 'GPa', 1]);
    assert.deepEqual(p.slots.map(item => [item.axis, item.source.operand, item.unit]), [['iso', pressureOperand, 'GPa'], ['iso', pressureOperand + 1, 'GPa']]);
    assert.equal(applyScientificEdit(text, p.slots[1].binding, 2.5), text.replace('iso 1 2', 'iso 1 2.5'));
    const period = row(view, 'stat', 'pperiod');
    assert.equal(period.value, 250);
    assert.throws(() => applyScientificEdit(text, period.binding, 199), {code: 'scientific_edit_invalid_value'});
    assert.equal(applyScientificEdit(text, period.binding, 280), text.replace('pperiod 250', 'pperiod 280'));
    assert.equal(row(view, 'simul', 'run-steps').value, 10);
  }
  for (const layout of ['iso 1 2 3 4 5 6', 'aniso 1 2 3 4 5 6', 'tri 1 2 3 4 5 6 7 8 9 10 11 12',
    'x 1 2 y 3', 'iso 1 2 x 3 4', 'iso 1 2 iso 3 4', 'x 1 2 x 3 4', 'tri 1 2 aniso 3 4', 'tensor 1 2']) {
    const view = gpumd(script('temp 300 320', layout));
    const p = row(view, 'stat', 'pressure');
    assert.deepEqual([p.status, p.source.line, p.value, p.slots, p.binding], ['unknown', 1, undefined, undefined, undefined], layout);
    assert.deepEqual(row(view, 'stat', 'temperature').value, [300, 320]);
    assert.equal(row(view, 'stat', 'pperiod').value, 250);
  }
  const dirtyEndpoint = gpumd(script('temp 300 320#suffix', 'iso 1 2'));
  assert.equal(row(dirtyEndpoint, 'stat', 'temperature').status, 'unknown');
  assert.deepEqual(row(dirtyEndpoint, 'stat', 'pressure').value, [1, 2]);
  const surplus = gpumd(script('temp 300 320 330 tensor 1 2', 'iso 1 2'));
  assert.equal(row(surplus, 'stat', 'temperature').status, 'unknown');
  const mixed = gpumd(script('temp 300 320', 'iso 1 2 x 3 4'));
  assert.deepEqual(row(mixed, 'stat', 'pressure').sources.map(source => source.operand), [5, 8]);
  const coupled = gpumd(script('temp 300 320', 'x 1 2 couple yz').replace('pperiod 250', 'pperiod 199'));
  assert.deepEqual(row(coupled, 'stat', 'pressure').value, [1, 2]);
  assert.equal(row(coupled, 'stat', 'couple').status, 'unknown');
  assert.match(row(coupled, 'stat', 'couple').raw, /couple yz/);
  assert.equal(row(coupled, 'stat', 'pperiod').status, 'unknown');
  const swallowedFlag = gpumd(script('couple temp 300 320', 'iso 1 2'));
  assert.equal(row(swallowedFlag, 'stat', 'temperature').status, 'unknown');
  assert.deepEqual(row(swallowedFlag, 'stat', 'pressure').value, [1, 2]);
  const staged = gpumd('ensemble nph_mttk iso 1 2\nrun 5\nensemble nvt_mttk temp 300 320\nrun 8\n' +
    'ensemble nvt_mttk temp 310 330 tri 0 1\nrun 9\nensemble nph_mttk temp 280 290 aniso 2 4\nrun 7');
  assert.equal(row(staged, 'stat', 'temperature', 1).status, 'not-applicable');
  assert.deepEqual(row(staged, 'stat', 'pressure', 1).value, [1, 2]);
  assert.equal(row(staged, 'stat', 'pressure', 2).status, 'not-applicable');
  assert.deepEqual(row(staged, 'stat', 'temperature', 2).value, [300, 320]);
  assert.equal(row(staged, 'stat', 'pressure', 3).status, 'unknown');
  assert.deepEqual(row(staged, 'stat', 'temperature', 3).value, [310, 330]);
  assert.equal(row(staged, 'stat', 'temperature', 4).status, 'unknown');
  assert.deepEqual(row(staged, 'stat', 'pressure', 4).value, [2, 4]);
});

test('sampling command completeness is independent of component enumeration; duplicate OPES stays locatable without claiming two biases', () => {
  const context = {components: [], componentsComplete: true};
  const run = 'ensemble nve\nrun 12';
  assert.equal(row(sampling(undefined, context), 'module', 'module').status, 'unknown');
  const separatelyBound = sampling(undefined, {...context, components: [{enabled: true, name: 'Observer',
    source: {kind: 'component', name: 'observer', key: 'pipeline-call', port: 'bias'}}]});
  assert.deepEqual(rows(separatelyBound, 'module', 'module').map(item => item.status), ['configured', 'unknown']);
  assert.equal(row(sampling(run, {...context, sourceComplete: false}), 'module', 'module').status, 'unknown');
  assert.equal(row(sampling(run, context), 'module', 'module').status, 'not-configured');
  const one = 'OPES first.pt first.yaml';
  const complete = row(sampling(one + '\n' + run, context), 'module', 'module');
  assert.deepEqual([complete.value, complete.status, complete.appliesBias, complete.source.line], ['OPES', 'configured', true, 1]);
  assert(complete.slots.every(slot => !slot.binding));
  for (const second of [one, 'OPES second.pt second.yaml']) {
    const duplicate = sampling(`${one}\n${second}\n${run}`, context);
    assert.deepEqual(rows(duplicate, 'module', 'module').map(item => [item.status, item.appliesBias, item.source.line]),
      [['unknown', undefined, 1], ['unknown', undefined, 2]]);
    assert.equal(row(duplicate, 'stat', 'ensemble').value, 'nve');
    assert.equal(row(duplicate, 'simul', 'run-steps').value, 12);
  }
});

test('PyDyn static claims need a real same-driver line and units; no Python is evaluated', () => {
  const source = {kind: 'native', name: 'run.py', path: '/A/run.py', line: 2};
  const options = {engine: 'pydyn.md', sourceName: 'run.py', sourcePath: source.path, sourceComplete: true,
    sourceText: 'raise RuntimeError("must not execute")\r\nsim.run(200)\r\nobserver = CVObserver()\r\n',
    fields: [field('dt_ps')], parameters: {dt_ps: 0.001}};
  const view = (anchor, extra, componentAnchor = anchor) => project({...options,
    staticParameters: [{id: 'run-steps', value: 200, unit: 'step', source: anchor}],
    components: [{enabled: true, name: 'Observer', mode: 'cvonly', source: componentAnchor}], ...extra});
  for (const invalid of [view({...source, line: 6}), view({...source, line: 4}), view({...source, path: '/B/run.py'}),
    view(source, {sourceComplete: false}), view(source, {sourceText: 'raise RuntimeError()\n  # removed statement\n'})]) {
    assert.equal(row(invalid, 'simul', 'run-steps').status, 'unknown');
    assert.equal(row(invalid, 'module', 'module').status, 'unknown');
    assert.deepEqual([row(invalid, 'simul', 'time-step').value, row(invalid, 'simul', 'time-step').unit], [0.001, 'ps']);
  }
  const valid = view(source, {}, {...source, line: 3});
  assert.deepEqual([row(valid, 'simul', 'run-steps').value, row(valid, 'simul', 'run-steps').source, row(valid, 'simul', 'run-steps').binding], [200, source, undefined]);
  assert.equal(row(valid, 'module', 'module').appliesBias, false);
  assert.equal(row(valid, 'module', 'module').source.line, 3);
  const pressure = unit => row(project({engine: 'pydyn.md', fields: [field('custom', unit ? {unit} : {})],
    parameters: {custom: 2}, fieldBindings: {pressure: 'custom'}}), 'stat', 'pressure');
  assert.deepEqual([pressure().status, pressure().unit, pressure().value, pressure().binding], ['unknown', undefined, undefined, undefined]);
  assert.deepEqual([pressure('MPa').status, pressure('MPa').unit, pressure('MPa').value], ['known', 'MPa', 2]);
  const declared = project({engine: 'pydyn.md', fields: [field('pressure_GPa')], parameters: {pressure_GPa: 2}});
  assert.equal(row(declared, 'stat', 'pressure').unit, 'GPa');
});

test('exact provider tier and priority apply to both native run stages without sharing values or field edits', () => {
  const binding = {package_id: 'exact-package', package_version: 'b'.repeat(64), function_id: 'simulate'};
  const display = {priority: 87, advanced: true}, hint = {priority: 20, advanced: false};
  const verifiedAdapter = {binding, engine: 'gpumd.md', sourceRevision: 'bd719b98f1608e25477c63238c1f42d9a63d3bd1'};
  const key = 'calls.md.custom_steps';
  const options = {toolFunction: binding, verifiedAdapter, node: {parameter_field: 'calls.md'},
    fields: [field(key, {display: hint}), field('calls.md.orphan'), field('calls.other.steps')],
    parameters: {calls: {md: {custom_steps: 99, orphan: 8}, other: {steps: 77}}},
    provider: {binding, fields: [{key, display}, {key: 'calls.other.steps', display}, {key: 'not-authored', display}]},
    fieldBindings: {'run-steps': key, '2:run-steps': 'calls.other.steps'}};
  const script = 'time_step 0.5\nensemble nve\nrun 40\nrun 20';
  const exact = gpumd(script, options);
  assert.deepEqual(rows(exact, 'simul', 'run-steps').map(item => [item.value, item.advanced, item.priority, item.binding.kind, item.source.line]),
    [[40, true, 87, 'native', 3], [20, true, 87, 'native', 4]]);
  const secondStageOnly = gpumd(script, {...options, fieldBindings: {'2:run-steps': key},
    parameters: {calls: {md: {custom_steps: 20}}}});
  assert.deepEqual(rows(secondStageOnly, 'simul', 'run-steps').map(item => [item.value, item.advanced, item.binding.kind, item.binding.key]),
    [[40, false, 'native', undefined], [20, true, 'field', key]]);
  assert.deepEqual(exact.details.map(item => item.field.key), [key, 'calls.md.orphan', 'calls.other.steps']);
  assert.equal(exact.details.find(item => item.field.key === 'calls.md.orphan').value, 8);
  const staleProvider = gpumd(script, {...options, provider: {...options.provider, binding: {...binding, function_id: 'other'}}});
  assert.deepEqual(rows(staleProvider, 'simul', 'run-steps').map(item => item.advanced), [false, false]);
  const external = gpumd(script, {...options, verifiedAdapter: undefined});
  assert.equal(external.supported, false);
  assert.deepEqual(external.sections, []);
  assert.deepEqual(external.details.map(item => [item.value, item.display]), [[99, display], [8, undefined], [77, display]]);
});
