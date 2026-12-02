import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {createServer} from 'vite';import {pathToFileURL} from 'node:url';
import {requireLaunchContext} from './desktop-launch.mjs';
const native=process.env.STUDIO_CUSTOM_CV_NATIVE==='1';
if(native)requireLaunchContext();
const out=path.resolve(process.env.STUDIO_CUSTOM_CV_OUTPUT||'validation/local/custom-cv-ui/controller'),base=path.relative(process.cwd(),out).split(path.sep).join('/');
if(!base||path.isAbsolute(base)||base.startsWith('../'))throw Error('Custom CV evidence must stay inside the workspace');
await fs.mkdir(out,{recursive:true});
const harness=await fs.readFile('scripts/fixtures/custom-cv-harness.html','utf8');
await fs.writeFile(path.join(out,'harness.html'),harness.replaceAll('../../../frontend/','/frontend/'));
let mod;
try{mod=await import('playwright');}catch{mod=await import(pathToFileURL(path.resolve(path.dirname(process.execPath),'../node_modules/playwright/index.mjs')).href);}
const server=await createServer({cacheDir:path.join(out,'vite-cache'),optimizeDeps:{entries:[path.join(out,'harness.html')]},
 server:{host:'127.0.0.1',port:0,strictPort:false,watch:{ignored:()=>true},hmr:false}});
