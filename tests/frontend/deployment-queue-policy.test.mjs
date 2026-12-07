import test from 'node:test';
import assert from 'node:assert/strict';
import {billingSummary} from '../../contracts/compute/billing-summary.mjs';
import {clusterDeploymentChoice,validDeployment,scienceOnly,snapshotIdentity} from "../../contracts/compute/deployment.mjs";

import {validDeploymentDraft} from "../../contracts/compute/deployment-draft.mjs";
import {DeploymentOutbox} from "../../frontend/features/workflows/deployment-draft.mjs";

test('the shared cost summary distinguishes typical runtime, user cap and an unknown price',()=>{
 const estimate={amount:4,currency:'CNY',unit:'gpu_hour',quantity:2,expected_seconds:1800,unknowns:[]};
 const known=billingSummary({rate:{amount:4,currency:'CNY'},estimate,user_max_seconds:null,site_max_seconds:86400});
 assert(known.includes('预计费用 4 CNY'));
 assert(known.includes('预计耗时 1800 s'));
 assert(known.includes('站点时限 86400 s'));
 assert(!known.some(line=>line.includes('用户时限')));
 const missing=billingSummary({estimate:{...estimate,amount:null,unknowns:['rate']},user_max_seconds:7200});
 assert(missing.includes('用户时限 7200 s'));
 assert(missing.includes('费用待估 · 单价'));
});

import {memoryStorage} from "../helpers/agent-hooks.mjs";
import {deploymentHarness,deploymentFixture} from "../helpers/deployment-diagnostic-hooks.mjs";

const resources={cpus:1,gpus:1,memory_mb:4096,queue:'legacy-queue',account:'legacy-account'};
const config={target:'cluster',projectId:'project',targetId:'cluster',inputSource:'local',directoryName:'short-fixture',maxSeconds:60,gpu:0,resources};
const cluster={id:'cluster',name:'Fixture cluster',scheduler:'slurm',version:4,queue:'legacy-queue',queue_targets:[{id:'owned',queue:'owned-queue',enabled:true,usage_class:'owned',engines:['pydyn.md']},{id:'paid',queue:'paid-queue',enabled:true,usage_class:'paid',engines:['pydyn.md']}]};
const policy={profile_version:4,allowed_target_ids:['owned','paid'],new_submission_order:['owned','paid'],paid:{permitted:true,conditions_known:true,conditions:'Fixture terms'}};

test('explicit policy selection omits legacy queue/account and empty target without mutating its input',()=>{
 const before=structuredClone(resources),choice=clusterDeploymentChoice(resources,cluster),next=validDeployment({...config,...choice});
 assert.deepEqual(resources,before);assert.equal(next.queueSelection,'policy');
 assert.deepEqual(next.resources,{cpus:1,gpus:1,memory_mb:4096});
 const exact=validDeployment({...config,...clusterDeploymentChoice(resources,cluster,'paid')});
 assert.equal(exact.resources.queue_target_id,'paid');assert(!('queue' in exact.resources));
 assert.deepEqual(clusterDeploymentChoice(exact.resources,{queue:'legacy'}),{queueSelection:undefined,resources:{cpus:1,gpus:1,memory_mb:4096,queue:'legacy'}});
});

test('manual legacy queue validation is retained and policy selection is strict and cluster-only',()=>{
 assert.equal(validDeployment(config).resources.queue,'legacy-queue');
 assert.throws(()=>validDeployment({...config,resources:{...resources,queue:''}}),/队列/);
 for(const queue of [null,0,{},'x\nq','$(whoami)'])assert.throws(()=>validDeployment({...config,queueSelection:'policy',resources:{...resources,queue}}),/队列/);
 for(const id of ['../target','x y','x'.repeat(65),null])assert.throws(()=>validDeployment({...config,queueSelection:'policy',resources:{...resources,queue_target_id:id}}),/目标/);
 assert.throws(()=>validDeployment({...config,queueSelection:'policy',target:'local'}),/集群/);
 assert.throws(()=>validDeployment({...config,queueSelection:'automatic'}),/选择方式/);
 assert.throws(()=>validDeployment({...config,resources:{...resources,queue_target_id:'owned'}}),/目标/);
});

