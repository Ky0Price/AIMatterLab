// Manual acceptance only. Build the current renderer first (pnpm run build), then use:
//   node scripts/native-ice-workflow-review.mjs --probe
//   node scripts/native-ice-workflow-review.mjs --run [--enter]  # exactly one ordinary send
//   node scripts/native-ice-workflow-review.mjs --inspect run-XXXXXX [--edit STEP FIELD]
// Use a focused local desktop with an already authorized Codex subscription.
// Probe only observes the account/catalog; inspect never sends a model turn.
// Receipts and screenshots stay in .studio/native-ice-workflow-review/run-*.
// No dependency on studio-acceptance's WSL worker, verification fixtures, or DSH.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {ChildProcess} from 'node:child_process';
import {AsyncLocalStorage} from 'node:async_hooks';
import {desktopRoot, resolveDesktopBinary} from './desktop-launch.mjs';
import {mainPreloadBinding, nativeRendererEvidence} from './native-conversation-check.mjs';
import {workflowDraftToolName} from '../contracts/agent/managed-compute-capabilities.mjs';
import {deploymentField} from '../contracts/compute/deployment.mjs';
import {engineContracts} from '../contracts/tools/engine-contracts.mjs';
import {projectRoadmapDisplayGroups, validateRoadmap} from '../contracts/workflows/roadmap.mjs';
import {fieldPath, isFieldKey, isWorkflowReferenceKey, parameterValue, setParameter} from '../contracts/workflows/task-fields.mjs';
import {redactTranscriptText} from '../contracts/agent/transcript-sanitizer.mjs';
import {workspaceContextHeader} from '../contracts/agent/user-message.mjs';

export const ICE_PROMPT='请从零开始，仅保存冰 Ih 和液水两相法估算熔点的工作流程，给出可修改的多个温度点及判据，记录真实依赖；不执行、不连接系统、不读取真实资产、不创建或提交任何作业，不要报物理结果。';
const MODEL='gpt-6.2-sol', EFFORT='high', PROVIDER='codex';
const PRODUCT_ROUTE='codex-subscription';
const HERE=fileURLToPath(import.meta.url), ROOT=fs.realpathSync(desktopRoot);
const SCHEMA=2, SIZES=[[1500,940],[1000,760]], MAX_STAGES=20;
const CONNECTION_PHASES=['connect','observe','send','reopen','edit'];
const PROMPT_HASH=sha(ICE_PROMPT);
const LISTS=['conversation.list','task.list','workflow.list'];
const STATE_READS=new Set(['state','frontendFsm.read','diagnostics.performance','codex.envImport.pending',
 'conversation.activity.list','conversation.groups','updates.status','task.list','conversation.list','workflow.list',
 'worker.status','compute.resource.status','compute.managed.snapshot','compute.terminalApproval.pending',
 'models.profiles.list','scientific.skills','skills.catalog','tools.packages.list','tools.configurations.list','tools.configurations.context',
 'diagnostics.frontendError']);
const IN_SCOPE_READS=new Set(['task.toolDisplay','task.nativeParameters.read','task.roadmap.list','task.pygas.read',
 'conversation.history.page','conversation.history.locate','conversation.history.directory','conversation.history.detail','conversation.history.inputs',
 'conversation.approvals','conversation.approvalMode.read','tools.workflows.context','tools.workflows.list']);
const CODEX_READ=new Set(['initialize','model/list','config/read','skills/list','mcpServerStatus/list','account/read','account/rateLimits/read']);
const MCP_READ=new Set(['initialize','ping','resources/list','resources/templates/list','tools/list','notifications/initialized']);
const id=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9_.:-]{0,199}$/i.test(v);
const flag=v=>v===true;
const arr=v=>Array.isArray(v)?v:[];
const obj=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const keys=(v,...allowed)=>obj(v)&&Object.keys(v).every(key=>allowed.includes(key));
const hashId=v=>id(v)?sha(v):null;
const requestId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{8,128}$/.test(v);
const sameOwner=(v,owner)=>!!owner&&v?.provider===PROVIDER&&v.threadId===owner.threadId;
const targetModel=v=>v?.model===MODEL&&v?.effort===EFFORT;
const noThread=(v,owner)=>v.threadId===undefined||v.threadId===owner?.threadId;
const textInput=v=>Array.isArray(v)&&v[0]?.text===ICE_PROMPT&&v.every(i=>i?.type==='text'&&typeof i.text==='string');
const unprivileged=p=>!p.serviceTier&&!p.serviceTierForTurn&&p.outputSchema===undefined&&
 (p.approvalPolicy===undefined||['never','on-request'].includes(p.approvalPolicy));
const plainTag=v=>typeof v==='string'&&/^[a-zA-Z][a-zA-Z0-9._/:\-]{0,63}$/.test(v)?v:'unrecognized';
const safeDiagnostic=v=>typeof v==='string'&&/^(?:STUDIO_CODEX_[A-Z_]+|[a-z]+(?:_[a-z]+)+|missing|incompatible|invalid)$/.test(v)&&v.length<=64?v:undefined;
const violationEvents=['denied','forbidden-native-activity','unexpected-native-thread','unexpected-native-turn'];
const inspectionDisqualifiers=[...violationEvents,'provider-request','route-changed','provider-disconnected'];
const ms=()=>new Date().toISOString();

