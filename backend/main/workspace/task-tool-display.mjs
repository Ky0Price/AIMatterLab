import {functionToolId} from '../compute/resource-tool-definition.mjs';
import {isFieldKey,taskFieldDisplay,taskToolFunction} from '../../../contracts/workflows/task-fields.mjs';

function functionMatches(tool,record,feature){
 return !tool||tool===feature.engine||tool==='private.'+functionToolId(record.package_id,feature.id)||
  record.manifest.functions.length===1&&tool==='private.'+record.package_id;
}

/** Project presentation recommendations from exact, already registered metadata.
 * This is a desktop read, not a package search, input generator or execution binding.
 */
export function readTaskToolDisplay(task,groups,packages){
 const projected=[];
 if(!packages||!Array.isArray(task.steps))return projected;
 const graph=task.roadmap,ref=graph?.tool_group;
 let group;
 if(groups&&typeof ref?.id==='string'&&typeof ref.version==='string'&&ref.version.length===64&&/^[a-f0-9]{64}$/.test(ref.version)){
  try{const value=groups.read(ref);if(value.id===ref.id&&value.version===ref.version&&value.definition_text)group=value.definition;}
  catch{/* An unavailable registration does not make a draft unusable. */}
 }
 const nodes=new Map((graph?.steps||[]).map(node=>[node.id,node]));
 const groupSteps=new Map();
 if(Array.isArray(group?.steps))for(const step of group.steps){
  if(!step||typeof step.id!=='string')continue;
  groupSteps.set(step.id,groupSteps.has(step.id)?null:step);
 }
 const initial=new Set(graph?.inputs||[]);
 const resources=new Map((graph?.resources||[]).filter(resource=>initial.has(resource.id)).map(resource=>[resource.id,resource]));
 const records=new Map();
 for(const step of task.steps){
  if(!Array.isArray(step?.fields)||!step.fields.length)continue;
  const node=nodes.get(step.id),bound=node&&groupSteps.get(step.id);
  // When the roadmap binds this node through a registration, no other reference
  // proves what it invokes. Do not fall back to a step hint or a latest version.
  if(node&&ref!==undefined&&!bound)continue;
  const selected=bound?{package_id:bound.tool_id,package_version:bound.package_version,function_id:bound.function_id}:step.tool_function;
  if(!taskToolFunction(selected)||bound&&step.tool_function!==undefined&&
    (!taskToolFunction(step.tool_function)||Object.keys(selected).some(key=>selected[key]!==step.tool_function[key])))continue;
  const {package_id,package_version,function_id}=selected,identity=package_id+'@'+package_version;
  if(!records.has(identity)){
   try{records.set(identity,packages.read({package_id,package_version}));}
   catch{records.set(identity,null);}
  }
  const record=records.get(identity);
  if(record?.immutable!==true||record.package_id!==package_id||record.package_version!==package_version||record.manifest?.id!==package_id||!Array.isArray(record.manifest.functions))continue;
  const features=record.manifest.functions.filter(value=>value?.id===function_id),feature=features.length===1?features[0]:undefined;
  if(!feature||!functionMatches(node?.tool,record,feature)||!functionMatches(step.tool,record,feature))continue;
  const known=new Set(step.fields.map(field=>field.key)),matches=new Map();
  const parameters=new Map((feature.parameters||[]).map(parameter=>[parameter.id,parameter.display]));
  const inputs=new Map((feature.inputs||[]).map(port=>[port.id,port]));
  function link(key,display){
   if(!known.has(key))return;
   // An ambiguous presentation match must not choose which input a field represents.
   if(matches.has(key)||!taskFieldDisplay(display))matches.set(key,null);
   else matches.set(key,{priority:display.priority,advanced:display.advanced,...(display.reason===undefined?{}:{reason:display.reason})});
  }
  for(const field of step.fields){
   if(!isFieldKey(field.key))continue;
   // Form dots are path segments, not an escape syntax for dotted literal IDs.
   const id=node?.parameter_field?(field.key.startsWith(node.parameter_field+'.')?field.key.slice(node.parameter_field.length+1):null):field.key;
   if(id&&!id.includes('.')&&parameters.has(id))link(field.key,parameters.get(id));
  }
  for(const binding of node?.inputs||[]){
   const port=inputs.get(binding.port),key=resources.get(binding.resource)?.field;
   if(port&&key)link(key,port.display);
  }
  const fields=[...matches].flatMap(([key,display])=>display?[{key,display}]:[]);
  if(fields.length)projected.push({stepId:step.id,fields});
 }
 return projected;
}
