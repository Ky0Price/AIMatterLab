import {nepDetailParser,type ScientificAdapterContext} from '../../../contracts/workflows/scientific-parameter-view.mjs';
import type {ClusterInputPatch,ClusterInputReceipt,ClusterModuleConfigPatch,ClusterRun} from '../../../contracts/dto/runs';
import {observedRunRevision} from '../../../contracts/compute/run-operation-receipt.mjs';
import {inferField,isFieldKey} from '../../../contracts/workflows/task-fields.mjs';
import {runScientificSource,verifyRunInputText,type RunScienceBinding} from '../runs/run-scientific-snapshot.mjs';

export function hasFrozenGraph(run:ClusterRun){
 const owner=(run.bound_invocation as {owner?:{schema_version?:number;execution_id?:string;snapshot_sha256?:string}}|undefined)?.owner;
 return !!run.studio_workflow_binding||owner?.schema_version===2&&Object.hasOwn(owner,'execution_id')&&Object.hasOwn(owner,'snapshot_sha256');
}
export const hasInstalledOwner=(run:ClusterRun)=>!!run.bound_invocation;
export const canReviseIndependent=(run:ClusterRun)=>!hasFrozenGraph(run)&&!hasInstalledOwner(run)&&!run.managed_child;
export const canSubmitIndependently=(run:ClusterRun)=>!hasFrozenGraph(run)&&!run.managed_child;
// Explicit cancellation of an identified actual job is distinct from editing
// or launching a frozen invocation. Managed children have an owning stop path.
export const canCancelExplicitly=(run:ClusterRun)=>!run.managed_child;

export function clusterReviewValues(run:ClusterRun){
 const remote_inputs={...Object.fromEntries((run.snapshots??[]).filter(asset=>asset.source_kind==='remote').map(asset=>[asset.name,asset.source])),...run.remote_inputs};
 const inputs=run.local_inputs??Object.fromEntries((run.snapshots??[]).filter(asset=>!Object.hasOwn(remote_inputs,asset.name)&&
  (Object.hasOwn(run.inputs??{},asset.name)||!asset.source?.startsWith('preset-overlay:'))).map(asset=>[asset.name,run.inputs?.[asset.name]??run.directory+'/simulation/'+asset.name]));
 return {name:run.name,max_seconds:Object.hasOwn(run,'user_max_seconds')?run.user_max_seconds??null:run.max_seconds??null,
  resources:{...run.resources},parameters:run.parameters??{},inputs,remote_inputs};
}
export type ClusterReviewValues=ReturnType<typeof clusterReviewValues>;
export type ClusterSnapshot=ClusterRun['snapshots'][number];

export function clusterActionIdentity(run:ClusterRun){
 return JSON.stringify([run.id,run.project_id,run.action_revision,run.engine,run.cluster_id,run.status,run.job_id,run.submit_attempted,
  run.superseded_by,run.cancellation,run.directory,run.revision_of,run.script,run.queue_target_snapshot,run.cluster?.version,run.cluster?.environment,
   run.studio_workflow_binding,run.managed_child,...(run.engine==='gpumd.sampling'?[run.command]:[]),
  hasFrozenGraph(run),hasInstalledOwner(run),run.preset_overlay,run.migration_origin,run.snapshots,run.inputs,clusterReviewValues(run)]);
}

export function clusterReviewFields(parameters:Record<string,unknown>,prefix=''):ReturnType<typeof inferField>[] {
 return Object.entries(parameters).flatMap(([key,value])=>{
  const path=prefix?`${prefix}.${key}`:key;
  // Preserve old opaque keys in the revision; never interpret literal dots or
  // unsafe object keys as a different writable field path.
  if(key.includes('.')||!isFieldKey(path))return [];
  if(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length)return clusterReviewFields(value as Record<string,unknown>,path);
  const field=inferField(path,value);
  return [{...field,...(field.type==='file'&&{type:'text' as const})}];
 });
}

