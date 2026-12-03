// Upgrade and restart an isolated user profile through the production renderer, preload and main.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {_electron} from 'playwright';
import {Catalog} from '../backend/main/workspace/catalog.mjs';
import {frontendFsmCatalog} from '../contracts/frontend/custom-fsm-catalog.mjs';
import {createFrontendFsmProfile} from '../desktop/platform/frontend-fsm-profile.mjs';
import {desktopRoot,requireLaunchContext,resolveDesktopBinary} from './desktop-launch.mjs';
import {nativeCheckEnvironment} from './native-conversation-check.mjs';

requireLaunchContext();
const lastItemOnly=process.argv.includes('--last-item');
const root=path.join(desktopRoot,'.studio','fsm-custom-review');
await fs.mkdir(root,{recursive:true});
const out=await fs.mkdtemp(path.join(root,'user-upgrade-')),profile=path.join(out,'profile');
const dbDirectory=path.join(profile,'studio'),wrapper=path.join(out,'entry.mjs');
const guide=path.join(desktopRoot,'agent/context/user-interface-guide.json');
const hash=async file=>createHash('sha256').update(await fs.readFile(file)).digest('hex');
const guideHash=await hash(guide),appUrl=pathToFileURL(path.join(desktopRoot,'desktop/main.mjs')).href;
await fs.writeFile(wrapper,`import {app,dialog} from 'electron';
app.setPath('userData',${JSON.stringify(profile)});app.setPath('sessionData',${JSON.stringify(path.join(out,'session'))});
app.on('browser-window-created',(_event,w)=>{
 if(w.isVisible()||w.isFocused())throw Error('Unexpected foreground window');
 w.show=w.showInactive=w.focus=()=>{};w.webContents.setBackgroundThrottling(false);
});
for(const name of ['showMessageBox','showOpenDialog','showSaveDialog','showErrorBox'])dialog[name]=()=>{throw Error('Unexpected native dialog');};
await import(${JSON.stringify(appUrl)});`);
const obsolete='retired-summary',buttonId='builtin.sidebar.runs',nodeId='user.review-notes';
const lastId='user.last-lifecycle';
const oldCatalog=frontendFsmCatalog(new Set(['app.runs','app.home','app.tools','ops.resources']));
oldCatalog.actions.push({id:obsolete,label:'旧汇总',labelEn:'Retired summary'});
const db=new Catalog(dbDirectory);
db.put('settings','main',{language:'zh-CN'});
const oldProfile=createFrontendFsmProfile({catalog:db,base:{revision:'ui-001122334455',catalog:oldCatalog}});
const kept={id:'user.kept',label:'检查清单',placement:'workspace-header',action:{kind:'navigate',target:nodeId}};
const seeded=oldProfile.edit({expectedRevision:0,changes:lastItemOnly?[
 {kind:'put-button',button:{id:lastId,label:'最后一个个人按钮',placement:'workspace-header',action:{kind:'action',id:'runs'}}},
]:[
 {kind:'put-node',node:{id:nodeId,label:'实验检查清单',description:'复核输入和输出'}},
 {kind:'put-button',button:kept},
 {kind:'put-button',button:{id:buttonId,label:'我的运行汇总',placement:'workspace-header',action:{kind:'action',id:obsolete}}},
]});
assert.deepEqual(seeded.snapshot.issues,[]);db.db.close();
const checks=[],errors=[];let app,page;const receipt=path.join(out,'result.json');
async function click(control){
 await control.waitFor();
 assert.equal(await control.count(),1);
 const point=await control.evaluate(el=>{
  if(el.matches(':disabled,[aria-disabled=true]'))throw Error('Unavailable control');
  el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
  const rect=el.getBoundingClientRect(),x=rect.x+rect.width/2,y=rect.y+rect.height/2;
  if(!el.contains(document.elementFromPoint(x,y)))throw Error('Control is covered');
  return {x,y};
 });
 await page.mouse.click(point.x,point.y);
}
async function launch(){
 app=await _electron.launch({executablePath:await resolveDesktopBinary(),args:[wrapper,'--disable-renderer-backgrounding'],cwd:desktopRoot,env:nativeCheckEnvironment(process.env,profile)});
 page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
 await page.locator('.workspace-shell').waitFor();
 assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.isVisible()||w.isFocused())),false);
 const prefs=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences());
 assert.deepEqual([prefs.sandbox,prefs.contextIsolation,prefs.nodeIntegration],[true,true,false]);
}
const read=()=>page.evaluate(()=>window.studio.invoke('frontendFsm.read',{}));
const byId=id=>page.getByTestId(id);
async function checkLastItem(){
 await launch();
 const initial=await read();
 assert.equal(initial.previousBaseRevision,seeded.snapshot.baseRevision);
 assert.equal(initial.buttons.length,1);
 await click(byId('custom-fsm-upgrade-differences'));
 await click(byId('custom-fsm-edit-'+lastId));
 await byId('custom-fsm-enabled').uncheck();
 await click(byId('custom-fsm-save'));
 await byId('custom-fsm-config-'+lastId).getByText('已停用',{exact:true}).waitFor();
 await byId('custom-fsm-button-'+lastId).waitFor({state:'detached'});
 const disabled=await read();
 assert.equal(disabled.previousBaseRevision,initial.previousBaseRevision);
 assert.equal(disabled.buttons[0].enabled,false);
 checks.push('Disabling the sole entry preserves the personal setting and the pending review without rendering its button');

 await app.close();app=null;await launch();
 await click(byId('custom-fsm-upgrade-differences'));
 await byId('custom-fsm-config-'+lastId).getByText('已停用',{exact:true}).waitFor();
 const evidence=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG().toString('base64'));
 await fs.writeFile(path.join(out,'disabled-last.png'),Buffer.from(evidence,'base64'));
 await click(byId('custom-fsm-edit-'+lastId));
 await click(byId('custom-fsm-remove'));
 await click(byId('custom-fsm-confirm-remove'));
 await byId('custom-fsm-config-'+lastId).waitFor({state:'detached'});
 await byId('custom-fsm-compatibility').waitFor({state:'detached'});
 const empty=await read();
 assert.deepEqual([empty.buttons.length,empty.nodes.length,empty.edges.length,empty.previousBaseRevision],[0,0,0,null]);
 checks.push('Restart still offers review of the disabled entry; removing it clears the prompt condition immediately');

 await app.close();app=null;await launch();
 assert.deepEqual(await read(),empty);
 await assert.rejects(byId('custom-fsm-upgrade').waitFor({timeout:1200}),/Timeout/);
 await click(page.getByRole('button',{name:'设置',exact:true}).filter({visible:true}));
 await click(byId('settings-custom-buttons'));
 await byId('ui-customization-settings').filter({visible:true}).waitFor();
 assert.equal(await byId('custom-fsm-compatibility').count(),0);
 assert.equal(await hash(guide),guideHash);
 assert.deepEqual(errors,[]);
 checks.push('After restarting with the same SQLite profile, the empty customization opens normally and the official manifest is byte-identical');
 await fs.writeFile(receipt,JSON.stringify({status:'passed',checks,guideHash,disabledRevision:disabled.revision,emptyRevision:empty.revision,scope:'Production source build with isolated SQLite and an older official profile baseline'},null,2));
 console.log(receipt);
}
try{
 if(lastItemOnly){await checkLastItem();}
 else{
 await launch();
 const popup=byId('custom-fsm-upgrade');await popup.waitFor();
 const original=await read();assert.equal(original.revision,1);assert.equal(original.previousBaseRevision,seeded.snapshot.baseRevision);
 assert(original.issues.some(i=>i.id===buttonId&&i.reason==='missing-action'&&i.reference===obsolete));
 const shot=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG().toString('base64'));
 await fs.writeFile(path.join(out,'upgrade.png'),Buffer.from(shot,'base64'));
 await click(byId('custom-fsm-upgrade-later'));await popup.waitFor({state:'hidden'});
 await click(byId('navigate-runs'));await byId('jobs-page').waitFor();
 await click(byId('custom-fsm-button-user.kept'));await byId('custom-fsm-surface').getByText('复核输入和输出').waitFor();await page.keyboard.press('Escape');
 assert.equal(await popup.count(),0);assert.equal((await read()).previousBaseRevision,original.previousBaseRevision);
 checks.push('Dismiss keeps old base, published fallback opens Runs and unaffected custom button opens its node');
 await app.close();app=null;await launch();
 await click(byId('custom-fsm-upgrade-differences'));await byId('custom-fsm-compatibility').waitFor();
 const summary=page.locator('summary').filter({hasText:'可自定义的内置按钮'});
 await summary.waitFor();
 if(!await summary.evaluate(el=>el.parentElement.open)){
  await summary.focus();assert(await summary.evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Enter');
 }
 const row=byId('custom-fsm-config-'+buttonId);await row.getByText(obsolete,{exact:true}).waitFor();
 await click(byId('custom-fsm-edit-'+buttonId));await byId('custom-fsm-action').selectOption('tools');
 await click(byId('custom-fsm-save'));await byId('custom-fsm-editor').waitFor({state:'hidden'});
 const fixed=await read();assert.equal(fixed.revision,2);assert.deepEqual(fixed.issues,[]);assert.equal(fixed.previousBaseRevision,original.previousBaseRevision);
 assert.deepEqual(fixed.buttons.find(b=>b.id===kept.id),kept);
 await click(byId('custom-fsm-review'));await byId('custom-fsm-compatibility').waitFor({state:'hidden'});
 const reviewed=await read();assert.equal(reviewed.revision,3);assert.equal(reviewed.previousBaseRevision,null);
 checks.push('Restart re-offers upgrade, old reference is visible, repairing one override preserves all other user entries, explicit review saves new base');
 await app.close();app=null;await launch();
 await byId('custom-fsm-button-'+buttonId).waitFor();assert.equal(await byId('custom-fsm-upgrade').count(),0);
 await click(byId('custom-fsm-button-'+buttonId));await page.waitForFunction(()=>localStorage.getItem('studio.section')==='tools');
 const final=await read();assert.deepEqual(final.buttons,reviewed.buttons);assert.deepEqual(final.nodes,reviewed.nodes);assert.equal(final.previousBaseRevision,null);
 assert.equal(await hash(guide),guideHash);assert.deepEqual(errors,[]);
 checks.push('Second restart uses repaired action, does not prompt again and preserves the official manifest bytes');
 await fs.writeFile(receipt,JSON.stringify({status:'passed',checks,guideHash,old:original.previousBaseRevision,current:final.baseRevision,revision:final.revision,scope:'Production source build with isolated synthetic older user baseline, hidden Electron and real profile SQLite'},null,2));
 console.log(receipt);
 }
}catch(error){
 await page?.screenshot({path:path.join(out,'failure.png'),timeout:5000}).catch(()=>{});
 await fs.writeFile(receipt,JSON.stringify({status:'failed',checks,errors,error:String(error.stack)},null,2));console.error(receipt);throw error;
}finally{await app?.close();}
