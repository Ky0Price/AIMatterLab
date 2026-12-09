import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {gzipSync} from 'node:zlib';
import {desktopNoticeSigningPayload,maxReleaseManifest,workerNoticeSigningPayload,readSignedRelease,signingPayload,setupName,newerRelease} from '../../desktop/platform/update-release.mjs';
import {createWorkspaceUpdater} from '../../desktop/platform/workspace-updater.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const hash = bytes => createHash('sha512').update(bytes).digest('base64');
const signed = info => Buffer.from(JSON.stringify({...info,signature:sign('sha256',signingPayload(info),privateKey).toString('base64')}));
function blockmap(chunks) {
  return gzipSync(JSON.stringify({version:'2',files:[{name:'file',offset:0,sizes:chunks.map(c=>c.length),
    checksums:chunks.map(c=>createHash('sha256').update(c).digest().subarray(0,18).toString('base64'))}]}));
}
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'aimatterlab-updates-'));
  t.after(()=>fs.rm(root,{force:true,recursive:true}));
  const workspace={directory:root,cache:path.join(root,'user-cache')}, cache=path.join(workspace.cache,'updates');
  await fs.mkdir(cache,{recursive:true});
  const old=['base','old','tail'].map(c=>Buffer.from(c)), next=[old[2],Buffer.from('new'),old[0]];
  const bytes=Buffer.concat(next), oldMap=blockmap(old), newMap=blockmap(next), url=setupName('0.1.8');
  const info={version:'0.1.8',files:[{url,size:bytes.length,sha512:hash(bytes)}],path:url,sha512:hash(bytes),blockMap:{size:newMap.length,sha512:hash(newMap)}};
  await fs.writeFile(path.join(cache,'installer.exe'),Buffer.concat(old));
  const api={manifest:signed(info),badRange:false,offline:false,requests:[],states:[],installs:[],quits:0};
  async function fetchApi(url,{headers}) {
    api.requests.push({url,range:headers.Range});
    const custom=api.response?.(new URL(url),headers);
    if(custom)return custom;
    if(api.offline)throw Error('offline');
    if(url.endsWith('latest.yml'))return new Response(api.manifest);
    if(url.endsWith('.blockmap'))return new Response(url.includes('/v0.1.7/')?oldMap:newMap);
    if(!headers.Range||api.badRange)return new Response(bytes);
    const [,a,b]=headers.Range.match(/^bytes=(\d+)-(\d+)$/), start=Number(a),end=Number(b);
    return new Response(bytes.subarray(start,end+1),{status:206,headers:{'Content-Range':`bytes ${start}-${end}/${bytes.length}`}});
  }
  function client(overrides={}) {
    return createWorkspaceUpdater({workspace,currentVersion:'0.1.7',fetchApi,decodeManifest:data=>readSignedRelease(data,publicKey),
      publish:s=>api.states.push(s),install:(...args)=>api.installs.push(args),quit:()=>api.quits++,...overrides});
  }
  return {api,client,cache,bytes,workspace,info,oldMap};
}

test('a signed stable release reconstructs from just the changed range, survives an offline restart and installs in the originating workspace',async t=>{
  const {api,client,cache,bytes,workspace}=await fixture(t), updater=client();
  const available=await updater.check();
  assert.equal(available.mode,'delta');assert.equal(available.bytes,3);
  const [a,b]=await Promise.all([updater.download(),updater.download()]);
  assert.equal(a.phase,'ready');assert.equal(b.phase,'ready');
  assert.deepEqual(await fs.readFile(path.join(cache,'pending.exe')),bytes);
  assert.deepEqual(api.requests.filter(v=>v.url.endsWith('.exe')).map(v=>v.range),['bytes=4-6']);
  assert.equal(api.quits,0);
  api.offline=true;
  const restarted=client();assert.equal((await restarted.check()).phase,'ready');
  await Promise.all([restarted.apply(),restarted.apply()]);
  assert.deepEqual(api.installs,[[path.join(cache,'pending.exe'),workspace.directory]]);assert.equal(api.quits,1);
});

