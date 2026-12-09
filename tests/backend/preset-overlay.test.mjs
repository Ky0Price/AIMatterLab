import test from 'node:test';
import assert from 'node:assert/strict';
import {
 computeOverlayPatchSha256,
 presetOverlayProvenance,
 validatePresetOverlay,
} from '../../contracts/workflows/preset-overlay.mjs';
import {createPresetOverlayStore} from '../../backend/main/workspace/preset-overlay-store.mjs';
import {createPresetOverlayTools} from '../../agent/tools/preset-overlay-tools.mjs';
import {createDiagnosticStore, diagnosticAttachmentToolNames} from '../../backend/main/diagnostics/diagnostic-store.mjs';

test('preset overlay store validates, persists CAS edits, previews provenance, and resets cleanly', async () => {
 const rows = new Map();
 const catalog = {
  get: (kind, id) => rows.get(`${kind}:${id}`) ?? null,
  put: (kind, id, value) => { rows.set(`${kind}:${id}`, structuredClone(value)); return value; },
  transaction: fn => fn(),
 };
 const events = [];
 const store = createPresetOverlayStore({
  catalog,
  baseVersion: '0.3.6',
  baseCatalog: { engines: ['gpumd.md', 'hotpp.eval'] },
  notify: e => events.push(e),
 });

 const initial = store.read();
 assert.equal(initial.revision, 0);
 assert.deepEqual(initial.engines, {});
 assert.deepEqual(initial.schedulers, {});

 // Secret environment variables are strictly rejected.
 assert.throws(() => validatePresetOverlay({
  schemaVersion: 1,
  revision: 0,
  baseRevision: '0.3.6',
  engines: { 'gpumd.md': { env: { OPENAI_API_KEY: 'sk-secret' } } },
  schedulers: {},
 }), /Forbidden secret/);

 // Safe non-secret env vars and CLI overrides validate and edit via CAS.
 const tools = createPresetOverlayTools({ store });
 const inspected = await tools.call('inspect_workflow_presets', { engine: 'gpumd.md' });
 assert.equal(inspected.overlay.revision, 0);
 assert.ok(inspected.baseline.engine === 'gpumd.md' || inspected.baseline.engine_ids?.includes('gpumd.md'));

 const validated = await tools.call('validate_workflow_preset', {
  engine: 'gpumd.md',
  candidate: {
   env: { CUDA_HOME: '/usr/local/cuda', TMPDIR: '/scratch/tmp' },
   extra_args: ['--custom-flag'],
   gpumd_allowed_commands: ['dump_restart'],
  },
 });
 assert.equal(validated.valid, true);
 assert.equal(validated.provenance.overridden_fields.includes('engine.gpumd.md.env'), true);

 const edited = await tools.call('edit_workflow_preset', {
  expectedRevision: 0,
  changes: [
   { kind: 'put-engine', engine: 'gpumd.md', overlay: { env: { CUDA_HOME: '/usr/local/cuda' }, relax_thermo_columns: true } },
   { kind: 'put-scheduler', target: 'slurm', overlay: { extra_headers: ['#SBATCH --gpus=1'], confinement_mode: 'auto' } },
  ],
 });
 assert.equal(edited.status, 'saved');
 assert.equal(edited.snapshot.revision, 1);
 assert.equal(events.length, 1);

 // Stale CAS revision triggers conflict cleanly without mutating.
 const conflict = await tools.call('edit_workflow_preset', {
  expectedRevision: 0,
  changes: [{ kind: 'remove-engine', engine: 'gpumd.md' }],
 });
 assert.equal(conflict.status, 'conflict');
 assert.equal(conflict.snapshot.revision, 1);

 const payload = store.activePayload();
 assert.ok(payload);
 const prov = presetOverlayProvenance({ overlay: payload, baseVersion: store.baseRevision, engine: 'gpumd.md', scheduler: 'slurm' });
 assert.equal(prov.overlay_revision, 1);
 assert.equal(prov.patch_sha256, computeOverlayPatchSha256(payload));
 assert.ok(prov.overridden_fields.includes('scheduler.slurm.extra_headers'));

 const reset = await tools.call('reset_workflow_preset', { expectedRevision: 1 });
 assert.equal(reset.status, 'saved');
 assert.equal(store.activePayload(), null);
});

test('diagnostic store redacts secrets, isolates conversation scope, and reads full structured evidence', () => {
 const store = createDiagnosticStore();
 const created = store.create({
  operationRef: '0.3.6@task.execute',
  surface: 'deployment',
  summary: 'NEP validation failed due to token ghp_1234567890abcdef',
  details: { api_key: 'should-redact', stderr: 'Exit code 2 Bearer super-secret-jwt' },
  scope: { provider: 'deepseek', threadId: 't-1', taskId: 'task-1' },
 });
 assert.ok(created.diagnostic_id.startsWith('diag-'));
 assert.equal(created.summary.includes('ghp_1234567890abcdef'), false);

 const readOwn = store.read({ diagnostic_id: created.diagnostic_id }, { provider: 'deepseek', threadId: 't-1' });
 assert.equal(readOwn.details.api_key, '[REDACTED]');
 assert.equal(diagnosticAttachmentToolNames.read, 'read_diagnostic_attachment');

 assert.throws(
  () => store.read({ diagnostic_id: created.diagnostic_id }, { provider: 'codex', threadId: 't-2' }),
  /not found/
 );
});
