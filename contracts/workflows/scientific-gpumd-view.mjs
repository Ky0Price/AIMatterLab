import {lineSource, nativeRow, nativeSlot, readOperand, sameNativeSource, unknown} from './scientific-native-text.mjs';

const absent = (id, context, complete) => complete ? {id, status: 'not-configured', source: context.source} : unknown(id, context.source);
const unverified = (id, context, line) => unknown(id, lineSource(context.source, line), {command: line.command, raw: line.raw, reason: 'unsupported-directive'});
const na = (id, source) => ({id, status: 'not-applicable', source});
const missingAt = (id, context, line) => unknown(id, lineSource(context.source, line), line && {raw: line.raw, command: line.command});
const group = (context, line, id, slots, extra = {}) => nativeRow(context, line, id, slots.map(slot => slot.value), {
  slots, status: slots.length && slots.every(slot => slot.status === 'known') ? 'known' : 'unknown', ...extra,
});
const word = token => readOperand(token?.raw, 'token');
const xyzProperties = new Set(['velocity', 'force', 'potential']);
const pair = (context, line, index, unit, prefix = '') => ['start', 'end'].map((id, i) => nativeSlot(context, line, index + i, prefix + id, 'number', unit));

// These are operand layouts for the shipped parser, not a generic nvt/npt prefix heuristic.
const positionalNvt = new Set(['nvt_ber', 'nvt_nhc', 'nvt_lan', 'nvt_bdp', 'nvt_csvr']);
const positionalNpt = new Set(['npt_ber', 'npt_scr']);
const hydrostatic = new Set(['iso', 'aniso', 'tri']);
const stressAxes = new Set(['x', 'y', 'z', 'xy', 'xz', 'yz']);
const mttkScalars = new Set(['tperiod', 'pperiod']);
const mttkFlags = new Set(['temp', 'couple', ...mttkScalars, ...hydrostatic, ...stressAxes]);
const mttkWidth = flag => flag === 'couple' || mttkScalars.has(flag) ? 1 : mttkFlags.has(flag) ? 2 : 0;
const badMarker = line => line.tokens.some(token => token.raw.includes('#'));

function mttkClauses(tokens) {
  const clauses = [];
  for (let i = 2; i < tokens.length;) {
    const flag = tokens[i++].raw;
    const start = i;
    const width = mttkWidth(flag);
    // `couple` always consumes one token, even when it spells a known flag.
    // This is a source span only, not an interpretation of its effective value.
    if (flag === 'couple' && i < tokens.length) i++;
    while (i < tokens.length && !mttkFlags.has(tokens[i].raw)) {
      // An unsupported keyword can follow a complete numeric clause. Separate
      // that raw suffix without blessing it or splitting surplus operands (e.g.
      // the extra numbers of an unsupported tensor layout) into new clauses.
      if (flag !== 'couple' && width && i - start === width &&
          /^[A-Za-z_][A-Za-z_0-9]*$/.test(tokens[i].raw) &&
          tokens.slice(start, i).every(token => readOperand(token.raw, 'number') !== undefined)) break;
      i++;
    }
    clauses.push({flag, start, end: i});
  }
  return clauses;
}

// Strict scalar mirror subset of the pinned source, not the recovering
// display above. Keep in sync with worker/tools/gpumd_controls.py.
export function gpumdThermostatOperands(words) {
  const [command, mode] = words;
  if (command !== 'ensemble') return;
  const real = word => readOperand(word, 'number');
  if (((positionalNvt.has(mode) && mode !== 'nvt_csvr' && words.length === 5) ||
      (positionalNpt.has(mode) && words.length === 8)) &&
      words.slice(2).every(word => real(word) !== undefined)) return [2, 3];
  if (mode !== 'nvt_mttk' && mode !== 'npt_mttk') return;
  let target, pressure = false;
  for (let i = 2; i < words.length;) {
    const flag = words[i++], width = mttkWidth(flag);
    const stress = hydrostatic.has(flag) || stressAxes.has(flag);
    if (!width || (flag === 'temp' && target) || i + width > words.length) return;
    const values = words.slice(i, i + width);
    if (flag === 'couple') {
      if (!['xyz', 'xy', 'xz', 'yz'].includes(values[0])) return;
    } else if (values.some(word => real(word) === undefined) || (flag === 'pperiod' && real(values[0]) < 200)) return;
    if (flag === 'temp') target = [i, i + 1];
    if (stress) pressure = true;
    i += width;
  }
  if (pressure === (mode === 'npt_mttk')) return target;
}

