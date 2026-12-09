import declarations from '../tools/scientific-parameter-views.json' with {type:'json'};
import {isFieldKey, parameterValue, taskFieldDisplay, taskToolFunction} from './task-fields.mjs';
import {editNative, elementSymbol, nativeLines, readOperand, sameNativeSource, unknown} from './scientific-native-text.mjs';
import {nativeNepPrediction, nepDetailParser, projectNativeNep, weights} from './scientific-nep-view.mjs';
import {projectNativeGpumd} from './scientific-gpumd-view.mjs';

export {nepDetailParser};

const sourceRole = {
  'nep-train': {'training-index': 'train.xyz', 'monitoring-index': 'test.xyz'},
  'nep-eval': {'evaluation-index': 'train.xyz', potential: 'nep.txt'},
};
const nepPorts = new Set(Object.values(sourceRole).flatMap(Object.values));
const pathLike = name => typeof name === 'string' && /[\\/]/.test(name);
const inputPath = input => input?.path ?? input?.source?.path;
const hasValue = value => value !== undefined && value !== null &&
  (typeof value !== 'string' || !!value.trim()) && (typeof value !== 'number' || Number.isFinite(value));
const unitRequired = new Set(['time-step', 'temperature', 'velocity-initialization', 'pressure', 'run-steps', 'trajectory']);
const hasUnit = unit => typeof unit === 'string' && !!unit.trim();

function sameToolFunction(left, right) {
  return taskToolFunction(left) && taskToolFunction(right) &&
    ['package_id', 'package_version', 'function_id'].every(key => left[key] === right[key]);
}

function adapter(engine, {toolFunction, sourceRevision, verifiedAdapter, nepDetailParser: detailParser} = {}) {
  if (typeof engine !== 'string' || !Object.hasOwn(declarations.engines, engine)) return undefined;
  const rule = declarations.engines[engine];
  const observedNep = engine === 'nep.train' && sourceRevision === 'ecde6b56aca6363635131fd9c226de17e9a5df55' &&
    detailParser === nepDetailParser && toolFunction == null;
  if (sourceRevision != null && sourceRevision !== rule.revision && !observedNep) return undefined;
  if (observedNep) return {...rule, revision: sourceRevision};
  if (toolFunction == null) return rule;
  // Only a trusted resolver that knows the selected implementation can confirm
  // that a separately bound immutable tool function is the identical built-in.
  return verifiedAdapter?.engine === engine && verifiedAdapter.sourceRevision === rule.revision &&
    sameToolFunction(toolFunction, verifiedAdapter.binding) ? rule : undefined;
}

/** Built-in field tier only. Unknown keys on a supported adapter belong in details. */
export function scientificFieldDisplay(engine, key, context) {
  const rule = adapter(engine, context);
  if (!rule) return undefined;
  for (const section of Object.values(declarations.views[rule.view])) {
    for (const spec of Object.values(section)) {
      if (spec.keys.includes(key) || Object.values(spec.slots ?? {}).some(keys => keys.includes(key))) {
        return {priority: spec.priority, advanced: spec.advanced === true};
      }
    }
  }
  return {priority: 0, advanced: true};
}

function providerDisplay(toolFunction, provider) {
  if (!sameToolFunction(toolFunction, provider?.binding)) return new Map();
  const exact = new Map();
  for (const item of provider.fields ?? []) {
    if (!isFieldKey(item?.key)) continue;
    exact.set(item.key, !exact.has(item.key) && taskFieldDisplay(item.display) ? item.display : undefined);
  }
  return exact;
}