function sha(value){return createHash('sha256').update(value).digest('hex');}
function text(value){
 // Only bounded, deliberately selected display labels/descriptions enter the receipt.
 // Strip paths, URLs, email, obvious identities/tokens and control/bidi characters.
 return typeof value==='string'?redactTranscriptText(value).slice(0,1500)
  .replace(/[\w.!#$%&'*+/=?^`{|}~-]+@[\w.-]+\.[a-z]{2,}/gi,'[email]')
  .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/)[^\s，；。<>"']+/gi,'[address]')
  .replace(/(?:[a-z]:[\\/]|\\\\|(?:~|\.|(?<=\s)|^)\/)[^\s，；。<>"']+/gi,'[path]')
  .replace(/\b(?:eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_.-]+|[A-Za-z0-9_-]{52,})\b/g,'[redacted]')
  .replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,420):undefined;
}
function safeId(value){return id(value)&&value.length<=80&&!/^(?:sk-|gh[pousr]_)/i.test(value)?value:'[identifier]';}
export function parseArgs(args){
 if(args.length===1&&args[0]==='--probe')return {mode:'probe'};
 if(args[0]==='--run'&&(args.length===1||args.length===2&&args[1]==='--enter'))return {mode:'run',gesture:args.length===2?'Enter':'click'};
 if((args.length===2||args.length===5)&&args[0]==='--inspect'&&/^run-[a-zA-Z0-9]{6}$/.test(args[1])){
  if(args.length===2)return {mode:'inspect',run:args[1]};
  if(args[2]==='--edit'&&id(args[3])&&isFieldKey(args[4]))return {mode:'inspect',run:args[1],edit:{step:args[3],field:args[4]}};
 }
 throw Error('Usage: --probe | --run [--enter] | --inspect run-XXXXXX [--edit STEP FIELD] (no external profile/path)');
}

// Harness policy only. Main's preload, sender checks, handlers, authorization and
// MCP methods below remain real. No route responses or events are synthesized.
export function ipcAllowed(name,v,{mode,arm={},owner,used={}}){
 if(!obj(v))return false;
 if(STATE_READS.has(name))return true;
 if(IN_SCOPE_READS.has(name)){
  if(!owner)return false;
  if([v.taskId,v.task_id].some(key=>key!==undefined&&key!==owner.taskId))return false;
  if(v.conversationId!==undefined&&v.conversationId!==PROVIDER+':'+owner.threadId)return false;
  return noThread(v,owner)&&(v.provider===undefined||v.provider===PROVIDER);
 }
 switch(name){
 case 'onboarding.progress': return mode!=='inspect'&&arm.phase==='start'&&keys(v,'page')&&v.page==='complete';
 // Normal provider preference only: do not change cwd, credentials, approval, or tools.
 case 'settings': return mode!=='inspect'&&['new-chat','connect'].includes(arm.phase)&&keys(v,'agentProvider')&&v.agentProvider===PROVIDER;
 case 'conversation.select': return v.new===true?mode!=='inspect'&&keys(v,'new','provider')&&
  (v.provider===undefined||v.provider===PROVIDER)&&arm.phase==='new-chat':keys(v,'id')&&!!owner&&v.id===PROVIDER+':'+owner.threadId;
 case 'conversation.activity.markRead': return sameOwner(v,owner)&&keys(v,'provider','threadId','receiptId')&&id(v.receiptId);
 case 'worker.restore': return keys(v,'scope')&&v.scope==='global'||!!owner&&(keys(v,'taskId')&&!!owner.taskId&&v.taskId===owner.taskId||keys(v,'conversationId')&&v.conversationId===PROVIDER+':'+owner.threadId);
 case 'task.read': return keys(v,'id')&&!!owner?.taskId&&v.id===owner.taskId;
 case 'agent.queue': return keys(v,'action','provider','threadId','pendingId')&&v.action==='read'&&sameOwner(v,owner)&&
  (v.pendingId===undefined||requestId(v.pendingId));
 case 'codex.envImport.decide': return mode!=='inspect'&&arm.phase==='connect'&&keys(v,'requestId','mode','useModelDefaults','useSystemProxy')&&id(v.requestId)&&
  v.mode==='none'&&[v.useModelDefaults,v.useSystemProxy].every(value=>value===undefined||value===false);
 case 'agent.connect': return keys(v,'provider','repairTools','threadId')&&v.provider===PROVIDER&&(v.repairTools===false||v.repairTools===undefined)&&
  (arm.phase==='connect'&&v.threadId===undefined||['reopen','edit'].includes(arm.phase)&&sameOwner(v,owner));
 case 'agent.account': return keys(v,'provider')&&v.provider===PROVIDER;
 case 'agent.tools': return keys(v,'provider','threadId')&&v.provider===PROVIDER&&noThread(v,owner);
 case 'agent.rpc': {
  const p=v.params??{};
  if(v.provider!==PROVIDER||!obj(p))return false;
  if(v.method==='model/list'||v.method==='account/rateLimits/read')return noThread(p,owner);
  if(['thread/read','thread/resume'].includes(v.method))return !!owner&&p.threadId===owner.threadId&&p.path===undefined&&p.history===undefined&&
   unprivileged(p)&&keys(p,'threadId','includeTurns','excludeTurns','model');
  if(v.method==='turn/interrupt')return !!owner?.turnId&&!owner.completed&&p.threadId===owner.threadId&&p.turnId===owner.turnId;
  if(mode!=='run'||arm.phase!=='send'||!used.subscription)return false;
  if(v.method==='thread/start')return !used.uiThread&&!owner&&keys(p,'model')&&p.model===MODEL;
  return v.method==='turn/start'&&!used.uiTurn&&!!owner&&!owner.completed&&p.threadId===owner.threadId&&keys(v.source,'kind')&&v.source.kind==='composer-send'&&
   keys(p,'studioTurnRequestId','planningMode','reviewMode','threadId','input','model','effort')&&
   targetModel(p)&&p.planningMode===false&&p.reviewMode===false&&requestId(p.studioTurnRequestId)&&textInput(p.input)&&
   (p.input.length===1||p.input.length===2&&p.input[1].text.startsWith(workspaceContextHeader+'\n'));
 }
 case 'conversation.remember': return mode==='run'&&arm.phase==='send'&&sameOwner(v,owner)&&
  keys(v,'provider','threadId','projectId','groupId','intent','planningMode')&&v.projectId==null&&v.groupId==null&&
  (v.planningMode===false||v.planningMode===undefined)&&v.intent===ICE_PROMPT;
 case 'agent.respond': {
  const reply=v.result;
  return mode==='run'&&['send','halt'].includes(arm.phase)&&sameOwner(v,owner)&&owner.pendingRequest!==undefined&&v.id===owner.pendingRequest&&(
   keys(reply,'decision')&&reply.decision==='decline'||keys(reply,'action','content')&&reply.action==='decline'&&reply.content===null||
   keys(reply,'permissions','scope')&&keys(reply.permissions)&&reply.scope==='turn');
 }
 case 'task.edit': {
  const edit=arm.edit;
  return mode!=='probe'&&arm.phase==='edit'&&!!edit&&!!owner?.taskId&&keys(v,'id','changes')&&v.id===owner.taskId&&
    !used.editNonces?.has(edit.nonce)&&isFieldKey(edit.field)&&keys(v.changes,edit.field)&&
    Object.hasOwn(v.changes,edit.field)&&Number.isFinite(edit.value)&&v.changes[edit.field]===edit.value;
 }
 default:return false;
 }
}

export function nativeRpcAllowed(method,p,{mode,arm={},owner,used={},cwd}){
 if(!obj(p))return false;
 if(CODEX_READ.has(method))return noThread(p,owner)&&!(method==='account/read'&&p.refreshToken===true);
 // Production's existing subscription handoff only. This guard does not inspect tokens.
 // Reopening the conversation may also rehydrate that same authorized subscription.
 if(method==='account/login/start')return p.type==='chatgptAuthTokens'&&CONNECTION_PHASES.includes(arm.phase);
 const owned=!!owner&&p.threadId===owner.threadId;
 if(['thread/read','thread/turns/list','thread/items/list'].includes(method))return owned&&p.path===undefined;
 if(method==='thread/resume')return owned&&!!cwd&&p.cwd===cwd&&p.sandbox==='read-only'&&p.path===undefined&&p.history===undefined&&unprivileged(p);
 if(method==='turn/interrupt')return owned&&!!owner.turnId&&!owner.completed&&p.turnId===owner.turnId;
 if(mode!=='run'||arm.phase!=='send'||!used.subscription||!cwd||p.cwd!==cwd||!unprivileged(p))return false;
 if(method==='thread/start')return !!used.uiThread&&!used.nativeThread&&!owner&&p.model===MODEL&&p.sandbox==='read-only'&&
  p.ephemeral!==true&&p.path===undefined&&p.history===undefined&&p.dynamicTools===undefined;
 return method==='turn/start'&&!!used.uiTurn&&!used.nativeTurn&&owned&&!owner.completed&&!owner.disconnected&&targetModel(p)&&
  p.sandboxPolicy?.type==='readOnly'&&p.sandboxPolicy.networkAccess===false&&textInput(p.input);
}

export function mcpAllowed(body,{mode,arm={},owner,scope,used={},bundledRoutes=new Map()}){
 if(body?.jsonrpc!=='2.0')return false;
 if(MCP_READ.has(body.method))return true;
 if(body.method!=='tools/call'||!(typeof body.id==='string'||Number.isSafeInteger(body.id)))return false;
 const {name,arguments:args={}}=body.params??{};
 return toolAllowed(name,args,{mode,arm,owner,scope,used,bundledRoutes});
}
function toolAllowed(name,args,{mode,arm,owner,scope,used,bundledRoutes}){
 if(mode!=='run'||arm.phase!=='send'||!used.nativeTurn||!sameOwner(scope,owner)||scope.isSubagent||!scope.sessionId||
  !owner.turnId||owner.completed||owner.rerouted||owner.disconnected||owner.pendingRequest!==undefined)return false;
 if(name===workflowDraftToolName)return obj(args)&&!scope.taskId&&!owner.taskId&&!used.saveInFlight;
 if(name==='lookup_user_interface_guide')return keys(args,'query','operation_id','limit');
 if(name==='inspect_workflow_presets')return keys(args,'engine','scheduler');
 if(name==='scientific_skill_catalog')return keys(args);
 if(name==='search_software_docs')return keys(args,'software','version','sources')&&[undefined,'bundled'].includes(args.sources);
 if(name==='read_scientific_skill'){
  const route=bundledRoutes.get(args?.function_id);
  return keys(args,'function_id','document_id')&&!!route&&(args.document_id===undefined?route.defaultLocal:route.documents.has(args.document_id));
 }
 return false;
}

export function firstSaveReceipt(value){
 return value?.isError===false&&value.content?.[0]?.type==='text'&&parseFirstSave(value.content[0].text);
}
function parseFirstSave(text){
 try{
  const v=JSON.parse(text);
  return v?.status==='draft'&&v.kind==='task-parameters'&&id(v.task_id)&&v.id===v.task_id&&
   Number.isSafeInteger(v.parameter_revision)&&v.parameter_revision>0&&typeof v.has_roadmap==='boolean'?v:null;
 }catch{return null;}
}

// These are observations over the saved data, not proof that the scientific
// strategy or numeric values are valid. Keep the designer's review independent.
export function summarizeDraft(task){
 const missing=[];let plan;
 try{plan=validateRoadmap(task?.roadmap);}catch{missing.push('valid-roadmap');}
 const forms=arr(task?.steps).flatMap(step=>arr(step?.fields).map(field=>({step:step.id,key:field.key,label:text(field.label),unit:text(field.unit),type:safeId(field.type),
  referenceOnly:flag(field.reference_only),description:text(field.description),value:isFieldKey(field.key)&&typeof parameterValue(task.parameters,field.key)==='number'?parameterValue(task.parameters,field.key):undefined})));
 if(!obj(task?.parameters)||!Object.keys(task.parameters).length||!forms.length)missing.push('parameter-values-and-forms');
 if(!plan?.steps.length)missing.push('roadmap-steps');
 if(!plan?.inputs.length)missing.push('initial-inputs');
 if(!plan?.outputs.length)missing.push('final-outputs');
 const edges=[], roots=[], outputs=[], gaps=[];
 if(plan){
  const produced=new Map(), used=new Map();
  for(const step of plan.steps){
   for(const {port,resource} of step.outputs)produced.set(resource,{step:step.id,port});
   for(const {port,resource} of step.inputs){if(!used.has(resource))used.set(resource,[]);used.get(resource).push({step:step.id,port});}
  }
  const endpoint=v=>({step:safeId(v.step),port:safeId(v.port)});
  for(const [resource,consumers] of used){
   if(produced.has(resource))edges.push({resource:safeId(resource),producer:endpoint(produced.get(resource)),consumers:consumers.map(endpoint)});
   else if(!plan.inputs.includes(resource))gaps.push({resource:safeId(resource),reason:'consumed-without-producer-or-initial-input'});
  }
  for(const resource of plan.inputs){
   const entry=plan.resources.find(row=>row.id===resource), consumers=used.get(resource)??[];
   roots.push({resource:safeId(resource),label:text(entry?.label),binding:entry?.field?safeId(entry.field):null,consumers:consumers.map(endpoint),
    // Missing declarations are allowed, never assert that an asset was observed.
    valueDeclared:!!entry?.field&&parameterValue(task.parameters,entry.field)!=null});
   if(!consumers.length)gaps.push({resource:safeId(resource),reason:'unused-initial-input'});
  }
  for(const resource of plan.outputs){
   const producer=produced.get(resource);
   outputs.push({resource:safeId(resource),producer:producer?endpoint(producer):null});
   if(!producer)gaps.push({resource:safeId(resource),reason:'unproduced-final-output'});
  }
 }
 if(!edges.length)missing.push('producer-consumer-edges');
 if(gaps.length)missing.push('unresolved-data-links');
 const {groups,temperatures,targets}=temperatureTargets(task,plan);
 if(!targets.length)missing.push('multiple-independent-editable-saved-temperature-points');
 // Semantic groups are optional presentation, not proof of execution or an edit prerequisite.
 const grouping={status:!plan?'unconfirmed':targets.some(target=>target.group!==null)?'observed':groups.length?'no-suitable-temperature-group':'not_applicable'};
 if(task?.request!==ICE_PROMPT)missing.push('exact-request-readback');
 return {status:missing.length?'incomplete':'structurally-observed',missing,gaps,scientificReview:'needs-human-review',
  requestMatches:task?.request===ICE_PROMPT, parameterRevision:task?.parameterRevision??null,
  parameterKeys:Object.keys(task?.parameters??{}).map(safeId),missingFields:arr(task?.missingFields).map(text),
  forms:forms.map(f=>({...f,step:safeId(f.step),key:safeId(f.key)})),roots,edges,outputs,
  resourceLabels:(plan?.resources??[]).map(r=>({id:safeId(r.id),label:text(r.label),basis:safeId(r.basis),requirements:arr(r.requirements).map(text)})),
  steps:(plan?.steps??[]).map(s=>({id:safeId(s.id),tool:safeId(s.tool),label:text(s.label),scope:s.parameter_field?safeId(s.parameter_field):null,
   notes:arr(s.notes).map(text),dependsOn:arr(s.depends_on).map(safeId),inputs:s.inputs.map(p=>[safeId(p.port),safeId(p.resource)]),outputs:s.outputs.map(p=>[safeId(p.port),safeId(p.resource)])})),
  grouping,groups:groups.map(g=>({id:safeId(g.id),label:text(g.label),members:g.members.map(safeId),primary:g.primary.map(row=>({kind:row.kind,
   label:text(row.label),editable:flag(row.editable),step:safeId(row.step_id??row.source?.step_id),field:row.field?safeId(row.field):null,
   resource:row.resource_id?safeId(row.resource_id):null,note:text(row.text)}))})),
  temperatureCandidates:temperatures.map(({step,key,unit,value})=>{
   const group=targets.find(target=>target.step===step&&target.key===key)?.group;
   return {group:group?safeId(group):null,step:safeId(step),key:safeId(key),unit:text(unit),value};
  })};
}
function temperatureField({key,label,unit}){
 const leaf=key.split('.').at(-1);
 return /^(?:k|kelvin|°c|℃|celsius)$/i.test(unit?.trim()??'')||
  /temperature|温(?:度|点)/i.test(leaf+' '+label)||/(?:^|[_-])temp(?:[_-]|$)/i.test(leaf)||/\btemp\b/i.test(label);
}

const below=(p,base)=>{const rel=path.relative(base,p);return !!rel&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);};
export function codexProcessAllowed(options,profile,phase){
 const [bin,...args]=arr(options?.args),file=options?.file,cwd=options?.cwd;
 if(!CONNECTION_PHASES.includes(phase)||typeof file!=='string'||!/^codex(?:\.exe)?$/i.test(path.basename(file))||bin!==file||
  !arr(options.envPairs).includes('CODEX_HOME='+path.join(profile,'provider-contexts','codex','subscription-home')))return false;
 if(args.length===1&&args[0]==='--version')return !cwd;
 if(typeof cwd!=='string'||!path.isAbsolute(cwd)||!below(cwd,profile))return false;
 const command=args.join(' ');
 if(['features list','mcp list --json','debug models --bundled'].includes(command))return true;
 return args[0]==='app-server'&&args[1]==='--listen'&&args[2]==='stdio://'&&(args.length-3)%2===0&&
  args.slice(3).every((arg,i)=>i%2===0?arg==='-c':typeof arg==='string'&&/^[\w.-]+=/.test(arg));
}
function checkReal(p,type){
 const s=fs.lstatSync(p), norm=v=>process.platform==='win32'?v.toLowerCase():v;
 assert(!s.isSymbolicLink()&&(type==='dir'?s.isDirectory():s.isFile()&&s.nlink===1)&&norm(fs.realpathSync(p))===norm(path.resolve(p)), 'Linked or non-owned acceptance path');
 return p;
}
function localDir(parent,name,create){
 const p=path.join(parent,name);assert(below(p,parent));
 if(create&&!fs.existsSync(p))fs.mkdirSync(p,{mode:0o700});
 return checkReal(p,'dir');
}
function jsonRead(p){return JSON.parse(fs.readFileSync(checkReal(p,'file'),'utf8'));}
function jsonWrite(p,value){fs.writeFileSync(p,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});}
function auditRecords(p){
 const lines=fs.readFileSync(checkReal(p,'file'),'utf8').split('\n');lines.pop();
 return lines.filter(Boolean).map(line=>JSON.parse(line));
}
const sourceBytes=file=>fs.readFileSync(checkReal(path.join(ROOT,...file.split('/')),'file'));
const productionMain='desktop/main.mjs',productionPreload='desktop/preload.cjs';
function fingerprint(){
 const dist=checkReal(path.join(ROOT,'dist','index.html'),'file');
 const assets=checkReal(path.join(ROOT,'dist','assets'),'dir');
 const entries=fs.readdirSync(assets,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name));
 const scripts=entries.filter(entry=>/\.(?:m?js|css)$/.test(entry.name));
 assert(scripts.length,'Build the current renderer before acceptance');
 return {driver:sha(fs.readFileSync(HERE)),main:sha(sourceBytes(productionMain)),preload:sha(sourceBytes(productionPreload)),
  guardedPorts:Object.fromEntries(['scripts/native-conversation-check.mjs','agent/providers/codex.mjs','agent/providers/conversation-agent-hub.mjs',
   'desktop/platform/codex-subscription-runtime.mjs','desktop/platform/codex-isolation.mjs','desktop/platform/codex-model-ceiling.mjs',
   'desktop/platform/codex-roadmap-direction.mjs','agent/sessions/roadmap-delegation.mjs','agent/sessions/requests.mjs',
   'agent/tools/terminal-mcp.mjs','backend/main/workspace/workflow-draft-tool.mjs','backend/main/workspace/task-records.mjs'].map(file=>[file,sha(sourceBytes(file))])),
  renderer:sha(JSON.stringify([sha(fs.readFileSync(dist)),
    ...scripts.map(e=>[e.name,sha(fs.readFileSync(checkReal(path.join(assets,e.name),'file')))])]))};
}

