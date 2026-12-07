import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {EventEmitter} from 'node:events';
import {startSource,sourceOptions,sourceFingerprint,dependencyFingerprint,publishSourceOwner,comparePublishedSource} from '../../scripts/source-start.mjs';
import {networkProxy} from '../../desktop/platform/network-proxy.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimatterlab-source-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({name:'aimatterlab',version:'9.8.7'}));fs.writeFileSync(path.join(root,'pnpm-lock.yaml'),'lockfileVersion: 9');fs.mkdirSync(path.join(root,'frontend'));fs.writeFileSync(path.join(root,'frontend','main.tsx'),'original');return root;}
function touch(root,file,value='fixture'){const full=path.join(root,file);fs.mkdirSync(path.dirname(full),{recursive:true});fs.writeFileSync(full,value);}
function harness(root,extra={}){const calls=[],logs=[],children=[];const options={root,args:[],compareRelease:()=>({matches:true}),env:{STUDIO_DEV_URL:'http://unwanted'},preflight:()=>calls.push('preflight'),writeLog:v=>logs.push(v),run:async args=>{calls.push(args.join(' '));if(args[0]==='install'){touch(root,'node_modules/electron/dist/'+(process.platform==='win32'?'electron.exe':'electron'));touch(root,'node_modules/vite/bin/vite.js');}else{touch(root,'dist/index.html');touch(root,'.studio/agent-runtimes/manifest.json');}},launch:async value=>{calls.push('launch');const child=new EventEmitter();children.push({child,value});return child;},...extra};return {options,calls,logs,children};}
async function stop(value){value.child.emit('exit',0);value.release();}

test('5ebcf81b: source launch supplies discovered Windows proxy settings to build and desktop',t=>checkGenerated(async ({integer,index})=>{
 const root=fixture(t),seen=[],h=harness(root),execute=h.options.run;
 const port=integer(3000,16000),server='fixture-'+index+'.invalid:'+port;
 h.options.prepareNetwork=({env,report})=>networkProxy({env,report,platform:'win32',readSystem:()=>({enabled:true,server,bypass:''})});
 h.options.run=async(args,options)=>{seen.push(options.env);return execute(args,options);};
 const result=await startSource(h.options);
 try{
  seen.push(h.children[0].value.env);
  assert.equal(seen.length,3);
  for(const env of seen){
   assert.equal(env.HTTPS_PROXY,'http://'+server);
   assert.equal(env.https_proxy,env.HTTPS_PROXY);
   assert.equal(env.ELECTRON_GET_USE_PROXY,'1');
  }
 }finally{await stop(result);}
}));

