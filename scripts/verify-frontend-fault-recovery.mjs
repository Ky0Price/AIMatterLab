// Operate the development-only Electron fault fixtures and retain their native results.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {chromium} from 'playwright';
import {requireLaunchContext} from './desktop-launch.mjs';
import {assertFaultAncestors,runFaultRecovery} from './frontend-fault-recovery.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const caseNames=['components','missing-app'];
const button=(container,name)=>container.getByRole('button',{name,exact:true});

function within(parent,target){
 const relative=path.relative(parent,target);
 return Boolean(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);
}

async function localPort(){
 const listener=net.createServer();
 await new Promise((resolve,reject)=>listener.once('error',reject).listen(0,'127.0.0.1',resolve));
 const {port}=listener.address();
 await new Promise((resolve,reject)=>listener.close(error=>error?reject(error):resolve()));
 return port;
}

async function until(observe,message,timeout=10000){
 const deadline=Date.now()+timeout;
 for(;;){
  const value=await observe();
  if(value)return value;
  if(Date.now()>=deadline)throw Error(message);
  await delay(150);
 }
}

async function verifyMissingApp(page,{capture,check}){
 await page.getByRole('heading',{name:'计算工作区',exact:true}).waitFor();
 await capture('01-home');
 await check('02-missing-workflow',async()=>{
  await button(page.locator('.recent-conversations'),'TEST ONLY · 缺失流程会话').click();
  await button(page,'打开当前流程').click();
  await page.getByRole('heading',{name:'找不到该页面',exact:true}).waitFor();
  await page.getByText('内容尚未加载或已不存在。',{exact:true}).waitFor();
 });
 await check('03-return-workbench',async()=>{
  await button(page,'返回工作台').click();
  await page.getByRole('heading',{name:'计算工作区',exact:true}).waitFor();
  await page.locator('.agent-panel').getByText('TEST ONLY · 缺失流程会话',{exact:true}).waitFor();
 });
 await capture('04-before-title-close');
}

