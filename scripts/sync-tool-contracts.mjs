import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {isFieldKey,taskFieldDisplay} from '../contracts/workflows/task-fields.mjs';

const defaultRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sourceName='contracts/tools/engine-contracts.json';
const targetName='backend/worker/studio_worker/engine_contracts.json';
function validMtpLevels(v){
 const groups=[v.predictions,v.evaluations,v.selection,v.updates,v.training_only];
 if(v.schema!=='aimatterlab-magus-mtp-levels-v1'||!groups.every(g=>g&&typeof g==='object'&&!Array.isArray(g)))return false;
 const keys=groups.flatMap(g=>Object.keys(g));
 const ordered=a=>Array.isArray(a)&&a.length>=1&&a.length<=2&&a.every(l=>['Robust','Accurate'].includes(l))&&new Set(a).size===a.length;
 return keys.every(k=>/^[a-z][a-z-]*$/.test(k))&&new Set(keys).size===keys.length&&Object.values({...v.predictions,...v.evaluations}).every(ordered)&&Object.values(v.selection).every(s=>s==='Robust')&&Object.values(v.updates).every(s=>s==='updatedataset')&&Array.isArray(v.fit)&&v.fit.every(k=>keys.includes(k)&&!Object.hasOwn(v.evaluations,k))&&Object.entries(v.training_only).every(([k,a])=>v.fit.includes(k)&&JSON.stringify(a)==='["Robust","Accurate"]');
}
const displayName='contracts/tools/engine-parameter-display.json';
const targetDisplay='backend/worker/studio_worker/engine_parameter_display.py';
const resources=[
 {source:sourceName,resource:targetName,validate:value=>value?.schema_version===1&&typeof value.scope==='string'&&value.engines&&!Array.isArray(value.engines)&&typeof value.engines==='object'&&Object.keys(value.engines).length},
 {source:'contracts/tools/magus-mtp-levels.json',resource:'backend/worker/studio_worker/tools/magus_mtp_actions.py',
  validate:validMtpLevels,
  render:b=>{const v=JSON.parse(b);return Buffer.from('# Generated from contracts/tools/magus-mtp-levels.json.\nPREDICTIONS = '+JSON.stringify(v.predictions)+'\nEVALUATIONS = '+JSON.stringify(v.evaluations)+'\nSELECTION = '+JSON.stringify(v.selection)+'\nUPDATES = '+JSON.stringify(v.updates)+'\nTRAINING_ONLY = '+JSON.stringify(v.training_only)+'\nFIT = '+JSON.stringify(v.fit)+'\n');}},
 {source:'contracts/tools/magus-stage-chain.json',resource:'backend/worker/studio_worker/tools/magus_stage_names.py',
  validate:v=>v.schema==='aimatterlab-magus-stage-chain-v2'&&typeof v.default==='string'&&Number.isInteger(v.max_stages)&&v.max_stages>=2&&v.max_stages<=30&&Object.entries(v.profiles).every(([k,p])=>/^[a-z][a-z0-9-]*$/.test(k)&&/^[a-z][a-z0-9-]*$/.test(p.calculator)&&Object.keys(p.inputs).length>0&&new Set(Object.values(p.inputs).map(pair=>pair[0])).size===Object.keys(p.inputs).length&&Object.entries(p.inputs).every(([role,pair])=>/^[a-z][a-z0-9-]*$/.test(role)&&Array.isArray(pair)&&pair.length===2&&pair.every(n=>typeof n==='string'&&/^[a-z][a-z0-9_.-]*$/.test(n))))&&v.molecular_only.every(k=>Object.hasOwn(v.profiles,k)),
  render:b=>{const v=JSON.parse(b);return Buffer.from('# Generated from contracts/tools/magus-stage-chain.json.\n'+Object.entries({PROFILES:v.profiles,DEFAULT:v.default,MOLECULAR_ONLY:v.molecular_only,MAX_STAGES:v.max_stages}).map(([k,a])=>k+' = '+JSON.stringify(a)).join('\n')+'\n');}},
 {source:'contracts/tools/magus-external-programs.json',resource:'backend/worker/studio_worker/tools/magus_program_names.py',
  validate:v=>v.schema==='aimatterlab-magus-external-programs-v1'&&Array.isArray(v.programs)&&new Set(v.programs).size===v.programs.length&&v.programs.every(k=>/^[a-z][a-z0-9_]*$/.test(k))&&v.serial_calculate.every(k=>/^[a-z][a-z0-9-]*$/.test(k)&&v.programs.includes(v.calculator_programs[k]??k)&&Object.hasOwn(v.calculator_files,k))&&Object.keys(v.calculator_programs).every(k=>v.serial_calculate.includes(k))&&Object.entries(v.calculator_files).every(([k,ports])=>v.serial_calculate.includes(k)&&Object.entries(ports).every(([p,n])=>/^[a-z][a-z0-9-]*$/.test(p)&&/^inputFold\/[A-Za-z0-9_-]+\/[A-Za-z0-9][A-Za-z0-9_.+-]*$/.test(n))),
  render:b=>{const v=JSON.parse(b);return Buffer.from('# Generated from contracts/tools/magus-external-programs.json.\nPROGRAMS = '+JSON.stringify(v.programs)+'\nBACKENDS = '+JSON.stringify(v.serial_calculate)+'\nCALCULATOR_FILES = '+JSON.stringify(v.calculator_files)+'\nCALCULATOR_PROGRAMS = '+JSON.stringify(v.calculator_programs)+'\n');}},
 {source:sourceName,resource:'developer/skills/studio-tool-integration/references/engine-contracts.json',validate:value=>value?.schema_version===1&&typeof value.scope==='string'&&value.engines&&!Array.isArray(value.engines)&&typeof value.engines==='object'&&Object.keys(value.engines).length},
 {source:displayName,resource:targetDisplay,
  validate:value=>value?.schema_version===1&&typeof value.scope==='string'&&value.engines&&!Array.isArray(value.engines)&&typeof value.engines==='object'&&
   Object.values(value.engines).every(fields=>fields&&!Array.isArray(fields)&&typeof fields==='object'&&Object.entries(fields).every(([key,display])=>isFieldKey(key)&&taskFieldDisplay(display))),
  render:source=>Buffer.from("# Generated from contracts/tools/engine-parameter-display.json by sync-tool-contracts.mjs.\nimport json\n\nPARAMETER_DISPLAY = json.loads(r'''"+source.toString('utf8').replaceAll('\r\n','\n').trimEnd()+"''')\n")},
 {source:'contracts/tools/tool-package.schema.json',resource:'backend/worker/studio_worker/tool_package.schema.json',validate:value=>value?.$id==='studio.tool-package/1'&&value.type==='object'&&value.additionalProperties===false},
 {source:'contracts/tools/tool-package.schema.json',resource:'developer/skills/studio-tool-integration/references/tool-package.schema.json',validate:value=>value?.$id==='studio.tool-package/1'&&value.type==='object'},
 {source:'installation/examples/worker-smoke.py',resource:'developer/skills/studio-tool-integration/assets/worker-smoke.py',text:true,validate:value=>value.trim().length>0},
 {source:'contracts/workflows/task-draft.schema.json',resource:'backend/worker/studio_worker/transport/task_draft_schema.py',
  validate:value=>value?.type==='object'&&value.required.includes('task_id')&&value.additionalProperties===false,
  render:source=>Buffer.from("# Generated from contracts/workflows/task-draft.schema.json by sync-tool-contracts.mjs.\nimport json\n\nTASK_DRAFT_SCHEMA = json.loads(r'''"+source.toString('utf8').replaceAll('\r\n','\n').trimEnd()+"''')\n")},
 {source:'contracts/workflows/roadmap.schema.json',resource:'backend/worker/studio_worker/transport/roadmap_schema.py',
  validate:value=>value?.$id==='studio.workflow-roadmap/1'&&value.additionalProperties===false,
  render:source=>Buffer.from("# Generated from contracts/workflows/roadmap.schema.json by sync-tool-contracts.mjs.\nimport json\n\nROADMAP_SCHEMA = json.loads(r'''"+source.toString('utf8').replaceAll('\r\n','\n').trimEnd()+"''')\n")}
];
function regularFile(file){
 const stat=fs.lstatSync(file);
 if(!stat.isFile()||stat.isSymbolicLink())throw Error('Tool contracts require regular files');
 return fs.readFileSync(file);
}
function samePath(a,b){return process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;}
function ownedParent(file,root){
 let current=path.dirname(file);
 while(!samePath(current,root)){
  if(fs.existsSync(current)&&(!fs.lstatSync(current).isDirectory()||fs.lstatSync(current).isSymbolicLink()||!samePath(fs.realpathSync(current),current)))throw Error('Linked tool contract directory refused');
  const parent=path.dirname(current);if(parent===current)throw Error('Tool contract escaped its root');current=parent;
 }
}
/** Copy the canonical bytes; never serialize or change engine parameter semantics. */
export function syncToolContracts({root=defaultRoot,check=false}={},{rename=fs.renameSync}={}){
 root=fs.realpathSync(path.resolve(root));
 // Validate every canonical source before changing any generated file.
 const plans=resources.map(item=>{
  const source=path.join(root,item.source),target=path.join(root,item.resource);
  ownedParent(source,root);ownedParent(target,root);
  const bytes=regularFile(source),value=item.text?new TextDecoder('utf-8',{fatal:true}).decode(bytes):JSON.parse(bytes.toString('utf8'));
  if(!item.validate(value))throw Error('Unsupported canonical tool contract: '+item.source);
  const current=fs.existsSync(target)?regularFile(target):null;
  const output=item.render?item.render(bytes):bytes;
  return {...item,target,bytes:output,matches:current?.equals(output)===true};
 });
 if(check&&plans.some(item=>!item.matches))throw Error('Generated tool contract or developer resource is stale; run node scripts/sync-tool-contracts.mjs');
 // Stage every changed file first, then rename them together; a failed rename restores
 // the files already replaced so a multi-resource update never stays half-applied.
 const staged=[];
 try{
  for(const item of plans.filter(plan=>!plan.matches)){
   fs.mkdirSync(path.dirname(item.target),{recursive:true});
   const temporary=item.target+'.'+randomUUID()+'.tmp';
   fs.writeFileSync(temporary,item.bytes,{flag:'wx'});
   staged.push({...item,temporary,previous:fs.existsSync(item.target)?regularFile(item.target):null,renamed:false});
  }
  for(const item of staged){rename(item.temporary,item.target);item.renamed=true;}
 }catch(error){
  for(const item of staged){
   try{
    if(item.renamed){
     if(item.previous===null)fs.unlinkSync(item.target);
     else{
      const restore=item.target+'.'+randomUUID()+'.restore';
      fs.writeFileSync(restore,item.previous,{flag:'wx'});fs.renameSync(restore,item.target);
     }
    }
   }catch{}
   try{if(fs.existsSync(item.temporary))fs.unlinkSync(item.temporary);}catch{}
  }
  throw error;
 }
 const receipts=plans.map(item=>({status:item.matches?'current':'updated',source:item.source,resource:item.resource,sha256:createHash('sha256').update(item.bytes).digest('hex')}));
 return {...receipts[0],status:plans.every(item=>item.matches)?'current':'updated',resources:receipts};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{
  const args=process.argv.slice(2);if(args.length>1||args.length===1&&args[0]!=='--check')throw Error('Usage: node scripts/sync-tool-contracts.mjs [--check]');
  console.log(JSON.stringify(syncToolContracts({check:args.includes('--check')})));
 }catch(error){console.error(error.message);process.exitCode=1;}
}
