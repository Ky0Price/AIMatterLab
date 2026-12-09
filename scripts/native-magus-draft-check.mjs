// Offline UI regression. Exercise the production workbench, not a mocked worker or engine.
import {prepareNativeConversationCheck,finishNativeToolCheck,runNativeToolCheck,nativeCheckMain} from './native-conversation-check.mjs';
function harness(config){
 const receipt={schema_version:1,status:'running',version:config.version,scope:'Source Electron production UI, real preload and isolated fresh profile; no connection, provider or science',checks:[],network:[],errors:[]};
 const {save,finish,watch,evaluate,until,record,renderer}=nativeOfflineLifecycle({app,session,process,fs,assert,createHash},config,receipt,{timeout:'Offline MAGUS check timed out',network:'External traffic refused',window:'Unexpected window'});
 for(const [key,value] of Object.entries({appData:config.appData,userData:config.profile,sessionData:config.sessionData})){assert(!fs.existsSync(value));fs.mkdirSync(value);app.setPath(key,value);}
 let actionCount=0;const register=ipcMain.handle.bind(ipcMain);ipcMain.handle=(name,fn)=>register(name,async(...args)=>{
  if(/(?:magusDraft|magusJob|magusResults|worker\.connect|agent\.connect|agent\.rpc|resource\.activate|resource\.plan|sshService\.connect|sshConnection\.open)$/.test(name)){actionCount++;throw Error('Unexpected online operation: '+name);}
  return fn(...args);
 });
 watch(async window=>{
  const byId=id=>`[data-testid="${id}"]`,click=selector=>clickNativeToolControl(evaluate,selector);
  await until('workspace home',()=>evaluate(`!!document.querySelector('[data-testid="open-tool-magus"]')`));
  record('Production window and isolated profile',{renderer:renderer(window)});
  await click(byId('open-tool-magus'));
  const buttons=await until('14 editor operations',()=>evaluate(`document.querySelectorAll('[data-testid="magus-draft-actions"] button').length`));assert.equal(buttons,14);
  await click('button[data-testid="magus-template-magus.calculate"]');
  const editor=byId('magus-template-editor');await until('calculate input',()=>evaluate(`document.querySelector('${editor} textarea.json-input')?.value.includes('magus.calculate')`));
  await evaluate(`(()=>{const box=[...document.querySelectorAll('${editor} label')].find(l=>l.textContent.includes('使用原生配置入口')).querySelector('input');box.click();})()`);
  const plugins=await until('plugin selector',()=>evaluate(`(()=>{const s=[...document.querySelectorAll('${editor} select')].find(s=>s.options.length===41);return s&&Array.from(s.options,o=>o.value)})()`));assert(plugins.includes('share-trainset')&&plugins.includes('emt'));
  const text=await evaluate(`document.querySelector('${editor} textarea.json-input').value`);assert.equal(JSON.parse(text).parameters.native_plugin,'emt');record('14 MAGUS operations; 39 calculator names and 2 connectors editable');
  const output=config.receipt.replace(/receipt\.json$/,'input-template.json');const saved=new Promise((resolve,reject)=>{window.webContents.session.once('will-download',(_event,item)=>{try{assert.equal(item.getFilename(),'magus.calculate.json');item.setSavePath(output);item.once('done',(_event,state)=>state==='completed'?resolve():reject(Error(state)));}catch(e){reject(e);}});});
  await evaluate(`(()=>{const b=[...document.querySelectorAll('${editor} button')].find(b=>b.textContent.includes('导出输入模板 JSON'));b.click();})()`);await saved;assert.deepEqual(JSON.parse(fs.readFileSync(output)),JSON.parse(text));record('Exported file contains the edited template');
  assert.equal(await evaluate(`!!document.querySelector('[data-testid="magus-environment-verify"],[data-testid="magus-science-submit"]')`),false);
  await click(byId('navigate-home'));await click(byId('open-tool-magus'));await until('same session draft',()=>evaluate(`document.querySelector('${editor} textarea.json-input')?.value===${JSON.stringify(text)}`));assert.equal(actionCount,0);record('Editor survives navigation; no worker, SSH connection, run or submission');
 });save();return import(config.mainUrl).catch(finish);
}
export const prepareNativeMagusCheck=options=>finishNativeToolCheck(prepareNativeConversationCheck(options),harness,harnessSha256=>({scope:'Isolated MAGUS authoring and export',harnessSha256}));
await nativeCheckMain(import.meta.url,()=>runNativeToolCheck(prepareNativeMagusCheck));
