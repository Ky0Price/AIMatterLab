import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomUUID,sign,verify} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {gzipSync,gunzipSync} from 'node:zlib';
import {appHelperPath,appOwnershipPath,createAppPayload,formatAppInventory,parseAppInventory,readAppPayload,runtimeMarkerPath} from '../../desktop/platform/app-payload.mjs';
import {beginApplicationUpdate,finishApplicationUpdate,readJournal,stagedPayload,transactionPaths,updatePaths} from '../../desktop/platform/app-update-transaction.mjs';
import {createLayeredWorkspaceUpdate,prepareLayeredStartup} from '../../desktop/platform/layered-update.mjs';
import {appPayloadName,appPayloadSigningPayload,applicableDesktopNotices,desktopNoticeSigningPayload,readSignedRelease,setupName,signingPayload,workerNoticeSigningPayload} from '../../desktop/platform/update-release.mjs';
import {runtimeAbiVersion} from '../../scripts/workspace-installer-files.mjs';
import {installerNoticeSource,readDesktopCompatibility,readPackagedDesktopCompatibility} from '../../scripts/worker-compatibility-notice.mjs';

const {privateKey,publicKey} = generateKeyPairSync('rsa',{modulusLength:2048});
const hash = bytes => createHash('sha512').update(bytes).digest('base64');
const fingerprint = 'a'.repeat(64);
const currentVersion = '0.2.10', version = '0.2.11';
const decodeManifest = data => readSignedRelease(data,publicKey);
const compiled = value => Buffer.from(JSON.stringify(value));
const signature = value => sign('sha256',value,privateKey).toString('base64');

test('the offline worker compatibility notice is publisher-signed and bound to the exact desktop release',()=>{
 const old=release(Buffer.from('fixture'));
 assert.equal(decodeManifest(compiled(old)).workerCompatibility,undefined);
 const info={...old,workerCompatibility:'Worker 0.13.0 requires an explicit migration for exclusive workspace ownership.'};
 info.workerCompatibilitySignature=signature(workerNoticeSigningPayload(info));
 assert.equal(decodeManifest(compiled(info)).workerCompatibility,info.workerCompatibility);
 assert.throws(()=>decodeManifest(compiled({...info,workerCompatibility:'different target'})),/notice signature/);
});

test('desktop compatibility is explicit, localized and signed without a legacy warning',()=>{
 const entries=readDesktopCompatibility('0.3.7');
 assert.deepEqual(entries.map(entry=>entry.introducedIn),['0.3.2','0.3.5','0.3.7']);
 assert.deepEqual(readDesktopCompatibility('0.3.1'),[]);
 assert.deepEqual(readDesktopCompatibility('0.3.4'),entries.slice(0,1));
 assert.deepEqual(readDesktopCompatibility('0.3.6'),entries.slice(0,2));
 const info={...release(Buffer.from('fixture'),fingerprint,'0.3.7'),desktopCompatibility:entries};
 info.desktopCompatibilitySignature=signature(desktopNoticeSigningPayload(info));
 const verified=decodeManifest(compiled(info));
 assert.equal(verified.workerCompatibility,undefined,'older update panels never display an unconditional legacy field');
 assert.equal(verified.appPayload.url,appPayloadName('0.3.7'));
 for(const [current,expected] of [['0.3.1',entries],['0.3.2',entries.slice(1)],['0.3.4',entries.slice(1)],['0.3.5',entries.slice(2)],['0.3.6',entries.slice(2)],['0.3.7-beta.1',entries.slice(2)],['0.3.7',[]],['0.3.8',[]]])
  assert.deepEqual(applicableDesktopNotices(verified,current),expected,current);
 for(const update of [{introducedIn:'0.3.6'},{introducedIn:'0.3.8'},{zh:'different impact'}])
  assert.throws(()=>decodeManifest(compiled({...info,desktopCompatibility:[entries[0],{...entries[1],...update}]})),/compatibility notice/);
 assert.throws(()=>decodeManifest(compiled({...info,desktopCompatibilitySignature:undefined})),/signature/);
 const nsi=installerNoticeSource(entries);
 assert.match(nsi,/LangString DesktopCompatibility0 2052/);assert.match(nsi,/LangString DesktopCompatibility1 1033/);
 for(const {introducedIn} of entries)assert(nsi.includes('"${INSTALLED}" "'+introducedIn+'"'));
 const next={version:'0.3.8',desktopCompatibility:readDesktopCompatibility('0.3.8')};
 assert.deepEqual(applicableDesktopNotices(next,'0.3.7'),[],'a plain later patch has no stale review');
 assert.equal(installerNoticeSource([]),'');
});

