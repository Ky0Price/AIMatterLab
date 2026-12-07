import {isDeepStrictEqual as equal} from 'node:util';
import {validDeploymentDraft,sameDeploymentConfig} from "../../../contracts/compute/deployment-draft.mjs";

import {requireTaskRequest} from './review-authority.mjs';
import {assertTaskWorker,actualAuthoringWorker} from "../../../contracts/compute/task-worker-binding.mjs";

const request=(value,keys)=>requireTaskRequest(value,keys,'Invalid typed deployment request');
export function deploymentWorker(worker){if(worker?.identity?.kind==='ssh')return actualAuthoringWorker(worker);if(!worker?.connection||!worker.identity?.distribution||!worker.identity?.root)throw Error('请连接此流程的作业服务后继续。');const port=worker.connectionTarget?.port;if(port!==undefined&&(!Number.isInteger(port)||port<1024||port>65535))throw Error('实际作业服务端口无效，请重新核对连接。');return {...structuredClone(worker.identity),...port!==undefined?{port}:{}};}
export function assertDeploymentWorker(task,worker){assertTaskWorker(task,worker);}
export function assertConfirmedDeployment(task){if(task.deploymentDraft&&!sameDeploymentConfig(task.deploymentDraft.config,task.deployment?.config))throw Error('部署草稿与已确认版本不同，请先保存并核对最新部署设置。');}
export function saveDeploymentDraft(records,worker,args){
 request(args,['taskId','value','expectedRevision','mutationId']);const {taskId,value,expectedRevision,mutationId}=args;
 const task=records.read(taskId);if(task.workflowVersion!==2)throw Error('This workflow uses the legacy execution page');
 if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||typeof mutationId!=='string'||!/^[A-Za-z0-9_-]{8,100}$/.test(mutationId))throw Error('无效的部署草稿保存请求');
 const config=validDeploymentDraft(value),identity=deploymentWorker(worker);assertDeploymentWorker(task,worker);
 if(task.deploymentDraft?.lastMutationId===mutationId){if(!equal(config,task.deploymentDraft.config))throw Error('部署草稿请求内容发生变化');return task;}
 if((task.deploymentDraft?.revision||0)!==expectedRevision)throw Error('部署设置已在其他页面更新；本机修改保留，请重新读取并核对。');
 task.deploymentDraft={revision:expectedRevision+1,config,workerBinding:identity,lastMutationId:mutationId};return records.save(task);
}
export async function deploymentContext(records,worker,args){
 request(args,['taskId']);const {taskId}=args;
 const task=records.read(taskId),connection=worker.connection,identity=deploymentWorker(worker);assertDeploymentWorker(task,worker);
 const [environments,clusters]=await Promise.all(['/api/environments','/api/clusters'].map(route=>worker.request('GET',route)));
 if(worker.connection!==connection||!equal(identity,deploymentWorker(worker)))throw Error('作业服务连接已变化，请重新读取当前流程。');
 if(![environments,clusters].every(Array.isArray))throw Error('计算环境或集群列表尚未完整读取，请重试。');
 return {taskId,worker:identity,environments,clusters};
}
