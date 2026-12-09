import {fieldMissing,parameterValue,taskFieldDisplay} from '../../../contracts/workflows/task-fields.mjs';
import {engineFieldDisplay} from '../../../contracts/workflows/engine-field-display.mjs';
import {moduleFields} from '../../ui/task-fields.mjs';

/** Decorate only the existing normalized fields, never the saved task or its values. */
export function displayTaskModules(steps,engine,roadmap,receipt){
 const nodes=new Map((roadmap?.steps||[]).map(node=>[node.id,node]));
 const hasGroup=roadmap?.tool_group!==undefined;
 const external=new Map((receipt?.steps||[]).map(step=>[step.stepId,new Map(step.fields.map(({key,display})=>[key,display]))]));
 return steps.map(step=>{
  const node=nodes.get(step.id),tool=node?.tool||step.tool||engine,recommendations=external.get(step.id);
  return {...step,fields:step.fields.map(field=>{
   const explicit=recommendations?.get(field.key);
   if(taskFieldDisplay(explicit))return {...field,display:explicit};
   if(taskFieldDisplay(field.display))return field;
   const prefix=node?.parameter_field;
   const nativeKey=!prefix?field.key:field.key.startsWith(prefix+'.')?field.key.slice(prefix.length+1):undefined;
   // A registration (including an unresolved one) is not proof of the shipped adapter.
   const hint=!hasGroup&&step.tool_function===undefined&&field.advanced===undefined&&nativeKey&&
    (!node?.tool||!step.tool||node.tool===step.tool)?engineFieldDisplay(tool,nativeKey):undefined;
   return hint?{...field,display:hint}:field;
  })};
 });
}

export function workflowMissingTargets(steps,parameters){
 return steps.flatMap(step=>{
  const {primary,advanced}=moduleFields(step.fields);
  return [...primary,...advanced].filter(field=>fieldMissing(field,parameters)).map(field=>({step,field}));
 });
}

const short=(value,max)=>value.length>max?value.slice(0,max-1)+'…':value;
const basename=path=>path.trim().replace(/[\\/]+$/,'').split(/[\\/]/).at(-1)||'—';

/** Preview only: never substitute a default or expose a whole file path or data object. */
export function moduleFieldValue(field,parameters,t){
 const value=parameterValue(parameters,field.key);
 if(value===undefined||value===null||typeof value==='string'&&!value.trim())return '—';
 const scalar=(item,max=56)=>{
  if(item===null||item===undefined)return '—';
  if(typeof item==='boolean')return t(item?'是':'否');
  if(typeof item==='object')return t('展开查看');
  const text=String(item).trim().replace(/\s+/g,' ');
  return short(/^(?:[a-z]:)?[\\/]/i.test(text)?basename(text):text,max);
 };
 if(typeof value==='string'&&(field.type==='file'||/^(?:[a-z]:)?[\\/]/i.test(value)))return short(basename(value),56);
 if(!Array.isArray(value))return scalar(value);
 if(!value.length)return '—';
 if(field.type==='files'||field.key==='files'||value.every(item=>typeof item==='string'&&/^(?:[a-z]:)?[\\/]/i.test(item))){
  return value.length+' '+t('个文件')+' · '+value.slice(0,2).map(item=>typeof item==='string'?short(basename(item),35):'—').join(', ')+(value.length>2?'…':'');
 }
 if(value.some(Array.isArray)){
  const width=Array.isArray(value[0])?value[0].length:0;
  return value.every(row=>Array.isArray(row)&&row.length===width)?value.length+' × '+width:value.length+' '+t('行');
 }
 if(value.length<=6)return short(value.map(item=>scalar(item,24)).join(', '),90);
 const consecutive=value.every((item,index)=>Number.isSafeInteger(item)&&(index===0||item===value[index-1]+1));
 return value.length+' '+t('项')+' · '+(consecutive?value[0]+'–'+value.at(-1):value.slice(0,3).map(item=>scalar(item,24)).join(', ')+'…');
}
