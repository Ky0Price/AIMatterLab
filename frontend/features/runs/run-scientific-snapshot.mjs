import {applyScientificEdit,projectScientificParameters,scientificFieldDisplay} from '../../../contracts/workflows/scientific-parameter-view.mjs';
import {parameterValue,setParameter} from '../../../contracts/workflows/task-fields.mjs';
import {nativeLines,readOperand} from '../../../contracts/workflows/scientific-native-text.mjs';
import {gpumdOperandSyntax,gpumdThermostatOperands} from '../../../contracts/workflows/scientific-gpumd-view.mjs';

const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const limit=2*1024*1024;
const sameAsset=(left,right)=>left.name===right.name&&left.sha256===right.sha256&&left.size===right.size;

// No task/display names, latest package lookup or paths to open.
export function runScientificSource(engine,context){
 return projectScientificParameters({engine,...context}).source?.name;
}

export function runInputAsset(run,name){
 if(typeof name!=='string'||!name||!Object.hasOwn(run.inputs,name)||typeof run.inputs[name]!=='string'||!run.inputs[name])return undefined;
 const assets=Array.isArray(run.snapshots)?run.snapshots.filter(item=>item?.name===name):[];
 const asset=assets.length===1?assets[0]:null;
 return asset&&hash(asset.sha256)&&Number.isSafeInteger(asset.size)&&asset.size>=0?{name,sha256:asset.sha256,size:asset.size}:undefined;
}

export async function verifyRunInputText(asset,receipt,{immutable=false}={}){
 if(!receipt||!sameAsset(asset,receipt))return {status:'conflict'};
 if(receipt.binary||receipt.editable===false&&/binary/i.test(receipt.reason??''))return {status:'binary'};
 if(receipt.truncated||receipt.editable!==!immutable||asset.size>limit||typeof receipt.text!=='string'||receipt.text.includes('\0'))return {status:'incomplete'};
 // Only the local route may normalize line endings. Cluster returns exact bytes.
 const {text}=receipt,encode=new TextEncoder();
 if(text.length>limit)return {status:'incomplete'};
 const uniform=!immutable&&text.includes('\n')&&!text.includes('\r')?[text.replaceAll('\n','\r\n'),text.replaceAll('\n','\r')]:[];
 for(const candidate of [text,...uniform]){
  const bytes=encode.encode(candidate);
  if(bytes.length!==asset.size)continue;
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('');
  if(sha===asset.sha256)return {status:'ready',text:candidate};
 }
 return {status:'conflict'};
}

