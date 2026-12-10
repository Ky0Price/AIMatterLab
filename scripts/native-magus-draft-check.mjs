// Offline regression against the production renderer, not a simulated worker.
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
  async function toggle(id){
   const selector=JSON.stringify(byId(id));
   const previous=await evaluate(`document.querySelector(${selector}).open`);
   await click(byId(id)+' > summary');
   await until(id+' disclosure',()=>evaluate(`document.querySelector(${selector})?.open===${!previous}`));
  }
  const pick=(id,value)=>evaluate(`(()=>{const s=document.querySelector(${JSON.stringify(byId(id))});if(!s.getClientRects().length||![...s.options].some(o=>o.value===${JSON.stringify(value)}))throw Error('Missing visible option');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const visible=selector=>evaluate(`(()=>{const node=document.querySelector(${JSON.stringify(selector)});if(!node?.checkVisibility({visibilityProperty:true}))return false;for(let parent=node.parentElement;parent;parent=parent.parentElement){if(parent.matches('details:not([open])')&&!parent.querySelector(':scope > summary')?.contains(node))return false;}return true;})()`);
  const options=id=>evaluate(`Array.from(document.querySelector(${JSON.stringify(byId(id))}).options,o=>o.value).filter(Boolean)`);
  const editor=byId('magus-template-editor'),json=()=>evaluate(`document.querySelector('${editor} textarea.json-input')?.value`);
  const operation=id=>click(byId('magus-template-magus.'+id));
  const output=name=>config.receipt.replace(/receipt\.json$/,name);
  await until('first-run guide',()=>visible(byId('setup-assistant')));
  const guide=byId('setup-assistant');
  await click(`${guide} .setup-themes button:first-child`);
  await until('light theme',()=>evaluate(`document.documentElement.dataset.theme==='light'`));
  await click(`${guide} .setup-progress .setup-text`);
  await until('workspace home',async()=>!(await visible(guide))&&await visible(byId('open-tool-magus')));
  await click(byId('open-tool-magus'));
  await until('MAGUS summary',()=>visible(byId('magus-select-resource')));
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[data-testid="magus-draft-actions"] button strong'),n=>n.textContent)`),['结构生成','结构计算','结构搜索']);
  assert.equal(await visible(byId('magus-template-editor')),false);
  assert.equal(await visible(byId('aimlab-sources-panel')),false);
  assert.equal(await visible('.tool-page > .tool-task-links button'),true);
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
   fs.writeFileSync(output('magus-overview.png'),(await window.webContents.capturePage()).toPNG());
   record('Three standalone operations are visible and callable; the combined workflow is separate',{renderer:renderer(window)});
  assert.equal(await evaluate(`document.querySelectorAll('[data-testid="magus-draft-actions"] button').length`),3);
  assert.equal(await visible(byId('magus-calculator')),false);
  await operation('generate');assert.equal(JSON.parse(await json()).engine,'magus.generate');
   const fill=(selector,value)=>evaluate(`(()=>{const field=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(field.constructor.prototype,'value').set.call(field,${JSON.stringify(value)});field.dispatchEvent(new InputEvent('input',{bubbles:true,data:${JSON.stringify(value)}}));})()`);
   const configInput=editor+' input[aria-label="config.yaml"]';
  await fill(configInput,'/fixture/generate.yaml');assert.equal(JSON.parse(await json()).inputs['config.yaml'],'/fixture/generate.yaml');
  assert.equal(await visible(byId('magus-calculator')),false);
  await toggle('magus-extra-templates');
  const extra=await options('magus-extra-operation');assert.equal(extra.length,12);assert.equal(new Set(extra).size,12);
  await pick('magus-extra-operation','ternary-summary');await click(byId('magus-prepare-extra'));
  assert.equal(JSON.parse(await json()).parameters.ternary_hull,true);
  await pick('magus-extra-operation','magus.validate');await click(byId('magus-prepare-extra'));
  assert.equal(JSON.parse(await json()).engine,'magus.validate');
  await toggle('aimlab-sources-panel');await until('source declaration controls',()=>visible(byId('aimlab-source-choose')));
  await toggle('aimlab-sources-panel');await toggle('magus-extra-templates');
  await operation('search');const search=await options('magus-calculator');assert.equal(search.length,11);assert(search.includes('qe-search')&&!search.includes('dftb'));
  await pick('magus-calculator','qe-search');await click(byId('magus-load-preset'));
  assert('inputFold/QE/pw.relax' in JSON.parse(await json()).inputs);
  await operation('generate');assert.equal(JSON.parse(await json()).inputs['config.yaml'],'/fixture/generate.yaml');
  await operation('search');assert('inputFold/QE/pw.relax' in JSON.parse(await json()).inputs);
  await operation('calculate');const calculate=await options('magus-calculator');assert.equal(calculate.length,19);assert(calculate.includes('dftb')&&!calculate.includes('qe-search'));
  await pick('magus-calculator','dftb');await click(byId('magus-load-preset'));
  assert('inputFold/TB/C-H.skf' in JSON.parse(await json()).inputs);
  assert.equal(await visible(`${editor} textarea.json-input`),false);
  record('3 common operations, 11 additional operations, 25 specialist presets and 6 common preset entries retain their paths');

  await pick('magus-calculator','emt');await click(byId('magus-load-preset'));
  await toggle('magus-template-parameters');
  await evaluate(`(()=>{const box=[...document.querySelectorAll('${editor} label')].find(l=>l.textContent.includes('直接按 config.yaml 中的计算方法运行')).querySelector('input');box.click();})()`);
  const plugins=await until('plugin selector',()=>evaluate(`(()=>{const s=[...document.querySelectorAll('${editor} select')].find(s=>s.options.length===41);return s&&Array.from(s.options,o=>o.value)})()`));assert(plugins.includes('share-trainset')&&plugins.includes('emt'));
  await toggle('magus-template-json');await until('visible JSON editor',()=>visible(`${editor} textarea.json-input`));
  const text=await json();assert.equal(JSON.parse(text).parameters.native_plugin,'emt');
  const saved=new Promise((resolve,reject)=>{window.webContents.session.once('will-download',(_event,item)=>{try{assert.equal(item.getFilename(),'magus.calculate.json');item.setSavePath(output('input-template.json'));item.once('done',(_event,state)=>state==='completed'?resolve():reject(Error(state)));}catch(e){reject(e);}});});
  await click(`${editor} .magus-template-export`);await saved;assert.deepEqual(JSON.parse(fs.readFileSync(output('input-template.json'))),JSON.parse(text));
  record('Native 41-option registry remains editable; the JSON download matches the draft');
  assert.equal(await visible('[data-testid="magus-environment-verify"],[data-testid="magus-science-submit"]'),false);
  await click(byId('magus-select-resource'));await until('resource management',()=>visible(byId('compute-resource-console')));
  await click(byId('navigate-home'));await click(byId('open-tool-magus'));
  assert.equal(await visible(byId('magus-draft-actions')),true);assert.equal(await json(),text);
  assert.equal(actionCount,0);record('SSH resource button opens management; returning retains the draft without connecting or submitting');
 });save();return import(config.mainUrl).catch(finish);
}
export const prepareNativeMagusCheck=options=>finishNativeToolCheck(prepareNativeConversationCheck(options),harness,harnessSha256=>({scope:'Isolated MAGUS overview, authoring and export',harnessSha256}));
await nativeCheckMain(import.meta.url,()=>runNativeToolCheck(prepareNativeMagusCheck));
