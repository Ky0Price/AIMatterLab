import test from 'node:test';
import assert from 'node:assert/strict';
import {initialBottomExpanded,conversationMatches,computeProjectForSelection,toolGroups,unifiedJobs,filterJobs,boundJobConversation,createJobConversationLookup} from "../../frontend/app/workspace-shell.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';

test('chat input workspace filters jobs by its explicit compute binding, preserving deliberate unrelated selections',()=>{
 const task={projectId:'draft',authoring:{projectId:'draft'},deployment:{config:{projectId:'compute-old'}},deploymentDraft:{config:{projectId:'compute-new'}}};
 assert.equal(computeProjectForSelection('draft',task),'compute-new');
 assert.equal(computeProjectForSelection('other',task),'other');
 assert.equal(computeProjectForSelection('',task),'');
 assert.equal(computeProjectForSelection('draft',{...task,deploymentDraft:undefined}),'compute-old');
 for(const value of [undefined,{}, {projectId:'draft'}, {...task,deployment:undefined,deploymentDraft:{config:{projectId:'draft'}}}])assert.equal(computeProjectForSelection('draft',value),'draft');
 const jobs=unifiedJobs([{id:'run',project_id:'compute-new',status:'draft'}],[]);
 assert.equal(filterJobs(jobs,{projectId:computeProjectForSelection('draft',task)}).length,1);
});
test('terminal starts collapsed even with legacy queue preferences and only restores its own explicit choice',()=>{
 const from=values=>key=>values[key]??null;
 assert.equal(initialBottomExpanded(from({})),false);
 assert.equal(initialBottomExpanded(from({'studio.bottom':'190'})),false);
 assert.equal(initialBottomExpanded(from({'studio.bottom':'270','studio.bottomExpanded':'true'})),false);
 assert.equal(initialBottomExpanded(from({'studio.bottomExpanded':'true','studio.terminalExpanded':'false'})),false);
 assert.equal(initialBottomExpanded(from({'studio.terminalExpanded':'true'})),true);
 for(const value of ['',0,-1,'NaN'])assert.equal(initialBottomExpanded(from({'studio.bottom':String(value)})),false);
});
test('tool groups expose each actual tool exactly once and retain real management routes',()=>{
 assert.deepEqual(toolGroups.flatMap(group=>group.tools).sort(),['activelearning','assets','hamiltonian','magus','md','pygas','queue','training','viewer']);
 assert.deepEqual(toolGroups.flatMap(group=>group.pages),['extensions','environments','ssh','skills','relations']);
});
test('conversation search includes actual name or project label, not private thread identifiers',()=>{
 const conversation={name:'Cu NEB Path',threadId:'secret'};
 assert.equal(conversationMatches(conversation,' neb '),true);
 assert.equal(conversationMatches(conversation,'Ni project','Ni Project'),true);
 assert.equal(conversationMatches(conversation,'secret'),false);
});
const local=[{id:'same',name:'Local queued',status:'queued',project_id:'p',engine:'pydyn.md',created_at:100},{id:'l2',name:'Local done',status:'succeeded',project_id:'q',engine:'gpumd.md',created_at:300}];
const cluster=[{id:'same',kind:'cluster-run',name:'Remote unknown',status:'unknown',project_id:'p',engine:'gpumd.neb',created_at:200,job_id:'1001'},{id:'r2',kind:'cluster-run',name:'Remote running',status:'running',project_id:'p',engine:'gpumd.sampling'}];
test('unified jobs preserve exact states, source identity collisions and original records',()=>{
 const before=structuredClone({local,cluster}),jobs=unifiedJobs(local,cluster);
 assert.deepEqual(jobs.map(job=>job.key),['local:l2','cluster:same','local:same','cluster:r2']);
 assert.equal(jobs.find(job=>job.key==='local:same').run,local[0]);
 assert.equal(jobs.find(job=>job.key==='cluster:same').run.status,'unknown');
 assert.deepEqual({local,cluster},before);
});
test('job filters compose raw status, source, project, creation time and actual queue ID',()=>{
 const jobs=unifiedJobs(local,cluster);
 assert.deepEqual(filterJobs(jobs,{status:'active',projectId:'p'}).map(job=>job.key),['cluster:same','local:same','cluster:r2']);
 assert.deepEqual(filterJobs(jobs,{location:'cluster',status:'unknown',since:150,query:'1001'}).map(job=>job.key),['cluster:same']);
 assert.equal(filterJobs(jobs,{since:201,location:'cluster'}).length,0); // Missing timestamps never masquerade as recent.
 assert.deepEqual(filterJobs(jobs,{status:'queued'}).map(job=>job.key),['local:same']);
});
test('run return requires exact kind/id plus owning task/provider/thread and rejects ambiguity',()=>{
 const jobs=unifiedJobs(local,cluster),conversation={id:'c',taskId:'t',provider:'codex',threadId:'thread'};
 const task={id:'t',provider:'codex',threadId:'thread',artifacts:[{id:'same',kind:'cluster-run'}]};
 assert.equal(boundJobConversation(jobs.find(job=>job.key==='cluster:same'),[task],[conversation]),conversation);
 assert.equal(boundJobConversation(jobs.find(job=>job.key==='local:same'),[task],[conversation]),null);
 const remote=jobs.find(job=>job.key==='cluster:same'),bound={...task,workerSourceId:'service-a'};
 assert.equal(boundJobConversation(remote,[bound],[conversation],'service-a'),conversation);
 for(const source of [undefined,'service-b'])assert.equal(boundJobConversation(remote,[bound],[conversation],source),null);
 assert.equal(boundJobConversation(remote,[task],[conversation],'service-a'),null);
 for(const changed of [{...conversation,taskId:'other'},{...conversation,provider:'kimi'},{...conversation,threadId:'other'}])assert.equal(boundJobConversation(jobs[1],[task],[changed]),null);
 assert.equal(boundJobConversation(jobs[1],[task],[conversation,{...conversation,id:'duplicate'}]),null);
 assert.equal(boundJobConversation(jobs[1],[{...task,artifacts:[],deployment:{prepared:{artifactId:'same'}}}],[conversation]),null);
});

