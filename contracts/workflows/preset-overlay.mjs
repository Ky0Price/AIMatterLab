export const PRESET_OVERLAY_SCHEMA_VERSION = 1;
export const FORBIDDEN_OVERLAY_ENV_PATTERN = /(?:^|_)(?:API_KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE_KEY)$|^(?:AWS_|SSH_|LD_PRELOAD$|LD_AUDIT$|GSS_MCP_TOKEN$|STUDIO_MODEL_API_KEY$)/i;

const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const envNamePattern = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const gpumdNamePattern = /^[a-zA-Z0-9_]{1,64}$/;
const filenamePattern = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,191}$/;
const controlsPattern = /[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f]/u;
const singleLineControls = /[\u0000-\u001f\u007f]/u;

export const presetOverlayLimits = Object.freeze({
 engines: 64,
 schedulers: 32,
 changes: 64,
 args: 64,
 headers: 32,
 env: 64,
 scriptBytes: 65536,
 baseRevision: 160,
});

function plainObject(value, message) {
 if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(message);
 return value;
}

function cleanString(value, maxLength, { multiline = false, pattern = null, message = 'Invalid preset overlay text' } = {}) {
 if (typeof value !== 'string' || value.length > maxLength || (multiline ? controlsPattern : singleLineControls).test(value)) {
  throw Error(message);
 }
 const normalized = multiline ? value : value.trim();
 if (!normalized || pattern && !pattern.test(normalized)) throw Error(message);
 return normalized;
}

function stringList(value, maxItems, maxLength, pattern, message) {
 if (!Array.isArray(value) || value.length > maxItems) throw Error(message);
 return value.map(item => cleanString(item, maxLength, { pattern, message }));
}

function validatePorts(raw) {
 const ports = plainObject(raw, 'Invalid preset overlay ports');
 for (const key of Object.keys(ports)) {
  if (!['inputs', 'outputs'].includes(key)) throw Error('Preset overlay ports may only define inputs and outputs');
 }
 const normalizeSide = side => {
  if (side === undefined) return undefined;
  const record = plainObject(side, 'Invalid preset overlay port side');
  const out = {};
  for (const [portName, pair] of Object.entries(record)) {
   cleanString(portName, 64, { pattern: idPattern, message: 'Invalid preset overlay port name' });
   if (!Array.isArray(pair) || pair.length !== 2) throw Error('Each preset overlay port must be [filename, format]');
   const file = pair[0] === null ? null : cleanString(pair[0], 192, { pattern: filenamePattern, message: 'Invalid port filename' });
   if (file && file.split('/').some(p => p === '..' || p === '.')) throw Error('Port filename cannot traverse directories');
   const fmt = cleanString(pair[1], 64, { pattern: idPattern, message: 'Invalid port format' });
   out[portName] = [file, fmt];
  }
  return out;
 };
 return {
  ...(normalizeSide(ports.inputs) ? { inputs: normalizeSide(ports.inputs) } : {}),
  ...(normalizeSide(ports.outputs) ? { outputs: normalizeSide(ports.outputs) } : {}),
 };
}

