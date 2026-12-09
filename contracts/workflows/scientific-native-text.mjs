// UTF-16 offsets are for slicing the original JS string, not byte offsets.
export function nativeLines(text, dialect) {
  let start = 0;
  return text.split(/(\r\n|\n|\r)/).flatMap((raw, index, parts) => {
    if (index % 2) return [];
    // GPUMD run.in uses token-start comments (consumer-input-closure.mjs:49–56).
    // The NEP control reader strips at the first #; neither is the nep.txt grammar.
    const comment = dialect === 'gpumd' ? -1 : raw.indexOf('#');
    const code = comment < 0 ? raw : raw.slice(0, comment);
    const tokens = [];
    const bom = index === 0 && dialect !== 'gpumd' && code.startsWith('\uFEFF') ? 1 : 0;
    for (const match of code.slice(bom).matchAll(/[^ \t\v\f]+/g)) {
      if (dialect === 'gpumd' && match[0].startsWith('#')) break;
      tokens.push({raw: match[0], start: start + bom + match.index, end: start + bom + match.index + match[0].length});
    }
    const line = {raw, start, line: index / 2 + 1, tokens, command: tokens[0]?.raw};
    start += raw.length + (parts[index + 1]?.length ?? 0);
    return [line];
  });
}

const real = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
export function readOperand(raw, syntax) {
  if (typeof raw !== 'string') return undefined;
  if (syntax === 'token') return /^[^\s\u0000-\u001f\u007f#'"`]+$/.test(raw) ? raw : undefined;
  if (!real.test(raw) || !Number.isFinite(Number(raw))) return undefined;
  if (syntax === 'number') return Number(raw);
  if (syntax === 'positive-number') return Number(raw) > 0 ? Number(raw) : undefined;
  if (syntax === 'mttk-pperiod') return Number(raw) >= 200 ? Number(raw) : undefined;
  if (!['integer', 'positive-integer', 'nonnegative-integer'].includes(syntax) || !/^[+-]?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) return undefined;
  if (syntax === 'positive-integer' && Number(raw) < 1 || syntax === 'nonnegative-integer' && Number(raw) < 0) return undefined;
  return Number(raw);
}

const symbols = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' ');
export function elementSymbol(raw) {
  if (typeof raw === 'string' && symbols.includes(raw)) return raw;
  const index = readOperand(typeof raw === 'number' ? String(raw) : raw, 'positive-integer');
  return index === undefined ? undefined : symbols[index - 1];
}

// Compare supplied identities without normalizing remote paths or falling back
// to a common basename. Different concrete identifiers veto a match.
export function sameNativeSource(source, evidence, allowLogicalName = false) {
  if (evidence?.kind !== 'native') return false;
  const ids = ['path', 'resourceId'];
  if ([...ids, 'port'].some(key => source[key] && evidence[key] && source[key] !== evidence[key])) return false;
  if (ids.some(key => source[key] && source[key] === evidence[key])) return true;
  return allowLogicalName && !ids.some(key => source[key] || evidence[key]) && !!source.name && source.name === evidence.name;
}

export function lineSource(source, line, operand) {
  return {...source, ...(line && {line: line.line}), ...(operand !== undefined && {operand})};
}

export function unknown(id, source, extra) {
  return {id, status: 'unknown', ...(source && {source}), ...extra};
}

export function nativeSlot(context, line, index, id, syntax = 'number', unit) {
  const token = line?.tokens[index];
  const source = lineSource(context.source, line, token ? index : undefined);
  const value = syntax.startsWith('element-') ? elementSymbol(token?.raw) : readOperand(token?.raw, syntax);
  if (value === undefined) return unknown(id, source, {unit});
  const binding = context.writable ? {
    kind: 'native', source, syntax, command: line.command, lineStart: line.start, expectedLine: line.raw,
    start: token.start, end: token.end, expected: token.raw, expectedText: context.expectedText,
    ...(context.dialect === 'gpumd' && {dialect: 'gpumd'}),
  } : undefined;
  return {id, status: 'known', value, raw: token.raw, command: line.command, source, unit, ...(binding && {binding})};
}

export function nativeRow(context, line, id, value, details = {}) {
  return {id, status: 'known', value, raw: line.raw, command: line.command, source: lineSource(context.source, line), ...details};
}

function fail(code) {
  throw Object.assign(Error(code), {code});
}

export function editNative(text, binding, value) {
  if (binding?.kind !== 'native' && binding?.kind !== 'native-insert') fail('scientific_edit_readonly');
  if (typeof text !== 'string' || text !== binding.expectedText) fail('scientific_edit_conflict');
  const {syntax, expected} = binding;
  let replacement = typeof value === 'number' || typeof value === 'string' ? String(value) : undefined;
  if (syntax === 'element-number' || syntax === 'element-symbol') {
    const symbol = elementSymbol(value);
    replacement = !symbol ? undefined : symbol === elementSymbol(expected) ? expected :
      syntax === 'element-number' ? String(symbols.indexOf(symbol) + 1) : symbol;
  } else if (readOperand(replacement, syntax) === undefined) replacement = undefined;
  if (replacement === undefined) fail('scientific_edit_invalid_value');
  if (expected !== undefined && typeof value === 'number' && readOperand(expected, syntax) === value) replacement = expected;
  const lines = nativeLines(text, binding.dialect);
  if (binding.kind === 'native-insert') {
    // Missing weights are the only permitted insertions. Validate absence on the
    // *current* complete source as well as the exact append boundary.
    if (!['lambda_e', 'lambda_f', 'lambda_v'].includes(binding.command) || syntax !== 'number' ||
        text.length !== binding.end || lines.at(-1).raw !== binding.expectedLine ||
        lines.some(line => line.command === binding.command)) fail('scientific_edit_conflict');
    const newline = /\r\n|\n|\r/.exec(text)?.[0] ?? '\n';
    const ended = /[\r\n]$/.test(text);
    return text + (text && !ended ? newline : '') + binding.command + ' ' + replacement + (ended ? newline : '');
  }
  const line = lines[binding.source?.line - 1];
  const token = line?.tokens[binding.source?.operand];
  if (!token || binding.source.operand < 1 || line.start !== binding.lineStart || line.raw !== binding.expectedLine ||
      line.command !== binding.command || token.start !== binding.start || token.end !== binding.end || token.raw !== expected) {
    fail('scientific_edit_conflict');
  }
  return text.slice(0, token.start) + replacement + text.slice(token.end);
}