test('companion signing requires the exact packaged desktop compatibility bytes',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'aimatterlab-notice-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const registry=path.join(root,'installation','desktop-compatibility.json');
 const file=path.join(root,'.studio','installer',`${version}-desktop-compatibility.nsh`);
 for(const name of [registry,file]) await fs.mkdir(path.dirname(name),{recursive:true});
 const entries=[{id:'fixture',introducedIn:version,zh:'兼容性提示',en:'Compatibility notice'}];
 const writeRegistry=value=>fs.writeFile(registry,JSON.stringify(value));
 const source=installerNoticeSource(entries);
 const bom=Buffer.from([0xef,0xbb,0xbf]);
 const bytes=Buffer.concat([bom,Buffer.from(source)]);
 const read=()=>readPackagedDesktopCompatibility(root,version);
 await writeRegistry(entries);
 assert.throws(read,/Cannot read packaged desktop compatibility notice/);
 await fs.writeFile(file,bytes);
 assert.deepEqual(read(),entries);
 await fs.writeFile(file,source);
 assert.throws(read,/differs from the registry/,'UTF-8 BOM is required');
 await fs.writeFile(file,bytes);
 const future={id:'future',introducedIn:'0.3.0',zh:'未来版本需要迁移',en:'A future release requires migration'};
 await writeRegistry([...entries,future]);
 assert.deepEqual(read(),entries,'a future notice does not change the packaged target or its returned notices');
 await writeRegistry([{...entries[0],zh:'改过的提示'},future]);
 assert.throws(read,/differs from the registry/,'registry text changed after packaging');
 await writeRegistry([]);
 assert.throws(read,/differs from the registry/,'a removed notice must not be signed out either');
 await fs.writeFile(file,bom);
 assert.deepEqual(read(),[]);
});

function release(bytes,runtimeAbiVersion=fingerprint, releaseVersion=version) {
  const url = setupName(releaseVersion), sha512 = hash(Buffer.from('fixture signed NSIS bytes'));
  const info = {version:releaseVersion,files:[{url,size:25,sha512}],path:url,sha512,
    blockMap:{size:8,sha512:hash(Buffer.from('blockmap'))},runtimeAbiVersion,
    appPayload:{url:appPayloadName(releaseVersion),size:bytes.length,sha512:hash(bytes)}};
  info.signature=signature(signingPayload(info));
  info.appPayloadSignature=signature(appPayloadSigningPayload(info));
  return info;
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'aimatterlab-app-update-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const write = async (name,bytes) => {
    const file = path.join(root,name);
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.writeFile(file,bytes);
    return file;
  };
  const read = name => fs.readFile(path.join(root,name),'utf8');
  const newFiles = new Map([['resources/app.asar','new app'],['resources/studio-skills/current.md','new skill'],
    ['resources/app.asar.unpacked/worker/runtime.py','new worker'],
    ['resources/agent-runtimes/dsh/runtime.json','new runtime'],
    ['resources/agent-runtimes/dsh/bundles/core.mjs','new DSH']]);
  const oldFiles = new Map(newFiles);
  oldFiles.delete('resources/studio-skills/current.md');
  oldFiles.set('resources/studio-skills/obsolete.md','old skill');
  const directories = ['resources/studio-skills','resources/app.asar.unpacked/worker','resources/agent-runtimes/dsh/bundles'];
  const activeOld = formatAppInventory({directories,files:[...oldFiles.keys()]});
  for (const [name,value] of oldFiles) await write(name,value.replace('new','old'));
  await write(appOwnershipPath,activeOld);
  await write(runtimeMarkerPath,compiled({schemaVersion:1,runtimeAbiVersion:fingerprint,installerVersion:'0.2.9'}));
  await write(appHelperPath,'fixture helper');
  await write('AIMatterLab.exe','fixture executable');
  await write('.aimatterlab-workspace','AIMatterLab workspace v1');
  const personal = ['sources/engine/README','user-cache/skills/personal','AGENTS.md','.config/connections',
    'resources/studio-skills/user-placed.md'];
  for (const name of personal) await write(name,'personal');
  const archive = createAppPayload({version,runtimeAbiVersion:fingerprint,inventory:{directories,files:[...newFiles.keys()]},
    readFile:name=>Buffer.from(newFiles.get(name))});
  const info = decodeManifest(compiled(release(archive)));
  const workspace = {directory:root}, paths = updatePaths(root);
  const updater = createLayeredWorkspaceUpdate({workspace,currentVersion,decodeManifest});
  return {root,write,read,activeOld,newFiles,personal,archive,info,workspace,paths,updater};
}

