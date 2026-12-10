import schema from './roadmap.schema.json' with {type:'json'};
import {normalizeInlineSchema} from '../tools/tool-package.mjs';
import {engineContracts} from '../tools/engine-contracts.mjs';
import {deploymentField} from '../compute/deployment.mjs';
import {fieldPath,isWorkflowReferenceKey} from './task-fields.mjs';
import {workflowInputPathKey} from './task-input-fields.mjs';

function unique(values,where){
 if(new Set(values).size!==values.length)throw Error('Duplicate roadmap '+where);
}

// Data dependencies come from resource identity; explicit prerequisites require step success.
function indexRoadmap(plan){
 const resources=new Set(plan.resources.map(resource=>resource.id)),initial=new Set(plan.inputs);
 unique(plan.resources.map(resource=>resource.id),'resource');
 unique(plan.steps.map(step=>step.id),'step');
 unique(plan.inputs,'initial input');
 unique(plan.outputs,'final output');
 const producer=new Map(),byStep=new Map(plan.steps.map(step=>[step.id,step]));
 for(const resource of plan.resources){
  if(resource.checks?.some(check=>!resource.requirements?.includes(check.requirement)))throw Error('Roadmap check must refer to an original requirement');
  if(resource.field!==undefined){
   fieldPath(resource.field);
   if(!initial.has(resource.id))throw Error('Only initial roadmap inputs can bind a parameter');
  }
  if(resource.file_name!==undefined&&(!resource.field||['.','..'].includes(resource.file_name)))throw Error('Roadmap file_name requires an initial file binding');
 }
 function known(id){if(!resources.has(id))throw Error('Unknown roadmap resource '+id);}
 for(const id of [...plan.inputs,...plan.outputs])known(id);
 for(const step of plan.steps){
  if(step.parameter_field!==undefined)fieldPath(step.parameter_field);
  if(Object.keys(step.runtime_labels||{}).some(side=>!step.runtime?.[side]))throw Error('A runtime label needs a component on the same port');
  if(step.components&&(step.runtime||step.runtime_labels))throw Error('Use one roadmap component representation on '+step.id);
  unique((step.components||[]).map(component=>component.id),'component on '+step.id);
  unique(step.depends_on||[],'prerequisite on '+step.id);
  for(const id of step.depends_on||[])if(!byStep.has(id))throw Error('Unknown roadmap prerequisite '+id);
  for(const side of [step.inputs,step.outputs]){
   unique(side.map(binding=>binding.port),'port on '+step.id);
   for(const binding of side)known(binding.resource);
  }
  for(const {resource} of step.outputs){
   if(initial.has(resource)||producer.has(resource))throw Error('Multiple roadmap sources for '+resource);
   producer.set(resource,step.id);
  }
 }
 const depths=new Map(),visiting=new Set();
 function visit(id){
  if(depths.has(id))return depths.get(id);
  if(visiting.has(id))throw Error('Cyclic roadmap at '+id);
  visiting.add(id);
  let depth=1;
  for(const {resource} of byStep.get(id).inputs){
   if(producer.has(resource))depth=Math.max(depth,visit(producer.get(resource))+1);
  }
  for(const dependency of byStep.get(id).depends_on||[])depth=Math.max(depth,visit(dependency)+1);
  visiting.delete(id);
  depths.set(id,depth);
  return depth;
 }
 for(const step of plan.steps)visit(step.id);
 return {initial,producer,byStep,depths};
}

const primaryKeys={note:['text'],resource:['step_id','resource_id'],field:['step_id','field'],native:['step_id','port','row_id','stage']};

