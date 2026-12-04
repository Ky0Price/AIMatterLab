import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import {resolveCodexExecutable} from '../../desktop/platform/codex-executable.mjs';
import {createCodexSubscriptionRuntime} from '../../desktop/platform/codex-subscription-runtime.mjs';
import {createTerminalSession,terminateOwnedPty} from '../../desktop/platform/terminal-service/session.mjs';
import {createHumanInputWriter} from '../../frontend/features/terminal/human-input.mjs';
import {assembleInstaller} from '../../desktop/platform/update-blocks.mjs';
import {createUpdateFeeds} from '../../desktop/platform/update-feeds.mjs';
import {electronUpdateFetch} from '../../desktop/platform/update-http.mjs';
import {createWindowsSaveAs} from '../../desktop/platform/windows-save-as.mjs';
import {launchDesktop, requireLaunchContext} from '../../scripts/desktop-launch.mjs';
import {dependencyFingerprint, publishSourceOwner} from '../../scripts/source-start.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const letters = 'abcdefghijklmnopqrstuvwxyz';


test('d3bfd822: signed installer reconstruction counts each reused local byte toward progress',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-historical-progress-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const source=path.join(root,'base'),output=path.join(root,'reconstructed');
 return checkGenerated(async ({index,integer})=>{
  const bytes=Buffer.from(Array.from({length:96},(_,offset)=>(offset+index*17)%256));
  const from=integer(0,24),to=integer(48,64),length=integer(2,16);
  const operations=[{remote:false,start:to,length},{remote:false,start:from,length}];
  await fs.promises.writeFile(source,bytes);
  const input=await fs.promises.open(source,'r'),destination=await fs.promises.open(output,'w');
  const progress=[];
  try{
   await assembleInstaller({operations,source:input,destination,size:length*2,full:false,
    signal:new AbortController().signal,fetchAsset:()=>assert.fail('Reused ranges need no transfer'),
    progress:(...delta)=>progress.push(delta)});
  }finally{await input.close();await destination.close();}
  assert.deepEqual(await fs.promises.readFile(output),Buffer.concat([bytes.subarray(to,to+length),bytes.subarray(from,from+length)]));
  assert.deepEqual(progress,[[0,length],[0,length]]);
 });
});

test('10c994b0: cumulative human input keeps one terminal usable beyond the legacy request ledger',()=>checkGenerated(async ({index,integer,pick})=>{
 const writes=[];
 let onExit;
 const terminal={pid:123,write:data=>writes.push(data),resize(){},onData(){},onExit(callback){onExit=callback;},kill(){onExit({exitCode:0});}};
 const plan={kind:'local',mode:'interactive',name:'Fixture local terminal',launch:{file:path.resolve('synthetic-shell'),cwd:process.cwd(),args:[]}};
 const session=createTerminalSession({plan,pty:{spawn:()=>terminal}});
 const write=createHumanInputWriter();
 const total=integer(2049,2056),data=pick(['a','字','↦']);
 let latest;
 const send=async({sessionId,...input})=>{
  assert.equal(sessionId,session.state().id);
  latest={actor:'human',...input};
  return session.input(latest);
 };
 try{
  const initial=session.state(),renderer={...initial,sessionId:initial.id};
  for(let i=0;i<total;i++)await write(send,renderer,'key-'+index+'-'+i,data);
  assert.equal(session.state().humanInputSequence,total);
  assert.equal(session.input(latest).duplicate,true);
  assert.deepEqual(writes,Array(total).fill(data));
  const next=session.owner({owner:'human',ownerEpoch:initial.ownerEpoch});
  assert.equal(next.humanInputSequence,0);
  await write(send,{...next,sessionId:next.id},'first-new-'+index,'!');
  assert.equal(session.state().humanInputSequence,1);
  assert.equal(writes.at(-1),'!');
 }finally{session.dispose();}
}));

test('21598864: a silent not-yet-ready PTY waits for its native pipe and stops once, unless it already exited',()=>checkGenerated(({integer,pick})=>{
  const events=new EventEmitter(),stops=[],useDll=pick([true,false]),ended=pick([true,false]);
  const child=Object.assign(events,{pid:0,_isReady:false,kill(){assert.fail('Waiting for output cannot stop a silent child');}});
  child._agent={kill:()=>stops.push('stop'),_conoutSocketWorker:{dispose:()=>stops.push('drained')}};
  for(let request=0,count=integer(1,12);request<count;request++)terminateOwnedPty(child,useDll);
  assert.equal(child.listenerCount('ready_datapipe'),1);assert.deepEqual(stops,[]);
  child.pid=integer(10,20_000);if(ended)child._agent.exitCode=0;
  child.emit('ready_datapipe');child.emit('ready_datapipe');
  assert.deepEqual(stops,ended?[]:useDll?['stop','drained']:['stop']);
}));

