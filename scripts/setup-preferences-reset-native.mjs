// Run against the current source build, or pass an unpacked executable. Only the generated profile is used.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import {desktopRoot,requireLaunchContext,resolveDesktopBinary} from './desktop-launch.mjs';

requireLaunchContext();
const output=path.join(desktopRoot,'validation','local','reset-preferences');
await fs.mkdir(output,{recursive:true});
const profile=await fs.mkdtemp(path.join(output,'profile-'));
const packaged=process.argv[2];
const executablePath=packaged?await fs.realpath(packaged):await resolveDesktopBinary();
const env={...process.env,STUDIO_PROFILE_DIR:profile,STUDIO_DEV_URL:''};
const uiKeys=['theme','language','fontFamily','fontSize','minimumFontSize','chatFontSize','editorFontSize',
 'terminalFontSize','agentLayout','overviewAgentLayout','resourceBadgeMotion'];
const select=(settings,keys)=>Object.fromEntries(keys.map(key=>[key,settings[key]]));
let app,page;
async function launch(){
 app=await electron.launch({executablePath,args:packaged?[]:['.'],cwd:desktopRoot,env,timeout:60000});
 page=await app.firstWindow({timeout:45000});
 page.setDefaultTimeout(15000);
 await page.locator('.application').waitFor();
}
const state=()=>page.evaluate(()=>window.studio.invoke('state'));
const savedResources=()=>page.evaluate(async()=>({
  models:await window.studio.invoke('models.profiles.list',{provider:'compatible'}),
  connections:(await window.studio.invoke('compute.profiles.list')).profiles,
 }));
const shellLayout=()=>page.evaluate(()=>Object.fromEntries(['studio.sidebarVisible','studio.sidebarWidth','studio.agent','studio.agentWidth',
 'studio.overviewAgentWidth','studio.bottom','studio.bottomExpanded'].map(key=>[key,localStorage.getItem(key)])));
