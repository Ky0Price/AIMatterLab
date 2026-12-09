import {createHash} from 'node:crypto';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {resourceDeploymentQueue,paidQueueReview,paidQueuePolicy} from '../../../contracts/compute/deployment-authorization.mjs';
import {deploymentWorker} from './deployment-state.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function assertDeploymentOwner(task){
 if(!task.provider||!task.threadId)throw Error('请从此计算流程所属会话打开运行设置。');
}

export async function describeWorkflowDeploymentScope(worker,task,config,inputs,guard){
 return describeConversationDeploymentScope(deploymentWorker(worker),worker.request.bind(worker),task,config,inputs,guard);
}

export async function describeConversationDeploymentScope(binding,request,task,config,{engines,localInputs,environments=[],remoteInputs=[],resourceId,workspaceId,requestKey,approvePaidQueue,verifyRegisteredTarget},guard){
 assertDeploymentOwner(task);
 const remote=config.target==='cluster';
 const targets=await request('GET',remote?'/api/clusters':'/api/environments');
 guard();
 const selected=Array.isArray(targets)&&targets.find(target=>target.id===config.targetId);
 const environmentIds=remote?[]:[...new Set([config.targetId,...environments])].sort();
 if(!selected||environmentIds.some(id=>!targets.some(target=>target.id===id)))throw Error('所选计算资源已不在登记列表中，请重新选择。');

 verifyRegisteredTarget?.(selected);
 let queue=remote?resourceDeploymentQueue(selected,engines):null;
 let paid=remote&&paidQueueReview(selected,engines,config.resources?.queue_target_id,config.resources,config.maxSeconds,config.paidConditions);
 let authorization;
 if(paid){
  guard();
  authorization=await approvePaidQueue?.(paid);
  if(authorization!==true&&!authorization?.authorization)throw Object.assign(Error('operation_declined_by_user'),{operationNotStarted:true});
  guard();authorization?.assertCurrent?.();
  const seconds=config.maxSeconds??authorization?.user_max_seconds;
  if(seconds!=null&&paid.user_max_seconds==null)paid=paidQueueReview(selected,engines,config.resources.queue_target_id,config.resources,seconds,config.paidConditions);
  const latest=await request('GET','/api/clusters');guard();
  const observed=Array.isArray(latest)&&latest.find(row=>row.id===selected.id);
  verifyRegisteredTarget?.(observed);
  if(!isDeepStrictEqual(paid,paidQueueReview(observed,engines,config.resources.queue_target_id,config.resources,seconds,config.paidConditions)))
   throw Error('The paid queue configuration changed during review');
  authorization?.assertCurrent?.();
  queue={policy:paidQueuePolicy(paid),targets:selected.queue_targets.filter(target=>target.id===paid.queue_target_id)};
 }
 if(queue){
  if(config.queueSelection!=='policy')throw Error('请选择此计算资源已登记的队列环境。');
  const targetId=config.resources.queue_target_id;
  if(!queue.targets.length||targetId&&!queue.targets.some(target=>target.id===targetId))throw Error('此资源没有可用于当前引擎的已授权队列环境。');
 }
 if(localInputs.some(file=>typeof file!=='string'||!path.posix.isAbsolute(file)||path.posix.normalize(file)==='/'||/[\\\r\n\0]/.test(file)))
  throw Error('请选择作业服务可读取的完整 Linux 输入文件路径。');
 const scope={owner:digest([task.provider,task.threadId]),workflow:task.id,resource:digest(binding),
  ...remote&&engines.some(engine=>engine.startsWith('private.'))?{conversation:{provider:task.provider,thread_id:task.threadId}}:{},
  ...resourceId?{resourceId}:{},...workspaceId?{workspaceId}:{},target:config.target,targetId:config.targetId,targetVersion:selected.version??null,
  ...remoteInputs.length?{remoteInputs:[...new Set(remoteInputs)].sort()}:{}};
 const policy={engines:[...new Set(engines)].sort(),gpus:remote?[]:[config.gpu],max_seconds:config.maxSeconds??paid?.user_max_seconds??paid?.site_max_seconds??selected.queue_targets?.find(row=>row.id===config.resources?.queue_target_id)?.limits?.max_seconds??selected.limits?.max_seconds??null,max_concurrent:1,
  ...config.localPurpose==='compute'?{local_compute:{purpose:'compute',cpus:config.resources.cpus,memory_mb:config.resources.memory_mb}}:{},
  input_roots:[...new Set(localInputs)].sort(),environments:environmentIds,clusters:remote?[config.targetId]:[],
  ...(queue?{cluster_queue_policies:{[config.targetId]:queue.policy}}:{})};
 // The worker enforces immutability for this ID. An independent job retry
 // with a changed allocation must collide with the original request.
 const identity=requestKey?[scope.owner,scope.workflow,scope.resource,resourceId,requestKey]:[scope,config,policy];
 const id='workflow-scope-'+digest(identity).slice(0,48);
 policy.input_roots.push(path.posix.join(binding.root,'projects',id,'inputs'));
 return {id,name:id,conversation_scope:scope,policy};
}

export async function ensureWorkflowDeploymentScope(worker,task,config,inputs,guard){
 const project=await describeWorkflowDeploymentScope(worker,task,config,inputs,guard);
 const saved=await worker.request('POST','/api/projects',project);
 guard();
 if(!saved||saved.id!==project.id||!isDeepStrictEqual(saved.conversation_scope,project.conversation_scope)||!isDeepStrictEqual(saved.policy,project.policy))
  throw Error('作业服务返回的会话权限与当前部署不一致。');
 return project.id;
}
