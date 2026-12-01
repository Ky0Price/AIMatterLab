export interface EditableProjectSpec {name:string;policy:{engines:string[];gpus:number[];max_seconds:number;max_concurrent:number;input_roots:string[];environments:string[];clusters?:string[];local_compute?:import('../dto/compute').LocalComputePolicy}}

export function validateProjectSpec(spec:any,engines:string[]):void;
export function validLocalCompute(value:unknown):boolean;
export const FIELDS:string[];
export function object(value:any):boolean;
export function isLocalGpuId(value:unknown):value is number;
export function validLocalGpuIds(value:unknown):value is number[];
