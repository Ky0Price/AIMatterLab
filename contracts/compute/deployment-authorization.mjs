import {isLocalGpuId,validLocalGpuIds} from './project-policy.mjs';

/** Shared UI/main preflight. The worker remains the final authorization authority. */
export function deploymentProjectIssue(project,config,engine){
 if(!project||project.authoring_only)return {code:'compute-project-required',message:'请选择或创建计算项目；草稿工作区仅用于编写输入，不能执行计算。'};
 const policy=project.policy||{};
 if(!Array.isArray(policy.engines)||!policy.engines.includes(engine))return {code:'engine',message:'此项目尚未启用当前引擎，请在项目设置中检查工具与引擎。'};
 const remote=config.target==='cluster',allowed=policy[remote?'clusters':'environments'];
 if(!config.targetId)return {code:'target-required',message:remote?'请选择已登记的集群。':'请选择已登记的计算环境。'};
 if(!Array.isArray(allowed)||!allowed.includes(config.targetId))return {code:'target',message:remote?'此集群不在项目的计算范围内，请检查项目设置。':'此计算环境不在项目的计算范围内，请检查项目设置。'};
 if(!remote){
  const local=policy.local_compute;
  if(config.localPurpose==='compute'&&local?.purpose!=='compute')return {code:'local-purpose',message:'此项目尚未授权正式本地计算，请核对项目设置。'};
  if(local?.purpose==='compute'&&['cpus','memory_mb'].some(key=>!Number.isSafeInteger(config.resources?.[key])||config.resources[key]<1||config.resources[key]>local[key]))return {code:'local-resources',message:'本地 CPU 或内存请求超出项目授权，请调整部署资源或项目限额。'};
  const gpu=config.gpu===undefined?0:config.gpu;
  if(!isLocalGpuId(gpu)||!validLocalGpuIds(policy.gpus))return {code:'gpu',message:'本地 GPU 编号或项目授权列表无效，请核对部署和项目设置。'};
  const fixedCpu=engine==='installation.check'||engine==='trajectory.density';
  if(!fixedCpu&&!policy.gpus.includes(gpu))return {code:'gpu',message:'所选 GPU 不在项目的资源范围内，请调整 GPU 或项目设置。'};
 }
 if(!(remote&&config.maxSeconds==null)&&(!Number.isSafeInteger(config.maxSeconds)||config.maxSeconds<1||!Number.isSafeInteger(policy.max_seconds)||config.maxSeconds>policy.max_seconds))return {code:'duration',message:'运行时长超出项目上限，请调整时长或项目设置。'};
 return null;
}


/** Suggest only for blank/authoring defaults; never replace an explicit compute project. */
export function deploymentProjectId(projects,preferred,config,engine){
 const current=projects.find(project=>project.id===preferred);
 if(current&&!current.authoring_only)return current.id;
 const eligible=projects.filter(project=>!deploymentProjectIssue(project,config,engine));
 return eligible.length===1?eligible[0].id:'';
}

/** The registered resource determines the available queues for a new deployment. */
export function resourceDeploymentQueue(cluster,engine,legacyPolicy){
 if(!Array.isArray(cluster?.queue_targets))return null;
 const engines=Array.isArray(engine)?engine:[engine];
 const targets=cluster.queue_targets.filter(target=>target.enabled&&engines.some(id=>target.engines.includes(id)));
 if(legacyPolicy?.profile_version===cluster.version){
  const paid=legacyPolicy.paid;
  return {policy:legacyPolicy,targets:legacyPolicy.new_submission_order.map(id=>targets.find(target=>target.id===id))
   .filter(target=>target&&(target.usage_class==='owned'||target.usage_class==='paid'&&paid?.permitted&&paid.conditions_known&&paid.conditions?.trim()&&paid.limits))};
 }
 const owned=targets.filter(target=>target.usage_class==='owned');
 const ids=owned.map(target=>target.id);
 return {targets:owned,policy:{profile_version:cluster.version,allowed_target_ids:ids,new_submission_order:ids}};
}

/** Only an explicitly chosen, registered paid target can produce this review.
 * Catalog entries describe allocations. They carry no price quote. */
export function paidQueueReview(cluster,engines,targetId,resources,maxSeconds,conditions){
 if(!targetId)return null;
 const target=cluster?.queue_targets?.find(row=>row.id===targetId);
 if(target?.usage_class!=='paid')return null;
 const engineIds=Array.isArray(engines)?engines:[engines];
 if(!target.enabled||!engineIds.every(engine=>target.engines.includes(engine)))throw Error('The selected paid queue is unavailable for this engine');
 if(conditions!=null&&(typeof conditions!=='string'||conditions.length>2048||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(conditions)))
  throw Error('付费条件文本无效。');
 const limits={cpus:resources?.cpus??1,gpus:resources?.gpus??0,memory_mb:resources?.memory_mb??1024,max_seconds:maxSeconds??target.limits.max_seconds??null};
 for(const [key,value] of Object.entries(limits)){
  if(key==='max_seconds'&&target.limits.max_seconds==null){
   if(value!==null&&(!Number.isSafeInteger(value)||value<1))throw Error('Invalid requested scheduler walltime');
   continue;
  }
  if(!Number.isSafeInteger(value)||value<(key==='gpus'?0:1)||!Number.isSafeInteger(target.limits?.[key])||value>target.limits[key])
   throw Error('Requested allocation exceeds the registered paid queue limit: '+key);
 }
 if(resources?.queue&&resources.queue!==target.queue||resources?.account&&resources.account!==target.account)
  throw Error('Queue or account differs from the explicitly selected paid target');
 return {...cluster.billing_account_key?{billing_account_key:cluster.billing_account_key}:{},cluster_id:cluster.id,profile_version:cluster.version,queue_target_id:target.id,queue:target.queue,account:target.account||null,
  usage_class:'paid',engines:[...new Set(engineIds)].sort(),limits,registered_limits:{...target.limits},conditions:conditions?.trim()||'',user_max_seconds:maxSeconds??null,site_max_seconds:target.limits.max_seconds??null,price_source:'No site price was supplied by the registered scheduler target'};
}

export function paidQueuePolicy(review){
 return {profile_version:review.profile_version,allowed_target_ids:[review.queue_target_id],new_submission_order:[review.queue_target_id],
  paid:{permitted:true,authorization:'conversation',conditions:review.conditions||'',limits:{...review.limits}}};
}