export const unverifiedClusterParser='not-a-verified-standalone-adapter';
const token=/^[A-Za-z0-9.+-]{1,128}$/;
const weights=new Set(['lambda_e','lambda_f','lambda_v']);
const legacyNep=new Set(['type','cutoff','basis_size','neuron','batch','generation',...weights]);
const mdNumbers=new Set(['ensemble','time_step','velocity','dump_xyz','dump_exyz']);
const executable:Record<string,string>={ 'nep.train':'nep','nep.eval':'nep','gpumd.md':'gpumd','gpumd.sampling':'gpu-sampling' };

// The frozen selected queue environment, not the task's engine label, another
// queue's profile, or an executable's basename, gives the expanded parser pin.
export function clusterScientificContext(run:ClusterRun):ScientificAdapterContext|undefined{
 if(!canReviseIndependent(run)||run.preset_overlay)return {sourceRevision:unverifiedClusterParser};
 const environment=(run.queue_target_snapshot?run.queue_target_snapshot.environment:run.cluster?.environment) as (undefined|{
  executables?:Record<string,string>;native_input_parsers?:Record<string,{package?:string;executable?:string;revision?:string;parser_sha256?:string}>;
 });
 if(!Object.hasOwn(executable,run.engine))return undefined;
 if(run.queue_target_snapshot&&!environment)return {sourceRevision:unverifiedClusterParser};
 if(!environment||!Object.hasOwn(environment,'native_input_parsers'))return undefined;
 const key=executable[run.engine],entry=environment.native_input_parsers?.[key];
 if(entry?.package!=='gpu-sampling'||typeof entry.revision!=='string'||!environment.executables?.[key]||entry.executable!==environment.executables[key])
  return {sourceRevision:unverifiedClusterParser};
 const context:ScientificAdapterContext={sourceRevision:entry.revision,...run.engine==='nep.train'&&entry.parser_sha256===nepDetailParser&&{nepDetailParser}};
 return runScientificSource(run.engine,context)?context:{sourceRevision:unverifiedClusterParser};
}

export function clusterModuleConfigReason(config:string, mounts:readonly {name:string;path?:string}[]):'unbound'|'ambiguous'|'incomplete'|'unrecognized'{
 if(!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(config))return 'unrecognized';
 const matches=mounts.filter(item=>item.name===config);
 return matches.length>1?'ambiguous':matches.length===1?'incomplete':'unbound';
}

export const clusterModuleConfigName='GAScfg.yaml';
export const clusterModuleKind='opes_cv_log_interval';
// gpumd-native-input.json's OPES/GAScfg parser reference, not the latest release.
const moduleConfigPin='bd719b98f1608e25477c63238c1f42d9a63d3bd1';
function hasModuleConfigPin(run:ClusterRun){
 const env=run.queue_target_snapshot?run.queue_target_snapshot.environment:run.cluster?.environment;
 const executable=env?.executables?.['gpu-sampling'];
 return run.engine==='gpumd.sampling'&&clusterScientificContext(run)?.sourceRevision===moduleConfigPin&&
  Array.isArray(run.command)&&run.command.length===1&&run.command[0]===executable;
}
export const clusterModuleConfigKey='cv_log_interval';
// A bounded native integer, not a simulation or cadence recommendation.
export const validClusterLogCadence=(value:string)=>/^\+?[0-9]{1,128}(?![\s\S])/.test(value)&&Number(value)>0&&Number(value)<=2**31-1;

