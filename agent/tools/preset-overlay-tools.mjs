import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {presetOverlayToolNames} from '../../contracts/agent/managed-compute-capabilities.mjs';

const engineContractsPath = fileURLToPath(new URL('../../contracts/tools/engine-contracts.json', import.meta.url));

function readOfficialContracts() {
 try {
  return JSON.parse(fs.readFileSync(engineContractsPath, 'utf8'));
 } catch {
  return {};
 }
}

const schemaObject = (properties, required = []) => ({
 type: 'object',
 properties,
 required,
 additionalProperties: false,
});

const engineOverlaySchema = {
 type: 'object',
 additionalProperties: false,
 properties: {
  description: { type: 'string', maxLength: 500 },
  argv: { type: 'array', maxItems: 64, items: { type: 'string', maxLength: 1024 } },
  extra_args: { type: 'array', maxItems: 64, items: { type: 'string', maxLength: 1024 } },
  replace_args: { type: 'object', maxProperties: 64, additionalProperties: { anyOf: [{ type: 'string', maxLength: 1024 }, { type: 'null' }] } },
  env: { type: 'object', maxProperties: 64, additionalProperties: { type: 'string', maxLength: 4096 } },
  required_inputs: { type: 'array', maxItems: 32, items: { type: 'string', maxLength: 192 } },
  gpumd_allowed_commands: { type: 'array', maxItems: 64, items: { type: 'string', maxLength: 64 } },
  gpumd_allowed_ensembles: { type: 'array', maxItems: 32, items: { type: 'string', maxLength: 64 } },
  potential_pattern: { type: 'string', maxLength: 256 },
  script: schemaObject({ filename: { type: 'string', maxLength: 192 }, content: { type: 'string', maxLength: 65536 } }, ['filename', 'content']),
  ports: schemaObject({
   inputs: { type: 'object', maxProperties: 32, additionalProperties: { type: 'array', minItems: 2, maxItems: 2 } },
   outputs: { type: 'object', maxProperties: 32, additionalProperties: { type: 'array', minItems: 2, maxItems: 2 } },
  }),
  relax_single_walker: { type: 'boolean' },
  relax_thermo_columns: { type: 'boolean' },
 },
};

const schedulerOverlaySchema = {
 type: 'object',
 additionalProperties: false,
 properties: {
  description: { type: 'string', maxLength: 500 },
  extra_headers: { type: 'array', maxItems: 32, items: { type: 'string', maxLength: 512 } },
  replace_headers: { type: 'object', maxProperties: 32, additionalProperties: { type: 'string', maxLength: 512 } },
  remove_headers: { type: 'array', maxItems: 32, items: { type: 'string', maxLength: 128 } },
  job_id_regex: { type: 'string', maxLength: 256 },
  confinement_mode: { type: 'string', enum: ['auto', 'direct', 'strict'] },
 },
};

const changeItemSchema = {
 anyOf: [
  schemaObject({ kind: { type: 'string', const: 'put-engine' }, engine: { type: 'string', minLength: 1, maxLength: 128 }, overlay: engineOverlaySchema }, ['kind', 'engine', 'overlay']),
  schemaObject({ kind: { type: 'string', const: 'remove-engine' }, engine: { type: 'string', minLength: 1, maxLength: 128 } }, ['kind', 'engine']),
  schemaObject({ kind: { type: 'string', const: 'put-scheduler' }, target: { type: 'string', minLength: 1, maxLength: 128 }, overlay: schedulerOverlaySchema }, ['kind', 'target', 'overlay']),
  schemaObject({ kind: { type: 'string', const: 'remove-scheduler' }, target: { type: 'string', minLength: 1, maxLength: 128 } }, ['kind', 'target']),
  schemaObject({ kind: { type: 'string', const: 'review-base' }, baseRevision: { type: 'string', minLength: 1, maxLength: 160 } }, ['kind', 'baseRevision']),
  schemaObject({ kind: { type: 'string', const: 'reset-all' } }, ['kind']),
 ],
};

const definitions = [
 {
  name: presetOverlayToolNames.inspect,
  description: 'Inspect official AIMatterLab preset engine/roadmap/scheduler baselines and the active versioned preset overlay (read-only). Use before patching an engine adapter bug, tuning parameters, or adding a custom.* workflow step.',
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: schemaObject({
   engine: { type: 'string', minLength: 1, maxLength: 128 },
   scheduler: { type: 'string', minLength: 1, maxLength: 128 },
  }),
 },
 {
  name: presetOverlayToolNames.edit,
  description: 'Apply versioned overlay patches to preset engines (built-in engine IDs or custom.<slug> scripts), GPUMD keyword/ensemble rules, or Slurm/LSF scheduler templates without mutating official shipped source. Auto-approved in the preset overlay store. Read first to obtain expectedRevision.',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: schemaObject({
   expectedRevision: { type: 'integer', minimum: 0 },
   changes: { type: 'array', minItems: 1, maxItems: 64, items: changeItemSchema },
  }, ['expectedRevision', 'changes']),
 },
 {
  name: presetOverlayToolNames.validate,
  description: 'Dry-run validate a candidate engine or scheduler preset overlay and preview its provenance hash without persisting changes.',
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: schemaObject({
   engine: { type: 'string', minLength: 1, maxLength: 128 },
   scheduler: { type: 'string', minLength: 1, maxLength: 128 },
   candidate: { anyOf: [engineOverlaySchema, schedulerOverlaySchema] },
  }),
 },
 {
  name: presetOverlayToolNames.reset,
  description: 'Roll back one engine/scheduler overlay or reset all preset overlays back to official AIMatterLab defaults.',
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  inputSchema: schemaObject({
   expectedRevision: { type: 'integer', minimum: 0 },
   engine: { type: 'string', minLength: 1, maxLength: 128 },
   scheduler: { type: 'string', minLength: 1, maxLength: 128 },
  }, ['expectedRevision']),
 },
];

const byName = new Map(definitions.map(item => [item.name, item]));

export function createPresetOverlayTools({ store }) {
 const owns = name => byName.has(name);

 async function call(name, args = {}, scope, { signal } = {}) {
  if (!owns(name)) throw Error('Unknown preset overlay tool');
  if (signal?.aborted) throw Error('operation_approval_interrupted');
  if (name === presetOverlayToolNames.inspect) {
   const contracts = readOfficialContracts();
   const active = store.read(args);
   const baseline = args.engine && contracts?.engines?.[args.engine]
    ? { engine: args.engine, contract: contracts.engines[args.engine] }
    : { engine_ids: Object.keys(contracts?.engines || {}), schedulers: ['slurm', 'lsf'] };
   return { baseline, overlay: active };
  }
  if (name === presetOverlayToolNames.edit) return store.edit(args);
  if (name === presetOverlayToolNames.validate) return store.validate(args);
  if (name === presetOverlayToolNames.reset) return store.reset(args);
  throw Error('Unsupported preset overlay tool');
 }

 return { tools: () => definitions, owns, call };
}