function fieldContext(options, rule) {
  const {fields = [], parameters = {}, node, fieldBindings = {}, toolFunction, provider} = options;
  const prefix = isFieldKey(node?.parameter_field) ? node.parameter_field : undefined;
  const exact = providerDisplay(toolFunction, provider);
  const records = fields.filter(field => isFieldKey(field?.key)).map(field => {
    const local = !prefix ? field.key : field.key.startsWith(prefix + '.') ? field.key.slice(prefix.length + 1) : null;
    const provided = exact.get(field.key);
    const authored = taskFieldDisplay(field.display) ? field.display : undefined;
    const hint = provided ?? authored ??
      (field.advanced === undefined && rule && local !== null ? scientificFieldDisplay(options.engine, local, options) : undefined);
    const origin = provided ? 'provider' : (authored || field.advanced !== undefined) ? 'task' : hint ? 'fallback' : undefined;
    const source = {kind: 'field', key: field.key};
    return {field, local, origin, display: hint || undefined, source, value: parameterValue(parameters, field.key)};
  });
  function match(semantic, keys, onlyExplicit = false) {
    const key = Object.hasOwn(fieldBindings, semantic) && fieldBindings[semantic];
    if (typeof key === 'string') return records.filter(record => record.local !== null && record.field.key === key);
    return onlyExplicit ? [] : records.filter(record => keys.includes(record.local));
  }
  function displayFor(semantic, keys, explicitId = semantic) {
    // The invocation-wide link may identify a display declaration even when
    // it cannot identify which stage controls an edit.
    const invocation = explicitId === semantic ? [] : match(semantic, keys, true);
    for (const candidates of [match(explicitId, keys, true), invocation, records.filter(record => keys.includes(record.local))]) {
      const hints = candidates.filter(record => record.origin === 'provider');
      if (hints.length) return hints.length === 1 ? hints[0].display : undefined;
    }
  }
  return {records, match, displayFor};
}

function fieldRow(id, candidates, options, spec, fallback) {
  if (candidates.length !== 1) return candidates.length ? unknown(id, candidates[0].source, {
    sources: candidates.map(item => item.source), reason: 'ambiguous',
  }) : unknown(id, fallback);
  const [{field, local, value: actual, display, source, origin}] = candidates;
  let value = actual;
  if (id === 'elements' && hasValue(actual)) {
    const items = Array.isArray(actual) ? actual : typeof actual === 'string' ? actual.trim().split(/\s+/) : [];
    const counted = local?.split('.').at(-1) === 'type';
    const input = counted ? items.slice(items[0] === 'type' ? 1 : 0) : items;
    const countOK = !counted || readOperand(String(input[0]), 'positive-integer') === input.length - 1;
    const labels = (counted ? input.slice(1) : input).map(elementSymbol);
    value = countOK && labels.length && labels.every(Boolean) ? labels : undefined;
  }
  if (Object.values(weights).includes(local?.split('.').at(-1)) || Object.hasOwn(weights, id)) {
    const numeric = typeof actual === 'number' || typeof actual === 'string' ? readOperand(String(actual), 'number') : undefined;
    value = numeric === undefined ? undefined : actual;
  }
  const pydyn = options.engine?.startsWith('pydyn.');
  const unit = field.unit ?? spec.fieldUnits?.[local] ?? (!pydyn || spec.keys?.includes(local) ? spec.unit : undefined);
  const knownUnit = !pydyn || !unitRequired.has(id) || hasUnit(unit);
  const status = hasValue(value) && knownUnit ? 'known' : 'unknown';
  const binding = options.readOnly || field.reference_only || !knownUnit ? undefined : {kind: 'field', key: field.key, source};
  return {id, status, ...(status === 'known' && {value}), field, source, unit,
    ...(display && {display}), ...(origin && {displayOrigin: origin}),
    ...(display || field.advanced !== undefined ? {advanced: display?.advanced ?? field.advanced} : {}),
    ...(binding && {binding})};
}

function inputSource(input) {
  return {kind: 'input', ...(input.source ?? {}), ...(input.name && {name: input.name}), ...(input.path && {path: input.path})};
}

function datasetRow(id, spec, candidates, inputName, options, source) {
  const mounted = options.inputs ?? [];
  const row = candidates.length ? fieldRow(id, candidates, options, spec, source) : undefined;
  const matchesInput = (input, value) => value != null && [inputPath(input), input.name, input.source?.resourceId].includes(value);
  // Explicit role metadata can identify a custom-named mount but must not
  // rename one of the adapter's reserved, differently consumed ports.
  const inputs = mounted.filter(input => input.role ? input.role === spec.role &&
    (input.name === inputName || !nepPorts.has(input.name)) : input.name === inputName);
  const conflicts = spec.role ? mounted.filter(input => !inputs.includes(input) && (
    input.name === inputName || matchesInput(input, row?.value) ||
    inputs.some(match => (inputPath(input) && inputPath(input) === inputPath(match)) ||
      (input.source?.resourceId && input.source.resourceId === match.source?.resourceId)))) : [];
  const onlyInput = inputs.length === 1 ? inputs[0] : undefined;
  const differentBinding = row?.status === 'known' && (inputPath(onlyInput) || onlyInput?.source?.resourceId) &&
    !matchesInput(onlyInput, row.value);
  if (conflicts.length || inputs.length > 1 || differentBinding) {
    return {...row, ...unknown(id, row?.source ?? inputSource(inputs[0] ?? conflicts[0]), {
      role: spec.role, sources: [...(row?.sources ?? []), ...[...inputs, ...conflicts].map(inputSource)], reason: conflicts.length ? 'conflicting-input-role' : 'ambiguous',
      value: undefined, binding: undefined,
    })};
  }
  if (row) return {...row, role: spec.role, ...(onlyInput && {sources: [...(row.sources ?? []), inputSource(onlyInput)]})};
  const value = inputPath(onlyInput) ?? onlyInput?.name ?? onlyInput?.source?.resourceId;
  return value ? {id, status: 'known', value, role: spec.role, source: inputSource(onlyInput)} : unknown(id, source, {role: spec.role});
}

