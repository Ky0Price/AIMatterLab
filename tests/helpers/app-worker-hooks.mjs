// Actual App source under a deterministic hook harness; children and IPC are fixtures.
import fs from 'node:fs';
import ts from 'typescript';
import {randomUUID} from 'node:crypto';
import * as taskWorkerBinding from '../../contracts/compute/task-worker-binding.mjs';
import {preparedProjectId} from '../../contracts/compute/deployment.mjs';
import * as shell from '../../frontend/app/workspace-shell.mjs';
import * as navigation from '../../frontend/app/workspace-navigation.mjs';
import * as projectFollow from '../../frontend/app/project-follow.mjs';
import * as workflowsOwner0 from "../../frontend/features/workflows/workflow-catalog.mjs";
import * as workflowsOwner1 from "../../contracts/workflows/plan.mjs";
const workflows={...workflowsOwner0,...workflowsOwner1};

import * as diagnostics from "../../frontend/features/diagnostics/ui-diagnostics.mjs";
import * as repairRequest from "../../frontend/features/diagnostics/repair-request.mjs";

import * as computeCommand from "../../frontend/features/compute/compute-connection-command.mjs";
import * as sshGuideQueue from "../../frontend/app/ssh-guide-queue.mjs";
import * as selectedServiceRecords from '../../frontend/features/runs/selected-service-records.mjs';