test('first source start prepares pinned deps/build then launches current version with existing profile',async t=>{const root=fixture(t),h=harness(root),result=await startSource(h.options);assert.deepEqual(h.calls,['preflight','install --frozen-lockfile','run build','launch']);assert.ok(h.logs.some(line=>line.includes('9.8.7')));assert.equal(h.children[0].value.env.STUDIO_PROFILE_DIR,path.join(root,'.config'));assert.equal(h.children[0].value.env.STUDIO_DEV_URL,'');assert.deepEqual(h.children[0].value.args,[]);await stop(result);});
test('second start reuses dependencies/build and same profile data',async t=>{const root=fixture(t),h=harness(root);await stop(await startSource(h.options));touch(root,'.config/settings.json','keep');h.calls.length=0;await stop(await startSource(h.options));assert.deepEqual(h.calls,['preflight','launch']);assert.equal(fs.readFileSync(path.join(root,'.config/settings.json'),'utf8'),'keep');});
test('declining modified source cancels before preparation and desktop launch',async t=>{
 const root=fixture(t),h=harness(root,{compareRelease:()=>({matches:false,reason:'fixture difference'}),
  confirmDevelopment:async reason=>{assert.equal(reason,'fixture difference');return false;}});
 assert.deepEqual(await startSource(h.options),{cancelled:true});
 assert.deepEqual(h.calls,['preflight']);
 assert.equal(fs.existsSync(path.join(root,'.studio')),false);
});
test('source comparison checks working-tree bytes and new files against the release tag',t=>{
 const root=fixture(t);
 const git=(...args)=>{
  const result=spawnSync('git',['-C',root,...args],{encoding:'utf8',windowsHide:true});
  assert.equal(result.status,0,result.stderr);
 };
 git('init','-q');
 git('add','.');
 git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Release fixture');
 git('tag','v9.8.7');
 assert.deepEqual(comparePublishedSource(root,'9.8.7'),{matches:true});
 touch(root,'.config/settings.json');
 assert.equal(comparePublishedSource(root,'9.8.7').matches,true);
 const entry='frontend/main.tsx';
 git('update-index','--assume-unchanged',entry);
 touch(root,entry,'modified');
 assert.equal(comparePublishedSource(root,'9.8.7').matches,false);
 touch(root,entry,'original');
 touch(root,'frontend/new.ts');
 assert.equal(comparePublishedSource(root,'9.8.7').matches,false);
 assert.equal(comparePublishedSource(root,'9.8.8').matches,false);
});
test('approving modified source rebuilds on each launch and labels only the Dev process',async t=>{
 const root=fixture(t),h=harness(root);
 await stop(await startSource(h.options));
 h.options.compareRelease=()=>({matches:false,reason:'fixture difference'});
 h.options.confirmDevelopment=async()=>true;
 h.calls.length=0;
 let run=await startSource(h.options);
 assert.deepEqual(h.children.at(-1).value.args,['--aimatterlab-source-dev']);
 assert.deepEqual(h.calls,['preflight','run build','launch']);
 await assert.rejects(startSource(h.options),/请先退出/);
 await stop(run);
 h.calls.length=0;
 run=await startSource(h.options);
 assert.deepEqual(h.calls,['preflight','run build','launch']);
 await stop(run);
});
test('a warm source launch cannot mark an edit observed during its scan as built',async t=>{
 const paths=['frontend/main.tsx','desktop/entry.mjs','backend/main/new.mjs','agent/providers/main.mjs',
  'contracts/schema.json','scripts/command.mjs','installation/readme.md','index.html',
  'developer/skills/studio-tool-integration/references/tool-package.mjs',
  'developer/skills/studio-tool-integration/references/tool-package.schema.json',
  'developer/skills/studio-tool-integration/references/aimlab-tools.mjs'];
 for(const [index,file] of paths.entries()){
  const root=fixture(t),h=harness(root),input=path.join(root,file),state=path.join(root,'.studio','source-entry','state.json');
  touch(root,file,'built version '+index);await stop(await startSource(h.options));
  const original=fs.readFileSync,built=original(state,'utf8');let reads=0;
  const hook=t.mock.method(fs,'readFileSync',(path,...options)=>{
   const bytes=original(path,...options);
   if(path===input&&++reads===1)fs.writeFileSync(input,'unbuilt version '+index);
   return bytes;
  });
  h.calls.length=0;
  try{await stop(await startSource(h.options));}finally{hook.mock.restore();}
  assert.deepEqual(h.calls,['preflight','launch']);
  assert.equal(fs.readFileSync(state,'utf8'),built,'a warm launch must preserve the successful build stamp');
  assert.equal(reads,1);
  h.calls.length=0;await stop(await startSource(h.options));
  assert.deepEqual(h.calls,['preflight','run build','launch']);
 }
});
test('source change rebuilds without installing and lockfile change installs and rebuilds',async t=>{const root=fixture(t),h=harness(root);await stop(await startSource(h.options));touch(root,'frontend/main.tsx','changed');h.calls.length=0;await stop(await startSource(h.options));assert.deepEqual(h.calls,['preflight','run build','launch']);touch(root,'pnpm-lock.yaml','lockfileVersion: 9\n# changed');h.calls.length=0;await stop(await startSource(h.options));assert.deepEqual(h.calls,['preflight','install --frozen-lockfile','run build','launch']);});
test('dependency build policy changes invalidate dependency preparation',async t=>{const root=fixture(t),h=harness(root);await stop(await startSource(h.options));touch(root,'pnpm-workspace.yaml','allowBuilds: {}');h.calls.length=0;await stop(await startSource(h.options));assert.ok(h.calls.includes('install --frozen-lockfile'));});
test('failed install/build never launches, never marks new inputs successful, and releases lock',async t=>{for(const failed of ['install','run']){const root=fixture(t),h=harness(root),good=h.options.run;h.options.run=async args=>{if(args[0]===failed)throw Error('fixture failure');return good(args);};await assert.rejects(startSource(h.options),/fixture failure/);assert.ok(!h.calls.includes('launch'));assert.ok(!fs.existsSync(path.join(root,'.studio/source-entry/state.json')));assert.ok(!fs.existsSync(path.join(root,'.studio/source-entry/launch.lock')));}});
test('preflight rejects before creating runtime/cache files or performing preparation',async t=>{const root=fixture(t),h=harness(root,{preflight:()=>{throw Error('restricted');}});await assert.rejects(startSource(h.options),/restricted/);assert.deepEqual(h.calls,[]);assert.ok(!fs.existsSync(path.join(root,'.studio')));});
test('explicit CLI or environment profile remains one path with shell characters preserved as data',t=>{const root=fixture(t),special=path.join(root,'profile & safe');assert.equal(sourceOptions(['--profile',special],root,{}).profile,special);assert.equal(sourceOptions([],root,{STUDIO_PROFILE_DIR:special}).profile,special);assert.throws(()=>sourceOptions(['--unknown'],root,{}),/Usage/);});
test('while original launcher runs, duplicate reuses desktop without rebuilding even if source changed',async t=>{const root=fixture(t),h=harness(root),first=await startSource(h.options);touch(root,'frontend/main.tsx','later');h.calls.length=0;const next=await startSource(h.options);assert.equal(next.reused,true);assert.deepEqual(h.calls,['preflight','launch']);next.child.emit('exit',0);assert.ok(fs.existsSync(path.join(root,'.studio/source-entry/launch.lock')));await stop(first);});
test('running checkout refuses a different profile without a second desktop',async t=>{const root=fixture(t),h=harness(root),first=await startSource(h.options);h.calls.length=0;await assert.rejects(startSource({...h.options,args:['--profile',path.join(root,'other')]}),/another profile/);assert.deepEqual(h.calls,['preflight']);await stop(first);});
test('dead launcher lock is reclaimed and failed desktop releases current lock',async t=>{const root=fixture(t);touch(root,'.studio/source-entry/launch.lock',JSON.stringify({pid:12345,phase:'preparing'}));const h=harness(root,{isAlive:()=>false,launch:async()=>{throw Error('desktop failed');}});await assert.rejects(startSource(h.options),/desktop failed/);assert.ok(!fs.existsSync(path.join(root,'.studio/source-entry/launch.lock')));});
test('missing generated/runtime artifacts trigger repair and final generated contracts are fingerprinted',async t=>{const root=fixture(t),h=harness(root),run=h.options.run;h.options.run=async args=>{await run(args);if(args[0]==='run')touch(root,'contracts/generated.mjs','generated');};await stop(await startSource(h.options));h.calls.length=0;await stop(await startSource(h.options));assert.deepEqual(h.calls,['preflight','launch']);fs.unlinkSync(path.join(root,'.studio/agent-runtimes/manifest.json'));h.calls.length=0;await stop(await startSource(h.options));assert.ok(h.calls.includes('run build'));});
test('ignored profile/cache changes do not invalidate source or dependency fingerprints',t=>{const root=fixture(t),source=sourceFingerprint(root),deps=dependencyFingerprint(root);touch(root,'.config/user.json','private');touch(root,'.studio/cache','runtime');assert.equal(sourceFingerprint(root),source);assert.equal(dependencyFingerprint(root),deps);});

