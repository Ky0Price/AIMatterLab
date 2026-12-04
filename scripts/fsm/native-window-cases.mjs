import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {toolInstallDialog} from '../../desktop/platform/dialogs/tool-install-dialog.mjs';
import {PRODUCT_NAME} from '../../contracts/product.mjs';
import {configurationRecord,packageRecord} from '../../tests/helpers/tool-packages-components.mjs';
import {captureState,captureTransition,registerNativeCapture} from './capture.mjs';

const run=promisify(execFile);
async function captureWindow(handle) {
 return Buffer.from(await handle.evaluate(async win=>(await win.webContents.capturePage(undefined,{stayAwake:true})).toJPEG(77).toString('base64')),'base64');
}
async function nativeGeometry(page,application) {
 const handle=await application.browserWindow(page);
 registerNativeCapture(page,()=>captureWindow(handle));
 return handle;
}
export async function nativeWindowCases({check,out}) {
 await check('fsm-native-minimized-window-system-restore',async(page,{application})=>{
  const win=await nativeGeometry(page,application);
  const owner=await win.evaluate(w=>({id:w.id,handle:w.getNativeWindowHandle().toString('hex'),pid:process.pid}));
  await page.exposeFunction('fixtureMinimizeWindow',()=>win.evaluate(w=>w.minimize()));
  await page.evaluate(()=>{const prior=window.studio.invoke;window.studio.invoke=(method,data)=>method==='window'&&data.action==='minimize'?window.fixtureMinimizeWindow():prior(method,data);return window.renderTest('App');});
  const field=page.locator('.composer textarea');await field.fill('Preserved across native minimize');
  const minimized=win.evaluate(w=>new Promise(done=>w.once('minimize',()=>done(true))));
  await page.getByRole('button',{name:'最小化',exact:true}).click();await minimized;
  assert(await win.evaluate(w=>w.isMinimized()));
  const probe=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',`
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class LocalTray { [DllImport("user32", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string name,string title); }'
[LocalTray]::FindWindow('Shell_TrayWnd',$null).ToInt64()
  `],{windowsHide:true,timeout:20000});
  const taskbarAvailable=Number(probe.stdout.trim())!==0;
  // Restore this fixture HWND only. A shell-less private desktop cannot supply a taskbar gesture.
  await win.evaluate(w=>new Promise(done=>{w.once('restore',()=>done(true));w.restore();}));
  assert(!(await win.evaluate(w=>w.isMinimized())));assert.deepEqual(await win.evaluate(w=>({id:w.id,handle:w.getNativeWindowHandle().toString('hex'),pid:process.pid})),owner);
  assert.equal(await field.inputValue(),'Preserved across native minimize');
  await writeFile(path.join(out,'native-minimize-restore.json'),JSON.stringify({owner,taskbarAvailable,systemRestore:true,originalWindow:true,draftPreserved:true,taskbarGesture:false}));
 });
 await check('fsm-native-window-maximize-and-restore',async(page,{application})=>{
  const win=await nativeGeometry(page,application);
  const original=await application.evaluate(({BrowserWindow,screen})=>{
   const w=BrowserWindow.getAllWindows()[0],work=screen.getDisplayMatching(w.getBounds()).workArea;
   const width=Math.min(1120,Math.floor(work.width*.75)),height=Math.min(745,Math.floor(work.height*.75));
   w.setBounds({x:work.x+30,y:work.y+30,width,height});return w.getBounds();
  });
  await page.exposeFunction('fixtureMaximize',()=>win.evaluate(w=>w.isMaximized()?w.unmaximize():w.maximize()));
  await page.evaluate(()=>{
   const prior=window.studio.invoke;window.studio.invoke=(method,data)=>method==='window'&&data?.action==='maximize'?window.fixtureMaximize():prior(method,data);
   return window.renderTest('App');
  });
  const toggle=page.getByRole('button',{name:'最大化或还原',exact:true});await toggle.waitFor();
  const section=await page.evaluate(()=>localStorage.getItem('studio.section'));
  const initialViewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
  async function operate(expected){
   const changed=win.evaluate((w,expected)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('No native window size event')),8000);w.once(expected?'maximize':'unmaximize',()=>{clearTimeout(timer);resolve(true);});}),expected);
   await toggle.click();await changed;
   assert.equal(await win.evaluate(w=>w.isMaximized()),expected);
   const bounds=await win.evaluate(w=>w.getContentBounds());
   const viewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
   await writeFile(path.join(out,'native-viewport-'+expected+'.json'),JSON.stringify({initialViewport,viewport,bounds,original}));
   await page.waitForFunction(({width,expected})=>expected?innerWidth>width:Math.abs(innerWidth-width)<3,{width:initialViewport.width,expected});
   assert.equal(await page.evaluate(()=>localStorage.getItem('studio.section')),section);
  }
  await captureTransition(page,{from:'app.shell',to:'app.window',button:'最大化或还原',description:'点击工作台标题栏，真实 Electron 窗口最大化。截图只取该窗口的内容区。',action:()=>operate(true)});
  const maximized=await win.evaluate(w=>w.getBounds());assert(maximized.width>original.width);
  await captureState(page,'app.window','最大化后的真实 Electron 窗口内容区；使用隔离 IPC。');
  await captureTransition(page,{from:'app.window',to:'app.shell',button:'最大化或还原',description:'再次点击同一标题栏按钮，原生窗口恢复原有尺寸。',action:()=>operate(false)});
  const restored=await win.evaluate(w=>w.getBounds());
  assert.deepEqual(restored,original);await writeFile(path.join(out,'native-window-geometry.json'),JSON.stringify({original,maximized,restored},null,2));
 });
 await check('fsm-native-tool-install-dialog-and-cancel',async(page,{application})=>{
  await application.evaluate(({app},name)=>app.setName(name),PRODUCT_NAME);
  const win=await nativeGeometry(page,application);
  const nativeOwner=await win.evaluate(w=>({id:w.id,handle:Number(w.getNativeWindowHandle().readBigUInt64LE()),pid:process.pid}));
  const pid=nativeOwner.pid,photograph=path.join(out,'native-tool-confirm.jpg');
  const record=packageRecord(),plan=configurationRecord(record),options=toolInstallDialog(plan,'zh-CN');
  assert.deepEqual(options.detail.split('\n'),[plan.package_id,'CPU 作业服务的工程参考配置',plan.target.project_id,plan.target.environment_id,plan.installed_prefix,'1 项测试']);
  for(const count of [0,1,2]){
   const sample={...plan,tests:Array(count)};
   assert.equal(toolInstallDialog(sample,'en').detail.split('\n').at(-1),count+(count===1?' test':' tests'));
   assert.equal(toolInstallDialog(sample,'zh-CN').detail.split('\n').at(-1),count+' 项测试');
  }
  const receipts=[];let active=false,cancelled=false,responses=0;
  async function act(operation){
   const script=fileURLToPath(new URL('./owned-dialog.ps1',import.meta.url));
   const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-OwnerHandle',String(nativeOwner.handle),'-ExpectedProcess',String(pid),'-Operation',operation,'-CancelLabel',options.buttons[0],'-InstallLabel',options.buttons[1],'-PackageName',plan.package_id,'-OutputFile',photograph],{windowsHide:true,timeout:22000});
   const result=JSON.parse(stdout);assert.equal(result.ownerProcess,pid);assert.equal(result.owner,nativeOwner.handle);receipts.push(result);
   if(operation==='Photograph'){
    const controls=JSON.parse(await readFile(photograph+'.uia.json','utf8'));
    assert.equal(controls.find(el=>el.id==='MainInstruction')?.name,options.message);
    assert.equal(controls.find(el=>el.id==='ContentText')?.name.replaceAll('\r\n','\n'),options.detail);
   }
  }
  registerNativeCapture(page,async()=>{
   if(!active)return captureWindow(win);
   await act('Photograph');return readFile(photograph);
  });
  await page.exposeFunction('fixtureConfirmPlan',async request=>{
   assert.deepEqual(request,{configuration_id:plan.configuration_id,expected_revision:plan.revision,plan_sha256:plan.plan_sha256});
   active=true;
   const {response}=await application.evaluate(({BrowserWindow,dialog},{id,options})=>dialog.showMessageBox(BrowserWindow.fromId(id),{...options,signal:AbortSignal.timeout(60000)}),{id:nativeOwner.id,options});
   responses++;assert.equal(response,0);cancelled=true;return {...plan,cancelled:true};
  });
  await page.evaluate(async({record,plan})=>{
   const Panel=(await import('/frontend/features/tools/ToolPackagesPanel.tsx')).default;
   window.__nativeToolMethods=[];
   window.studio.invoke=async(method,request)=>{
    window.__nativeToolMethods.push(method);
    if(method==='tools.packages.list')return [{...record,name:record.manifest.name}];
    if(method==='tools.packages.read')return record;
    if(method==='tools.configurations.context')return {provider:'codex',providers:[],hasConversation:false};
    if(method==='tools.configurations.list')return [{...plan,...plan.target,worker_binding:{distribution:'fixture',port:1,root:'/fixture'}}];
    if(method==='tools.configurations.status')return plan;
    if(method==='tools.configurations.execute')return window.fixtureConfirmPlan(request);
    throw Error('Unexpected native confirmation fixture call '+method);
   };
   window.renderWithProviders(window.React.createElement(Panel,{provider:'codex',onSelect(){}}));
  },{record,plan});
  const panel=page.getByTestId('tool-packages-panel'),control=panel.getByTestId('tool-configuration-execute');
  await panel.getByLabel('已登记工具包').selectOption(record.package_id);await panel.getByLabel('已登记配置').selectOption(plan.configuration_id);
  await control.waitFor();await control.scrollIntoViewIfNeeded();
  await captureTransition(page,{from:'app.pkgPlan',to:'app.pkgConfirm',button:'复核并执行安装与测试',description:'真实工具包面板打开 Windows 原生问题对话框；计划数据来自隔离夹具。',action:async()=>{
   await control.click();await page.waitForFunction(()=>document.querySelector('.tool-packages-panel')?.textContent.includes('等待原生确认并执行'));
   assert(active);
  }});
  await captureState(page,'app.pkgConfirm','Windows 原生安装确认框。使用主进程同源文案和合成计划，仅捕获当前夹具窗口的已验证所属对话框。');
  await captureTransition(page,{from:'app.pkgConfirm',to:'app.pkgPlan',button:'取消',description:'根据 Windows UI Automation 读取的「取消」命令编号，向本框发送原生点击。真实面板显示取消回执并保留原计划。',action:async()=>{
   await act('Cancel');await panel.getByText('已取消本次配置执行。',{exact:true}).waitFor();active=false;
  }});
  assert(cancelled);assert.equal(responses,1);assert.equal(await control.isEnabled(),true);assert.match(await panel.getByTestId('tool-configuration-result').innerText(),/planned/);
  assert.equal(new Set(receipts.map(r=>r.dialog)).size,1);
  const calls=await page.evaluate(()=>window.__nativeToolMethods),workerCalls=calls.filter(method=>method.startsWith('worker.')).length;
  assert.equal(workerCalls,0);assert.equal(calls.filter(method=>method==='tools.configurations.execute').length,1);
  await writeFile(path.join(out,'native-dialog-receipt.json'),JSON.stringify({cancelled,responses,workerCalls,calls,receipts},null,2));
 });
}
