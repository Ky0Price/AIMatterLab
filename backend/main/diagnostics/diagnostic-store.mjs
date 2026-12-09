import {createHash, randomUUID} from 'node:crypto';
import {redactTranscriptText} from '../../../contracts/agent/transcript-sanitizer.mjs';

export const diagnosticAttachmentToolNames = Object.freeze({
 read: 'read_diagnostic_attachment',
});

function sanitizeValue(value, depth = 0) {
 if (depth > 8) return '[truncated]';
 if (typeof value === 'string') return redactTranscriptText(value).slice(0, 16000);
 if (Array.isArray(value)) return value.slice(0, 128).map(item => sanitizeValue(item, depth + 1));
 if (value && typeof value === 'object') {
  const out = {};
  for (const [k, v] of Object.entries(value).slice(0, 64)) {
   if (/password|token|secret|private_key|api_key|credential/i.test(k)) {
    out[k] = '[REDACTED]';
   } else {
    out[k] = sanitizeValue(v, depth + 1);
   }
  }
  return out;
 }
 return value;
}

export function createDiagnosticStore({ maxEntries = 128, now = Date.now, uuid = randomUUID } = {}) {
 const entries = new Map();

 function create({ operationRef = null, surface = 'general', summary = '', details = null, scope = null } = {}) {
  const cleanSummary = redactTranscriptText(String(summary || 'Diagnostic context attached')).trim().slice(0, 1000);
  const diagnostic_id = 'diag-' + uuid();
  const created_at = now();
  const sanitizedDetails = sanitizeValue(details);
  const evidencePayload = JSON.stringify({ operationRef, surface, summary: cleanSummary, details: sanitizedDetails });
  const evidence_ref = 'sha256:' + createHash('sha256').update(evidencePayload).digest('hex');
  const record = {
   diagnostic_id,
   operation_ref: typeof operationRef === 'string' ? operationRef.slice(0, 200) : null,
   surface: typeof surface === 'string' && surface.trim() ? surface.trim().slice(0, 120) : 'general',
   summary: cleanSummary,
   evidence_ref,
   created_at,
   details: sanitizedDetails,
   scope: scope && typeof scope === 'object' ? { provider: scope.provider ?? null, threadId: scope.threadId ?? null, taskId: scope.taskId ?? null } : null,
  };
  if (entries.size >= maxEntries) {
   entries.delete(entries.keys().next().value);
  }
  entries.set(diagnostic_id, record);
  return {
   diagnostic_id,
   operation_ref: record.operation_ref,
   surface: record.surface,
   summary: record.summary,
   evidence_ref: record.evidence_ref,
   created_at: record.created_at,
  };
 }

 function ownsScope(record, scope) {
  if (!record.scope?.threadId) return true;
  if (!scope?.threadId) return false;
  return record.scope.provider === scope.provider && record.scope.threadId === scope.threadId;
 }

 function read({ diagnostic_id } = {}, scope = null) {
  if (typeof diagnostic_id !== 'string' || !diagnostic_id.trim()) {
   throw Error('Provide a valid diagnostic_id');
  }
  const record = entries.get(diagnostic_id.trim());
  if (!record || !ownsScope(record, scope)) {
   throw Error('Diagnostic attachment not found for this conversation');
  }
  const { scope: _scope, ...publicRecord } = record;
  return structuredClone(publicRecord);
 }

 function list(scope = null) {
  return [...entries.values()]
   .filter(row => ownsScope(row, scope))
   .map(({ diagnostic_id, operation_ref, surface, summary, evidence_ref, created_at }) => ({
    diagnostic_id, operation_ref, surface, summary, evidence_ref, created_at,
   }));
 }

 return { create, read, list };
}
