import {createHash} from 'node:crypto';
import {
 computeOverlayPatchSha256,
 presetOverlayLimits,
 presetOverlayProvenance,
 validateEngineOverlay,
 validatePresetOverlay,
 validateSchedulerOverlay,
} from '../../../contracts/workflows/preset-overlay.mjs';

const recordKind = 'workflow-preset-overlay';
const recordId = 'profile';
const targetPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function assertTargetId(value, label) {
 if (typeof value !== 'string' || !value.trim() || value.trim().length > 128 || !targetPattern.test(value.trim())) {
  throw Error(`Invalid ${label} identifier`);
 }
 return value.trim();
}

function parseChanges(changes) {
 if (!Array.isArray(changes) || !changes.length || changes.length > presetOverlayLimits.changes) {
  throw Error('Preset overlay edit requires 1 to ' + presetOverlayLimits.changes + ' changes');
 }
 return changes.map(item => {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('Invalid preset overlay change');
  switch (item.kind) {
   case 'put-engine':
    return { kind: 'put-engine', engine: assertTargetId(item.engine, 'engine'), overlay: validateEngineOverlay(item.overlay) };
   case 'remove-engine':
    return { kind: 'remove-engine', engine: assertTargetId(item.engine, 'engine') };
   case 'put-scheduler':
    return { kind: 'put-scheduler', target: assertTargetId(item.target, 'scheduler target'), overlay: validateSchedulerOverlay(item.overlay) };
   case 'remove-scheduler':
    return { kind: 'remove-scheduler', target: assertTargetId(item.target, 'scheduler target') };
   case 'review-base':
    if (typeof item.baseRevision !== 'string' || !item.baseRevision.trim()) throw Error('Invalid baseRevision');
    return { kind: 'review-base', baseRevision: item.baseRevision.trim() };
   case 'reset-all':
    return { kind: 'reset-all' };
   default:
    throw Error('Unsupported preset overlay change kind: ' + String(item.kind));
  }
 });
}