test('c12be0b5: equal run IDs from different workers return only the owning source conversation',()=>checkGenerated(({integer,pick,index})=>{
 const location=pick(['cluster','local']),kind=location==='cluster'?'cluster-run':'run',project=`project-${index}`;
 const job={location,run:{id:`run-${index}`,project_id:project}}, count=integer(2,8);
 const tasks=Array.from({length:count},(_,i)=>({id:`flow-${i}`,provider:pick(['codex','kimi','qwen']),
  threadId:`thread-${i}`,workerSourceId:`service-${i}`,artifacts:[{id:job.run.id,kind}]}));
 const conversations=tasks.map(({id,provider,threadId})=>({id:`${provider}:${threadId}`,taskId:id,provider,threadId}));
 const selected=pick(tasks),owner=conversations.find(row=>row.taskId===selected.id);
 assert.equal(boundJobConversation(job,tasks,conversations,selected.workerSourceId),owner);
 assert.equal(boundJobConversation(job,tasks,conversations,'foreign-worker'),null);
 assert.equal(boundJobConversation(job,tasks,conversations,undefined),null);
 assert.equal(boundJobConversation(job,tasks,[...conversations,{...owner,id:`duplicate-${index}`}],selected.workerSourceId),null);
}));

test('a source-scoped workbench lookup keeps the complete ownership and ambiguity rules for each visible result',()=>checkGenerated(({integer,pick,index})=>{
 const sources=[undefined,'service-a','service-b','service-c'];
 const tasks=Array.from({length:integer(6,20)},(_,i)=>({
  id:'task-'+i,provider:pick(['codex','kimi','qwen']),threadId:'thread-'+integer(0,6),
  workerSourceId:pick(sources),artifacts:Array.from({length:integer(1,5)},()=>({id:'job-'+integer(0,8),kind:pick(['run','cluster-run','other'])})),
 }));
 const owned=tasks.flatMap((task,i)=>{
  const value={id:'chat-'+i,taskId:task.id,provider:task.provider,threadId:task.threadId};
  return i%5===0?[value,{...value,id:'ambiguous-'+i}]:[value];
 });
 const ordinary=Array.from({length:4},(_,i)=>({id:'ordinary-'+i,taskId:null,provider:'codex',threadId:'plain-'+i,projectId:'p'+i%2}));
 const conversations=[...owned,...ordinary];
 const runs=ordinary.map((chat,i)=>({provider:chat.provider,threadId:chat.threadId,projectId:chat.projectId,
  sourceId:pick(sources.slice(1)),runId:'job-'+integer(0,8),kind:i%2?'run':'cluster-run'}));
 const shown=sources.filter((_,i)=>(integer(0,7)+i+index)%3!==0);
 const full=createJobConversationLookup(tasks,conversations,runs);
 const limited=createJobConversationLookup(tasks,conversations,runs,shown);
 for(const source of sources)for(const location of ['local','cluster'])for(let i=0;i<9;i++){
  const row={location,run:{id:'job-'+i,project_id:'p'+i%2,...i%3===0?{managed_child:true}:{}}};
  assert.equal(limited(row,source),shown.includes(source)?full(row,source):null);
 }
}));