test('Slurm QoS is optional, survives validation and is cleared outside Slurm',()=>{
 const withQos={...resources,qos:'priority-1'};
 for(const selection of [{resources:withQos},clusterDeploymentChoice(withQos,cluster,'owned')]){
  const value={...config,...selection};assert.equal(validDeploymentDraft(value).resources.qos,'priority-1');assert.equal(validDeployment(value).resources.qos,'priority-1');
 }
 assert(!('qos' in clusterDeploymentChoice(withQos,{scheduler:'lsf'}).resources));
 assert(!('qos' in validDeployment({...config,resources:{...resources,qos:''}}).resources));
 assert.deepEqual(scienceOnly({qos:'priority-1',temperature:300}).parameters,{temperature:300});
 for(const qos of [null,1,'-bad','a\nb','a b','z'.repeat(129)])for(const validate of [validDeployment,validDeploymentDraft])assert.throws(()=>validate({...config,resources:{...resources,qos}}),/QoS/);
 for(const validate of [validDeployment,validDeploymentDraft])assert.throws(()=>validate({...config,target:'local',resources:withQos}),/QoS/);
});

test('policy target survives settings draft/outbox restart without preparing a run or granting access',()=>{
 const value={...config,...clusterDeploymentChoice(resources,cluster,'owned')},storage=memoryStorage(),task={id:'queue-task',deploymentDraft:{revision:2}};
 assert.deepEqual(validDeploymentDraft(value),value);
 const first=new DeploymentOutbox(task.id,storage);first.stage(value,task);
 const resumed=new DeploymentOutbox(task.id,storage);assert.deepEqual(resumed.current(task),value);assert.equal(resumed.pending.expectedRevision,2);
 assert.throws(()=>validDeploymentDraft({...value,resources:{...value.resources,queue_target_id:'../other'}}),/目标/);
 assert.throws(()=>validDeploymentDraft({...value,queueSelection:'automatic'}),/选择方式/);
 const stripped=scienceOnly({engine:'pydyn.md',queue_target_id:'owned',queueSelection:'policy',md:{temperature:300}});
 assert.deepEqual(stripped.parameters,{engine:'pydyn.md',md:{temperature:300}});
});

function harness({approved=policy,mode,initialTarget='owned',catalog=cluster,revoked=false}={}){
 const initial=deploymentFixture('queue-ui');initial.task.deployment.config={...structuredClone(config),...(mode==='policy'?clusterDeploymentChoice(resources,cluster,initialTarget):{})};
 initial.run={...initial.run,kind:'cluster-run',cluster:{scheduler:'slurm'},queue_target_snapshot:cluster.queue_targets[0],queue_profile_version:4};initial.task.deployment.prepared.inputIdentity=snapshotIdentity(initial.task,initial.run);
 const project={id:'project',name:'Fixture project',policy:{engines:['pydyn.md'],environments:[],clusters:['cluster'],gpus:[0],max_seconds:3600,cluster_queue_policies:{cluster:structuredClone(approved)}}};
 const navigations=[];
 const h=deploymentHarness({initial,properties:{projects:[project],onQueueSettings:id=>navigations.push(id),onOpenConnections:()=>assert.fail('Queue settings must use their own destination')},override:async(method,data,standard)=>{
  if(method==='task.deployment.context'&&revoked)throw Error('Conversation access to the selected resource was revoked');
  if(method==='task.deployment.context')return {taskId:initial.task.id,projects:[project],environments:[],clusters:[structuredClone(catalog)]};
  if(method==='worker.request'&&data.target==='/api/cluster/status')return structuredClone(initial.run);
  return standard(method,data);
 }});return {...h,navigations};
}

