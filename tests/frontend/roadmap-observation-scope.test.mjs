import assert from 'node:assert/strict';
import test from 'node:test';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {deferred, workflowExperienceEnvironment} from '../helpers/workflow-experience-components.mjs';

const panel = 'frontend/features/workflows/RoadmapExecutionPanel.tsx';
const receipt = (id, description) => ({
  snapshot_sha256: id.repeat(64),
  snapshot: {initial:{}, steps:[], goals:[], target:{environment_id:'fixture'}, original_request:description},
});

test('queue options and read errors follow the registered cluster through roadmap edits without a project', async () => {
  const reads=[], calls=[];
  const env=workflowExperienceEnvironment(async method=>{
    calls.push(method);
    if(method==='task.roadmap.list')return [];
    assert.equal(method,'task.deployment.context');
    const next=deferred();
    reads.push(next);
    return next.promise;
  });
  const h=env.mount(panel,{taskId:'roadmap',revision:'r1',connected:true,cluster:true,configured:true,
    defaultEnvironment:'cluster-a',projectId:'project',disabled:false,
    nodes:[{id:'step',label:'Step'}],environments:[],onRun(){}});
  const toggle=open=>h.id('roadmap-execution').props.onToggle({currentTarget:{open}});
  const message=text=>h.nodes().some(node=>h.text(node).includes(text));
  const queues=clusterId=>({taskId:'roadmap',clusters:[{id:clusterId,version:1,queue_targets:[
    {id:'q',queue:clusterId,enabled:true,usage_class:'owned'},
    {id:'p',queue:'priced',enabled:true,usage_class:'paid'},
    {id:'off',queue:'disabled',enabled:false,usage_class:'owned'},
    {id:'u',queue:'unknown',enabled:true,usage_class:'unknown'}]}]});
  try{
    toggle(true);await h.flush();
    h.props({revision:'r2'});await h.flush();
    assert.equal(reads.length,1);
    reads[0].reject(Error('Queue inventory unavailable'));
    await h.flush();
    assert.ok(message('Queue inventory unavailable'));
    toggle(false);await h.flush();
    toggle(true);await h.flush();
    assert.equal(message('Queue inventory unavailable'),false);
    h.props({revision:'r3'});await h.flush();
    assert.equal(reads.length,2);
    reads[1].resolve(queues('cluster-a'));await h.flush();
    const option=()=>h.nodes().find(node=>node.type==='option'&&node.props.value==='q');
    assert.equal(h.text(option()),'cluster-a · q');
    assert.ok(h.nodes().some(node=>node.type==='option'&&node.props.value==='p'&&h.text(node).includes('付费')));
    assert(!h.nodes().some(node=>node.type==='option'&&['off','u'].includes(node.props.value)));
    h.props({defaultEnvironment:'cluster-b'});
    assert.equal(option(),undefined);
    await h.flush();
    h.props({defaultEnvironment:'cluster-a'});await h.flush();
    assert.equal(reads.length,4);
    reads[2].reject(Error('Obsolete cluster-b error'));
    reads[3].resolve(queues('cluster-a'));await h.flush();
    assert.equal(message('Obsolete cluster-b error'),false);
    assert.equal(h.text(option()),'cluster-a · q');
    assert.ok(calls.every(method=>['task.deployment.context','task.roadmap.list'].includes(method)));
  }finally{h.unmount();}
});

test('a restored roadmap scope acquires its own preview and cannot reuse an earlier flight', async () => {
  await checkGenerated(async ({index, string, pick}) => {
    const previews = [], called = [];
    const base = {taskId:'fixture-'+string('abcdef', 5, 9), revision:'r1', connected:true,
      disabled:false, configured:true, nodes:[], environments:[], onRun(){}};
    const patch = index % 3 === 0 ? {connected:false} : index % 3 === 1 ? {revision:'r2'} : {toolSetupRevision:'new'};
    const env = workflowExperienceEnvironment(async (method, request) => {
      called.push({method, request});
      if (method === 'task.roadmap.list') return [];
      assert.equal(method, 'task.roadmap.preview');
      const response = deferred();
      previews.push(response);
      return response.promise;
    });
    const h = env.mount(panel, base);
    const start = () => h.id('roadmap-preview').props.onClick();
    const confirmation = () => h.nodes().find(node => node.props?.['data-testid']==='roadmap-confirm');
    try {
      await h.flush();
      start();
      assert.equal(previews.length, 1);
      h.props(patch);
      await h.flush();
      h.props(Object.fromEntries(Object.keys(patch).map(key => [key, base[key]])));
      await h.flush();
      if (pick([true, false])) previews[0].resolve(receipt('a','Expired preview'));
      else previews[0].reject(Error('Expired preview error'));
      await h.flush();
      assert.equal(confirmation(), undefined);
      assert.equal(h.nodes().some(node => node.props?.['aria-label']==='执行快照'), false);
      assert.equal(h.nodes().some(node => h.text(node).includes('Expired preview error')), false);
      start();
      assert.equal(previews.length, 2);
      previews[1].resolve(receipt('b','Current preview'));
      await h.flush();
      assert.ok(confirmation());
      assert.equal(called.filter(row=>row.method==='task.roadmap.confirm').length, 0);
    } finally {
      h.unmount();
    }
  });
});

test('the first render after retargeting a roadmap has no confirmation for the prior snapshot', async () => {
  await checkGenerated(async ({index, string}) => {
    const taskId=string('abcdef', 5, 9);
    const env=workflowExperienceEnvironment(async method=>{
      if (method === 'task.roadmap.list') return [];
      assert.equal(method, 'task.roadmap.preview');
      return receipt('a', 'Previously confirmed scope');
    });
    const h=env.mount(panel,{taskId,revision:'original',connected:true,configured:true,
      disabled:false, nodes:[], environments:[], onRun(){}});
    try {
      h.id('roadmap-preview').props.onClick();
      await h.flush();
      assert.ok(h.id('roadmap-confirm'));
      h.props(index%2 ? {revision:'next'} : {connected:false});
      assert.equal(h.nodes().some(node=>node.props?.['data-testid']==='roadmap-confirm'), false);
      assert.equal(h.nodes().some(node=>node.props?.['aria-label']==='执行快照'), false);
      await h.flush();
    } finally { h.unmount(); }
  });
});