// Writable standalone operand subset. The display can recover more source
// locations than it can authorize; a malformed sibling clause does not grant
// permission to rewrite it or hide an independently located numeric clause.
export function gpumdOperandSyntax(words, index) {
  const [command, mode] = words;
  const real = word => readOperand(word, 'number') !== undefined;
  if (command === 'time_step' && index === 2 && words.length === 3 && readOperand(mode, 'positive-number') !== undefined) return 'positive-number';
  if (command === 'velocity' && index === 1 && (words.length === 2 || words.length === 4 &&
      words[2] === 'seed' && readOperand(words[3], 'integer') !== undefined)) return 'number';
  if (command === 'dump_xyz' && index === 3 && words.length >= 5 &&
      words.slice(1, 3).every(word => readOperand(word, 'integer') !== undefined) && readOperand(words[4], 'token') &&
      words.slice(5).every(word => xyzProperties.has(word))) return 'positive-integer';
  if (command === 'dump_exyz' && index === 1 && words.length >= 2 && words.length <= 6 && words.slice(2).every(word => /^[01]$/.test(word)))
    return 'positive-integer';
  if (command !== 'ensemble') return;
  if ((positionalNvt.has(mode) && mode !== 'nvt_csvr' && words.length === 5 || positionalNpt.has(mode) && words.length === 8) &&
      words.slice(2).every(real)) {
    if ([2, 3, 4].includes(index) || words.length === 8 && [5, 7].includes(index)) return 'number';
    return;
  }
  if (!['nvt_mttk', 'npt_mttk', 'nph_mttk'].includes(mode)) return;
  const clauses = mttkClauses(words.map(raw => ({raw})));
  const selected = clauses.find(({start, end}) => index >= start && index < end);
  if (!selected || clauses.some(clause => clause.start < selected.start && !mttkFlags.has(clause.flag))) return;
  const {flag, start, end} = selected;
  if (flag === 'couple' || end - start !== mttkWidth(flag) || !words.slice(start, end).every(real) ||
      clauses.filter(clause => clause.flag === flag).length !== 1) return;
  if ((flag === 'temp' || flag === 'tperiod') && mode === 'nph_mttk' || flag === 'pperiod' && mode === 'nvt_mttk') return;
  if (hydrostatic.has(flag) || stressAxes.has(flag)) {
    const stress = clauses.filter(({flag}) => hydrostatic.has(flag) || stressAxes.has(flag));
    if (mode === 'nvt_mttk' || clauses.some(({flag}) => !mttkFlags.has(flag)) ||
        new Set(stress.map(({flag}) => flag)).size !== stress.length || stress.length > 1 && stress.some(({flag}) => hydrostatic.has(flag)) ||
        stress.some(({start, end}) => end - start !== 2 || !words.slice(start, end).every(real))) return;
  }
  return flag === 'pperiod' ? 'mttk-pperiod' : 'number';
}