function validateDisplayGroups(groups,byStep,initial){
 unique(groups.map(group=>group.id),'display group');
 for(const group of groups){
  const members=new Set(group.members);
  unique(group.members,'display group member on '+group.id);
  for(const id of members)if(!byStep.has(id))throw Error('Unknown roadmap display group member '+id);
  for(const entry of group.primary||[]){
   // The shared inline normalizer checks property types, not conditional schemas.
   const keys=primaryKeys[entry.kind];
   if(Object.keys(entry).length!==keys.length+2||keys.some(key=>!Object.hasOwn(entry,key)))throw Error('Invalid roadmap display group summary on '+group.id);
   if(entry.kind==='note')continue;
   if(!members.has(entry.step_id))throw Error('Roadmap display summary must reference a member invocation');
   const step=byStep.get(entry.step_id);
   if(entry.kind==='field')fieldPath(entry.field);
   else if(entry.kind==='native'){
     if(!step.inputs.some(binding=>binding.port===entry.port&&initial.has(binding.resource)))throw Error('Roadmap native display summary needs an initial input port on the referenced member');
    }else if(![...step.inputs,...step.outputs].some(port=>port.resource===entry.resource_id))throw Error('Roadmap display resource must be on the referenced member');
  }
 }
}

export function validateRoadmap(value){
 if(new TextEncoder().encode(JSON.stringify(value)).length>131072)throw Error('Roadmap exceeds 128 KiB');
 const plan=normalizeInlineSchema(value,schema,'roadmap');
 const {byStep,initial}=indexRoadmap(plan);
 if(plan.display_groups)validateDisplayGroups(plan.display_groups,byStep,initial);
 return plan;
}

/** Neither worker plans nor execution/review identity should include display groups. */
export function executionRoadmap(plan){
 if(!plan||!Object.hasOwn(plan,'display_groups'))return plan;
 const {display_groups,...graph}=plan;
 return graph;
}

const overlaps=(left,right)=>left===right||left.startsWith(right+'.')||right.startsWith(left+'.');
const legacyDisplayFieldTypes=new Set(['number','integer','boolean']);
const extendedDisplayFieldTypes=new Set([...legacyDisplayFieldTypes,'text','multiline','select']);
// Matches the legacy top-level parameters consumed by the worker GPUMD roadmap adapter.
const legacyMdFields=['steps','n_steps','time_step_fs','timestep_fs','temperature','temperature_K','temperature_k','ensemble','duration_ps','md'];

function displayFieldType(plan,step,entry,task,formFields){
 const key=entry.field;
 if(!step?.parameter_field||!key.startsWith(step.parameter_field+'.'))return;
 const matching=formFields.filter(control=>control.field.key===key);
 if(matching.length!==1||matching[0].id!==step.id)return;
 const {field,tool}=matching[0];
  if(tool&&tool!==step.tool)return; // The form must describe this invocation's tool.
 // A registered tool group may pin the same control independently of the form.
 if(!extendedDisplayFieldTypes.has(field.type)||field.reference_only||deploymentField(key)||isWorkflowReferenceKey(key)||plan.tool_group)return;
  if(field.type==='select'&&(!Array.isArray(field.options)||!field.options.some(option=>typeof option==='string'&&option)||
     field.options.some(option=>typeof option!=='string')))return;
 if(['engine','files','composition','native_input_copies'].some(path=>overlaps(key,path))||
    plan.resources.some(resource=>resource.field&&overlaps(key,resource.field))||
    formFields.some(control=>control.field!==field&&overlaps(key,control.field.key))||
    task.authoring?.compositionAuthority?.fields?.some(control=>overlaps(key,control.key))||
    // Implicit GPUMD invocations also consume legacy top-level controls.
    plan.steps.some(other=>other.id!==step.id&&(other.parameter_field?overlaps(key,other.parameter_field):other.tool==='gpumd.md'&&legacyMdFields.some(path=>overlaps(key,path)))))return;
 // Do not offer a shortcut that could fan out through the normal task alias editor.
 const aliases=engineContracts.engines[task.parameters?.engine]?.aliases||{};
 if(Object.entries(aliases).some(([path,alternatives])=>[path,...alternatives].some(alias=>overlaps(key,alias))))return;
 let value=task.parameters??{};
 const parts=fieldPath(key);
 for(const [i,part] of parts.entries()){
  if(!value||typeof value!=='object'||Array.isArray(value))return;
  if(i<parts.length-1&&Object.hasOwn(value,parts.slice(i).join('.')))return; // literal dotted keys are not field paths
  if(!Object.hasOwn(value,part))return i===parts.length-1?field.type:undefined;
  value=value[part];
 }
 if(value==null||value==='')return field.type;
  if(field.type==='boolean'?typeof value==='boolean':
     field.type==='number'?Number.isFinite(value):field.type==='integer'?Number.isInteger(value):
     typeof value==='string'&&(field.type!=='select'||field.options.includes(value)))return field.type;
}

