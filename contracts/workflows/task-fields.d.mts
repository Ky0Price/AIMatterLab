export interface TaskFieldDisplay {priority:number;advanced:boolean;reason?:string}
export interface TaskToolFunction {package_id:string;package_version:string;function_id:string}
export interface TaskField {key:string;label:string;type:string;required:boolean;unit?:string;description?:string;options?:string[];advanced?:boolean;display?:TaskFieldDisplay;reference_only?:boolean;default?:string|number|boolean|null;default_source?:string}

export interface TaskStep {id:string;title:string;description?:string;tool?:string;tool_function?:TaskToolFunction;optional?:boolean;fields:TaskField[]}
export function taskFieldDisplay(value:unknown):value is TaskFieldDisplay;
export function taskToolFunction(value:unknown):value is TaskToolFunction;
export function scientificTaskSteps(steps:unknown):unknown;

export function fieldPath(key:string):string[];

export function parameterValue(parameters:Record<string,any>,key:string):any;

export function setParameter(parameters:Record<string,any>,key:string,value:any):Record<string,any>;

export function inferField(key:string,value:any,required?:boolean):TaskField;

export function flattenParameters(parameters:Record<string,any>,prefix?:string):TaskField[];

export function normalizeSteps(steps:any[],parameters?:Record<string,any>,missing?:string[]):TaskStep[];

export function fieldMissing(field:TaskField,parameters:Record<string,any>):boolean;

export function workflowMissing(steps:any[],parameters?:Record<string,any>,missing?:string[]):string[];


export function isFieldKey(key:unknown):boolean;
export function isWorkflowReferenceKey(key:unknown):boolean;

export function missingRequirements(missing?:string[]):string[];