export function iceRendererEvidence({identity,mainBytes,preloadBytes,configuredPreload,paths,renderer,installed}){
 if(sha(mainBytes)!==identity.main)fail('native-main-identity-mismatch','核对实际启动的生产主进程与同一源码指纹。');
 let binding;
 try{binding=mainPreloadBinding(mainBytes.toString('utf8'));}
 catch{fail('native-preload-binding-unverified','核对 desktop/main.mjs 的唯一生产窗口构造与直属 preload 绑定，不使用替代页面。');}
 if(!installed||installed.windowCount!==1||installed.renderer!==renderer||!['userData','sessionData','appData'].every(name=>paths[name]===installed.paths?.[name]))
  fail('native-window-identity-mismatch','核对唯一实际窗口、构建 URL 和专属 profile/session/appData 目录。');
 let evidence;
 try{
  const {preferences,sessionPreloads}=installed;
  assert(preferences?.preload===undefined||typeof preferences.preload==='string'&&path.isAbsolute(preferences.preload),'Invalid runtime preload path');
  evidence=nativeRendererEvidence({preferences,sessionPreloads,configuredPreload,expectedHash:identity.preload,actualHash:sha(preloadBytes)});
 }catch{fail('native-preload-evidence-mismatch','核对真实 preload 的 SHA、运行时路径（若报告）、session preloads 及 renderer 三项隔离。');}
 // Keep the configured path and any reported path checkout-relative in the receipt.
 const {configuredPreload:_,preloadPathReportedByWebPreferences,...details}=evidence;
 return {...details,binding,configuredPreload:productionPreload,preloadPathReportedByWebPreferences:
  preloadPathReportedByWebPreferences===null?null:productionPreload,windows:installed.windowCount};
}
function pathsFor(run){
 return {appData:localDir(run,'app-data',false),userData:localDir(run,'profile',false),sessionData:localDir(run,'session',false)};
}
export function localGuidanceRoutes(){
 const {functions,skills}=JSON.parse(fs.readFileSync(path.join(ROOT,'agent','skills','scientific-skill-map.json'),'utf8'));
 const index=new Map(skills.map(s=>[s.id,s])), routes=new Map();
 // Only this application's bundled guidance, not upstream sources or setup.
 for(const route of functions){
  if(['installation','setup','toolchain'].includes(route.phase))continue;
  const local=arr(route.skills).filter(id=>index.get(id)?.source==='studio');
  if(!local.length)continue;
  const documents=new Set(local.flatMap(id=>{
   const skill=index.get(id);return [...skill.files,...arr(route.reference_files?.[id])].filter(f=>f.endsWith('.md')||f.endsWith('.json')).map(f=>`${skill.folder}/${f}`);
  }));
  routes.set(route.id,{documents,defaultLocal:local.length===route.skills.length||route.ordinary_bundled_fallback===true});
 }
 return routes;
}

// Record only status from production IPC. Capture the Connect attempt when a
// read starts so late passive replies cannot stand in for post-Connect evidence.
export function codexRouteObserver(used,log){
 let connection,attemptN=0;
 return (name,method)=>{
  const connect=name==='agent.connect',account=name==='agent.account',catalog=name==='agent.rpc'&&method==='model/list';
  if(!connect&&!account&&!catalog)return;
  if(connect){
   connection={attempt:++attemptN,status:'pending',accountReads:0};used.subscription=false;
   log('connection-started',{attempt:connection.attempt});
  }
  const attempt=connection,postConnect=attempt?.status==='returned';
  const scope=(connect||postConnect)?{attempt:attempt.attempt}:{};
  const accountRead=(account&&postConnect)?++attempt.accountReads:0;
  return (result,failure)=>{
   if(failure||(catalog&&!Array.isArray(result?.data))){
    log('route-failed',{name,method:catalog?'model/list':undefined,...scope,...(failure??{step:'invalid'})});
    if(!account)return;
   }
   if(connect){
    attempt.status=!obj(result)?'unconfirmed':Object.hasOwn(result,'loginRequired')?'login_required':Object.hasOwn(result,'cliRequired')?'cli_required':'returned';
    log('connection',{...scope,status:attempt.status});
   }else if(account){
    const state=result?.metadataUnavailable===true?'unknown':result?.phase==='signed_out'?'login_required':
     result?.account?.type==='chatgpt'?'subscription':result?.account?'different_account_kind':result?.requiresOpenaiAuth===true?'login_required':'unknown';
    const subscription=state==='subscription',current=!!accountRead&&attempt===connection&&accountRead===attempt.accountReads;
    if(current)used.subscription=subscription;
    log('account-state',{...scope,state,subscription,current});
   }else{
    const target=result.data.filter(row=>row?.model===MODEL);
    log('catalog',{...scope,count:result.data.length,targetOffered:target.length>0,
     highOffered:target.some(row=>arr(row.supportedReasoningEfforts).some(e=>e?.reasoningEffort===EFFORT))});
   }
  };
 };
}

// Installed by a disposable main entry before desktop/main.mjs is imported. The
// product still owns its local, authenticated conversation MCP transport. This
// module does not start an HTTP server or substitute for the actual Codex process.
export async function guardedMain({capture,run,mode,prior}){
 const {app, ipcMain, shell}=await import('electron');
 const base=localDir(localDir(ROOT,'.studio',false),'native-ice-workflow-review',false);
 assert(path.dirname(run)===base&&/^run-[a-zA-Z0-9]{6}$/.test(path.basename(run)),'Expected a harness-owned acceptance run');
 checkReal(run,'dir');
 assert(['probe','run','inspect'].includes(mode)&&(mode==='inspect'?
  path.dirname(capture)===run&&/^inspect-[a-zA-Z0-9]{6}$/.test(path.basename(capture)):capture===run));
 const origin=jsonRead(path.join(run,'run.json'));
 assert(origin.schema===SCHEMA&&origin.name===path.basename(run)&&origin.mode===(mode==='inspect'?'run':mode));
 checkReal(capture,'dir');
 const paths=pathsFor(run);
 assert.equal(process.env.STUDIO_PROFILE_DIR,paths.userData);
 for(const [name,p] of Object.entries(paths))app.setPath(name,p);
 const audit=path.join(capture,'audit.jsonl'),control=path.join(capture,'phase.json');
 const [{CodexBridge},{TerminalMcp},{WorkerClient}]=await Promise.all([
  import('../agent/providers/codex.mjs'),import('../agent/tools/terminal-mcp.mjs'),import('../backend/main/compute/worker.mjs')]);
 const bundledRoutes=localGuidanceRoutes(),toolScope=new AsyncLocalStorage();
 const used={editNonces:new Set()};
 let currentOwner=prior?{...prior,completed:true}:null, liveBridge, denies=0, receiptN=0;
 const arm=()=>jsonRead(control);
 const state=()=>({mode,arm:arm(),owner:currentOwner,used,bundledRoutes});
 const log=(event,data={})=>fs.appendFileSync(audit,JSON.stringify({event,at:ms(),launch:prior?'reopen':'fresh',...data})+'\n');
 const deny=(kind,label)=>{
  const safeLabel=kind==='desktop-mcp'&&(typeof label!=='string'||!/^[a-z][a-z0-9_]{0,62}$/.test(label))?'unrecognized-tool':plainTag(label);
  if(denies++<50)log('denied',{kind,label:safeLabel});
  return new Error('Native ice review blocked an operation outside its acceptance scope');
 };
 log('guard-ready',{mode,prior:!!prior,productionMcpTransport:true});
 for(const method of ['prepareServiceTransport','connect','restore','request']){
  assert.equal(typeof WorkerClient.prototype[method],'function');
  WorkerClient.prototype[method]=function(){throw deny('worker',method);};
 }
 shell.openExternal=()=>{throw deny('desktop','external-open');};
 // Production may query four Windows system proxy flags (reg.exe via a
 // synchronous fixed read). It is not an Agent subprocess or a config import;
 // this guard applies to the asynchronous Provider/worker/terminal launches.
 const spawn=ChildProcess.prototype.spawn;
 ChildProcess.prototype.spawn=function(options){
  if(!codexProcessAllowed(options,paths.userData,arm().phase))throw deny('process','not-isolated-product-codex');
  return spawn.call(this,options);
 };
 const routeReceipt=codexRouteObserver(used,log);
 const register=ipcMain.handle.bind(ipcMain);
 ipcMain.handle=(channel,fn)=>register(channel,async(event,...args)=>{
  const name=channel.startsWith('studio:')?channel.slice(7):channel,v=args[0]??{};
  const s=state();if(!ipcAllowed(name,v,s))throw deny('renderer-ipc',name==='agent.rpc'?'rpc/'+plainTag(v.method):name);
  if(name==='agent.rpc'&&v.method==='thread/start')used.uiThread=true;
  if(name==='agent.rpc'&&v.method==='turn/start'){
   used.uiTurn=true;
   log('composer-rpc',{request:hashId(v.params.studioTurnRequestId),thread:hashId(v.params.threadId),promptSha256:PROMPT_HASH,model:MODEL,effort:EFFORT,gestureVerified:true});
  }
  if(name==='task.edit')used.editNonces.add(s.arm.edit.nonce);
  const receipt=routeReceipt(name,v.method);
  let result;
  try{result=await fn(event,...args);}catch(error){
   // Never record arbitrary exceptions, paths, or provider output.
   const diagnostic={code:safeDiagnostic(error?.code),step:safeDiagnostic(error?.readiness?.status??error?.failure)};
   if(receipt)receipt(undefined,diagnostic);
   else if(name==='agent.rpc'&&['thread/start','turn/start','thread/resume'].includes(v.method))log('route-failed',{name,method:plainTag(v.method),...diagnostic});
   throw error;
  }
  receipt?.(result);
  if(name==='codex.envImport.decide')log('import-policy',{mode:'none'});
  if(name==='agent.queue')log('queue-read',{thread:hashId(v.threadId),items:Array.isArray(result?.queue?.items)?result.queue.items.length:null});
  if(name==='agent.respond')log('approval-declined');
  if(name==='task.edit')log('local-edit',{task:hashId(v.id),revision:result?.parameterRevision??null});
  return result;
 });
 // One native wire gate catches a second send (including a classifier or
 // replay) without changing normal request assembly, results, or permissions.
 const send=CodexBridge.prototype.send,receive=CodexBridge.prototype.receive;
 let threadReply,turnReply;
 CodexBridge.prototype.send=function(message){
  const {method,id:rpcId,params={}}=message;
  if(method==='initialized'&&rpcId===undefined||method===undefined)return send.call(this,message);
  const cwd=this.isolation?.cwd,s=state();
  if(this.isolation?.directionOnly||!nativeRpcAllowed(method,params,{...s,cwd:cwd&&below(cwd,paths.userData)?cwd:undefined}))
   throw deny('provider-rpc',this.isolation?.directionOnly?'classifier':method);
  if(method==='thread/start'){
   used.nativeThread=true;threadReply=rpcId;liveBridge=this;
   this.on('event',event=>{
    if(event.method!=='studio/codexDisconnected')return;
    if(liveBridge===this&&!currentOwner?.completed&&arm().phase==='send'){
     if(currentOwner)currentOwner.disconnected=true;
     log('provider-disconnected',{reason:safeDiagnostic(event.params?.reason)});
    }
   });
  }
  if(method==='turn/start'){
   if(this!==liveBridge)throw deny('provider-rpc','first-thread-bridge-changed');
   used.nativeTurn=true;turnReply=rpcId;
  }
  const sent=send.call(this,message);
  if(method==='turn/start')log('adapter-dispatch',{thread:hashId(params.threadId),promptSha256:PROMPT_HASH,model:MODEL,effort:EFFORT,
   cwd:'isolated-product-context',readOnly:true});
  return sent;
 };
 CodexBridge.prototype.receive=function(message){
  if(this!==liveBridge)return receive.call(this,message);
  const {method,params:p={},result,id:rpcId}=message,item=p.item;
  if(!method&&rpcId!==undefined){
   if(rpcId===threadReply){
    threadReply=undefined;
    const thread=result?.thread,pristine=Array.isArray(thread?.turns)&&thread.turns.length===0;
    if(id(thread?.id)&&pristine&&result.model===MODEL){
     currentOwner={threadId:thread.id};log('native-thread-created',{thread:hashId(currentOwner.threadId),turns:0,cwd:'isolated-product-context'});
    }else if(result)log('unexpected-native-thread',{hasThreadId:id(thread?.id),pristine,modelMatches:result.model===MODEL});
   }else if(rpcId===turnReply){
    turnReply=undefined;
    const turn=result?.turn;
    if(id(turn?.id)&&(!currentOwner.turnId||currentOwner.turnId===turn.id)){
     currentOwner.turnId=turn.id;log('adapter-ack',{thread:hashId(currentOwner.threadId),turn:hashId(turn.id)});
    }else if(result)log('unexpected-native-turn');
   }
  }
  if(used.nativeTurn&&currentOwner&&p.threadId===currentOwner.threadId){
   const {threadId}=currentOwner,acceptTurn=turn=>id(turn)&&(!currentOwner.turnId||turn===currentOwner.turnId);
   if(method==='turn/started'&&acceptTurn(p.turn?.id)){
    currentOwner.turnId=p.turn.id;log('turn-started',{thread:hashId(threadId),turn:hashId(p.turn.id)});
   }else if(method==='turn/started')log('unexpected-native-turn');
   if(method==='turn/completed'&&p.turn?.id&&acceptTurn(p.turn.id)){
    currentOwner.turnId=p.turn.id;currentOwner.completed=true;
    log('turn-completed',{thread:hashId(threadId),turn:hashId(p.turn.id),status:plainTag(p.turn.status),hasError:!!p.turn.error});
   }
   if(method==='item/completed'&&acceptTurn(p.turnId)&&item?.type==='agentMessage'&&typeof item.text==='string'&&item.text.trim())
    log('model-output',{thread:hashId(threadId),turn:hashId(p.turnId),nonempty:true});
   if(rpcId!==undefined&&['item/commandExecution/requestApproval','item/fileChange/requestApproval','item/permissions/requestApproval','item/tool/requestUserInput','mcpServer/elicitation/request','execCommandApproval','applyPatchApproval'].includes(method)){
    currentOwner.pendingRequest=rpcId;log('provider-request',{kind:method});
   }
   if(method==='item/started'&&['commandExecution','fileChange','imageView','imageGeneration','collabAgentToolCall','subAgentActivity'].includes(item?.type))
    log('forbidden-native-activity',{kind:plainTag(item.type)});
   if(method==='item/started'&&item?.type==='webSearch')log('provider-public-search');
  }
  if(used.nativeTurn&&method==='model/rerouted'&&(!p.threadId||p.threadId===currentOwner?.threadId)){
   currentOwner.rerouted=true;log('route-changed');
  }
  return receive.call(this,message);
 };
 // Gate authenticated tool dispatch, not the HTTP request/response streams.
 // Inventory/initialization and the real tool result stay entirely production-owned.
 const start=TerminalMcp.prototype.start,configuredMcp=new WeakSet();
 TerminalMcp.prototype.start=function(...args){
  if(!configuredMcp.has(this)){
   configuredMcp.add(this);
   const call=async(name,input,scope,run)=>{
    if(!toolAllowed(name,input,{...state(),scope}))throw deny('desktop-mcp',name);
    const {threadId,turnId}=currentOwner,sequence=++receiptN,isSave=name===workflowDraftToolName;
    log('tool-dispatch',{name,thread:hashId(threadId),turn:hashId(turnId),sequence});
    if(isSave)used.saveInFlight=true;
    let saved=false;
    try{
     const result=await run();
     if(isSave){
      const value=firstSaveReceipt(result);
      if(value&&currentOwner?.threadId===threadId&&currentOwner.turnId===turnId){
       currentOwner.taskId=value.task_id;saved=true;
       log('first-save',{name,thread:hashId(threadId),turn:hashId(turnId),sequence,task:hashId(value.task_id),
        revision:value.parameter_revision,hasRoadmap:flag(value.has_roadmap)});
      }
     }else log('tool-returned',{name,sequence,hasResult:result!=null,isError:result?.isError===true});
     return result;
    }finally{
     if(isSave){used.saveInFlight=false;if(!saved)log('save-unconfirmed',{sequence});}
    }
   };
   for(const key of ['workerTools','desktopTools','scientificSkills','projectSkills','publicDocs']){
    const port=this[key],original=port?.call;
    if(original)this[key]=Object.assign(Object.create(port),{call:(name,input,...rest)=>
     call(name,input,key==='publicDocs'?toolScope.getStore():rest[0],()=>original.call(port,name,input,...rest))});
   }
   if(this.terminal?.callTool)this.terminal=Object.assign(Object.create(this.terminal),{callTool:name=>{throw deny('desktop-mcp',name);}});
   // Only these callbacks lack a scope parameter. Observe the authenticated scope.
   const runScope=this.runScope,guide=this.userInterfaceGuide;
   this.runScope=(scope,run)=>runScope(scope,()=>toolScope.run(scope,run));
   if(guide)this.userInterfaceGuide={...guide,lookup:input=>call(guide.definition.name,input,toolScope.getStore(),()=>guide.lookup(input))};
  }
  return start.apply(this,args);
 };
 await import('../desktop/main.mjs');
}

