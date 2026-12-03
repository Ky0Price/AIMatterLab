import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {ConversationAgentHub} from '../../agent/providers/conversation-agent-hub.mjs';
import {createAgentWakeDelivery, serviceNotificationRows} from '../../agent/sessions/wake-delivery.mjs';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {scheduleOwnerId} from '../../desktop/platform/schedule-owner.mjs';

const namespace = 'agent-service-notification';
const owner = {provider: 'codex', threadId: 'original', projectId: 'saved-project'};
const other = {...owner, threadId: 'foreground', taskId: null};

class IdleEvents extends EventEmitter {
  constructor({codex}) {
    super();
    this.codex = codex;
  }
  contextBusy() { return false; }
  deleted() { return false; }
  close() {}
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimlab-spec-wake-'));
  const catalog = new Catalog(root);
  const agents = new ConversationAgentHub({
    catalog, authCodex: new EventEmitter(), createCodex: () => new EventEmitter(),
    createHub: options => new IdleEvents(options),
  });
  agents.selectForeground(other.provider, other.threadId);
  t.after(() => {
    agents.close();
    catalog.db.close();
    fs.rmSync(root, {recursive: true, force: true});
  });
  catalog.put('conversation', 'codex:foreground', other);
  return {root, catalog, agents};
}

function registration(catalog, bound) {
  const conversation = {...owner, taskId: bound ? 'saved-task' : null};
  const task = {id: 'saved-task', ...owner};
  const save = () => {
    catalog.put('conversation', 'codex:original', conversation);
    if (bound) catalog.put('agent-task', task.id, task);
  };
  save();
  return {save, conversation, task, taskId: scheduleOwnerId(conversation)};
}

test('wake admission rechecks the original owner and authorized scope after both waits', async t => {
  const {catalog, agents} = fixture(t);
  const effects = ['none', 'no-resource-grant', 'wrong-project', 'changed-task', 'removed-conversation'];
  let index = 0;
  for (const bound of [false, true]) {
    for (const checkpoint of [1, 2]) {
      for (const effect of effects) {
        const registered = registration(catalog, bound);
        const delivery = {
          id: 'wake-' + index++, scheduleId: 'schedule', text: 'Check this task',
          scope: {...owner, taskId: registered.taskId},
        };
        let checks = 0;
        let sent = 0;
        const canWake = async () => {
          await Promise.resolve();
          if (++checks !== checkpoint) return true;
          if (effect === 'no-resource-grant') return false;
          if (effect === 'wrong-project') {
            if (bound) catalog.put('agent-task', registered.task.id, {...registered.task, authoring: {projectId: 'changed-project'}});
            else catalog.put('conversation', 'codex:original', {...registered.conversation, projectId: 'changed-project'});
          }
          if (effect === 'changed-task') {
            catalog.put('conversation', 'codex:original', {...registered.conversation, taskId: 'another-task'});
          }
          if (effect === 'removed-conversation') catalog.remove('conversation', 'codex:original');
          return true;
        };
        const wake = createAgentWakeDelivery({catalog, agents, canWake, dispatch: async (value, dependency) => {
          sent++;
          assert.equal(agents.turnOrigin(owner.provider, owner.threadId), 'service');
          assert.equal(value.params.threadId, owner.threadId);
          assert.equal(dependency.notification.taskId, registered.taskId);
          return {turn: {id: 'simulated-provider-result'}};
        }});
        const expected = effect === 'none';
        assert.equal(await wake(delivery), expected ? true : 'discarded', JSON.stringify({bound, checkpoint, effect}));
        assert.equal(sent, expected ? 1 : 0);
        assert.equal(Boolean(catalog.get(namespace, delivery.id)), expected);
      }
    }
  }
  assert.equal(index, 20);
  assert.deepEqual(serviceNotificationRows(catalog, other.provider, other.threadId), []);
});

test('an unconfirmed wake survives reopening the desktop store and cannot start again', async t => {
  const {catalog, agents, root} = fixture(t);
  const {taskId} = registration(catalog, true);
  const delivery = {id: 'uncertain-wake', scheduleId: 'plan', scope: {...owner, taskId}, text: 'Check the evidence'};
  const providerReached = Promise.withResolvers(), lostReply = Promise.withResolvers();
  let providerCalls = 0;
  const dispatch = async () => {
    providerCalls++;
    assert.equal(catalog.get(namespace, delivery.id).status, 'admitted');
    providerReached.resolve();
    return lostReply.promise;
  };
  let reopened;
  try {
    const wake = createAgentWakeDelivery({catalog, agents, dispatch});
    const original = wake(delivery);
    await providerReached.promise;
    assert.equal(await wake(delivery), true);
    lostReply.reject(Error('fixture provider reply is unavailable'));
    assert.equal(await original, true);
    reopened = new Catalog(root);
    const next = createAgentWakeDelivery({catalog: reopened, agents, dispatch});
    assert.equal(await next(delivery), true);
    assert.equal(reopened.get(namespace, delivery.id).status, 'unconfirmed');
    assert.equal(providerCalls, 1);
  } finally {
    reopened?.db.close();
  }
});