// Pure bridge: the worker hash/source identity and the actual write operation
// are owned by the host. `localGpumdMirrors` selects the standalone GPUMD input
// contract (both standalone workers use Adapter.input_contract).
export function projectRunScience({engine,context,parameters,fields,inputs,source,readOnly=true,localGpumdMirrors=false,allowNative}){
 const md=localGpumdMirrors&&(engine==='gpumd.md'||engine==='gpumd.sampling');
 const nativeOwners=md?new Set(Object.values(mdScalars).flatMap(keys=>declaredMdScalars(parameters,keys))):null;
 const view=projectScientificParameters({engine,...context,parameters,fields:nativeOwners?fields.filter(field=>!nativeOwners.has(field.key)):fields,inputs,readOnly,
  ...(source&&{sourceName:source.name,sourcePath:source.path,sourceText:source.text,sourceComplete:true})});
 const mirrors=md&&view.supported?gpumdEditState(parameters,view,source?.text):null;
 const displayByField=new Map(view.details.map(item=>[item.field.key,item.display]));
 const tiered=fields.map(field=>({...field,
  display:displayByField.get(field.key)??field.display??(field.advanced===undefined?scientificFieldDisplay(engine,field.key,context):undefined),
  ...(view.supported&&nativeOwners?.has(field.key)&&{reference_only:true})}));
 const bindings=new Map();
 const gpumd=md&&source&&view.sourceComplete?mdStageEvidence(source.text):undefined;
 function render({binding,slots,...row},thermostat){
  const semantic=row.id==='run-steps'?'steps':row.id==='time-step'?'time':row.id==='temperature'?'temperature':undefined;
  const mirror=semantic?mirrors?.[semantic]:thermostat;
  const owned=!!mirror?.keys.length;
  const conflict=owned&&view.sourceComplete&&!mirror.valid&&row.stage!=null&&view.stages.some(stage=>stage.id===row.stage&&stage.status==='run');
  // A proven constant thermostat is one control, with two exact source spans.
  // A ramp keeps separate endpoints unless an existing scalar makes it a conflict.
  if(semantic==='temperature'&&mirror?.valid&&mirror.line===row.source?.line&&row.stage!=null&&row.status==='known'&&owned){
   const parts=slots?.map(slot=>slot.binding);
   if(parts?.length===2&&parts.every((part,i)=>part?.kind==='native'&&part.source.line===mirror.line&&part.source.operand===mirror.operands[i])){
    binding={...parts[0],operands:parts,mirror:semantic};
    slots=slots.map(({binding:_bound,...slot})=>slot);
    row.raw=parts[0].expected;
    row.value=parts[0].expected;
   }
  }
  const blocked=owned&&(!mirror.valid||semantic==='time'&&row.source?.line!==mirror.line||
   semantic==='temperature'&&!binding?.operands||!semantic&&!!thermostat);
  if(binding?.kind==='native')binding={...binding,...owned&&semantic&&{mirror:semantic},
    ...(md&&binding.affectedStages&&{affectedStages:binding.affectedStages.filter(id=>view.stages.some(stage=>stage.id===id&&stage.status==='run'))})};
  const nativeProof=!md||binding?.kind!=='native'||provenMdBinding(gpumd,binding);
  let edit;
  if(!readOnly&&!blocked&&nativeProof&&source&&(binding?.kind==='native'||binding?.kind==='native-insert')&&
     binding.source.name===source.name&&binding.source.path===source.path&&binding.expectedText===source.text&&(!allowNative||allowNative(binding,row))){
   const key=JSON.stringify([source.id,binding.kind,binding.command,binding.source.line,binding.source.operand]);
   bindings.set(key,binding);
   edit={key,syntax:binding.syntax,...binding.kind==='native'&&{affectedStages:binding.affectedStages}};
  }
  return {...row,...semantic&&owned&&{sources:[...(row.sources??[]),...mirror.keys.map(key=>({kind:'field',key}))]},
   ...conflict&&{status:'unknown',reason:'conflict',value:undefined},
   ...slots&&{slots:slots.map(slot=>render(slot,semantic==='temperature'?mirror:undefined))},...edit&&{edit}};
 }
 return {fields:tiered,projection:{...view,sections:view.sections.map(section=>({...section,rows:section.rows.map(row=>render(row))}))},bindings};
}

const mdScalars={steps:['steps','md.steps','n_steps','md.n_steps'],time:['time_step_fs','md.time_step_fs'],temperature:['temperature','md.temperature']};
const declaredMdScalars=(parameters,keys)=>keys.filter(key=>{
 const parent=key.startsWith('md.')?parameters.md:parameters;
 return parent&&typeof parent==='object'&&!Array.isArray(parent)&&Object.hasOwn(parent,key.split('.').at(-1));
});
const numeric=value=>typeof value==='number'||typeof value==='string'?readOperand(String(value),'number'):undefined;