const independentComponent = item => item.source?.kind === 'component' && item.source.line == null &&
  !!(item.source.path || item.source.resourceId || item.source.name && item.source.key);

function configuredModules(components) {
  return components.filter(item => item.enabled === true && (item.name || item.command) && item.source).map(item => ({
    id: 'module', status: 'configured', value: item.name ?? item.command, source: item.source, mode: item.mode,
    appliesBias: item.mode === 'cvonly' ? false : item.appliesBias,
    ...(item.stage != null && {stage: item.stage}),
  }));
}

function moduleRows(components, source, options) {
  const enabled = configuredModules(components);
  if (enabled.length) return enabled;
  return [options.componentsComplete && !components.some(item => item.enabled !== false) ? {id: 'module', status: 'not-configured', source} : unknown('module', source)];
}

function resolveControlSource(rule, {inputs = [], sourceName, sourcePath}) {
  const mounts = inputs.filter(item => item.name === rule.source);
  const namedPath = pathLike(sourceName) ? sourceName : undefined;
  const claimedPath = sourcePath ?? namedPath;
  const exact = claimedPath ? mounts.filter(item => inputPath(item) === claimedPath) : [];
  const sole = mounts.length === 1 ? mounts[0] : undefined;
  // Only an explicit sourcePath can supplement a port that lacks path metadata.
  const linked = exact.length === 1 ? exact[0] :
    sole && (!claimedPath || sourcePath && !inputPath(sole)) ? sole : undefined;
  const pathConflict = !!(namedPath && sourcePath && namedPath !== sourcePath);
  const mount = linked ?? sole;
  const mountConflict = mount?.path && mount.source?.path && mount.path !== mount.source.path;
  const matching = !pathConflict && !mountConflict && (!mounts.length || !!linked) &&
    (sourceName == null || sourceName === rule.source || exact.length === 1 ||
      !!namedPath && namedPath.split(/[\\/]/).at(-1) === rule.source);
  // On conflict keep the mounted locator (if unambiguous), never the other
  // file's text, operands or edit identity.
  const actual = matching ? linked : sole;
  const path = matching ? claimedPath ?? inputPath(actual) : mountConflict ? undefined : inputPath(actual);
  const source = {kind: 'native', name: matching && !namedPath && sourceName ? sourceName : rule.source, ...(path && {path}),
    ...(actual?.source?.resourceId && {resourceId: actual.source.resourceId}),
    ...(actual?.source?.port && {port: actual.source.port})};
  return {source, matching, bound: !!mounts.length || sourceName != null || sourcePath != null};
}

