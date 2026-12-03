export function hasRequestFields(value, allowed, required = allowed) {
 return !!value && typeof value === 'object' && !Array.isArray(value) &&
  !Object.keys(value).some(key => !allowed.includes(key)) &&
  !required.some(key => !Object.hasOwn(value, key));
}