const impact=(introducedIn,text)=>({id:text.toLowerCase(),introducedIn,zh:text,en:text});
function withNotices(info,desktopCompatibility){
 const envelope={...info,desktopCompatibility};
 return signed({...envelope,desktopCompatibilitySignature:sign('sha256',desktopNoticeSigningPayload(envelope),privateKey).toString('base64')});
}

function releaseAtLimit(info) {
  const entries=Array.from({length:16},(_,i)=>({id:`notice-${i}`,introducedIn:info.version,zh:'x'.repeat(512),en:'x'.repeat(512)}));
  let remaining=maxReleaseManifest-withNotices(info,entries).length;
  for(const entry of entries) {
    const count=Math.min(512,Math.floor(remaining/2));
    remaining-=count*2;
    const odd=count<512 && remaining===1 ? 1 : 0;
    entry.zh='中'.repeat(count)+'é'.repeat(odd)+entry.zh.slice(count+odd);
    remaining-=odd;
  }
  const encoded=withNotices(info,entries);
  assert.equal(encoded.length,maxReleaseManifest);
  return encoded;
}

const legacyCache=(release,installerReceipt={size:1,mtimeMs:0})=>Buffer.from(JSON.stringify({
  ...JSON.parse(release),installerReceipt
}));

test('an exactly 32 KiB signed release keeps its original bytes and restores offline',async t=>{
  const {api,client,cache,info}=await fixture(t);
  api.manifest=releaseAtLimit(info);
  const updater=client();
  const offered=await updater.check();
  assert.equal(offered.phase,'available');
  assert.equal(offered.desktopCompatibility.length,16);
  assert.equal((await updater.download()).phase,'ready');
  assert.deepEqual(await fs.readFile(path.join(cache,'pending.json')),api.manifest);
  api.offline=true;
  const requests=api.requests.length, saved=await client().check();
  assert.equal(saved.phase,'ready');
  assert.deepEqual(saved.desktopCompatibility,offered.desktopCompatibility);
  assert.equal(api.requests.length,requests);
});

test('the network size limit rejects even a valid release followed by one extra byte',async t=>{
  const {api,client,info}=await fixture(t);
  api.manifest=Buffer.concat([releaseAtLimit(info),Buffer.from('\n')]);
  assert.equal((await client().check()).phase,'error');
  assert.ok(api.requests.every(({url})=>url.endsWith('latest.yml')));
});

test('legacy receipt space is bounded and does not bypass the manifest signature or installer digest',async t=>{
  const {api,client,cache,bytes,info}=await fixture(t);
  const release=releaseAtLimit(info), legacy=legacyCache(release);
  const pending=path.join(cache,'pending.exe'), manifest=path.join(cache,'pending.json');
  assert.ok(legacy.length>maxReleaseManifest);
  api.offline=true;
  await fs.writeFile(pending,bytes);
  await fs.writeFile(manifest,legacy);
  assert.equal((await client().check()).phase,'ready','ignore misleading receipt stat fields');
  assert.equal(api.requests.length,0);

  const oversized=Buffer.concat([release,Buffer.from('\n')]);
  const stillOversized=legacyCache(Buffer.from(JSON.stringify({...JSON.parse(release),extra:1})));
  const tampered=JSON.parse(release);
  tampered.desktopCompatibility[0].zh='y'+tampered.desktopCompatibility[0].zh.slice(1);
  const invalidSignature=legacyCache(Buffer.from(JSON.stringify(tampered)));
  const oversizedReceipt=legacyCache(release,{size:1,mtimeMs:0,padding:'!'.repeat(256)});
  for(const [label,cached,installer] of [
    ['raw manifest one byte over the limit',oversized,bytes],
    ['legacy manifest too large even without the receipt',stillOversized,bytes],
    ['invalid signature',invalidSignature,bytes],
    ['oversized receipt',oversizedReceipt,bytes],
    ['installer digest mismatch',legacy,Buffer.alloc(bytes.length)]
  ]) {
    await fs.writeFile(pending,installer);
    await fs.writeFile(manifest,cached);
    assert.notEqual((await client().check()).phase,'ready',label);
    for(const file of [pending,manifest]) await assert.rejects(fs.stat(file),{code:'ENOENT'});
  }
  assert.equal(api.installs.length,0);
});