class ReviewStop extends Error {
 constructor(status,code,next){super(code);Object.assign(this,{status,code,next});}
}
const stop=(code,next)=>{throw new ReviewStop('blocked',code,next);};
const fail=(code,next)=>{throw new ReviewStop('failed',code,next);};
function envFor(profile){
 // Keep ordinary product executable discovery and subscription authorization.
 // Do not forward alternate route overrides, API keys, worker tokens, proxy
 // credentials, node loaders, or Electron test/verification environment flags.
 const keep=/^(?:systemroot|windir|systemdrive|path|pathext|comspec|programdata|programfiles(?:\(x86\))?|programw6432|appdata|localappdata|userprofile|homedrive|homepath|home|xdg_(?:runtime_dir|session_type)|temp|tmp|tmpdir|display|wayland_display|dbus_session_bus_address|lang|language|lc_[a-z_]+|logname|user|username|processor_architecture)$/i;
 const source=process.env.CODEX_HOME;
 if(source&&(!path.isAbsolute(source)||/^[\\/]{2}/.test(source)))
  stop('codex-account-source-outside-local-context','请在已有授权账户所在的正常本机桌面环境运行；不将外部/相对的 Codex 设置改指其他账户。');
 // Only pass the configured lookup location through. The harness never opens
 // it; the product performs its own native account and catalog readback.
 return {...Object.fromEntries(Object.keys(process.env).filter(k=>keep.test(k)).map(k=>[k,process.env[k]])),
  ...source?{CODEX_HOME:source}:{},STUDIO_PROFILE_DIR:profile};
}
function setControl(capture,phase,extra={}){
 // The phase is control metadata, never product state. Atomic replacement
 // keeps a concurrent IPC read from accidentally seeing partial authorization.
 const temp=path.join(capture,'phase-'+phase+'-'+Date.now()+'.json');
 jsonWrite(temp,{phase,...extra});fs.renameSync(temp,path.join(capture,'phase.json'));
}
const point=(entries,name)=>entries.findLast(row=>row.event===name);
const exists=async l=>await l.count()>0&&await l.first().isVisible();
function codeOnly(error){return error instanceof ReviewStop?error.code:'native-review-operation-failed';}
async function waitFor(check,label,limit=30000){
 const expiry=Date.now()+limit;
 do{const result=await check();if(result)return result;await delay(240);}while(Date.now()<expiry);
 throw new ReviewStop('failed',label,'核对本轮阶段、允许表和页面定位；不要自动重发。');
}
const visible=(page,testId)=>page.getByTestId(testId).filter({visible:true});
function selector(name,key){
 assert(id(key)||isFieldKey(key),'Invalid observed selector key');
 return '['+name+'='+JSON.stringify(key)+']';
}
const inspectionHooks={
 taskPage:'[data-testid=agent-task-page]', overview:'[data-testid=roadmap-canvas]', step:'[data-node-key="step:<step-id>"]',
 graphGroup:'[data-roadmap-group="<group-id>"]', listGroup:'[data-module-group="<group-id>"]',
 groupMember:'[data-group-member="<step-id>"]', listStep:'[data-task-step="<step-id>"]', field:'[data-field="<field-key>"]',
 sourcePort:'circle.roadmap-port[data-select-key="resource:<resource-id>"]', sourceCheckpoint:'.roadmap-checkpoint[data-resource-key="<resource-id>"]', sourceDetail:'.roadmap-node-detail',
}
const humanStages=['建相：分别构建/平衡冰 Ih 和液水','构造稳定固液共存界面','独立多个温点的扫描与共享输入',
 '生长/融化及不确定或未平衡的判据','以趋势相反温点夹逼；缺一侧时不报熔点'];

async function freshCounts(page){
 const values=await page.evaluate(async names=>Promise.all(names.map(name=>window.studio.invoke(name))),LISTS);
 assert(values.every(Array.isArray),'Read-only lists unavailable');
 return Object.fromEntries(LISTS.map((name,i)=>[name,values[i].length]));
}
async function safetySnapshot(page){
 return page.evaluate(async()=>{
  const [worker,resource,managed]=await Promise.all(['worker.status','compute.resource.status','compute.managed.snapshot'].map(name=>window.studio.invoke(name)));
  return {worker:worker.status,selectedResource:resource.status,hostedResources:Array.isArray(managed.resources)?managed.resources.length:null};
 });
}
const noCompute={worker:'disconnected',selectedResource:'none',hostedResources:0};
async function cancelImports(page){
 const startup=page.getByRole('dialog').filter({has:page.getByRole('button',{name:/^(继续启动|Continue startup|Continue|Continue launching)$/i})});
 if(!(await exists(startup)))return false;
 const boxes=startup.getByRole('checkbox');
 for(let i=0;i<await boxes.count();i++)if(await boxes.nth(i).isChecked())await boxes.nth(i).uncheck();
 const proceed=startup.getByRole('button',{name:/^(继续启动|Continue startup|Continue|Continue launching)$/i});
 await proceed.click();return true;
}
function readColdCodexRoute(audit){
 const attempt=point(audit,'connection-started')?.attempt;
 const connection=attempt===undefined?undefined:audit.findLast(row=>row.event==='connection'&&row.attempt===attempt);
 if(connection?.status==='login_required')stop('codex-connect-login-required','产品连接明确要求登录。请在产品「账号与 API」核对原订阅；脚本不会登录或切换账号。');
 if(connection?.status==='cli_required')stop('codex-connect-cli-required','产品连接明确要求 CLI。请通过产品核对官方 Codex 运行时；脚本不会安装或切换路由。');
 if(audit.some(row=>row.event==='route-failed'&&row.name==='agent.connect'&&row.attempt===attempt))stop('codex-connect-failed',
  '通过产品的「连接 Codex」检查原订阅和官方 CLI；audit.jsonl 保留可用的失败代码，脚本不重连。');
 const postConnect=row=>connection?.status==='returned'&&row.attempt===attempt;
 const account=audit.findLast(row=>row.event==='account-state'&&row.current===true&&postConnect(row));
 if(account?.state==='different_account_kind')stop('not-a-codex-subscription','产品连接后的账户不是 ChatGPT/Codex 订阅；不切换账号或使用替代路由。');
 const catalog=audit.findLast(row=>postConnect(row)&&(row.event==='catalog'||row.event==='route-failed'&&row.method==='model/list'));
 return {connection,account,catalog};
}
const offersRequestedRoute=catalog=>catalog?.count>0&&catalog.targetOffered===true&&catalog.highOffered===true;
function requireColdCodexRoute({connection,account,catalog}){
 if(connection?.status!=='returned')stop('codex-connect-not-observed','限时内未收到普通「连接 Codex」的成功回执；不要自动重连。');
 if(account?.state==='login_required')stop('codex-subscription-login-required','连接后的账户读回仍要求登录；公有目录不是订阅授权。请在产品「账号与 API」核对原订阅。');
 if(account?.subscription!==true)stop('codex-subscription-not-observed','没有收到连接后有效的 ChatGPT/Codex 订阅读回；不能用目录替代授权。请在产品「账号与 API」核对。');
 if(!catalog||catalog.event==='route-failed')stop('codex-model-catalog-unavailable','没有读到连接后的产品模型目录；请核对原订阅和 audit.jsonl，脚本不会重连或切换路由。');
 if(!offersRequestedRoute(catalog))stop('requested-model-or-effort-not-listed','检查原订阅的产品模型目录是否提供 gpt-6.2-sol 与 high。不切换账号或替代路由。');
}
const selectable=async locator=>await locator.count()===1&&await locator.isVisible()&&await locator.isEnabled()&&await locator.getAttribute('aria-disabled')!=='true';
const requestedSelection=async picker=>await selectable(picker)&&await picker.getAttribute('data-model')===MODEL&&await picker.getAttribute('data-effort')===EFFORT;
export async function connectAndChoose(page,report,observe,{timeoutMs=90000,now=Date.now,pause=delay}={}){
 const picker=visible(page,'composer-model');
 await visible(page,'agent-connect').click();
 const expiry=now()+timeoutMs;
 for(;;){
  // The login notice may come from a passive account read before the explicit
  // Connect settles. Observe the real post-Connect reads, not that UI hint.
  const ready=await selectable(picker);
  const route=readColdCodexRoute(observe());
  const {account,catalog}=route;
  if(catalog?.event==='catalog')report.catalog={count:catalog.count,modelListed:catalog.targetOffered,highListed:catalog.highOffered,modelResponse:'not_run'};
  if(account?.subscription===true&&catalog){
   requireColdCodexRoute(route);
   if(ready)break;
  }
  if(now()>=expiry){
   requireColdCodexRoute(route);
   stop('codex-model-picker-not-ready','已读回订阅与指定档位，但限时内产品的模型选择器未就绪；不发送消息。');
  }
  await cancelImports(page);
  await pause(Math.max(0,Math.min(240,expiry-now())));
 }
 await picker.click();
 const choice=page.getByTestId('composer-model-menu').locator(`button[data-model="${MODEL}"]`);
 if(!await selectable(choice))stop('requested-model-not-selectable','产品目录记录了该模型，但控件未提供可选项；请核对原订阅与模型限制。');
 await choice.click();
 const menu=page.getByTestId('composer-effort'),effort=menu.locator(`button[data-effort="${EFFORT}"]`);
 const menuId=await choice.getAttribute('aria-controls');
 if(!menuId||!await selectable(effort)||await menu.getAttribute('id')!==menuId)
  stop('high-not-selectable','在所选 gpt-6.2-sol 的产品子菜单核对 high 档位，不选择其它模型或档位。');
 requireColdCodexRoute(readColdCodexRoute(observe()));
 await effort.click();
 const audit=await waitFor(async()=>{
  const selected=await requestedSelection(picker);
  const entries=observe();requireColdCodexRoute(readColdCodexRoute(entries));
  return selected&&entries;
 },'model-selection-readback');
 report.catalog.uiSelection={model:MODEL,effort:EFFORT};
 report.catalog.importPreference=point(audit,'import-policy')?.mode??'dialog-not-observed';
}

