import {PROVIDERS} from '../providers/contracts.mjs';
import {definitionOnlyScope,definitionToolAllowed,definitionToolResult,sharedTerminalToolAllowed} from "./definition-scope.mjs";
import path from 'node:path';
import {linuxPath} from '../../contracts/transport-policy.mjs';
// Scientific MCP boundary, including hidden worker routes and desktop-local tools.
// Shared terminals have their own explicit lane below; all other new tools fail closed.
export const SCIENTIFIC_TOOL_ACCESS=Object.freeze({
 search_software_docs:'public',read_software_docs:'public',search_scientific_literature:'public',describe_engine:'public',list_source_projects:'public',inspect_source_project:'public',inspect_pygas_catalog:'public',scientific_skill_catalog:'public',read_scientific_skill:'public',search_materials_project:'public',
 setup_base_workspace:'setup',inspect_compute_resource:'discovery',compute_readiness:'discovery',discover_local_environments:'discovery',draft_local_environment:'discovery',diagnose_tools:'discovery',list_projects:'discovery',list_runs:'discovery',list_workflows:'discovery',list_environments:'discovery',
 inspect_environment_api:'environment',read_runtime_guide:'environment',probe_environment:'environment',
 copy_project_inputs:'project',find_local_input_files:'project',import_workflow_input:'project',read_project_input:'project',write_project_input:'project',inspect_asset:'project',suggest_parameters:'project',create_structure:'project',render_pygas_workflow:'project',present_task:'project',prepare_run:'project',create_workflow:'project',import_materials_project:'project',
 validate_run:'run',submit_run:'run',cancel_run:'run',reconcile_run:'run',validate_cluster_run:'run',submit_cluster_run:'run',cancel_cluster_run:'run',run_status:'run',read_log:'run',read_run_input:'run',read_artifact:'run',collect_artifacts:'run',resume_run:'run',
 list_clusters:'ssh',probe_cluster:'ssh',read_cluster_skill:'ssh',cluster_browse:'ssh',draft_cluster_setup:'ssh',prepare_cluster_run:'ssh',cluster_run_status:'ssh',cluster_read_log:'ssh',read_cluster_input:'ssh',read_cluster_result:'ssh',collect_cluster_artifacts:'ssh',
 read_pygas_workflow:'current',propose_custom_cv:'current',read_custom_cv:'current',
});
const executionTools=new Set(['validate_run','submit_run','cancel_run','reconcile_run','validate_cluster_run','submit_cluster_run','cancel_cluster_run']);
const sources=new Set(['pygas','pydyn','gpumd','hotpp','torchnep']);
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
function terminalLease(provider,scope){let current=false;try{current=scope?.checkCurrent?.()===true;}catch{}if(!PROVIDERS.includes(provider)||scope?.provider!==provider||!current||typeof scope.threadId!=='string'||!scope.threadId||scope.threadId.length>512)throw Error('Shared terminal requires a current provider conversation lease');}
const absolute=v=>typeof v==='string'&&(v.startsWith('/')||/^[A-Za-z]:[\\/]/.test(v));
function canonical(value){if(typeof value!=='string'||!value||value.includes('\0')||value.includes('\\')||value.split('/').some(p=>p==='..'||p==='.')||!value.startsWith('/'))return null;return path.posix.normalize(value);}
const within=(file,root)=>file===root||file.startsWith(root+'/');
function selectedFiles(task){const root=canonical(task.authoring?.inputRoot);if(!root)return new Set();const files=[...(Array.isArray(task.parameters?.files)?task.parameters.files:[]),...(task.authoring?.compositionFiles||[]),...(task.authoring?.generatedInputs||[]),...(task.authoring?.imports||[]).filter(a=>a.status==='passed').map(a=>a.path),task.composition?.graphPath,task.composition?.sourcePath];return new Set(files.map(canonical).filter(f=>f&&f!==root&&within(f,root)));}
const identity=t=>t?JSON.stringify({id:t.id,provider:t.provider,thread:t.threadId,project:t.projectId,authoringProject:t.authoring?.projectId,root:t.authoring?.inputRoot,environment:t.authoring?.environmentId}):null;
function parsedResult(result){if(result?.isError)return null;if(!Array.isArray(result?.content))return result;const text=result.content.find(c=>c.type==='text')?.text;if(typeof text!=='string'||Buffer.byteLength(text)>8*1024*1024)return null;try{return JSON.parse(text);}catch{return null;}}
// Do not scan arbitrary code, formula or prose as filesystem paths. These are data, never reader authority.
function pathsIn(value,root,depth=0,out=[]){if(depth>24||out.length>4096)throw Error('Scientific tool input exceeds bounded path inspection');if(Array.isArray(value)){for(const item of value){if(typeof item==='string'&&absolute(item))pathsIn({path:item},root,depth+1,out);else pathsIn(item,root,depth+1,out);}return out;}if(!object(value))return out;for(const [key,item]of Object.entries(value)){if(key==='files'&&Array.isArray(item)){for(const file of item)if(typeof file==='string')pathsIn({path:file},root,depth+1,out);continue;}if(['content','text','description','formula','expression','reason','code','source_code','preview'].includes(key))continue;if(typeof item==='string'&&(absolute(item)||['path','atoms_path','ref_path','structure_file','bias_file','model_file','checkpoint'].includes(key))){if(item.includes('\0')||item.includes('\\')||item.split('/').some(p=>p==='..'||p==='.'))throw Error('Scientific file paths must be canonical and cannot traverse directories');if(absolute(item)){const p=canonical(item);if(!p)throw Error('Use a canonical Linux scientific input path');out.push(p);}else if(root)out.push(path.posix.join(root,item));}else if(object(item)||Array.isArray(item))pathsIn(item,root,depth+1,out);}return out;}
function redactRegisteredSkillPaths(value){let changed=false;const environments=Array.isArray(value)?value:value?.environments;if(Array.isArray(environments))for(const environment of environments){if(!object(environment?.skills))continue;for(const [name,file]of Object.entries(environment.skills))if(typeof file==='string'&&/\/\.codex\/skills\//.test(file)){environment.skills[name]='[registered skill path withheld; use the scoped scientific skill reader]';changed=true;}}return changed;}
function protectedPath(file){return file.split('/').some(part=>['custom-cv-library','.ssh','.aws','.azure','.gnupg','.kube','.codex','.git'].includes(part.toLowerCase()))||/(^|\/)(credentials(?:\.[^/]*)?|id_(?:rsa|ed25519|ecdsa)(?:\.pub)?|materials-project\.bin|.*(?:credential|secret|token)[^/]*\.(?:bin|key|pem))$/i.test(file);}
function policyValue(value){if(!object(value)||!Array.isArray(value.blocked_project_ids)||!Array.isArray(value.blocked_run_ids)||!Array.isArray(value.bindings)||!Array.isArray(value.blocked_paths)||value.blocked_paths.some(p=>!canonical(p))||value.blocked_project_ids.some(v=>typeof v!=='string'||!v)||value.blocked_run_ids.some(v=>typeof v!=='string'||!v)||value.bindings.some(b=>!object(b)||typeof b.workspace_id!=='string'||typeof b.project_id!=='string'||typeof b.allowed!=='boolean'||!Array.isArray(b.paths)||b.paths.some(p=>!canonical(p))))throw Error('Private scientific access policy is unavailable or malformed');return value;}
function privateRoots(policy,includeAllowed=false){const roots=[];for(const binding of policy.bindings.filter(b=>includeAllowed||!b.allowed)){for(const p of binding.paths){const marker='/projects/'+binding.project_id+'/inputs',index=p.indexOf(marker);roots.push(index>=0?p.slice(0,index+marker.length):p);}}return roots;}
function runIds(task){return new Set([...(task.artifacts||[]).filter(a=>a.kind==='run'||a.kind==='cluster-run').map(a=>a.id||a.artifactId),task.deployment?.prepared?.artifactId,task.execution?.artifactId].filter(v=>typeof v==='string'));}
function soleMetadataResult(result){return object(result)&&Object.keys(result).sort().join(',')==='content,isError'&&result.isError===false&&Array.isArray(result.content)&&result.content.length===1&&object(result.content[0])&&Object.keys(result.content[0]).sort().join(',')==='text,type'&&result.content[0].type==='text'&&typeof result.content[0].text==='string';}
function draftAcknowledgement(token,value,task){
 if(token.name!=='propose_custom_cv'||!token.previousCustom||!object(value)||Object.keys(value).sort().join(',')!=='code,expected,id,kind,name,numerical,scope,sharing,status'||value.kind!=='private-custom-cv-draft'||value.status!=='draft'||value.sharing!=='not_shared'||value.numerical!=='not_run'||!['not_generated','existing_human_reviewed_source'].includes(value.code)||value.scope!=='Definition proposal only; human mathematical/code review and bounded numerical consent are separate.'||typeof value.name!=='string'||value.name!==token.args.spec?.name||value.name.length>128||!object(value.expected)||Object.keys(value.expected).sort().join(',')!=='codeSha,parametersSha,revision,specSha')return false;
 const e=value.expected,previous=token.previousCustom,current=task.customCv;if(!hash(e.specSha)||!hash(e.parametersSha)||!(e.codeSha===null||hash(e.codeSha))||typeof e.revision!=='string'||!/^[a-f0-9]{32}$/.test(e.revision)||value.id!==previous.id||value.id!==current?.id||e.revision===previous.revision||e.specSha===previous.specSha&&e.parametersSha===previous.parametersSha)return false;
 return ['specSha','codeSha','parametersSha','revision'].every(key=>e[key]===current[key])&&current.numericalStatus==='not_run';
}
export function createPrivateCvAccess({records,worker,activeTasks}){
 async function policy(provider){if(!worker.connection)throw Error('Connect the selected worker before reading scientific inputs');return policyValue(await worker.request('POST','/api/custom-cv/access',{provider}));}
 function taskFor(provider,required=false){const id=activeTasks.get(provider);if(!id){if(required)throw Error('Select the current conversation-owned workflow first');return null;}const task=records.read(id);if(task.id!==id||task.provider!==provider||!task.threadId||records.deleted(provider,task.threadId)||records.bound(provider,task.threadId)?.id!==id)throw Error('Scientific access is not bound to this conversation');return task;}
 function checkTask(task,provider,value){if(task.provider!==provider||!task.threadId||records.deleted(provider,task.threadId)||records.bound(provider,task.threadId)?.id!==task.id)throw Error('Scientific access is not bound to this conversation');const projects=new Set([task.projectId,task.authoring?.projectId,task.deployment?.config?.projectId].filter(Boolean));if(value.blocked_project_ids.some(id=>projects.has(id))||value.bindings.some(b=>!b.allowed&&(b.workspace_id===task.id||projects.has(b.project_id))))throw Error('Private CV sharing is required for this provider before reading or changing this workflow');}
 function deepseek(name,args,kind,task){
  // Discovery and SSH use the common privacy policy and the proxy's current
  // service grant. They do not inherit authority from a scientific workflow.
  if(['discovery','ssh','current'].includes(kind))return;
  if(kind==='environment'){const environment=task.authoring?.environmentId||task.deployment?.config?.environmentId;if(!environment||args.environment_id!==environment)throw Error('DeepSeek can inspect only the current workflow environment');return;}
  if(kind==='run'){if(!runIds(task).has(args.run_id))throw Error('DeepSeek can read only runs linked to the current conversation');return;}
  if(kind!=='project')return;
  const project=task.authoring?.projectId||task.projectId,root=canonical(task.authoring?.inputRoot),selected=selectedFiles(task);
  if(!root)throw Error('Prepare the current conversation-owned inputs first');
  if(name==='present_task'){if(args.task_id!==task.id)throw Error('DeepSeek can update only the current workflow');}
  else if((args.project_id||args.spec?.project_id)!==project)throw Error('DeepSeek can access only the current conversation project');
  // The scoped copy accepts external sources. Common privacy checks run before this lane.
  if(['copy_project_inputs','find_local_input_files','import_workflow_input'].includes(name))return;
  const files=pathsIn(args,root);if(['read_project_input','write_project_input'].includes(name)){if(typeof args.name!=='string'||!args.name)throw Error('A scientific input name is required');files.push(...pathsIn({path:args.name},root));}if(object(args.spec?.inputs))for(const file of Object.values(args.spec.inputs)){if(typeof file!=='string')throw Error('Scientific input files must be paths');files.push(...pathsIn({path:file},root));}
  // Owned output names can be newly generated; existing scientific inputs must already be selected.
  const outputs=new Set();if(name==='write_project_input'){const p=canonical(absolute(args.name)?args.name:path.posix.join(root,args.name||''));if(!p||p===root||!within(p,root))throw Error('Generated input must stay inside the current workspace');outputs.add(p);}
  if(name==='render_pygas_workflow'){if(args.path)outputs.add(canonical(args.path));for(const key of ['pt_path','pt2_path','workflow_path','manifest_path']){const value=args.graph?.settings?.[key];if(typeof value==='string'){const p=canonical(absolute(value)?value:path.posix.join(root,value));if(p&&within(p,root))outputs.add(p);}}}
  for(const file of files){if(outputs.has(file))continue;if(name==='render_pygas_workflow'&&['workflow.json','build_bias.py'].includes(path.posix.basename(file))&&within(file,root))continue;if(!selected.has(file))throw Error('This input is not selected or generated in the current conversation; SSH, credentials and other project files are outside the sharing scope. For external input data use copy_project_inputs and read the returned copy');}
 }
 async function check(name,args,provider){
  const kind=SCIENTIFIC_TOOL_ACCESS[name];if(!kind||!PROVIDERS.includes(provider)||!object(args))throw Error('Unclassified scientific tool or invalid provider/input');
  if(kind==='public'){const task=taskFor(provider),owner=identity(task),value=task?await policy(provider):null;if(identity(taskFor(provider))!==owner)throw Error('Conversation changed during public catalog check');const definitionOnly=definitionOnlyScope(task,value);if(definitionOnly&&!definitionToolAllowed(name))throw Error('This private sharing permits only the current definition, not other files, environment observations or results');if(name==='inspect_source_project'&&!sources.has(args.source_id)||name==='inspect_pygas_catalog'&&args.source_id!=='pygas')throw Error('Inspect only a registered public software catalog');return {task,kind,definitionOnly};}
  const taskRequired=kind==='current'||provider==='deepseek'&&!['discovery','ssh','setup'].includes(kind);
  const task=taskFor(provider,taskRequired),owner=identity(task),value=await policy(provider);if(identity(taskFor(provider))!==owner)throw Error('Conversation changed during private access check');
  if(executionTools.has(name)&&(!task||!runIds(task).has(args.run_id)))throw Error('Execute, validate, cancel and reconcile only runs linked to the current conversation-owned workflow');
  if(task)checkTask(task,provider,value);
  const definitionOnly=definitionOnlyScope(task,value);if(definitionOnly&&!definitionToolAllowed(name))throw Error('This private sharing permits only the current definition, not workflow files, environment observations or run results');if(definitionOnly&&name==='present_task'&&args.task_id!==task.id)throw Error('Update only this same conversation-owned draft');
  // Project-scoped scientific tools may only act on the project owned by the current
  // conversation. Without this check a provider could pass another project_id while
  // the worker resolves relative input names against that other project's root.
  if(kind==='project'&&task){
   if(name==='present_task'){if(args.task_id!==task.id)throw Error('Update only the current conversation-owned task');}
   else{const owned=task.authoring?.projectId||task.projectId,requested=args.project_id||args.spec?.project_id;if(!owned||requested!==owned)throw Error('Scientific tools can access only the current conversation project');}
  }
  const blocked=new Set(value.blocked_project_ids),runs=new Set(value.blocked_run_ids),workspace=args.workspace_id||args.task_id,project=args.project_id||args.spec?.project_id;
  if(project&&blocked.has(project)||workspace&&value.bindings.some(b=>b.workspace_id===workspace&&!b.allowed))throw Error('Private CV sharing is required for the exact selected provider');
  if(args.run_id&&runs.has(args.run_id))throw Error('This run contains a private CV not shared with the selected provider');
  if(['discovery','ssh'].includes(kind)&&(blocked.size||runs.size))throw Error('Global scientific discovery includes an unshared private workflow; select a permitted current workflow');
  if(kind==='current'&&name!=='propose_custom_cv'&&args.workspace_id!==task.id)throw Error('Read only the active conversation-owned workspace');
   const root=canonical(task?.authoring?.inputRoot),privatePaths=[...privateRoots(value),...value.blocked_paths];
   const localInput=name==='find_local_input_files'?args.directory:name==='import_workflow_input'?args.local_file:undefined;
   const inspectedArgs=typeof localInput==='string'?{path:linuxPath(localInput)}:args;
   const requestPaths=pathsIn(inspectedArgs,root);if(['read_project_input','write_project_input','read_run_input','read_artifact','read_cluster_input','read_cluster_result'].includes(name)&&typeof args.name==='string')requestPaths.push(...pathsIn({path:args.name},root));if(object(args.spec?.inputs))for(const file of Object.values(args.spec.inputs))requestPaths.push(...pathsIn({path:file},root));
  for(const file of requestPaths){if(protectedPath(file)||privatePaths.some(p=>within(file,p)))throw Error('Generic scientific tools cannot read private-library, credential or unshared project paths');}
  const allowed=value.bindings.filter(b=>b.allowed);for(const file of requestPaths){for(const binding of allowed){const marker='/projects/'+binding.project_id+'/inputs',known=binding.paths.find(p=>p.includes(marker)),at=known?.indexOf(marker),projectRoot=at>=0?known.slice(0,at+marker.length):null;if(!projectRoot||!within(file,projectRoot))continue;const selected=task?selectedFiles(task):new Set();const generated=name==='write_project_input'&&root&&within(file,root)&&file===(absolute(args.name)?args.name:path.posix.join(root,args.name||''))||name==='render_pygas_workflow'&&root&&within(file,root)&&['pt_path','pt2_path','manifest_path','workflow_path'].some(key=>{const v=args.graph?.settings?.[key];return typeof v==='string'&&file===(absolute(v)?v:path.posix.join(root,v));});if(!task||binding.workspace_id!==task.id||!(selected.has(file)||binding.paths.includes(file)||generated))throw Error('Private scientific inputs must belong to the current conversation and exact selected/current composition files');}}
  if(provider==='deepseek')deepseek(name,args,kind,task);
  return {task,kind,policy:value,definitionOnly};
 }
 return {
  async assertTask(task,provider){if(!PROVIDERS.includes(provider))throw Error('Invalid scientific provider');const value=await policy(provider);checkTask(task,provider,value);return {definitionOnly:definitionOnlyScope(task,value)};},
  async assertEvidence(provider,{task,projectId,file,runId}){
   if(!PROVIDERS.includes(provider))throw Error('Invalid scientific provider');
   const value=await policy(provider);
   if(task)checkTask(task,provider,value);
   if(definitionOnlyScope(task,value)||value.blocked_project_ids.includes(projectId)||value.blocked_run_ids.includes(runId)||
    typeof file==='string'&&(protectedPath(file)||[...privateRoots(value,true),...value.blocked_paths].some(root=>within(file,root))))throw Error('当前模型没有此项科学证据的共享许可。');
  },
  async filterTools(tools,provider,scope){
   // Native MCP initializes before a fresh conversation receives its ID.
   // Publish classified interface schemas in that current bootstrap lease;
   // remote privacy reads and all tool calls still require their own context.
   if(PROVIDERS.includes(provider)&&!activeTasks.get(provider)&&scope?.provider===provider&&scope.threadId===null&&scope.checkCurrent?.()===true)return tools.filter(tool=>Object.hasOwn(SCIENTIFIC_TOOL_ACCESS,tool.name)||sharedTerminalToolAllowed(tool.name));
   const terminalTools=()=>{try{terminalLease(provider,scope);return tools.filter(tool=>sharedTerminalToolAllowed(tool.name));}catch{return [];}};
   const scientific=tools.filter(tool=>!sharedTerminalToolAllowed(tool.name));if(!scientific.length)return terminalTools();
   try{let task=taskFor(provider);if(scope?.taskId){const owned=records.read(scope.taskId);if(owned.provider!==provider||owned.id!==scope.taskId)throw Error('Untrusted tool inventory context');task=owned;}const value=await policy(provider),permitted=new Set([...(definitionOnlyScope(task,value)?scientific.filter(tool=>definitionToolAllowed(tool.name)):scientific),...terminalTools()]);return tools.filter(tool=>permitted.has(tool));}
   catch(error){const independent=terminalTools();if(independent.length)return independent;throw error;}
  },
  async before(name,args,provider,scope){if(sharedTerminalToolAllowed(name)){if(!object(args))throw Error('Invalid shared terminal arguments');terminalLease(provider,scope);return {name,provider,kind:'terminal',scope};}const {task,kind,definitionOnly}=await check(name,args,provider);if(executionTools.has(name)&&(!scope||scope.provider!==provider||scope.threadId!==task?.threadId||scope.taskId!==task?.id||scope.checkCurrent?.()!==true))throw Error('Execution requires the exact current provider/conversation/workflow lease');return {name,args:structuredClone(args),provider,kind,definitionOnly,taskId:task?.id||null,owner:identity(task),previousCustom:task?.customCv?structuredClone(task.customCv):null};},
  async after(token,result){if(!token)throw Error('Missing scientific access token');if(token.kind==='terminal'){if(!sharedTerminalToolAllowed(token.name))throw Error('Unclassified terminal tool');terminalLease(token.provider,token.scope);return;}const task=taskFor(token.provider);if(identity(task)!==token.owner)throw Error('Conversation changed before the scientific result was returned');let value=parsedResult(result);if(soleMetadataResult(result)&&draftAcknowledgement(token,value,task)){await policy(token.provider);const current=taskFor(token.provider);if(identity(current)!==token.owner||!draftAcknowledgement(token,value,current))throw Error('Private proposal acknowledgement changed before return');if(token.definitionOnly)definitionToolResult(token.name,token.args,result,current);return;}
   const checked=await check(token.name,token.args,token.provider);if(identity(taskFor(token.provider))!==token.owner)throw Error('Conversation changed during the private access check');
   if(token.definitionOnly&&token.kind!=='public'){definitionToolResult(token.name,token.args,result,task);value=parsedResult(result);}if(!value)return;if(token.name==='list_environments'&&redactRegisteredSkillPaths(value)&&Array.isArray(result?.content)){result.content.find(c=>c.type==='text').text=JSON.stringify(value);}
   // Response identities are checked independently of caller-supplied identities.
   if(token.kind!=='public'){const access=checked.policy;if(value.project_id&&access.blocked_project_ids.includes(value.project_id)||value.id&&access.blocked_run_ids.includes(value.id))throw Error('Scientific result belongs to an unshared private workflow');for(const file of pathsIn(value,canonical(task?.authoring?.inputRoot))){if(protectedPath(file)||[...privateRoots(access),...access.blocked_paths].some(p=>within(file,p)))throw Error('Scientific result contains protected private paths');}}
    if(task&&['copy_project_inputs','import_workflow_input'].includes(token.name)){
    const latest=taskFor(token.provider);
    if(identity(latest)!==token.owner||!Array.isArray(value.files))throw Error('Conversation changed before recording the workspace copies');
    const copies=value.files,paths=new Set(copies.map(file=>file.path));
    const retained=(latest.authoring.imports||[]).filter(file=>!paths.has(file.path));
    const copiedSources=new Set(copies.map(file=>file.source));
    latest.authoring={...latest.authoring,imports:[...retained,...copies].slice(-128),
     pendingInputs:(latest.authoring.pendingInputs||[]).filter(source=>!copiedSources.has(source))};
    records.save(latest);
   }
   if(task&&['write_project_input','create_structure','import_materials_project'].includes(token.name)&&hash(value.sha256)){const root=canonical(task.authoring?.inputRoot),file=canonical(value.path);if(root&&file&&file!==root&&within(file,root)&&(token.args.project_id===(task.authoring?.projectId||task.projectId))){const latest=taskFor(token.provider);if(identity(latest)!==token.owner)throw Error('Conversation changed before recording generated input');latest.authoring={...latest.authoring,generatedInputs:[...new Set([...(latest.authoring.generatedInputs||[]),file])].slice(-128)};records.save(latest);}}
  },
 };
}
export function composeToolGuards(...guards){return {
 async filterTools(tools,provider,scope){let selected=tools;for(const guard of guards)if(guard.filterTools)selected=await guard.filterTools(selected,provider,scope);return selected;},
 async before(name,args,provider,scope){const tokens=[];try{for(const guard of guards)tokens.push({guard,token:await guard.before?.(name,args,provider,scope)});return tokens;}catch(error){for(const {guard,token}of tokens)guard.cancel?.(token);throw error;}},
 async after(tokens,result){try{for(const {guard,token}of tokens||[])await guard.after?.(token,result);}catch(error){for(const {guard,token}of tokens||[])guard.cancel?.(token);throw error;}},
 cancel(tokens){for(const {guard,token}of tokens||[])guard.cancel?.(token);},
};}