test('network and verified installer cache show only newly crossed notices; handoff is explicitly reviewed',async t=>{
 const {api,client,cache,workspace,info}=await fixture(t);
 api.manifest=withNotices(info,[impact('0.1.6','Old'),impact('0.1.7','Current'),impact('0.1.8','New')]);
 const updater=client(), expected=[{zh:'New',en:'New'}];
 assert.deepEqual((await updater.check()).desktopCompatibility,expected);
 assert.equal((await updater.download()).phase,'ready');
 api.offline=true;
 const restart=client();assert.deepEqual((await restart.check()).desktopCompatibility,expected);
 assert.equal((await restart.apply()).phase,'installing');
 assert.deepEqual(api.installs,[[path.join(cache,'pending.exe'),workspace.directory,{desktopImpactReviewed:info.version}]]);
 api.offline=false;
 assert.equal((await client({currentVersion:'0.1.8'}).check()).desktopCompatibility,undefined);
});

test('legacy signed text without introduction version never becomes an update prompt',async t=>{
 const {api,client,info}=await fixture(t);
 const legacy={...info,workerCompatibility:'A historic disruption without an explicit desktop version.'};
 api.manifest=signed({...legacy,workerCompatibilitySignature:sign('sha256',workerNoticeSigningPayload(legacy),privateKey).toString('base64')});
 const updater=client();assert.deepEqual((await updater.check()).desktopCompatibility,[]);
 assert.equal((await updater.download()).phase,'ready');
 api.offline=true;assert.deepEqual((await client().check()).desktopCompatibility,[]);
});

test('layered staging restores only crossed notices and requires no NSIS handoff',async t=>{
 const {api,client,info}=await fixture(t);
 const encoded=withNotices(info,[impact('0.1.6','Old'),impact('0.1.8','New')]);
 const saved={...readSignedRelease(encoded,publicKey),appPayload:{size:12}};
 let launchCount=0;
 const layered={restore:async()=>saved,installerVersion:async()=>'0.1.6',launch:async()=>{launchCount++;}};
 const restored=client({layered});const state=await restored.check();
 assert.equal(state.mode,'app');assert.deepEqual(state.desktopCompatibility,[{zh:'New',en:'New'}]);
 assert.equal((await restored.apply()).phase,'installing');
 assert.equal(launchCount,1);assert.equal(api.installs.length,0);assert.equal(api.requests.length,0);
});

test('a full download records its verified file and detects same-size edits even after mtime is restored',async t=>{
  const {api,client,cache,bytes}=await fixture(t);
  await fs.unlink(path.join(cache,'installer.exe'));
  const updater=client(), pending=path.join(cache,'pending.exe');
  assert.equal((await updater.check()).mode,'full');
  assert.equal((await updater.download()).phase,'ready');
  const original=await fs.stat(pending);
  assert.deepEqual(await fs.readFile(path.join(cache,'pending.json')),api.manifest);

  await delay(20);
  await fs.writeFile(pending,Buffer.alloc(bytes.length));
  await fs.utimes(pending,original.atimeMs/1000,original.mtimeMs/1000);
  assert.equal((await updater.apply()).reason,'retry');
  assert.equal(api.installs.length,0);

  api.offline=true;
  assert.notEqual((await client().check()).phase,'ready');
  await assert.rejects(fs.stat(pending),{code:'ENOENT'});
});

