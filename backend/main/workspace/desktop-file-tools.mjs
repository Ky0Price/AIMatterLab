import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {desktopFileToolNames as names} from '../../../contracts/agent/managed-compute-capabilities.mjs';
import {classifyWorkspaceBoundary} from '../../../contracts/agent/security-boundary.mjs';
import {redactTranscriptText} from '../../../contracts/agent/transcript-sanitizer.mjs';
import {assertDataPath} from './workflow-input-sources.mjs';
import {replaceDesktopFile} from './desktop-file-write.mjs';
import {runDesktopProgram} from './desktop-program.mjs';

const text=maxLength=>({type:'string',minLength:1,maxLength});
const filename=text(4096),request_id={...text(100),pattern:'^[a-zA-Z0-9_-]+$'};
const tool=(name,description,properties,required,readOnlyHint)=>({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint}});
const definitions=[
 tool(names.list,'List files in a desktop directory. Omit path for the current conversation workspace. Returns the physical directory and workspace.',{path:filename},[],true),
 tool(names.read,'Read a bounded UTF-8 text range in a desktop file. Paths are relative to the conversation workspace or absolute. Read next_offset for longer text.',{path:filename,offset:{type:'integer',minimum:0}},['path'],true),
 tool(names.write,'Create or replace a UTF-8 file. Auto-approved inside the selected workspace; outside writes require high-risk approval. Use expected_sha256:null to create or the latest read digest to replace.',{path:filename,content:{type:'string',maxLength:131072},expected_sha256:{anyOf:[{type:'null'},{type:'string',pattern:'^[a-f0-9]{64}$'}]},request_id},['path','content','expected_sha256','request_id'],false),
 tool(names.edit,'Apply a targeted search-and-replace edit to a UTF-8 file without rewriting the whole file. Auto-approved inside the selected workspace; outside edits require high-risk approval.',{path:filename,target:{type:'string',minLength:1,maxLength:65536},replacement:{type:'string',maxLength:65536},replace_all:{type:'boolean'},expected_sha256:{type:'string',pattern:'^[a-f0-9]{64}$'},request_id},['path','target','replacement','expected_sha256','request_id'],false),
 tool(names.run,'Execute a workspace script or bound external interpreter/tool with literal argv in the workspace. Auto-approved when primary outputs remain inside the workspace (incidental external logs/caches allowed); out-of-workspace writable targets require high-risk approval.',{program:filename,arguments:{type:'array',maxItems:128,items:{type:'string',maxLength:4096}},readable_files:{type:'array',maxItems:16,items:filename},writable_files:{type:'array',maxItems:16,items:filename},timeout_seconds:{type:'integer',minimum:1,maximum:600},request_id},['program','arguments','request_id'],false),
 tool(names.status,'Read a desktop write or program receipt from this conversation by its original request_id.',{request_id},['request_id'],true),
];
const byName=new Map(definitions.map(item=>[item.name,item]));
const sha=value=>createHash('sha256').update(value).digest('hex');
const within=(root,file)=>{const relative=path.relative(root,file);return !path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);};
const kind='conversation-desktop-operation';
const maximum=128*1024;
function checkPath(value){
 if(typeof value!=='string'||!value||value.length>4096||/[\x00-\x1f]/.test(value))throw Error('Invalid desktop path');
 if(process.platform==='win32'&&(/^(?:\\\\|\/\/)|(?:^|[\\/])(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:[.\\/]|$)/i.test(value)||value.replace(/^[a-z]:[\\/]/i,'').includes(':')||/[<>"|?*]/.test(value)||value.split(/[\\/]/).some(part=>part!=='.'&&part!=='..'&&/[ .]$/.test(part))))throw Error('Use a regular local desktop path');
}
function checkedArgs(name,args){
 const schema=byName.get(name)?.inputSchema;
 if(!schema||!args||typeof args!=='object'||Array.isArray(args)||schema.required.some(key=>!Object.hasOwn(args,key))||Object.keys(args).some(key=>!Object.hasOwn(schema.properties,key)))throw Error('Invalid desktop tool arguments');
 if('request_id' in args&&(typeof args.request_id!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(args.request_id)))throw Error('Invalid desktop request ID');
 if('path' in args)checkPath(args.path);
 if('offset' in args&&(!Number.isSafeInteger(args.offset)||args.offset<0))throw Error('Invalid read offset');
 if(name===names.write&&(typeof args.content!=='string'||Buffer.byteLength(args.content)>maximum||args.expected_sha256!==null&&!/^[a-f0-9]{64}$/.test(args.expected_sha256)))throw Error('Provide bounded UTF-8 content and the expected file digest');
 if(name===names.edit){
  if(typeof args.target!=='string'||!args.target||Buffer.byteLength(args.target)>65536)throw Error('Provide a bounded non-empty edit target');
  if(typeof args.replacement!=='string'||Buffer.byteLength(args.replacement)>65536)throw Error('Provide a bounded UTF-8 replacement');
  if(args.replace_all!==undefined&&typeof args.replace_all!=='boolean')throw Error('replace_all must be a boolean');
  if(!/^[a-f0-9]{64}$/.test(args.expected_sha256||''))throw Error('Provide the expected file SHA-256 before targeted edit');
 }
 if(name===names.run){
  checkPath(args.program);
  for(const files of [args.writable_files,args.readable_files])if(files!==undefined){
   if(!Array.isArray(files)||files.length>16)throw Error('Choose explicit existing program files');
   files.forEach(checkPath);
  }
  if(!Array.isArray(args.arguments)||args.arguments.length>128||!args.arguments.every(v=>typeof v==='string'&&v.length<=4096&&!v.includes('\0'))||JSON.stringify(args.arguments).length>24576)throw Error('Provide a bounded literal argument list');
  if(args.timeout_seconds!==undefined&&(!Number.isSafeInteger(args.timeout_seconds)||args.timeout_seconds<1||args.timeout_seconds>600))throw Error('Use a program timeout between 1 and 600 seconds');
 }
}

const stableFields=stat=>[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs,stat.nlink].join(':');
async function physical(file,{allowNew=false}={}){
 try{return await fs.realpath(file);}catch(error){
  if(!allowNew||error.code!=='ENOENT')throw error;
  // A dangling link is a changed target, never a new ordinary file.
  try{await fs.lstat(file);throw Error('Destination link has no current target');}catch(e){if(e.code!=='ENOENT')throw e;}
  return path.join(await fs.realpath(path.dirname(file)),path.basename(file));
 }
}
function protectedLocations(extra){
 const home=os.homedir();
 return [...new Set([...extra,...['.ssh','.aws','.azure','.gnupg','.kube','.codex','.config','.local/share/keyrings','.git-credentials','.npmrc','.netrc','.docker'].map(part=>path.join(home,part)),
  ...(process.env.APPDATA?[process.env.APPDATA]:[]),
  ...(process.env.LOCALAPPDATA?['OpenAI','Microsoft/Edge/User Data','Google/Chrome/User Data','Microsoft/Credentials','Microsoft/Vault'].map(p=>path.join(process.env.LOCALAPPDATA,p)):[])].filter(p=>typeof p==='string'&&path.isAbsolute(p)))];
}
function inspectPath(file,denied){
 assertDataPath(file);
 if(denied.some(dir=>within(dir,file))||file.split(path.sep).includes('.studio'))throw Error('This path contains private application or account data');
}
async function read(file,offset,check){
 const before=await fs.lstat(file,{bigint:true});
 if(!before.isFile()||before.nlink!==1n)throw Error('Select a regular desktop file with one physical name');
 const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
 try{
  if(stableFields(await handle.stat({bigint:true}))!==stableFields(before))throw Error('File changed before reading');
  check();
  const bytes=Buffer.alloc(Math.min(65536,Math.max(0,Number(before.size)-offset))),{bytesRead}=await handle.read(bytes,0,bytes.length,offset);
  const whole=offset===0&&bytesRead===Number(before.size);
  let sha256;
  if(whole)sha256=sha(bytes.subarray(0,bytesRead));
  else if(before.size<=BigInt(maximum))sha256=sha(await handle.readFile());
  if(await fs.realpath(file)!==file||stableFields(await handle.stat({bigint:true}))!==stableFields(before)||stableFields(await fs.lstat(file,{bigint:true}))!==stableFields(before))throw Error('File changed during the read');
  check();
  let text,used=bytesRead;
  // Preserve a split UTF-8 sequence for the next read.
  for(let trim=0;trim<=(whole||offset+bytesRead>=Number(before.size)?0:3);trim++){
   try{used=bytesRead-trim;text=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,used));break;}catch{}
  }
  if(text===undefined||text.includes('\0'))throw Error('The requested file range is not UTF-8 text');
  return {path:file,text:redactTranscriptText(text),size:Number(before.size),offset,next_offset:offset+used<Number(before.size)?offset+used:null,...sha256?{sha256}:{}};
 }finally{await handle.close();}
}
export function createDesktopFileTools({workspace,distribution=()=>null,protectedRoots=()=>[],readOnlyRoots=()=>[],catalog,requestApproval,preferences=()=>null,runProgram=runDesktopProgram}){
 async function call(name,args,scope,{signal}={}){
  checkedArgs(name,args);
  if(!scope?.provider||!scope.threadId||!scope.sessionId||scope.checkCurrent?.()!==true)throw Error('The desktop operation needs its originating conversation');
  const key=sha(JSON.stringify([scope.provider,scope.threadId,args.request_id])),preference=preferences(scope)?.revision;
  const selected=workspace(scope),distro=distribution(scope);
  const check=()=>{if(signal?.aborted||scope.checkCurrent()!==true||workspace(scope)!==selected||preferences(scope)?.revision!==preference||name===names.run&&distribution(scope)!==distro)throw Error('operation_approval_interrupted');};
  check();
  if(name===names.status)return catalog.get(kind,key)?.receipt??{status:'not_found',request_id:args.request_id};
  checkPath(selected);
  if(!path.isAbsolute(selected))throw Error('Select the desktop workspace in settings');
  const root=await fs.realpath(selected),denied=protectedLocations(protectedRoots()),mutating=name===names.write||name===names.edit||name===names.run;
  const systemProgram=name===names.run&&(/^\/(?:usr\/)?bin\/[a-zA-Z0-9_.+-]+$/.test(args.program)||path.isAbsolute(args.program)&&!within(root,args.program));
  const input=args.path??args.program??root,lexical=systemProgram?input:path.resolve(root,input);
  inspectPath(lexical,denied);
  const file=systemProgram&&args.program.startsWith('/')&&!/^[A-Za-z]:/.test(args.program)?lexical:await physical(lexical,{allowNew:name===names.write});inspectPath(file,denied);check();
  const readOnly=readOnlyRoots();
  const readOnlyHit=(name===names.write||name===names.edit)&&readOnly.some(dir=>within(dir,file));
  if(name===names.list){
   const stat=await fs.stat(file,{bigint:true});if(!stat.isDirectory())throw Error('Select a desktop directory');
   const entries=[];let truncated=false;
   for await(const item of await fs.opendir(file)){
    try{inspectPath(path.join(file,item.name),denied);}catch{continue;}
    if(entries.length===256){truncated=true;break;}
    entries.push({name:item.name,kind:item.isSymbolicLink()?'link':item.isDirectory()?'directory':item.isFile()?'file':'other'});
   }
   if(await fs.realpath(lexical)!==file||stableFields(await fs.stat(file,{bigint:true}))!==stableFields(stat))throw Error('Desktop directory changed while listing');
   check();return {workspace:root,path:file,entries,truncated};
  }
  if(name===names.read)return read(file,args.offset??0,check);
  if(!mutating)throw Error('Unsupported desktop operation');
  const signature=sha(JSON.stringify([name,root,lexical,file,args.content,args.target,args.replacement,args.replace_all,args.expected_sha256,args.arguments,args.timeout_seconds,args.readable_files,args.writable_files,distro]));
  function existing(){const row=catalog.get(kind,key);if(!row)return null;if(row.signature!==signature)throw Error('This request ID belongs to a different desktop operation');return row.receipt;}
  const prior=existing();if(prior)return prior;
  let executableIdentity;
  const externalFiles=new Map();
  if(name===names.run){
   if(!systemProgram){executableIdentity=await fs.stat(file,{bigint:true});if(!executableIdentity.isFile())throw Error('Select an executable file');}
   inspectPath(root,denied);if(root===path.parse(root).root)throw Error('Select a specific working directory for program execution');
   for(const requested of [...args.readable_files??[],...args.writable_files??[]]){
    const lexicalOutput=path.resolve(root,requested),output=await fs.realpath(lexicalOutput);
    inspectPath(lexicalOutput,denied);inspectPath(output,denied);
    const stat=await fs.stat(output,{bigint:true});
    if(!stat.isFile()||stat.nlink!==1n)throw Error('Grant the exact existing output file, with one physical name');
    externalFiles.set(output,{requested:lexicalOutput,argument:requested,write:args.writable_files?.includes(requested)===true,identity:stableFields(stat)});
   }
  }
  let content=name===names.write?Buffer.from(args.content):null,editReplacements=0;
  if(name===names.edit){
   const currentRead=await read(file,0,check);
   if(currentRead.sha256!==args.expected_sha256)throw Error('Destination contents changed before targeted edit');
   const fullBytes=await fs.readFile(file,'utf8');
   const parts=fullBytes.split(args.target);
   if(parts.length<2)throw Error('Target text not found in desktop file');
   if(!args.replace_all&&parts.length>2)throw Error('Target text matched multiple locations; provide a unique target or set replace_all:true');
   editReplacements=args.replace_all?parts.length-1:1;
   const nextText=args.replace_all?fullBytes.replaceAll(args.target,args.replacement):parts[0]+args.replacement+parts.slice(1).join(args.target);
   if(Buffer.byteLength(nextText,'utf8')>maximum)throw Error('Edited file exceeds maximum UTF-8 budget');
   content=Buffer.from(nextText,'utf8');
  }
  const writableList=[...externalFiles].filter(([,value])=>value.write).map(([p])=>p);
  const boundary=classifyWorkspaceBoundary({
   workspaceRoot:root,
   targetPath:file,
   operation:name===names.run?'execute':'write',
   isBoundExternalTool:systemProgram||within(root,file),
   primaryOutputsInWorkspace:name===names.run?writableList.every(p=>within(root,p)):within(root,file),
   readOnlyHit:readOnlyHit||(name===names.run&&writableList.some(p=>readOnly.some(dir=>within(dir,p)))),
  });
  const details=name===names.write||name===names.edit?{
   operation:name===names.edit?'edit':'write',
   path:file,
   ...(name===names.write?{content:args.content}:{target:args.target.slice(0,500),replacement:args.replacement.slice(0,500),replacements:editReplacements}),
   expected_sha256:args.expected_sha256,
   sha256:sha(content),
   risk_level:boundary.risk_level,
   ...(boundary.boundary_reason?{boundary_reason:boundary.boundary_reason,resolved_target:boundary.resolved_target,impact:boundary.impact}:{}),
  }:{
   operation:'execute',
   path:file,
   arguments:args.arguments,
   working_directory:root,
   distribution:distro,
   writable_files:writableList,
   timeout_seconds:args.timeout_seconds??60,
   risk_level:boundary.risk_level,
   ...(boundary.boundary_reason?{boundary_reason:boundary.boundary_reason,resolved_target:boundary.resolved_target,impact:boundary.impact}:{}),
  };
  if(!boundary.autoApprove||executableIdentity?.nlink>1n&&!within(root,file)){
   const approved=await requestApproval(scope,{...details,risk_level:'high',resource:'Windows / local desktop'},{signal});check();
   if(approved!==true)throw Object.assign(Error('operation_declined_by_user'),{operationNotStarted:true});
  }
  if(await fs.realpath(selected)!==root||!systemProgram&&await physical(lexical,{allowNew:name===names.write})!==file)throw Error('Desktop target changed after review');
  if(executableIdentity&&stableFields(executableIdentity)!==stableFields(await fs.stat(file,{bigint:true})))throw Error('Desktop executable changed after review');
  for(const [output,original] of externalFiles)if(await fs.realpath(original.requested)!==output||stableFields(await fs.stat(output,{bigint:true}))!==original.identity)throw Error('The reviewed program file changed');
  check();
  const base={request_id:args.request_id,operation:name,path:file},pending={...base,status:'unknown',operation_state:'unconfirmed',automatic_retry:false};
  const previous=catalog.transaction(()=>{const found=existing();if(found)return found;catalog.put(kind,key,{signature,receipt:pending});return null;});
  if(previous)return previous;
  let dispatched=false;
  const started=()=>{dispatched=true;};
  try{
   let result;
   if(name===names.write||name===names.edit){
    await replaceDesktopFile(file,content,args.expected_sha256,check,started);
    result={status:name===names.edit?'edited':'written',sha256:sha(content),bytes:content.length,...(name===names.edit?{replacements:editReplacements}:{}),operation_state:'finished'};
   }else result=await runProgram({root,program:file,args:args.arguments,systemProgram,protectedRoots:denied,readOnlyRoots:readOnly,
    files:[...externalFiles].map(([p,v])=>({path:p,argument:v.argument,write:v.write})),distribution:distro,timeout:args.timeout_seconds??60,check,onDispatch:started,signal});
   check();
   const receipt={...base,...result};
   for(const field of ['stdout','stderr'])if(typeof receipt[field]==='string')receipt[field]=redactTranscriptText(receipt[field]);
   catalog.put(kind,key,{signature,receipt});return receipt;
  }catch(error){
   if(!dispatched||error.operationNotStarted===true||error.operationDispatched===false){catalog.remove(kind,key);error.operationNotStarted=true;throw error;}
   return pending;
  }
 }
 return {tools:()=>definitions,owns:name=>byName.has(name),call};
}
