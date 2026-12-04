import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {compileFixtureComponent, deferred, fixtureStateHooks} from '../helpers/frontend-component-loader.mjs';

const source = fs.readFileSync(new URL('../../frontend/features/settings/SoftwareUpdate.tsx', import.meta.url), 'utf8');
const compiled = compileFixtureComponent(source, 'SoftwareUpdate.tsx');
const version = '0.2.20';
const turn = () => new Promise(resolve => setImmediate(resolve));
const snapshot = (sequence, phase) => ({sequence, phase, currentVersion: version});

function controller(initial) {
  const slots = [], requests = [], effects = [];
  let index = 0, receive;
  const hooks = fixtureStateHooks(slots, () => index++, () => {});
  const react = {...hooks, useEffect(effect) { if (!effects.length) effects.push(effect); }};
  const invoke = method => {
    if (method === 'updates.status') return Promise.resolve(initial);
    assert(['updates.check', 'updates.run'].includes(method));
    const request = deferred();
    requests.push(request);
    return request.promise;
  };
  const module = {exports: {}};
  new Function('require', 'module', 'exports', 'window', compiled)(name => {
    if (name === 'react') return react;
    if (name === '../../../package.json') return {version};
    if (name.endsWith('/studio')) return {invoke};
    if (name.endsWith('/i18n')) return {t: value => value};
    return {};
  }, module, module.exports, {studio: {onEvent(handler) { receive = handler; return () => {}; }}});
  function render() {
    index = 0;
    return module.exports.useWorkspaceUpdate();
  }
  render();
  effects[0]();
  return {render, requests, event: params => receive({method:'studio/update', params})};
}

test('only an update failure that still owns the current observation can change the displayed phase', async () => {
  await checkGenerated(async ({integer, index, pick, string}) => {
    const start = integer(1, 120), marker = string('abcdef', 4, 10);
    const original = snapshot(start, 'idle');
    const h = controller(original);
    await turn();
    const act = h.render().act;
    const old = act(pick(['updates.check', 'updates.run']));
    const outcome = index % 4;
    let latest;
    if (outcome === 0) {
      const received = snapshot(start + integer(1, 8), pick(['ready', 'current', 'available']));
      h.event(received);
      h.event(original);
      latest = received;
    } else if (outcome === 1) {
      const next = act('updates.check');
      h.requests[0].reject(Error('retired-' + marker));
      await old;
      assert.deepEqual(h.render().state, original);
      h.requests[1].reject(Error('current-' + marker));
      await next;
      assert.deepEqual(h.render().state, {...original, phase:'error', detail:'Error: current-' + marker});
      return;
    } else if (outcome === 2) {
      const next = act('updates.check');
      latest = snapshot(start + integer(1, 8), 'ready');
      h.requests[1].resolve(latest);
      await next;
    } else {
      latest = {...original, phase:'error', detail:'Error: failure-' + marker};
    }
    h.requests[0].reject(Error('failure-' + marker));
    await old;
    assert.deepEqual(h.render().state, latest);
  });
});

test('an authoritative action reply can still publish its actual sequence after a rejection', async () => {
  await checkGenerated(async ({integer, pick}) => {
    const start = integer(1, 120), initial = snapshot(start, 'idle');
    const observed = snapshot(start + 1, 'checking');
    const h = controller(initial);
    await turn();
    const act = h.render().act, earlier = act('updates.check'), later = act('updates.check');
    h.event(observed);
    h.requests[1].reject(Error('transport failed'));
    await later;
    assert.deepEqual(h.render().state, observed);
    const ready = snapshot(start + 2, pick(['available', 'ready']));
    h.requests[0].resolve(ready);
    await earlier;
    assert.deepEqual(h.render().state, ready);
  });
});
