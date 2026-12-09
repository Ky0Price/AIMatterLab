// Test inputs and renderer actions shared by the two isolated native tools checks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {Catalog} from '../backend/main/workspace/catalog.mjs';
import {TaskRecords} from '../backend/main/workspace/task-records.mjs';
import {createSetupGuide} from '../desktop/platform/setup-guide.mjs';

export const helperUrl=import.meta.url;
export const helperSha256=createHash('sha256').update(fs.readFileSync(new URL(helperUrl))).digest('hex');

/** Seed only a stored input, not a live conversation turn, permission or worker reply. */
export function seedOfflineToolDraft(profile,{name,projectId=null}){
 fs.mkdirSync(profile); // Refuse to reuse a profile even when called outside the CLI.
 const catalog=new Catalog(path.join(profile,'studio'));
 try{
  createSetupGuide({catalog,existingProfile:false,directory:profile,directoryKind:'profile'});
  const records=new TaskRecords(catalog,()=>{}),provider='compatible',threadId='native-offline-fixture-'+randomUUID();
  const conversation=records.remember({provider,threadId,projectId,name});
  records.rename({id:conversation.id,name});
  // A saved, empty local transcript lets the real history route open this test
  // conversation without a live provider, model, credentials or turns.
  catalog.put('api-dsh-history',threadId,{schemaVersion:1,harness:'dsh',id:threadId,provider,name,turns:[],updatedAt:Date.now()});
  // Use the storage operation behind save_calculation_workflow, not a mocked human turn or tool call.
  const {task,created}=records.startConversationDraft(provider,threadId,{
   name,parameters:{engine:'',files:[]},steps:['Review saved input (offline fixture only)'],missing_fields:[],
  },name);
  assert.equal(created,true);
  return {taskId:task.id,conversationId:conversation.id,provider,threadId,name,projectId,parameterRevision:task.parameterRevision};
 }finally{catalog.db.close();}
}

export function catalogRows(profile,kind){
 const db=new DatabaseSync(path.join(profile,'studio','catalog.sqlite'),{readOnly:true});
 try{return db.prepare('SELECT id, CAST(data AS TEXT) AS data FROM records WHERE kind=? ORDER BY id').all(kind).map(({id,data})=>({id,data:JSON.parse(data)}));}
 finally{db.close();}
}

export function assertOfflineDraft(profile,fixture,before){
 const rows=catalogRows(profile,'agent-task');
 assert.equal(rows.length,1);
 const [{id,data:task}]=rows;
 assert.equal(id,fixture.taskId);
 assert.equal(task.id,fixture.taskId);
 assert.equal(task.name,fixture.name);
 assert.equal(task.provider+':'+task.threadId,fixture.conversationId);
 assert.equal(task.projectId,fixture.projectId);
 assert.equal(task.workflowVersion,2);
 assert.equal(task.conversationDraft,true);
 assert.equal(task.parameterRevision,fixture.parameterRevision);
 assert.equal(task.review.status,'not_run');
 assert.equal(task.workspaceChoice,'pending');
 for(const key of ['workspace','authoring','deployment','deploymentDraft','execution','roadmap'])assert.equal(task[key],undefined,key);
 assert.deepEqual(task.artifacts,[]);
 const conversations=catalogRows(profile,'conversation');
 assert.equal(conversations.length,1);
 assert.equal(conversations[0].id,fixture.conversationId);
 assert.equal(conversations[0].data.taskId,fixture.taskId);
 if(before)assert.deepEqual(task,before,'Opening the stored draft must not modify it');
 return task;
}

export function assertNoOfflineServiceRecords(profile){
 for(const kind of ['tool-workflow-index','tool-workflow-creation','roadmap-execution-index','tool-configuration-index','tool-guidance-binding',
  'worker-binding','compute-profile','workspace-index','conversation-compute-run','managed-compute-submit-attempt','conversation-operation-approvals','agent-follow-up-queue']){
  assert.deepEqual(catalogRows(profile,kind),[],'Unexpected offline catalog records: '+kind);
 }
}

