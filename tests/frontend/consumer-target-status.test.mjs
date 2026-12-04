import assert from 'node:assert/strict';
import test from 'node:test';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {deferred, fixtureStateHooks, frontendComponentLoader} from '../helpers/frontend-component-loader.mjs';

const dependenciesChanged = (previous, current) =>
  !previous || previous.length !== current.length || current.some((value, index) => !Object.is(value, previous[index]));

function mountedStatus() {
  const hooks = [];
  const effects = [];
  const requests = [];
  let nextSlot = 0;
  const stateHooks = fixtureStateHooks(hooks, () => nextSlot++, () => {});
  const react = {
    ...stateHooks,
    useMemo(create, dependencies) {
      const index = nextSlot++;
      if (dependenciesChanged(hooks[index]?.dependencies, dependencies)) {
        hooks[index] = {dependencies, value: create()};
      }
      return hooks[index].value;
    },
    useEffect(setup, dependencies) {
      const index = nextSlot++;
      const previous = hooks[index];
      if (!dependenciesChanged(previous?.dependencies, dependencies)) return;
      const effect = {dependencies};
      hooks[index] = effect;
      effects.push(() => {
        previous?.cleanup?.();
        effect.cleanup = setup();
      });
    },
  };
  const load = frontendComponentLoader({
    react,
    './studio': {invoke(method, value) {
      assert.equal(method, 'task.consumerTarget.status');
      const request = {...deferred(), taskId: value.taskId};
      requests.push(request);
      return request.promise;
    }},
  });
  const {useConsumerTargetStatus} = load('frontend/features/workflows/useConsumerTargetStatus.ts');
  return {
    requests,
    render({task, worker, nonce}) {
      nextSlot = 0;
      return useConsumerTargetStatus(task, worker, nonce);
    },
    runEffects() {
      for (const effect of effects.splice(0)) effect();
    },
    close() {
      for (const hook of hooks) hook.cleanup?.();
    },
  };
}

const turn = () => new Promise(resolve => setImmediate(resolve));

function input({integer, pick, string}) {
  return {
    task: {
      id: string('abcdef0123456789', 8, 12),
      provider: pick(['codex', 'kimi', 'deepseek']),
      threadId: string('qwer1234', 6, 10),
      parameterRevision: integer(1, 500),
      updatedAt: integer(501, 1000),
      deployment: {revision: integer(1, 100)},
      parameters: {engine: pick(['bias.validate', 'gpumd.sampling'])},
    },
    worker: true,
    nonce: integer(0, 20),
  };
}

const scopeChanges = [
  ({task}) => { task.id += '-next'; },
  ({task}) => { task.parameterRevision++; },
  ({task}) => { task.deployment.revision++; },
  ({task}) => { task.updatedAt++; },
  ({task}) => { task.provider += '-other'; },
  ({task}) => { task.threadId += '-other'; },
  ({task}) => { task.parameters.engine = task.parameters.engine === 'bias.validate' ? 'gpumd.sampling' : 'bias.validate'; },
  ({task}) => { task.parameters.engine = 'pydyn.md'; },
  value => { value.worker = false; },
  value => { value.nonce++; },
];

const expectedReply = ({task}) => ({
  taskId: task.id, parameterRevision: task.parameterRevision,
  deploymentRevision: task.deployment?.revision ?? null, status: 'current',
});

test('consumer target confirmation is revoked on the first render of every changed scope', async () => {
  await checkGenerated(random => {
    const original = input(random);
    const changed = structuredClone(original);
    scopeChanges[random.index % scopeChanges.length](changed);
    return confirmBeforeEffects(original, changed);
  });
});

async function confirmBeforeEffects(original, changed) {
  const view = mountedStatus();
  try {
    assert.equal(view.render(original), false);
    view.runEffects();
    assert.equal(view.requests.length, 1);
    view.requests[0].resolve(expectedReply(original));
    await turn();
    assert.equal(view.render(original), true);
    const renamed = structuredClone(original);
    renamed.task.name = 'Unrelated display name';
    assert.equal(view.render(renamed), true);
    view.runEffects();
    assert.equal(view.requests.length, 1);

    assert.equal(view.render(changed), false, 'the old confirmation must be absent before effects run');
    view.runEffects();
    const applicable = changed.worker && changed.task.parameters.engine !== 'pydyn.md';
    assert.equal(view.requests.length, applicable ? 2 : 1);
    if (applicable) {
      view.requests[1].resolve(expectedReply(changed));
      await turn();
      assert.equal(view.render(changed), true);
    }
  } finally {
    view.close();
  }
}

test('after A to B to A, only the new A request can confirm the target', async () => {
  await checkGenerated(async random => {
    const a = input(random);
    const b = structuredClone(a);
    scopeChanges[random.index % 7](b);
    const view = mountedStatus();
    try {
      for (const scope of [a, b, a]) {
        assert.equal(view.render(scope), false);
        view.runEffects();
      }
      assert.deepEqual(view.requests.map(request => request.taskId), [a.task.id, b.task.id, a.task.id]);
      const [oldA, oldB, newA] = view.requests;
      const failure = random.pick(['reject', 'stale', 'foreign-task', 'wrong-parameters', 'wrong-deployment']);
      const bad = expectedReply(a);
      if (failure === 'foreign-task') bad.taskId += '-other';
      if (failure === 'wrong-parameters') bad.parameterRevision++;
      if (failure === 'wrong-deployment') bad.deploymentRevision++;
      if (failure === 'stale') bad.status = 'stale';
      const fulfillments = [
        () => oldA.resolve(expectedReply(a)),
        () => oldB.resolve(expectedReply(b)),
        () => failure === 'reject' ? newA.reject(Error('offline')) : newA.resolve(bad),
      ];
      for (const fulfill of random.pick([fulfillments, fulfillments.slice().reverse()])) {
        fulfill();
        await turn();
        assert.equal(view.render(a), false);
      }

      const refreshed = {...a, nonce: a.nonce + 1};
      assert.equal(view.render(refreshed), false);
      view.runEffects();
      view.requests.at(-1).resolve(expectedReply(refreshed));
      await turn();
      assert.equal(view.render(refreshed), true);
    } finally {
      view.close();
    }
  });
});
