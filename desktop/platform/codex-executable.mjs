import fs from 'node:fs';
import path from 'node:path';

const localDirectory=value=>typeof value==='string'&&path.isAbsolute(value)&&
 !/^[\\/]{2}|[\u0000-\u001f\u007f]/.test(value);

function installedRoot({platform=process.platform,localAppData=process.env.LOCALAPPDATA}={}){
 if(platform!=='win32'||!localDirectory(localAppData))return null;
 return path.join(localAppData,'OpenAI','Codex','bin');
}

function stat(file,fileSystem){
 try{return fileSystem.lstatSync(file);}catch{return null;}
}

function installedCandidate(options={}){
 const root=installedRoot(options),fileSystem=options.fileSystem??fs;
 if(!root)return null;
 let entries;
 try{entries=fileSystem.readdirSync(root);}catch{return null;}
 const candidates=[];
 for(const entry of entries){
  const directory=path.join(root,entry);
  if(!stat(directory,fileSystem)?.isDirectory())continue;
  const file=path.join(directory,'codex.exe'),info=stat(file,fileSystem);
  if(info?.isFile())candidates.push({file,mtime:info.mtimeMs});
 }
 candidates.sort((a,b)=>b.mtime-a.mtime||a.file.localeCompare(b.file));
 return candidates[0]?.file??null;
}

function npmCandidates({appData=process.env.APPDATA,arch=process.arch}={}){
 if(!localDirectory(appData)||!['x64','arm64'].includes(arch))return [];
 const modules=path.join(appData,'npm','node_modules');
 const codex=path.join(modules,'@openai','codex');
 const optionalPackage=path.join('@openai','codex-win32-'+arch);
 const triple=(arch==='x64'?'x86_64':'aarch64')+'-pc-windows-msvc';
 return [path.join(codex,'node_modules',optionalPackage),path.join(modules,optionalPackage),codex]
  .map(directory=>path.join(directory,'vendor',triple,'bin','codex.exe'));
}

function discoveredCandidate(options){
 if((options.platform??process.platform)!=='win32')return null;
 const fileSystem=options.fileSystem??fs;
 const isExecutable=file=>stat(file,fileSystem)?.isFile();
 return installedCandidate(options)??npmCandidates(options).find(isExecutable)??
  (options.searchPath??process.env.PATH??'').split(';')
   .map(entry=>entry.trim().replace(/^"([^"]*)"$/,'$1')).filter(localDirectory)
   .map(directory=>path.join(directory,'codex.exe')).find(isExecutable)??null;
}

export function findInstalledCodex(options={}){
 return discoveredCandidate(options)??'codex';
}

function checkedExecutable(value){
 if(typeof value!=='string'||!value.trim()||/[\u0000-\u001f\u007f]/.test(value))throw Error('Invalid Codex executable path');
 if(/\.(?:cmd|bat|ps1)$/i.test(value))throw Error('Select a Codex executable, not a shell wrapper');
 return value;
}

export function resolveCodexExecutable(executable,options={}){
 checkedExecutable(executable);
 if((options.platform??process.platform)!=='win32')return executable;
 if(/^codex(?:\.exe)?$/i.test(executable))return discoveredCandidate(options)??executable;
 if(!localDirectory(executable))return executable;
 const root=installedRoot(options);
 const normalized=path.resolve(executable).toLowerCase();
 const parts=root?path.relative(root.toLowerCase(),normalized).split(path.sep):[];
 const official=parts.length===2&&parts[0]!=='..'&&parts[1]==='codex.exe'&&!path.isAbsolute(parts[0]);
 if(!official&&!npmCandidates(options).some(file=>file.toLowerCase()===normalized))return executable;
 const fileSystem=options.fileSystem??fs;
 // An inaccessible path, directory or symlink remains pinned for the real version probe.
 try{fileSystem.lstatSync(executable);return executable;}catch(error){if(error.code!=='ENOENT')return executable;}
 return discoveredCandidate(options)??executable;
}
