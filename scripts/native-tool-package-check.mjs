// Production Electron acceptance for local package metadata and offline configuration.
// Only the folder picker is supervised; production IPC requests/replies are not replaced.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {desktopRoot} from './desktop-launch.mjs';
import {finishNativeToolCheck,nativeCheckMain,prepareNativeConversationCheck,runNativeToolCheck} from './native-conversation-check.mjs';
import {helperUrl,helperSha256,seedOfflineToolDraft} from './native-tool-check-helpers.mjs';
import {createCpuReference} from '../developer/skills/studio-tool-integration/scripts/create-cpu-reference.mjs';
import {createToolPackageRegistry} from '../backend/main/tools/package-registry.mjs';
import {Catalog} from '../backend/main/workspace/catalog.mjs';

export function prepareNativeToolPackageCheck({repoRoot=desktopRoot,...options}){
 const prepared=prepareNativeConversationCheck({repoRoot,...options}),base=path.join(prepared.target,'fixtures'),name='cpu-worker-reference-package';
 const roots=['initial','updated','moved'].map(part=>path.join(base,part,name));
 // The generator pins source in the new fixture's own Git repo, never this checkout.
 createCpuReference({output:roots[0]});
 fs.mkdirSync(path.dirname(roots[1]),{recursive:true});fs.cpSync(roots[0],roots[1],{recursive:true});
 fs.appendFileSync(path.join(roots[1],'manual.md'),'\nNative package update fixture: human instructions changed.\n');
 fs.mkdirSync(path.dirname(roots[2]),{recursive:true});fs.cpSync(roots[1],roots[2],{recursive:true});
 const catalog=new Catalog(path.join(base,'inspection-catalog'));let inspections;
 try{const registry=createToolPackageRegistry({catalog,storeRoot:path.join(base,'unused-inspection-store')});inspections=roots.map(package_root=>registry.inspect({package_root}));}
 finally{catalog.db.close();}
 const versions=inspections.map(value=>value.package_version),packageId=inspections[0].package_id;
 assert(inspections.every(value=>value.package_id===packageId));
 assert.notEqual(versions[0],versions[1]);assert.equal(versions[1],versions[2]);
 const draftFixture=seedOfflineToolDraft(prepared.config.profile,{name:'Native deployment offline fixture',projectId:'native-retained-project'});
 const config={...prepared.config,roots:roots.map(root=>fs.realpathSync(root)),versions,packageId,draftFixture,helperUrl,helperSha256};
 return finishNativeToolCheck(prepared,nativeToolHarness,
  harnessSha256=>({scope:'Registration, version update, relocation, frozen history and offline configuration/deployment',fixture:{versions,packageId,dialog:'Only the three generated fixture directories; no physical file picker audit',draft:{...draftFixture,kind:'preseeded saved conversation draft for offline deployment only'}},helperSha256,harnessSha256}),
  {config,dialog:true});
}