function displayNative(plan,step,group,entry,task,options){
 const {kind,label,step_id,port,row_id,stage}=entry;
  const source={step_id,port,row_id,stage};
 const unavailable={kind,label,editable:false,source};
  // The authored locator contains no file identity or edit capability. Only a
  // current observation from the existing desktop native read can enrich it.
  if(!group.members.includes(step_id)||!step)return unavailable;
  const inputs=step.inputs.filter(binding=>binding.port===port);
  if(inputs.length!==1)return unavailable;
  const resourceId=inputs[0].resource;
  if(!plan.inputs.includes(resourceId)||plan.steps.some(node=>node.outputs.some(binding=>binding.resource===resourceId)))return unavailable;
  const observation=options.native;
   if(!observation?.taskId||!Number.isSafeInteger(observation.parameterRevision))return unavailable;
  const receipt=observation.receipts.get(step_id);
  if(receipt?.status!=='ready'||receipt.taskId!==observation.taskId||receipt.stepId!==step_id||
     receipt.parameterRevision!==observation.parameterRevision)return unavailable;
  const resources=plan.resources.filter(resource=>resource.id===resourceId);
   if(resources.length!==1)return unavailable;
   const {value,ambiguous}=resolveRoadmapInput(task.parameters??{},resources[0]);
   const current=Array.isArray(value)&&value.length===1?value[0]:value;
   if(ambiguous||typeof current!=='string'||workflowInputPathKey(current)!==receipt.source?.path)return unavailable;
   const {projection}=receipt, origin=projection?.source;
  if(!projection?.supported||projection.engine!==step.tool||!projection.sourceRead||!projection.sourceComplete||origin?.kind!=='native'||
     origin.port!==port||origin.resourceId!==resourceId||!receipt.source?.path||receipt.source.path!==origin.path)return unavailable;
  const matches=projection.sections.flatMap(section=>section.rows.filter(row=>row.id===row_id&&row.stage===stage));
  if(matches.length!==1)return unavailable;
  const [row]=matches;
  const native=row.source;
  if(native?.kind!=='native'||native.port!==port||native.resourceId!==resourceId||native.path!==origin.path||
     !Number.isSafeInteger(native.line)||native.line<1||row.status==='unknown')return unavailable;
  // Either use the exact row's existing editor (including its slots) or show
  // the current authorized row read-only. Do not reinterpret a native operand.
  const editable=!receipt.readOnlyReason&&(row.status==='known'||row.status==='omitted')&&
     !!(row.edit?.key||row.slots?.some(slot=>(slot.status==='known'||slot.status==='omitted')&&slot.edit?.key));
  return {kind,label,editable,source,row};
}

/** Resolve against saved form declarations and optional current native-read receipts. No file reads or grants. */
export function projectRoadmapDisplayGroups(plan,task={},options={}){
 if(!plan?.display_groups?.length)return [];
 const byStep=new Map(plan.steps.map(step=>[step.id,step]));
 const fields=(task.steps||[]).flatMap(step=>(step?.fields||[]).map(field=>({id:step.id,tool:step.tool,field})));
 return plan.display_groups.map(group=>({id:group.id,label:group.label,members:[...group.members],primary:(group.primary||[]).map(entry=>{
  if(entry.kind==='native'){
   const step=byStep.get(entry.step_id);
    if(options.extended)return displayNative(plan,step,group,entry,task,options);
    // Existing consumers understand resource summaries. Preserve the native
    // locator as optional metadata, with no native value or write authority.
    const input=step?.inputs.find(binding=>binding.port===entry.port);
    return input?{kind:'resource',label:entry.label,step_id:entry.step_id,resource_id:input.resource,editable:false,
     native_target:{step_id:entry.step_id,port:entry.port,row_id:entry.row_id,stage:entry.stage}}:
     {kind:'note',label:entry.label,text:'Native input source unavailable',editable:false};
   }
   if(entry.kind!=='field')return {...entry,editable:false};
  const {step_id,field,kind,label}=entry;
  let field_type=displayFieldType(plan,byStep.get(step_id),entry,task,fields);
   if(!options.extended&&!legacyDisplayFieldTypes.has(field_type))field_type=undefined;
  return field_type?{kind,label,step_id,field,field_type,editable:true}:{kind,label,editable:false,source:{step_id,field}};
 })}));
}