test('a failed repair invalidates old successful cache even if partial build recreates missing artifact',async t=>{const root=fixture(t),h=harness(root);await stop(await startSource(h.options));fs.unlinkSync(path.join(root,'dist/index.html'));const good=h.options.run;h.options.run=async args=>{await good(args);if(args[0]==='run')throw Error('late staging failure');};await assert.rejects(startSource(h.options),/late staging failure/);assert.ok(!fs.existsSync(path.join(root,'.studio/source-entry/state.json')));h.options.run=good;h.calls.length=0;await stop(await startSource(h.options));assert.ok(h.calls.includes('run build'));});
test('missing Electron binary after install provisions the pinned runtime before build',async t=>{const root=fixture(t),h=harness(root),run=h.options.run;h.options.run=async args=>{await run(args);if(args[0]==='install')fs.unlinkSync(path.join(root,'node_modules/electron/dist/'+(process.platform==='win32'?'electron.exe':'electron')));};h.options.installElectron=async()=>{h.calls.push('electron installer');touch(root,'node_modules/electron/dist/'+(process.platform==='win32'?'electron.exe':'electron'));};await stop(await startSource(h.options));assert.deepEqual(h.calls,['preflight','install --frozen-lockfile','electron installer','run build','launch']);});
test('runtime provisioning failure cannot launch an incomplete desktop',async t=>{const root=fixture(t),h=harness(root,{run:async()=>{},installElectron:async()=>{}});await assert.rejects(startSource(h.options),/Electron runtime is missing/);assert.ok(!h.calls.includes('launch'));assert.ok(!fs.existsSync(path.join(root,'.studio/source-entry/state.json')));});
import {spawn,spawnSync} from 'node:child_process';
test('Windows double-click wrapper sets checkout cwd and preserves a quoted profile argument', {skip:process.platform!=='win32'},t=>{const root=fixture(t);fs.copyFileSync(new URL('../../Launch-AIMatterLab.cmd',import.meta.url),path.join(root,'Launch-AIMatterLab.cmd'));touch(root,'scripts/source-start.mjs',"import fs from 'node:fs';fs.writeFileSync('receipt.json',JSON.stringify({cwd:process.cwd(),args:process.argv.slice(2)}));");const result=spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32/cmd.exe'),['/d','/s','/c','Launch-AIMatterLab.cmd --profile "profile & safe"'],{cwd:root,encoding:'utf8',windowsHide:true,windowsVerbatimArguments:true,timeout:10000});assert.equal(result.status,0,result.stderr);const receipt=JSON.parse(fs.readFileSync(path.join(root,'receipt.json'),'utf8'));assert.equal(receipt.cwd,root);assert.deepEqual(receipt.args,['--profile','profile & safe']);});

test('Windows double-click wrapper reports ordinary and native crash exits instead of disappearing', {skip:process.platform!=='win32'},t=>{
 const root=fixture(t);fs.copyFileSync(new URL('../../Launch-AIMatterLab.cmd',import.meta.url),path.join(root,'Launch-AIMatterLab.cmd'));
 for(const code of [1,7,0x80000003]){
  touch(root,'scripts/source-start.mjs',`process.exitCode=${code};`);
  const result=spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32/cmd.exe'),['/d','/s','/c','Launch-AIMatterLab.cmd'],{cwd:root,input:'\r\n',encoding:'utf8',windowsHide:true,windowsVerbatimArguments:true,timeout:10000});
  assert.equal(result.error,undefined);assert.equal(result.status,code,result.stdout+'\n'+result.stderr);
  assert.match(result.stdout,/AIMatterLab could not start/);assert.ok(result.stdout.includes(String(code|0)),result.stdout);
 }
});

test('version and descriptive metadata updates rebuild source without reinstalling dependencies',async t=>{
 const root=fixture(t),h=harness(root);await stop(await startSource(h.options));
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
 Object.assign(manifest,{version:'9.8.8',description:'New release',productName:'New display name'});
 touch(root,'package.json',JSON.stringify(manifest));h.calls.length=0;
 await stop(await startSource(h.options));assert.deepEqual(h.calls,['preflight','run build','launch']);
});
test('dependency declarations, installation hooks and package manager settings invalidate dependency preparation',t=>{
 const root=fixture(t),original=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')),before=dependencyFingerprint(root);
 for(const field of [{dependencies:{react:'next'}},{devDependencies:{vite:'next'}},{scripts:{postinstall:'node setup.mjs'}},{pnpm:{overrides:{react:'next'}}},{overrides:{react:'next'}},{packageManager:'pnpm@11.0.0'}]){
  touch(root,'package.json',JSON.stringify({...original,...field}));assert.notEqual(dependencyFingerprint(root),before,JSON.stringify(field));
 }
 touch(root,'package.json',JSON.stringify({...original,scripts:{build:'different build',source:'different launch'}}));assert.equal(dependencyFingerprint(root),before);
 touch(root,'package.json',JSON.stringify({version:original.version,name:original.name},null,4));assert.equal(dependencyFingerprint(root),before);
});
function childResult(code,args=[]){return new Promise((resolve,reject)=>{const child=spawn(process.execPath,['--input-type=module','-e',code,...args],{windowsHide:true,stdio:['ignore','pipe','pipe']});let output='',error='';child.stdout.on('data',value=>output+=value);child.stderr.on('data',value=>error+=value);child.once('error',reject);child.once('exit',exitCode=>resolve({exitCode,output,error}));});}
test('real competing Node processes publish exactly one complete lock owner',async t=>{
 const root=fixture(t),file=path.join(root,'launch.lock'),module=new URL('../../scripts/source-start.mjs',import.meta.url).href;
 const code=`import {publishSourceOwner} from ${JSON.stringify(module)};try{publishSourceOwner(process.argv[1],{pid:process.pid,phase:'preparing',profile:'fixture'});console.log(process.pid)}catch(error){if(error.code==='EEXIST')process.exit(3);throw error;}`;
 const outcomes=await Promise.all(Array.from({length:8},()=>childResult(code,[file])));
 assert.equal(outcomes.filter(value=>value.exitCode===0).length,1);assert.equal(outcomes.filter(value=>value.exitCode===3).length,7);
 const owner=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(owner.phase,'preparing');assert.equal(owner.pid,Number(outcomes.find(value=>value.exitCode===0).output.trim()));
});
test('process crash before atomic publication leaves no visible lock and next source launcher proceeds',async t=>{
 const root=fixture(t),file=path.join(root,'.studio/source-entry/launch.lock'),module=new URL('../../scripts/source-start.mjs',import.meta.url).href;
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const code=`import fs from 'node:fs';import {publishSourceOwner} from ${JSON.stringify(module)};fs.linkSync=()=>process.exit(17);publishSourceOwner(process.argv[1],{pid:process.pid,phase:'preparing',profile:'fixture'});`;
 const outcome=await childResult(code,[file]);assert.equal(outcome.exitCode,17,outcome.error);assert.equal(fs.existsSync(file),false);
 const h=harness(root);await stop(await startSource(h.options));assert.ok(h.calls.includes('launch'));
});
test('real source launcher processes serialize preparation and reuse the live owner',async t=>{
 const root=fixture(t),module=new URL('../../scripts/source-start.mjs',import.meta.url).href;
 const code=`import fs from 'node:fs';import path from 'node:path';import {EventEmitter} from 'node:events';import {startSource} from ${JSON.stringify(module)};const root=process.argv[1];function touch(file){const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,'fixture');}const result=await startSource({root,args:[],env:{},compareRelease:()=>({matches:true}),preflight:()=>{},writeLog:()=>{},run:async args=>{fs.appendFileSync(path.join(root,'operations'),args[0]+'\\n');await new Promise(resolve=>setTimeout(resolve,100));if(args[0]==='install'){touch('node_modules/electron/dist/'+(process.platform==='win32'?'electron.exe':'electron'));touch('node_modules/vite/bin/vite.js');}else{touch('dist/index.html');touch('.studio/agent-runtimes/manifest.json');}},launch:async()=>{const child=new EventEmitter();setTimeout(()=>child.emit('exit',0),600);return child;}});console.log(JSON.stringify({reused:!!result.reused}));`;
 const outcomes=await Promise.all([childResult(code,[root]),childResult(code,[root])]);
 for(const outcome of outcomes)assert.equal(outcome.exitCode,0,outcome.error);
 assert.deepEqual(outcomes.map(value=>JSON.parse(value.output).reused).sort(),[false,true]);
 assert.equal(fs.readFileSync(path.join(root,'operations'),'utf8'),'install\nrun\n');
 assert.equal(fs.existsSync(path.join(root,'.studio/source-entry/launch.lock')),false);
});

test('discovered proxy reaches dependency install, explicit Electron repair, build and desktop',async t=>{
 const root=fixture(t),seen=[],h=harness(root),run=h.options.run;
 h.options.prepareNetwork=({env})=>({env:{...env,HTTPS_PROXY:'http://fixture.invalid:9876',ELECTRON_GET_USE_PROXY:'1',NODE_USE_ENV_PROXY:'1',NO_PROXY:'localhost,127.0.0.1,::1'}});
 h.options.run=async(args,options)=>{seen.push(options.env);await run(args,options);if(args[0]==='install')fs.unlinkSync(path.join(root,'node_modules/electron/dist/'+(process.platform==='win32'?'electron.exe':'electron')));};
 h.options.installElectron=async options=>{seen.push(options.env);touch(root,'node_modules/electron/dist/'+(process.platform==='win32'?'electron.exe':'electron'));};
 const result=await startSource(h.options);seen.push(h.children[0].value.env);assert.equal(seen.length,4);for(const env of seen){assert.equal(env.HTTPS_PROXY,'http://fixture.invalid:9876');assert.equal(env.ELECTRON_GET_USE_PROXY,'1');assert.equal(env.NODE_USE_ENV_PROXY,'1');assert.match(env.NO_PROXY,/127.0.0.1/);}await stop(result);
});
