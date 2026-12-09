import test from 'node:test';
import assert from 'node:assert/strict';
import {scienceTarget,approveScienceSubmit} from '../../backend/main/compute/magus-resource-access.mjs';
const scope={threadId:'one',provider:'codex',projectId:'science'};
function context(){let live={...scope};let check;return {state:{current:()=>1,currentConversation:()=>live,target(_ref,guard){check=guard;return {check:guard};}},switch(patch){live={...live,...patch};},check(){check();}};}
test('a science target belongs to the trusted current project, not a renderer-supplied project',()=>{
 const c=context();assert.throws(()=>scienceTarget({project_id:'other'},c.state),/authorized MAGUS compute project/);
 assert.equal(scienceTarget({project_id:'science'},c.state).project,'science');c.switch({threadId:'two'});assert.throws(()=>c.check(),/context changed/);
 c.switch({projectId:'workflow-scope-test'});assert.throws(()=>scienceTarget({},c.state),/authorized MAGUS compute project/);
});
test('paid scientific submission fails closed on refusal, changed queue or a conversation time limit',async()=>{
 const q={id:'paid',queue:'batch',enabled:true,usage_class:'paid',account:'lab',engines:['private.magus-demo'],limits:{cpus:4,gpus:0,memory_mb:512,max_seconds:120}};
 const run={id:'example',engine:q.engines[0],queue_profile_version:3,cluster_id:'cluster',queue_target_snapshot:q,max_seconds:100,resources:{cpus:1,gpus:0,memory_mb:128},queue_policy_snapshot:{paid:{conditions:'operator terms'}}};
 let checks=0;const selected={ref:{resource_id:'ssh:lab'},selected:{name:'Lab'},origin:{binding:{root:'/fixture',hostIdentity:{uid:1000}}},registration:{workspaceId:'workspace'},check(){checks++;},request:async()=>({id:'cluster',version:3,service_binding:{root:'/fixture',uid:1000},queue_targets:[q]})};
 await assert.rejects(approveScienceSubmit(selected,scope,run,undefined,async()=>false),/not approved/);
 await assert.rejects(approveScienceSubmit(selected,scope,{...run,queue_profile_version:4},undefined,async()=>true),/changed/);
 await assert.rejects(approveScienceSubmit(selected,scope,run,{userTimeLimit:()=>30},async()=>true),/time limit/);
 await approveScienceSubmit(selected,scope,run,undefined,async review=>review.queue==='batch'&&review.engines[0]===run.engine);assert.equal(checks,1);
});