const guide=()=>page.getByTestId('setup-assistant');
const skip=()=>guide().getByRole('button',{name:/^(Skip setup|跳过引导)$/i}).click();
try{
 await launch();
 await guide().waitFor();
 const initial=await state();
 const initialUi=select(initial.settings,uiKeys),initialLayout=await shellLayout();
 assert.equal(initial.setupGuide.page,'welcome');
 await skip();
 await page.evaluate(async original=>{
  await window.studio.invoke('models.profiles.save',{profile:{id:'reset-fixture',provider:'compatible',name:'Fixture',
   baseUrl:'http://127.0.0.1:1',api:'openai-completions',models:[{id:'fixture-model'}]},apiKey:'synthetic-test-only'});
  await window.studio.invoke('compute.profiles.save',{expectedVersion:0,kind:'ssh',name:'Reset fixture',host:'fixture.invalid',
   username:'fixture',port:22,ssh_client:'/usr/bin/ssh',mode:'interactive'});
  await window.studio.invoke('settings',{theme:original.theme==='light'?'dark':'light',language:original.language==='en'?'zh-CN':'en',
   fontSize:21,overviewAgentLayout:'center',resourceBadgeMotion:'breathe',terminalIdleMinutes:197});
  localStorage.setItem('studio.sidebarWidth','317');
  localStorage.setItem('studio.overviewAgentWidth','490');
  localStorage.setItem('studio.bottomExpanded','true');
  localStorage.setItem('studio.clusterGuide',JSON.stringify({fixture:{profileId:'saved-ssh',profileVersion:1,name:'test',step:'ssh-service'}}));
  localStorage.setItem('test-draft-to-preserve','unsent fixture');
 },initial.settings);
 await page.reload();
 await page.getByTestId('open-setup-guide').waitFor();
 const saved=await state(),oldLayout=await shellLayout();
 const resources=await savedResources();
 assert(resources.models.some(item=>item.id==='reset-fixture'&&item.credentialStored));
 assert(resources.connections.some(item=>item.name==='Reset fixture'));
 const keyFile=path.join(profile,'credentials','model-provider-reset-fixture.bin');
 const encryptedFixture=await fs.readFile(keyFile);
 assert.equal(saved.setupGuide.page,'complete');
 assert.equal(saved.settings.fontSize,21);assert.equal(oldLayout['studio.sidebarWidth'],'317');
 const identity=()=>app.evaluate(({app,BrowserWindow})=>({pid:process.pid,window:BrowserWindow.getAllWindows()[0].id,
  profile:app.getPath('userData'),packaged:app.isPackaged}));
 const sameWindow=await identity();
 assert.equal(sameWindow.packaged,Boolean(packaged));
 assert.equal(path.relative(profile,sameWindow.profile),'');
 await page.keyboard.press('Control+,');
 await page.getByTestId('settings-developer').click();
 const reset=page.getByTestId('reset-interface-preferences');
 await reset.click();
 await page.getByTestId('cancel-reset-interface-preferences').click();
 assert.deepEqual((await state()).settings,saved.settings);
 assert.deepEqual(await shellLayout(),oldLayout);
 assert.equal((await state()).setupGuide.page,'complete');
 await reset.click();
 await page.getByTestId('confirm-reset-interface-preferences').click();
 await guide().waitFor();
 const restored=await state();
 assert.deepEqual(await identity(),sameWindow);
 assert.deepEqual(select(restored.settings,uiKeys),initialUi);
 assert.equal(restored.settings.terminalIdleMinutes,197);
 assert.equal(restored.setupGuide.page,'welcome');
 assert.deepEqual(await shellLayout(),initialLayout);
 assert.deepEqual(await savedResources(),resources);
 assert.deepEqual(await fs.readFile(keyFile),encryptedFixture);
 assert.equal(await page.evaluate(()=>localStorage.getItem('studio.clusterGuide')),null);
 assert.equal(await page.evaluate(()=>localStorage.getItem('test-draft-to-preserve')),'unsent fixture');
 await page.screenshot({path:path.join(profile,'reset-welcome.png'),animations:'disabled'});
 await app.close();app=null;
 await launch();
 await guide().waitFor();
 const reopened=await state();
 assert.deepEqual(await savedResources(),resources);
 assert.deepEqual(select(reopened.settings,uiKeys),initialUi);
 assert.equal(reopened.settings.terminalIdleMinutes,197);
 assert.equal(reopened.setupGuide.page,'welcome');
 assert.deepEqual(await shellLayout(),initialLayout);
 await skip();
 assert.equal((await state()).setupGuide.page,'complete');
 // Commit the desktop transaction without delivering it to the UI callback, then reload the renderer.
 await page.evaluate(async()=>{
  localStorage.setItem('studio.sidebarWidth','351');
  await window.studio.invoke('onboarding.resetPreferences');
 });
 await page.reload();
 await guide().waitFor();
 assert.deepEqual(await shellLayout(),initialLayout);
 assert.deepEqual(await savedResources(),resources);
 await skip();
 // Exercise the user's next edit through the actual keyboard-accessible divider.
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1280,800));
 const divider=page.getByRole('separator',{name:/调整会话列表宽度|resize conversation sidebar/i});
 await divider.press('ArrowRight');
 const editedWidth=Number(initialLayout['studio.sidebarWidth'])+32;
 await page.waitForFunction(value=>Number(localStorage.getItem('studio.sidebarWidth'))===value,editedWidth);
 await page.reload();
 await page.getByTestId('open-setup-guide').waitFor();
 assert.equal(Number((await shellLayout())['studio.sidebarWidth']),editedWidth);
 // Simulate a storage quota failure only for the completion marker, then use the actual divider again.
 await page.evaluate(()=>{
  const setItem=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){
   if(key==='studio.appliedPreferenceResetId'&&this.getItem('fixture.blockResetMarker')){
    throw new DOMException('Fixture: quota exceeded','QuotaExceededError');
   }
   return setItem.call(this,key,value);
  };
  localStorage.setItem('fixture.blockResetMarker','1');
 });
 await page.keyboard.press('Control+,');
 await page.getByTestId('settings-developer').click();
 await page.getByTestId('reset-interface-preferences').click();
 await page.getByTestId('confirm-reset-interface-preferences').click();
 await guide().waitFor();
 const interruptedId=(await state()).setupGuide.preferenceResetId;
 assert.notEqual(await page.evaluate(()=>localStorage.getItem('studio.appliedPreferenceResetId')),interruptedId);
 await skip();
 await page.evaluate(()=>localStorage.removeItem('fixture.blockResetMarker'));
 await divider.press('ArrowRight');
 await page.waitForFunction(value=>Number(localStorage.getItem('studio.sidebarWidth'))===value,editedWidth);
 await page.reload();
 await page.getByTestId('open-setup-guide').waitFor();
 await page.waitForFunction(id=>localStorage.getItem('studio.appliedPreferenceResetId')===id,interruptedId);
 assert.equal(Number((await shellLayout())['studio.sidebarWidth']),editedWidth);
 const receipt={status:'passed',packaged:Boolean(packaged),cancelPreservedSettings:true,sameWindow:true,
  matchedFreshUi:true,matchedFreshLayout:true,preservedModelCredentialAndSsh:true,preservedNonUiSettingsAndStorage:true,
  restartPage:'welcome',skipPage:'complete',recoveredMissedReset:true,keptLaterLayoutChange:true,
  keptDividerEditAfterQuotaRecovery:true};
 await fs.writeFile(path.join(profile,'reset-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
 console.log(JSON.stringify(receipt));
}finally{if(app)await app.close();}