async function readBound(page,taskId){
 return page.evaluate(async expected=>{
  const [chats,tasks]=await Promise.all(['conversation.list','task.list'].map(name=>window.studio.invoke(name)));
  if(chats.length!==1||tasks.length!==1||tasks[0].id!==expected||chats[0].taskId!==expected)return {chats:chats.length,tasks:tasks.length};
  const task=await window.studio.invoke('task.read',{id:expected});return {conversation:chats[0],task};
 },taskId);
}
export function ownerFromProduction(value,save){
 const {conversation:c,task:t}=value??{};
 if(!save||!t||!c||t.provider!==PROVIDER||c.provider!==PROVIDER||c.threadId!==t.threadId||c.id!==PROVIDER+':'+c.threadId||t.id!==c.taskId||
  hashId(t.id)!==save.task||hashId(t.threadId)!==save.thread||t.workflowVersion!==2||t.conversationDraft!==true||!save.turn||!id(t.threadId)||!id(t.id))return null;
 return {threadId:t.threadId,taskId:t.id};
}
const draftOnly=t=>!t.projectId&&!t.authoring&&!t.inputBinding&&!t.execution&&!t.deployment&&!t.deploymentDraft&&!t.workerSourceId&&
 t.workspaceChoice==='pending'&&!arr(t.artifacts).length;
async function findSavedOwner(page,save){
 // Renderer JS sees only the isolated production preload. Correlate receipt
 // hashes here, not against a SQLite/session file or the model's text claim.
 const tasks=await page.evaluate(()=>window.studio.invoke('task.list'));
 const matches=tasks.filter(t=>hashId(t.id)===save.task);
 if(matches.length!==1)return null;
 const value=await readBound(page,matches[0].id);
 const owner=ownerFromProduction(value,save);
 if(!owner)return null;
 return {owner,...value};
}
export function correlateFirstSave(audit,completed){
 const saves=audit.filter(row=>row.event==='first-save');
 if(saves.length!==1||completed?.status!=='completed'||completed.hasError||!completed.thread||!completed.turn)return null;
 const [save]=saves;
 return save.name===workflowDraftToolName&&save.thread===completed.thread&&save.turn===completed.turn&&
  audit.some(row=>row.event==='tool-dispatch'&&row.name===save.name&&row.thread===save.thread&&row.turn===save.turn&&row.sequence===save.sequence)?save:null;
}
export function summarizeInputManifest(row,completed,composerRequest){
 if(!completed?.thread||!completed.turn||row?.provider!==PROVIDER||row.adapter!=='codex'||row.delivery!=='acknowledged'||!composerRequest||hashId(row.requestId)!==composerRequest||
  hashId(row.threadId)!==completed?.thread||hashId(row.turnId)!==completed?.turn||!Number.isSafeInteger(row.createdAt)||row.createdAt<0||row.createdAt>8.64e15||
  !Array.isArray(row.inputs)||row.inputs[0]?.sha256!==PROMPT_HASH||row.inputs[0].bytes!==Buffer.byteLength(ICE_PROMPT)||
  row.workflow||row.executionObservation||row.files?.length||row.resources?.length||
  !row.inputs.every(input=>input?.kind==='text'&&/^[a-f0-9]{64}$/.test(input.sha256)&&Number.isSafeInteger(input.bytes)&&input.bytes>=0))return null;
 return {delivery:row.delivery,adapter:row.adapter,at:new Date(row.createdAt).toISOString(),inputs:row.inputs.map(({kind,bytes,sha256})=>({kind,bytes,sha256}))};
}
async function readInputManifest(page,completed,composerRequest){
 // Use product IPC; never read a rollout, SQLite, or credential file here.
 return summarizeInputManifest(await page.evaluate(async()=>{
  const [chat]=await window.studio.invoke('conversation.list');
  if(!chat)return null;
  const history=await window.studio.invoke('conversation.history.directory',{conversationId:chat.id});
  const turns=history.entries.map(entry=>entry.turnId);
  if(turns.length!==1)return null;
  const {entries}=await window.studio.invoke('conversation.history.inputs',{conversationId:chat.id,turnIds:turns,unlinked:false});
  if(entries.length!==1)return null;
  return window.studio.invoke('conversation.history.inputs',{conversationId:chat.id,attemptId:entries[0].attemptId});
 }).catch(()=>null),completed,composerRequest);
}
async function captureTurn(app,page,capture,report,observe,gesture){
 assert.deepEqual(await freshCounts(page),{'conversation.list':0,'task.list':0,'workflow.list':0});
 assert.deepEqual(await safetySnapshot(page),noCompute);
 const input=page.locator('.composer textarea:visible'),send=page.locator('.composer button[data-composer-send]:visible');
 assert.equal(await input.inputValue(),'');assert.equal(await visible(page,'agent-planning-mode').isChecked(),false);
 assert.deepEqual(await input.evaluate(el=>{const {provider,threadId}=JSON.parse(el.dataset.composerPaste);return {provider,threadId};}),{provider:PROVIDER,threadId:null});
 const native=await app.browserWindow(page);
 await native.evaluate(win=>{if(win.isMinimized())win.restore();win.show();win.focus();});
 await input.click();await page.keyboard.insertText(ICE_PROMPT);
 assert.equal(await input.inputValue(),ICE_PROMPT);
 await waitFor(()=>input.evaluate(el=>document.hasFocus()&&document.activeElement===el),'native-composer-not-focused',8000);
 await waitFor(()=>send.isEnabled(),'ordinary-send-disabled',8000);
 const selected=await requestedSelection(visible(page,'composer-model'));
 requireColdCodexRoute(readColdCodexRoute(observe()));
 if(!selected)stop('model-selection-changed','发送前模型选择器不再确认原模型与 high；不发送或切换路由。');
 report.input={sha256:PROMPT_HASH,readyAt:ms(),bytes:Buffer.byteLength(ICE_PROMPT),gesture,gestureAt:ms(),startedFromBlankThread:true};
 setControl(capture,'send');
 if(gesture==='Enter')await input.press('Enter');else await send.click();
 let decline=false;
 await waitFor(async()=>{
  const audit=observe();
  if(point(audit,'route-changed'))fail('selected-model-rerouted','产品报告该次回复已改走其它模型；不重发。');
  if(point(audit,'provider-disconnected'))fail('selected-provider-disconnected','所选 Codex 会话在回合完成前断开；检查原会话，不自动重发。');
  const request=point(audit,'provider-request');
  if(request||await exists(visible(page,'agent-question-request'))||await exists(visible(page,'agent-question-reminder'))){
   setControl(capture,'halt');
   const ui=visible(page,'agent-question-request');
   if(await ui.count()===1){
    const reject=ui.getByRole('button',{name:/^(拒绝|拒绝权限请求|Deny|Decline|Deny permission request)$/i});
    if(await exists(reject)&&await reject.isEnabled()){await reject.click().catch(()=>{});decline=true;}
   }
   const halted=visible(page,'agent-stop');if(!decline&&await exists(halted)&&await halted.isEnabled())await halted.click().catch(()=>{});
   report.approval={requested:true,declineClicked:decline,declineConfirmed:!!point(observe(),'approval-declined'),automaticApproval:false};
   stop('model-requested-extra-human-decision','核对本轮的额外审批或问题。脚本未批准；仅保存请求不应要求系统、终端或付费授权。');
  }
  if(point(audit,'route-failed')?.method==='turn/start')fail('native-turn-not-acknowledged','在本轮详情核对产品的原生派发；不自动重试。');
  if(point(audit,'route-failed')?.method==='thread/start')fail('pristine-thread-not-opened','核对真实产品的新对话初始化；不替代创建线程。');
  return point(audit,'turn-completed');
 },'turn-not-settled',300000);
 await waitFor(()=>point(observe(),'adapter-ack'),'native-turn-ack-receipt',10000);
 const audit=observe(),start=point(audit,'adapter-dispatch'),ack=point(audit,'adapter-ack'),completed=point(audit,'turn-completed'),output=point(audit,'model-output');
 const composer=point(audit,'composer-rpc'),thread=point(audit,'native-thread-created');
 report.catalog.modelResponse=completed.status==='completed'&&!completed.hasError&&output?.turn===completed.turn&&output.thread===completed.thread?'observed':'not-confirmed';
 report.turn={composer:composer??null,thread:thread??null,dispatch:start??null,ack:ack??null,completed,output:output??null};
 if(!start||!ack||!thread||!composer||ack.turn!==completed.turn||[composer,thread,start,ack].some(row=>row.thread!==completed.thread)||report.catalog.modelResponse!=='observed')
  fail('no-confirmed-model-reply','该次派发没有同时观测到相同回合的接收、模型输出和成功完成。');
 report.turn.inputManifest=await readInputManifest(page,completed,report.turn.composer?.request);
 if(!report.turn.inputManifest)report.ui.push({check:'persisted-turn-input-manifest',status:'incomplete',reason:'no-matching-acknowledged-codex-input-manifest'});
 report.firstSave=correlateFirstSave(audit,completed);
 if(!report.firstSave)fail('same-turn-first-save-not-observed','检查本轮工具事件和产品保存入口；不以模型文本或 present_task 代替首存收据。');
 const saved=await waitFor(()=>findSavedOwner(page,report.firstSave),'saved-workflow-not-linked-to-own-conversation');
 assert(draftOnly(saved.task),'Saved draft unexpectedly carries a resource, deployment or execution');
 report.originalDraft=summarizeDraft(saved.task);
 if(!report.originalDraft.requestMatches||saved.task.parameterRevision!==report.firstSave.revision||!!saved.task.roadmap!==report.firstSave.hasRoadmap)
  fail('native-first-save-readback-differs','首存工具收据与持久化草稿中的请求、版本或流程图标记不一致。');
 // Resume can only use these isolated IDs; the printable receipt uses hashes.
 jsonWrite(path.join(capture,'owner.json'),{schema:SCHEMA,mode:'run',...saved.owner,turnId:null,firstSave:report.firstSave});
 return saved;
}

