export interface ProductCheck {requirement:string;fact:string;op:'eq'|'ge'|'le'|'contains';value:string|number}
export interface RoadmapResource {id:string;label:string;short_label?:string;format?:string;requirements?:string[];checks?:ProductCheck[];field?:string;file_name?:string;basis?:'user'|'inferred'}
export interface RoadmapPort {port:string;resource:string}
export interface RoadmapComponent {id:string;role:string;label?:string;short_label?:string}
export interface RoadmapStep {id:string;tool:string;label:string;short_label?:string;parameter_field?:string;inputs:RoadmapPort[];outputs:RoadmapPort[];depends_on?:string[];components?:RoadmapComponent[];runtime?:{top?:string;bottom?:string};runtime_labels?:Partial<Record<'top'|'bottom',{short_label:string;label?:string}>>}
export interface WorkflowRoadmap {schema_version:1;tool_group?:{id:string;version:string};resources:RoadmapResource[];inputs:string[];steps:RoadmapStep[];outputs:string[]}
export interface RoadmapFinding {code:'no_outputs'|'input_needed'|'ambiguous_file'|'confirm'|'no_source'|'unused_input'|'unused_step'|'unused_resource';resource?:string;step?:string}
export interface RoadmapAnalysis {order:string[];depths:Record<string,number>;goals:{output:string;inputs:string[];steps:string[];unresolved:string[]}[];findings:RoadmapFinding[]}
export function validateRoadmap(value:unknown):WorkflowRoadmap;
export function roadmapComponents(step:RoadmapStep):RoadmapComponent[];
export function withRoadmapPrerequisites(plan:WorkflowRoadmap,groupSteps:{id:string;depends_on?:string[]}[]):WorkflowRoadmap;
export function resolveRoadmapInput(parameters:Record<string,unknown>,resource:RoadmapResource):{value:unknown;ambiguous?:boolean};
export function analyzeRoadmap(plan:WorkflowRoadmap,parameters?:Record<string,unknown>):RoadmapAnalysis;
