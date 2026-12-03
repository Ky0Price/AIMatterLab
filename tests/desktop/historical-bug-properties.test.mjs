import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {resolveCodexExecutable} from '../../desktop/platform/codex-executable.mjs';
import {createCodexSubscriptionRuntime} from '../../desktop/platform/codex-subscription-runtime.mjs';
import {createTerminalSession} from '../../desktop/platform/terminal-service/session.mjs';
import {createUpdateFeeds} from '../../desktop/platform/update-feeds.mjs';
import {electronUpdateFetch} from '../../desktop/platform/update-http.mjs';
import {createWindowsSaveAs} from '../../desktop/platform/windows-save-as.mjs';
import {launchDesktop, requireLaunchContext} from '../../scripts/desktop-launch.mjs';
import {dependencyFingerprint, publishSourceOwner} from '../../scripts/source-start.mjs';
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

test('6e1323f0: authenticated GitLab update redirects keep range requests and restrict credentials to their original host', () => checkGenerated(async ({integer, string}) => {
  const first = integer(0, 2000), last = first+integer(0, 2000), range = `bytes=${first}-${last}`;
  const token = `fixture-${string(letters)}`, asset = `${string(letters)}.exe`;
  const host = 'https://git.nju.edu.cn';
  const requests = [];
  const version=`1.2.${integer(0,999)}`;
  const net={request(options){
    const request=new EventEmitter(),headers={};
    requests.push({options,headers});
    request.setHeader=(key,value)=>{headers[key]=value;};
    request.end=()=>request.emit('redirect',302,'GET',requests.length===1?`${host}/api/v4/projects/12/releases/redirect`:`https://cdn.invalid/${asset}`);
    request.abort=()=>request.emit('close');
    return request;
  }};
  const feeds = createUpdateFeeds({signal:new AbortController().signal, tokenFor:() => token, fetchApi:(url, request) => {
    if(requests.length<2)return electronUpdateFetch(net,url,{...request,version});
    requests.push({options:{url},headers:request.headers});
    return new Response('fixture',{status:206});
  }});
  assert.equal((await feeds.asset('nju',version,asset,{Range:range})).status,206);
  assert.deepEqual(requests.map(entry => entry.headers.Range), [range,range,range]);
  assert.deepEqual(requests.map(entry => entry.headers['PRIVATE-TOKEN']), [token,token,undefined]);
  assert(requests.every(entry => !entry.options.url.includes(token)));
  assert(requests.slice(0,2).every(entry => entry.options.redirect==='manual'&&entry.headers['User-Agent']===`AIMatterLab/${version}`));
}));

test('c6a92a42: Save As writes only the new chosen destination and publishes a fresh grant after success', () => checkGenerated(async ({pick, string, index}) => {
  const before = path.join(os.tmpdir(), `old-${index}.py`);
  const target = path.join(os.tmpdir(), `chosen-${index}`, `${string(letters)}.py`);
  const grants = new Map([['old-grant',before]]), calls = [];
  const outcome = pick(['success','cancelled','write-error']);
  const text = string('x 1\n字🙂');
  const save = createWindowsSaveAs({grants, uuid:() => 'new-grant',
    choose:async value => {calls.push(['choose',value]);return {canceled:outcome==='cancelled',filePath:target};},
    write:async (file,content) => {calls.push(['write',file,content]);assert.equal(grants.size,1);if(outcome==='write-error')throw Error('Write refused');},
  });
  const pending = save({content:text,name:'default.py',id:'old-grant'});
  if (outcome === 'write-error') await assert.rejects(pending, /Write refused/);
  else assert.deepEqual(await pending, outcome==='success'?{id:'new-grant',path:target,name:path.basename(target)}:null);
  assert.deepEqual(calls, [['choose',{defaultPath:'default.py'}],...outcome==='cancelled'?[]:[['write',target,text]]]);
  assert.equal(grants.get('old-grant'),before);
  assert.equal(grants.get('new-grant'),outcome==='success'?target:undefined);
}));

