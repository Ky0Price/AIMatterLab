import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {resolveCodexExecutable} from '../../desktop/platform/codex-executable.mjs';
import {createCodexSubscriptionRuntime} from '../../desktop/platform/codex-subscription-runtime.mjs';
import {createTerminalSession} from '../../desktop/platform/terminal-service/session.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const letters = 'abcdefghijklmnopqrstuvwxyz';

test('225a6748: reconnect relocates only a missing official Codex executable to the newest regular candidate', () => checkGenerated(({integer, pick, string}) => {
  const home = path.resolve('fixture-local');
  const base = path.join(home, 'OpenAI', 'Codex', 'bin');
  const candidates = Array.from({length:integer(2, 8)}, (_, index) => ({name:`installed-${index}`, time:integer(0, 1000)}));
  const fake = new Map(candidates.flatMap(({name, time}) => [
    [path.join(base, name), {isDirectory:() => true}],
    [path.join(base, name, 'codex.exe'), {isFile:() => true, mtimeMs:time}],
  ]));
  fake.set(path.join(base, 'reject'), {isDirectory:() => true});
  fake.set(path.join(base, 'reject', 'codex.exe'), {isFile:() => false, mtimeMs:1001});
  const filesystem = {readdirSync:() => [...candidates.map(value => value.name), 'reject'], lstatSync(file) {
    if (!fake.has(file)) throw Object.assign(Error('Missing test file'), {code:'ENOENT'});
    return fake.get(file);
  }};
  const options = {fileSystem:filesystem, localAppData:home, platform:'win32'};
  const newest = [...candidates].sort((a,b) => b.time-a.time || a.name.localeCompare(b.name))[0].name;
  const pinned = path.join(base, pick(candidates).name, 'codex.exe');
  const custom = path.join(home, `custom-${string(letters)}`, 'codex.exe');
  assert.equal(resolveCodexExecutable(path.join(base,'missing','codex.exe'), options), path.join(base,newest,'codex.exe'));
  assert.equal(resolveCodexExecutable(pinned, options), pinned);
  assert.equal(resolveCodexExecutable(custom, options), custom);
}));

test('e57c0928: AIMatterLab subprocesses receive an empty private home and preserve unrelated startup variables', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aimlab-subscription-properties-'));
  t.after(() => fs.rmSync(directory, {recursive:true, force:true}));
  const nativeHome = path.join(directory, 'native');
  fs.mkdirSync(nativeHome);
  fs.writeFileSync(path.join(nativeHome, 'AGENTS.md'), 'synthetic unrelated instructions');
  fs.writeFileSync(path.join(nativeHome, 'auth.json'), '{}');
  const calls = [], runtime = {execute:async (...args) => { calls.push(args); }, spawnProcess:(...args) => { calls.push(args); }};
  const host = createCodexSubscriptionRuntime({root:path.join(directory,'studio'), sourceHome:nativeHome, runtime});
  await checkGenerated(async ({string}) => {
    const env = {CODEX_HOME:nativeHome, PATH:`synthetic-${string(letters)}`};
    await host.execute('fixture-codex', ['--version'], {env});
    host.spawnProcess('fixture-codex', ['app-server'], {env});
    for (const [, , options] of calls.splice(0)) {
      assert.notEqual(options.env.CODEX_HOME, env.CODEX_HOME);
      assert.equal(options.env.PATH, env.PATH);
      assert.deepEqual(fs.readdirSync(options.env.CODEX_HOME), []);
    }
    assert.deepEqual(fs.readdirSync(nativeHome).sort(), ['AGENTS.md','auth.json']);
  });
});

test('c36fc2b4: no stale or foreign terminal resize/close reaches the PTY after repeated handoffs', () => checkGenerated(({integer, pick, index}) => {
  const sizes = [];
  let exit, closed = 0;
  const terminal = {pid:123, write(){}, resize:(...size) => sizes.push(size), kill(){ closed++; exit({exitCode:0}); }, onData(){}, onExit(fn){ exit=fn; }};
  const plan = {kind:'ssh', mode:'interactive', name:'Property fixture', launch:{file:path.resolve('synthetic-ssh'), cwd:process.cwd(), args:[]}};
  const session = createTerminalSession({plan, pty:{spawn:() => terminal}});
  try {
    assert.throws(() => session.resize({cols:integer(10, 500), rows:integer(2, 300)}), /invalid_request/);
    assert.throws(() => session.close({}), /invalid_request/);
    const staleness = integer(1, 10);
    let known;
    for (let step=0; step<=staleness; step++) {
      const scope = {provider:pick(['codex','kimi','qwen','deepseek','compatible']), threadId:`owned-${index}-${step}`};
      const state = session.owner({owner:'agent', ownerEpoch:session.state().ownerEpoch, scope});
      const current = {actor:'agent', scope, ownerEpoch:state.ownerEpoch};
      const cols = integer(10, 500), rows = integer(2, 300);
      if (known) {
        assert.throws(() => session.resize({...known, cols, rows}), /scope_mismatch|owner_changed/);
        assert.throws(() => session.close({...current, ownerEpoch:known.ownerEpoch}), /owner_changed/);
      }
      assert.throws(() => session.close({...current, scope:{...scope, threadId:'foreign'}}), /scope_mismatch/);
      assert.equal(closed, 0);
      assert.equal(sizes.length, step);
      assert.equal(session.resize({...current, cols, rows}).resized, true);
      assert.deepEqual(sizes.at(-1), [cols, rows]);
      known = current;
    }
    assert.equal(session.close(known).closed, true);
    assert.equal(closed, 1);
  } finally {
    session.dispose?.();
  }
}));
