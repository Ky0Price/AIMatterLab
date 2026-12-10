import {isDeepStrictEqual as equal} from 'node:util';
import {posix} from 'node:path';
import {validDeployment} from '../../contracts/compute/deployment.mjs';
import {paidQueueReview} from '../../contracts/compute/deployment-authorization.mjs';
import {matchesResourceWorkspaceReceipt} from '../../backend/main/workspace/resource-workspace.mjs';
import {canonicalInputPath,delegatedWalltime,inInputRoots} from '../../backend/main/workspace/roadmap-delegated-plan.mjs';
import {assertDeploymentWorker} from '../../backend/main/workspace/deployment-state.mjs';
import {observedSshRoadmapFormat} from '../../backend/main/workspace/roadmap-execution.mjs';

function originalServiceBinding(resourceCapture){
 const bindings=resourceCapture?.bindings??[];
 if(bindings.length!==1||!bindings[0]?.service)missing('请核对本次发送前已授权的唯一作业服务','Select one authorized job service before delegating submission');
 return bindings[0];
}

// Check the real original grant before sending any classifier data. This check
// has no worker writes, paid prompt or access to model-generated allocation.
export async function checkManagedRoadmapDirection({resources,scope,resourceCapture,task,guard}){
 const pinned=originalServiceBinding(resourceCapture);
 const port=await resources.roadmapLease(scope,pinned.id,{sourceId:pinned.service,generation:pinned.serviceGeneration,leaseId:pinned.leaseId,workspaceId:pinned.workspaceId,guard,readOnly:true});
 const check=()=>{guard();port.assertCurrent();};check();
 if(task.customCv?.id)missing('此会话只共享私有定义','This conversation shares a private definition only');
 const saved=task.deployment?.config;
 if(!Array.isArray(port.grant.clusterIds)||!port.grant.clusterIds.length||
    saved&&(saved.target!=='cluster'||!port.grant.clusterIds.includes(saved.targetId)||saved.projectId&&saved.projectId!==scope.projectId))
  missing('原作业服务没有适用的集群授权','The original service does not authorize a cluster for this graph');
 assertDeploymentWorker(task,{identity:port.binding,connection:{health:port.health}});
 observedSshRoadmapFormat(port.binding,port.binding,port.health);
 return check;
}

const missing=(what,en)=>{throw Object.assign(Error(what+' / '+en),{operationNotStarted:true});};
const allocationKeys=['cpus','gpus','memory_mb'];
function sameService(left,right){return left.resourceId===right.resourceId&&left.sourceId===right.sourceId&&equal(left.binding,right.binding)&&
 left.workspaceId===right.workspaceId&&left.workspaceRoot===right.workspaceRoot&&left.format===right.format;}
function limitsApply(values,limits){return allocationKeys.every(key=>Number.isSafeInteger(limits?.[key])&&values[key]<=limits[key]);}
function originalQueueOrder(policy,profile){
 const allowed=policy?.allowed_target_ids,order=policy?.new_submission_order,valid=ids=>Array.isArray(ids)&&ids.length<=64&&
  new Set(ids).size===ids.length&&ids.every(id=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(id));
 if(!Number.isSafeInteger(profile.version)||profile.version<1||policy?.profile_version!==profile.version||!valid(allowed)||!valid(order)||
    allowed.length!==order.length||(!Array.isArray(profile.queue_targets)||!order.every(id=>allowed.includes(id)&&profile.queue_targets.filter(row=>row.id===id).length===1)))return null;
 return [...order];
}
const dateOf=now=>[now.getFullYear(),now.getMonth()+1,now.getDate()].map((n,i)=>String(n).padStart(i?2:4,'0')).join('-');
const protectedPath=file=>file.split('/').some(part=>['custom-cv-library','.ssh','.aws','.azure','.gnupg','.kube','.codex','.git'].includes(part.toLowerCase()));
const credentialPath=file=>/(^|\/)(credentials(?:\.[^/]*)?|id_(?:rsa|ed25519|ecdsa)(?:\.pub)?|materials-project\.bin|.*(?:credential|secret|token)[^/]*\.(?:bin|key|pem))$/i.test(file);

