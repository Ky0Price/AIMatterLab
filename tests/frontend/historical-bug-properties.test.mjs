import assert from 'node:assert/strict';
import test from 'node:test';
import {agentHarness, conversation, deferred} from '../helpers/agent-hooks.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {sshUiHarness} from '../helpers/ssh-ui-hooks.mjs';

const treeNodes = node => Array.isArray(node) ? node.flatMap(treeNodes) : node && typeof node === 'object' ? [node, ...treeNodes(node.props?.children)] : [];

test('a8192773: a blank provider item never splits terminal calls, while its later reply creates a real boundary', () => checkGenerated(async ({integer, pick, index}) => {
  const count = integer(2, 12), split = integer(1, count - 1);
  const tools = ['list_shared_terminals', 'read_shared_terminal', 'write_shared_terminal'];
  const items = Array.from({length:count}, (_, step) => [
    {id:`assistant-${step}`, type:'agentMessage', text:pick(['', ' ', '\t\n', '\u3000'])},
    {id:`tool-${step}`, type:'mcpToolCall', tool:pick(tools), status:'completed', result:{content:[{type:'text', text:`tool output ${step}`}]}},
  ]).flat();
  const id = `terminal-thread-${index}`;
  const history = index % 2 === 0;
  const h = agentHarness({
    props:{sessionSelection:{nonce:id, conversation:conversation('codex', id)}},
    override:(method, data, standard) => history && method === 'agent.rpc' && data.method === 'thread/read'
      ? {thread:{id, turns:[{items}]}} : standard(method, data),
  });
  try {
    await h.flush();
    const emit = (method, params) => h.emit({provider:'codex', method, params:{threadId:id, ...params}});
    if (!history) {
      for (const item of items) emit('item/completed', {item});
      await h.flush();
    }
    const chat = () => treeNodes(h.find(node => node.props?.className === 'chat-scroll'));
    const groupMembers = () => chat().filter(node => node.props?.['data-testid'] === 'tool-group')
      .map(group => treeNodes(group).filter(node => node.type === './ChatMessage').map(node => node.props.message.id));
    const expected = items.filter(item => item.type === 'mcpToolCall').map(item => item.id);
    assert.deepEqual(groupMembers(), [expected]);
    emit('item/agentMessage/delta', {itemId:`assistant-${split}`, delta:'已检查终端输出'});
    await h.flush();
    assert.deepEqual(groupMembers(), [expected.slice(0, split), expected.slice(split)]);
  } finally {
    h.unmount();
  }
}));

const review = new URL('../../frontend/features/compute/ResourceWorkspaceReview.tsx', import.meta.url);
const diagnosticEdge = {preview:'compute.workspace-preview', confirm:'compute.workspace-confirm', handoff:'terminal.ssh-publish'};
const workspaceReceipt = (target, root) => ({...target, resourceName:'fixture', account:'fixture', hostname:'fixture.invalid', root,
  directories:[`${root}/workfile`, `${root}/software`], source:'custom', checkedAt:1, status:'confirmation_required', confirmationId:'confirm-fixture', serviceDiscovery:'existing'});

test('cce53879: SSH preview, confirmation and handoff errors record the operation that actually failed', () => checkGenerated(async ({integer, pick, string, index}) => {
  const stage = ['preview', 'confirm', 'handoff'][index % 3];
  const target = {connectionId:`connection-${index}`, profileId:'profile', profileVersion:integer(1, 10)};
  const root = `/shared/${string('abcdefghijklmnopqrstuvwxyz')}`;
  const code = pick(['ssh_workspace_timeout', 'ssh_workspace_changed', 'ssh_workspace_unconfirmed']);
  const error = Error(code);
  const receipt = workspaceReceipt(target, root);
  const h = sshUiHarness(review, {
    props:{target, resourceName:'fixture', initial:stage === 'preview' ? undefined : receipt, isCurrent:() => true,
      async onConfirmed() { assert.equal(stage, 'handoff'); throw error; }},
    invoke(method, data) {
      if (stage === 'preview' && method === 'compute.resourceWorkspace.preview') {
        assert.deepEqual(data, {...target, directory:root});
        throw error;
      }
      assert.equal(method, 'compute.resourceWorkspace.confirm');
      assert.deepEqual(data, {...target, confirmationId:receipt.confirmationId});
      if (stage === 'confirm') throw error;
      return {...receipt, status:'confirmed'};
    },
  });
  try {
    if (stage === 'preview') {
      h.id('resource-workspace-path').props.onChange({currentTarget:{value:root}});
      await h.flush();
      h.find(node => node.type === 'form').props.onSubmit({preventDefault(){}});
    } else {
      h.click('resource-workspace-confirm');
    }
    await h.flush();
    const operation = diagnosticEdge[stage];
    const expectedMethod = stage === 'preview' ? 'compute.resourceWorkspace.preview' : 'compute.resourceWorkspace.confirm';
    assert.deepEqual(h.calls.map(call => call.method), [expectedMethod, 'diagnostics.frontendError']);
    assert.deepEqual(h.calls.at(-1).data, {edgeId:operation, message:code});
    const notice = h.find(node => node.props?.role === 'alert');
    assert(treeNodes(notice).some(node => typeof node.props?.children === 'string' && node.props.children.endsWith(`@${operation}]`)));
    assert.equal(h.id('resource-workspace-path').props.value, root);
  } finally {
    h.unmount();
  }
}));

test('fcf946be: late workspace receipts after target invalidation never offer confirmation', () => checkGenerated(async ({integer, string, index}) => {
  const target = {connectionId:`connection-${index}`, profileId:'profile', profileVersion:integer(1, 10)};
  const root = `/shared/${string('abcdefghijklmnopqrstuvwxyz')}`;
  const response = deferred();
  let current = true;
  const h = sshUiHarness(review, {
    props:{target, resourceName:'fixture', changing:true, serviceRecovery:'setup', isCurrent:() => current,
      onConfirmed:() => assert.fail('A receipt from an expired connection cannot be confirmed')},
    invoke(method, data) {
      assert.equal(method, 'compute.resourceWorkspace.preview');
      assert.deepEqual(data, target);
      return response.promise;
    },
  });
  try {
    await h.flush();
    current = false;
    response.resolve(workspaceReceipt(target, root));
    await h.flush();
    assert.equal(h.find(node => node.props?.['data-testid'] === 'resource-workspace-confirm'), undefined);
    assert.equal(h.find(node => node.props?.['data-testid'] === 'resource-workspace-resolved'), undefined);
    assert.equal(h.calls.length, 1);
  } finally {
    h.unmount();
  }
}));