type ClusterModuleReference={name:string;line:number;reason?:'ambiguous'|'unrecognized'|'unsupported'};
export function clusterModuleReference(run:ClusterRun|undefined,text:string|undefined):ClusterModuleReference|undefined{
 // 'text' is the complete, hash-checked run.in. A default display adapter is not a pin.
 if(!run||!hasModuleConfigPin(run)||text===undefined)return;
 const rows=text.split(/\r?\n/).map(raw=>{
  const words=raw.match(/[^ \t\v\f]+/g)??[];
  const comment=words.findIndex(word=>word.startsWith('#'));
  return comment<0?words:words.slice(0,comment);
 });
 const directives=rows.flatMap((words,index)=>words[0]?.split('#',1)[0]==='OPES'?[index]:[]);
 if(!directives.length)return;
 const index=directives[0],words=rows[index],name=words[2]??'',reference={line:index+1,name};
 if(directives.length!==1)return {...reference,reason:'ambiguous'};
 const basename=/^[A-Za-z0-9][A-Za-z0-9_.-]*(?![\s\S])/;
 if(/\r(?!\n)/.test(text)||rows.some(row=>row.some(word=>/[#\s\u0000-\u001f\u007f\ufeff]/.test(word)))||
    words.length<3||words.length>4||!basename.test(name)||!basename.test(words[1])||!/\.pt2?$/.test(words[1])||
    words.length===4&&!basename.test(words[3])||!rows.slice(index+1).some(row=>row.length===2&&row[0]==='run'&&
     /^\+?[0-9]{1,128}$/.test(row[1])&&Number.isSafeInteger(Number(row[1]))&&Number(row[1])>0))return {...reference,reason:'unrecognized'};
 if(name!==clusterModuleConfigName)return {...reference,reason:'unsupported'};
 if(rows.some((row,i)=>row.some((word,j)=>!(i===index&&j===2)&&word.replaceAll('\\','/').split('/').at(-1)===name)))return {...reference,reason:'ambiguous'};
 return reference;
}

export function clusterLogSetting(text:string):{reason:'ambiguous'|'unbound'|'unrecognized'}|{line:number;old:string;raw:string;start:number;end:number}{
 if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufeff]|\r(?!\n)/.test(text))return {reason:'unrecognized'};
 const key=/^[ \t]*cv_log_interval[ \t]*:/;
 let offset=0, found:{line:number;raw:string;prefix:string;start:number}|undefined;
 for(const [index,part] of text.split('\n').entries()){
  const raw=part.replace(/\r$/,'');
  const prefix=key.exec(raw)?.[0];
  if(prefix){
   if(found)return {reason:'ambiguous'};
   found={line:index+1,raw,prefix,start:offset+prefix.length};
  }
  offset+=part.length+1;
 }
 if(!found)return {reason:'unbound'};
 const {line,raw}=found;
 const value=/^([ \t]*)(\+?[0-9]{1,128})[ \t]*(?:#[^\r\n]*)?(?![\s\S])/.exec(raw.slice(found.prefix.length));
 if(!value||!validClusterLogCadence(value[2]))return {reason:'unrecognized'};
 const start=found.start+value[1].length;
 return {line,old:value[2],raw,start,end:start+value[2].length};
}

// A source-specific read can still show the value without this independent write receipt.
export function clusterModuleConfigPatch(run:ClusterRun,control:ClusterSnapshot,receipt:ClusterInputReceipt|undefined,
 asset:ClusterSnapshot,configReceipt:ClusterInputReceipt|undefined,reference:ClusterModuleReference,
 setting:Extract<ReturnType<typeof clusterLogSetting>,{line:number}>):Omit<ClusterModuleConfigPatch,'value'>|undefined{
 const advice=configReceipt?.module_config_revision;
 if(!hasModuleConfigPin(run)||reference.reason||reference.name!==clusterModuleConfigName||asset.name!==clusterModuleConfigName||control.name!=='run.in'||
    advice?.schema!==1||advice.source_pin!==moduleConfigPin||
    advice.run_in?.line!==reference.line||advice.run_in.sha256!==control.sha256||advice.line!==setting.line||advice.old!==setting.old||
    (typeof run.action_revision==='number'&&run.action_revision>Number.MAX_SAFE_INTEGER)||
    observedRunRevision(run.action_revision).expected_revision===undefined||run.migration_origin||
    !['draft','ready'].includes(run.status)||run.job_id||run.submit_attempted||run.superseded_by||run.cancellation)return;
 const maps=clusterReviewValues(run);
 for(const [source,read] of [[control,receipt],[asset,configReceipt]] as const){
  const actual=run.snapshots.filter(item=>item.name===source.name);
  if(!read||read.run_id!==run.id||read.action_revision!==run.action_revision||read.preview_available!==true||read.binary||read.editable!==false||
     read.name!==source.name||read.sha256!==source.sha256||read.size!==source.size||actual.length!==1||
     actual[0].sha256!==source.sha256||actual[0].size!==source.size||actual[0].source_kind==='remote'||
     !Object.hasOwn(maps.inputs,source.name)||Object.hasOwn(maps.remote_inputs,source.name))return;
 }
 return {kind:clusterModuleKind,name:clusterModuleConfigName,sha256:asset.sha256,
  run_in:{line:reference.line,sha256:control.sha256},line:setting.line,old:setting.old};
}

export function clusterOperandCapability(run:ClusterRun,receipt:ClusterInputReceipt|undefined):1|2|undefined{
 const context=clusterScientificContext(run);
 if(!Object.hasOwn(executable,run.engine)||run.engine==='nep.eval'||!receipt||receipt.editable!==false||receipt.preview_available!==true||
    receipt.run_id!==run.id||receipt.action_revision!==run.action_revision||
    observedRunRevision(run.action_revision).expected_revision===undefined||run.migration_origin||!['draft','ready'].includes(run.status)||run.job_id||run.submit_attempted||run.superseded_by||
    context?.sourceRevision===unverifiedClusterParser)return undefined;
 const assets=run.snapshots?.filter(asset=>asset.name===receipt.name);
 const asset=assets?.length===1?assets[0]:undefined;
 if(receipt.name!==runScientificSource(run.engine,context)||!asset||asset.sha256!==receipt.sha256||asset.size!==receipt.size||
    asset.source_kind==='remote'||Object.hasOwn(run.remote_inputs??{},receipt.name))return undefined;
 if(receipt.revision_edit_schema===1)return 1;
 if(receipt.revision_edit_schema===2&&context?.sourceRevision&&receipt.revision_source_pin===context.sourceRevision&&
    receipt.revision_nep_detail_parser===context.nepDetailParser)return 2;
}

export function canPatchClusterOperand(binding:RunScienceBinding,schema:1|2|undefined):boolean{
 if(schema!==1&&schema!==2)return false;
 if(binding.kind==='native-insert')return schema===2&&binding.source.name==='nep.in'&&weights.has(binding.command)&&binding.syntax==='number';
 if(binding.kind!=='native'||!binding.source.line||!(binding.operands??[binding]).every(part=>
   !!part.source.operand&&part.source.operand<=120&&token.test(part.expected)))return false;
 if(binding.source.name==='nep.in')return legacyNep.has(binding.command)||schema===2&&binding.command==='n_max';
 if(binding.source.name!=='run.in'||!binding.affectedStages?.length)return false;
 if(binding.command==='run'&&binding.source.operand===1||binding.command==='time_step'&&binding.source.operand===1&&
    binding.expectedLine.split('#',1)[0].trim().split(/\s+/).length===2&&Number(binding.expected)>0||
    binding.command==='ensemble'&&binding.mirror==='temperature'&&binding.operands?.length===2)return true;
 // The standalone projection has already re-resolved the exact slot grammar;
 // the worker independently verifies it against the immutable bytes.
 return schema===2&&mdNumbers.has(binding.command)&&binding.syntax!=='token'&&!binding.operands&&
  (binding.command!=='time_step'||binding.source.operand===2);
}

export function clusterOperandPatch(asset:ClusterSnapshot,binding:RunScienceBinding|undefined,value:string,schema:1|2):ClusterInputPatch{
 if(!token.test(value)||!binding||binding.kind==='field'||!canPatchClusterOperand(binding,schema)||binding.source.name!==asset.name)
  throw Error('cluster_native_operand_unavailable');
 const isInsert=binding.kind==='native-insert';
 return {...schema===2&&{schema:2 as const},name:asset.name,sha256:asset.sha256,
  line:isInsert?binding.expectedText.split(/\r\n|\r|\n/).length:binding.source.line!,command:binding.command,
  operands:isInsert?[]:(binding.operands??[binding]).map(part=>({index:part.source.operand!,old:part.expected})),value};
}

export async function verifyClusterInput(run:ClusterRun,asset:ClusterSnapshot,receipt:ClusterInputReceipt){
 if(!receipt||receipt.name!==asset.name||receipt.size!==asset.size||receipt.sha256!==asset.sha256||
    receipt.run_id!==undefined&&receipt.run_id!==run.id||receipt.action_revision!==undefined&&receipt.action_revision!==run.action_revision||
    (receipt.revision_edit_schema===1||receipt.revision_edit_schema===2)&&(receipt.run_id!==run.id||observedRunRevision(run.action_revision).expected_revision===undefined||receipt.action_revision!==run.action_revision))
  return {status:'conflict' as const};
 if(receipt.preview_available!==true&&!receipt.binary)return {status:'incomplete' as const};
 return verifyRunInputText(asset,receipt,{immutable:true});
}

export function assertNativeClusterChild(parent:ClusterRun,child:ClusterRun,patchedName:string){
 const before=clusterReviewValues(parent), after=clusterReviewValues(child);
 const sameMap=(a:Record<string,string>,b:Record<string,string>)=>Object.keys(a).length===Object.keys(b).length&&
  Object.entries(a).every(([key,value])=>Object.hasOwn(b,key)&&b[key]===value);
 if(!sameMap(before.inputs,after.inputs)||
    !sameMap(before.remote_inputs,after.remote_inputs)||
    before.resources.queue!==after.resources.queue||before.resources.account!==after.resources.account||
    JSON.stringify(parent.queue_target_snapshot)!==JSON.stringify(child.queue_target_snapshot)||
    parent.cluster?.version!==child.cluster?.version||parent.cluster?.activation!==child.cluster?.activation||
    JSON.stringify(parent.cluster?.environment)!==JSON.stringify(child.cluster?.environment)||
    parent.snapshots.length!==child.snapshots.length||parent.snapshots.some(asset=>asset.name!==patchedName&&
     !child.snapshots.some(copy=>copy.name===asset.name&&copy.sha256===asset.sha256&&copy.size===asset.size&&
      (copy.source_kind??'local')===(asset.source_kind??'local'))))
  throw Error('cluster_revision_input_mismatch');
}

export function assertClusterChild(parent:ClusterRun,child:ClusterRun){
 const snapshots=child?.snapshots;
 if(!Array.isArray(snapshots)||new Set(snapshots.map(asset=>asset?.name)).size!==snapshots.length||snapshots.some(asset=>
  !asset||typeof asset.name!=='string'||typeof asset.sha256!=='string'||!/^[a-f0-9]{64}$/.test(asset.sha256)||!Number.isSafeInteger(asset.size)||asset.size<0))
  throw Error('cluster_revision_receipt_mismatch');
 if(typeof child?.id!=='string'||!child.id||child.id===parent.id||child.kind!=='cluster-run'||child.project_id!==parent.project_id||child.cluster_id!==parent.cluster_id||
    child.revision_of!==parent.id||child.engine!==parent.engine||child.directory===parent.directory||typeof child.directory!=='string'||!child.directory||typeof child.script!=='string'||!child.script||
    !['draft','ready'].includes(child.status)||child.job_id||child.submit_attempted||child.superseded_by||child.migration_origin||!canReviseIndependent(child))
  throw Error('cluster_revision_receipt_mismatch');
}