/** Bind the worker, workspace, target and budget without creating a desktop deployment receipt. */
export function managedRoadmapResolver({resources,resourceWorkspace,scope,resourceCapture,intent,signal}){
 return async ({task,allocation,inputs,original,origin,guard,user})=>{
  const pinned=original?null:originalServiceBinding(resourceCapture);
  if(original){
   guard();
   if(task.id!==original.taskId)missing('流程身份已变化','The original task identity changed');
   if(origin&&origin.sourceId!==original.source.sourceId)missing('原作业服务已变化','The original service identity changed');
   // workflow-scope projects are intentionally absent from /api/projects.
   if(original.target.project_id!==scope.projectId&&!/^workflow-scope-[a-f0-9]{48}$/.test(original.target.project_id))
    missing('原冻结项目的授权已无法核对','The original frozen project authorization cannot be verified');
  }
  // Match a reader's selected generation, not the submission's generation.
  // No pin means the original verified workspace can be reacquired for reads.
  const port=await resources.roadmapLease(scope,original?.source.resourceId??pinned.id,{...original?
   {sourceId:original.source.sourceId,generation:origin?.generation,workspaceId:original.source.workspaceId,readOnly:true}:
   {sourceId:pinned.service,generation:pinned.serviceGeneration,leaseId:pinned.leaseId,workspaceId:pinned.workspaceId},guard});
  const assertCurrent=()=>{guard();port.assertCurrent();};
  assertCurrent();
  const {workspace,binding}=port;
  const proof={resourceId:port.resourceId,sourceId:port.sourceId,generation:port.generation,binding,
   workspaceId:workspace.workspaceId,workspaceRoot:workspace.root,format:observedSshRoadmapFormat(binding,binding,port.health)};
  let checkOrderedPreview;
   const request=async(method,route,data,before)=>{
    const result=await port.request(method,route,data,health=>{
    assertCurrent();if(observedSshRoadmapFormat(binding,binding,health)!==proof.format)throw Error('The original worker receipt format changed.');before?.();
  });
   if(route==='/api/workflow/roadmap/preview')checkOrderedPreview?.(result);
    return result;
   };
   const worker={identity:binding,connection:{health:port.health},request};
  const sessionRef={resource_id:workspace.resourceId,provider:scope.provider,thread_id:scope.threadId};
  function checkSession(value){
   if(value&&!matchesResourceWorkspaceReceipt(value,workspace,scope))missing('原工作区已变化','The original conversation workspace changed');
   return value;
  }
  async function checkPrivate(paths){
   const policy=await request('POST','/api/custom-cv/access',{provider:scope.provider});assertCurrent();
   const ids=new Set([scope.projectId,task.authoring?.projectId,task.deployment?.config?.projectId].filter(Boolean));
   if(!Array.isArray(policy?.blocked_project_ids)||!Array.isArray(policy?.blocked_paths)||!Array.isArray(policy?.bindings)||
      policy.blocked_project_ids.some(id=>ids.has(id))||policy.bindings.some(row=>row.workspace_id===task.id||ids.has(row.project_id)))
    missing('私有科学输入的执行权限未核对','Private scientific input scope is unavailable or only permits definition sharing');
   const protectedRoots=[...policy.blocked_paths,...policy.bindings.flatMap(row=>[...(row.paths??[]),posix.join(binding.root,'projects',row.project_id,'inputs')])];
   if(Object.values(paths??{}).some(file=>credentialPath(file)||protectedPath(file)||inInputRoots(file,protectedRoots)))
    missing('流程引用了私有或受保护的输入','Workflow references protected input paths');
  }
  const clusterProfile=async (clusterId,observe=false)=>{
   const profile=await request('POST','/api/cluster/profile',{cluster_id:clusterId});assertCurrent();
   if(profile?.id!==clusterId||!observe&&profile.enabled===false||profile.transport_kind!=='ssh-service-local'||!equal(profile.service_binding,{root:binding.root,...binding.hostIdentity}))
    missing('集群未在此原作业服务登记','Cluster not registered on the original service');
   return profile;
  };
  if(task.customCv?.id)missing('此会话只共享私有定义','This conversation shares a private definition only');
  if(original&&(!sameService(original.source,proof)||origin?.generation!==undefined&&proof.generation!==origin.generation||
     !port.grant.clusterIds.includes(original.target.cluster_id)))missing('原服务、工作区或项目授权已变化','Original service, workspace or project grant changed');
  await checkPrivate(inputs);assertCurrent();
  if(original){
   // A subsequently disabled queue is not a reason to resubmit or lose an
   // existing receipt. The service and owning cluster grant still must match.
   await clusterProfile(original.target.cluster_id,true);
   const session=checkSession(await request('POST','/api/resource-workspace/session',sessionRef));assertCurrent();
   if(!session||session.workspace_id!==original.workspaceReceipt?.workspaceId||session.path!==original.workspaceReceipt.path||
      original.workspace.choice==='session'&&session.path!==original.workspace.root)missing('无法核对原工作目录','Cannot verify the original work directory');
   return {worker,assertCurrent,proof};
  }
  // Only the independently interpreted and byte-verified human settings enter sizing.
  if(!user)missing('原发送不包含明确的整图提交委托','The original send does not clearly delegate whole-graph submission');
  const fromSaved=task.deployment?.config;
  if(fromSaved&&fromSaved.target!=='cluster')missing('原流程部署并非此集群','The saved workflow deployment does not select this cluster');
  const projectRows=async()=>{
   if(!scope.projectId)return null;
   const rows=await request('GET','/api/projects');assertCurrent();
   const projects=Array.isArray(rows)?rows.filter(row=>row?.id===scope.projectId):[];
   if(projects.length!==1)missing('原项目不在此作业服务','The original project is not present on this service');
   return projects[0];
  };
  const project=await projectRows();assertCurrent();
  if(project&&!project.authoring_only&&!Array.isArray(project.policy?.input_roots))missing('原项目输入授权未核对','The original project input authorization is unavailable');
  if(project&&fromSaved?.projectId&&fromSaved.projectId!==project.id)missing('原部署项目与会话项目不一致','The saved deployment targets a different project');
  const clusters=port.grant.clusterIds.filter(id=>!project||project.authoring_only||project.policy.clusters?.includes(id));
  const clusterId=fromSaved?.targetId??user.cluster_id??(clusters.length===1?clusters[0]:null);
  if(!clusterId||!clusters.includes(clusterId)||user.cluster_id&&user.cluster_id!==clusterId||allocation.cluster_id&&allocation.cluster_id!==clusterId)
   missing('请选择已授权的具体集群','Specify the exact authorized cluster');
  const profile=await clusterProfile(clusterId);
  const engines=[...new Set(task.roadmap.steps.map(step=>step.tool))];
  const computeProject=project&&!project.authoring_only?project:null;
  const policy=computeProject?.policy,queuePolicy=policy?.cluster_queue_policies?.[clusterId];
  if(fromSaved?.inputSource==='remote'&&!computeProject)missing('此图未绑定已授权的远端输入项目','This workflow does not bind an authorized remote input project');
  if(policy&&(!engines.every(engine=>policy.engines?.includes(engine))||!Number.isSafeInteger(policy.max_seconds)||policy.max_seconds<1))
   missing('原项目未授权流程工具或时限','The original project does not authorize the workflow engines or a valid time limit');
  const hasTargets=Array.isArray(profile.queue_targets);
  const candidates=hasTargets?profile.queue_targets.filter(row=>row.enabled&&row.usage_class!=='unknown'&&engines.every(engine=>row.engines?.includes(engine))&&
   (!policy||queuePolicy?.profile_version===profile.version&&Array.isArray(queuePolicy.allowed_target_ids)&&queuePolicy.allowed_target_ids.includes(row.id))):[];
  const savedQueue=fromSaved?.resources?.queue_target_id||undefined;
  const explicit=savedQueue??user.queue_target_id;
   const requiresGpu=engines.some(engine=>engine.endsWith('sampling')||engine==='bias.validate'); // cluster._prepare
   const automatic=hasTargets&&!explicit&&fromSaved?.queueSelection==='policy';
   const ordered=automatic&&computeProject&&(!fromSaved.projectId||fromSaved.projectId===computeProject.id)?originalQueueOrder(queuePolicy,profile):null;
  // Select against the registration and human/saved limits, not model suggestions.
   const defaults={cpus:1,gpus:0,memory_mb:1024}; // Ordinary worker resource defaults.
   function size(queue,suggestions){
    const limits=queue?.limits??profile.limits,granted={},conflicts=[];
   for(const key of allocationKeys){
    const saved=fromSaved?.resources?.[key],specified=user[key],proposed=suggestions?.resources?.[key];
    const exact=specified!==undefined&&!user.upper[key]?specified:undefined;
    const hard=limits?.[key],minimum=key==='gpus'&&(!automatic||!requiresGpu)?0:1;
    const bound=Math.min(hard,user.upper[key]?specified:Infinity,saved??Infinity);
    const preference=user.upper[key]?proposed??(saved===undefined?undefined:Math.min(saved,bound)):saved??proposed;
     const fallback=Math.max(minimum,defaults[key]);
     const effective=exact??preference??Math.min(fallback,bound);
    if(!Number.isSafeInteger(hard)||!Number.isSafeInteger(effective)||effective<minimum||effective>bound||
       proposed!==undefined&&proposed!==effective)conflicts.push(key);
    granted[key]=effective;
   }
  // Only an original setting can supply a user walltime. An upper bound can
   // be narrowed; without one the worker derives time from the original site.
   const savedTime=fromSaved?.maxSeconds??null,statedTime=user.max_seconds??null;
   const fixedTime=statedTime!==null&&!user.upper.max_seconds;
   const hard=[policy?.max_seconds,limits?.max_seconds,profile.limits?.max_seconds].filter(n=>Number.isSafeInteger(n)&&n>0);
   const timeCeiling=Math.min(...hard,savedTime??Infinity,statedTime??Infinity);
   const proposedTime=suggestions?.max_seconds; // Without a human setting, journal separately; never dispatch it.
   const userCeiling=statedTime??savedTime;
    const maxSeconds=fixedTime?statedTime:userCeiling===null?null:proposedTime??timeCeiling;
   if(maxSeconds!==null&&(maxSeconds>timeCeiling||maxSeconds>604800)||
      proposedTime!==undefined&&userCeiling!==null&&(proposedTime>timeCeiling||fixedTime&&proposedTime!==statedTime))conflicts.push('walltime');
   const sitePolicySeconds=queue?.limits?.max_seconds??profile.limits?.max_seconds??null;
    const projectSeconds=policy?policy.max_seconds:maxSeconds??sitePolicySeconds;
   const walltime=conflicts.includes('walltime')?null:delegatedWalltime(maxSeconds,projectSeconds,queue);
    if(walltime&&Number.isSafeInteger(profile.limits?.max_seconds)&&(walltime.seconds===null||walltime.seconds>profile.limits.max_seconds))
     conflicts.push('walltime');
    return {conflicts,granted,sitePolicySeconds,projectSeconds,walltime,maxSeconds,userCeiling,fixedTime,statedTime,proposedTime};
   }
   function selectOrdered(rows){
    for(const id of ordered??[]){
     const row=rows.find(row=>row.id===id);
     if(!row||row.usage_class!=='owned'||row.enabled!==true||!Array.isArray(row.engines)||!engines.every(engine=>row.engines.includes(engine)))continue;
     if(fromSaved?.resources?.queue&&fromSaved.resources.queue!==row.queue||fromSaved?.resources?.account&&fromSaved.resources.account!==(row.account??''))continue;
     try{if(!size(row).conflicts.length)return row;}catch{/* This registration cannot satisfy the walltime policy. */}
    }
   }
   const selectedId=explicit??(candidates.length===1&&candidates[0].usage_class==='owned'?candidates[0].id:null);
   const queue=automatic?selectOrdered(candidates):candidates.find(row=>row.id===selectedId&&['owned','paid'].includes(row.usage_class));
   const queueId=queue?.id??null;
   if(hasTargets&&!queue||!hasTargets&&(queuePolicy||explicit||allocation.queue_target_id||!profile.queue)||
      user.queue_target_id&&user.queue_target_id!==queueId||allocation.queue_target_id&&allocation.queue_target_id!==queueId)
    missing('请选择此流程已授权的登记队列环境','Specify the exact registered queue environment authorized for all workflow steps');
   const {conflicts,granted,sitePolicySeconds,projectSeconds,walltime,maxSeconds,userCeiling,fixedTime,statedTime,proposedTime}=size(queue,allocation);
   if(conflicts.length)missing('以下申请与本次明确值、原设置或硬限额不符: '+conflicts.join(', '),
    'These requested values do not match the explicit setting or exceed the original limit: '+conflicts.join(', '));
  if(fromSaved?.resources?.queue&&fromSaved.resources.queue!==(queue?.queue??profile.queue)||fromSaved?.resources?.account&&fromSaved.resources.account!==(queue?.account??''))
   missing('已保存的队列或计费账号与原登记不一致','Saved queue or billing account differs from the registration');
  const config=validDeployment({target:'cluster',targetId:clusterId,projectId:scope.projectId??'',directoryName:'roadmap',maxSeconds,
   ...queue?{queueSelection:'policy'}:{},...fromSaved?.paidConditions?{paidConditions:fromSaved.paidConditions}:{},
   resources:{...granted,...queue?{queue_target_id:queue.id}:{queue:profile.queue},...fromSaved?.resources?.qos?{qos:fromSaved.resources.qos}:{}}});
  const session=checkSession(await request('POST','/api/resource-workspace/session',sessionRef));assertCurrent();
  if(automatic)checkOrderedPreview=review=>{
    assertCurrent();
    if(review?.task_id===task.id&&review.missing_tools?.length)return;
    const steps=review?.snapshot?.steps,expectedEnvironment={...queue.environment,id:queueId};
    if(!Array.isArray(steps)||steps.length!==task.roadmap.steps.length||steps.some(step=>
      !equal(step.environment,expectedEnvironment)||step.target?.resources?.queue_target_id!==queueId||
      step.target?.max_seconds!==maxSeconds||step.target?.resources?.seconds!==walltime.seconds))
     missing('冻结节点与原顺序所选队列环境不一致','Frozen nodes do not match the ordered queue environment and walltime');
   };
   const projectRoots=project?[...(project.policy?.input_roots??[]),posix.join(binding.root,'projects',project.id,'inputs')]:[];
  const inputRoots=[...new Set(computeProject?projectRoots:[...projectRoots,...(profile.read_roots??[]),port.projectInputRoot,session?.path])].filter(canonicalInputPath).sort();
  for(const [id,file] of Object.entries(inputs))if(!inInputRoots(file,inputRoots))
   missing('输入不在原授权范围: '+id,'Select or import that input into an already authorized root');
  let paid;
  if(queue?.usage_class==='paid'){
   const review=paidQueueReview(profile,engines,queue.id,config.resources,maxSeconds,config.paidConditions);

   if(policy&&(!queuePolicy.paid?.permitted||!queuePolicy.paid.conditions_known||!limitsApply(granted,queuePolicy.paid.limits)||
      queuePolicy.paid.limits.max_seconds!=null&&(walltime.seconds===null||walltime.seconds>queuePolicy.paid.limits.max_seconds)))
    missing('项目没有覆盖此付费分配的授权','Project does not permit this paid allocation');
   paid=await port.approvePaid(intent.id,{...review,nodes:task.roadmap.steps.map(step=>step.id),task_revision:task.parameterRevision},signal);assertCurrent();
   if(!paid?.authorization)missing('需要单独核对付费队列授权','Separate paid queue authorization is required');
   paid.assertCurrent();
  }
  const authority=row=>row&&{id:row.id,revision:row.revision??null,authoring:row.authoring_only??false,policy:row.policy};
  const recheck=async()=>{
   if(!equal(authority(await projectRows()),authority(project)))missing('原项目政策已变化','Original project policy changed');
   const latest=await clusterProfile(clusterId),descriptor=row=>({id:row.id,version:row.version,service_binding:row.service_binding,scheduler:row.scheduler,
    billing_account_key:row.billing_account_key,limits:row.limits,read_roots:row.read_roots,queue:row.queue,
    environment:row.environment,activation:row.activation,selected:row.queue_targets?.find(target=>target.id===queueId)});
   if(!equal(descriptor(latest),descriptor(profile))||automatic&&(!equal(originalQueueOrder(queuePolicy,latest),ordered)||!equal(selectOrdered(latest.queue_targets),queue)))missing('原队列环境或硬限额已变化','Registered queue or hard limits changed');
   await checkPrivate(inputs);assertCurrent();paid?.assertCurrent();
  };
  return {worker,proof,workspace,session,config,inputRoots,projectId:computeProject?.id,assertCurrent,recheck,billing:paid,
   environment:{clusterId,queueTargetId:queue?.id??null,profileVersion:profile.version,queue:queue?.queue??profile.queue,
     account:queue?.account??'',walltime:{...walltime,userSeconds:maxSeconds,
      ...(userCeiling!==null?{userConstraint:{seconds:userCeiling,kind:fixedTime?'exact':'ceiling',source:statedTime!==null?'composer':'saved'}}:{})},
     ...proposedTime!==undefined&&maxSeconds===null?{suggestedSeconds:proposedTime}:{}},
    // Compare the catalog view used to register a conversation-scoped project
    // with the profile already read through the original lease.
    verifyScopedWalltime(selected){
     const observedQueue=selected?.queue_targets?.find(row=>row.id===queueId);
     const observedLimit=observedQueue?.limits?.max_seconds??selected?.limits?.max_seconds??null;
     if(selected?.version!==profile.version||selected?.id!==clusterId||hasTargets!==Array.isArray(selected.queue_targets)||
        (hasTargets&&!observedQueue)||observedLimit!==sitePolicySeconds||
         (observedQueue?.queue??selected.queue)!==(queue?.queue??profile.queue)||
         (observedQueue?.account??'')!==(queue?.account??'')||
        !equal(delegatedWalltime(maxSeconds,projectSeconds,observedQueue),walltime))
      missing('原站点时限在核对过程中已变化','The registered walltime changed during review');
    },
   approvePaidQueue:async(review,check)=>{check();paid?.assertCurrent();return paid;},
   async allocate(check){
    check();if(session)return session;
    // Synchronize only the verified existing registration; no fresh root.
    await resourceWorkspace.registerWithWorker(workspace,request);check();
    const receipt=checkSession(await request('POST','/api/resource-workspace/allocate',{...sessionRef,workspace_id:workspace.workspaceId,date:dateOf(new Date())}));
    check();if(!receipt)missing('未收到原工作目录回执','Original workspace allocation was not confirmed');return receipt;
   }};
 };
}