test('old clients verify the same NSIS signature and an invalid optional extension is stripped',async t=>{
  const {info,archive} = await fixture(t);
  assert.equal(verify('sha256',signingPayload(info),publicKey,Buffer.from(info.signature,'base64')),true);
  assert.deepEqual(decodeManifest(compiled(info)),info);
  for (const modified of [{...info,runtimeAbiVersion:'b'.repeat(64)},
    {...info,appPayload:{...info.appPayload,size:archive.length+1}},
    {...info,appPayload:{...info.appPayload,url:'../setup.exe'}},
    {...info,appPayloadSignature:undefined}]) {
    const retained = decodeManifest(compiled(modified));
    assert.equal(retained.appPayload,undefined);
    assert.equal(retained.runtimeAbiVersion,undefined);
    assert.equal(retained.files[0].url,info.files[0].url);
  }
  assert.throws(()=>decodeManifest(compiled({...info,blockMap:{...info.blockMap,size:10}})),/signature/);
});

test('the runtime identity ignores app changes but covers the Electron shell, native bytes and installer structure',async t=>{
  const {root,write} = await fixture(t);
  const electronExe = await write('shell/electron.exe','shell bytes');
  const installerFile = await write('shell/installer.nsh','installer structure');
  const native = 'resources/agent-runtimes/node_modules/node-pty/prebuilds/win32-x64/pty.node';
  await write(native,'native a');
  const compute = () => runtimeAbiVersion({appDir:root,electronExe,profile:{arch:'x64',electron:'44.5.1'},
    configurationFiles:[['installer',installerFile]]});
  // Installation data belongs to a different directory from the packaging input.
  const packageDir = await fs.mkdtemp(path.join(os.tmpdir(),'aimatterlab-abi-'));
  t.after(()=>fs.rm(packageDir,{recursive:true,force:true}));
  await fs.cp(path.join(root,'resources'),path.join(packageDir,'resources'),{recursive:true});
  await fs.copyFile(path.join(root,'AIMatterLab.exe'),path.join(packageDir,'AIMatterLab.exe'));
  const inputs = {appDir:packageDir,electronExe,profile:{arch:'x64',electron:'44.5.1'},configurationFiles:[['installer',installerFile]]};
  const before = await runtimeAbiVersion(inputs);
  await fs.writeFile(path.join(packageDir,'resources/app.asar'),'different app');
  await fs.writeFile(path.join(packageDir,'AIMatterLab.exe'),'version-bearing executable changes');
  await fs.writeFile(path.join(packageDir,'resources/agent-runtimes/dsh/bundles/core.mjs'),'new portable DSH');
  assert.equal(await runtimeAbiVersion({...inputs,profile:{electron:'44.5.1',arch:'x64'}}),before);
  const branding=path.join(packageDir,'resources','branding');
  await fs.mkdir(branding);
  const icon=path.join(branding,'AIMatterLab-icon.ico');
  await fs.writeFile(icon,'new icon bytes');
  assert.notEqual(await runtimeAbiVersion(inputs),before,'branding changes require full setup');
  await fs.rm(branding,{recursive:true});
  await fs.writeFile(path.join(packageDir,native),'native b');
  assert.notEqual(await runtimeAbiVersion(inputs),before);
  await fs.writeFile(path.join(packageDir,native),'native a');
  await fs.writeFile(installerFile,'different installer structure');
  assert.notEqual(await runtimeAbiVersion(inputs),before);
  await fs.writeFile(installerFile,'installer structure');
  await fs.writeFile(electronExe,'different shell');
  assert.notEqual(await runtimeAbiVersion(inputs),before);
  await assert.rejects(compute(),/Unexpected installer payload/);
});

test('stage chooses signed compatible payloads and verifies every byte before making it restorable',async t=>{
  const {info,archive,updater,root,write,workspace} = await fixture(t);
  assert.deepEqual(await updater.candidate(info),info.appPayload);
  assert.equal(await updater.candidate(release(archive,'b'.repeat(64))),null);
  assert.equal(await updater.candidate({...info,signature:'unsigned'}),null);
  assert.equal(await updater.installerVersion(),'0.2.9');
  assert.equal(await updater.restore(),null);
  const tampered = Buffer.from(archive);
  tampered[12] ^= 1;
  await assert.rejects(updater.stage(info,new Response(tampered)),/SHA-512/);
  assert.equal(await updater.restore(),null);
  const progress = [];
  await updater.stage(info,new Response(archive),bytes=>progress.push(bytes));
  assert.deepEqual(progress,[archive.length]);
  assert.deepEqual(await updater.restore(),info);
  assert.equal(await fs.readFile(path.join(root,'resources/app.asar'),'utf8'),'old app');
  assert.equal(await prepareLayeredStartup({workspace,currentVersion}), 'normal');
  await write('resources/studio-skills/current.md','personal conflict');
  assert.equal(await updater.restore(),null);
  await assert.rejects(updater.launch(info),/unavailable/);
  assert.equal(await updater.candidate(info),null);
});

