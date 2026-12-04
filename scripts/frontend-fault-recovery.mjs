// Development-only isolated component integration; not included in application packaging or MCP.
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath,pathToFileURL}from'node:url';import{randomUUID,createHash}from'node:crypto';import{launchDesktop,childExitCode,reportLaunchFailure}from'./desktop-launch.mjs';
const ROOT=fileURLToPath(new URL("..",import.meta.url));
export function parseFaultArguments(args){let selected,port,buildOnly=false;for(let i=0;i<args.length;i++){const key=args[i];if(key==='--case'&&!selected)selected=args[++i];else if(key==='--port'&&port===undefined){const raw=args[++i];if(!/^\d+$/.test(raw||''))throw Error('Invalid port');port=Number(raw);}else if(key==='--build-only'&&!buildOnly)buildOnly=true;else throw Error('Unknown or duplicate argument');}if(!['components','missing-app'].includes(selected))throw Error('Use --case components|missing-app');if(port!==undefined&&(!Number.isInteger(port)||port<1024||port>65535))throw Error('Port must be 1024..65535');return{selected,port,buildOnly};}
export function faultChildEnvironment(env,runRoot){const allowed=['SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','HOMEDRIVE','HOMEPATH','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE','LANG','LC_ALL'];const result={};for(const key of allowed){const value=env[key];if(typeof value==='string')result[key]=value;}return{...result,STUDIO_FAULT_RUN_ROOT:runRoot};}
export function assertFaultAncestors(target){const resolved=path.resolve(target);for(let current=resolved;;current=path.dirname(current)){try{const stat=fs.lstatSync(current);if(stat.isSymbolicLink())throw Error('Linked fixture ancestor refused');if(!stat.isDirectory())throw Error('Fixture ancestor must be a directory');}catch(error){if(error.code!=='ENOENT')throw error;}if(path.dirname(current)===current)break;}return resolved;}
function hash(file){return createHash('sha256').update(fs.readFileSync(file)).digest('hex');}
function manifest(folder){const result=[];if(!fs.existsSync(folder))return result;function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const f=path.join(dir,e.name);if(e.isSymbolicLink())throw Error('Unexpected linked build input');if(e.isDirectory())walk(f);else result.push({path:path.relative(folder,f).replaceAll('\\','/'),sha256:hash(f)});}}walk(folder);return result.sort((a,b)=>a.path.localeCompare(b.path));}
export async function runFaultRecovery(args=process.argv.slice(2),{onChild,logLevel='info'}={}){
 const options=parseFaultArguments(args);
 const folder=options.selected==='components'?'components':'app';
 const fixture=path.join(ROOT,'scripts/fixtures/fault-recovery',folder);
 const base=path.join(ROOT,'.studio/validation/fault-recovery');
 const runRoot=path.join(base,options.selected+'-'+randomUUID());
 if(!runRoot.startsWith(base+path.sep)||fs.existsSync(runRoot))throw Error('Fresh contained run root required');
 assertFaultAncestors(runRoot);
 fs.mkdirSync(runRoot,{recursive:true});
 const productDist=path.join(ROOT,'dist');
 const before=JSON.stringify(manifest(productDist));
 const r={at:new Date().toISOString(),case:options.selected,scope:'Controlled test-only real component/App integration; no real provider/worker/scientific acceptance',buildOnly:options.buildOnly,runRoot};
 const receipt=()=>fs.writeFileSync(path.join(runRoot,'receipt.json'),JSON.stringify(r,null,2));
 try{
  const {build}=await import('vite'),react=(await import('@vitejs/plugin-react')).default;
  const outDir=path.join(runRoot,'dist');
  await build({configFile:false,root:fixture,base:'./',plugins:[react()],resolve:{alias:{'@studio':path.join(ROOT,'frontend')}},build:{outDir,emptyOutDir:false},logLevel});
  r.productDistUnchanged=before===JSON.stringify(manifest(productDist));
  if(!r.productDistUnchanged)throw Error('Product dist changed');
  fs.copyFileSync(path.join(ROOT,'scripts/fixtures/fault-recovery/electron.cjs'),path.join(runRoot,'electron.cjs'));
  fs.writeFileSync(path.join(runRoot,'package.json'),JSON.stringify({name:'studio-fault-recovery-test',version:'0.0.0',main:'electron.cjs'}));
  r.status='built_not_launched';
  r.builtFiles=manifest(outDir);
  receipt();
  console.log(JSON.stringify({status:r.status,case:r.case,runRoot,productDistUnchanged:r.productDistUnchanged}));
  if(options.buildOnly)return r;
  const child=await launchDesktop({cwd:runRoot,args:options.port?['--remote-debugging-port='+options.port]:[],env:faultChildEnvironment(process.env,runRoot)});
  child.once('error',reportLaunchFailure);
  child.once('exit',(code,signal)=>{
   r.exitCode=childExitCode(code,signal);
   fs.writeFileSync(path.join(runRoot,'exit.json'),JSON.stringify(r,null,2));
   process.exitCode=r.exitCode;
  });
  onChild?.(child);
  r.status='launched_test_harness';
  r.pid=child.pid;
  receipt();
  return r;
 }catch(error){
  r.status='failed';
  r.error=String(error);
  r.productDistUnchanged=before===JSON.stringify(manifest(productDist));
  receipt();
  throw error;
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)runFaultRecovery().catch(reportLaunchFailure);
