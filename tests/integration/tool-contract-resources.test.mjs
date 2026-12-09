import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {syncToolContracts} from "../../scripts/sync-tool-contracts.mjs";
import {engineContracts} from "../../contracts/tools/engine-contracts.mjs";
import * as toolPackage from '../../contracts/tools/tool-package.mjs';
import * as aimlabTools from '../../contracts/tools/aimlab-tools.mjs';
import * as developerToolPackage from '../../developer/skills/studio-tool-integration/references/tool-package.mjs';
import * as developerAimlabTools from '../../developer/skills/studio-tool-integration/references/aimlab-tools.mjs';

import {bundledWorkerRuntimeId} from "../../backend/main/compute/worker-service-version.mjs";

const checkout=fileURLToPath(new URL("../..",import.meta.url));
const canonical=fs.readFileSync(new URL("../../contracts/tools/engine-contracts.json",import.meta.url));
const packageSchema=fs.readFileSync(new URL("../../contracts/tools/tool-package.schema.json",import.meta.url));
const displayName='contracts/tools/engine-parameter-display.json';
const displaySource=fs.readFileSync(path.join(checkout,displayName));
const workerReference=fs.readFileSync(new URL("../../installation/examples/worker-smoke.py",import.meta.url));
function temporary(t){
 const base=path.resolve(process.env.STUDIO_RESOURCE_TEST_ROOT||os.tmpdir());fs.mkdirSync(base,{recursive:true});
 const root=fs.mkdtempSync(path.join(base,'studio-tool-contract-'));
 t.after(()=>{assert(path.resolve(root).startsWith(base+path.sep));fs.rmSync(root,{recursive:true,force:true});});
 return root;
}
function put(root,name,bytes){const target=path.join(root,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);return target;}
function python(args){
 const executable=process.env.STUDIO_TEST_PYTHON||(process.platform==='win32'?'python':'python3');
 const result=spawnSync(executable,['-B','-X','utf8',...args],{encoding:'utf8',windowsHide:true,timeout:20000,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
 if(result.error)throw result.error;
 return result;
}

test('Node old public interface and standalone worker consume the exact canonical engine contract',()=>{
 assert.deepEqual(engineContracts,JSON.parse(canonical.toString('utf8')));
 assert.deepEqual(fs.readFileSync(new URL("../../backend/worker/studio_worker/engine_contracts.json",import.meta.url)),canonical);
 assert.equal(syncToolContracts({root:checkout,check:true}).status,'current');
});

test('desktop and the standalone developer skill share the same declaration implementations',()=>{
 assert.deepEqual(Object.keys(toolPackage),Object.keys(developerToolPackage));
 assert.deepEqual(Object.keys(aimlabTools),Object.keys(developerAimlabTools));
 for(const name of Object.keys(toolPackage))assert.equal(toolPackage[name],developerToolPackage[name],name);
 for(const name of Object.keys(aimlabTools))assert.equal(aimlabTools[name],developerAimlabTools[name],name);
});

test('build synchronizes resources and distributable files include canonical and standalone copies',()=>{
 const manifest=JSON.parse(fs.readFileSync(new URL("../../package.json",import.meta.url),'utf8'));
 assert.equal(manifest.scripts.build.split(/\s*&&\s*/)[0],'node scripts/sync-tool-contracts.mjs');
 for(const name of ['dev','start']){
  const commands=manifest.scripts[name].split(/\s*&&\s*/);
  const check=commands.indexOf('node scripts/sync-tool-contracts.mjs --check'),launch=commands.indexOf('node scripts/'+name+'.mjs');
  assert(check>=0&&launch>check,'Runtime contract check must precede launching '+name);
 }
 assert.equal(manifest.scripts['check:contracts'],'node scripts/sync-tool-contracts.mjs --check');
 for(const included of ['contracts/**'])assert(manifest.build.files.includes(included),included);
 assert.deepEqual(manifest.build.files.find(value=>value?.from==='backend/worker'),{from:'backend/worker',to:'worker',filter:['**/*','!tests/**','!**/__pycache__/**']});
 // electron-builder applies unpack filters to original source files, before FileSet.to.
 const require=createRequire(import.meta.url),electronBuilderRequire=createRequire(require.resolve('electron-builder/package.json'));
 const builderRequire=createRequire(electronBuilderRequire.resolve('app-builder-lib/package.json'));
 const {FileMatcher,getFileMatchers}=builderRequire('./out/fileMatcher.js');
 const application=new FileMatcher(checkout,path.join(checkout,'release','test-declarations'),value=>value,manifest.build.files.filter(value=>typeof value==='string')).createFilter();
 const references=path.join(checkout,'developer/skills/studio-tool-integration/references');
 for(const name of ['aimlab-tools.mjs','tool-package.mjs','tool-package.schema.json']){
  const file=path.join(references,name);assert(application(file,fs.statSync(file)),name);
 }
 const [matcher]=getFileMatchers(manifest.build,'asarUnpack',path.join(checkout,'release','test-unpack'),{defaultSrc:checkout,globalOutDir:path.resolve(checkout,manifest.build.directories.output),macroExpander:value=>value,customBuildOptions:{}});
 const unpack=matcher.createFilter(),source=path.join(checkout,'backend','worker');let checked=0;
 function verify(directory){for(const item of fs.readdirSync(directory,{withFileTypes:true})){
  if(['tests','__pycache__'].includes(item.name))continue;const file=path.join(directory,item.name);
  if(item.isDirectory())verify(file);else{assert(unpack(file,fs.statSync(file)),'Required worker source must be unpacked: '+path.relative(source,file));checked++;}
 }}
 verify(source);assert(checked>100);assert.equal(unpack(path.join(checkout,'desktop/main.mjs'),fs.statSync(path.join(checkout,'desktop/main.mjs'))),false);
});

test('synchronization preserves canonical bytes and check refuses stale output without writing',t=>{
 const root=temporary(t),source=put(root,'contracts/tools/engine-contracts.json',canonical);
 put(root,displayName,displaySource);
 put(root,'contracts/tools/tool-package.schema.json',packageSchema);
 for(const name of ['magus-mtp-levels','magus-stage-chain','magus-external-programs']){
  const sourceName='contracts/tools/'+name+'.json';put(root,sourceName,fs.readFileSync(path.join(checkout,sourceName)));
 }
 for(const name of ['task-draft','roadmap']){
  const sourceName='contracts/workflows/'+name+'.schema.json';
  put(root,sourceName,fs.readFileSync(path.join(checkout,sourceName)));
 }
 put(root,'installation/examples/worker-smoke.py',workerReference);
 assert.throws(()=>syncToolContracts({root,check:true}),/stale/);
 assert(!fs.existsSync(path.join(root,'backend/worker/studio_worker/engine_contracts.json')));
 assert.equal(syncToolContracts({root}).status,'updated');
 assert.equal(syncToolContracts({root,check:true}).status,'current');
 assert.deepEqual(fs.readFileSync(path.join(root,'developer/skills/studio-tool-integration/references/engine-contracts.json')),canonical);
 const developerSchema=path.join(root,'developer/skills/studio-tool-integration/references/tool-package.schema.json');fs.writeFileSync(developerSchema,'stale');assert.throws(()=>syncToolContracts({root,check:true}),/stale/);assert.equal(fs.readFileSync(developerSchema,'utf8'),'stale');syncToolContracts({root});assert.deepEqual(fs.readFileSync(developerSchema),packageSchema);
 const target=path.join(root,'backend/worker/studio_worker/engine_contracts.json'),before=fs.readFileSync(target);
 fs.writeFileSync(source,Buffer.concat([canonical,Buffer.from('\n')]));
 assert.throws(()=>syncToolContracts({root,check:true}),/stale/);
 assert.deepEqual(fs.readFileSync(target),before);
 syncToolContracts({root});assert.deepEqual(fs.readFileSync(target),fs.readFileSync(source));
 fs.writeFileSync(source,'{"schema_version":2,"scope":"fixture","engines":{}}');
 const validTarget=fs.readFileSync(target);assert.throws(()=>syncToolContracts({root}),/Unsupported/);assert.deepEqual(fs.readFileSync(target),validTarget);
});

test('actual installer hash matches Node on a standalone worker under a tests parent and Unicode names',t=>{
 const root=temporary(t),source=path.join(root,'tests','source'),runtimeRoot=path.join(root,'runtimes');
 fs.cpSync(path.join(checkout,'backend','worker'),source,{recursive:true,filter:file=>!['tests','__pycache__'].includes(path.basename(file))});
 put(source,'studio_worker/\ue000.py','# source inventory fixture\n');
 put(source,'studio_worker/\u{10000}.py','# source inventory fixture\n');
 put(source,'studio_worker/private-not-shipped.json','{"private_fixture":true}');
 put(source,'tests/ignored.py','# not distributed\n');
 const result=python([path.join(source,'install.py'),'--source',source,'--root',runtimeRoot]);
 assert.equal(result.status,0,result.stderr);
 const installed=JSON.parse(result.stdout);assert.equal(installed.id,bundledWorkerRuntimeId(source));
 assert.deepEqual(fs.readFileSync(path.join(installed.path,'studio_worker/engine_contracts.json')),canonical);
 const display=python(['-I','-c','import json,sys;sys.path.insert(0,sys.argv[1]);from studio_worker.engine_parameter_display import PARAMETER_DISPLAY;print(json.dumps(PARAMETER_DISPLAY))',installed.path]);
 assert.equal(display.status,0,display.stderr);
 assert.deepEqual(JSON.parse(display.stdout),JSON.parse(displaySource));
 assert(!fs.existsSync(path.join(installed.path,'studio_worker/private-not-shipped.json')));
 assert(!fs.existsSync(path.join(installed.path,'tests/ignored.py')));
 const loaded=python(['-I','-c','import json,sys;sys.path.insert(0,sys.argv[1]);from studio_worker.engine_contracts import CONTRACTS;print(json.dumps(CONTRACTS))',installed.path]);
 assert.equal(loaded.status,0,loaded.stderr);assert.deepEqual(JSON.parse(loaded.stdout),engineContracts);
 const again=python([path.join(source,'install.py'),'--source',source,'--root',runtimeRoot]);
 assert.equal(again.status,0,again.stderr);assert.deepEqual(JSON.parse(again.stdout),installed);
});

test('checkout installation refuses a stale generated contract before creating a runtime',t=>{
 const root=temporary(t),source=path.join(root,'backend','worker'),runtimeRoot=path.join(root,'execution-root');
 fs.cpSync(path.join(checkout,'backend','worker'),source,{recursive:true,filter:file=>!['tests','__pycache__'].includes(path.basename(file))});
 put(root,'contracts/tools/engine-contracts.json',Buffer.concat([canonical,Buffer.from('\n')]));
 const result=python([path.join(source,'install.py'),'--source',source,'--root',runtimeRoot]);
 assert.notEqual(result.status,0);assert.match(result.stderr,/Generated worker tool contract is stale/);
 assert(!fs.existsSync(runtimeRoot));assert.deepEqual(fs.readFileSync(path.join(source,'studio_worker/engine_contracts.json')),canonical);
});