await server.listen();
const nativeEntry=path.join(out,'native-main.cjs');
async function launchNativeFixture(){
 const profile=await fs.mkdtemp(path.join(out,'native-profile-'));
 return mod._electron.launch({args:[nativeEntry],env:{...process.env,STUDIO_CUSTOM_CV_PROFILE:profile},timeout:30000});
}
let browser,application;
try{
 if(native){
  await fs.writeFile(nativeEntry,`const {app,BrowserWindow}=require('electron');
app.setPath('userData',process.env.STUDIO_CUSTOM_CV_PROFILE);
let partition=0;
app.on('open-fixture',async()=>{await app.whenReady();const win=new BrowserWindow({show:false,width:1280,height:900,useContentSize:true,
 webPreferences:{partition:'custom-cv-'+(++partition),sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.loadURL('data:text/html,<title>Isolated custom CV fixture</title>');});
app.on('window-all-closed',()=>{});`);
  application=await launchNativeFixture();
 }else browser=await mod.chromium.launch({channel:'msedge',headless:true});
}catch(error){await server.close();throw error;}
const checks=[];
const fixtureTimeout=90000;
async function check(name,fn,{isolatedClock=false}={}){
 if(process.env.STUDIO_CUSTOM_CV_FILTER&&!new RegExp(process.env.STUDIO_CUSTOM_CV_FILTER).test(name))return;
 let ctx,p,isolatedApplication;
 try{
  if(application){
   // Playwright clocks belong to its BrowserContext, which the reused Electron window shares.
   const current=isolatedClock?(isolatedApplication=await launchNativeFixture()):application;
   [p]=await Promise.all([current.waitForEvent('window',{timeout:20000}),current.evaluate(({app})=>app.emit('open-fixture'))]);
  }else{
   ctx=await browser.newContext({viewport:{width:1280,height:900}});
   p=await ctx.newPage();
  }
  p.setDefaultTimeout(5000);
  await p.goto('http://127.0.0.1:'+server.httpServer.address().port+'/'+base+'/harness.html',
   {waitUntil:'domcontentloaded',timeout:fixtureTimeout});
  await p.waitForFunction(()=>typeof window.renderAssetBridge==='function',undefined,{timeout:fixtureTimeout});
  await fn(p);
  checks.push({name,status:'passed'});
 }catch(e){
  checks.push({name,status:'failed',error:String(e.stack||e)});
  await p?.screenshot({path:path.join(out,name+'.png'),fullPage:true}).catch(()=>{});
 }finally{
  if(ctx)await ctx.close();
  else if(isolatedApplication)await isolatedApplication.close();
  else await p?.close();
 }
}
async function checkDiagnostic(p,title,detail){
 const alert=p.getByRole('alert').filter({hasText:title});
 await alert.waitFor();
 assert.match(await alert.innerText(),/本地修改仍保留/);
 const state=alert.locator('..'),message=state.getByText(detail,{exact:false});
 assert.equal(await message.isVisible(),false);
 await state.getByText('技术详情',{exact:true}).click();
 await message.waitFor();
}
async function imported(p,patch={}){await p.evaluate(patch=>window.finishAsset({taskId:'task',cancelled:false,asset:{id:'imported',name:'Explicit user file',path:'/owned/imported.xyz',sha256:'a'.repeat(64),kind:'structure'},receipt:{kind:'human_native_dialog',sha256:'a'.repeat(64),size:123},...patch}),patch);}
async function asset(p){await p.evaluate(()=>window.renderAssetBridge());await p.getByTestId('import-asset').click();await p.waitForFunction(()=>window.finishAsset);}
async function referenceImport(p){await p.evaluate(()=>{const e=window.controllerResult.entry;e.expected.codeSha='c'.repeat(64);e.code='# synthetic deterministic code fixture';e.formulaApproval={specSha:e.expected.specSha,confirmedAt:'fixture'};e.codeApproval={specSha:e.expected.specSha,codeSha:e.expected.codeSha,confirmedAt:'fixture'};window.renderController({importReference:request=>{window.controllerCalls.push({method:'native-import',payload:request});return new Promise(resolve=>window.finishReference=resolve);}});});await p.getByLabel('custom.reference.import',{exact:true}).waitFor();await p.getByLabel('custom.reference.import',{exact:true}).click();await p.waitForFunction(()=>window.finishReference);}
async function finishReference(p,patch={}){await p.evaluate(patch=>window.finishReference({taskId:'task',cancelled:false,asset:{id:'imported-ref',name:'case.cv-reference.json',path:'/owned/case.cv-reference.json',sha256:'9'.repeat(64),kind:'input'},receipt:{kind:'human_native_dialog',sha256:'9'.repeat(64),size:123},...patch}),patch);}
try{
await check('controller-read-independent-of-provider-connection-and-human-formula-ipc',async p=>{await p.evaluate(()=>window.renderController());await p.getByTestId('custom-cv-workbench').waitFor();assert.deepEqual(await p.evaluate(()=>window.controllerCalls[0]),{method:'customCv.read',payload:{taskId:'task',id:undefined,provider:'codex'}});const expected=await p.evaluate(()=>structuredClone(window.controllerResult.entry.expected));await p.getByTestId('custom-primary').click();await p.getByTestId('custom-primary').filter({hasText:'确认已审阅这份代码'}).waitFor();const c=await p.evaluate(()=>window.controllerCalls.find(x=>x.method==='customCv.approveFormula'));assert.deepEqual(c.payload,{taskId:'task',id:'private-1',provider:'codex',expected});assert.equal(await p.evaluate(()=>window.controllerCalls.some(x=>x.method==='customCv.validate'||x.method==='customCv.attach')),false);});
await check('controller-empty-library-discussion-no-fabricated-cv',async p=>{await p.evaluate(()=>{window.controllerResult.entry=null;window.controllerResult.entries=[];window.renderController();});await p.locator('.custom-cv-empty').waitFor();await p.getByRole('button',{name:'在当前会话讨论',exact:true}).click();assert.deepEqual(await p.evaluate(()=>window.controllerCalls.at(-1)),{method:'discussion',payload:{taskId:'task',reason:'formula',includePrivate:false}});assert.equal(await p.getByTestId('custom-primary').count(),0);});
await check('controller-malformed-fulfilled-result-safe-error-and-retry',async p=>{
 const errors=[];p.on('pageerror',e=>errors.push(String(e)));
 await p.evaluate(()=>{window.controllerResult.capabilities=null;window.renderController();});
 await checkDiagnostic(p,'私有 CV 记录暂不可用','Custom CV workspace response is incomplete or malformed');
 assert.equal(await p.getByTestId('custom-primary').count(),0);
 await p.evaluate(()=>{window.controllerResult.capabilities=window.fixture.capabilities;});
 await p.getByRole('button',{name:'重试',exact:true}).click();
 await p.getByTestId('custom-cv-workbench').waitFor();
 assert.equal(await p.getByLabel('custom.library',{exact:true}).inputValue(),'private-1');
 assert.equal(await p.getByRole('alert').count(),0);
 assert.deepEqual(await p.evaluate(()=>window.controllerCalls.map(call=>call.method)),['customCv.read','customCv.read']);
 assert.deepEqual(errors,[]);
});
await check('controller-late-old-provider-read-cannot-override-current-provider',async p=>{await p.evaluate(()=>{window.controllerDelay=true;window.renderController();});await p.waitForFunction(()=>window.finishController);await p.evaluate(()=>{window.controllerResult={...window.controllerResult,entry:{...window.controllerResult.entry,sharing:{deepseek:true},name:'Current provider record'}};window.renderController({provider:'deepseek'});});await p.getByTestId('custom-cv-workbench').waitFor();await p.locator('.ccv-sharing>summary').click();assert.equal(await p.getByLabel('custom.share',{exact:true}).isChecked(),true);await p.evaluate(()=>window.finishController());await p.waitForTimeout(60);assert.match(await p.locator('h2').innerText(),/Current provider record/);assert.equal(await p.getByLabel('custom.share',{exact:true}).isChecked(),true);});
await check('controller-explicit-reuse-forks-before-any-foreign-body-read',async p=>{await p.evaluate(()=>{window.controllerResult.entry=null;window.controllerResult.entries=[{id:'f'.repeat(24),name:'Foreign metadata definition',specSha:'a'.repeat(64),codeSha:'c'.repeat(64),numericalStatus:'passed',owned:false,expected:{specSha:'a'.repeat(64),codeSha:'c'.repeat(64),parametersSha:'b'.repeat(64),revision:'d'.repeat(32)}}];const normal=window.controllerInvoke;window.controllerInvoke=async(method,payload)=>{if(method!=='customCv.reuse')return normal(method,payload);window.controllerCalls.push({method,payload:structuredClone(payload)});const result=structuredClone(window.controllerResult);result.entry={...structuredClone(window.fixture.entry),id:'9'.repeat(24),name:'New owned definition',sharing:{},numerical:{status:'not_run',checks:[]}};result.entries.push({id:result.entry.id,name:result.entry.name,specSha:result.entry.expected.specSha,codeSha:result.entry.expected.codeSha,numericalStatus:'not_run',owned:true,expected:result.entry.expected});window.controllerResult=result;return structuredClone(result);};window.renderController();});await p.locator('.custom-cv-empty').waitFor();await p.locator('.ccv-reuse>summary').click();await p.getByLabel('custom.reuse.library',{exact:true}).selectOption('f'.repeat(24));assert.equal(await p.evaluate(()=>window.controllerCalls.length),1);await p.getByTestId('custom-reuse').click();await p.getByTestId('custom-cv-workbench').waitFor();await p.waitForFunction(()=>window.controllerCalls.some(c=>c.method==='customCv.read'&&c.payload.id==='9'.repeat(24)));const calls=await p.evaluate(()=>window.controllerCalls);const call=calls.find(c=>c.method==='customCv.reuse');assert.deepEqual(call.payload,{taskId:'task',id:'f'.repeat(24),provider:'codex',expected:{specSha:'a'.repeat(64),codeSha:'c'.repeat(64),parametersSha:'b'.repeat(64),revision:'d'.repeat(32)}});assert.equal(calls.some(c=>c.method==='customCv.read'&&c.payload.id==='f'.repeat(24)),false);assert.equal(await p.evaluate(()=>window.controllerResult.entry.numerical.status),'not_run');assert.deepEqual(await p.evaluate(()=>window.controllerResult.entry.sharing),{});});
await check('controller-reuse-returning-old-identity-or-old-checks-is-rejected',async p=>{
 const sourceId='f'.repeat(24);
 await p.evaluate(sourceId=>{
  const fixture=window.controllerResult,normal=window.controllerInvoke;
  fixture.entries.push({id:sourceId,name:'Foreign definition',owned:false,specSha:'a'.repeat(64),codeSha:null,numericalStatus:'passed',
   expected:{specSha:'a'.repeat(64),codeSha:null,parametersSha:'b'.repeat(64),revision:'d'.repeat(32)}});
  window.controllerInvoke=async(method,payload)=>{
   if(method!=='customCv.reuse')return normal(method,payload);
   window.controllerCalls.push({method,payload});
   const result=structuredClone(fixture);
   result.entry.id=window.reuseStaleChecks?'independent-new-id':payload.id;
   result.entry.numerical={status:window.reuseStaleChecks?'passed':'not_run',checks:[]};
   return result;
  };
  window.renderController();
 },sourceId);
 await p.getByTestId('custom-cv-workbench').waitFor();
 await p.locator('.ccv-reuse>summary').click();
 await p.getByLabel('custom.reuse.library',{exact:true}).selectOption(sourceId);
 const reuse=p.getByTestId('custom-reuse');
 await reuse.click();
 const detail='Reuse did not create a new private workflow-owned definition with fresh checks';
 await checkDiagnostic(p,'私有 CV 操作未完成',detail);
 assert.equal(await p.getByLabel('custom.library',{exact:true}).inputValue(),'private-1');
 await p.getByRole('alert').filter({hasText:'私有 CV 操作未完成'}).locator('..').getByText('技术详情',{exact:true}).click();
 await p.evaluate(()=>{window.reuseStaleChecks=true;});
 await reuse.click();
 await p.waitForFunction(()=>window.controllerCalls.filter(call=>call.method==='customCv.reuse').length===2);
 await checkDiagnostic(p,'私有 CV 操作未完成',detail);
 assert.equal(await p.getByLabel('custom.library',{exact:true}).inputValue(),'private-1');
 assert.deepEqual(await p.evaluate(()=>window.controllerCalls.map(call=>[call.method,call.payload.id])),
  [['customCv.read',undefined],['customCv.reuse',sourceId],['customCv.reuse',sourceId]]);
});
await check('controller-unknown-check-reconciles-status-and-never-revalidates',async p=>{await p.evaluate(()=>{const e=window.controllerResult.entry;e.expected.codeSha='c'.repeat(64);e.formulaApproval={specSha:e.expected.specSha,confirmedAt:'fixture'};e.codeApproval={specSha:e.expected.specSha,codeSha:e.expected.codeSha,confirmedAt:'fixture'};e.code='# synthetic';e.numerical={status:'unknown',checks:[]};window.renderController();});await p.getByTestId('custom-primary').filter({hasText:'核对原数值检查'}).waitFor();await p.getByTestId('custom-primary').click();await p.waitForFunction(()=>window.controllerCalls.some(c=>c.method==='customCv.status'));const calls=await p.evaluate(()=>window.controllerCalls);assert.equal(calls.some(c=>c.method==='customCv.validate'),false);assert.equal(calls.find(c=>c.method==='customCv.status').payload.id,'private-1');});
await check('controller-blocked-runtime-without-receipt-is-explicit-not-malformed',async p=>{await p.evaluate(()=>{window.controllerResult.runtime={...window.controllerResult.runtime,sha256:null,status:'blocked',reason:'Actual runtime is not verified'};window.renderController();});await p.getByTestId('custom-cv-workbench').waitFor();assert.equal(await p.getByRole('alert').count(),0);});
for(const state of ['queued','running'])await check('controller-refresh-'+state+'-uses-status-without-second-execution',async p=>{
 // Freeze polling so this case measures the request caused by the human action.
 await p.clock.install({time:new Date('2026-01-01T08:00:00Z')});
 await p.clock.pauseAt(new Date('2026-01-01T10:00:00Z'));
 await p.evaluate(state=>{
  const entry=window.controllerResult.entry;
  entry.expected.codeSha='c'.repeat(64);
  entry.formulaApproval={specSha:entry.expected.specSha,confirmedAt:'fixture'};
  entry.codeApproval={specSha:entry.expected.specSha,codeSha:entry.expected.codeSha,confirmedAt:'fixture'};
  entry.code='# synthetic';
  entry.numerical={status:state,checks:[]};
  window.renderController();
 },state);
 const workbench=p.locator('.custom-cv-connection-gate').getByTestId('custom-cv-workbench');
 await workbench.waitFor();
 assert.equal(await workbench.getByTestId('custom-primary').isDisabled(),true);
 assert.deepEqual(await p.evaluate(()=>window.controllerCalls.map(call=>call.method)),['customCv.read']);
 const refresh=workbench.getByRole('button',{name:'刷新实际记录',exact:true});
 assert.equal(await refresh.isEnabled(),true);
 await refresh.press('Enter');
 const calls=await p.evaluate(()=>window.controllerCalls.map(call=>[call.method,call.payload.id]));
 assert.deepEqual(calls,[['customCv.read',undefined],['customCv.status','private-1']]);
},{isolatedClock:true});
await check('controller-running-auto-status-stops-at-terminal-no-resubmit',async p=>{await p.evaluate(()=>{const e=window.controllerResult.entry;e.expected.codeSha='c'.repeat(64);e.formulaApproval={specSha:e.expected.specSha,confirmedAt:'fixture'};e.codeApproval={specSha:e.expected.specSha,codeSha:e.expected.codeSha,confirmedAt:'fixture'};e.code='# synthetic';e.numerical={status:'running',checks:[]};const normal=window.controllerInvoke;window.controllerInvoke=async(method,payload)=>{if(method==='customCv.status')window.controllerResult.entry.numerical={status:'not_run',checks:[]};return normal(method,payload);};window.renderController();});await p.locator('.custom-cv-connection-gate').getByTestId('custom-primary').filter({hasText:'数值检查进行中'}).waitFor();await p.waitForFunction(()=>window.controllerCalls.some(c=>c.method==='customCv.status'));await p.waitForTimeout(2200);const calls=await p.evaluate(()=>window.controllerCalls);assert.equal(calls.filter(c=>c.method==='customCv.status').length,1);assert.equal(calls.some(c=>c.method==='customCv.validate'),false);});
await check('controller-leaving-cancels-auto-status-read',async p=>{await p.evaluate(()=>{window.controllerResult.entry.numerical={status:'running',checks:[]};window.renderController();});const controller=p.locator('.custom-cv-connection-gate');await controller.getByTestId('custom-cv-workbench').waitFor();await p.evaluate(()=>window.render());await controller.waitFor({state:'detached'});await p.waitForTimeout(2300);assert.equal(await p.evaluate(()=>window.controllerCalls.some(c=>c.method==='customCv.status')),false);});
await check('controller-dirty-draft-suspends-status-poll',async p=>{
 await p.clock.install();
 await p.evaluate(()=>{
  window.controllerResult.entry.numerical={status:'running',checks:[]};
  window.controllerStates=[];
  window.renderController({onStateChange:state=>window.controllerStates.push(state)});
 });
 await p.getByTestId('custom-cv-workbench').waitFor();
 const parameter=p.getByLabel('custom.parameter.epsilon',{exact:true});
 await parameter.fill('0.2');
 await p.waitForFunction(()=>window.controllerStates.at(-1)?.dirty===true&&!window.controllerStates.at(-1)?.loading);
 await p.clock.runFor(2300);
 assert.equal(await p.evaluate(()=>window.controllerCalls.some(call=>call.method==='customCv.status')),false);
 assert.equal(await p.evaluate(()=>window.controllerStates.at(-1).dirty),true);
 assert.equal(await parameter.inputValue(),'0.2');
 assert.match(await p.getByTestId('custom-primary').innerText(),/保存定义与参数/);
},{isolatedClock:true});
await check('controller-notifies-host-after-saved-approval-and-outer-dirty-blocks-attach',async p=>{await p.evaluate(()=>window.renderController({onChanged:()=>window.controllerCalls.push({method:'host-changed'})}));await p.getByTestId('custom-cv-workbench').waitFor();await p.getByTestId('custom-primary').click();await p.waitForFunction(()=>window.controllerCalls.some(c=>c.method==='host-changed'));assert.equal(await p.evaluate(()=>window.controllerCalls.filter(c=>c.method==='host-changed').length),1);await p.evaluate(()=>{const e=window.controllerResult.entry;e.codeApproval={specSha:e.expected.specSha,codeSha:e.expected.codeSha,confirmedAt:'fixture'};e.numerical={status:'passed',specSha:e.expected.specSha,codeSha:e.expected.codeSha,parametersSha:e.expected.parametersSha,environmentId:'existing-runtime',runtimeReceiptSha:'6'.repeat(64),structureAssetId:'current-structure',structureSha:'d'.repeat(64),selfConsistency:{status:'passed'},independentReference:{status:'passed'},checks:[]};window.renderController({attachmentBlockedReason:'Unsaved outer graph must be saved first'});});await p.getByRole('button',{name:'刷新实际记录',exact:true}).click();await p.getByTestId('custom-primary').filter({hasText:'用于当前 pyGAS'}).waitFor();assert.equal(await p.getByTestId('custom-primary').isDisabled(),true);assert.match(await p.getByRole('status').filter({hasText:'Unsaved outer graph'}).innerText(),/Unsaved/);assert.equal(await p.evaluate(()=>window.controllerCalls.some(c=>c.method==='customCv.attach')),false);});
await check('metadata-only-custom-draft-opens-review-without-fake-graph',async p=>{await p.waitForFunction(()=>window.renderTaskComposer);await p.evaluate(()=>window.renderTaskComposer());await p.getByTestId('task-custom-cv').waitFor();await p.getByTestId('custom-cv-workbench').waitFor();assert.equal(await p.evaluate(()=>window.taskHasComposition(window.taskComposer)),true);assert.equal(await p.evaluate(()=>window.controllerCalls.find(c=>c.method==='customCv.read').payload.id),'private-1');assert.equal(await p.evaluate(()=>window.controllerCalls.some(c=>c.method.includes('approve')||c.method==='customCv.validate'||c.method==='customCv.attach')),false);await p.getByRole('button',{name:'返回当前组合图',exact:true}).click();await p.getByTestId('task-pygas-composer').waitFor();assert.equal(await p.getByTestId('pygas-composer').count(),0);await p.getByRole('button',{name:'审阅自定义 CV',exact:true}).click();await p.getByTestId('task-custom-cv').waitFor();assert.equal(await p.evaluate(()=>window.taskComposerCalls.some(c=>c.method==='normal-discussion')),false);});
await check('empty-graph-bias-tool-explicit-private-library-entry-no-new-workflow',async p=>{await p.waitForFunction(()=>window.renderTaskComposer);await p.evaluate(()=>{window.controllerResult.entry=null;window.controllerResult.entries=[];window.renderTaskComposer({task:{...window.taskComposer,customCv:undefined}});});await p.getByTestId('task-pygas-composer').waitFor();await p.getByRole('button',{name:'私有 CV 库',exact:true}).click();await p.locator('.custom-cv-empty').waitFor();await p.getByRole('button',{name:'在当前会话讨论',exact:true}).click();const request=await p.evaluate(()=>window.taskComposerCalls.find(c=>c.method==='custom-discussion').request);assert.deepEqual(request,{taskId:'task',reason:'formula',includePrivate:false});assert.equal(await p.evaluate(()=>window.taskComposerCalls.some(c=>c.method==='task.pygas.save'||c.method==='normal-discussion')),false);});
await check('reference-native-import-reloads-authoritative-list-and-selects-exact-asset',async p=>{await referenceImport(p);await p.evaluate(()=>window.controllerResult.referenceAssets.push({id:'imported-ref',name:'case.cv-reference.json',sha256:'9'.repeat(64)}));await finishReference(p);await p.waitForFunction(()=>document.querySelector('[aria-label="custom.reference"]').value==='imported-ref');const calls=await p.evaluate(()=>window.controllerCalls);assert.deepEqual(calls.find(c=>c.method==='native-import').payload,{taskId:'task'});assert.equal(calls.filter(c=>c.method==='customCv.read').at(-1).payload.referenceAssetId,'imported-ref');assert.equal(calls.some(c=>/approve|sharing|validate|attach/.test(c.method)),false);});
await check('reference-native-picker-cancel-does-not-read-adopt-or-validate',async p=>{await referenceImport(p);await finishReference(p,{cancelled:true});await p.waitForFunction(()=>!document.querySelector('[aria-label="custom.reference.import"]').disabled);assert.equal(await p.evaluate(()=>window.controllerCalls.filter(c=>c.method==='customCv.read').length),1);assert.equal(await p.getByLabel('custom.reference',{exact:true}).inputValue(),'');assert.equal(await p.evaluate(()=>window.controllerCalls.some(c=>/approve|sharing|validate|attach/.test(c.method))),false);});
await check('reference-unregistered-file-never-becomes-an-independent-reference',async p=>{
 await referenceImport(p);
 await finishReference(p);
 await checkDiagnostic(p,'私有 CV 操作未完成','请选择绑定当前定义、参数和结构的 .cv-reference.json 文件。');
 const reference=p.getByLabel('custom.reference',{exact:true});
 assert.equal(await reference.inputValue(),'');
 assert.equal(await reference.locator('option[value="imported-ref"]').count(),0);
 const calls=await p.evaluate(()=>window.controllerCalls);
 assert.deepEqual(calls.map(call=>call.method),['customCv.read','native-import','customCv.read']);
 assert.equal(calls.at(-1).payload.referenceAssetId,'imported-ref');
});
await check('reference-late-import-after-provider-change-cannot-adopt-or-refresh-old-input',async p=>{await referenceImport(p);await p.evaluate(()=>window.renderController({provider:'deepseek'}));await p.waitForFunction(()=>window.controllerCalls.some(c=>c.method==='customCv.read'&&c.payload.provider==='deepseek'));const prior=await p.evaluate(()=>window.controllerCalls.length);await finishReference(p);await p.waitForTimeout(70);assert.equal(await p.evaluate(()=>window.controllerCalls.length),prior);assert.equal(await p.getByLabel('custom.reference',{exact:true}).inputValue(),'');});
await check('asset-import-before-graph-load-is-no-op',async p=>{await p.evaluate(()=>{window.assetContext.graph=null;window.renderAssetBridge();});await p.getByTestId('import-asset').click();await p.waitForTimeout(50);assert.equal(await p.evaluate(()=>window.assetCalls.length),0);assert.equal(await p.evaluate(()=>window.assetErrors.length),0);});
await check('asset-human-receipt-updates-only-selected-field-preserves-local-draft',async p=>{await asset(p);assert.deepEqual(await p.evaluate(()=>window.assetCalls),[{taskId:'task'}]);await p.evaluate(()=>window.assetContext.graph.settings.cutoff=4.2);await imported(p);await p.waitForFunction(()=>window.assetImported.length===1);const r=await p.evaluate(()=>window.assetImported[0]);assert.equal(r.graph.settings.cutoff,4.2);assert.equal(r.graph.nodes[0].params.ref_path,'/owned/imported.xyz');assert.equal(r.assets[0].sha256,'a'.repeat(64));assert.equal(await p.evaluate(()=>window.assetErrors.length),0);});
await check('asset-dialog-cancel-is-no-op',async p=>{await asset(p);await imported(p,{cancelled:true});await p.waitForFunction(()=>!window.assetBridge.choosing);assert.equal(await p.evaluate(()=>window.assetImported.length),0);assert.equal(await p.evaluate(()=>window.assetContext.graph.nodes[0].params.ref_path),'/owned/original.xyz');});
await check('asset-old-task-or-changed-field-response-never-overwrites',async p=>{await asset(p);await p.evaluate(()=>window.assetContext={...window.assetContext,taskId:'new-task',ownerKey:'new-owner'});await imported(p);await p.waitForFunction(()=>!window.assetBridge.choosing);assert.equal(await p.evaluate(()=>window.assetImported.length),0);await p.getByTestId('import-asset').click();await p.waitForFunction(()=>window.assetCalls.length===2);await p.evaluate(()=>window.assetContext.graph.nodes[0].params.ref_path='/owned/new-human-choice.xyz');await imported(p,{taskId:'new-task'});await p.waitForFunction(()=>!window.assetBridge.choosing);assert.equal(await p.evaluate(()=>window.assetImported.length),0);assert.equal(await p.evaluate(()=>window.assetContext.graph.nodes[0].params.ref_path),'/owned/new-human-choice.xyz');});
await check('asset-invalid-receipt-rejected-without-graph-mutation',async p=>{await asset(p);await imported(p,{receipt:{kind:'human_native_dialog',sha256:'wrong',size:123}});await p.waitForFunction(()=>window.assetErrors.length===1);assert.equal(await p.evaluate(()=>window.assetImported.length),0);assert.match(await p.evaluate(()=>window.assetErrors[0]),/incomplete or mismatched/);});
await check('asset-duplicate-callback-does-not-open-second-dialog',async p=>{await asset(p);await p.evaluate(()=>void window.assetBridge.onChooseAsset('custom','ref_path'));assert.equal(await p.evaluate(()=>window.assetCalls.length),1);await imported(p);await p.waitForFunction(()=>window.assetImported.length===1);});
}finally{await fs.writeFile(path.join(out,'results.json'),JSON.stringify({scope:'Current product controller/import hook with synthetic typed ports only; no actual main IPC, native dialog/copy, private registry, model sharing or science validation.',renderer:native?'electron':'edge',checks},null,2));await (application||browser).close();await server.close();}console.log(JSON.stringify(checks,null,2));if(checks.some(c=>c.status!=='passed'))process.exitCode=1;
