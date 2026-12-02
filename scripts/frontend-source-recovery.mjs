// Isolated current React components + mock IPC. No native or scientific acceptance.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
const {chromium}=await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE||path.resolve(path.dirname(process.execPath),'../node_modules/playwright/index.mjs')).href);
const out=path.resolve('validation/local/frontend-source-recovery');await fs.mkdir(out,{recursive:true});
await fs.writeFile(path.join(out,'harness.html'),`<html><body><div id="root"></div><script type="module">
import React,{useState,useRef} from'react';import{createRoot}from'react-dom/client';
import {ToastProvider} from'/frontend/ui/Toast.tsx';import SettingsPage from'/frontend/features/settings/SettingsPage.tsx';import ImageCommand from'/frontend/features/diagnostics/WorkbenchImageCommand.tsx';
window.mount=mode=>{function Host(){const[settings,setSettings]=useState(window.fixture.initial),[open,setOpen]=useState(true),[busy,setBusy]=useState(false),backup=useRef(settings);window.fixture.reopen=()=>setOpen(true);if(mode==='font')return open?React.createElement(SettingsPage,{settings,onChange:setSettings,onSaved:value=>{backup.current=value;window.fixture.saved=value;},onClose:()=>{setSettings(backup.current);setOpen(false);},onError:e=>window.fixture.errors.push(String(e))}):React.createElement('div',null,'closed');return open?React.createElement('div',{'data-testid':'palette'},React.createElement(ImageCommand,{query:'PNG',busy,onDismiss:()=>setOpen(false),onBusy:setBusy,onSaved:r=>window.fixture.saved=r,onError:e=>window.fixture.errors.push(String(e))})):null;}createRoot(document.getElementById('root')).render(React.createElement(ToastProvider,null,React.createElement(Host)));};
</script></body></html>`);
const server=await createServer({cacheDir:path.join(out,'vite-cache'),server:{host:'127.0.0.1',port:0,strictPort:false,watch:{ignored:['**/validation/**','**/.studio/**','**/release/**']}}});await server.listen();const base='http://127.0.0.1:'+server.httpServer.address().port,results=[];let browser;
const fields=[['fontSize',18,14],['editorFontSize',18,16],['terminalFontSize',17,15],['minimumFontSize',13,13],['chatFontSize',13,18]];
const fixtureTimeout=90000;
async function check(name,mode,fn){
 const context=await browser.newContext(),page=await context.newPage();
 try{
  page.setDefaultTimeout(5000);
  await page.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  await page.addInitScript(()=>{
   const f=window.fixture={initial:{distribution:'Ubuntu',workerRoot:'synthetic',workerPort:8767,codexPath:'codex',cwd:'/synthetic',
    skillRoots:[],theme:'dark',language:'zh-CN',fontSize:13,editorFontSize:13,terminalFontSize:12,minimumFontSize:12,chatFontSize:13},
    calls:[],errors:[],saved:null};
   window.studio={invoke:async(method,data)=>{
    f.calls.push({method,data,palette:!!document.querySelector('[data-testid="palette"]')});
    if(method==='settings')return structuredClone(data);
    if(method==='diagnostics.saveWorkbenchImage')return {status:'cancelled'};
    throw Error('Unexpected mock IPC '+method);
   }};
  });
  await page.goto(base+'/validation/local/frontend-source-recovery/harness.html',{waitUntil:'domcontentloaded',timeout:fixtureTimeout});
  await page.waitForFunction(()=>typeof window.mount==='function',undefined,{timeout:fixtureTimeout});
  await page.evaluate(mode=>window.mount(mode),mode);
  await page.locator('#root > *').first().waitFor({state:'attached',timeout:fixtureTimeout});
  await fn(page);
  assert.deepEqual(await page.evaluate(()=>window.fixture.errors),[]);
  results.push({name,status:'passed'});
 }catch(error){results.push({name,status:'failed',error:String(error.stack||error)});}
 finally{await context.close();}
}
async function save(page){await page.getByRole('button',{name:'保存设置',exact:true}).click();await page.waitForFunction(()=>window.fixture.saved);}
async function reopen(page){await page.getByRole('button',{name:'取消',exact:true}).click();await page.getByText('closed',{exact:true}).waitFor();await page.evaluate(()=>window.fixture.reopen());await page.getByRole('spinbutton').first().waitFor();}
try{browser=await chromium.launch({channel:process.env.STUDIO_BROWSER_CHANNEL||'msedge',headless:true});
for(const [index,[key,initial,value]]of fields.entries())await check('font raw buffer, save/reopen and independent empty: '+key,'font',async page=>{const input=page.getByRole('spinbutton').nth(index);await input.focus();await input.press('Control+A');await input.press('Backspace');assert.equal(await input.inputValue(),'');await input.pressSequentially(String(value));await save(page);assert.equal((await page.evaluate(()=>window.fixture.saved))[key],value);await reopen(page);assert.equal(await input.inputValue(),String(value));await input.fill('');await save(page);assert.equal((await page.evaluate(()=>window.fixture.saved))[key],undefined);await reopen(page);assert.equal(await input.inputValue(),String(initial));});
await check('font ranges and cancel use synchronous App-style setter','font',async page=>{await page.getByRole('spinbutton').first().fill('999');await save(page);assert.equal((await page.evaluate(()=>window.fixture.saved)).fontSize,24);await page.getByRole('spinbutton').first().fill('14');await reopen(page);assert.equal(await page.getByRole('spinbutton').first().inputValue(),'24');assert.equal(await page.evaluate(()=>window.fixture.calls.filter(c=>c.method==='settings').length),1);});
await check('secondary image command dismisses palette before one empty typed IPC; cancel neutral','image',async page=>{await page.getByTestId('save-workbench-image').click();await page.waitForFunction(()=>window.fixture.calls.length===1);const f=await page.evaluate(()=>window.fixture);assert.deepEqual(f.calls[0],{method:'diagnostics.saveWorkbenchImage',data:{},palette:false});assert.equal(f.saved,null);});
}finally{await fs.writeFile(path.join(out,'results.json'),JSON.stringify({scope:'Current React + mock IPC; synchronous controlled Settings host, independent fields. No native capture/science.',checks:results},null,2));if(browser)await browser.close();await server.close();}
console.log(JSON.stringify(results,null,2));if(results.some(r=>r.status==='failed'))process.exitCode=1;