export function validateEngineOverlay(raw) {
 const entry = plainObject(raw, 'Engine overlay must be an object');
 const allowedKeys = new Set([
  'argv', 'extra_args', 'replace_args', 'env', 'required_inputs',
  'gpumd_allowed_commands', 'gpumd_allowed_ensembles', 'potential_pattern',
  'script', 'ports', 'relax_single_walker', 'relax_thermo_columns', 'description',
 ]);
 for (const key of Object.keys(entry)) {
  if (!allowedKeys.has(key)) throw Error('Unsupported engine overlay field: ' + key);
 }
 const out = {};
 if (Object.hasOwn(entry, 'description')) {
  out.description = cleanString(entry.description, 500, { multiline: true, message: 'Invalid engine overlay description' });
 }
 if (Object.hasOwn(entry, 'argv')) {
  out.argv = stringList(entry.argv, presetOverlayLimits.args, 1024, null, 'Invalid engine overlay argv');
 }
 if (Object.hasOwn(entry, 'extra_args')) {
  out.extra_args = stringList(entry.extra_args, presetOverlayLimits.args, 1024, null, 'Invalid engine overlay extra_args');
 }
 if (Object.hasOwn(entry, 'replace_args')) {
  const map = plainObject(entry.replace_args, 'Invalid replace_args map');
  if (Object.keys(map).length > presetOverlayLimits.args) throw Error('Too many replace_args entries');
  out.replace_args = {};
  for (const [flag, val] of Object.entries(map)) {
   const k = cleanString(flag, 256, { message: 'Invalid replace_args flag' });
   if (val !== null && typeof val !== 'string') throw Error('replace_args value must be a string or null');
   out.replace_args[k] = val === null ? null : cleanString(val, 1024, { message: 'Invalid replace_args replacement' });
  }
 }
 if (Object.hasOwn(entry, 'env')) {
  const envMap = plainObject(entry.env, 'Invalid engine overlay env');
  if (Object.keys(envMap).length > presetOverlayLimits.env) throw Error('Too many env entries');
  out.env = {};
  for (const [k, v] of Object.entries(envMap)) {
   const key = cleanString(k, 128, { pattern: envNamePattern, message: 'Invalid env variable name: ' + k });
   if (FORBIDDEN_OVERLAY_ENV_PATTERN.test(key)) throw Error('Forbidden secret/credential env variable in overlay: ' + key);
   if (typeof v !== 'string' || singleLineControls.test(v) || v.length > 4096) throw Error('Invalid env variable value for ' + key);
   out.env[key] = v;
  }
 }
 if (Object.hasOwn(entry, 'required_inputs')) {
  out.required_inputs = stringList(entry.required_inputs, 32, 192, filenamePattern, 'Invalid required_inputs');
  if (out.required_inputs.some(f => f.split('/').some(p => p === '..' || p === '.'))) {
   throw Error('required_inputs cannot traverse directories');
  }
 }
 if (Object.hasOwn(entry, 'gpumd_allowed_commands')) {
  out.gpumd_allowed_commands = stringList(entry.gpumd_allowed_commands, 64, 64, gpumdNamePattern, 'Invalid GPUMD command name');
 }
 if (Object.hasOwn(entry, 'gpumd_allowed_ensembles')) {
  out.gpumd_allowed_ensembles = stringList(entry.gpumd_allowed_ensembles, 32, 64, gpumdNamePattern, 'Invalid GPUMD ensemble name');
 }
 if (Object.hasOwn(entry, 'potential_pattern')) {
  const pattern = cleanString(entry.potential_pattern, 256, { message: 'Invalid potential_pattern' });
  if (pattern !== '*') {
   try { new RegExp(pattern); } catch { throw Error('Invalid potential_pattern regex'); }
  }
  out.potential_pattern = pattern;
 }
 if (Object.hasOwn(entry, 'script')) {
  const script = plainObject(entry.script, 'Engine overlay script must be an object');
  for (const key of Object.keys(script)) {
   if (!['filename', 'content'].includes(key)) throw Error('Unsupported script field: ' + key);
  }
  const file = cleanString(script.filename, 192, { pattern: filenamePattern, message: 'Invalid script filename' });
  if (file.split('/').some(p => p === '..' || p === '.')) throw Error('Script filename cannot traverse directories');
  if (typeof script.content !== 'string' || Buffer.byteLength(script.content, 'utf8') > presetOverlayLimits.scriptBytes) {
   throw Error('Engine overlay script content must be UTF-8 string <= 64 KiB');
  }
  out.script = { filename: file, content: script.content };
 }
 if (Object.hasOwn(entry, 'ports')) {
  out.ports = validatePorts(entry.ports);
 }
 for (const flag of ['relax_single_walker', 'relax_thermo_columns']) {
  if (Object.hasOwn(entry, flag)) {
   if (typeof entry[flag] !== 'boolean') throw Error(flag + ' must be a boolean');
   out[flag] = entry[flag];
  }
 }
 return out;
}