function ensembleRows(context, line) {
  if (line?.command !== 'ensemble') return ['ensemble', 'temperature', 'pressure'].map(id => missingAt(id, context, line));
  // Changing the ensemble name alone can change the grammar of all the operands.
  // Keep the raw directive locatable, rather than offering an unsafe single-token edit.
  const ensemble = nativeSlot({...context, writable: false}, line, 1, 'ensemble', 'token');
  const rows = [{...ensemble, command: 'ensemble', raw: line.raw}];
  const {value} = ensemble;
  if (value === 'nve' && line.tokens.length !== 2) rows[0] = missingAt('ensemble', context, line);
  const nvt = value === 'nvt_mttk' || positionalNvt.has(value);
  const npt = value === 'npt_mttk' || positionalNpt.has(value);
  const nph = value === 'nph_mttk';
  const source = lineSource(context.source, line);
  if (value === 'nve' && line.tokens.length === 2) return [...rows, na('temperature', source), na('pressure', source)];
  if (!nvt && !npt && !nph) return [...rows, missingAt('temperature', context, line), missingAt('pressure', context, line)];
  const temperature = indexes => group(context, line, 'temperature', indexes.flatMap(index => pair(context, line, index, 'K')),
    {unit: 'K', role: 'thermostat-target'});
  const periods = [];
  if (value === 'nvt_mttk' || value === 'npt_mttk' || nph) {
    const clauses = mttkClauses(line.tokens);
    const temps = clauses.filter(({flag}) => flag === 'temp');
    const pressure = clauses.filter(({flag}) => hydrostatic.has(flag) || stressAxes.has(flag));
    const unsupported = clauses.some(({flag}) => !mttkFlags.has(flag));
    for (const flag of mttkScalars) {
      const matches = clauses.filter(clause => clause.flag === flag);
      if (!matches.length) continue;
      const [{start, end}] = matches;
      const acceptable = matches.length === 1 && end - start === 1;
      const syntax = flag === 'pperiod' ? 'mttk-pperiod' : 'number';
      periods.push({...(acceptable ? nativeSlot(context, line, start, flag, syntax, 'step') :
        missingAt(flag, context, line)), advanced: true});
    }
    // The release parser's strcmp checks (ensemble_mttk.cu:159–170) do not
    // establish the conventional meaning of these spellings. Retain the raw line.
    if (clauses.some(({flag}) => flag === 'couple')) periods.push({...unverified('couple', context, line), advanced: true});
    const oneTemp = temps.length === 1 && temps[0].end - temps[0].start === 2;
    const thermostat = nph && !temps.length ? na('temperature', source) :
      !nph && oneTemp ? temperature([temps[0].start]) : missingAt('temperature', context, line);
    if (nvt) return [...rows, thermostat,
      pressure.length || unsupported ? missingAt('pressure', context, line) : na('pressure', source), ...periods];

    // Release-pin ensemble_mttk.cu:130–158,171–233,307–310: each flag
    // consumes exactly two GPa endpoints. iso/aniso/tri set the hydrostatic
    // target; tri's implicit zero shear is not a written operand. Named tensor
    // components are independent, so their input order needs no guessed axes.
    const flags = new Set(pressure.map(({flag}) => flag));
    // The parser mutates shared tensor entries in directive order. For an
    // overlap, keep the positions but do not promote a partly shadowed target.
    const overlaps = flags.size !== pressure.length || pressure.length > 1 && pressure.some(({flag}) => hydrostatic.has(flag));
    const valid = pressure.length > 0 && !overlaps && !unsupported && pressure.every(({start, end}) => end - start === 2 &&
      line.tokens.slice(start, end).every(token => readOperand(token.raw, 'number') !== undefined));
    const targets = valid ? group(context, line, 'pressure', pressure.flatMap(({flag, start}) =>
      pair(context, line, start, 'GPa', flag + '-').map(slot => ({...slot, axis: flag}))), {unit: 'GPa'}) :
      overlaps ? unknown('pressure', source, {command: line.command, raw: line.raw, reason: 'conflict',
        sources: pressure.map(({start}) => lineSource(context.source, line, start - 1))}) :
        unsupported ? unverified('pressure', context, line) : missingAt('pressure', context, line);
    return [...rows, thermostat, targets, ...periods];
  }
  rows.push(temperature([2]), {...nativeSlot(context, line, 4, 'tperiod', 'number', 'step'), advanced: true});
  if (!npt) return [...rows, na('pressure', source)];
  // A positional isotropic target does not require guessing a tensor order.
  // Do not assign grouped pressure components from the output column order.
  if (line.tokens.length !== 8 || badMarker(line)) return [...rows, unverified('pressure', context, line)];
  return [...rows, group(context, line, 'pressure', [{...nativeSlot(context, line, 5, 'iso', 'number', 'GPa'), axis: 'iso'}], {unit: 'GPa'}),
    {...nativeSlot(context, line, 7, 'pperiod', 'number', 'step'), advanced: true}];
}

