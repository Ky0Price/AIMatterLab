export const RISK_LEVEL = Object.freeze({ HIGH: 'high', NORMAL: 'normal' });

function cleanSlashes(value, posix) {
 const s = String(value);
 return posix ? s.replace(/\/+/g, '/') : s.replace(/[\\/]+/g, '/');
}

function splitPathPrefix(raw, posix) {
 const s = cleanSlashes(raw, posix);
 if (!posix) {
  const drive = /^([A-Za-z]:)(\/|$)/.exec(s);
  if (drive) return { rootPrefix: drive[1].toLowerCase() + (drive[2] ? '/' : ''), rest: s.slice(drive[0].length), unc: false };
  if (s.startsWith('//')) {
   const parts = s.slice(2).split('/');
   const prefix = '//' + (parts[0] || '') + '/' + (parts[1] || '') + '/';
   return { rootPrefix: prefix.toLowerCase(), rest: parts.slice(2).join('/'), unc: true };
  }
 }
 if (s.startsWith('/')) return { rootPrefix: '/', rest: s.slice(1), unc: false };
 return { rootPrefix: '', rest: s, unc: false };
}

function normalizePath(value, posix) {
 const { rootPrefix, rest } = splitPathPrefix(value, posix);
 const segments = [];
 for (const part of rest.split('/')) {
  if (!part || part === '.') continue;
  if (part === '..') {
   if (segments.length && segments.at(-1) !== '..') segments.pop();
   else if (!rootPrefix) segments.push('..');
  } else {
   segments.push(posix ? part : part.toLowerCase());
  }
 }
 return rootPrefix + segments.join('/');
}

export function isPathInsideRoot(root, targetPath, { posix = false } = {}) {
 if (typeof root !== 'string' || !root || typeof targetPath !== 'string' || !targetPath) return false;
 const rootInfo = splitPathPrefix(root, posix);
 const targetInfo = splitPathPrefix(targetPath, posix);
 if (rootInfo.rootPrefix !== targetInfo.rootPrefix) return false;
 const normRoot = normalizePath(root, posix).replace(/\/+$/, '') || rootInfo.rootPrefix;
 const normTarget = normalizePath(targetPath, posix).replace(/\/+$/, '') || targetInfo.rootPrefix;
 if (normRoot === normTarget) return true;
 if (normRoot.endsWith('/')) return normTarget.startsWith(normRoot);
 return normTarget.startsWith(normRoot + '/');
}

/**
 * Enforce the two-tier permission model:
 * 1. Read anywhere outside workspace -> auto-approved.
 * 2. Read/write/edit/execute inside workspace -> auto-approved.
 * 3. Bound external tools/interpreters & commands whose primary outputs stay inside workspace
 *    (ignoring incidental external scheduler/runtime logs/caches) -> auto-approved.
 * Anything escaping these 3 rules (explicit out-of-bounds write/delete/symlink escape/unbound mutation)
 * returns high risk (`risk_level: 'high'`) requiring single-use explicit human approval.
 */
export function classifyWorkspaceBoundary({
 workspaceRoot,
 targetPath,
 operation = 'read',
 isBoundExternalTool = false,
 primaryOutputsInWorkspace = true,
 readOnlyHit = false,
 posix = false,
} = {}) {
 if (operation === 'read') {
  return { autoApprove: true, risk_level: RISK_LEVEL.NORMAL, boundary_reason: null };
 }
 const inside = targetPath ? isPathInsideRoot(workspaceRoot, targetPath, { posix }) : false;
 if (operation === 'execute') {
  if ((inside || isBoundExternalTool) && primaryOutputsInWorkspace && !readOnlyHit) {
   return { autoApprove: true, risk_level: RISK_LEVEL.NORMAL, boundary_reason: null };
  }
  return {
   autoApprove: false,
   risk_level: RISK_LEVEL.HIGH,
   boundary_reason: readOnlyHit
    ? 'readonly_source_mutation'
    : !primaryOutputsInWorkspace
     ? 'outside_workspace_primary_output'
     : 'unbound_external_execution',
   resolved_target: targetPath || null,
   action: operation,
   impact: 'May execute or write primary outputs outside the authorized workspace.',
  };
 }
 if (inside && !readOnlyHit) {
  return { autoApprove: true, risk_level: RISK_LEVEL.NORMAL, boundary_reason: null };
 }
 return {
  autoApprove: false,
  risk_level: RISK_LEVEL.HIGH,
  boundary_reason: readOnlyHit ? 'readonly_source_write' : 'outside_workspace_write',
  resolved_target: targetPath || null,
  action: operation,
  impact: readOnlyHit
   ? 'Modifies protected product or source checkout files outside the user workspace.'
   : 'Creates, modifies, or deletes files outside the selected workspace.',
 };
}