export function validateSchedulerOverlay(raw) {
 const entry = plainObject(raw, 'Scheduler overlay must be an object');
 const allowedKeys = new Set(['extra_headers', 'replace_headers', 'remove_headers', 'job_id_regex', 'confinement_mode', 'description']);
 for (const key of Object.keys(entry)) {
  if (!allowedKeys.has(key)) throw Error('Unsupported scheduler overlay field: ' + key);
 }
 const out = {};
 if (Object.hasOwn(entry, 'description')) {
  out.description = cleanString(entry.description, 500, { multiline: true, message: 'Invalid scheduler overlay description' });
 }
 if (Object.hasOwn(entry, 'extra_headers')) {
  out.extra_headers = stringList(entry.extra_headers, presetOverlayLimits.headers, 512, /^#(?:SBATCH|BSUB)\s+\S/, 'Scheduler headers must start with #SBATCH or #BSUB');
 }
 if (Object.hasOwn(entry, 'replace_headers')) {
  const map = plainObject(entry.replace_headers, 'Invalid replace_headers');
  if (Object.keys(map).length > presetOverlayLimits.headers) throw Error('Too many replace_headers entries');
  out.replace_headers = {};
  for (const [prefix, line] of Object.entries(map)) {
   const k = cleanString(prefix, 128, { message: 'Invalid header prefix' });
   out.replace_headers[k] = cleanString(line, 512, { pattern: /^#(?:SBATCH|BSUB)\s+\S/, message: 'Replacement header must start with #SBATCH or #BSUB' });
  }
 }
 if (Object.hasOwn(entry, 'remove_headers')) {
  out.remove_headers = stringList(entry.remove_headers, presetOverlayLimits.headers, 128, null, 'Invalid remove_headers');
 }
 if (Object.hasOwn(entry, 'job_id_regex')) {
  const pattern = cleanString(entry.job_id_regex, 256, { message: 'Invalid job_id_regex' });
  try { new RegExp(pattern); } catch { throw Error('Invalid job_id_regex regular expression'); }
  out.job_id_regex = pattern;
 }
 if (Object.hasOwn(entry, 'confinement_mode')) {
  if (!['auto', 'direct', 'strict'].includes(entry.confinement_mode)) throw Error('Invalid confinement_mode');
  out.confinement_mode = entry.confinement_mode;
 }
 return out;
}

export function validatePresetOverlay(raw, defaultBaseRevision = '0.3.6') {
 if (raw === null) {
  return { schemaVersion: PRESET_OVERLAY_SCHEMA_VERSION, revision: 0, baseRevision: defaultBaseRevision, engines: {}, schedulers: {} };
 }
 const record = plainObject(raw, 'Preset overlay must be an object');
 if (record.schemaVersion !== PRESET_OVERLAY_SCHEMA_VERSION) {
  throw Error('Unsupported preset overlay schemaVersion');
 }
 if (!Number.isSafeInteger(record.revision) || record.revision < 0) {
  throw Error('Invalid preset overlay revision');
 }
 const baseRevision = cleanString(record.baseRevision, presetOverlayLimits.baseRevision, { message: 'Invalid preset overlay baseRevision' });
 const enginesRaw = plainObject(record.engines ?? {}, 'Invalid engines map');
 const schedulersRaw = plainObject(record.schedulers ?? {}, 'Invalid schedulers map');
 if (Object.keys(enginesRaw).length > presetOverlayLimits.engines) throw Error('Too many engine overlays');
 if (Object.keys(schedulersRaw).length > presetOverlayLimits.schedulers) throw Error('Too many scheduler overlays');
 const engines = {};
 for (const [k, v] of Object.entries(enginesRaw)) {
  const key = cleanString(k, 128, { pattern: idPattern, message: 'Invalid engine identifier: ' + k });
  engines[key] = validateEngineOverlay(v);
 }
 const schedulers = {};
 for (const [k, v] of Object.entries(schedulersRaw)) {
  const key = cleanString(k, 128, { pattern: idPattern, message: 'Invalid scheduler target identifier: ' + k });
  schedulers[key] = validateSchedulerOverlay(v);
 }
 return { schemaVersion: PRESET_OVERLAY_SCHEMA_VERSION, revision: record.revision, baseRevision, engines, schedulers };
}

function canonical(value) {
 if (Array.isArray(value)) return value.map(canonical);
 if (value && typeof value === 'object') {
  const out = {};
  for (const key of Object.keys(value).sort()) out[key] = canonical(value[key]);
  return out;
 }
 return value;
}

const SHA256_K = new Uint32Array([
 0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Hex(text) {
 const bytes = new TextEncoder().encode(text);
 const bitLen = bytes.length * 8;
 const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
 const buf = new Uint8Array(padLen);
 buf.set(bytes);
 buf[bytes.length] = 0x80;
 const view = new DataView(buf.buffer);
 view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
 view.setUint32(padLen - 4, bitLen >>> 0, false);
 let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
 let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
 const w = new Uint32Array(64);
 const r = (x, n) => (x >>> n) | (x << (32 - n));
 for (let off = 0; off < padLen; off += 64) {
  for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
  for (let i = 16; i < 64; i++) {
   const s0 = r(w[i - 15], 7) ^ r(w[i - 15], 18) ^ (w[i - 15] >>> 3);
   const s1 = r(w[i - 2], 17) ^ r(w[i - 2], 19) ^ (w[i - 2] >>> 10);
   w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
  }
  let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
  for (let i = 0; i < 64; i++) {
   const S1 = r(e, 6) ^ r(e, 11) ^ r(e, 25);
   const ch = (e & f) ^ (~e & g);
   const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
   const S0 = r(a, 2) ^ r(a, 13) ^ r(a, 22);
   const maj = (a & b) ^ (a & c) ^ (b & c);
   const t2 = (S0 + maj) >>> 0;
   h = g; g = f; f = e; e = (d + t1) >>> 0;
   d = c; c = b; b = a; a = (t1 + t2) >>> 0;
  }
  h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
  h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
 }
 return [h0, h1, h2, h3, h4, h5, h6, h7].map(n => n.toString(16).padStart(8, '0')).join('');
}

export function computeOverlayPatchSha256(overlay) {
 const payload = { engines: overlay?.engines ?? {}, schedulers: overlay?.schedulers ?? {} };
 return sha256Hex(JSON.stringify(canonical(payload)));
}

export function presetOverlayProvenance({ overlay, baseVersion, engine, scheduler, clusterId } = {}) {
 if (!overlay) return null;
 const enginePatch = engine && overlay.engines?.[engine] ? overlay.engines[engine] : null;
 const schedulerKey = [clusterId, scheduler].find(k => k && overlay.schedulers?.[k]);
 const schedulerPatch = schedulerKey ? overlay.schedulers[schedulerKey] : null;
 const overridden_fields = [
  ...(enginePatch ? Object.keys(enginePatch).map(f => `engine.${engine}.${f}`) : []),
  ...(schedulerPatch ? Object.keys(schedulerPatch).map(f => `scheduler.${schedulerKey}.${f}`) : []),
 ].sort();
 if (!overridden_fields.length) return null;
 return {
  base_version: String(baseVersion || overlay.baseRevision || 'unknown'),
  overlay_revision: overlay.revision ?? 0,
  patch_sha256: computeOverlayPatchSha256(overlay),
  overridden_fields,
 };
}
