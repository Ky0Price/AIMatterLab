// Renderer-only presentation rules. These never prepare, submit or retry a job.
export const toolGroups=[
 {id:'compute',label:'计算与建模',tools:['md','magus','pygas','training','hamiltonian','activelearning'],pages:[]},
 {id:'data',label:'数据与分析',tools:['assets','viewer'],pages:[]},
 {id:'resources',label:'算力与管理',tools:['queue'],pages:['extensions','environments','ssh','skills','relations'],collapsible:true}
];
export function initialBottomExpanded(read){
 const explicit=read('studio.bottomExpanded');
 if(explicit==='true'||explicit==='false')return explicit==='true';
 const previous=Number(read('studio.bottom'));
 return Number.isFinite(previous)&&previous>0;
}
export function conversationMatches(conversation,query,projectName=''){
 return [conversation.name,projectName].join('\n').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}
export function jobKey(job){return (job.kind==='cluster-run'?'cluster:':'local:')+job.id;}
// A chat's authoring workspace holds inputs; its explicit compute binding owns jobs.
// Keep an unrelated project filter that the user selected deliberately.
export function computeProjectForSelection(projectId,task){
 if(!projectId||!task)return projectId;
 const authoring=new Set([task.authoring?.projectId,task.projectId].filter(Boolean));
 if(!authoring.has(projectId))return projectId;
 const bound=task.deploymentDraft?.config?.projectId||task.deployment?.config?.projectId;
 return typeof bound==='string'&&bound&&!authoring.has(bound)?bound:projectId;
}
export function unifiedJobs(local,cluster){
 return [...local.map(run=>({key:jobKey(run),location:'local',run})),...cluster.map(run=>({key:'cluster:'+run.id,location:'cluster',run}))]
  .sort((a,b)=>(Number(b.run.created_at)||0)-(Number(a.run.created_at)||0)||a.key.localeCompare(b.key));
}
export function filterJobs(jobs,{location='all',status='all',since=0,projectId='',query=''}={}){
 const text=query.trim().toLocaleLowerCase();
 return jobs.filter(({location:source,run})=>(location==='all'||source===location)&&(status==='all'||(status==='active'?['queued','running','unknown'].includes(run.status):run.status===status))&&(!since||(Number.isFinite(run.created_at)&&run.created_at>=since))&&(!projectId||run.project_id===projectId)&&(!text||[run.name,run.engine,run.status,run.job_id||''].join('\n').toLocaleLowerCase().includes(text)));
}
export function boundJobConversation(job,tasks,conversations,sourceId,runConversations){
 return createJobConversationLookup(tasks,conversations,runConversations,[sourceId])(job,sourceId);
}
const recordSourceKey=sourceId=>sourceId?String(sourceId):'';
export function createJobConversationLookup(tasks,conversations,runConversations=[],sourceIds){
 const selectedSources=sourceIds&&new Set(sourceIds.map(recordSourceKey));
 const conversationsByKey=new Map();
 for(const conversation of conversations){
  const key=JSON.stringify([conversation.taskId??null,conversation.provider,conversation.threadId]);
  const list=conversationsByKey.get(key);
  if(list)list.push(conversation);else conversationsByKey.set(key,[conversation]);
 }
 const ownersByArtifact=new Map();
 for(const task of tasks){
  if(!Array.isArray(task.artifacts))continue;
  const sourceKey=task.workerSourceId===undefined?'':String(task.workerSourceId);
  if(selectedSources&&!selectedSources.has(sourceKey))continue;
  for(const artifact of task.artifacts){
   if(!artifact||typeof artifact.id!=='string'||typeof artifact.kind!=='string')continue;
   const key=JSON.stringify([sourceKey,artifact.kind,artifact.id]);
   const list=ownersByArtifact.get(key);
   if(list)list.push(task);else ownersByArtifact.set(key,[task]);
  }
 }
 const chatOwnersByRun=new Map();
 for(const owner of runConversations){
  if(selectedSources&&!selectedSources.has(recordSourceKey(owner.sourceId)))continue;
  const key=JSON.stringify([owner.sourceId,owner.projectId,owner.kind,owner.runId]);
  const matches=chatOwnersByRun.get(key)??new Set();
  const chats=conversationsByKey.get(JSON.stringify([null,owner.provider,owner.threadId]))??[];
  for(const chat of chats)if(chat.projectId===owner.projectId)matches.add(chat);
  chatOwnersByRun.set(key,matches);
 }
 return (job,sourceId)=>{
  const kind=job.location==='cluster'?'cluster-run':'run';
  const sourceKey=recordSourceKey(sourceId);
  if(selectedSources&&!selectedSources.has(sourceKey))return null;
  const owners=ownersByArtifact.get(JSON.stringify([sourceKey,kind,job.run.id]));
  if(!owners?.length){
   if(!sourceId||!job.run.project_id||job.run.studio_workflow_binding||job.run.managed_child)return null;
   const matches=chatOwnersByRun.get(JSON.stringify([sourceId,job.run.project_id,kind,job.run.id]));
   return matches?.size===1?[...matches][0]:null;
  }
  const matched=new Set();
  for(const task of owners){
   const list=conversationsByKey.get(JSON.stringify([task.id,task.provider,task.threadId]));
   if(list)for(const conversation of list){matched.add(conversation);if(matched.size>1)return null;}
  }
  return matched.size===1?[...matched][0]:null;
 };
}
