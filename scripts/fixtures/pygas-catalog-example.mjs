// The renderer can inspect its current task and edit a draft against the last sample receipt.
function sameFileMap(actual, expected) {
 return !!actual && !!expected && typeof actual === 'object' && !Array.isArray(actual) &&
  Object.keys(actual).length === Object.keys(expected).length &&
  Object.entries(expected).every(([file, digest]) => Object.hasOwn(actual, file) && actual[file] === digest);
}

export function validateCatalogExample(method, payload, task, response) {
 const saved = response.composition;
 const read = method === 'task.pygas.read';
 const initialize = method === 'task.pygas.initialize';
 const save = method === 'task.pygas.save';
 const path = read ? task.composition?.graphPath : saved?.graphPath;
 const keys = ['taskId'];
 if (!initialize && path) keys.push('path');
 if (!read) keys.push('expected', 'catalog_files');
 if (save) keys.push('graph');
 if (!payload || payload.taskId !== task.id || (!initialize && payload.path !== path) ||
     JSON.stringify(Object.keys(payload).sort()) !== JSON.stringify(keys.sort())) {
  throw Error('Invalid sample task or graph path');
 }
 if (!read && (!payload.expected || Object.keys(payload.expected).length !== 2 ||
     payload.expected.journal_sha256 !== saved.expected.journal_sha256 ||
     !sameFileMap(payload.expected.files, saved.expected.files) ||
     !sameFileMap(payload.catalog_files, response.catalog.source.files))) {
  throw Error('Invalid sample revision or catalog');
 }
 if (save && (!Array.isArray(payload.graph?.nodes) || !Array.isArray(payload.graph?.edges) ||
     !payload.graph?.settings || typeof payload.graph.settings !== 'object')) {
  throw Error('Invalid sample graph');
 }
}