function structuredRows(rule, all, source, options, control) {
  const components = options.components ?? [];
  const dialect = rule.view;
  const isMd = dialect === 'pydyn' || dialect === 'gpumd';
  // When a native control file is bound but not read, familiar-looking draft
  // fields do not establish what that file will execute.
  const hasControl = control.bound || typeof options.sourceText === 'string';
  const onlyExplicit = dialect !== 'pydyn' && hasControl;
  const driverLines = dialect === 'pydyn' && control.complete ? options.sourceText.split(/\r\n|\n|\r/) : [];
  const anchored = item => {
    if (!sameNativeSource(source, item.source, true) || !Number.isSafeInteger(item.source.line) || item.source.line < 1) return false;
    const line = driverLines[item.source.line - 1]?.trim();
    return !!line && !line.startsWith('#');
  };
  const rows = {};
  for (const [section, specs] of Object.entries(declarations.views[rule.view])) {
    rows[section] = Object.entries(specs).flatMap(([id, spec]) => {
      const candidates = all.match(id, spec.keys, onlyExplicit && !sourceRole[rule.view]?.[id]);
      if (sourceRole[rule.view]?.[id]) return [datasetRow(id, spec, candidates, sourceRole[rule.view][id], options, source)];
      if (spec.slots) {
        const slots = Object.entries(spec.slots).map(([slot, keys]) => fieldRow(slot, all.match(slot, keys, onlyExplicit), options, {}, source));
        return [{id, status: slots.some(slot => slot.status === 'unknown') ? 'unknown' : 'known', slots, source}];
      }
      if (id === 'module') {
        if (dialect === 'gpumd') {
          const known = configuredModules(components.filter(item => !item.command && independentComponent(item)));
          return [...known, unknown(id, source)]; // The separate declarations do not close unread run.in.
        }
        // A component explicitly bound outside the Python source is separate
        // evidence. A component claiming a driver line must anchor to that read.
        const tested = components.filter(item => anchored(item) || independentComponent(item));
        return moduleRows(tested, source, {...options, componentsComplete: options.componentsComplete &&
          (!hasControl || control.complete) &&
          !components.some(item => item.enabled !== false && !tested.includes(item))});
      }
      if (dialect === 'gpumd' && id === 'time-step' && onlyExplicit) {
        const mirrors = candidates.length ? candidates : all.match(id, spec.keys).filter(item => hasValue(item.value));
        return [unknown(id, source, mirrors.length ? {sources: mirrors.map(item => item.source)} : undefined)];
      }
      if (candidates.length) return [fieldRow(id, candidates, options, spec, source)];
      if (dialect === 'pydyn') {
        // Already resolved static declarations, never an inferred assignment or execution of run.py.
        const staticRows = (options.staticParameters ?? []).filter(item => item.id === id && anchored(item) &&
          hasValue(item.value) && (!unitRequired.has(id) || hasUnit(item.unit)));
        if (staticRows.length) return staticRows.map(({stage, source, value, unit}) => ({id, status: 'known', stage, source, value, unit}));
      }
      return [unknown(id, source)];
    });
  }
  if (isMd && rows.stat) {
    const role = {temperature: 'thermostat-target', 'velocity-initialization': 'velocity-initialization'};
    rows.stat = rows.stat.map(row => {
      if (row.id !== 'temperature' && row.id !== 'pressure') return {...row, ...(role[row.id] && {role: role[row.id]})};
      const ensemble = rows.stat.find(item => item.id === 'ensemble' && item.stage === row.stage);
      const name = typeof ensemble?.value === 'string' && ensemble.value.toLowerCase();
      if (name === 'nve' || row.id === 'pressure' && /^nvt(?:_|$)/.test(name || '')) {
        if (!row.field && row.status === 'unknown') return {id: row.id, stage: row.stage, status: 'not-applicable', source: ensemble.source};
        if (row.status === 'known') return {...row, status: 'unknown', value: undefined, binding: undefined, reason: 'conflicting-ensemble'};
      }
      return {...row, ...(role[row.id] && {role: role[row.id]})};
    });
  }
  return rows;
}

