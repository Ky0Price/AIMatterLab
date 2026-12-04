import assert from 'node:assert/strict';
import test from 'node:test';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {deferred, workflowExperienceEnvironment} from '../helpers/workflow-experience-components.mjs';

const panel = 'frontend/features/workflows/RoadmapExecutionPanel.tsx';
const receipt = (id, description) => ({
  snapshot_sha256: id.repeat(64),
  snapshot: {initial:{}, steps:[], goals:[], target:{environment_id:'fixture'}, original_request:description},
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
