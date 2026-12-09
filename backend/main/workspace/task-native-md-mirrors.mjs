import {isFieldKey,parameterValue} from '../../../contracts/workflows/task-fields.mjs';
import {gpumdThermostatOperands} from '../../../contracts/workflows/scientific-gpumd-view.mjs';
import {readOperand} from '../../../contracts/workflows/scientific-native-text.mjs';

const temperature=['temperature','temperature_K','temperature_k'];
const timeStep=['time_step_fs','timestep_fs'];
const steps=['steps','n_steps'];
const aliases={temperature,'time-step':timeStep,'run-steps':steps,pressure:['pressure','pressure_GPa'],
 'velocity-initialization':['velocity_temperature_K'],trajectory:['dump_exyz']};
const overlaps=(a,b)=>!!a&&!!b&&(a===b||a.startsWith(b+'.')||b.startsWith(a+'.'));
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const legacy=[...steps,...timeStep,...temperature,'ensemble','duration_ps','md'];
const mdOwn=(value,key)=>object(value)&&Object.hasOwn(value,key);
// Use the same executed stages as the worker, not the display's pending
// stages or its recovery of individual clauses from an invalid directive.
function operands(text,graph,fixedInterval){
 const uses={temperature:[],'time-step':[]};
 let dt,ensemble,validDt=false,ensembleCount=0,invalid=/\r(?!\n)/.test(text);
 for(const [index,raw] of text.split(/\r?\n/).entries()){
  const words=[],line=index+1;
  for(const word of raw.match(/[^ \t\v\f]+/g)||[]){
   if(word.startsWith('#'))break;
   if(/[#\s\x00-\x1f\x7f\x85]/.test(word))invalid=true;
   words.push(word);
  }
  const [command]=words;
  const operand=(i,syntax='number')=>({line,operand:i,value:readOperand(words[i],syntax)});
  if(command==='time_step'){
   dt=words.length===2?operand(1):undefined;
   validDt=operand(1).value>0&&(words.length===2||words.length===3&&operand(2).value>0);
  }else if(command==='ensemble'){
   ensembleCount++;
   const targets=gpumdThermostatOperands(words);
   ensemble={known:!!targets,values:targets?.map(i=>operand(i))};
  }else if(command==='run'){
   if(words.length!==2||operand(1,'positive-integer').value===undefined||(graph&&(!validDt||!ensemble))||
      (fixedInterval&&!(dt?.value>0)))invalid=true;
   uses['time-step'].push(dt);
   uses.temperature.push(ensembleCount<=1?ensemble:undefined);
   ensembleCount=0;
  }
 }
 return {uses,invalid};
}

function mirrorCandidates(task,inv,id){
 const scope=inv.node?.parameter_field, value=scope?parameterValue(task.parameters,scope):task.parameters;
 const keys=aliases[id], extra=inv.node&&['time-step','run-steps'].includes(id)?['duration_ps']:[];
 const checked=inv.node?keys:id==='temperature'?['temperature']:id==='time-step'?['time_step_fs']:keys;
 const fields=(task.steps||[]).flatMap(step=>(step?.fields||[]).map(field=>({step,field})));
 const candidates=new Map();
 for(const [prefix,record] of [['',value],['md.',value?.md]])for(const key of [...keys,...extra]){
  if(mdOwn(record,key)&&(!inv.node||scope||prefix||legacy.includes(key)))
   candidates.set((scope?scope+'.':'')+prefix+key,{value:record[key],checked:checked.includes(key)});
 }
 // Group parameters override at the worker and cannot be edited here.
 const frozen=inv.registered?.pinnedParameters;
 for(const [prefix,record] of [['',frozen],['md.',frozen?.md]])for(const key of [...keys,...extra]){
  if(mdOwn(record,key))candidates.set((scope?scope+'.':'')+prefix+key,{value:record[key],checked:false});
 }
 // An explicitly shown concept can still conflict without being one of the
 // worker's scalar aliases. List it, but don't invent a stage mapping for it.
 for(const field of inv.options.fields||[]){
  if(field.reference_only||!isFieldKey(field.key)||scope&&!field.key.startsWith(scope+'.'))continue;
  const local=scope?field.key.slice(scope.length+1):field.key;
  const declared={
   'time-step':['dynamics.dt_fs','dynamics.time_step_fs'],temperature:['dynamics.temperature','dynamics.temperature_K'],
   pressure:['dynamics.pressure_GPa'],'run-steps':['dynamics.steps'],'velocity-initialization':['dynamics.velocity_temperature_K'],
   trajectory:['dynamics.dump_exyz','trajectory.interval_steps'],
  }[id];
  if((declared.includes(local)||[...keys,...extra].some(key=>local===key||local==='md.'+key))&&!candidates.has(field.key))
   candidates.set(field.key,{value:parameterValue(task.parameters,field.key),checked:false});
 }
 return [...candidates].map(([key,entry])=>({key,...entry,forms:fields.filter(({field})=>overlaps(field.key,key))}));
}

function privateScalar(task,inv,{key,forms},unit){
 const graph=task.roadmap,own=inv.node;
 // A graph's implicit legacy MD object is global, including when the task's
 // independent invocation shares that engine. Only an explicit per-node scope
 // (or an isolated standalone job) proves that writing the scalar won't fan out.
 if(own&&!own.parameter_field||graph?.resources.some(resource=>overlaps(resource.field,key))||
   graph?.steps.some(node=>node.id!==own?.id&&(overlaps(node.parameter_field,key)||!node.parameter_field&&node.tool==='gpumd.md'&&
    legacy.some(legacyKey=>overlaps(legacyKey,key))))||own&&typeof task.parameters?.engine==='string'&&
    task.parameters.engine.startsWith('gpumd.')&&legacy.some(legacyKey=>overlaps(legacyKey,key)))return false;
 return forms.length<=1&&forms.every(({step,field})=>(!own||step.id===own.id)&&field.key===key&&
   !field.reference_only&&field.type==='number'&&(field.unit==null||field.unit===unit));
}

/** Add native+field edit plans only at proven scalar controls. Other mirrors
 * are shown as a conflict so the existing form cannot offer a one-sided edit. */
export function nativeMdMirrors(task,inv,text){
 const candidates=Object.fromEntries(Object.keys(aliases).map(id=>[id,mirrorCandidates(task,inv,id)]));
 if(!Object.values(candidates).some(entries=>entries.length))return ()=>null;
 const fixedInterval=candidates['time-step'].some(entry=>entry.checked||entry.key.split('.').at(-1)==='duration_ps');
 const {uses,invalid}=operands(text,!!inv.node,fixedInterval);
 return function mirror(row){
  const entries=candidates[row.id];
  if(!entries?.length)return null;
  const sources=entries.map(({key})=>({kind:'field',key}));
  const found=uses[row.id];
  const positions=found?.flatMap(item=>row.id==='temperature'?item?.known?item.values:[undefined]:[item]);
  const operands=row.id==='temperature'?row.slots?.map(slot=>slot.binding):[row.binding];
  const control=positions?.[0]?.value;
  const eachAt=(binding,position)=>binding?.kind==='native'&&binding.source.line===position?.line&&binding.source.operand===position?.operand;
  const activeLayout=row.id==='time-step'?operands?.length===1&&positions?.every(position=>eachAt(operands[0],position)):
   row.id==='temperature'&&operands?.length===2&&found?.every(item=>item?.known&&item.values.every((position,i)=>eachAt(operands[i],position)));
  // Distinct time-step directives, ramp endpoints that differ, unconsumed
  // directives, and aggregates don't identify one value that can be changed
  // without changing a different stage or breaking the worker's mirror check.
  if(!invalid&&row.status==='known'&&activeLayout&&positions?.length&&typeof control==='number'&&
     (row.id!=='time-step'||control>0)&&positions.every(position=>position?.value===control)&&
     entries.length===1&&entries[0].checked&&entries[0].value===control&&privateScalar(task,inv,entries[0],row.unit)){
   return {sources,sync:{key:entries[0].key,operands,positive:row.id==='time-step'}};
  }
  return {sources,conflict:true};
 };
}