import {memoryStorage} from './agent-hooks.mjs';
import {loadConversationSelection} from './conversation-selection-hooks.mjs';
import {fixtureStateHooks,compileFixtureComponent,fixtureDisclosure,fixtureStateNode,fixtureStates,frontendComponentLoader,loadOperationDiagnostics} from './frontend-component-loader.mjs';
const approvalOptions=frontendComponentLoader()('frontend/features/settings/approval-options.ts');
const roadmapEvidence=frontendComponentLoader()('frontend/features/workflows/roadmap-tool-evidence.ts');
const deletionControls=frontendComponentLoader()('frontend/features/conversations/deletion-controls.ts');
const magusText=frontendComponentLoader()('frontend/ui/magus-text.ts');
const conversationRow=frontendComponentLoader({
 react:{memo:component=>component},'react/jsx-runtime':{jsx:fixtureStateNode,jsxs:fixtureStateNode},
 '../../ui/Tooltip':{default:'./Tooltip'},'../../ui/i18n':{t:value=>value},
 './ConversationAttention':{ConversationAttentionBadges:'ConversationAttentionBadges'},
 './ConversationMenu':{default:'./ConversationMenu'},'./ConversationResourceStatus':{default:'ConversationResourceStatus'},
})('frontend/features/conversations/ConversationRow.tsx').default;
const source=fs.readFileSync(new URL('../../frontend/app/App.tsx',import.meta.url),'utf8');
const compiled=compileFixtureComponent(source);
const connectionUi={exports:{}};new Function('module','exports',ts.transpileModule(fs.readFileSync(new URL('../../frontend/features/compute/ssh-connection-types.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(connectionUi,connectionUi.exports);
const compileRenderer=file=>ts.transpileModule(fs.readFileSync(new URL('../../frontend/'+file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const desktopTaskSource={exports:{}};
new Function('module','exports',compileRenderer('features/compute/desktop-task-source.ts'))(desktopTaskSource,desktopTaskSource.exports);
const shortcuts={exports:{}};
new Function('exports','Element',compileRenderer('app/workspace-shortcuts.ts'))(shortcuts.exports,class FixtureElement{});
const preferencesCompiled=compileRenderer('ui/preference-storage.ts');
const layoutCompiled=compileRenderer('app/useWorkspaceLayout.ts');
const guideProgressCompiled=ts.transpileModule(fs.readFileSync(new URL('../../frontend/features/onboarding/cluster-guide-progress.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const reviewSource=ts.createSourceFile('RunReview.tsx',fs.readFileSync(new URL('../../frontend/features/runs/RunReview.tsx',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const taskModuleSource=reviewSource.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='taskModule').getText(reviewSource).replace(/^export /,'');
const taskModule=new Function('t',ts.transpileModule(taskModuleSource,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText+'; return taskModule;')(value=>value);
const navigationModules=Object.fromEntries(['frontend/features/workflows/useToolWorkflowNavigation.ts','frontend/api/tool-workflows.ts','frontend/api/compute-resources.ts','frontend/api/deployment-client.ts','frontend/api/studio.ts','frontend/features/ui-customization/useFrontendFsm.ts'].map(file=>[file,ts.transpileModule(fs.readFileSync(new URL('../../'+file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText]));
// App tests explicitly acknowledge the child guide result; no automatic completion.
export function appWorkerHarness({override,storage=memoryStorage(),width=1440,workerSource,managedResources=[],managedConversations=[],historyEnabled=false,confirm=async()=>true}={}){
 const hooks=[],pending=[],listeners=[],calls=[],settings={distribution:'Saved Ubuntu',workerRoot:'~/saved',workerPort:8767,theme:'dark',skillRoots:[]};let cursor=0,dirty=false,tree,disposed=false;
 const notifications=[],conversationActivity=[];
 const toast={show:options=>notifications.push(options),dismiss:()=>{}};
 const {useState,useRef}=fixtureStateHooks(hooks,()=>cursor++,()=>{dirty=true;});
 const layoutEffects=[];
 const scheduleEffect=(queue,fn,deps)=>{const index=cursor++,previous=hooks[index];if(!previous||!deps||deps.some((value,i)=>!Object.is(value,previous.deps?.[i]))){const record={deps,cleanup:previous?.cleanup,fn};hooks[index]=record;queue.push(()=>{record.cleanup?.();record.cleanup=fn();});}};
 const useEffect=(fn,deps)=>scheduleEffect(pending,fn,deps);
 const useLayoutEffect=(fn,deps)=>scheduleEffect(layoutEffects,fn,deps);
 const useCallback=(callback,deps)=>{const index=cursor++;if(!hooks[index]||deps.some((value,i)=>!Object.is(value,hooks[index].deps[i])))hooks[index]={callback,deps};return hooks[index].callback;};
 const useMemo=(factory,deps)=>{const index=cursor++;if(!hooks[index]||deps.some((value,i)=>!Object.is(value,hooks[index].deps[i])))hooks[index]={value:factory(),deps};return hooks[index].value;};
 const standard=async(method,data)=>{
  if(method==='compute.resource.status')return {schemaVersion:1,selectionId:null,kind:null,profileId:null,profileVersion:null,sessionId:null,status:'none',operator:'unknown',processStatus:'unknown',alive:null,agentReady:false,reason:null,authentication:'not_observed',managedRuns:false};
  if(method==='state')return {settings};
  if(method==='frontendFsm.read')return {revision:0,baseRevision:'source-fixture',previousBaseRevision:null,catalog:{nodes:[],actions:[],placements:[],buttons:[],draft:null},buttons:[],nodes:[],edges:[],issues:[]};
  if(['conversation.list','conversation.groups','task.list','workflow.list'].includes(method))return [];
  if(method==='worker.status')return {status:'connected',checkedAt:1,...workerSource};
  if(method==='worker.restore')return {status:'connected',...data,checkedAt:1,...workerSource};
  if(method==='conversation.select'&&data?.new===true)return {fresh:true};
  if(['compute.managed.refresh','diagnostics.frontendError'].includes(method))return {};
  if(method==='settings')return {...settings,...data};
  if(method==='worker.request')return [];
  throw Error('Unexpected App fixture call '+method+' '+JSON.stringify(data));
 };
 const invoke=async(method,data)=>{calls.push({method,data});return override?override(method,data,standard):standard(method,data);};
 const conversationSelection=loadConversationSelection({react:{useState,useRef,useEffect},storage});
 const loadedNavigation=new Map();
 const guideProgress={exports:{}};new Function('module','exports','localStorage',guideProgressCompiled)(guideProgress,guideProgress.exports,storage);
 const preferences={exports:{}};new Function('exports','localStorage',preferencesCompiled)(preferences.exports,storage);
 function loadNavigation(file){
  if(loadedNavigation.has(file))return loadedNavigation.get(file).exports;const module={exports:{}};loadedNavigation.set(file,module);
  new Function('require','module','exports','window','crypto',navigationModules[file])(name=>{
  if(name==='react')return {useState,useRef,useEffect,useLayoutEffect,useCallback};
   if(file==='frontend/features/ui-customization/useFrontendFsm.ts'&&name==='../../api/studio')return loadNavigation('frontend/api/studio.ts');
   if(file==='frontend/features/ui-customization/useFrontendFsm.ts'&&name==='../../api/operation-diagnostics')return operationDiagnostics;
   if(file==='frontend/features/ui-customization/useFrontendFsm.ts'&&name==='../../ui/i18n')return {t:value=>value};
   if(file==='frontend/features/workflows/useToolWorkflowNavigation.ts'&&name==='../../api/tool-workflows')return loadNavigation('frontend/api/tool-workflows.ts');
   if(['frontend/api/tool-workflows.ts','frontend/api/compute-resources.ts','frontend/api/deployment-client.ts'].includes(file)&&name==='./studio')return loadNavigation('frontend/api/studio.ts');
   throw Error('Unexpected workflow-navigation dependency '+file+': '+name);
  },module,module.exports,window,{randomUUID});return module.exports;
 }
 const operationDiagnostics=loadOperationDiagnostics(invoke);
 const require=name=>{
  if(name==='../api/operation-diagnostics')return operationDiagnostics;
  if(name==='../ui/preference-storage')return preferences.exports;
  if(name==='../ui/ConfirmDialog')return {useConfirm:()=>confirm,ConfirmDialog:'./ConfirmDialog'};
  if(name==='../ui/Toast')return {useToast:()=>toast};
  if(name==='../ui/StatusBadge')return {statusLabel:value=>value};
  if(name==='../ui/Button')return {default:'button'};
  if(name==='../ui/Disclosure')return {default:fixtureDisclosure};
  if(name==='../ui/States')return fixtureStates;
  if(name==='../features/settings/appearance-defaults')return {recommendedMinimumFontSize:13};
  if(name==='../features/settings/approval-options')return approvalOptions;
  if(name==='../features/diagnostics/repair-request.mjs')return repairRequest;
  if(name==='../features/workflows/roadmap-tool-evidence')return roadmapEvidence;
  if(name==='../features/ui-customization/useFrontendFsm')return loadNavigation('frontend/features/ui-customization/useFrontendFsm.ts');
  if(name==='../features/ui-customization/CustomFsmSurface')return {baseFsmNode:()=>undefined,fsmActions:()=>({buttons:[],edges:[]}),CustomFsmButtons:'CustomFsmButtons',CustomFsmEdges:'CustomFsmEdges',CustomFsmSurface:'CustomFsmSurface'};
  if(name==='./workspace-shortcuts')return shortcuts.exports;
  if(name==='./useWorkspaceLayout')return layout.exports;
  if(name.endsWith('/SoftwareUpdate'))return {useWorkspaceUpdate:()=>({state:{phase:'disabled'},act:action=>invoke(action,{})})};
  if(name==='../features/compute/ssh-connection-types')return connectionUi.exports;
  if(name==='../features/compute/desktop-task-source')return desktopTaskSource.exports;
  if(name==='./project-follow.mjs')return projectFollow;
  if(name==='../features/onboarding/cluster-guide-progress')return guideProgress.exports;
  if(name==='../../contracts/compute/task-worker-binding.mjs')return taskWorkerBinding;
  if(name==='../../contracts/compute/deployment.mjs')return {preparedProjectId};
  if(name==='../ui/lazy-panel')return {lazyPanel:(name)=>'./'+name};
  if(name==='../features/workflows/task-drafts')return {clearTaskDrafts:id=>calls.push({method:'fixture.clearTaskDrafts',data:{id}})};
  if(name==='./ssh-guide-queue.mjs')return sshGuideQueue;
  if(name==='../features/runs/selected-service-records.mjs')return selectedServiceRecords;
  if(name==='react')return {useState,useRef,useEffect,useLayoutEffect,useMemo};
  if(name==='../api/compute-resources')return loadNavigation('frontend/api/compute-resources.ts');
  if(name==='../api/deployment-client')return loadNavigation('frontend/api/deployment-client.ts');
  if(name==='../api/conversation-history')return {hasConversationHistory:()=>historyEnabled,conversationHistory:{archive:data=>invoke('conversation.history.archive',data)}};
  if(name==='../features/conversations/ConversationRow')return {default:conversationRow};
   if(name==='../features/conversations/deletion-controls')return deletionControls;
  if(name==='react/jsx-runtime'){
   const jsx=(type,props,key)=>{
     const node=type===fixtureDisclosure?fixtureDisclosure(props):type===conversationRow?conversationRow(props):fixtureStateNode(type,props);
     return node&&key!==undefined?{...node,key}:node;
    };
   return {jsx,jsxs:jsx,Fragment:'fragment'};
  }
  if(name==="../features/compute/useManagedResources")return {useManagedResources:()=>({resources:typeof managedResources==='function'?managedResources():managedResources,conversations:managedConversations,sources:[],refreshSchedules:()=>void invoke('compute.managed.refresh',{}).catch(()=>{})})};
  if(name==="../features/conversations/useConversationActivity")return {useConversationActivity:()=>conversationActivity,nextConversationAttention:()=>undefined,activityKey:({provider,threadId})=>provider+':'+threadId};
  if(name==='../features/conversations/EvidenceSelection')return {EvidenceConversation:{Provider:'EvidenceConversation.Provider'},EvidenceSelection:'EvidenceSelection'};
  if(name==='../features/diagnostics/diagnostic-repair-context')return {DiagnosticRepairContext:{Provider:'DiagnosticRepairContext.Provider'},useDiagnosticRepair:()=>null};
  if(name==="../features/conversations/ConversationResourceStatus")return {__esModule:true,default:'ConversationResourceStatus'};
  if(name==="../features/conversations/useConversationSelection")return conversationSelection;
  if(name==="../features/workflows/useToolWorkflowNavigation")return loadNavigation('frontend/features/workflows/useToolWorkflowNavigation.ts');
  if(name==="../features/runs/RunReview")return {__esModule:true,default:'./RunReview',taskModule};
  if(name==='lucide-react')return new Proxy({},{get:(_target,key)=>String(key)});
  if(name==='./workspace-shell.mjs')return shell;
  if(name==='./workspace-navigation.mjs')return navigation;
  if(["../features/workflows/workflow-catalog.mjs","../../contracts/workflows/plan.mjs"].includes(name))return workflows;
  if(["../features/diagnostics/ui-diagnostics.mjs"].includes(name))return diagnostics;
  if(["../features/compute/compute-connection-command.mjs"].includes(name))return computeCommand;
  if(name==="../../package.json")return {version:'source-fixture'};
  if(["../api/worker","../api/studio","../ui/presentation/paths","../ui/presentation/engines","../../api/worker"].includes(name))return {invoke,api:(method,target,data,projectScope,expectedSourceId)=>invoke('worker.request',{method,target,data,...projectScope?{projectScope}:{},...expectedSourceId?{expectedSourceId}:{}}),readWorkerStatus:()=>invoke('worker.status'),restoreWorker:owner=>invoke('worker.restore',typeof owner==='string'?{taskId:owner}:owner),engines:[],wslPath:value=>value};
  if(["../ui/i18n","../../ui/i18n"].includes(name))return {t:value=>value,tr:value=>value,getLanguage:()=>'zh-CN',setLanguage:()=>{}};
  if(["../ui/magus-text","../../ui/magus-text"].includes(name))return magusText;
  return new Proxy({default:'./'+name.split('/').pop()},{get:(target,key)=>target[key]??String(key)});
 };
 const keyListeners=new Set(),module={exports:{}},document={documentElement:{dataset:{},style:{setProperty(){}}},
  addEventListener(type,fn){if(type==='keydown')keyListeners.add(fn);},removeEventListener(type,fn){if(type==='keydown')keyListeners.delete(fn);},
  querySelector(selector){return this.querySelectorAll(selector)[0]??null;},
  // Project dialog presence so App runs its real shortcut dispatch and guards.
  querySelectorAll(selector){return selector.startsWith('[role="dialog"]')?all(tree).filter(node=>node.type==='Modal').map(node=>({
   closest(){return null;},querySelector(child){
    if(child==='.settings-layout')return all(node).find(value=>value.type==='./SettingsPage');
    const id=/^\[data-testid="([^"]+)"\]$/.exec(child)?.[1];
    return id&&all(node).find(value=>value.props?.['data-testid']===id);
   },
  })):[];}};
 const window={innerWidth:width,dispatchEvent(){},addEventListener(){},removeEventListener(){},studio:{invoke,conversationHistory:historyEnabled,onEvent:fn=>{listeners.push(fn);return()=>listeners.splice(listeners.indexOf(fn),1);}}};
 const layout={exports:{}};new Function('require','exports','window',layoutCompiled)(require,layout.exports,window);
 let intervalId=0;
 const intervals=new Map(),addInterval=(callback,delay)=>{const id=++intervalId;intervals.set(id,{callback,delay});return id;};
 new Function('require','module','exports','localStorage','window','document','crypto','setInterval','clearInterval','requestAnimationFrame','cancelAnimationFrame',compiled)(require,module,module.exports,storage,window,document,{randomUUID},addInterval,id=>intervals.delete(id),()=>1,()=>{});
 function render(){cursor=0;dirty=false;tree=module.exports.App();while(layoutEffects.length)layoutEffects.shift()();}
 async function flush(){for(let i=0;i<20;i++){while(pending.length)pending.shift()();await new Promise(resolve=>setImmediate(resolve));if(dirty&&!disposed)render();}}
 function all(node){if(Array.isArray(node))return node.flatMap(all);if(!node||typeof node!=='object')return [];return [node,...all(node.props?.summary),...all(node.props?.children)];}
 function find(predicate){const node=all(tree).find(predicate);if(!node)throw Error('App fixture node not found');return node;}
 function text(node){if(Array.isArray(node))return node.map(text).join('');if(node===null||node===undefined||typeof node==='boolean')return '';if(typeof node!=='object')return String(node);return text(node.props?.children);}
 function emit(event){for(const listener of [...listeners])listener(event);}
 // Existing worker-recovery cases exercise the unchanged task-specific review entry.
 function connect(){find(node=>node.type==='./Agent').props.onReviewWorker();render();}
 function openSettings(){find(node=>node.type==='button'&&node.props?.['aria-label']==='设置').props.onClick();render();return find(node=>node.type==='./SettingsPage').props;}
 function unmount(){disposed=true;for(const hook of hooks)hook?.cleanup?.();}
 function replayStrictEffects(){while(pending.length)pending.shift()();for(const hook of hooks)if(hook?.fn)hook.cleanup?.();for(const hook of hooks)if(hook?.fn)hook.cleanup=hook.fn();}
 function tickInterval(delay){for(const interval of [...intervals.values()])if(interval.delay===delay)interval.callback();}
 function pressShortcut(key){
  const event={key,ctrlKey:true,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},stopPropagation(){}};
  for(const listener of keyListeners)listener(event);
  return event.defaultPrevented;
 }
 render();return {calls,settings,find,findAll:()=>all(tree),text,flush,emit,connect,openSettings,unmount,storage,render,replayStrictEffects,notifications,tickInterval,pressShortcut};
}
