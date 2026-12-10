import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess,{spawnSync} from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {fileURLToPath} from 'node:url';
import {workspaceManifest} from '../../scripts/workspace-installer-files.mjs';
import {brandIconFilename,windowsBrandIconPath} from '../../desktop/platform/windows-brand-icon.mjs';
import {archiveWorkspaceSizes} from '../../scripts/prepare-workspace-nsis.mjs';
import * as studioProfile from '../../desktop/platform/studio-profile.mjs';
import {discoverSources} from '../../backend/main/tools/source-projects.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const {installedWorkspace,studioProfileRoot,workspaceSessionDirectory}=studioProfile;

const repo=fileURLToPath(new URL('../../',import.meta.url));
const script=path.join(repo,'build','workspace-files.ps1');
const pkg=JSON.parse(fs.readFileSync(path.join(repo,'package.json'),'utf8'));
const create=(dir,name,body='fixture')=>{const file=path.join(dir,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,body);return file;};
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-installer-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const payload=path.join(dir,'payload'),workspace=path.join(dir,'中文 workspace'),manifest=path.join(dir,'program.files');
 create(payload,'AIMatterLab.exe');create(payload,'resources/app.asar');create(payload,'resources/sub/part.bin');
 fs.writeFileSync(manifest,workspaceManifest(payload));
 const run=(mode,...args)=>spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Mode',mode,'-Workspace',workspace,'-Manifest',manifest,...args],{encoding:'utf8',windowsHide:true,timeout:45000});
 return {payload,workspace,run,manifest};
}

test('shortcut and window branding use a packaged icon whose path changes with the icon bytes',t=>{
 const {payload}=fixture(t),resources=path.join(payload,'resources');
 const current=brandIconFilename(Buffer.from('current icon'));
 assert.notEqual(current,brandIconFilename(Buffer.from('old icon')));
 assert.equal(windowsBrandIconPath(repo,resources),null);
 const installed=create(resources,'branding/'+current,'current icon');
 assert.equal(windowsBrandIconPath(repo,resources),installed);
 assert.ok(fs.existsSync(windowsBrandIconPath(repo)));
 assert.ok(workspaceManifest(payload).includes('F|resources\\branding\\'+current));
 const script=fs.readFileSync(path.join(repo,'build','workspace-installer.nsh'),'utf8');
 assert.ok(script.includes('workspaceRefreshShortcut "$newDesktopLink"'));
 assert.ok(script.includes('workspaceRefreshShortcut "$newStartMenuLink"'));
 assert.ok(script.includes('"$INSTDIR\\${AIMLAB_BRAND_ICON}"'));
});

test('c78b79a5: an installer workspace owns its profile and does not migrate an existing browser session',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-historical-installed-profile-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 create(root,'package.json',JSON.stringify({name:'aimatterlab'}));create(root,'desktop/main.mjs');
 return checkGenerated(({pick,index})=>{
  const directory=path.join(root,pick(['正式工作区',' installed app','managed workspace'])+' '+index);
  const options={isPackaged:true,execPath:path.join(directory,'AIMatterLab.exe')};
  create(directory,'.aimatterlab-workspace','AIMatterLab workspace v1');
  const profile=studioProfileRoot(options);
  assert.equal(profile,path.join(directory,'.config'));
  const workspace=installedWorkspace(options),existing=pick([true,false]);
  const target=path.join(workspace.cache,'chromium');
  const marker=pick(['Local Storage/draft','Network/session','IndexedDB/chat','Preferences']);
  const contents='retained installation data '+index;
  if(existing)create(profile,marker,contents);
  assert.equal(workspaceSessionDirectory(workspace,profile),existing?profile:target);
  if(!existing)create(profile,marker,contents);
  assert.equal(workspaceSessionDirectory(workspace,profile),existing?profile:target);
  assert.equal(fs.readFileSync(path.join(profile,marker),'utf8'),contents);
  assert.equal(fs.existsSync(path.join(target,marker)),false);
 });
});

