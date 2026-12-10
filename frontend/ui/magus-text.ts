import catalog from './locales/magus.json';
import {getLanguage} from './i18n';

export const magusOperations=['generate','calculate','search'] as const;
export type MagusOperation=typeof magusOperations[number];
export const magusTemplateSelectionKey=(scope:string)=>JSON.stringify(['magus-template-selection',scope]);
export const magusOperationNames:Readonly<Record<string,string>>={
 generate:'operation.generate',calculate:'operation.calculate',search:'operation.search',validate:'operation.validate',
 doctor:'operation.doctor','explain-error':'operation.explain-error',prepare:'operation.prepare',summary:'operation.summary',
 checkpack:'operation.checkpack',clean:'operation.clean',mutate:'operation.mutate',tool:'operation.tool',test:'operation.test',update:'operation.update',
};
type Message={zh:string;en:string};
const messages:Readonly<Record<string,Message>>=catalog.messages;
const recipes:Readonly<Record<string,Message>>=catalog.recipes;
export function magusText(id:string,values?:Record<string,string|number>){
 const label=Object.hasOwn(messages,id)?messages[id][getLanguage()==='en'?'en':'zh']:id;
 return values?label.replace(/\{(\w+)\}/g,(token,key)=>Object.hasOwn(values,key)?String(values[key]):token):label;
}
export function magusOperationLabel(command:string){
 return Object.hasOwn(magusOperationNames,command)?magusText(magusOperationNames[command]):command;
}
export function magusRecipeLabel(recipe:{id:string;name:string}){
 return Object.hasOwn(recipes,recipe.id)?recipes[recipe.id][getLanguage()==='en'?'en':'zh']:recipe.name;
}
export function magusStatusLabel(status:string){
 return Object.hasOwn(messages,'status.'+status)?magusText('status.'+status):status;
}
export function magusRecipeOperation(id:string):MagusOperation|'other'{
 return magusOperations.find(operation=>id===`magus-${operation}`||id.startsWith(`magus-${operation}-`)||id.startsWith(`magus-native-${operation}-`))??'other';
}
