import type {TaskField,TaskStep} from '../../../contracts/workflows/task-fields.mjs';
import type {WorkflowRoadmap} from '../../../contracts/workflows/roadmap.mjs';
import type {TaskToolDisplayReceipt} from '../../../contracts/dto/workspace';
export function displayTaskModules(steps:TaskStep[],engine:unknown,roadmap?:WorkflowRoadmap,receipt?:TaskToolDisplayReceipt):TaskStep[];
export function workflowMissingTargets(steps:TaskStep[],parameters:Record<string,unknown>):{step:TaskStep;field:TaskField}[];
export function moduleFieldValue(field:TaskField,parameters:Record<string,unknown>,t:(text:string)=>string):string;
