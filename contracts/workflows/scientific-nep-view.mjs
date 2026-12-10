import {elementSymbol, lineSource, nativeRow, nativeSlot, readOperand, unknown} from './scientific-native-text.mjs';

export const weights = {energy: 'lambda_e', force: 'lambda_f', virial: 'lambda_v'};
export const nepDetailParser = 'a3da7ddd2109e197be81909242be9d20c618a7b39f2a3825918237a923c0cb1b';

export function nativeNepPrediction(source, lines, complete) {
  const prediction = lines.filter(line => line.command === 'prediction');
  // tools/adapters.py:461–468 expects literal 0 (default) for training,
  // 1 for prediction. Conflicting/ill-formed declarations are not proof of either role.
  const mode = !prediction.length ? (complete ? '0' : undefined) :
    prediction.length === 1 && prediction[0].tokens.length === 2 ? prediction[0].tokens[1].raw : undefined;
  return {mode, sources: prediction.map(line => lineSource(source, line, line.tokens[1] ? 1 : undefined))};
}

export function projectNativeNep(context, lines, text, complete) {
  const matching = key => lines.filter(line => line.command === key);
  const {mode} = nativeNepPrediction(context.source, lines, complete);
  const checked = complete && !lines.some(line => line.tokens.some(({raw}) => /[\s\u0000-\u001f\u007f\ufeff]/.test(raw)));
  if (mode !== '0' || !checked) context = {...context, writable: false};
  const sources = matches => matches.map(line => lineSource(context.source, line));
  const ambiguous = (id, matches) => unknown(id, lineSource(context.source, matches[0]), {sources: sources(matches), reason: 'ambiguous'});
  const model = [];
  const types = matching('type');
  if (types.length === 1) {
    const line = types[0], [, count, ...elements] = line.tokens;
    if (readOperand(count?.raw, 'positive-integer') === elements.length && elements.every(token => elementSymbol(token.raw))) {
      const slots = elements.map((token, i) => nativeSlot(context, line, i + 2, String(i + 1),
        readOperand(token.raw, 'positive-integer') === undefined ? 'element-symbol' : 'element-number'));
      // The raw `type n ...` is not itself the element summary.
      model.push({id: 'elements', command: 'type', status: 'known', source: lineSource(context.source, line), value: slots.map(slot => slot.value), slots});
    } else model.push(unknown('elements', lineSource(context.source, line), {reason: 'unrecognized'}));
  } else if (types.length) model.push(ambiguous('elements', types));
  else model.push(unknown('elements', context.source));

  const train = [];
  for (const [key, id, syntax, unit, target] of [
    ['cutoff', 'cutoff', 'number', 'Å', model], ['basis_size', 'basis', 'integer', undefined, model],
    ['neuron', 'neuron', 'integer', undefined, model], ['batch', 'batch', 'integer', undefined, train],
    ['generation', 'generation', 'integer', undefined, train],
  ]) {
    const matches = matching(key);
    if (matches.length > 1) target.push(ambiguous(id, matches));
    else if (matches[0]) {
      const line = matches[0];
      const operands = line.tokens.slice(1);
      const uniqueLayout = operands.length > 0 && operands.every(token => readOperand(token.raw, syntax) !== undefined);
      const slots = operands.map((_, i) => nativeSlot({...context, writable: context.writable && uniqueLayout}, line, i + 1, String(i + 1), syntax, unit));
      target.push(nativeRow(context, line, id, line.raw, {slots, unit,
        status: slots.length && slots.every(slot => slot.status === 'known') ? 'known' : 'unknown'}));
    } else if (!complete) target.push(unknown(id, context.source));
  }
  // Exact parser observation in native_nep.json; do not derive this grammar
  // from basis_size or the shared adapter name. Keep the other loss defaults absent.
  const orders = matching('n_max');
  if (orders.length && context.nepDetailParser === nepDetailParser) {
    const [line] = orders;
    const known = orders.length === 1 && line.tokens.length === 3 &&
      line.tokens.slice(1).every(token => readOperand(token.raw, 'nonnegative-integer') !== undefined);
    const row = known ? nativeRow(context, line, 'n_max', line.raw, {slots:
      [1, 2].map(i => nativeSlot(context, line, i, String(i), 'nonnegative-integer'))}) :
      orders.length > 1 ? ambiguous('n_max', orders) : unknown('n_max', lineSource(context.source, line), {raw: line.raw, reason: 'unrecognized'});
    model.push({...row, advanced: true});
  }
  const slots = Object.entries(weights).map(([id, key]) => {
    const matches = matching(key);
    if (matches.length > 1) return ambiguous(id, matches);
    if (matches.length === 1) return matches[0].tokens.length === 2 ? nativeSlot(context, matches[0], 1, id) :
      unknown(id, lineSource(context.source, matches[0]), {reason: 'unrecognized'});
    if (!complete) return unknown(id, context.source);
    if (!checked || mode !== '0') return unknown(id, context.source, {reason: 'unrecognized'});
    const binding = context.writable ? {kind: 'native-insert', source: context.source, syntax: 'number', command: key,
      end: text.length, expectedLine: lines.at(-1).raw, expectedText: text} : undefined;
    return {id, status: 'omitted', value: 0, command: key, source: context.source, ...(binding && {binding})};
  });
  train.push({id: 'loss-weights', status: slots.some(slot => slot.status === 'unknown') ? 'unknown' : 'known', source: context.source, slots});
  return {model, train};
}
