import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalInteractionExamples} from '../fixtures/local-interaction-responder.mjs';

test('only the matching example can create a run and only its original owner can submit it once',async()=>{
 const dispatch=createLocalInteractionExamples();
 const call=(method,params,site='alpha',thread='A')=>dispatch({site,thread,method,params});
 const spec={cluster_id:'cluster-alpha',idempotency_key:'local-test',engine:'gpumd.sampling',
  inputs:{'model.xyz':'model.xyz'},max_seconds:60,resources:{queue:'test',cpus:1,gpus:0,memory_mb:256}};
 const prepare=spec=>call('prepare_compute_run',{resource_id:'ssh:alpha',kind:'cluster-run',spec});
 const {inputs,...withoutInputs}=spec;
 await assert.rejects(prepare(withoutInputs),/missing arguments\.spec\.inputs/);
 await assert.rejects(call('read_compute_run_status',{resource_id:'ssh:alpha'}),/missing arguments\.run_id/);
 for(const bad of [{...spec,inputs:{}},{...spec,max_seconds:59},{...spec,resources:{...spec.resources,cpus:'1'}}]){
  await assert.rejects(prepare(bad));
 }
 assert.deepEqual((await call('example.queue',{})).runs,[]);
 const draft=await prepare(spec);
 assert.equal(draft.status,'draft');
 assert.equal((await prepare(spec)).id,draft.id);
 const ref={resource_id:'ssh:alpha',run_id:draft.id};
 await assert.rejects(call('submit_compute_run',ref,'beta'));
 await assert.rejects(call('submit_compute_run',ref,'alpha','B'));
 const submitted=await call('submit_compute_run',ref);
 assert.equal(submitted.status,'queued');
 assert.equal(submitted.validation.status,'not_run');
 await assert.rejects(call('submit_compute_run',ref),/already_submitted/);
 assert.equal((await call('read_compute_run_status',ref)).job_id,submitted.job_id);
 assert.deepEqual((await call('example.queue',{})).runs.map(r=>r.submissions),[1]);
});

test('execution examples retain scientific failures, absent evidence and conversation ownership',async()=>{
 const dispatch=createLocalInteractionExamples();
 const read=(turnId,thread='A')=>dispatch({site:'alpha',thread,method:'task.roadmap.evidence',params:{conversationId:'codex:'+thread,turnId}});
 const measured=await read('measured'),missing=await read('missing');
 assert.equal(measured.nodes[0].exitCode,0);
 assert.equal(measured.goals[0].status,'failed');
 assert.deepEqual([measured.goals[0].checks[0].observed,measured.goals[0].checks[0].expected],[2,4]);
 assert.equal(missing.nodes[0].outputs[0].status,'missing');
 assert.equal(missing.goals[0].artifact,null);
 await assert.rejects(read('measured','B'),/no_verified_execution_reference/);
 await assert.rejects(read('guessed'),/no_verified_execution_reference/);
});