async function nativeToolHarness(config){
 const receipt={schema_version:1,scope:'Production Electron React/preload/main/SQLite, DOM-triggered user entries and supervised test-folder selection',version:config.version,status:'running',fixture:config.draftFixture,checks:[],ipc:[],network:[],errors:[],not_run:['physical input or picker audit','ordinary conversation first-save or model calls','tool installation or functional tests','compute service, jobs and scientific execution','packaged executable']};
 const lifecycle=nativeOfflineLifecycle({app,session,process,fs,assert,createHash},config,receipt,{timeout:'Native package acceptance timed out',network:'Unexpected external network',window:'Unexpected window',finishedAt:true});
 const {save,finish,watch,evaluate,until,record,renderer:rendererEvidence}=lifecycle;
 save();
 try{
  assert.equal(createHash('sha256').update(fs.readFileSync(new URL(config.helperUrl))).digest('hex'),config.helperSha256);
  const helpers=await import(config.helperUrl);
  const {setupNativeToolProfile,assertOfflineDraft,assertNoOfflineServiceRecords,catalogRows,observeNativeToolIpc,nativeToolUi}=helpers;
  setupNativeToolProfile(app,config);
  const draftBefore=assertOfflineDraft(config.profile,config.draftFixture);
  const {click,clickDisabled,skipSetup,command,showWorkspacePane,reload}=nativeToolUi(lifecycle,receipt);
  const panel='[data-testid="tool-packages-panel"]',candidate='[data-testid="tool-package-candidate"]',current='[data-testid="tool-package-record"]';
  const actions=[['register','登记此工具包','Register this tool package'],['update','更新为此版本','Update to this version'],['relocate','仅更新包位置','Update package location only']];
  const mutationMethods=actions.map(([method])=>'tools.packages.'+method);
  const mutations=()=>receipt.ipc.filter(row=>mutationMethods.some(method=>row.channel==='studio:'+method));
  const of=(method,start=0)=>receipt.ipc.slice(start).filter(row=>row.channel==='studio:'+method);
  let choices=0,expectedAction=null,selectingDraft=false,openingDeployment=false;
  dialog.showOpenDialog=async(owner,options)=>{
   assert.equal(owner,appWindow,'Only the production package picker may choose a fixture');
   assert.deepEqual(options,{properties:['openDirectory']});
   assert(expectedAction&&choices===expectedAction.index&&of('tools.packages.choose').length===choices+1,'Unexpected folder dialog');
   return {canceled:false,filePaths:[config.roots[choices++]]};
  };
  let appWindow;
  const summary=value=>({package_id:value.package_id,package_version:value.package_version,record_id:value.record_id,revision:value.revision,package_root:value.package_root,package_roots:value.package_roots,versions:value.versions,snapshot_root:value.snapshot_root,scope:value.scope,immutable:value.immutable,installation:value.installation?.status,tests:value.tests?.status});
  observeNativeToolIpc(ipcMain,config,receipt,finish,{
   extra:['tools.packages.choose','tools.packages.inspect','tools.packages.read','tools.packages.list',...mutationMethods,
    'tools.configurations.list','tools.configurations.context','worker.request','conversation.select','conversation.history.page','task.deployment.open'],
   before(method,value,row){
    if(method==='tools.packages.choose')assert(expectedAction&&choices===expectedAction.index);
    if(method==='tools.packages.inspect')assert.deepEqual(value,{package_root:config.roots[expectedAction?.index]});
    if(mutationMethods.includes(method)){
     const {index,operation}=expectedAction??{};
     assert.equal(method,operation,'Unexpected package mutation');
     assert.equal(mutations().length,index+1,'Each visible action must reach the real handler once');
     assert.deepEqual(value,{package_root:config.roots[index],...index?{package_id:config.packageId,expected_revision:index}:{}});
     row.request=value;
    }
    if(method==='tools.packages.read'){
     assert.deepEqual(value,{package_id:config.packageId,...value?.package_version?{package_version:value.package_version}:{}});
     assert(!value.package_version||config.versions.includes(value.package_version));row.request=value;
    }
    if(method==='worker.request'){
     assert.deepEqual(value,{method:'GET',target:'/api/environments',data:undefined});
     assert.equal(of(method).length,1);row.request={method:value.method,target:value.target};
    }
    if(method==='conversation.select')assert(selectingDraft&&value?.id===config.draftFixture.conversationId&&Object.keys(value).length===1);
    if(method==='conversation.history.page')assert.deepEqual(value,{conversationId:config.draftFixture.conversationId});
    if(method==='task.deployment.open')assert(openingDeployment&&value?.taskId===config.draftFixture.taskId&&Object.keys(value).length===1);
   },
   after(method,value,result,row){
    if(method==='tools.packages.choose')assert.equal(result.package_root,config.roots[choices-1]);
    if(method==='tools.packages.inspect'){
     assert.equal(result.package_id,config.packageId);assert.equal(result.package_version,config.versions[choices-1]);row.observation={package_id:result.package_id,package_version:result.package_version};
    }
    if(mutationMethods.includes(method)||method==='tools.packages.read')row.record=summary(result);
    if(method==='tools.packages.list')row.observation=result.map(({package_id,package_version,revision})=>({package_id,package_version,revision}));
    if(method==='worker.request')assert.fail('Offline environments read unexpectedly succeeded');
    if(method==='conversation.select'||method==='task.deployment.open'){
     const conversation=method==='conversation.select'?result:result.conversation;
     assert.equal(conversation.id,config.draftFixture.conversationId);assert.equal(conversation.taskId,config.draftFixture.taskId);
     assert.equal(result.task.id,config.draftFixture.taskId);assert.equal(result.task.projectId,config.draftFixture.projectId);
     row.observation={conversationId:conversation.id,taskId:result.task.id,projectId:result.task.projectId};
    }
   },
   expectedRejection:(method,error)=>method==='worker.request'&&error.message==='Connect the WSL worker first',
  });
  watch(check);
  const inspect=()=>evaluate(`(()=>{
   const panel=document.querySelector(${JSON.stringify(panel)}),record=panel?.querySelector(${JSON.stringify(current)}),candidate=panel?.querySelector(${JSON.stringify(candidate)});
   const select=record?.querySelector('select'),picker=panel?.querySelector(':scope > label select');
   return {visible:!!panel?.getClientRects().length,candidate:!!candidate?.getClientRects().length,
    version:select?.value,versions:select?[...select.options].map(option=>option.value):[],packageId:picker?.value,
    choices:picker?[...picker.options].map(option=>option.value).filter(Boolean):[],root:record?.querySelector(':scope > p.mono')?.textContent,
    error:panel?.querySelector('[data-testid="tool-package-error"] [role="alert"]')?.innerText||'',busy:panel?.querySelector('[data-testid="tool-package-choose"]')?.matches(':disabled,[aria-disabled="true"]'),
    target:!!panel?.querySelector('[data-testid="tool-configuration-target"]'),configuration:!!panel?.querySelector('[data-testid="tool-configuration-result"],[data-testid="tool-execution-skill"]')};
  })()`);
  async function select(selector,id){
   await evaluate(`(()=>{const value=document.querySelector(${JSON.stringify(selector)}),id=${JSON.stringify(id)};
    if(!value?.getClientRects().length||value.closest('[inert]')||value.matches(':disabled,[aria-disabled="true"]')||value.value===id||![...value.options].some(option=>option.value===id&&!option.disabled))throw Error('Exact visible package or version option unavailable');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(value,id);value.dispatchEvent(new Event('change',{bubbles:true}));
   })()`);
  }
  const waitRecord=(version,root)=>until('rendered package version and source location',async()=>{
   const value=await inspect();return value.visible&&value.packageId===config.packageId&&value.version===version&&value.root===root&&!value.busy&&!value.error&&value;
  });
  const snapshotFacts=entry=>{
   const store=path.join(config.profile,'tool-packages','versions',config.packageId),relative=path.relative(store,entry.snapshot_root);
   assert.equal(relative,path.join(entry.package_version,config.packageId+'-package'));
   const manual=path.join(entry.snapshot_root,'manual.md'),stat=fs.statSync(manual);
   assert(stat.isFile()&&(stat.mode&0o222)===0,'Snapshot manual is not frozen read-only');
   return {recordId:entry.record_id,version:entry.package_version,manualSha256:createHash('sha256').update(fs.readFileSync(manual)).digest('hex')};
  };
  async function check(owner){
   appWindow=owner;
   const renderer=rendererEvidence(owner);await skipSetup();
   await click('[data-testid="open-directory-extensions"]');
   await until('visible third-party package panel with empty real registry',async()=>of('tools.packages.list').some(row=>row.observation?.length===0)&&(await inspect()).visible);
   assert.deepEqual(catalogRows(config.profile,'tool-package'),[]);
   record('Skip setup and open Workspace → Tools and resources → Third-party tool packages',{renderer});
   const snapshots=[];
   let frozenRows;
   for(const [index,[mode,...labels]] of actions.entries()){
    const operation='tools.packages.'+mode,start=receipt.ipc.length;
    expectedAction={operation,index};
    await click(`${panel} [data-testid="tool-package-choose"]`);
    await until('real package inspection and visible candidate',async()=>of('tools.packages.inspect',start).some(row=>row.completedAt)&&(await inspect()).candidate);
    await click(`${candidate} .tool-package-declaration > summary`);
    await until('candidate shows the exact full version in the expanded declaration',()=>evaluate(`(()=>{const node=document.querySelector(${JSON.stringify(candidate+' .tool-package-declaration[open]')});return !!node&&[...node.querySelectorAll('code')].some(value=>value.getClientRects().length&&value.textContent===${JSON.stringify(config.versions[index])});})()`));
    await click(`${candidate} button`,labels);
    const ack=await until('real '+mode+' acknowledgement',()=>of(operation,start).find(row=>row.record));
    const value=await waitRecord(config.versions[index],config.roots[index]),entry=ack.record;
    const versions=[...new Set(config.versions.slice(0,index+1))];
    assert.deepEqual(value.versions,versions);
    assert.equal(value.candidate,false);
    assert.equal(entry.package_id,config.packageId);assert.equal(entry.package_version,config.versions[index]);
    assert.equal(entry.revision,index+1);assert.deepEqual(entry.versions,versions);assert.equal(entry.package_root,config.roots[index]);
    assert.deepEqual(entry.package_roots,config.roots.slice(0,index+1));assert.equal(entry.scope,'definition_checked');
    assert.equal(entry.immutable,true);assert.equal(entry.installation,'not_run');assert.equal(entry.tests,'not_run');
    assert.equal(of('tools.packages.inspect',start).length,1);assert.equal(of('tools.packages.choose',start).length,1);
    const [row,...more]=catalogRows(config.profile,'tool-package');assert.deepEqual(more,[]);assert.equal(row.id,config.packageId);
    assert.equal(row.data.revision,index+1);assert.equal(row.data.package_version,config.versions[index]);assert.equal(row.data.package_root,config.roots[index]);
    const stored=catalogRows(config.profile,'tool-package-version');assert.equal(stored.length,versions.length);
    assert(stored.some(row=>row.id===entry.record_id&&row.data.package_version===entry.package_version&&row.data.snapshot_root===entry.snapshot_root));
    if(index===2)assert.deepEqual(stored,frozenRows,'Relocation must not rewrite either frozen version');
    if(index===1)frozenRows=stored;
    snapshots.push(snapshotFacts(entry));
    expectedAction=null;
    record('actual package '+mode,{ipcId:ack.id,revision:entry.revision,...snapshots.at(-1),frozenVersions:stored.length,installation:entry.installation,tests:entry.tests});
   }
   assert.equal(choices,3);assert.notEqual(snapshots[0].recordId,snapshots[1].recordId);
   assert.notEqual(snapshots[0].manualSha256,snapshots[1].manualSha256);assert.deepEqual(snapshots[1],snapshots[2]);
   const savedCurrent=catalogRows(config.profile,'tool-package');
   await reload(owner);
   // Re-enter through visible navigation rather than depending on route restoration.
   await command(['工作区','Workspace']);await click('[data-testid="open-directory-extensions"]');
   await until('one package ID after renderer reload',async()=>{const state=await inspect();return state.choices.length===1&&state.choices[0]===config.packageId;});
   const start=receipt.ipc.length;
   await select(`${panel} > label select`,config.packageId);
   await waitRecord(config.versions[2],config.roots[2]);
   const latest=of('tools.packages.read',start);assert.equal(latest.length,1);assert.deepEqual(latest[0].request,{package_id:config.packageId});
   assert.equal(latest[0].record.revision,3);assert.deepEqual(snapshotFacts(latest[0].record),snapshots[2]);
   await select(`${current} select`,config.versions[0]);
   await waitRecord(config.versions[0],config.roots[2]);
   const history=of('tools.packages.read',start);assert.equal(history.length,2);
   assert.deepEqual(history[1].request,{package_id:config.packageId,package_version:config.versions[0]});
   assert.equal(history[1].record.revision,3);assert.deepEqual(snapshotFacts(history[1].record),snapshots[0]);
   assert.deepEqual(catalogRows(config.profile,'tool-package'),savedCurrent);assert.deepEqual(catalogRows(config.profile,'tool-package-version'),frozenRows);
   record('Reload reads persistent latest and exact read-only historical snapshot without repointing the package',{readIds:history.map(row=>row.id),latestVersion:config.versions[2],historicalVersion:config.versions[0],currentRevision:3});
   await click(`${current} [data-testid="tool-configuration-start"]`);
   const offline=await until('real disconnected configuration error',async()=>{const value=await inspect();return value.error&&!value.busy&&value;});
   assert.equal(offline.target,false);assert.equal(offline.configuration,false);
   const [rejected]=of('worker.request');assert(rejected?.expectedOfflineFailure);
   await click(`${panel} [data-testid="tool-package-error"] details:not([open]) > summary`);
   const details=await evaluate(`(()=>{const node=document.querySelector('[data-testid="tool-package-error"] details[open] pre');return node?.getClientRects().length?node.innerText:'';})()`);
   assert(details.includes(rejected.error));
   record('Explicit configuration reads environments once and displays the real disconnected error',{ipcId:rejected.id,planned:false,installed:false,tested:false,activated:false});
   // Keep the independent offline deployment assertion, using an existing fixture
   // conversation and real controls rather than task.create or a forced section.
   selectingDraft=true;await command([config.draftFixture.name]);
   await until('saved deployment fixture conversation selected',()=>of('conversation.select').find(row=>row.observation));
   await showWorkspacePane();
   await click('[data-testid="workflow-run-entry"]:not([open]) > summary');
   openingDeployment=true;await click('[data-testid="open-deployment"]');
   const deployment=await until('settled offline DeploymentPanel',()=>evaluate(`(()=>{const page=document.querySelector('[data-testid="deployment-page"]'),state=page?.querySelector('[data-testid="deployment-context-state"] strong');
    if(!state||!['尚未连接此流程的计算资源。','The compute resource for this workflow is disconnected.'].includes(state.textContent.trim()))return false;
    const buttons=['prepare-deployment','execute-deployment'].map(id=>page.querySelector('[data-testid="'+id+'"]'));
    return page.getClientRects().length&&{name:page.querySelector('.page-heading p')?.textContent,disabled:buttons.map(button=>!!button?.matches(':disabled,[aria-disabled="true"]'))};})()`));
   assert.equal(deployment.name,config.draftFixture.name);assert.deepEqual(deployment.disabled,[true,true]);
   await clickDisabled('[data-testid="execute-deployment"]');
   assert.equal(of('task.deployment.open').length,1);assert.equal(of('conversation.select').length,1);
   assertOfflineDraft(config.profile,config.draftFixture,draftBefore);
   record('Existing fixture conversation → Deploy and run → offline runtime settings retains the saved project and disables execution',{...config.draftFixture,review:'not_run',executionDisabled:true,openIpcId:of('task.deployment.open')[0].id});
   assert.deepEqual(mutations().map(row=>row.channel),mutationMethods.map(method=>'studio:'+method));
   assert.deepEqual(catalogRows(config.profile,'tool-package'),savedCurrent);assert.deepEqual(catalogRows(config.profile,'tool-package-version'),frozenRows);
   assertNoOfflineServiceRecords(config.profile);
   assert.equal(receipt.network.length,0);assert.equal(receipt.errors.length,0);
   assert(receipt.ipc.every(row=>!row.error||row.expectedOfflineFailure));
   record('Exactly three package mutations; no job, installation, configuration mutation, connected service or network',{packageMutations:3});
  }
  return import(config.mainUrl).catch(finish);
 }catch(error){finish(error);}
}

export function runNativeToolPackageCheck(options){return runNativeToolCheck(prepareNativeToolPackageCheck,options);}
await nativeCheckMain(import.meta.url,runNativeToolPackageCheck);
