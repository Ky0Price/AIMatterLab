const selectorFields = ['from', 'kind', 'button', 'to'];

export function formatOperationReference(version, operationId) {
 return `${version}@${operationId}`;
}

export function parseOperationReference(value) {
 if (typeof value !== 'string') return undefined;
 const input = value.trim();
 const reference = input.match(/\[([^\[\]]+)\]$/)?.[1]
  ?? input.replace(/^(?:(?:操作|报错|错误)编号|(?:Operation|Error) reference)[\s:：]+/i, '');
 const match = /^(?:[vV]?(\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)@)?([a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+)$/.exec(reference);
 if (!match) return undefined;
 const [, version, operationId] = match;
 return version === undefined ? {operationId} : {operationId, version};
}

export function operationTransitionKey(selector) {
 return JSON.stringify(selectorFields.map(field => selector[field]));
}

export function operationBindings(registry) {
 const owners = new Map();
 return Object.entries(registry).map(([id, value]) => {
  if (parseOperationReference(id)?.operationId !== id) throw Error('Invalid frontend operation ID ' + id);
  const selectors = Array.isArray(value) ? value : [value];
  if (!selectors.length) throw Error('Frontend operation has no selectors: ' + id);
  for (const selector of selectors) {
   if (!selector || typeof selector !== 'object' || Object.keys(selector).length !== selectorFields.length
     || !selectorFields.every(field => Object.hasOwn(selector, field) && typeof selector[field] === 'string' && selector[field].trim())) {
    throw Error('Invalid transition selector for frontend operation ' + id);
   }
   const key = operationTransitionKey(selector);
   if (owners.has(key)) throw Error(`Transition selector shared by frontend operations ${owners.get(key)} and ${id}: ${key}`);
   owners.set(key, id);
  }
  return [id, selectors];
 });
}