test('a correctly signed archive still rejects paths outside the exact application inventory',async t=>{
  const {archive} = await fixture(t);
  const content = gunzipSync(archive);
  const labelEnd = content.indexOf(10)+1;
  const headerEnd = labelEnd+4+content.readUInt32LE(labelEnd);
  const headerBytes = content.subarray(labelEnd+4,headerEnd);
  for (const filename of ['../AGENTS.md','resources/studio-skills/../outside','sources/engine','resources/studio-tools/file.node',
    'resources/studio-skills/con.json','resources/studio-skills/alias.txt:stream','resources/studio-skills/UPPER.md ']) {
    const header = JSON.parse(headerBytes);
    header.files.at(-1).path=filename;
    const text = compiled(header);
    const length = Buffer.alloc(4);
    length.writeUInt32LE(text.length);
    const bad = gzipSync(Buffer.concat([content.subarray(0,labelEnd),length,text,content.subarray(headerEnd)]));
    assert.throws(()=>readAppPayload(bad,decodeManifest(compiled(release(bad)))),/Invalid or duplicate application file path/);
  }
});

test('compatible application replacement preserves exact ownership and keeps the installed NSIS base',async t=>{
  const {info,archive,paths,updater,read,newFiles,personal} = await fixture(t);
  await updater.stage(info,new Response(archive));
  const staged = await stagedPayload(paths,currentVersion,decodeManifest);
  const journal = await beginApplicationUpdate(paths,randomUUID(),currentVersion,staged);
  assert.equal((await readJournal(paths)).phase,'trial');
  const transaction = transactionPaths(paths,journal.token);
  assert.equal(await fs.readFile(path.join(transaction.backup,'resources/app.asar'),'utf8'),'old app');
  await finishApplicationUpdate(paths,journal,true);
  assert.equal(await readJournal(paths),null);
  assert.equal(await updater.installerVersion(),'0.2.9');
  for (const [name,value] of newFiles) assert.equal(await read(name),value);
  for (const name of personal) assert.equal(await read(name),'personal');
  await assert.rejects(read('resources/studio-skills/obsolete.md'),{code:'ENOENT'});
  assert.deepEqual(parseAppInventory(await read(appOwnershipPath)).files,[...newFiles.keys()].sort());
});

test('an interrupted or failed startup restores all owned program bytes and rejects the failed payload on retry',async t=>{
  const {archive,info,paths,updater,write,read,activeOld,personal} = await fixture(t);
  await updater.stage(info,new Response(archive));
  const staged = await stagedPayload(paths,currentVersion,decodeManifest);
  await beginApplicationUpdate(paths,randomUUID(),currentVersion,staged);
  // Simulate losing the helper after a replacement but before an executable
  // accepted the transaction. The durable journal and backup suffice.
  const recovery = await readJournal(paths);
  await write('resources/studio-skills/another-user-file.md','personal');
  await finishApplicationUpdate(paths,recovery,false);
  assert.equal(await read('resources/app.asar'),'old app');
  assert.equal(await read('resources/studio-skills/obsolete.md'),'old skill');
  assert.equal(await read('resources/app.asar.unpacked/worker/runtime.py'),'old worker');
  assert.equal(await read(appOwnershipPath),activeOld);
  for (const name of [...personal,'resources/studio-skills/another-user-file.md']) assert.equal(await read(name),'personal');
  await assert.rejects(read('resources/studio-skills/current.md'),{code:'ENOENT'});
  assert.equal(await updater.candidate(info),null);
});

test('staging refuses linked program descendants without touching their targets',async t=>{
  const {archive,info,paths,updater,read,root} = await fixture(t);
  const existing = path.join(root,'resources','studio-skills'), unrelated = path.join(root,'sources');
  await fs.rename(existing,path.join(root,'resources','old-skills'));
  await fs.symlink(unrelated,existing,process.platform==='win32'?'junction':'dir');
  await assert.rejects(updater.stage(info,new Response(archive)),/Linked/);
  assert.equal(await read('sources/engine/README'),'personal');
  await assert.rejects(fs.stat(paths.archive),{code:'ENOENT'});
});
