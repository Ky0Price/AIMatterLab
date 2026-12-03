import {engineContracts} from '../tools/engine-contracts.mjs';
import {linuxPath} from '../transport-policy.mjs';
import {fieldPath, isWorkflowReferenceKey, parameterValue, setParameter} from './task-fields.mjs';

const absolute = value => typeof value==='string' && /^(?:[a-z]:[\\/]|\/|~\/)/i.test(value);
const basename = value => value.split(/[\\/]/).at(-1);
const fileValues = value => (Array.isArray(value)?value:[value]).filter(item=>typeof item==='string'&&item);
const equal = (left,right) => JSON.stringify(left)===JSON.stringify(right);

const isFile=field=>field.type==='file'||field.type==='files';

function engineInputFields(contract){
 const fields=new Set();
 for(const key of contract?.input_file_parameters||[]){
  fields.add(key);
  for(const alias of contract.aliases?.[key]||[])fields.add(alias);
 }
 for(const [group,schema] of Object.entries(contract?.parameter_groups||{})){
  for(const key of [...(schema.input_file_parameters||[]), ...(schema.input_file_list_parameters||[])])fields.add(group+'.'+key);
 }
 return fields;
}

/** A reference designation may not override the engine's registered controls or manifest. */
export function workflowReferenceKeys(steps,engine){
 const references=[];
 for(const step of steps||[])for(const field of step?.fields||[]){
  if(field.reference_only===true&&isFile(field)&&isWorkflowReferenceKey(field.key))references.push(field.key);
 }
 if(!references.length)return new Set();
 const contract=engineContracts.engines[engine];
 const controls=engineInputFields(contract);
 for(const key of ['engine','files','validation','cv_size','cutoff','walkers','sampling',...(contract?.required_parameters||[]),
  ...Object.keys(contract?.choices||{}),...Object.keys(contract?.aliases||{}),...Object.values(contract?.aliases||{}).flat()])controls.add(key);
 for(const [group,schema] of Object.entries(contract?.parameter_groups||{})){
  for(const key of schema.allowed_keys||[])controls.add(group+'.'+key);
 }
 return new Set(references.filter(key=>![...controls].some(control=>key===control||key.startsWith(control+'.')||control.startsWith(key+'.'))));
}

function inputFields(steps, engine){
 const fields=new Set(),references=workflowReferenceKeys(steps,engine);
 for(const step of steps||[])for(const field of step?.fields||[]){
  if(isFile(field)&&!references.has(field.key)&&field.key!=='files'&&!['output','output_file','output_path'].includes(field.key.split('.').at(-1)))fields.add(field.key);
 }
 for(const key of engineInputFields(engineContracts.engines[engine]))fields.add(key);
 return fields;
}

/** Remove only annotated provenance from the adapter's copy of the parameters. */
export function executionWorkflowParameters(steps,engine,parameters){
 const references=workflowReferenceKeys(steps,engine);
 if(!references.size)return parameters;
 const result=structuredClone(parameters);
 for(const field of references){
  const parents=[];
  let value=result;
  const parts=fieldPath(field);
  for(const key of parts.slice(0,-1)){
   if(!value||typeof value!=='object'||Array.isArray(value)||!Object.hasOwn(value,key))break;
   parents.push([value,key]);
   value=value[key];
  }
  const key=parts.at(-1);
  if(parents.length!==parts.length-1||!value||typeof value!=='object'||Array.isArray(value)||!Object.hasOwn(value,key))continue;
  const reference=value[key];
  if(reference!=null&&typeof reference!=='string'&&!(Array.isArray(reference)&&reference.every(item=>typeof item==='string')))continue;
  delete value[key];
  for(const [owner,key] of parents.reverse()){
   if(Object.keys(owner[key]).length)break;
   delete owner[key];
  }
 }
 return result;
}

export function workflowInputPathKey(value){
 return typeof value==='string'&&/^[a-z]:[\\/]/i.test(value)&&!value.includes('\0')?linuxPath(value):value;
}

/** Keep the originally selected spelling for each exact logical path. */
export function uniqueWorkflowInputPaths(files){
 const seen=new Set();
 return files.filter(file=>{
  const key=workflowInputPathKey(file);
  if(seen.has(key))return false;
  seen.add(key);
  return true;
 });
}

function resolveFile(value,files){
 if(typeof value!=='string'||!value)return value;
 if(absolute(value)){
  const expected=workflowInputPathKey(value);
  return files.find(file=>workflowInputPathKey(file)===expected)??value;
 }
 if(basename(value)!==value)return value;
 const matches=files.filter(file=>basename(file)===value);
 return matches.length===1?matches[0]:value;
}