test('startup promotes the installer that just completed the desktop handoff without copying it',async t=>{
  const {api,client,cache,bytes,info}=await fixture(t);
  const pending=path.join(cache,'pending.exe'), base=path.join(cache,'installer.exe');
  const marker=path.join(cache,'promote-installer-0.1.8.ready');
  await fs.writeFile(pending,bytes);
  await fs.writeFile(path.join(cache,'pending.json'),legacyCache(releaseAtLimit(info)));
  await fs.writeFile(marker,'');
  const source=await fs.stat(pending);
  api.offline=true;
  const updater=client({currentVersion:'0.1.8'});
  await updater.check();
  assert.equal((await fs.stat(base)).ino,source.ino);
  assert.deepEqual(await fs.readFile(base),bytes);
  for (const file of [pending,marker,path.join(cache,'pending.json')]) await assert.rejects(fs.stat(file),{code:'ENOENT'});
  assert.equal(api.installs.length,0);
});

test('one action downloads and stages the compatible app layer before handing off without fetching an installer',async t=>{
  const {api,client,info,cache}=await fixture(t);
  const data=Buffer.from('application layer'), appPayload={url:'AIMatterLab-0.1.8-win-x64-app.gz',size:data.length,sha512:hash(data)};
  api.response=url=>url.pathname.endsWith('/'+appPayload.url)?new Response(data):null;
  let staged=false;
  const updater=client({layered:{
    restore:async()=>null,
    installerVersion:async()=>'0.1.7',
    candidate:async release=>release.version===info.version?appPayload:null,
    stage:async (release,response,progress)=>{
      assert.equal(release.version,info.version);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()),data);
      progress(data.length);
      staged=true;
    },
    launch:async()=>{assert.equal(staged,true);assert.equal(api.quits,0);}
  }});
  const available=await updater.check();
  assert.equal(available.mode,'app');
  assert.equal(available.fullBytes,data.length);
  assert.equal((await updater.update()).phase,'installing');
  assert.equal(api.quits,1);
  assert.equal(api.installs.length,0);
  assert.deepEqual(api.requests.map(request=>new URL(request.url).pathname.split('/').at(-1)),['latest.yml',appPayload.url]);
  await assert.rejects(fs.stat(path.join(cache,'pending.exe')),{code:'ENOENT'});
});

test('an app handoff failure retries with the original NSIS baseline after a previous app update',async t=>{
  const {api,client,info,oldMap,bytes,cache}=await fixture(t);
  const appPayload={url:'AIMatterLab-0.1.8-win-x64-app.gz',size:3,sha512:hash('app')};
  api.response=url=>{
    if (url.pathname.includes('/v0.1.6/') && url.pathname.endsWith('.blockmap')) return new Response(oldMap);
    if (url.pathname.endsWith('/'+appPayload.url)) return new Response('app');
  };
  const updater=client({layered:{
    restore:async()=>({...info,appPayload}),
    installerVersion:async()=>'0.1.6',
    launch:async()=>{throw Error('Windows locked the application layer');}
  }});
  assert.equal((await updater.check()).mode,'app');
  assert.equal((await updater.update()).phase,'installing');
  assert.equal(api.quits,1);
  assert.ok(api.requests.some(request=>request.url.includes('/v0.1.6/') && request.url.endsWith('.blockmap')));
  assert.ok(api.states.some(state=>state.reason==='app' && state.mode==='delta'));
  assert.deepEqual(await fs.readFile(path.join(cache,'pending.exe')),bytes);
  assert.equal(api.installs.length,1);
});

test('GitHub is checked first; a single user action downloads, verifies and starts exactly one installer',async t=>{
  const {api,client,bytes}=await fixture(t),updater=client();
  assert.equal((await updater.check()).source,'github');
  assert.ok(api.requests.every(({url})=>new URL(url).host==='github.com'));
  assert.equal(api.installs.length,0);
  const [first,second]=await Promise.all([updater.update(),updater.update()]);
  assert.equal(first.phase,'installing');assert.equal(second.phase,'installing');
  assert.equal(api.quits,1);assert.equal(api.installs.length,1);
  const verified=api.states.find(s=>s.phase==='verifying');
  assert.equal(verified.received,3);assert.equal(verified.assembled,bytes.length);
  assert.ok(verified.automatic);
});