async function panelFor(page,owner,conversation,{reopen=false}={}){
 const panel=visible(page,'agent-task-page');
 if(reopen||!await exists(panel)){
  const row=page.locator('button.conversation-item:visible').filter({has:page.getByText(conversation.name,{exact:true})});
  await waitFor(async()=>await row.count()===1&&await row.isVisible(),'original-conversation-row-not-unique',12000);
  const active=reopen&&await exists(panel)&&await row.evaluate(el=>el.classList.contains('active')||el.getAttribute('aria-current')==='true'||el.getAttribute('aria-pressed')==='true').catch(()=>false);
  if(!active)await row.click();
 }
 if(!await exists(panel)){
  const show=visible(page,'show-workspace');if(await exists(show))await show.click();
  const open=visible(page,'agent-current-workflow');if(await exists(open)&&await open.isEnabled())await open.click();
 }
 await panel.waitFor();
 const value=await readBound(page,owner.taskId);
 assert.equal(value.task?.threadId,owner.threadId);
 const heading=panel.locator('.roadmap-title-row h1');
 if(await heading.count())assert.equal(await heading.textContent(),value.task.name);
 return panel;
}
const fitButton=page=>page.getByRole('button',{name:/^(适应全图|Fit (?:the )?(?:whole diagram|diagram|all|to view))$/i}).filter({visible:true});
const graphNode=(canvas,id)=>canvas.locator(selector('data-node-key','step:'+id));
const closeInvocation=page=>visible(page,'close-roadmap-invocation');
async function screenshot(page,directory,report,name,details={}){
 const file=path.join(directory,name+'.png');
 // Minimize capture: actual workflow content only; do not include account UI,
 // provider transcript, personal paths, sidebar titles or dialog contents.
 const panel=visible(page,'agent-task-page');
 const box=await panel.boundingBox(), viewport=await panel.evaluate(el=>{
  const scroll=el.closest('.page-scroll,.workbench,.workspace-panel,.workspace-content');
  const bounds=scroll?.getBoundingClientRect();
  return {width:Math.min(innerWidth,bounds?.right??innerWidth), height:Math.min(innerHeight,bounds?.bottom??innerHeight),
   left:Math.max(0,bounds?.left??0),top:Math.max(0,bounds?.top??0)};
 });
 const left=Math.max(viewport.left,Math.floor(box.x)),top=Math.max(viewport.top,Math.floor(box.y));
 const right=Math.min(viewport.width,Math.ceil(box.x+box.width)),bottom=Math.min(viewport.height,Math.ceil(box.y+box.height));
 assert(right>left&&bottom>top,'Workflow must be in the native viewport');
 const image=await page.screenshot({clip:{x:left,y:top,width:right-left,height:bottom-top},animations:'disabled',
  mask:[page.locator('.roadmap-title-row,.agent-panel,.toast,[data-field] code')],timeout:10000});
 fs.writeFileSync(file,image,{mode:0o600,flag:'wx'});
 report.screenshots.push({png:name+'.png',sha256:sha(image),...details});
}
async function resizeWindow(app,page,width,height){
 const bounds=await app.evaluate(({screen})=>{const {width,height}=screen.getPrimaryDisplay().workAreaSize;return {width,height};});
 width=Math.min(width,bounds.width);height=Math.min(height,bounds.height);
 const native=await app.browserWindow(page);
 await native.evaluate((window,[w,h])=>{if(window.isMaximized())window.unmaximize();window.setContentSize(w,h);window.center();},[width,height]);
 const observed=await waitFor(()=>page.evaluate(([w,h])=>Math.abs(innerWidth-w)<=2&&Math.abs(innerHeight-h)<=2&&{width:innerWidth,height:innerHeight},[width,height]),'electron-content-resize',8000);
 return observed;
}
async function expandRoadmap(page,panel){
 const toggle=visible(page,'roadmap-size-toggle');
 if(await exists(toggle)&&await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
 const canvas=panel.getByTestId('roadmap-canvas');await canvas.waitFor();return canvas;
}
async function viewportEvidence(app,page,panel,task,capture,report){
 if(!task.roadmap?.steps?.length){report.ui.push({check:'roadmap',status:'blocked',reason:'no-saved-roadmap'});return;}
 let plan;try{plan=validateRoadmap(task.roadmap);}catch{report.ui.push({check:'roadmap',status:'blocked',reason:'invalid-saved-roadmap'});return;}
 const canvas=await expandRoadmap(page,panel),transform=page.getByTestId('roadmap-transform').filter({visible:true});
 const val=()=>transform.getAttribute('transform');
 const zoom=page.getByRole('button',{name:/^(放大流程图|Zoom in(?: diagram)?)$/i}).filter({visible:true});
 await fitButton(page).click();const fit=await val();
 await zoom.click();const zoomed=await waitFor(async()=>{const v=await val();return v!==fit&&v;},'zoom-transform-change');
 await canvas.press('Home');await waitFor(async()=>await val()===fit,'keyboard-home-fits');
 await canvas.press('=');await waitFor(async()=>await val()!==fit,'keyboard-zoom');
 await fitButton(page).click();await waitFor(async()=>await val()===fit,'fit-button-restores');
 report.ui.push({check:'zoom-fit-keyboard',status:'observed',fit,zoomed});
 const first=graphNode(canvas,plan.steps[0].id);
 await first.press('Enter');await closeInvocation(page).waitFor();
 await closeInvocation(page).press('Escape');await closeInvocation(page).waitFor({state:'hidden'});
 await waitFor(()=>first.evaluate(el=>el===document.activeElement),'keyboard-focus-restored');
 report.ui.push({check:'keyboard-node-open-close',status:'observed',step:safeId(plan.steps[0].id)});
 const edges=(report.originalDraft??summarizeDraft(task)).edges;
 const seenSizes=new Set();
 for(const [ordinal,[requestedWidth,requestedHeight]] of SIZES.entries()){
  const dimensions=await resizeWindow(app,page,requestedWidth,requestedHeight),{width,height}=dimensions;
  if(seenSizes.has(`${width}x${height}`)){report.ui.push({check:'distinct-native-viewport-sizes',status:'incomplete',width,height});continue;}
  seenSizes.add(`${width}x${height}`);
  const workspace=visible(page,'show-workspace');
  if(await exists(workspace)&&await workspace.getAttribute('aria-pressed')==='false')await workspace.click();
  const active=await expandRoadmap(page,panel);
  await fitButton(page).click();
  await active.scrollIntoViewIfNeeded();
  await screenshot(page,capture,report,`workflow-${ordinal+1}-${width}-overview`,{...dimensions,kind:'overview'});
  // Capture the actual numbered calls, not keyword-selected or fabricated nodes.
  // The reviewer maps these IDs and edges to the five scientific requirements.
  for(const [n,step] of plan.steps.slice(0,MAX_STAGES).entries()){
   try{
    const node=graphNode(active,step.id);
    await node.press('Enter',{timeout:4000});
    const editor=visible(page,'roadmap-invocation-editor');await editor.waitFor({timeout:4000});
    await editor.getByRole('heading',{level:2}).scrollIntoViewIfNeeded();
    await screenshot(page,capture,report,`workflow-${ordinal+1}-${width}-step-${n+1}`,{...dimensions,kind:'saved-step',id:safeId(step.id)});
   }catch(error){report.ui.push({check:'node-screenshot',status:'failed',width,step:safeId(step.id),reason:codeOnly(error)});}
   finally{if(await exists(closeInvocation(page)))await closeInvocation(page).click();}
  }
  const detail=panel.locator('.roadmap-node-detail:visible'),close=detail.locator('.roadmap-detail-heading button');
  try{
   await fitButton(page).click();
   const blueIds=await active.locator('.roadmap-checkpoint[data-resource-key]').evaluateAll(rows=>rows.map(row=>row.dataset.resourceKey));
   const actual=plan.resources.find(r=>blueIds.includes(r.id)&&edges.some(edge=>edge.resource===safeId(r.id)))??
    plan.resources.find(r=>safeId(r.id)===edges[0]?.resource);
   const edge=edges.find(row=>row.resource===safeId(actual?.id)),producer=plan.steps.find(step=>safeId(step.id)===edge?.producer.step);
   if(!actual||!edge||!producer){report.ui.push({check:'graph-port-origin',status:'blocked',width,reason:'no-saved-produced-and-consumed-resource'});continue;}
   const port=graphNode(active,producer.id).locator('circle.roadmap-port.outputs'+selector('data-select-key','resource:'+actual.id));
   assert.equal(await port.count(),1);
   const checkpoint=active.locator('.roadmap-checkpoint'+selector('data-resource-key',actual.id)).first();
   const checkpointPaint=await exists(checkpoint)?await checkpoint.evaluate(el=>{
    const shape=el.querySelector('rect'),expected=getComputedStyle(el).getPropertyValue('--checkpoint-blue').trim();
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    if(!shape||!ctx||!expected)return null;
    ctx.fillStyle=expected;const blue=ctx.fillStyle,stroke=getComputedStyle(shape).stroke;
    ctx.fillStyle=stroke;return {stroke,fill:getComputedStyle(shape).fill,isCheckpointBlue:ctx.fillStyle===blue};
   }):null;
   const matches=async target=>{
    await target.press('Enter');await detail.waitFor({timeout:5000});
    const lines=await detail.locator('.roadmap-detail-body p').allTextContents();
    const has=(label,port)=>lines.some(line=>line.endsWith(` · ${label} · ${port}`));
    const producerObserved=has(producer.label,edge.producer.port);
    const consumers=edge.consumers.filter(entry=>plan.steps.some(step=>safeId(step.id)===entry.step&&has(step.label,entry.port)));
    return {producer:producerObserved?edge.producer:null,consumers,matched:producerObserved&&consumers.length===edge.consumers.length};
   };
   const portOrigin=await matches(port);await close.click();
   const checkpointOrigin=checkpointPaint?await matches(checkpoint):null;
   if(!checkpointOrigin)await matches(port);
   await detail.scrollIntoViewIfNeeded();
   await screenshot(page,capture,report,`workflow-${ordinal+1}-${width}-resource-origin`,{...dimensions,kind:'resource-origin',id:edge.resource});
   report.ui.push({check:'graph-port-origin',status:portOrigin.matched&&checkpointOrigin?.matched&&checkpointPaint?.isCheckpointBlue?'observed':'incomplete',
    width,resource:edge.resource,portOrigin,checkpointOrigin,checkpointPaint});
  }catch(error){report.ui.push({check:'graph-port-origin',status:'failed',width,reason:codeOnly(error)});}
  finally{if(await exists(close))await close.click();}
 }
 if(plan.steps.length>MAX_STAGES)report.ui.push({check:'stage-screenshots',status:'incomplete',reason:'bounded-to-first-20-nodes',total:plan.steps.length});
}

const overlapsField=(left,right)=>!!right&&(left===right||left.startsWith(right+'.')||right.startsWith(left+'.'));
const implicitMdFields=['steps','n_steps','time_step_fs','timestep_fs','temperature','temperature_K','temperature_k','ensemble','duration_ps','md'];
const independentPoints=(a,b)=>a.step!==b.step&&a.value!==b.value; // Eligible fields already have private, non-overlapping keys.
function temperatureTargets(task,plan){
 if(!plan)return {groups:[],temperatures:[],targets:[]};
 const groups=projectRoadmapDisplayGroups(plan,task,{extended:true});
 const forms=arr(task.steps).flatMap(step=>arr(step?.fields).filter(field=>isFieldKey(field?.key)).map(field=>({step,field})));
 const aliases=Object.entries(engineContracts.engines[task.parameters?.engine]?.aliases??{}).flatMap(([key,paths])=>[key,...paths]);
 const temperatures=forms.flatMap(({step,field})=>{
  const {key,type,unit}=field,node=plan.steps.find(node=>node.id===step.id);
  // A single-step editor must still be backed by an explicit, private form
  // scalar. Do not infer one from a tool name, input resource, default or group.
  if(!node?.parameter_field||!key.startsWith(node.parameter_field+'.')||step.tool&&step.tool!==node.tool||
   !['integer','number'].includes(type)||field.reference_only||!temperatureField(field)||plan.tool_group||
   deploymentField(key)||isWorkflowReferenceKey(key)||
   ['engine','files','composition','native_input_copies',...aliases].some(path=>overlapsField(key,path))||
   forms.filter(entry=>overlapsField(key,entry.field.key)).length!==1||
   plan.resources.some(resource=>overlapsField(key,resource.field))||
   plan.steps.some(other=>other!==node&&(overlapsField(key,other.parameter_field)||!other.parameter_field&&other.tool==='gpumd.md'&&
    implicitMdFields.some(path=>overlapsField(key,path)))))return [];
  let value=task.parameters;
  const parts=fieldPath(key);
  for(const [i,part] of parts.entries()){
   if(!obj(value)||!Object.hasOwn(value,part)||i<parts.length-1&&Object.hasOwn(value,parts.slice(i).join('.')))return [];
   value=value[part];
  }
  return Number.isFinite(value)&&Math.abs(value)<Number.MAX_SAFE_INTEGER&&(type!=='integer'||Number.isSafeInteger(value))?
   [{step:step.id,key,unit,value}]:[];
 });
 const grouped=groups.flatMap(group=>{
  const members=group.primary.filter(row=>row.kind==='field'&&row.editable).map(row=>
   temperatures.find(field=>field.step===row.step_id&&field.key===row.field)).filter(Boolean);
  return members.filter(field=>members.some(other=>independentPoints(field,other))).map(field=>({...field,group:group.id,
   groupSiblings:members.filter(other=>other.key!==field.key)}));
 });
 const targets=[...grouped,...temperatures.filter(field=>temperatures.some(other=>independentPoints(field,other)))
  .map(field=>({...field,group:null,groupSiblings:[]}))];
 return {groups,temperatures,targets};
}

function temperatureCandidatesFor(task,wanted){
 let plan;try{plan=validateRoadmap(task?.roadmap);}catch{return [];}
 const {temperatures,targets}=temperatureTargets(task,plan);
 return targets.filter(({step,key})=>!wanted||wanted.step===step&&wanted.field===key).flatMap(({key,group,step,unit,value,groupSiblings})=>{
  const other=temperatures.filter(row=>row.key!==key);
  // Don't accidentally copy a sibling's value. This is a UI observation, not
  // a recommendation to use the resulting value in a real calculation.
  const next=[1,-1,2,-2,3,-3].map(offset=>value+offset).find(next=>Math.abs(next)<Number.MAX_SAFE_INTEGER&&next!==value&&other.every(row=>row.value!==next));
  return next===undefined?[]:[{group,step,field:key,unit,value,next,other,groupSiblings}];
 });
}
export function candidateFor(task,wanted){return temperatureCandidatesFor(task,wanted)[0]??null;}

export function assertPersistedTemperatureEdit(before,final,afterRestart,candidate){
 const {field,value,next}=candidate;
 assert(Number.isFinite(next)&&next!==value,'The final temperature must differ from its original value');
 assert.equal(parameterValue(before.parameters,field),value,'Original value must be read from the saved form');
 assert.equal(final.parameterRevision,before.parameterRevision+1,'Exactly one parameter revision is expected');
 assert.equal(afterRestart.parameterRevision,final.parameterRevision);
 const expected=setParameter(before.parameters,field,next);
 const manualEdits={...before.manualEdits,[field]:final.parameterRevision};
 for(const task of [final,afterRestart]){
  for(const key of ['id','provider','threadId','steps','roadmap'])assert.deepEqual(task[key],before[key]);
  assert.equal(task.request,ICE_PROMPT,'The exact original request must remain bound');
  assert.deepEqual(task.parameters,expected,'Only the exact selected invocation field may change');
  assert.deepEqual(task.manualEdits,manualEdits);
  assert(draftOnly(task));
 }
 return {before:value,final:parameterValue(final.parameters,field),afterRestart:parameterValue(afterRestart.parameters,field),
  revisions:{before:before.parameterRevision,final:final.parameterRevision,afterRestart:afterRestart.parameterRevision},
  otherParametersUnchanged:true,roadmapUnchanged:true};
}
async function exactInput(scope,field){
 const row=selector('data-field',field),located=scope.locator(row+' input[type=number]:visible');
 await scope.waitFor({timeout:4000});
 if(!await located.count()){
  const details=scope.locator('details.advanced-field-group:not([open]):visible').filter({has:scope.page().locator(row)});
  if(await details.count()===1)await details.locator(':scope > summary').click();
 }
 await located.waitFor({timeout:4000});assert.equal(await located.count(),1);
 return located;
}
async function inputShows(input,value){
 const raw=await input.inputValue();return raw!==''&&Number(raw)===value;
}
async function openTemperatureGraph(page,panel,target){
 const canvas=await expandRoadmap(page,panel);await fitButton(page).click();
 if(target.group)await panel.locator(selector('data-roadmap-group',target.group)).click({timeout:4000});
 else await graphNode(canvas,target.step).press('Enter',{timeout:4000});
 const form=panel.getByTestId('roadmap-invocation-editor');await form.waitFor({timeout:4000});return form;
}
const closeTemperatureList=form=>form.getByRole('button',{name:/^(关闭调用参数|Close invocation parameters)$/}).click();
async function openTemperatureList(panel,target){
 if(target.group){
  await panel.locator(selector('data-module-group',target.group)).click();
  return panel.getByTestId('module-group-editor');
 }
 const item=panel.locator(selector('data-task-step',target.step)),title=item.locator('.visual-step-heading');
 if(await title.getAttribute('aria-expanded')!=='true')await title.click();
 return item;
}
async function numericUIEdit(page,capture,owner,before,candidate,input){
 const {field,next}=candidate;
 assert(await input.isEditable(),'The exact selected control is not editable');
 setControl(capture,'edit',{edit:{field,value:next,nonce:'temperature-edit'}});
 // One real input event, not a sequence of autosaved digits or an IPC write.
 await input.fill(String(next));await input.press('Tab');
 const {task}=await waitFor(async()=>{
  const current=await readBound(page,owner.taskId);
  return current.task&&current.task.parameterRevision>before.parameterRevision&&current;
 },'parameter-edit-not-saved');
 setControl(capture,'reopen');
 assertPersistedTemperatureEdit(before,task,task,candidate);
 return task;
}
async function observeEdits(page,panel,owner,task,capture,report,edit,wanted){
 const candidates=temperatureCandidatesFor(task,wanted);
 if(!candidates.length){report.ui.push({check:'graph-list-edits',status:'blocked',reason:'no-independent-editable-saved-temperature-pair'});return;}
 for(const candidate of candidates){
  let graph,input,verifiedSibling;
  try{
   // A saved declaration is not sufficient to arm a write. Confirm the actual
   // graph editor and a distinct sibling at their original values first.
   if(!candidate.group){
    for(const sibling of candidate.other.filter(row=>independentPoints(candidate,row))){
     try{
      const scope=await openTemperatureGraph(page,panel,sibling),control=await exactInput(scope,sibling.key);
      if(await control.isEditable()&&await inputShows(control,sibling.value))verifiedSibling=sibling;
     }catch{}finally{if(await exists(closeInvocation(page)))await closeInvocation(page).click();}
     if(verifiedSibling)break;
    }
    if(!verifiedSibling)continue;
   }
   graph=await openTemperatureGraph(page,panel,candidate);input=await exactInput(graph,candidate.field);
   assert(await input.isEditable()&&await inputShows(input,candidate.value));
   for(const row of candidate.groupSiblings){
    const control=await exactInput(graph,row.key);assert(await control.isEditable()&&await inputShows(control,row.value));
    if(independentPoints(candidate,row))verifiedSibling=row;
   }
   assert(verifiedSibling);
  }catch{
   if(await exists(closeInvocation(page)))await closeInvocation(page).click();
   continue; // No write was attempted. Never try a second candidate after a write.
  }
  const {group,step,field,unit,value,next}=candidate;
  report.editAnchor={group:group?safeId(group):null,entry:group?'group':'single-invocation',step:safeId(step),field:safeId(field),unit:text(unit),
   siblings:candidate.other.map(e=>({step:safeId(e.step),key:safeId(e.key),unit:text(e.unit),value:e.value,
    graphValueObserved:e.key===verifiedSibling.key||candidate.groupSiblings.some(row=>row.key===e.key)}))};
  report.temperatureEdit={before:value,final:null,afterRestart:null};
  const saved=await numericUIEdit(page,capture,owner,task,candidate,input);
  Object.assign(edit,{candidate,final:saved});
  report.temperatureEdit.final=parameterValue(saved.parameters,field);
  const assertSiblings=async scope=>{
   for(const row of candidate.groupSiblings)assert(await inputShows(await exactInput(scope,row.key),row.value));
  };
  assert(await inputShows(input,next));await assertSiblings(graph);
  await input.scrollIntoViewIfNeeded();
  const entry=group?'group':'invocation';
  await screenshot(page,capture,report,'edit-graph',{kind:'graph-'+entry+'-edit',step:safeId(step)});
  report.ui.push({check:'graph-'+entry+'-edit',status:'observed',...report.editAnchor,revision:saved.parameterRevision,from:value,to:next});
  await closeInvocation(page).click();
  const list=await openTemperatureList(panel,candidate),fromList=await exactInput(list,field);
  assert(await inputShows(fromList,next));await assertSiblings(list);
  const origin=fromList.locator('xpath=ancestor::*[@data-field][1]').locator('.parameter-notes summary');
  const displayed=await exists(origin)?await origin.innerText():null,marked=!!displayed&&/已手动修改|Edited manually|Manually edited/i.test(displayed);
  if(!marked)report.ui.push({check:'manual-edit-provenance-label',status:'incomplete',reason:'no-manual-origin-label-in-list'});
  await fromList.scrollIntoViewIfNeeded();
  await screenshot(page,capture,report,'edit-list',{kind:'list-'+entry+'-readback',step:safeId(step)});
  report.ui.push({check:'list-'+entry+'-readback',status:'observed',value:next,revision:saved.parameterRevision,manualOriginLabel:text(displayed),manualOriginObserved:marked});
  if(group)await closeTemperatureList(list);
  return;
 }
 report.ui.push({check:'graph-list-edits',status:'blocked',reason:'no-matching-editable-temperature-pair-in-native-graph'});
}

async function readRestartedTemperature(page,panel,candidate){
 // Reopen the exact saved step and field, not merely the group or summary.
 const exact={...candidate,group:null};
 const graph=await openTemperatureGraph(page,panel,exact);
 assert(await inputShows(await exactInput(graph,exact.field),exact.next));
 await closeInvocation(page).click();
 const list=await openTemperatureList(panel,exact);
 assert(await inputShows(await exactInput(list,exact.field),exact.next));
 await list.locator('.visual-step-heading').click();
 return {graph:exact.next,list:exact.next};
}

function assertUnlinkedTree(dir){
 checkReal(dir,'dir');
 for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
  const child=path.join(dir,entry.name);
  if(entry.isDirectory())assertUnlinkedTree(child);else checkReal(child,'file');
 }
}