export function roadmapComponents(step){
 return step.components||Object.entries(step.runtime||{}).map(([side,role])=>({id:'legacy-'+side,role,...step.runtime_labels?.[side]}));
}

export function withRoadmapPrerequisites(plan,groupSteps){
 const prerequisites=new Map(groupSteps.map(step=>[step.id,step.depends_on||[]]));
 return {...plan,steps:plan.steps.map(step=>({...step,depends_on:[...new Set([...(step.depends_on||[]),...(prerequisites.get(step.id)||[])])]}))};
}

export function resolveRoadmapInput(parameters,{field,file_name:fileName}){
 if(!field)return {value:undefined};
 let value=parameters;
 for(const part of fieldPath(field)){
  if(!value||typeof value!=='object'||!Object.hasOwn(value,part))return {value:undefined};
  value=value[part];
 }
 if(!fileName)return {value};
 const matches=(Array.isArray(value)?value:[value]).filter(file=>typeof file==='string'&&file.split(/[\\/]/).at(-1)===fileName);
 return {value:matches.length===1?matches[0]:undefined,ambiguous:matches.length>1};
}

function supplied(value){
 if(value==null)return false;
 if(typeof value==='string')return !!value.trim();
 if(Array.isArray(value))return value.length>0&&value.every(supplied);
 return typeof value!=='object'||Object.keys(value).length>0;
}

/** Project an already validated plan onto the current (possibly manually edited) draft. */
export function analyzeRoadmap(plan,parameters={}){
 const {initial,producer,byStep,depths}=indexRoadmap(plan);
 const reachedSteps=new Set(),reachedResources=new Set(),findings=[];
 const goals=plan.outputs.map(output=>{
  const inputs=new Set(),steps=new Set(),unresolved=new Set();
  function trace(resource){
   reachedResources.add(resource);
   if(initial.has(resource)){inputs.add(resource);return;}
   const stepId=producer.get(resource);
   if(!stepId){unresolved.add(resource);return;}
   traceStep(stepId);
  }
  function traceStep(stepId){
   if(steps.has(stepId))return;
   for(const binding of byStep.get(stepId).inputs)trace(binding.resource);
   for(const dependency of byStep.get(stepId).depends_on||[])traceStep(dependency);
   steps.add(stepId);reachedSteps.add(stepId);
  }
  trace(output);
  return {output,inputs:[...inputs],steps:[...steps],unresolved:[...unresolved]};
 });
 const final=new Set(plan.outputs);
 const consumed=new Set(plan.steps.flatMap(step=>step.inputs.map(port=>port.resource)));
 if(!final.size)findings.push({code:'no_outputs'});
 for(const resource of plan.resources){
  const id=resource.id;
  if(initial.has(id)){
   const binding=resolveRoadmapInput(parameters,resource);
   if(!supplied(binding.value))findings.push({code:binding.ambiguous?'ambiguous_file':'input_needed',resource:id});
  }
  if((initial.has(id)||final.has(id))&&resource.basis!=='user')findings.push({code:'confirm',resource:id});
  if(!initial.has(id)&&!producer.has(id)&&(final.has(id)||consumed.has(id)))findings.push({code:'no_source',resource:id});
  if(!initial.has(id)&&!producer.has(id)&&!final.has(id)&&!consumed.has(id))findings.push({code:'unused_resource',resource:id});
  if(initial.has(id)&&!reachedResources.has(id))findings.push({code:'unused_input',resource:id});
 }
 for(const step of plan.steps)if(!reachedSteps.has(step.id))findings.push({code:'unused_step',step:step.id});
 return {order:[...reachedSteps],depths:Object.fromEntries(depths),goals,findings};
}