test('b66d60d1: release discovery accepts the signed primary feed before consulting the mirror',async t=>{
 const {api,client,info}=await fixture(t);
 await checkGenerated(async ({integer,pick})=>{
  const primaryVersion='0.1.'+integer(18,70),mirrorVersion='0.1.'+integer(71,150),missing=pick([false,true]);
  function release(version){
   const url=setupName(version);
   return signed({...info,version,path:url,files:[{...info.files[0],url}]});
  }
  api.requests.length=0;
  api.response=url=>{
   if(!url.pathname.includes('latest.yml'))return null;
   if(url.hostname==='github.com')return missing?new Response(null,{status:503}):new Response(release(primaryVersion));
   return new Response(release(mirrorVersion));
  };
  const state=await client().check();
  assert.equal(state.source,missing?'nju':'github');
  assert.equal(state.version,missing?mirrorVersion:primaryVersion);
  assert.deepEqual([...new Set(api.requests.map(({url})=>new URL(url).hostname))],missing?['github.com','git.nju.edu.cn']:['github.com']);
  assert.deepEqual(api.installs,[]);
 });
});

test('an unavailable GitHub feed or installer can use the NJU mirror',async t=>{
  for(const fail of ['latest.yml','.exe']) {
    const {api,client}=await fixture(t),updater=client();
    api.response=url=>url.hostname==='github.com'&&url.pathname.endsWith(fail)?new Response(null,{status:503}):null;
    const state=await updater.check();
    assert.equal(state.source,fail==='latest.yml'?'nju':'github');
    assert.equal((await updater.update()).source,'nju');
    assert.equal(api.installs.length,1);assert.equal(api.quits,1);
  }
});

test('one-click updates retry a failed delta once as a full package and stop on a bad hash',async t=>{
  for (const corrupt of [false,true]) {
    const {api,client,bytes}=await fixture(t),updater=client();
    await updater.check();api.badRange=true;
    if(corrupt)api.response=(url,headers)=>!headers.Range&&url.pathname.endsWith('.exe')?new Response(Buffer.alloc(bytes.length)):null;
    const end=await updater.update();
    assert.equal(end.phase,corrupt?'available':'installing');
    assert.equal(api.installs.length,corrupt?0:1);assert.equal(api.quits,corrupt?0:1);
    assert.equal(api.requests.filter(r=>r.url.endsWith('.exe')&&!r.range).length,1);
    assert.ok(api.states.some(s=>s.phase==='downloading'&&s.reason==='delta'&&s.mode==='full'));
  }
});

test('two private or unpublished channels never report up-to-date and a valid primary needs no mirror',async t=>{
  const {api,client}=await fixture(t);
  api.response=()=>new Response(null,{status:404});
  const missing=await client().check();
  assert.equal(missing.phase,'unpublished');
  assert.deepEqual(missing.issues.map(i=>i.source),['github','nju']);
  api.response=()=>new Response(null,{status:401});
  assert.equal((await client().check()).phase,'error');
  api.response=url=>url.hostname==='git.nju.edu.cn' ? new Response('<html></html>',{headers:{'content-type':'text/html'}}) : new Response(null,{status:404});
  assert.deepEqual((await client().check()).issues,[{source:'github',status:404},{source:'nju',status:200,webPage:true}]);
  api.response=null;api.requests.length=0;
  assert.equal((await client({currentVersion:'0.1.8'}).check()).phase,'current');
  assert.equal(api.requests.length,1);
});