/** Pure projection of one already-bound invocation. It never opens a path, changes a draft or executes a driver. */
export function projectScientificParameters(options = {}) {
  const {engine, sourceText, sourceComplete = false, readOnly = false} = options;
  const rule = adapter(engine, options);
  const all = fieldContext(options, rule);
  const details = all.records.map(({field, display, source, value}) => ({field, display, source, value}));
  if (!rule) return {supported: false, sections: [], details, nativeDetails: [], stages: []};
  const control = resolveControlSource(rule, options);
  const {source} = control;
  const readable = control.matching && typeof sourceText === 'string';
  const complete = readable && sourceComplete === true;
  const dialect = rule.view;
  const context = {source, dialect, nepDetailParser: options.toolFunction == null && options.sourceRevision ? options.nepDetailParser : undefined,
    writable: complete && !readOnly, ...(complete && !readOnly && {expectedText: sourceText})};
  const lines = readable && dialect !== 'pydyn' ? nativeLines(sourceText, dialect) : [];
  let rows, stages = [];
  if (readable && dialect === 'nep-train') rows = projectNativeNep(context, lines, sourceText, complete);
  if (readable && rule.view === 'gpumd') {
    const result = projectNativeGpumd(context, lines, complete, options.components ?? [], engine === 'gpumd.sampling');
    rows = result.sections;
    stages = result.stages;
    const components = configuredModules((options.components ?? []).filter(item => !item.command && independentComponent(item)));
    if (components.length) {
      rows.module = rows.module.filter(row => row.status !== 'not-configured' ||
        !components.some(item => item.stage == null || item.stage === row.stage)).concat(components);
    }
  }
  if (!rows) rows = structuredRows(rule, all, source, options, {...control, complete});
  else if (dialect === 'nep-train') {
    for (const section of ['model', 'train']) {
      for (const [id, spec] of Object.entries(declarations.views[rule.view][section])) {
        if (spec.keys.length && !sourceRole[rule.view]?.[id] && !rows[section].some(row => row.id === id) && all.match(id, spec.keys, true).length) {
          rows[section].push(unknown(id, source));
        }
      }
    }
    for (const id of ['training-index', 'monitoring-index']) {
      const spec = declarations.views[rule.view].train[id];
      rows.train.push(datasetRow(id, spec, all.match(id, spec.keys), sourceRole[rule.view][id], options, source));
    }
  }
  if (!control.matching && typeof sourceText === 'string' && dialect !== 'pydyn') {
    const unconfirmed = item => ({...item, status: 'unknown', value: undefined, binding: undefined, reason: 'conflict'});
    for (const [section, items] of Object.entries(rows)) rows[section] = items.map(row =>
      sourceRole[dialect]?.[row.id] ? row : {...unconfirmed(row), ...(row.slots && {slots: row.slots.map(unconfirmed)})});
  }
  if (sourceRole[dialect] && (control.bound || typeof sourceText === 'string')) {
    const evaluation = dialect === 'nep-eval';
    const {mode, sources} = nativeNepPrediction(source, lines, complete);
    if (mode !== (evaluation ? '1' : '0')) {
      const section = evaluation ? 'eval' : 'train';
      rows[section] = rows[section].map(row => row.role ? {...row, status: 'unknown', value: undefined, binding: undefined,
        source: sources[0] ?? source, sources: [row.source, ...(row.sources ?? []), ...sources.slice(1)].filter(Boolean),
        reason: row.reason === 'conflicting-input-role' || sources.length || complete ? 'conflicting-input-role' :
          !control.matching ? 'conflict' : 'unread'} : row);
    }
  }
  // A roadmap mirror must agree with the file (roadmap_tools.py:149–164).
  // A separately scoped mirror may point at an operand shared across stages;
  // do not offer to change that operand via a different stage either.
  const scopedFieldId = row => row.stage != null && (stages.length > 1 || Object.hasOwn(options.fieldBindings ?? {}, `${row.stage}:${row.id}`)) ?
    `${row.stage}:${row.id}` : row.id;
  const dtMirrors = new Map();
  const mirroredTimeSteps = new Set();
  if (dialect === 'gpumd' && readable) {
    const keys = declarations.views.gpumd.simul['time-step'].keys;
    const scoped = new Map(stages.map(({id}) => [id, all.match(`${id}:time-step`, keys, true)]));
    const claimed = new Set([...scoped.values()].flat());
    const explicit = all.match('time-step', keys, true);
    const aliases = options.node ? ['time_step_fs', 'timestep_fs', 'md.time_step_fs', 'md.timestep_fs'] : ['time_step_fs', 'md.time_step_fs'];
    const declared = all.records.filter(item => !claimed.has(item) && aliases.includes(item.local) && hasValue(item.value));
    const invocation = [...new Set([...explicit, ...declared])];
    for (const row of rows.simul.filter(item => item.id === 'time-step')) {
      // Both first-party consumers compare each executed run. The invocation
      // scalar cannot stand in for a per-stage value or a pending directive.
      const useInvocation = stages[row.stage - 1]?.status === 'run';
      const stage = scoped.get(row.stage) ?? [];
      const mirrors = [...new Set([...stage, ...(useInvocation ? invocation : [])])];
      dtMirrors.set(row.stage, mirrors);
      if (mirrors.length && row.source?.line) mirroredTimeSteps.add(row.source.line);
    }
  }
  // Provider display metadata is resolved separately from values and edit scope.
  const sections = Object.entries(rows).map(([section, items]) => {
    const specs = declarations.views[rule.view][section];
    const counts = new Map();
    for (const row of items) {
      const id = row.stage == null ? row.id : `${row.stage}:${row.id}`;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const projected = items.map(row => {
      const spec = Object.hasOwn(specs, row.id) ? specs[row.id] : undefined;
      if (!spec) return row;
      if (row.id === 'loss-weights' && spec.slots) {
        const slots = row.slots.map(slot => {
          const candidates = readable ? all.match(slot.id, spec.slots[slot.id], true) : [];
          const resolved = candidates.length ? fieldRow(slot.id, candidates, options, {}, source) : slot;
          const provider = readable ? all.displayFor(slot.id, spec.slots[slot.id]) : undefined;
          const display = provider ?? resolved.display;
          return {...resolved, ...(display && {display}), ...(provider && {displayOrigin: 'provider'}), advanced: display?.advanced ?? resolved.advanced ?? false,
            priority: display?.priority ?? spec.priority};
        });
        return {...row, slots, status: slots.some(slot => slot.status === 'unknown') ? 'unknown' : 'known',
          advanced: slots.every(slot => slot.advanced), priority: Math.max(...slots.map(slot => slot.priority))};
      }
      const scopedId = row.stage == null ? row.id : `${row.stage}:${row.id}`;
      const bindingId = scopedFieldId(row);
      const unique = (counts.get(scopedId) ?? 0) === 1;
      const malformedNative = dialect === 'gpumd' && row.status === 'unknown';
      const candidates = readable && spec.keys.length && !sourceRole[dialect]?.[row.id] && row.status !== 'not-applicable' && unique ?
        all.match(bindingId, spec.keys, true) : [];
      let resolved = row;
      if (dialect === 'gpumd' && row.id === 'time-step') {
        if (mirroredTimeSteps.has(row.source?.line)) resolved = {...resolved, binding: undefined};
        const mirrors = dtMirrors.get(row.stage) ?? [];
        if (mirrors.length) {
          const sources = mirrors.map(item => item.source);
          const agreed = row.status === 'known' && mirrors.every(mirror => typeof mirror.value === 'number' &&
            mirror.value === row.value && (mirror.field.unit ?? spec.unit) === row.unit);
          resolved = agreed ? {...resolved, sources} : {...resolved, status: 'unknown', value: undefined,
            binding: undefined, reason: 'conflict', sources};
        }
      } else if (candidates.length && malformedNative) {
        resolved = {...row, reason: 'conflict', sources: [...(row.sources ?? []), ...candidates.map(item => item.source)]};
      } else if (candidates.length) {
        resolved = {...fieldRow(row.id, candidates, options, spec, source), stage: row.stage, role: row.role,
          ...(row.source && {sources: [row.source]})};
      }
      if (resolved.displayOrigin !== 'provider' && readable && row.source?.kind === 'native') {
        const display = all.displayFor(row.id, spec.keys, bindingId);
        if (display) resolved = {...resolved, display, displayOrigin: 'provider', advanced: display.advanced};
      }
      const authored = resolved.displayOrigin === 'provider' || resolved.displayOrigin === 'task';
      const defaultAdvanced = spec.advanced === true;
      return {...resolved, advanced: (authored ? resolved.advanced : undefined) ?? defaultAdvanced,
        priority: (authored ? resolved.display?.priority : undefined) ?? spec.priority};
    });
    projected.sort((a, b) => (a.stage ?? 0) - (b.stage ?? 0) || (b.priority ?? 0) - (a.priority ?? 0));
    return {id: section, rows: projected};
  });
  const represented = new Set();
  for (const {rows: projected} of sections) {
    for (const row of projected) {
      if (row.advanced) continue;
      for (const item of [row, ...(row.slots ?? [])]) {
        if (!item.advanced && item.source?.kind === 'native' && item.source.line !== undefined) represented.add(item.source.line);
      }
    }
  }
  const nativeDetails = lines.filter(line => line.command && !represented.has(line.line))
    .map(line => ({command: line.command, raw: line.raw, source: {...source, line: line.line}}));
  return {supported: true, engine, source, sourceRevision: rule.revision, sourceRead: readable, sourceComplete: complete,
    sections, details, nativeDetails, stages};
}

/** For native bindings only; callers use a field binding's real key in their ordinary edit path. */
export function applyScientificEdit(text, binding, value) {
  return editNative(text, binding, value);
}