export function createPresetOverlayStore({ catalog, baseVersion = '0.3.6', baseCatalog = {}, notify = () => {} }) {
 const digest = createHash('sha256').update(JSON.stringify(baseCatalog)).digest('hex').slice(0, 16);
 const baseRevision = `${baseVersion}/${digest}`;
 const memory = new Map();
 const getRecord = () => (catalog?.get ? catalog.get(recordKind, recordId) : memory.get(recordId) ?? null);
 const putRecord = value => (catalog?.put ? catalog.put(recordKind, recordId, value) : memory.set(recordId, value));
 const runTx = fn => (catalog?.transaction ? catalog.transaction(fn) : fn());

 const current = () => validatePresetOverlay(getRecord(), baseRevision);
 const hasContent = overlay => Object.keys(overlay.engines).length > 0 || Object.keys(overlay.schedulers).length > 0;

 function compatibility(overlay) {
  const issues = [];
  const knownEngines = Array.isArray(baseCatalog?.engines) ? new Set(baseCatalog.engines) : null;
  if (knownEngines) {
   for (const engineId of Object.keys(overlay.engines)) {
    if (!engineId.startsWith('custom.') && !knownEngines.has(engineId)) {
     issues.push({ kind: 'engine', id: engineId, reason: 'unknown-base-engine' });
    }
   }
  }
  return issues;
 }

 function snapshot(overlay, { engine, scheduler } = {}) {
  const engines = engine
   ? (overlay.engines[engine] ? { [engine]: overlay.engines[engine] } : {})
   : structuredClone(overlay.engines);
  const schedulers = scheduler
   ? (overlay.schedulers[scheduler] ? { [scheduler]: overlay.schedulers[scheduler] } : {})
   : structuredClone(overlay.schedulers);
  return {
   revision: overlay.revision,
   baseRevision,
   previousBaseRevision: overlay.baseRevision === baseRevision || !hasContent(overlay) ? null : overlay.baseRevision,
   engines,
   schedulers,
   issues: compatibility(overlay),
   patchSha256: computeOverlayPatchSha256(overlay),
   provenance: engine || scheduler
    ? presetOverlayProvenance({ overlay, baseVersion: baseRevision, engine, scheduler, clusterId: scheduler })
    : null,
  };
 }

 function read(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid preset overlay read filter');
  const filter = {};
  if (input.engine !== undefined) filter.engine = assertTargetId(input.engine, 'engine');
  if (input.scheduler !== undefined) filter.scheduler = assertTargetId(input.scheduler, 'scheduler target');
  return snapshot(current(), filter);
 }

 function edit(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) {
   throw Error('Preset overlay edit requires expectedRevision and changes');
  }
  const changes = parseChanges(input.changes);
  const result = runTx(() => {
   const old = current();
   if (input.expectedRevision !== old.revision) {
    return { status: 'conflict', snapshot: snapshot(old) };
   }
   const updated = {
    schemaVersion: old.schemaVersion,
    revision: old.revision,
    baseRevision: hasContent(old) ? old.baseRevision : baseRevision,
    engines: structuredClone(old.engines),
    schedulers: structuredClone(old.schedulers),
   };
   for (const change of changes) {
    if (change.kind === 'reset-all') {
     updated.engines = {};
     updated.schedulers = {};
     updated.baseRevision = baseRevision;
    } else if (change.kind === 'review-base') {
     if (change.baseRevision !== baseRevision) return { status: 'conflict', snapshot: snapshot(old) };
     updated.baseRevision = baseRevision;
    } else if (change.kind === 'put-engine') {
     updated.engines[change.engine] = change.overlay;
    } else if (change.kind === 'remove-engine') {
     delete updated.engines[change.engine];
    } else if (change.kind === 'put-scheduler') {
     updated.schedulers[change.target] = change.overlay;
    } else if (change.kind === 'remove-scheduler') {
     delete updated.schedulers[change.target];
    }
   }
   if (Object.keys(updated.engines).length > presetOverlayLimits.engines ||
       Object.keys(updated.schedulers).length > presetOverlayLimits.schedulers) {
    throw Error('Preset overlay exceeds entry capacity limits');
   }
   if (JSON.stringify(updated) === JSON.stringify(old)) {
    return { status: 'saved', snapshot: snapshot(old), changed: false };
   }
   updated.revision = old.revision + 1;
   putRecord(updated);
   return { status: 'saved', snapshot: snapshot(updated), changed: true };
  });
  if (result.changed) notify({ revision: result.snapshot.revision, patchSha256: result.snapshot.patchSha256 });
  return { status: result.status, snapshot: result.snapshot };
 }

 function validate(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid preset overlay validation input');
  const base = current();
  const draft = structuredClone(base);
  let engineId, schedulerId;
  if (input.engine !== undefined) {
   engineId = assertTargetId(input.engine, 'engine');
   if (input.candidate !== undefined) draft.engines[engineId] = validateEngineOverlay(input.candidate);
  } else if (input.scheduler !== undefined) {
   schedulerId = assertTargetId(input.scheduler, 'scheduler target');
   if (input.candidate !== undefined) draft.schedulers[schedulerId] = validateSchedulerOverlay(input.candidate);
  } else if (input.candidate !== undefined) {
   throw Error('Specify engine or scheduler when validating a candidate overlay');
  }
  return {
   valid: true,
   issues: compatibility(draft),
   patchSha256: computeOverlayPatchSha256(draft),
   provenance: presetOverlayProvenance({ overlay: draft, baseVersion: baseRevision, engine: engineId, scheduler: schedulerId, clusterId: schedulerId }),
   preview: snapshot(draft, { engine: engineId, scheduler: schedulerId }),
  };
 }

 function reset(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) {
   throw Error('Preset overlay reset requires expectedRevision');
  }
  const changes = [];
  if (input.engine !== undefined) changes.push({ kind: 'remove-engine', engine: input.engine });
  if (input.scheduler !== undefined) changes.push({ kind: 'remove-scheduler', target: input.scheduler });
  if (!changes.length) changes.push({ kind: 'reset-all' });
  return edit({ expectedRevision: input.expectedRevision, changes });
 }

 function activePayload() {
  const overlay = current();
  if (!hasContent(overlay)) return null;
  return {
   schemaVersion: overlay.schemaVersion,
   revision: overlay.revision,
   baseRevision,
   patchSha256: computeOverlayPatchSha256(overlay),
   engines: structuredClone(overlay.engines),
   schedulers: structuredClone(overlay.schedulers),
  };
 }

 return { baseRevision, read, edit, validate, reset, activePayload };
}