async function verifyComponents(page,{capture,check}){
 await page.getByRole('heading',{name:'AIMatterLab 受控故障组件集成',exact:true}).waitFor();
 await capture('01-home');
 const boundary=page.getByTestId('view-error');
 await check('02-render-fault',async()=>{
  await button(page,'打开一次性渲染故障').click();
  await boundary.getByRole('heading',{name:'当前页面暂时无法显示',exact:true}).waitFor();
  await boundary.getByText(/项目和会话记录仍保留/).waitFor();
  assert.equal(await button(boundary,'重新加载界面').isEnabled(),true);
 });
 await check('03-retry-render',async()=>{
  await button(page,'解除受控渲染故障（然后点击真实重试）').click();
  await button(boundary,'重试当前页面').click();
  await page.getByRole('status').filter({hasText:'真实子组件已恢复 · 没有用户数据或服务。'}).waitFor();
  await boundary.waitFor({state:'hidden'});
 });
 await check('04-return-from-render-error',async()=>{
  await button(page,'打开一次性渲染故障').click();
  await button(boundary,'返回工作台').click();
  await boundary.waitFor({state:'hidden'});
  await page.getByText(/请选择有限场景/).waitFor();
 });

 const workspace=page.getByTestId('workspace-choice');
 const read=workspace.getByTestId('workspace-list-state');
 const mode=page.getByRole('combobox',{name:'故障类型',exact:true});
 const selector=workspace.getByRole('combobox',{name:'已有工作区',exact:true});
 const refresh=button(workspace,'刷新工作区列表');
 const manage=workspace.locator('summary').filter({hasText:'管理工作区文件'});
 const errorHeading=read.getByRole('heading',{name:'工作区列表读取失败',exact:true});
 const reading=read.getByText('正在读取工作区列表…',{exact:true});
 const journalSummary=page.locator('summary').filter({hasText:'有限操作日志'});
 const journal=page.locator('details').filter({has:journalSummary}).locator('pre');
 await check('05-read-error-and-retry',async()=>{
  await button(page,'读取失败与晚响应').click();
  await manage.click();
  await selector.selectOption({label:'TEST ONLY workspace A'});
  await mode.selectOption({label:'请求失败'});
  await refresh.click();
  await errorHeading.waitFor();
  await read.getByText('本地修改仍保留。',{exact:true}).waitFor();
  await capture('05a-read-rejected');
  await mode.selectOption({label:'成功'});
  await refresh.click();
  await selector.waitFor();
  assert.equal(await selector.locator('option:checked').innerText(),'TEST ONLY workspace A');
 });
 await check('06-timeout-and-late-read',async()=>{
  await mode.selectOption({label:'600ms adapter超时拒绝'});
  await refresh.click();
  await reading.waitFor();
  await errorHeading.waitFor();
  await capture('06a-read-timeout');
  await mode.selectOption({label:'暂停响应'});
  await refresh.click();
  await reading.waitFor();
  await mode.selectOption({label:'成功'});
  await button(page,'切换隔离owner A/B').click();
  await page.getByText('当前owner B',{exact:true}).waitFor();
  if(!await refresh.isVisible())await manage.click();
  await selector.selectOption({label:'TEST ONLY workspace B'});
  await button(page,'释放暂停响应').click();
  await journalSummary.click();
  await journal.filter({hasText:/"event": "release-held",\s*"detail": 1/}).waitFor();
  assert.equal(await selector.locator('option:checked').innerText(),'TEST ONLY workspace B');
  assert.equal(await selector.locator('option').filter({hasText:'TEST ONLY workspace A'}).count(),0);
  await journalSummary.click();
 });
 await check('07-submit-and-recover-save',async()=>{
  await button(page,'保存失败与重试').click();
  const form=page.getByTestId('project-authorization');
  const projectName=form.getByRole('textbox',{name:'项目名称',exact:true});
  const folder=form.getByRole('textbox',{name:'输入目录',exact:true});
  const environment=form.getByRole('combobox',{name:'计算环境',exact:true});
  const submit=button(form,'创建项目');
  await projectName.fill('Fixture save retry');
  await folder.fill('/fixture/save-retry');
  await environment.selectOption({label:'TEST ONLY environment'});
  await form.getByRole('textbox',{name:'GPU 编号',exact:true}).fill('');
  await submit.click();
  await form.getByRole('alert').getByText('TEST ONLY: durable save unavailable',{exact:true}).waitFor();
  assert.equal(await projectName.inputValue(),'Fixture save retry');
  assert.equal(await folder.inputValue(),'/fixture/save-retry');
  assert.equal(await environment.locator('option:checked').innerText(),'TEST ONLY environment');
  await capture('07a-retained-after-rejection');
  await page.getByRole('checkbox',{name:'仅夹具保存失败（取消勾选后重试）',exact:true}).uncheck();
  await submit.click();
  await page.getByRole('status').filter({hasText:/^夹具已接受本次草稿；无真实项目写入$/}).waitFor();
  await form.waitFor({state:'hidden'});
 });
 await capture('08-before-native-close');
}

