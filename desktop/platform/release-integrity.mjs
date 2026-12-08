import {createHash,verify,X509Certificate} from 'node:crypto';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {appIntegrityPath,appOwnershipPath,appPathKind,runtimeMarkerPath} from './app-payload.mjs';

export const runtimeIntegrityPath='resources/runtime-integrity.json';
const manifests={application:appIntegrityPath,runtime:runtimeIntegrityPath};
const metadata=new Set([...Object.values(manifests),appOwnershipPath,runtimeMarkerPath]);
const maxManifest=4*1024*1024;
const sorted=values=>values.sort();

function visit(root,relative,fileSystem,files){
 const target=path.join(root,relative);
 const info=fileSystem.lstatSync(target);
 if(info.isDirectory()){
  for(const name of sorted(fileSystem.readdirSync(target)))visit(root,relative+'/'+name,fileSystem,files);
 }else if(info.isFile()){
  if(!metadata.has(relative))files.push(relative);
 }else throw Error('Unexpected program entry / 程序文件类型异常: '+relative);
}

async function digest(root,name,fileSystem){
 const hash=createHash('sha256');
 for await(const bytes of fileSystem.createReadStream(path.join(root,name)))hash.update(bytes);
 return hash.digest('hex');
}

const kindOf=name=>appPathKind(name)?'application':'runtime';

export async function writeProgramIntegrity(root,version,entries,sign,runtimeId=version){
 const files={application:{},runtime:{}};
 for(const name of sorted([...entries])){
  if(!metadata.has(name))files[kindOf(name)][name]=await digest(root,name,fs);
 }
 for(const [kind,name] of Object.entries(manifests)){
  const payload=JSON.stringify({schemaVersion:1,kind,runtimeId,...kind==='application'?{version}:{},files:files[kind]});
  const signature=sign(Buffer.from(payload));
  fs.writeFileSync(path.join(root,name),JSON.stringify({payload,signature})+'\n');
 }
}

export async function verifyProgramIntegrity(root,version,{
 fileSystem=process.versions.electron?createRequire(import.meta.url)('original-fs'):fs,
 publicKey=new X509Certificate(fs.readFileSync(new URL('../../contracts/update-publisher.pem',import.meta.url))).publicKey,
}={}){
 const expected=new Map();
 let runtimeId;
 for(const [kind,name] of Object.entries(manifests)){
  try{
   const file=path.join(root,name),info=fileSystem.lstatSync(file);
   if(!info.isFile()||info.size>maxManifest)throw Error('invalid size or type');
   const {payload,signature}=JSON.parse(fileSystem.readFileSync(file,'utf8'));
   if(typeof payload!=='string'||typeof signature!=='string'||!verify('sha256',Buffer.from(payload),publicKey,Buffer.from(signature,'base64')))throw Error('invalid signature');
   const manifest=JSON.parse(payload);
   if(manifest.schemaVersion!==1||manifest.kind!==kind||kind==='application'&&manifest.version!==version||
      typeof manifest.runtimeId!=='string'||!manifest.runtimeId||
      !manifest.files||typeof manifest.files!=='object'||Array.isArray(manifest.files))throw Error('invalid manifest');
   if(runtimeId!==undefined&&runtimeId!==manifest.runtimeId)throw Error('runtime does not match application');
   runtimeId=manifest.runtimeId;
   for(const [file,hash] of Object.entries(manifest.files)){
    if(!file.split('/').every(part=>part&&part!=='.'&&part!=='..'&&!/[\\:\x00-\x1f]/.test(part))||
       metadata.has(file)||kindOf(file)!==kind||expected.has(file)||!/^[a-f0-9]{64}$/.test(hash))throw Error('invalid entry');
    expected.set(file,hash);
   }
  }catch(error){
   throw Error('发布校验清单不可用，请重新安装发布版 / Invalid release manifest: '+name,{cause:error});
  }
 }
 if(!expected.has('AIMatterLab.exe')||!expected.has('resources/app.asar'))throw Error('发布清单缺少程序入口 / Missing release entry point');
 const roots=new Set([...expected.keys()].map(name=>name.split('/')[0]));
 const actual=[];
 for(const name of roots){
  if(!fileSystem.lstatSync(path.join(root,name),{throwIfNoEntry:false}))throw Error('缺少发布版程序文件 / Missing release file: '+name);
  visit(root,name,fileSystem,actual);
 }
 for(const name of fileSystem.readdirSync(root)){
  if(/\.(?:exe|dll|node)$/i.test(name)&&!roots.has(name)&&name.toLowerCase()!=='uninstall aimatterlab.exe')actual.push(name);
 }
 for(const name of actual){
  if(!expected.has(name)||await digest(root,name,fileSystem)!==expected.get(name)){
   throw Error('程序文件与发布版不一致，请重新安装 / Release file differs: '+name);
  }
  expected.delete(name);
 }
 if(expected.size)throw Error('缺少发布版程序文件 / Missing release file: '+expected.keys().next().value);
}