test('9c198281: native file opening and Save As avoid accumulating grants and always use the chosen destination', () => {
  const main = fs.readFileSync(new URL('../../desktop/main.mjs',import.meta.url),'utf8');
  const ast = ts.createSourceFile('main.mjs',main,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  const names = ['file.open','file.save'];
  const handlers=[];
  function find(node){
    if(ts.isExpressionStatement(node)&&ts.isCallExpression(node.expression)
      &&node.expression.expression.getText(ast)==='handle'&&names.includes(node.expression.arguments[0]?.text))handlers.push(node);
    ts.forEachChild(node,find);
  }
  find(ast);
  assert.equal(handlers.length,names.length);
  const calls=new Map(), maps=[], evidence=[], contents=new Map();let next=0, selection;
  class RecordingMap extends Map {constructor(){super();maps.push(this);}}
  const fsFixture={statSync:file=>({size:Buffer.byteLength(contents.get(file))}),readFileSync:file=>contents.get(file),
    writeFileSync:(file,content)=>contents.set(file,content)};
  const dialog={showOpenDialog:async()=>({canceled:false,filePaths:[selection.open]}),
    showSaveDialog:async(_window,options)=>{assert.equal(options.defaultPath,selection.name);return selection.save;}};
  const mainHandlers=new Function('handle','fs','dialog','window','path','randomUUID','chatEvidence','Map','grants','createWindowsSaveAs',handlers.map(node=>node.getText(ast)).join('\n'));
  const retired=new Map();
  mainHandlers((name,fn)=>calls.set(name,fn),fsFixture,dialog,{},path,()=>`file-${++next}`,
    {editorFile:(id,file)=>evidence.push({id,file})},RecordingMap,retired,createWindowsSaveAs);
  return checkGenerated(async ({pick,index})=>{
    const open=path.join('fixture',`source-${index}.py`),target=path.join('fixture',`destination-${index}.py`),name=`wanted-${index}.py`;
    const content=`修改 ${index}\n`,cancel=pick([true,false]);contents.set(open,`original ${index}`);
    selection={open,name,save:{canceled:cancel,filePath:target}};
    const mapCount=maps.length;
    const original=await calls.get('file.open')();
    assert.equal(original.content,`original ${index}`);assert.equal(retired.size,0);
    const saved=await calls.get('file.save')({id:original.id,path:open,name,content});
    assert.equal(maps.length,mapCount+1);assert.equal(maps.at(-1).size,cancel?0:1);
    assert.equal(contents.get(open),`original ${index}`);
    if(cancel){assert.equal(saved,null);assert(!contents.has(target));}
    else{assert.equal(saved.path,target);assert.equal(contents.get(target),content);assert.deepEqual(evidence.at(-1),{id:saved.id,file:target});}
  });
});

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
    fs.writeFileSync(path.join(root,'pnpm-lock.yaml'),`lockfileVersion: '9.0'\n# case ${index}\n`);
    fs.writeFileSync(manifest,JSON.stringify(packageBase));
    const before = dependencyFingerprint(root);
    fs.writeFileSync(manifest,JSON.stringify({...packageBase,version:`8.${index}.0`,scripts:{...packageBase.scripts,build:string(letters)}}));
    assert.equal(dependencyFingerprint(root), before);
    const name=pick(['pnpm-lock.yaml','pnpm-workspace.yaml','.npmrc']);
    fs.writeFileSync(path.join(root,name),`changed-${index}`);
    assert.notEqual(dependencyFingerprint(root), before);
    const configuration = dependencyFingerprint(root);
    fs.writeFileSync(manifest,JSON.stringify({...packageBase,scripts:{...packageBase.scripts,prepare:`prepare ${string(letters)}`}}));
    assert.notEqual(dependencyFingerprint(root), configuration);
    const lock=path.join(root,`source-${index}.lock`), owner={pid:integer(1,9000),phase:'preparing',profile:`fixture-${string(letters)}`};
    publishSourceOwner(lock,owner);
    assert.throws(() => publishSourceOwner(lock,{...owner,phase:'foreign'}),{code:'EEXIST'});
    assert.deepEqual(JSON.parse(fs.readFileSync(lock,'utf8')),owner);
    assert(!fs.readdirSync(root).some(file => file.endsWith('.owner')));
  });
});

test('4548541f: a source lock never exposes a partial owner even if writing fails',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-source-publication-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return checkGenerated(({index,integer,pick,string})=>{
    const file=path.join(root,`launch-${index}.lock`);
    const owner={pid:integer(1,99999),phase:'preparing',profile:`isolated-${string(letters)}`};
    const fail=pick([false,true]), write=fs.writeFileSync;
    const observed=[];
    const writeBoundary=t.mock.method(fs,'writeFileSync',(...args)=>{
      observed.push(fs.existsSync(file)?fs.readFileSync(file,'utf8'):null);
      if(fail)throw Error('Injected write failure');
      return write(...args);
    });
    try{
      if(fail)assert.throws(()=>publishSourceOwner(file,owner),/Injected write failure/);
      else publishSourceOwner(file,owner);
    }finally{writeBoundary.mock.restore();}
    assert.deepEqual(observed,[null]);
    if(fail)assert.equal(fs.existsSync(file),false);
    else assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),owner);
    assert(!fs.readdirSync(root).some(name=>name.endsWith('.owner')));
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
