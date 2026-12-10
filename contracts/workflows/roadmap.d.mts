import type {TaskNativeParameterRow,TaskNativeParametersReadResult} from '../dto/workspace';

export interface ProductCheck {requirement:string;fact:string;op:'eq'|'ge'|'le'|'contains';value:string|number}
export interface RoadmapResource {id:string;label:string;short_label?:string;format?:string;requirements?:string[];checks?:ProductCheck[];field?:string;file_name?:string;basis?:'user'|'inferred'}
export interface RoadmapPort {port:string;resource:string}
export interface RoadmapComponent {id:string;role:string;label?:string;short_label?:string}
export interface RoadmapStep {id:string;tool:string;label:string;short_label?:string;parameter_field?:string;inputs:RoadmapPort[];outputs:RoadmapPort[];depends_on?:string[];components?:RoadmapComponent[];runtime?:{top?:string;bottom?:string};runtime_labels?:Partial<Record<'top'|'bottom',{short_label:string;label?:string}>>}
export interface RoadmapNativeDisplayTarget {step_id:string;port:string;row_id:string;stage:number}
export type RoadmapDisplayPrimary =
 | {kind:'note';label:string;text:string}
 | {kind:'resource';label:string;step_id:string;resource_id:string}
 | {kind:'field';label:string;step_id:string;field:string}
 | ({kind:'native';label:string}&RoadmapNativeDisplayTarget);
export interface RoadmapDisplayGroup {id:string;label:string;members:string[];primary?:RoadmapDisplayPrimary[]}
export type RoadmapDisplayFieldType = 'number'|'integer'|'boolean';
export type RoadmapDisplayPrimaryView =
 | (Extract<RoadmapDisplayPrimary,{kind:'note'}>&{editable:false})
 | (Extract<RoadmapDisplayPrimary,{kind:'resource'}>&{editable:false;native_target?:RoadmapNativeDisplayTarget})
 | (Extract<RoadmapDisplayPrimary,{kind:'field'}>&{editable:true;field_type:RoadmapDisplayFieldType})
 | {kind:'field';label:string;editable:false;source:{step_id:string;field:string}};
export interface RoadmapDisplayGroupView {id:string;label:string;members:string[];primary:RoadmapDisplayPrimaryView[]}
export type RoadmapDisplayPrimaryExtendedView = RoadmapDisplayPrimaryView
 | (Extract<RoadmapDisplayPrimary,{kind:'field'}>&{editable:true;field_type:'text'|'multiline'|'select'})
 | {kind:'native';label:string;source:RoadmapNativeDisplayTarget;editable:false;row?:TaskNativeParameterRow}
 | {kind:'native';label:string;source:RoadmapNativeDisplayTarget;editable:true;row:TaskNativeParameterRow};
export type RoadmapDisplayGroupExtendedView = Omit<RoadmapDisplayGroupView,'primary'>&{primary:RoadmapDisplayPrimaryExtendedView[]};
export interface RoadmapDisplayOptions {
 extended:true;
 /** Use only fresh observations owned by the current desktop view. The original receipt supplies the save capability. */
 native?: {taskId:string;parameterRevision:number;receipts:ReadonlyMap<string,TaskNativeParametersReadResult>};
}
export interface WorkflowRoadmap {schema_version:1;tool_group?:{id:string;version:string};resources:RoadmapResource[];inputs:string[];steps:RoadmapStep[];outputs:string[];display_groups?:RoadmapDisplayGroup[]}
export interface RoadmapDisplayForm {
 steps?: readonly (string|{id:string;tool?:string;fields:readonly {key:string;type:string;reference_only?:boolean;options?:readonly string[]}[]})[];
 parameters?: Record<string,unknown>;
 authoring?: {compositionAuthority?:{fields?: readonly {key:string}[]}};
}
export interface RoadmapFinding {code:'no_outputs'|'input_needed'|'ambiguous_file'|'confirm'|'no_source'|'unused_input'|'unused_step'|'unused_resource';resource?:string;step?:string}
export interface RoadmapAnalysis {order:string[];depths:Record<string,number>;goals:{output:string;inputs:string[];steps:string[];unresolved:string[]}[];findings:RoadmapFinding[]}
export function validateRoadmap(value:unknown):WorkflowRoadmap;
export function executionRoadmap(plan:WorkflowRoadmap):Omit<WorkflowRoadmap,'display_groups'>;
export function projectRoadmapDisplayGroups(plan:WorkflowRoadmap|undefined,task?:RoadmapDisplayForm):RoadmapDisplayGroupView[];
export function projectRoadmapDisplayGroups(plan:WorkflowRoadmap|undefined,task:RoadmapDisplayForm|undefined,options:RoadmapDisplayOptions):RoadmapDisplayGroupExtendedView[];
export function roadmapComponents(step:RoadmapStep):RoadmapComponent[];
export function withRoadmapPrerequisites(plan:WorkflowRoadmap,groupSteps:{id:string;depends_on?:string[]}[]):WorkflowRoadmap;
export function resolveRoadmapInput(parameters:Record<string,unknown>,resource:RoadmapResource):{value:unknown;ambiguous?:boolean};
export function analyzeRoadmap(plan:WorkflowRoadmap,parameters?:Record<string,unknown>):RoadmapAnalysis;