async function runCase(name,output){
 const folder=path.join(output,name);
 await fs.mkdir(folder);
 const result={name,scope:'Isolated Electron fixture operated through its visible controls with synthetic fault inputs',steps:[]};
 let child,exit,receipt,browser,page;

 async function capture(step){
  const screenshot=step+'.png';
  const visibleText=await page.locator('body').innerText();
  await page.screenshot({path:path.join(folder,screenshot),timeout:8000});
  result.steps.push({step,status:'passed',screenshot,visibleText});
 }

 async function fail(step,error){
  const failure={step,status:'failed',error:String(error.stack||error)};
  result.steps.push(failure);
  if(!page||page.isClosed())return;
  try{
   failure.visibleText=await page.locator('body').innerText({timeout:2000});
   const screenshot=step+'-failure.png';
   await page.screenshot({path:path.join(folder,screenshot),timeout:4000});
   failure.screenshot=screenshot;
  }catch(observationError){failure.observationError=String(observationError);}
 }

 async function check(step,assertions){
  try{await assertions();await capture(step);}
  catch(error){await fail(step,error);}
 }

 try{
  const port=await localPort();
  receipt=await runFaultRecovery(['--case',name,'--port',String(port)],{logLevel:'warn',onChild:process=>{
   child=process;
   child.once('error',error=>{exit={error:error.message};});
   child.once('close',(code,signal)=>{exit={code,signal};});
  }});
  assert.equal(receipt.productDistUnchanged,true);
  const expected=pathToFileURL(path.join(receipt.runRoot,'dist','index.html')).href;
  const endpoint=`http://127.0.0.1:${port}`;
  await until(async()=>{
   if(exit)throw Error('Fixture exited before opening its window: '+JSON.stringify(exit));
   try{
    const response=await fetch(endpoint+'/json/list',{signal:AbortSignal.timeout(700)});
    return (await response.json()).some(target=>target.url===expected);
   }catch{return false;}
  },'No isolated Electron fixture window appeared',25000);

  browser=await chromium.connectOverCDP(endpoint,{timeout:8000});
  page=browser.contexts().flatMap(context=>context.pages()).find(candidate=>candidate.url()===expected);
  assert(page,'CDP target must match the launched fixture');
  page.setDefaultTimeout(8000);
  const isolation=await page.evaluate(()=>({require:typeof window.require,process:typeof window.process}));
  assert.deepEqual(isolation,{require:'undefined',process:'undefined'});
  result.isolation=isolation;
  const verify=name==='components'?verifyComponents:verifyMissingApp;
  await verify(page,{capture,check});

  const windowClosing=page.waitForEvent('close',{timeout:10000});
  const closeAction=name==='missing-app'?button(page,'关闭').click():page.close();
  await Promise.all([windowClosing,closeAction]);
  assert.equal(page.isClosed(),true);
  result.steps.push({step:name==='missing-app'?'05-title-bar-close':'09-shell-window-close',status:'passed',closed:true});
  await until(()=>exit,'Electron stayed alive after its last window closed');
  assert.deepEqual(exit,{code:0,signal:null});
  const exitReceipt=JSON.parse(await fs.readFile(path.join(receipt.runRoot,'exit.json'),'utf8'));
  assert.equal(exitReceipt.pid,receipt.pid);
  assert.equal(exitReceipt.exitCode,0);
  result.steps.push({step:'launcher-clean-exit',status:'passed',exitCode:exitReceipt.exitCode});
 }catch(error){
  await fail('fixture-launch-or-closure',error);
 }finally{
  if(child&&!exit){
   if(page&&!page.isClosed())await page.close().catch(()=>{});
   try{await until(()=>exit,'Fixture still running after cleanup',3000);}
   catch{
    result.forcedCleanup=true;
    child.kill();
    await until(()=>exit,'Owned Electron process did not exit',5000).catch(error=>{result.cleanupError=String(error);});
   }
  }
  await browser?.close().catch(()=>{});
  if(receipt){
   result.appRoot=receipt.runRoot;
   await fs.copyFile(path.join(receipt.runRoot,'receipt.json'),path.join(folder,'launch-receipt.json'));
   if(receipt.exitCode!==undefined)await fs.copyFile(path.join(receipt.runRoot,'exit.json'),path.join(folder,'exit-receipt.json'));
  }
  result.status=result.steps.some(step=>step.status==='failed')?'failed':'passed';
  result.launchExit=exit;
  await fs.writeFile(path.join(folder,'results.json'),JSON.stringify(result,null,2)+'\n');
 }
 const counts={passed:result.steps.filter(step=>step.status==='passed').length,failed:result.steps.filter(step=>step.status==='failed').length};
 console.log(JSON.stringify({name,status:result.status,counts,output:folder}));
 return {name,status:result.status,counts,evidence:name+'/results.json'};
}

async function main(){
 const {values}=parseArgs({options:{case:{type:'string'},output:{type:'string'},help:{type:'boolean'}}});
 if(values.help){
  console.log('node scripts/verify-frontend-fault-recovery.mjs [--case components|missing-app] [--output ignored-directory]');
  return;
 }
 const cases=values.case?[values.case]:caseNames;
 if(cases.some(name=>!caseNames.includes(name)))throw Error('Use --case components or --case missing-app');
 const ignoredRoots=['.studio','validation/local'].map(directory=>path.join(root,directory));
 const output=path.resolve(root,values.output||path.join('.studio','validation','frontend-fault-recovery',randomUUID()));
 if(!ignoredRoots.some(directory=>within(directory,output)))throw Error('Write fault verification evidence under .studio or validation/local');
 assertFaultAncestors(output);
 requireLaunchContext();
 await fs.mkdir(output,{recursive:true});
 const checked=[];
 for(const name of cases)checked.push(await runCase(name,output));
 const status=checked.every(result=>result.status==='passed')?'passed':'failed';
 await fs.writeFile(path.join(output,'results.json'),JSON.stringify({status,cases:checked},null,2)+'\n');
 console.log(JSON.stringify({status,output}));
 if(status==='failed')process.exitCode=1;
}

main().catch(error=>{console.error(error.message);process.exitCode=1;});
