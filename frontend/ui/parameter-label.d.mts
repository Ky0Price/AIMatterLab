export function parameterDisplayLabel(field:{key:string;label:string}):string;
export function parameterEditNotes(field:{key:string;description?:string},manualEdits?:Readonly<Record<string,number>>):
 {key:string;originalDescription:string|null}|null;