function trajectory(context, line) {
  const isXyz = line.command === 'dump_xyz';
  const format = line.command;
  if (!isXyz && format !== 'dump_exyz') return unverified('trajectory', context, line);
  const valid = !badMarker(line) && (isXyz ? line.tokens.length >= 5 && readOperand(line.tokens[1].raw, 'integer') !== undefined &&
    readOperand(line.tokens[2].raw, 'integer') !== undefined && !!word(line.tokens[4]) && line.tokens.slice(5).every(token => xyzProperties.has(token.raw)) :
    line.tokens.length >= 2 && line.tokens.length <= 6 && line.tokens.slice(2).every(token => /^[01]$/.test(token.raw)));
  const cadence = valid ? nativeSlot(context, line, isXyz ? 3 : 1, 'trajectory', 'positive-integer', 'step/frame') : missingAt('trajectory', context, line);
  const product = cadence.status === 'known' ? (isXyz ? line.tokens[4].raw : line.tokens[5]?.raw === '1' ? 'dump.<integrated-step>.xyz' : 'dump.xyz') : undefined;
  const productSource = product && isXyz ? lineSource(context.source, line, 4) : undefined;
  return {...cadence, raw: line.raw, command: format, product, ...(productSource && {sources: [productSource]})};
}

const gasCommands = new Set(['GASMD', 'MetaD']);
const samplingCommands = new Set(['OPES', ...gasCommands]);
const gasModes = new Set(['cvonly', 'metad', 'wtmetad', 'static', 'bias']);

function nativeModule(context, line, components, duplicateOpes) {
  const {command, tokens} = line;
  const slots = tokens.slice(1).map((_, index) => nativeSlot({...context, writable: false}, line, index + 1,
    ['model', 'config', 'state'][index] ?? String(index + 1), 'token'));
  // A component annotates the original directive, not individual projected
  // copies of a line across stages. Check every annotation for disagreement.
  const evidence = components.filter(item => item.enabled !== false && (item.command === command ||
    gasCommands.has(command) && gasCommands.has(item.command)) &&
    sameNativeSource(context.source, item.source) && item.source.line === line.line &&
    (item.model == null || item.model === slots[0]?.value) && (item.config == null || item.config === slots[1]?.value));
  const valid = !duplicateOpes && slots.length >= 2 && slots.length <= 3 && slots.every(slot => slot.status === 'known');
  const modes = new Set(evidence.map(item => item.mode).filter(mode => mode != null));
  const assertedMode = modes.size === 1 ? [...modes][0] : undefined;
  const assertedBias = new Set(evidence.map(item => item.appliesBias).filter(value => typeof value === 'boolean'));
  const modeConflict = modes.size > 1 || assertedBias.size > 1 ||
    !!assertedMode && assertedBias.size === 1 && !assertedBias.has(assertedMode !== 'cvonly');
  let mode, appliesBias;
  if (valid && command === 'OPES') {
    mode = 'opes'; appliesBias = true;
  } else if (valid && !modeConflict && gasModes.has(assertedMode)) {
    mode = assertedMode; appliesBias = mode !== 'cvonly';
  }
  return nativeRow(context, line, 'module', valid ? command : undefined, {slots, status: valid ? 'configured' : 'unknown',
    mode, appliesBias, ...(duplicateOpes && {reason: 'conflict'}),
    ...(evidence.length && command !== 'OPES' && {sources: evidence.map(item => item.source)})});
}