test('5740cb83: restricted and indeterminate Windows launch probes cannot resolve or spawn a desktop', () => checkGenerated(async ({pick, string}) => {
  const reason = pick(['restricted_token','incomplete','unavailable']);
  const probe = () => reason==='incomplete'?{status:0,stdout:string(letters)}:{status:2,stdout:JSON.stringify({status:'blocked',reason})};
  const preflight = () => requireLaunchContext({platform:'win32',probe});
  await assert.rejects(launchDesktop({preflight,
    resolveBinary:() => assert.fail('A rejected preflight cannot resolve Electron'),
    spawnTarget:() => assert.fail('A rejected preflight cannot launch Electron'),
  }), error => error.preflight.reason === (reason==='restricted_token'?'restricted_token':'token_probe_failed'));
}));

test('4548541f: dependency cache keys track dependency inputs and source locks publish complete owners exclusively', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimlab-source-lock-properties-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  const manifest = path.join(root,'package.json');
  await checkGenerated(({integer, pick, string, index}) => {
    const packageBase = {name:'fixture',dependencies:{example:`1.${integer(0,900)}.0`},scripts:{build:'build fixture',prepare:'prepare fixture'}};
    fs.writeFileSync(manifest,JSON.stringify(packageBase));
    const before = dependencyFingerprint(root);
    fs.writeFileSync(manifest,JSON.stringify({...packageBase,version:`8.${index}.0`,scripts:{...packageBase.scripts,build:string(letters)}}));
    assert.equal(dependencyFingerprint(root), before);
    const name=pick(['pnpm-lock.yaml','pnpm-workspace.yaml','.npmrc']);
    fs.writeFileSync(path.join(root,name),`changed-${index}`);
    assert.notEqual(dependencyFingerprint(root), before);
    const lock=path.join(root,`source-${index}.lock`), owner={pid:integer(1,9000),phase:'preparing',profile:`fixture-${string(letters)}`};
    publishSourceOwner(lock,owner);
    assert.throws(() => publishSourceOwner(lock,{...owner,phase:'foreign'}),{code:'EEXIST'});
    assert.deepEqual(JSON.parse(fs.readFileSync(lock,'utf8')),owner);
    assert(!fs.readdirSync(root).some(file => file.endsWith('.owner')));
  });
});

test('2a004576: Electron launch resolves a distribution directory alias to the actual executable', async t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-electron-link-property-'));
  let alias;
  t.after(() => {
    if(alias) fs.rmSync(alias,{force:true});
    fs.rmSync(root,{recursive:true,force:true});
  });
  const packageFile=createRequire(import.meta.url).resolve('electron/package.json');
  const executable=fs.readFileSync(path.join(path.dirname(packageFile),'path.txt'),'utf8').trim();
  const physical=path.join(root,'distribution');
  fs.mkdirSync(path.dirname(path.join(physical,executable)),{recursive:true});
  fs.writeFileSync(path.join(physical,executable),'inert fixture, never spawned');
  const entry=new URL('../../scripts/desktop-launch.mjs',import.meta.url).href;
  await checkGenerated(({string,index}) => {
    const name=`alias-${index}-${string(letters)}`;
    alias=path.join(root,name);
    fs.symlinkSync(physical,alias,'junction');
    const result=spawnSync(process.execPath,['--input-type=module','-e',`import {launchDesktop} from ${JSON.stringify(entry)};await launchDesktop({preflight:()=>{},spawnTarget:file=>console.log(file),args:[]});`],
      {env:{...process.env,ELECTRON_OVERRIDE_DIST_PATH:alias},encoding:'utf8',windowsHide:true,timeout:10000});
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stdout.trim(),fs.realpathSync(path.join(physical,executable)));
    fs.rmSync(alias,{force:true});
    alias=undefined;
  });
});