test('c78b79a5: installed workspace discovery retains its selected engine source without rewriting registered files',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-historical-installed-sources-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const probes=[];
 const git=t.mock.method(childProcess,'execFileSync',(binary,[lock,flag,directory,...args])=>{
  assert.deepEqual([binary,lock,flag],['git','--no-optional-locks','-C']);
  probes.push([directory,args]);
  return args[0]==='rev-parse'?'a'.repeat(40)+'\n':'';
 });
 syncBuiltinESMExports();
 t.after(()=>{git.mock.restore();syncBuiltinESMExports();});
 return checkGenerated(({pick,index})=>{
  const workspace=path.join(root,'managed workspace '+index),workspaceSources=path.join(workspace,'sources');
  const id=pick(['pydyn','pygas','gpumd','hotpp','torchnep']);
  const paths={pydyn:['pyproject.toml','pydyn/__init__.py'],pygas:['pyproject.toml','base/colvar.py','tools/graph_workflow.py'],
   gpumd:['src/main_gpumd/run.cu'],hotpp:['setup.py','hotpp/__init__.py'],torchnep:['pyproject.toml']}[id];
  const relative=id==='gpumd'?'GPUMD':id;
  const actual=path.join(workspaceSources,relative),sibling=path.join(workspace,relative);
  for(const file of paths){create(actual,file,'installed-'+index);create(sibling,file,'sibling-'+index);}
  probes.length=0;
  const request={workspaceSources,cwd:path.join(workspace,'unpacked'),ids:[id]};
  const rows=discoverSources(request);
  assert.deepEqual(rows.map(row=>row.root),[actual,sibling]);
  assert.deepEqual(rows.map(row=>row.id),[id,id]);
  assert.deepEqual(discoverSources({...request,ids:[]}),[]);
  assert.deepEqual(probes,[
   [actual,['rev-parse','HEAD']],[actual,['status','--porcelain']],
   [sibling,['rev-parse','HEAD']],[sibling,['status','--porcelain']]
  ]);
  assert.equal(fs.readFileSync(path.join(actual,paths[0]),'utf8'),'installed-'+index);
  assert.equal(fs.readFileSync(path.join(sibling,paths[0]),'utf8'),'sibling-'+index);
 });
});
test('Windows release uses an assisted setup and a direct workspace directory selection',()=>{
 assert.deepEqual(pkg.build.win.target,['nsis','zip']);assert.equal(pkg.build.nsis.oneClick,false);
 assert.equal(pkg.build.nsis.createDesktopShortcut,'always');assert.equal(pkg.build.nsis.deleteAppDataOnUninstall,false);
 const include=fs.readFileSync(path.join(repo,pkg.build.nsis.include),'utf8');
 assert.match(include,/MUI_PAGE_DIRECTORY/);assert.match(include,/customRemoveFiles/);assert.doesNotMatch(include,/RMDir\s+\/r/i);
 assert.match(include,/File \/oname=\$PLUGINSDIR\\workspace-guide\.md "\$\{PROJECT_DIR\}\\installation\\workspace-guide\.md"/);
 assert.match(include,/CopyFileW\(w "\$PLUGINSDIR\\workspace-guide.md", w "\$INSTDIR\\AGENTS.md", i 1\)/);
});
test('the embedded manifest refuses user files and local Electron diagnostics',t=>{
 const {payload}=fixture(t);
 for(const name of ['AGENTS.md','user-cache/data','sources/engine','projects/research','.config/catalog','.aimatterlab-workspace','debug.log']){
  const file=create(payload,name);assert.throws(()=>workspaceManifest(payload),/Unexpected installer payload/);
  fs.rmSync(name.includes('/')?path.dirname(file):file,{recursive:true});
 }
});
test('installer sizes come from the final archive and cover the entire ownership list',()=>{
 const dir='Path = resources\r\nSize = 0\r\nAttributes = D\r\nBlock = ';
 const file='Path = resources\\app.asar\r\nSize = 1039\r\nAttributes = A\r\nBlock = 0';
 const exe='Path = AIMatterLab.exe\r\nSize = 49152\r\nAttributes = A\r\nBlock = 1';
 const ownership='D|resources\nF|resources\\app.asar\nF|AIMatterLab.exe\n';
 const listed=(...entries)=>entries.join('\r\n\r\n')+'\r\n\r\n';
 assert.equal(archiveWorkspaceSizes(listed(exe,file,dir),ownership),'49152|AIMatterLab.exe\n1039|resources\\app.asar\n');
 assert.throws(()=>archiveWorkspaceSizes(listed(dir,exe),ownership),/Missing installer archive entry.*app\.asar/);
 assert.throws(()=>archiveWorkspaceSizes(listed(dir,exe,file,file),ownership),/Unexpected installer archive entry.*app\.asar/);
 assert.throws(()=>archiveWorkspaceSizes(listed(dir,exe,file.replace('1039','invalid')),ownership),/Invalid installer archive file size/);
});
test('installer verification checks names and sizes beyond MAX_PATH and rejects incomplete writes',{skip:process.platform!=='win32'},t=>{
 const {payload,workspace,run,manifest}=fixture(t);
 const deepName=['resources',...Array.from({length:6},(_,index)=>'payload-'+index+'a'.repeat(40)),'part.bin'].join('/');
 create(payload,deepName,'exact payload');
 assert.ok(path.join(workspace,deepName).length>260);
 const ownership=workspaceManifest(payload);
 fs.writeFileSync(manifest,ownership);
 const sizes=ownership.trimEnd().split('\n').filter(line=>line.startsWith('F|')).map(line=>{
  const name=line.slice(2);
  return fs.statSync(path.join(payload,name)).size+'|'+name;
 });
 const sizeFile=create(path.dirname(manifest),'payload.sizes',sizes.join('\n')+'\n');
 const verify=()=>run('Verify','-PayloadSizes',sizeFile);
 let result=run('Install');assert.equal(result.status,0,result.stderr);
 fs.cpSync(payload,workspace,{recursive:true});
 const userFile=create(workspace,'resources/user-data.txt','retained');
 result=verify();assert.equal(result.status,0,result.stderr);
 const deepFile=create(workspace,deepName,'too short');
 result=verify();assert.notEqual(result.status,0);assert.match(result.stderr,/Incorrect installed program file size/);
 fs.unlinkSync(deepFile);
 result=verify();assert.notEqual(result.status,0);assert.match(result.stderr,/Missing installed program file/);
 create(workspace,deepName,'exact payload');
 result=run('Remove');assert.equal(result.status,0,result.stderr);
 assert.equal(fs.existsSync(deepFile),false);
 assert.equal(fs.readFileSync(userFile,'utf8'),'retained');
});
test('install, update and uninstall preserve unknown files, profiles, cache, sources and prompts',{skip:process.platform!=='win32'},t=>{
 const {payload,workspace,run}=fixture(t);
 const paths=['.config/ssh.json','user-cache/skills/user/custom/SKILL.md','sources/pydyn/research','AGENTS.md','my-data.txt'];
 for(const name of paths)create(workspace,name,'user data');
 let result=run('Install');assert.equal(result.status,0,result.stderr);
 fs.cpSync(payload,workspace,{recursive:true});paths.push('resources/user-added.txt');create(workspace,paths.at(-1),'user data');
 assert.equal(run('Install').status,0);result=run('Remove');assert.equal(result.status,0,result.stderr);
 for(const name of paths)assert.equal(fs.readFileSync(path.join(workspace,name),'utf8'),'user data');
 assert.equal(fs.existsSync(path.join(workspace,'AIMatterLab.exe')),false);
 assert.equal(fs.existsSync(path.join(workspace,'resources','sub')),false);
});
test('uninstall and full upgrade track hot-owned files and preserve a user file at a retired path',{skip:process.platform!=='win32'},t=>{
 const {payload,workspace,run,manifest}=fixture(t);
 const recordName='resources/studio-updater/app-files.txt';
 const retired='resources/studio-skills/retired.md',current='resources/studio-skills/current.md';
 create(payload,retired);
 create(payload,recordName,'D|resources\\studio-skills\nF|resources\\studio-skills\\retired.md\nF|resources\\app.asar\n');
 fs.writeFileSync(manifest,workspaceManifest(payload));
 const installed=run('Install');
 assert.equal(installed.status,0,installed.stderr);
 fs.cpSync(payload,workspace,{recursive:true});
 create(workspace,recordName,'D|resources\\studio-skills\nF|resources\\studio-skills\\current.md\nF|resources\\app.asar\n');
 create(workspace,retired,'user file at retired program path');
 create(workspace,current,'hot-owned program');
 for(const personal of ['sources/engine/README','user-cache/notes.txt','AGENTS.md'])create(workspace,personal,'personal');

 const revalidated=run('Install');assert.equal(revalidated.status,0,revalidated.stderr);
 const removed=run('Remove');assert.equal(removed.status,0,removed.stderr);
 assert.equal(fs.existsSync(path.join(workspace,current)),false);
 assert.equal(fs.existsSync(path.join(workspace,recordName)),false);
 assert.equal(fs.readFileSync(path.join(workspace,retired),'utf8'),'user file at retired program path');
 for(const personal of ['sources/engine/README','user-cache/notes.txt','AGENTS.md'])assert.equal(fs.readFileSync(path.join(workspace,personal),'utf8'),'personal');
});
test('an installed hot file list cannot add user, traversal, or native paths to uninstall ownership',{skip:process.platform!=='win32'},t=>{
 const {payload,workspace,run,manifest}=fixture(t);
 const recordName='resources/studio-updater/app-files.txt', baseline='F|resources\\app.asar\n';
 create(payload,recordName,baseline);
 fs.writeFileSync(manifest,workspaceManifest(payload));
 assert.equal(run('Install').status,0);
 fs.cpSync(payload,workspace,{recursive:true});
 create(workspace,'AGENTS.md','personal');
 for(const name of ['AGENTS.md','resources\\studio-skills\\..\\..\\AGENTS.md','resources\\studio-skills\\unexpected.node']){
  create(workspace,recordName,baseline+'F|'+name+'\n');
  const blocked=run('Remove');assert.notEqual(blocked.status,0);
  assert.match(blocked.stderr,/Invalid application update program path/);
  assert.equal(fs.readFileSync(path.join(workspace,'AGENTS.md'),'utf8'),'personal');
 }
});
test('unrelated conflicting packages and linked program folders cannot claim a workspace',{skip:process.platform!=='win32'},t=>{
 const {workspace,payload,run}=fixture(t);
 const readRawFile=file=>{const prev=process.noAsar;process.noAsar=true;try{return fs.readFileSync(file,'utf8');}finally{process.noAsar=prev;}};
 const conflict=create(workspace,'resources/app.asar','other product');assert.notEqual(run('Install').status,0);
 assert.equal(readRawFile(conflict),'other product');fs.rmSync(path.dirname(conflict),{recursive:true});
 fs.symlinkSync(path.join(payload,'resources'),path.join(workspace,'resources'),'junction');
 assert.notEqual(run('Install').status,0);assert.notEqual(run('Remove').status,0);
 assert.equal(readRawFile(path.join(payload,'resources/app.asar')),'fixture');
});
test('installer-selected workspace overrides a surrounding checkout and uses its own source directory',t=>{
 const {workspace}=fixture(t), options={isPackaged:true,execPath:path.join(workspace,'AIMatterLab.exe')};
 create(path.dirname(workspace),'package.json',JSON.stringify({name:'aimatterlab'}));create(path.dirname(workspace),'desktop/main.mjs');
 assert.equal(installedWorkspace(options),null);create(workspace,'.aimatterlab-workspace','AIMatterLab workspace v1');
 assert.equal(studioProfileRoot(options),path.join(workspace,'.config'));
 const layout=installedWorkspace(options);assert.equal(layout.cache,path.join(workspace,'user-cache'));
 const profile=studioProfileRoot(options),session=workspaceSessionDirectory(layout,profile);
 assert.equal(session,path.join(layout.cache,'chromium'));assert.ok(fs.statSync(session).isDirectory());
 create(profile,'Preferences','{}');assert.equal(workspaceSessionDirectory(layout,profile),session);
 const oldCache=path.join(workspace,'previous-cache');create(profile,'Local Storage/leveldb/legacy','saved draft');
 assert.equal(workspaceSessionDirectory({...layout,cache:oldCache},profile),profile);
 create(layout.sources,'pydyn/pyproject.toml');fs.mkdirSync(path.join(layout.sources,'pydyn','pydyn'));
 assert.deepEqual(discoverSources({workspaceSources:layout.sources,ids:['pydyn']}).map(s=>s.root),[path.join(layout.sources,'pydyn')]);
 assert.deepEqual(discoverSources({workspaceSources:layout.sources,ids:[]}),[]);
});
test('app-integrity.json is valid across Install, PrepareUpgrade strips only its legacy hot entry, and Remove still deletes it',{skip:process.platform!=='win32'},t=>{
 const {payload,workspace,run,manifest}=fixture(t);
 const recordName='resources/studio-updater/app-files.txt';
 const current='resources/studio-skills/current.md';
 const integrity='resources/app-integrity.json';
 create(payload,current);create(payload,integrity,'{}');
 create(payload,recordName,'D|resources\\studio-skills\nF|resources\\studio-skills\\current.md\nF|resources\\app-integrity.json\nF|resources\\app.asar\n');
 fs.writeFileSync(manifest,workspaceManifest(payload));
 assert.equal(run('Install').status,0);
 fs.cpSync(payload,workspace,{recursive:true});
 create(workspace,'AGENTS.md','personal');
 assert.equal(run('Install').status,0);
 assert.equal(run('PrepareUpgrade').status,0);
 const prepared=fs.readFileSync(path.join(workspace,recordName),'utf8');
 assert.doesNotMatch(prepared,/app-integrity\.json/);
 assert.match(prepared,/F\|resources\\studio-skills\\current\.md/);
 assert.equal(run('Remove').status,0);
 assert.equal(fs.existsSync(path.join(workspace,integrity)),false);
 assert.equal(fs.existsSync(path.join(workspace,current)),false);
 assert.equal(fs.readFileSync(path.join(workspace,'AGENTS.md'),'utf8'),'personal');
});