export function projectNativeGpumd(context, lines, complete, components, sampling) {
  const stat = [], simul = [], module = [], stages = [];
  let ensemble, dt, velocity, potentialMode;
  const potentials = [], modules = [];
  let output = [], pending = false;
  const finish = line => {
    const stage = stages.length + 1;
    const explicitRun = line?.command === 'run';
    const runSteps = explicitRun && line.tokens.length === 2 ? nativeSlot(context, line, 1, 'run-steps', 'positive-integer', 'step') : missingAt('run-steps', context, line);
    stages.push({id: stage, status: runSteps.status === 'known' ? 'run' : 'pending', source: lineSource(context.source, line)});
    const add = (target, rows) => target.push(...rows.map(row => ({...row, stage})));
    add(stat, ensembleRows(context, ensemble));
    if (velocity) {
      const valid = !badMarker(velocity) && (velocity.tokens.length === 2 || velocity.tokens.length === 4 && velocity.tokens[2].raw === 'seed' &&
        readOperand(velocity.tokens[3].raw, 'integer') !== undefined);
      const slot = valid ? nativeSlot(context, velocity, 1, 'velocity-initialization', 'number', 'K') : missingAt('velocity-initialization', context, velocity);
      add(stat, [{...slot, raw: velocity.raw, command: 'velocity', advanced: true, role: 'velocity-initialization', condition: 'only-if-no-input-velocities'}]);
    }
    add(simul, potentials.length ? potentials.map(potential => {
      const tokens = potential.tokens;
      const knownOperands = tokens.length === 2 || tokens.length === 3 && readOperand(tokens[2].raw, 'integer') !== undefined;
      const slot = knownOperands && !badMarker(potential) ? nativeSlot(context, potential, 1, 'potential', 'token') :
        unverified('potential', context, potential);
      return {...slot, raw: potential.raw, ...(potentialMode && {mode: !badMarker(potentialMode) && potentialMode.tokens.length === 2 ? word(potentialMode.tokens[1]) : undefined,
        sources: [lineSource(context.source, potentialMode)]})};
    }) : [missingAt('potential', context)]);
    const validTimeStep = dt && !badMarker(dt) && dt.tokens.length <= 3;
    const timeStep = validTimeStep ? nativeSlot(context, dt, 1, 'time-step', 'number', 'fs') : missingAt('time-step', context, dt);
    const displacement = validTimeStep && dt.tokens.length === 3 ? {...nativeSlot(context, dt, 2, 'maximum-displacement', 'positive-number', 'Å'), advanced: true} : undefined;
    add(simul, [{...timeStep, ...(displacement && {condition: 'maximum-displacement', slots: [displacement],
      ...(displacement.status === 'unknown' && {status: 'unknown', value: undefined, binding: undefined})})},
      runSteps,
      ...(output.length ? output.map(line => trajectory(context, line)) : [absent('trajectory', context, complete)])]);
    // gpumd-native-input.json:120–124 records duplicate OPES rejection at
    // this pin. Keep both positions without asserting two configured biases.
    const opesCount = modules.filter(item => item.command === 'OPES').length;
    add(module, modules.length ? modules.map(line => sampling && samplingCommands.has(line.command) ?
      nativeModule(context, line, complete ? components : [], line.command === 'OPES' && opesCount > 1) :
      unverified('module', context, line)) :
      [absent('module', context, complete)]);
    // gpumd-native-output.json documents reissuing measurements for each run;
    // the loaded force/bias inputs are not redeclared by the next run.
    output = [];
    velocity = undefined;
    pending = false;
  };
  for (const line of lines) {
    // Use the prefix only to route a malformed command to its row class. All
    // readers see the original token, including the attached comment marker.
    const command = line.command?.split('#', 1)[0];
    switch (command) {
      case 'ensemble': ensemble = line; break;
      case 'time_step': dt = line; break;
      case 'velocity': velocity = line; break;
      case 'potential': potentials.push(line); break;
      case 'multiple_potentials': potentialMode = line; break;
      case 'dump_xyz': case 'dump_exyz': output.push(line); break;
      case 'OPES': case 'GASMD': case 'MetaD': modules.push(line); break;
      case 'run': finish(line); continue;
      default:
        // Obvious output/module-like, but unpinned syntax is uncertain rather
        // than absent. A filename in a different directive is not evidence.
        if (/^dump_.*(?:xyz|trajectory)/.test(command ?? '')) output.push(line);
        else if (/^(?:plumed|bias|cvonly)$/i.test(command ?? '')) modules.push(line);
        else continue;
    }
    pending = true;
  }
  if (!stages.length || pending) finish();
  // A single original directive may be shared by several run segments. Surface
  // that scope without generating a replacement directive or a new stage field.
  const stagesByToken = new Map();
  const visit = (rows, action, stage) => {
    for (const row of rows) {
      const owner = row.stage ?? stage;
      if (row.binding?.kind === 'native') action(row.binding, owner);
      if (row.slots) visit(row.slots, action, owner);
    }
  };
  for (const rows of [stat, simul, module]) visit(rows, (binding, stage) => {
    const uses = stagesByToken.get(binding.start) ?? new Set();
    uses.add(stage);
    stagesByToken.set(binding.start, uses);
  });
  for (const rows of [stat, simul, module]) visit(rows, binding => {
    binding.affectedStages = [...stagesByToken.get(binding.start)];
  });
  return {sections: {stat, simul, module}, stages};
}