test('a signed release older than the installation reports its version and offers no downgrade',async t=>{
  const {api,client}=await fixture(t);
  const updater=client({currentVersion:'0.1.18'});
  const state=await updater.check();
  assert.equal(state.phase,'current');
  assert.equal(state.source,'github');
  assert.equal(state.currentVersion,'0.1.18');
  assert.equal(state.version,'0.1.8');
  assert.equal((await updater.update()).phase,'current');
  assert.equal(api.requests.length,1);
  assert.equal(api.installs.length,0);
});

test('a failed installer handoff keeps a verified copy ready for another click, even offline',async t=>{
  const {api,client}=await fixture(t);let attempts=0;
  const updater=client({install:()=>{if(++attempts===1)throw Error('Workspace busy');}});
  await updater.check();assert.equal((await updater.update()).phase,'ready');assert.equal(api.quits,0);
  const requests=api.requests.length;api.offline=true;
  assert.equal((await updater.update()).phase,'installing');assert.equal(api.quits,1);
  assert.equal(api.requests.length,requests);
});

test('failed range explicitly offers the full download, damaged pending data never launches',async t=>{
  const {api,client,cache,bytes}=await fixture(t), updater=client();
  await updater.check();api.badRange=true;
  const fallback=await updater.download();assert.equal(fallback.phase,'available');assert.equal(fallback.reason,'delta');
  assert.equal(api.requests.filter(v=>v.url.endsWith('.exe')&&!v.range).length,0);
  assert.equal((await updater.download()).phase,'ready');
  await fs.writeFile(path.join(cache,'pending.exe'),Buffer.alloc(bytes.length));
  assert.equal((await updater.apply()).phase,'available');assert.equal(api.quits,0);
  assert.equal((await updater.download()).phase,'ready');assert.deepEqual(await fs.readFile(path.join(cache,'pending.exe')),bytes);
});

test('a cleared base offers the full installer and a partial download is removed on startup',async t=>{
  const {api,client,cache}=await fixture(t);
  await fs.unlink(path.join(cache,'installer.exe'));await fs.writeFile(path.join(cache,'download.part'),'interrupted');
  const updater=client();assert.equal((await updater.check()).reason,'base');
  await assert.rejects(fs.stat(path.join(cache,'download.part')),{code:'ENOENT'});
  assert.equal((await updater.download()).phase,'ready');assert.equal(api.requests.filter(v=>v.range).length,0);
});

test('a modified manifest and an unrelated signer are rejected before any binary request',async t=>{
  const {api,client,info}=await fixture(t);
  assert.throws(()=>readSignedRelease(api.manifest),/signature/);
  const changed=JSON.parse(api.manifest);changed.files[0].size++;
  api.manifest=Buffer.from(JSON.stringify(changed));
  assert.equal((await client().check()).phase,'error');assert.equal(api.requests.length,1);
  assert.throws(()=>signingPayload({...info,files:[{...info.files[0],url:'https://example.com/setup.exe'}]}));
  assert.equal(newerRelease('0.1.8','0.1.8-rc.1'),true);assert.equal(newerRelease('0.1.8','0.1.9'),false);
});

test('a same-size damaged base offers the signed full package without replacing the running installation',async t=>{
  const {api,client,cache}=await fixture(t), updater=client();
  await updater.check();
  await fs.writeFile(path.join(cache,'installer.exe'),Buffer.alloc(11));
  const state=await updater.download();assert.equal(state.reason,'delta');assert.equal(state.phase,'available');
  await assert.rejects(fs.stat(path.join(cache,'pending.exe')),{code:'ENOENT'});
  assert.equal(api.installs.length,0);assert.equal((await updater.download()).phase,'ready');
});

test('a linked update directory is rejected before any network request or cleanup',async t=>{
  const {api,client,cache}=await fixture(t), other=cache+'-other';
  await fs.rename(cache,other);await fs.symlink(other,cache,process.platform==='win32'?'junction':'dir');
  await fs.writeFile(path.join(other,'download.part'),'outside');
  assert.equal((await client().check()).phase,'error');assert.equal(api.requests.length,0);
  assert.equal(await fs.readFile(path.join(other,'download.part'),'utf8'),'outside');
});
