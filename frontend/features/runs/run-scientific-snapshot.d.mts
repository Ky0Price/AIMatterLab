import type {ScientificAdapterContext,ScientificBinding,ScientificParameterOptions} from '../../../contracts/workflows/scientific-parameter-view.mjs';
import type {TaskField} from '../../../contracts/workflows/task-fields.mjs';
import type {TaskNativeParameterProjection,TaskNativeParameterSource} from '../../../contracts/dto/workspace';
export interface RunInputAsset {name:string;sha256:string;size:number}
export interface RunInputReceipt extends RunInputAsset {editable?:boolean;text?:string;binary?:boolean;truncated?:boolean;reason?:string}
export function runScientificSource(engine:string,context?:ScientificAdapterContext):string|undefined;
export function runInputAsset(run:{inputs:Record<string,string>;snapshots?:unknown},name:string):RunInputAsset|undefined;
export function verifyRunInputText(asset:RunInputAsset,receipt:RunInputReceipt,{immutable}?:{immutable?:boolean}):Promise<{status:'ready';text:string}|{status:'conflict'|'incomplete'|'binary'}>;
export type RunScienceBinding=Exclude<ScientificBinding,{kind:'native'}>|(Extract<ScientificBinding,{kind:'native'}>&{
 operands?:Extract<ScientificBinding,{kind:'native'}>[];mirror?:'steps'|'time'|'temperature';
});
export function projectRunScience(options:{engine:string;context?:ScientificAdapterContext;parameters:Record<string,unknown>;fields:TaskField[];inputs:ScientificParameterOptions['inputs'];source?:TaskNativeParameterSource&{text:string};readOnly?:boolean;localGpumdMirrors?:boolean;allowNative?:(binding:RunScienceBinding)=>boolean}):{fields:TaskField[];projection:TaskNativeParameterProjection;bindings:Map<string,RunScienceBinding>};
export function editRunScience(text:string,bindings:Map<string,ScientificBinding>,key:string,value:string):string;
export function updateLocalGpumdStepMirrors(engine:string,parameters:Record<string,unknown>,text:string,binding:ScientificBinding|undefined,view:TaskNativeParameterProjection):Record<string,unknown>;