async function main(args){
 const options=parseArgs(args),{mode}=options;
 const base=localDir(localDir(ROOT,'.studio',true),'native-ice-workflow-review',true);
 let identity;
 try{identity=fingerprint();}catch{stop('renderer-build-missing-or-unsafe','请先由验收方构建当前 renderer；只使用同一源码树内的正常构建。');}
 let run,capture,prior,app,page;
 if(mode==='inspect'){
  run=localDir(base,options.run,false);
  const marker=jsonRead(path.join(run,'run.json'));
  assert.deepEqual(marker,{schema:SCHEMA,name:options.run,mode:'run',identity},'Only a genuine --run of the same build under the fixed acceptance root may reopen');
  prior=jsonRead(path.join(run,'owner.json'));
  assert(prior?.schema===SCHEMA&&prior.mode==='run'&&id(prior.taskId)&&id(prior.threadId)&&prior.turnId===null,'No original first-save receipt to inspect');
  assert.equal(prior.firstSave?.task,hashId(prior.taskId));assert.equal(prior.firstSave?.thread,hashId(prior.threadId));
  const liveAudit=auditRecords(path.join(run,'audit.jsonl')),completed=point(liveAudit,'turn-completed');
  assert(completed?.status==='completed'&&!completed.hasError&&correlateFirstSave(liveAudit,completed),
   'No completed native turn with a correlated first save');
  assert.deepEqual(correlateFirstSave(liveAudit,completed),prior.firstSave);
  assert(!liveAudit.some(r=>inspectionDisqualifiers.includes(r.event)),'The original run crossed or attempted to cross the acceptance boundary');
  for(const dir of Object.values(pathsFor(run)))assertUnlinkedTree(dir);
  capture=checkReal(fs.mkdtempSync(path.join(run,'inspect-')),'dir');
 }else{
  run=checkReal(fs.mkdtempSync(path.join(base,'run-')),'dir');capture=run;
  for(const dir of ['profile','session','app-data']){
   const p=localDir(run,dir,true);assert.deepEqual(fs.readdirSync(p),[]);
  }
  jsonWrite(path.join(run,'run.json'),{schema:SCHEMA,name:path.basename(run),mode,identity});
 }
 const lockPath=path.join(run,'review.lock'),lock=fs.openSync(lockPath,'wx',0o600);
 const journal=path.join(capture,'audit.jsonl');
 const report={schema:SCHEMA,run:path.basename(run),capture:mode==='inspect'?path.basename(capture):'.',mode,
  localEdits:mode==='run'||!!options.edit?'one exact temperature edit in the graph; read back the changed value in the list and after full restart':'not-authorized',
  scope:'Real Electron source desktop; ordinary Codex subscription; no scientific worker, execution, assets or jobs.',
  status:'running',identity,requestedRoute:`${PRODUCT_ROUTE}/${MODEL}/${EFFORT}`,
  plannedProductRoute:PRODUCT_ROUTE,model:MODEL,effort:EFFORT,promptSha256:PROMPT_HASH,nativeTurnSent:false,
  modelResponse:'not_run',independentModelReview:'not_run',scientificValidation:'not_run',scientificDraftReview:'not_run',
  screenshots:[],nativeWindows:[],ui:[],inspectionHooks,humanStages:humanStages.map(check=>({check,status:'needs-human-review'}))};
 const observe=({reject=true}={})=>{
  const entries=auditRecords(journal);
  if(reject&&entries.some(e=>violationEvents.includes(e.event)))
   fail('acceptance-boundary-denied','查看 audit.jsonl 的最小拒绝记录，修正无意操作；不可自动重发。');
  return entries;
 };
 const reopenProviderFailed=()=>observe().some(row=>row.launch==='reopen'&&(row.event==='route-failed'||row.event==='connection'&&row.status!=='returned'));
 const wrapper=()=>{
  const dir=checkReal(fs.mkdtempSync(path.join(capture,'launch-')),'dir');
  const version=jsonRead(path.join(ROOT,'package.json')).version;
  jsonWrite(path.join(dir,'package.json'),{name:'aimatterlab-native-ice-review',private:true,type:'module',main:'index.mjs',version});
  fs.writeFileSync(path.join(dir,'index.mjs'),`import {guardedMain} from ${JSON.stringify(pathToFileURL(HERE).href)};\nawait guardedMain(${JSON.stringify({capture,run,mode,prior})});\n`,{flag:'wx',mode:0o600});
  return dir;
 };
 const open=async()=>{
  const paths=pathsFor(run),launchDir=wrapper(),env=envFor(paths.userData);
  try{
   const {_electron}=await import('playwright');
   app=await _electron.launch({executablePath:await resolveDesktopBinary(),args:[launchDir],cwd:ROOT,env,chromiumSandbox:true,timeout:65000});
   page=await app.firstWindow({timeout:35000});
  }catch{stop('native-desktop-launch-unavailable','请在可聚焦的正常桌面会话核对 Electron、Playwright 与受支持的原生 CLI 环境；不改用浏览器、脚本代理或另一个账户。');}
  page.setDefaultTimeout(12000);
  const renderer=pathToFileURL(path.join(ROOT,'dist','index.html')).href;
  try{await page.waitForURL(url=>url.href===renderer,{timeout:30000});}
  catch{fail('native-renderer-url-not-observed','只允许当前工作树构建的生产 renderer，不使用替代页面。');}
  let installed;
  try{
   installed=await app.evaluate(({app,BrowserWindow})=>{
    const wins=BrowserWindow.getAllWindows(),contents=wins.length===1?wins[0].webContents:null;
    return {windowCount:wins.length,renderer:contents?.getURL(),preferences:contents?.getLastWebPreferences(),
     sessionPreloads:contents?.session.getPreloadScripts(),paths:{userData:app.getPath('userData'),sessionData:app.getPath('sessionData'),appData:app.getPath('appData')}};
   });
  }catch{fail('native-window-evidence-unavailable','无法读取当前实际窗口的 profile 或 preload 隔离证据。');}
  const evidence=iceRendererEvidence({identity,mainBytes:sourceBytes(productionMain),preloadBytes:sourceBytes(productionPreload),
   configuredPreload:path.join(ROOT,productionPreload),paths,renderer,installed});
  if(!await page.evaluate(()=>typeof window.studio?.invoke==='function'&&typeof window.require==='undefined'&&typeof window.process==='undefined').catch(()=>false))
   fail('native-renderer-bridge-unverified','核对真实 renderer 的 studio bridge 存在且没有暴露 Node。');
  report.nativeWindows.push({launch:prior?'reopen':'fresh',...evidence});
 };
 let stage='initialize';
 try{
  fs.writeFileSync(journal,'',{flag:'wx',mode:0o600});
  setControl(capture,mode==='inspect'?'reopen':'start');
  stage='open-desktop';await open();
  const shell=page.locator('.shell:not([inert])').first();
  let saved;
  if(mode!=='inspect'){
   stage='fresh-profile';
   const zeros={'conversation.list':0,'task.list':0,'workflow.list':0};
   report.initial=await freshCounts(page);assert.deepEqual(report.initial,zeros);
   assert.deepEqual(await safetySnapshot(page),noCompute);
   stage='skip-setup';
   await page.getByRole('button',{name:/^(跳过引导|Skip setup)$/i}).click();await shell.waitFor();
   stage='ordinary-new-chat';setControl(capture,'new-chat');
   await visible(page,'new-conversation').click();
   await page.locator('.composer textarea:visible').waitFor();
   await waitFor(async()=>await visible(page,'agent-connect').isEnabled()&&await page.locator('.composer textarea:visible').inputValue()==='', 'new-chat-not-ready');
   assert.deepEqual(await freshCounts(page),zeros);
   stage='codex-subscription-catalog';setControl(capture,'connect');
   await connectAndChoose(page,report,observe);
   setControl(capture,'observe');
   if(mode==='probe'){
    stage='probe-zero-turn';assert.deepEqual(await freshCounts(page),zeros);
    const selected=await requestedSelection(visible(page,'composer-model'));
    const audit=observe();requireColdCodexRoute(readColdCodexRoute(audit));
    if(!selected)stop('model-selection-changed','零回合探测结束前模型选择器不再确认原模型与 high；不切换路由。');
    if(audit.some(e=>['composer-rpc','adapter-dispatch','turn-started','tool-dispatch','native-thread-created'].includes(e.event)))fail('probe-was-not-observational');
    report.status='catalog-observed';
   }else{
    stage='single-draft-only-send';saved=await captureTurn(app,page,capture,report,observe,options.gesture);
    setControl(capture,'reopen');
   }
  }else{
   stage='match-existing-save';await shell.waitFor();
   const current=await readBound(page,prior.taskId),owner=ownerFromProduction(current,prior.firstSave);
   assert(owner&&owner.threadId===prior.threadId&&draftOnly(current.task)&&current.task.request===ICE_PROMPT);
   saved={owner,...current};report.firstSave={...prior.firstSave,source:'original-run'};
   report.originalDraft=summarizeDraft(current.task);report.liveModelGeneration='not_run';
   report.draftSnapshotSource='saved original run, at current local revision; no new generation';
  }
  if(saved){
   stage='open-saved-workflow';let panel=await panelFor(page,saved.owner,saved.conversation,{reopen:mode==='inspect'});
   stage='native-screenshots-and-controls';
   try{await viewportEvidence(app,page,panel,saved.task,capture,report);}catch(error){report.ui.push({check:'native-screenshots-and-controls',status:'failed',reason:codeOnly(error)});}
   stage='same-task-parameter-edit';
   const edit={};
   if(mode==='run'||options.edit){
    try{await observeEdits(page,panel,saved.owner,saved.task,capture,report,edit,options.edit);}catch(error){report.ui.push({check:'graph-list-edits',status:'failed',reason:codeOnly(error)});}
    finally{setControl(capture,'reopen');}
   }else report.ui.push({check:'graph-list-edits',status:'not_run',reason:'inspect-default-is-read-only; opt in with --edit STEP FIELD'});
   const before=await readBound(page,saved.owner.taskId);
   assert.deepEqual(ownerFromProduction(before,report.firstSave),saved.owner);
   assert(draftOnly(before.task)&&before.task.request===ICE_PROMPT);
   assert.deepEqual(await safetySnapshot(page),noCompute);
   stage='restart-and-reopen';
   // Preserve a real saved graph through full Electron process shutdown, then
   // repeat the user navigation on the original isolated profile. No second send.
   prior={...saved.owner,turnId:null};
   const closedProcess=app.process();await app.close();app=null;page=null;
   if(!closedProcess||closedProcess.exitCode!==0||closedProcess.signalCode!==null)
    fail('native-desktop-shutdown-unconfirmed','需确认原 Electron 进程正常结束；不能用仍在运行的页面证明重启。');
   setControl(capture,'reopen');await open();
   await page.locator('.shell:not([inert])').first().waitFor();
   panel=await panelFor(page,saved.owner,before.conversation,{reopen:true});
   await waitFor(()=>{
    const rows=observe().filter(e=>e.launch==='reopen');
    const starts=rows.filter(e=>e.event==='connection-started').length;
    const done=rows.filter(e=>e.event==='connection'||e.event==='route-failed'&&e.name==='agent.connect').length;
    return starts===0||done>=starts;
   },'reopen-connect-settle',20000).catch(()=>{});
   try{
    // Read the original turn directory through the same history port as the UI.
    // A local draft can reopen even when its original provider cannot.
    const originalTurn=await page.evaluate(async conversationId=>{
     const {entries}=await window.studio.invoke('conversation.history.directory',{conversationId});
     return entries.length===1?entries[0].turnId:null;
    },before.conversation.id);
    if(hashId(originalTurn)!==report.firstSave.turn||reopenProviderFailed())throw Error('Original provider or turn unavailable');
    report.ui.push({check:'reopened-provider-history',status:'observed',sameTurn:true});
   }catch{report.ui.push({check:'reopened-provider-history',status:'incomplete',reason:'selected-codex-provider-or-history-unavailable'});}
   const after=await readBound(page,saved.owner.taskId);
   assert.deepEqual(ownerFromProduction(after,report.firstSave),saved.owner);
   for(const key of ['id','threadId','request','parameterRevision','manualEdits','parameters','roadmap'])assert.deepEqual(after.task[key],before.task[key]);
   assert(draftOnly(after.task));
   if(edit.final){
    stage='restart-temperature-readback';
    report.temperatureEdit=assertPersistedTemperatureEdit(saved.task,edit.final,after.task,edit.candidate);
    try{
     const readback=await readRestartedTemperature(page,panel,edit.candidate);
     report.ui.push({check:'reopened-temperature-invocation-readback',status:'observed',...readback});
    }catch(error){report.ui.push({check:'reopened-temperature-invocation-readback',status:'failed',reason:codeOnly(error)});}
   }
   if(after.task.roadmap?.steps?.length){await expandRoadmap(page,panel);await fitButton(page).click();}
   await screenshot(page,capture,report,'reopened-workflow',{kind:'same-isolated-task-after-relaunch'});
   report.ui.push({check:'same-task-reopen',status:'observed',revision:after.task.parameterRevision});
   report.finalDraft=summarizeDraft(after.task);
   report.scientificDraftReview='needs-human-review';
   report.status=[report.originalDraft,report.finalDraft].some(draft=>draft.status==='incomplete')||
    report.ui.some(e=>['blocked','failed','incomplete'].includes(e.status))?'incomplete':'needs-human-review';
  }
  stage='end-state';
  report.final=await freshCounts(page);report.finalCompute=await safetySnapshot(page);
  assert.deepEqual(report.finalCompute,noCompute);
  assert.deepEqual(report.final,{'conversation.list':mode==='probe'?0:1,'task.list':mode==='probe'?0:1,'workflow.list':0});
  observe();
 }catch(error){
  report.status=error instanceof ReviewStop?error.status:'failed';report.stage=stage;report.reason=codeOnly(error);
  report.next=error instanceof ReviewStop?error.next:'核对该阶段、audit.jsonl 和当前正常构建。未自动重发或切换账号。';
 }finally{
  if(app)try{await app.close();}catch{report.cleanup='unconfirmed';report.status='failed';}
  try{
   if(fs.existsSync(journal)){
    const audit=observe({reject:false});
    report.providerTurns=audit.filter(e=>e.event==='adapter-dispatch').length;
    report.nativeTurnSent=report.providerTurns>0;
    if(report.nativeTurnSent){report.actualRoute='product Codex subscription';report.modelResponse=report.catalog?.modelResponse==='observed'?'observed':'not-confirmed';}
    report.routeObservations=audit.filter(e=>[...violationEvents,'connection-started','connection','account-state','catalog','route-failed','route-changed','provider-disconnected','provider-request','approval-declined','provider-public-search'].includes(e.event));
    report.toolDispatches=audit.filter(e=>['tool-dispatch','first-save','save-unconfirmed','tool-returned'].includes(e.event));
    report.queueObservations=audit.filter(e=>e.event==='queue-read');
    if(report.queueObservations.some(row=>row.items!==0)){report.status='failed';report.reason='unexpected-follow-up-queue-state';}
    if(audit.some(e=>violationEvents.includes(e.event))){report.status='failed';report.reason='acceptance-boundary-denied';}
    else if(audit.some(e=>e.event==='route-changed')){report.status='failed';report.reason='selected-model-rerouted';report.modelResponse='not-confirmed';}
    if(mode!=='run'&&report.nativeTurnSent){report.status='failed';report.reason='read-only-mode-attempted-native-turn';}
    if(report.providerTurns>1){report.status='failed';report.reason='unexpected-second-native-turn';}
   }
  }catch{report.status='failed';report.reason='audit-readback-unavailable';}
  report.exitMeaning='catalog-observed/needs-human-review=0; incomplete/failed=1; blocked=2';
  try{jsonWrite(path.join(capture,'receipt.json'),report);}finally{
   fs.closeSync(lock);
   // Remove only the known lock created by this invocation, not evidence or profiles.
   fs.unlinkSync(checkReal(lockPath,'file'));
  }
  console.log(JSON.stringify({run:report.run,capture:report.capture,status:report.status,reason:report.reason,next:report.next}));
  process.exitCode=report.status==='blocked'?2:['needs-human-review','catalog-observed'].includes(report.status)?0:1;
 }
}

if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(HERE)){
 try{await main(process.argv.slice(2));}catch(error){
  const usage=error?.message?.startsWith('Usage:');
  console.error(JSON.stringify({status:'blocked',reason:usage?error.message:error instanceof ReviewStop?error.code:'unsafe-or-unavailable-local-review-input',
   next:usage?undefined:error instanceof ReviewStop?error.next:'使用同一当前构建、正常桌面环境和脚本生成的隔离 run 标识。不要指向用户配置目录。'}));
  process.exitCode=2;
 }
}
