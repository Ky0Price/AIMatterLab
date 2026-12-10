import {invoke} from './studio';
import type {TypedInvoke} from '../../contracts/dto/ipc';
import type {TaskEditRequest,TaskExecuteRequest,TaskInputReadRequest,TaskLinkRunRequest,TaskNativeParametersReadRequest,TaskNativeParametersSaveRequest} from '../../contracts/dto/workspace';
const request:TypedInvoke=invoke;

export const taskApi={
 read:(id:string)=>request('task.read',{id}),
 toolDisplay:(taskId:string)=>request('task.toolDisplay',{taskId}),
 edit:(value:TaskEditRequest)=>request('task.edit',value),
 readInput:(value:TaskInputReadRequest)=>request('task.input.read',value),
 nativeParameters:{
  read:(value:TaskNativeParametersReadRequest)=>request('task.nativeParameters.read',value),
  save:(value:TaskNativeParametersSaveRequest)=>request('task.nativeParameters.save',value),
 },
 linkRun:(value:TaskLinkRunRequest)=>request('task.linkRun',value),
 execute:(value:TaskExecuteRequest)=>request('task.execute',value),
};