/** Display relations that the saved input binding also applies when a role is edited. */
export function workflowInputRoles(steps,parameters){
 const raw=parameters.files;
 /** @type {Map<string,{key:string,value:string}[]>} */
 const roles=new Map();
 if(!Array.isArray(raw)||raw.some(file=>typeof file!=='string'))return roles;
 const files=uniqueWorkflowInputPaths(raw);
 const listed=new Set(files);
 for(const key of inputFields(steps,parameters.engine)){
  for(const value of new Set(fileValues(parameterValue(parameters,key)))){
   const resolved=resolveFile(value,files);
   if(!absolute(resolved)||!listed.has(resolved))continue;
   const fields=roles.get(resolved)||[];
   fields.push({key,value});
   roles.set(resolved,fields);
  }
 }
 return roles;
}

/** Keep named input fields and the engine's input list on the same saved paths. */
export function bindWorkflowInputFields(steps,parameters,{previous,changes,manifestAuthoritative=false}={}){
 if(parameters.files!==undefined&&(!Array.isArray(parameters.files)||parameters.files.some(file=>typeof file!=='string')))return parameters;
 let result=parameters;
 const fields=inputFields(steps,parameters.engine),oldFiles=uniqueWorkflowInputPaths(fileValues(previous?.files));
 const original=parameters.files||[],files=uniqueWorkflowInputPaths(original);
 const edited=new Set(Object.keys(changes||{}));
 const explicitlyChanged=[...edited].some(key=>key==='files'||key.startsWith('files.'));
 const rebindAll=!previous||previous.engine!==parameters.engine;
 const contract=engineContracts.engines[parameters.engine];
 if(previous?.engine===parameters.engine&&edited.size){
  for(const [canonical,paths] of Object.entries(contract?.aliases||{})){
   const aliases=[...new Set([canonical,...paths])], changed=aliases.filter(key=>edited.has(key));
   if(changed.length!==1)continue;
   const key=changed[0], file=(contract.input_file_parameters||[]).includes(canonical);
   const compare=value=>file?resolveFile(value,oldFiles):value;
   const previousValue=compare(parameterValue(previous,key));
   if(previousValue==null||previousValue==='')continue;
   for(const alias of aliases){
    if(alias===key||!equal(compare(parameterValue(previous,alias)),previousValue))continue;
    result=setParameter(result,alias,parameterValue(result,key));
    edited.add(alias);
   }
  }
 }
 if(!rebindAll&&!explicitlyChanged&&![...edited].some(key=>fields.has(key)))return result;
 const fileKeys=new Set(files.map(workflowInputPathKey)),oldKeys=new Set(oldFiles.map(workflowInputPathKey));
 const resolved=new Map(),selected=new Map();
 for(const key of fields){
  const value=parameterValue(result,key);
  if(value==null&&!edited.has(key))continue;
  const normalized=Array.isArray(value)?value.map(item=>resolveFile(item,files)):resolveFile(value,files);
  let next=normalized;
  if(explicitlyChanged&&!edited.has(key)){
   const removed=item=>{const path=workflowInputPathKey(resolveFile(item,oldFiles));return oldKeys.has(path)&&!fileKeys.has(path);};
   next=Array.isArray(normalized)?normalized.filter(item=>!removed(item)):removed(normalized)?null:normalized;
  }
  const editedOrNew=rebindAll||edited.has(key);
  for(const item of fileValues(next).filter(absolute)){
   const path=workflowInputPathKey(item);
   if(!selected.has(path)&&(fileKeys.has(path)||editedOrNew&&!manifestAuthoritative))selected.set(path,item);
  }
  if(editedOrNew||explicitlyChanged)resolved.set(key,next);
 }
 const replaced=new Set();
 if(previous)for(const key of resolved.keys()){
  if(!edited.has(key))continue;
  const previousValues=fileValues(parameterValue(previous,key)).map(item=>resolveFile(item,oldFiles));
  for(const item of previousValues){
   const path=workflowInputPathKey(item);
   if(oldKeys.has(path)&&!selected.has(path))replaced.add(path);
  }
 }
 for(const [key,value] of resolved)if(!equal(value,parameterValue(result,key)))result=setParameter(result,key,value);
 const combined=uniqueWorkflowInputPaths([...files.filter(file=>!replaced.has(workflowInputPathKey(file))),...selected.values()]);
 if(combined.length!==original.length||combined.some((item,index)=>item!==original[index]))result={...result,files:combined};
 return result;
}
