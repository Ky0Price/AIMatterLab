import {spawn,spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {linuxPath} from "../contracts/transport-policy.mjs";
import {probeWslAccess} from '../desktop/platform/wsl-access.mjs';

const repository=fileURLToPath(new URL('..',import.meta.url));
const unittestRunner=fileURLToPath(new URL('./worker-unittest.py',import.meta.url));

// This suite is flat. Pass the same regular modules that --list inventories;
// do not ask Python to rediscover ignored directories or linked files.
function workerTestFiles(cwd){
 const worker=path.resolve(cwd,'backend/worker'),tests=path.join(worker,'tests');
 if([path.dirname(worker),worker,tests].some(directory=>!fs.lstatSync(directory).isDirectory())){
  throw Error('Worker test inventory must be in ordinary repository directories');
 }
 return fs.readdirSync(tests,{withFileTypes:true})
  .filter(entry=>entry.isFile()&&/^test_[\p{L}\p{N}_]*\.py$/u.test(entry.name))
  .map(entry=>entry.name).sort();
}
export function workerTestPreflight({platform=process.platform,env=process.env,probe}={}){
 const result=probeWslAccess({platform,probe});
 if(result.status!=='allowed'||platform!=='win32')return result;
 const distribution=env.STUDIO_WSL_DISTRO||'Ubuntu';
 if(!result.distributions.includes(distribution))return {status:'blocked',reason:'wsl_distribution_missing',message:'所选 WSL 发行版不在当前 Windows 账户的列表中，请核对账户和 STUDIO_WSL_DISTRO。'};
 return result;
}

function workerTestPython({platform,env,cwd,probePython}){
 const selected=env.STUDIO_WORKER_TEST_PYTHON,windows=platform==='win32';
 if(!selected&&!windows&&(env.VIRTUAL_ENV||env.CONDA_PREFIX))return 'python3';
 const local=path.resolve(cwd,'.studio','worker-test-venv');
 const configuration=path.join(local,'pyvenv.cfg');
 if(!selected&&!fs.existsSync(configuration))return 'python3';
 const candidate=selected||path.join(local,'bin','python');
 if(!windows){
  if(selected)return selected;
  try{fs.accessSync(candidate,fs.constants.X_OK);return candidate;}catch{return 'python3';}
 }
 const python=selected||linuxPath(candidate);
 if(/[\\]|^[A-Za-z]:|\.exe$/i.test(python))return null;
 // A venv stored on the Windows drive may point at an interpreter available
 // in a different distribution. Check the exact executable in this one.
 const version=selected?null:/^version\s*=\s*(\d+\.\d+)/m.exec(fs.readFileSync(configuration,'utf8'))?.[1];
 const check=probePython('wsl.exe',['-d',env.STUDIO_WSL_DISTRO||'Ubuntu','--',python,'-I','-c',
  'import sys; print(sys.platform, ".".join(map(str, sys.version_info[:2])))'],
  {encoding:'utf8',windowsHide:true,timeout:10000});
 const runtime=check.status===0&&/^linux (\d+\.\d+)$/.exec(check.stdout.trim());
 if(runtime&&(!version||version===runtime[1]))return python;
 return selected?null:'python3';
}

export function runWorkerTests({platform=process.platform,env=process.env,cwd=repository,args=process.argv.slice(2),preflight=workerTestPreflight,spawnTarget=spawn,probePython=spawnSync,write=value=>console.log(JSON.stringify(value))}={}){
 const pattern=args.length===1&&args[0].startsWith('--pattern=')?args[0].slice(10):null;
 if(args.length&&!(args.length===1&&['--preflight-only','--list'].includes(args[0]))&&!(pattern&&/^test_[A-Za-z0-9_*?-]+\.py$/.test(pattern))){
  write({status:'blocked',reason:'invalid_preflight_arguments',message:'Usage: node scripts/test-worker.mjs [--preflight-only | --list | --pattern=test_name.py]'});
  return {exitCode:2};
 }
 if(args[0]==='--list'){
  write({scope:'AIMatterLab worker tests only',files:workerTestFiles(cwd)});return {exitCode:0};
 }
 const noFiles=()=>{
  write({status:'not_run',reason:'no_tests_matched',message:'No ordinary local worker test files matched the selection.'});return {exitCode:2};
 };
 let files;
 if(pattern){
  const match=new RegExp('^'+pattern.replaceAll('.','\\.').replaceAll('*','.*').replaceAll('?','.')+'$','u');
  files=workerTestFiles(cwd).filter(name=>match.test(name));
  if(!files.length)return noFiles();
 }
 const result=preflight({platform,env});
 if(result.status!=='allowed'||args[0]==='--preflight-only'){
  write(result);return {exitCode:result.status==='allowed'?0:2};
 }
 files??=workerTestFiles(cwd);
 if(!files.length)return noFiles();
 const tests=path.resolve(cwd,'backend/worker/tests');
 const runtimePath=platform==='win32'?linuxPath:file=>file;
 const command=[runtimePath(unittestRunner),'-s',runtimePath(tests),...(pattern?['-p',pattern]:[]),'-v','--',...files];
 const python=workerTestPython({platform,env,cwd,probePython});
 if(!python){write({status:'blocked',reason:'worker_test_python_unavailable',message:'请核对 STUDIO_WORKER_TEST_PYTHON 指向所选 WSL 发行版中可用的 Linux Python。'});return {exitCode:2};}
 const file=platform==='win32'?'wsl.exe':python;
 const argv=platform==='win32'?['-d',env.STUDIO_WSL_DISTRO||'Ubuntu','--',python,...command]:command;
 return {child:spawnTarget(file,argv,{cwd:path.dirname(tests),env,stdio:'inherit',windowsHide:true})};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{
  const {child,exitCode}=runWorkerTests();
  if(!child)process.exitCode=exitCode;
  else{
   child.once('error',error=>{
    console.error(JSON.stringify({status:'blocked',reason:error.code==='ENOENT'?(process.platform==='win32'?'wsl_unavailable':'python_unavailable'):'worker_test_spawn_failed',message:'无法启动所选测试运行环境，请检查实际执行身份与运行时。'}));
    process.exitCode=2;
   });
   child.once('exit',(code,signal)=>{process.exitCode=Number.isInteger(code)?code:signal==='SIGINT'?130:signal==='SIGTERM'?143:1;});
  }
 }catch{
  console.error(JSON.stringify({status:'blocked',reason:'worker_test_launcher_failed',message:'测试入口检查失败，未切换运行环境或启动替代任务。'}));process.exitCode=2;
 }
}