export function setupNativeToolProfile(app,config){
 assert.equal(process.env.STUDIO_PROFILE_DIR,config.profile);
 assert.equal(fs.existsSync(config.profile),!!config.draftFixture);
 if(config.draftFixture)assertOfflineDraft(config.profile,config.draftFixture);
 else fs.mkdirSync(config.profile);
 for(const folder of [config.sessionData,config.appData])fs.mkdirSync(folder);
 app.setPath('appData',config.appData);
 app.setPath('userData',config.profile);
 app.setPath('sessionData',config.sessionData);
}

// The wrapper runs the real IPC handler exactly once. It observes facts without
// altering the request/reply. Disallowed channels and bad scopes fail before dispatch.
export function observeNativeToolIpc(ipcMain,config,receipt,finish,{extra=[],before,after,expectedRejection}={}){
 const allowed=new Set([...config.startupObservations,'state','conversation.list','conversation.groups','task.list','task.read','workflow.list',
  'compute.resource.status','worker.restore','worker.status','onboarding.progress',...extra]);
 if(config.draftFixture){
  allowed.add('conversation.approvalMode.read');
  // Selecting the saved draft also reads its first turn-directory page and empty input index.
  allowed.add('conversation.history.directory');
  allowed.add('conversation.history.inputs');
  // Opening the isolated saved conversation checks for an outstanding terminal approval.
  allowed.add('compute.terminalApproval.pending');
  allowed.add('agent.queue'); // Only the exact read action is admitted below.
 }
 const register=ipcMain.handle.bind(ipcMain);
 ipcMain.handle=(channel,handler)=>register(channel,async(event,value)=>{
  const method=channel.slice('studio:'.length);
  const row={id:receipt.ipc.length+1,channel,startedAt:Date.now()};receipt.ipc.push(row);
  try{
   assert(channel==='studio:'+method&&allowed.has(method),'Unexpected native IPC: '+channel);
   if(method==='onboarding.progress')assert.deepEqual(value,{page:'complete'});
   if(method==='diagnostics.performance')assert(['renderer-interactive','workspace-observed'].includes(value?.phase));
   if(method==='worker.restore')assert.deepEqual(value,value?.taskId&&config.draftFixture?{taskId:config.draftFixture.taskId}:{scope:'global'});
   if(method==='task.read')assert.deepEqual(value,{id:config.draftFixture?.taskId});
   if(method==='conversation.approvalMode.read')assert.deepEqual(value,{provider:config.draftFixture.provider,threadId:config.draftFixture.threadId});
   if(method==='conversation.history.directory')assert.deepEqual(value,{conversationId:config.draftFixture.conversationId});
   if(method==='conversation.history.inputs')assert.deepEqual(value,{conversationId:config.draftFixture.conversationId,turnIds:[],unlinked:true});
   if(method==='compute.terminalApproval.pending'){
    assert(config.draftFixture,'Terminal approval observation requires the isolated draft fixture');
    assert.deepEqual(value,{});
   }
   if(method==='agent.queue'){
    const fixture=config.draftFixture;
    assert(fixture,'Follow-up queue observation requires the isolated draft fixture');
    assert.deepEqual(value,{provider:fixture.provider,threadId:fixture.threadId,action:'read'});
   }
   before?.(method,value,row);
  }catch(error){row.error=error.message;finish(error);throw error;}
  let result;
  try{result=await handler(event,value);}
  catch(error){
   row.error=String(error.message||error);
   if(expectedRejection?.(method,error)){row.expectedOfflineFailure=true;throw error;}
   finish(error);throw error;
  }
  try{
   row.completedAt=Date.now();
   if(method==='onboarding.progress'){assert.equal(result.page,'complete');row.observation={page:result.page};}
   if(method==='worker.restore'||method==='worker.status'){
    assert.equal(result.status,'disconnected');
    if(method==='worker.restore'){
     assert.equal(result.reason,value.taskId?'binding_missing':'explicit_binding_missing');
     if(value.taskId)assert.equal(result.taskId,value.taskId);
    }
    row.observation={status:result.status,reason:result.reason,taskId:result.taskId};
   }
   if(method==='compute.managed.snapshot')assert.deepEqual(result,{resources:[],conversations:[],sources:[],runConversations:[],notices:[]});
   if(method==='conversation.approvalMode.read'){
    assert.deepEqual(result,{agentApprovalMode:'manual',developerComputeWorkspaceId:null});
    row.observation={agentApprovalMode:result.agentApprovalMode,developerComputeWorkspaceId:result.developerComputeWorkspaceId};
   }
   if(method==='conversation.history.directory'){
    assert.deepEqual(result,{entries:[],before:null});
    row.observation={conversationId:value.conversationId,entryCount:0};
   }
   if(method==='conversation.history.inputs'){
    assert.deepEqual(result,{conversationId:config.draftFixture.conversationId,entries:[],unlinked:[]});
    row.observation={conversationId:value.conversationId,entryCount:0,unlinkedCount:0};
   }
   if(method==='compute.terminalApproval.pending'){
    assert.equal(result,null,'Expected no pending terminal approval in the isolated fixture');
    row.observation={pending:false};
   }
   if(method==='agent.queue'){
    const {provider,threadId,conversationId}=config.draftFixture;
    assert.deepEqual(result,{queue:{provider,threadId,revision:0,after:null,pause:null,items:[]}});
    row.observation={conversationId,revision:0,itemCount:0};
   }
   after?.(method,value,result,row);
   return result;
  }catch(error){row.error=error.message;finish(error);throw error;}
 });
}