function mdStageEvidence(text){
 // Match the standalone worker's token/start-of-comment and LF/CRLF rules.
 if(typeof text!=='string'||/\r(?!\n)/.test(text))return;
 const lines=nativeLines(text,'gpumd');
 if(lines.some(line=>line.tokens.some(({raw})=>/[#\s\u0000-\u001f\u007f\ufeff]/.test(raw))))return;
 const executed=[];
 let dt,ensemble,velocity,dtUnique=true,unique=true,dtCount=0,count=0,velCount=0,output=[];
 for(const line of lines){
  const words=line.tokens.map(token=>token.raw), ref={words,line:line.line};
  if(line.command==='time_step'){dt=ref;dtUnique=++dtCount===1;}
  if(line.command==='ensemble'){ensemble=ref;unique=++count===1;}
  if(line.command==='velocity'){velocity=ref;velCount++;}
  if(['dump_xyz','dump_exyz'].includes(line.command))output.push(ref);
  if(line.command!=='run')continue;
  const steps=words.length===2?readOperand(words[1],'positive-integer'):undefined;
  executed.push({run:ref,steps,dt,dtUnique,ensemble,unique,velocity,velUnique:velCount===1,output});
  dtCount=count=velCount=0; velocity=undefined; output=[];
 }
 return executed;
}

function provenMdBinding(executed,binding){
 const index=binding.source.operand, line=binding.source.line;
 const on=ref=>ref?.line===line;
 const relevant=executed?.filter(stage=>stage.steps!==undefined)??[];
 if(binding.command==='run')return index===1&&relevant.some(stage=>on(stage.run));
 if(binding.command==='time_step'&&index===1)return relevant.some(stage=>on(stage.dt)&&stage.dtUnique&&
  stage.dt.words.length===2&&readOperand(stage.dt.words[1],'positive-number')!==undefined);
 const candidates=relevant.flatMap(stage=>{
  if(binding.command==='ensemble')return stage.unique?[stage.ensemble]:[];
  if(binding.command==='time_step')return stage.dtUnique?[stage.dt]:[];
  if(binding.command==='velocity')return stage.velUnique?[stage.velocity]:[];
  return ['dump_xyz','dump_exyz'].includes(binding.command)?stage.output:[];
 });
 return candidates.some(ref=>on(ref)&&gpumdOperandSyntax(ref.words,index)===binding.syntax);
}

function mdEvidence(view,text){
 const executed=view.sourceComplete&&mdStageEvidence(text);
 if(!executed?.length||executed.some(stage=>stage.steps===undefined))return {};
 const total=executed.reduce((sum,stage)=>sum+stage.steps,0);
 const first=executed[0], time=first.dt, temperature=first.ensemble;
 const interval=time?.words.length===2?numeric(time.words[1]):undefined;
 const indices=temperature&&gpumdThermostatOperands(temperature.words);
 const target=indices&&numeric(temperature.words[indices[0]]);
 return {steps:Number.isSafeInteger(total)?{value:total}:undefined,
  time:interval>0&&executed.every(stage=>stage.dtUnique&&stage.dt===time)?{value:interval,line:time.line}:undefined,
  temperature:target!==undefined&&target===numeric(temperature.words[indices[1]])&&
   executed.every(stage=>stage.unique&&stage.ensemble===temperature)?{value:target,line:temperature.line,operands:indices}:undefined};
}

function gpumdEditState(parameters,view,text){
 const evidence=mdEvidence(view,text);
 return Object.fromEntries(Object.entries(mdScalars).map(([id,aliases])=>{
  const keys=declaredMdScalars(parameters,aliases), actual=evidence[id];
  const valid=!!actual&&keys.every(key=>numeric(parameterValue(parameters,key))===actual.value);
  return [id,{...actual,keys,valid}];
 }));
}

// Used inside the parent's atomic draft update. It rechecks the current field
// values, not just the render that produced the operand control.
export function updateLocalGpumdStepMirrors(engine,parameters,text,binding,view){
 if(!['gpumd.md','gpumd.sampling'].includes(engine)||binding?.kind!=='native'||!binding.mirror)return parameters;
 const semantic=binding.mirror,{name,path}=binding.source;
 const prior=gpumdEditState(parameters,view,binding.expectedText)[semantic];
 if(!prior)return parameters;
 if(!prior.keys.length)return parameters;
 const nextView=projectScientificParameters({engine,sourceName:name,sourcePath:path,sourceText:text,sourceComplete:true,readOnly:true});
 const next=mdEvidence(nextView,text)[semantic];
 if(!prior.valid||!next||semantic!=='steps'&&(prior.line!==binding.source.line||next.line!==prior.line))
  throw Object.assign(Error('The existing GPUMD declaration does not match this native control'),{code:'scientific_edit_conflict'});
 return prior.keys.reduce((result,key)=>setParameter(result,key,typeof parameterValue(parameters,key)==='string'?String(next.value):next.value),parameters);
}

export function editRunScience(text,bindings,key,value){
 const binding=bindings.get(key);
 let next=applyScientificEdit(text,binding,value);
 if(binding?.kind==='native'&&binding.command==='time_step'&&binding.source.operand===1&&!(Number(value)>0))
  throw Object.assign(Error('A fixed time_step must be positive'),{code:'scientific_edit_invalid_value'});
 if(binding?.kind==='native'&&binding.operands){
  // Validate each against the same immutable original; apply right to left so
  // earlier offsets never move. Both parts were produced from the same line.
  next=text;
  for(const part of [...binding.operands].sort((a,b)=>b.start-a.start)){
   const changed=applyScientificEdit(text,part,value);
   const replacement=changed.slice(part.start,changed.length-(text.length-part.end));
   next=next.slice(0,part.start)+replacement+next.slice(part.end);
  }
 }
 if(new TextEncoder().encode(next).length>limit)throw Object.assign(Error('Input exceeds text review limit'),{code:'scientific_edit_invalid_value'});
 return next;
}