test('mounting an existing manual draft does not migrate it; explicit policy selection saves that same task draft',async()=>{
 const h=harness();await h.flush();assert.equal(h.props.task.deployment.config.resources.queue,'legacy-queue');assert(!h.calls.some(c=>c.method==='task.deployment.draft'));
 assert.equal(h.find(n=>n.props?.['data-testid']==='prepare-deployment').props.disabled,true);
 const select=h.find(n=>n.type==='select'&&n.props['aria-label']==='部署队列环境');
 assert.match(h.text(select),/原手动队列 · legacy-queue/);
 assert.throws(()=>h.find(n=>n.type==='button'&&h.text(n)==='按资源的队列顺序选择'));
 const moreActions=()=>h.find(n=>n.props?.['data-testid']==='deployment-more-actions');
 assert.doesNotMatch(h.text(moreActions()),/队列设置/);
 assert.match(h.text(h.find(n=>n.props?.['data-testid']==='deployment-queue-issue')),/队列设置/);
 h.find(n=>n.type==='button'&&h.text(n)==='队列设置').props.onClick();assert.deepEqual(h.navigations,['cluster']);
 assert(!h.calls.some(c=>c.method==='task.deployment.draft'));
 select.props.onChange({target:{value:''}});await h.flush();
 const saved=h.servers.get(h.props.task.id).deploymentDraft.config;
 assert.equal(saved.queueSelection,'policy');assert.equal(saved.resources.queue,'');assert.equal(saved.resources.account,'');assert(!('queue_target_id' in saved.resources));
 assert.match(h.text(moreActions()),/队列设置/);
 assert.throws(()=>h.find(n=>n.props?.['data-testid']==='deployment-queue-issue'));
 assert(!h.calls.some(c=>c.method==='worker.request'&&c.data.method==='POST'&&c.data.target!=='/api/cluster/status'||/prepare|execute/.test(c.method)));
 h.unmount();
});

test('the Slurm QoS field persists the value on the selected task draft',async()=>{
 const h=harness({mode:'policy'});await h.flush();
 h.find(n=>n.type==='input'&&n.props['aria-label']==='Slurm QoS').props.onChange({target:{value:'priority-1'}});await h.flush();
 assert.equal(h.servers.get(h.props.task.id).deploymentDraft.config.resources.qos,'priority-1');
 h.unmount();
});

test('choosing an explicit queue target preserves exact id and changes no authorization',async()=>{
 const h=harness({mode:'policy'});await h.flush();
 h.find(n=>n.type==='select'&&n.props['aria-label']==='部署队列环境').props.onChange({target:{value:'paid'}});await h.flush();
 const saved=h.servers.get(h.props.task.id).deploymentDraft.config;assert.equal(saved.resources.queue_target_id,'paid');assert.equal(saved.queueSelection,'policy');
 assert(!h.calls.some(c=>c.method==='worker.request'&&c.data.target==='/api/projects'));h.unmount();
});

test('a saved local project policy cannot hide a registered queue from a new conversation draft',async()=>{
 const h=harness({approved:{...policy,profile_version:3,allowed_target_ids:[],new_submission_order:[]},mode:'policy',initialTarget:'paid'});
 try{await h.flush();assert.equal(h.find(n=>n.props?.['data-testid']==='prepare-deployment').props.disabled,false);assert(!h.calls.some(c=>c.method==='task.execute'));}finally{h.unmount();}
});

test('a paid queue with no reported site maximum accepts an explicit duration',async()=>{
 const catalog={...cluster,queue_targets:[{...cluster.queue_targets[1],limits:{cpus:2,gpus:1,memory_mb:8192,max_seconds:null}}]};
 const h=harness({catalog,mode:'policy',initialTarget:'paid'});
 try{
  await h.flush();
  assert.equal(h.find(n=>n.props?.['data-testid']==='prepare-deployment').props.disabled,false);
  assert(!h.calls.some(c=>c.method==='task.execute'));
 }finally{h.unmount();}
});

for(const [name,catalog,revoked] of [
 ['the current resource grant was revoked',cluster,true],
 ['the selected queue is disabled',{...cluster,queue_targets:cluster.queue_targets.map(q=>q.id==='owned'?{...q,enabled:false}:q)},false],
 ['the request exceeds the selected queue hardware limits',{...cluster,queue_targets:cluster.queue_targets.map(q=>q.id==='owned'?{...q,limits:{gpus:0,cpus:1,memory_mb:4096,max_seconds:60}}:q)},false]
])test(name+' blocks new preparation and submission',async()=>{
 const h=harness({mode:'policy',catalog,revoked});
 try{await h.flush();assert.equal(h.find(n=>n.props?.['data-testid']==='prepare-deployment').props.disabled,true);
  assert.equal(h.find(n=>n.props?.['data-testid']==='execute-deployment').props.disabled,true);assert(!h.calls.some(c=>c.method==='task.deployment.prepare'||c.method==='task.execute'));
 }finally{h.unmount();}
});

test('review displays the immutable resolved target rather than only a JSON field',async()=>{
 const h=harness({mode:'policy'});await h.flush();const line=h.find(n=>n.props?.['data-testid']==='deployment-resolved-queue');assert.match(h.text(line),/owned-queue.*owned.*v4/);h.unmount();
});