/** Evaluated in the renderer, with no route setters or test-only handlers. */
function visibleControl(selector,labels=null,disabled=false,click=false){
 const matches=[...document.querySelectorAll(selector)].filter(node=>node.getClientRects().length&&
  getComputedStyle(node).visibility==='visible'&&!node.closest('[hidden],[inert]')&&
  (node.matches(':disabled,[aria-disabled="true"]')===disabled)&&(!labels||labels.includes(node.textContent.trim())));
 if(click){if(matches.length!==1)throw Error('Expected one visible '+(disabled?'disabled':'enabled')+' control: '+selector+' '+JSON.stringify(labels));matches[0].click();}
 return matches.length===1;
}

export function nativeToolUi({evaluate,until},receipt){
 const control=(selector,labels,disabled,click)=>evaluate(`(${visibleControl.toString()})(${JSON.stringify(selector)},${JSON.stringify(labels??null)},${!!disabled},${!!click})`);
 const ready=(selector,labels)=>control(selector,labels);
 const click=async(selector,labels)=>{await until('visible enabled '+selector+(labels?' '+labels.join(' / '):''),()=>ready(selector,labels));await control(selector,labels,false,true);};
 const clickDisabled=(selector,labels)=>control(selector,labels,true,true);
 async function skipSetup(){
  await until('secure renderer and visible first-run guide',()=>evaluate(`!!document.querySelector('.shell')&&typeof window.studio?.invoke==='function'&&typeof window.require==='undefined'&&typeof window.process==='undefined'&&!!document.querySelector('[data-testid="setup-assistant"]')?.getClientRects().length`));
  const start=receipt.ipc.length;
  await click('[data-testid="setup-assistant"] button',['跳过引导','Skip setup']);
  await until('real onboarding complete and interactive shell',async()=>receipt.ipc.slice(start).some(row=>row.channel==='studio:onboarding.progress'&&row.observation?.page==='complete')&&await evaluate(`!!document.querySelector('.shell:not([inert])')&&!document.querySelector('[data-testid="setup-assistant"]')`));
 }
 async function command(labels){
  await evaluate(`(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true,cancelable:true}))`);
  await click('.command-list button',labels);
  await until('command palette dismissed',()=>evaluate(`!document.querySelector('.command-list')`));
 }
 async function showWorkspacePane(){
  const toggle='[data-testid="show-workspace"][aria-pressed="false"]';
  if(await ready(toggle))await click(toggle);
 }
 async function reload(owner){
  const loaded=new Promise(resolve=>owner.webContents.once('did-finish-load',resolve));
  owner.webContents.reload();await loaded;
  await until('reloaded production shell without setup overlay',()=>evaluate(`!!document.querySelector('.shell:not([inert])')&&!document.querySelector('[data-testid="setup-assistant"]')`));
 }
 return {click,clickDisabled,ready,skipSetup,command,showWorkspacePane,reload};
}
