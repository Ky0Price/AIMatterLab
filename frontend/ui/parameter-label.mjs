export function parameterDisplayLabel(field){
 return field.label || field.key;
}

export function parameterEditNotes(field,manualEdits){
 if(!manualEdits||!Object.hasOwn(manualEdits,field.key))return null;
 return {key:field.key,originalDescription:field.description||null};
}
