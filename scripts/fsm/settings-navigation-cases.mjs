import assert from 'node:assert/strict';
import {exerciseFault} from './fault-condition.mjs';
import {captureTransition,registerNativeCapture} from './capture.mjs';

const pages={appearance:'外观',layout:'工作区布局',language:'语言',agent:'Agent',connections:'计算连接',
 permissions:'计算权限',science:'科学资源与技能',data:'数据源',updates:'软件更新',customization:'自定义按钮'};
const state=key=>key==='customization'?'app.customSettings':'app.settings.'+key;

async function openSettings(page){
 await page.evaluate(()=>window.renderTest('App'));
 await page.getByRole('button',{name:'设置',exact:true}).filter({visible:true}).click();
 const dialog=page.getByRole('dialog',{name:'工作台设置'});
 await dialog.getByRole('heading',{name:pages.appearance,exact:true}).waitFor();
 registerNativeCapture(page,()=>page.screenshot({type:'jpeg',quality:65,animations:'disabled'}));
 return dialog;
}
async function select(dialog,key){
 const button=dialog.locator('.settings-nav').getByRole('button',{name:pages[key],exact:true});
 await button.click();
 await dialog.locator('.settings-heading').getByRole('heading',{name:pages[key],exact:true}).waitFor();
 assert.equal(await button.getAttribute('aria-current'),'page');
}
export async function settingsNavigationCases({check}){
 await check('fault-app-save-each-settings-section',async page=>{
  const dialog=await openSettings(page),save=dialog.getByRole('button',{name:'保存设置',exact:true});
  const sections={appearance:'c-34d6e804d27666ea4e',layout:'c-1a3da7073f8dc10fc1',language:'c-234ce578561d4946ff',agent:'c-6b39c4ca58380f61be',connections:'c-047b5264fe4c7396d6',permissions:'c-ae9f26800f6d71293d',science:'c-373b1847c5b2340620',data:'c-230f3d12dbda021619',updates:'c-287824a478dca973aa'};
  let writes=0;
  for(const [key,id] of Object.entries(sections)){
   await select(dialog,key);
   await exerciseFault(page,id,async()=>{
    await save.click();await page.waitForFunction(n=>window.__test.calls.filter(c=>c.method==='settings').length===n,++writes);
    await page.getByTestId('settings-save-feedback').filter({hasText:'设置已保存'}).waitFor();
    assert.equal(await dialog.locator('.settings-heading').innerText(),pages[key]);
   });
  }
  await select(dialog,'connections');
  await dialog.getByText('默认本地服务与已有集群',{exact:true}).click();
  await dialog.getByText('作业服务高级配置',{exact:true}).click();
  const port=dialog.getByTestId('worker-port');await port.fill('1');await save.click();
  await port.and(page.locator('[aria-invalid=true]')).waitFor();
  await exerciseFault(page,'c-69a69bdb41fa2ce8df',async()=>{
   await save.click();await page.waitForFunction(()=>document.activeElement?.dataset.testid==='worker-port');
   assert.equal(await port.inputValue(),'1');
   assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='settings').length),writes);
  });
 });
 await check('fsm-settings-all-pairs-preserve-dialog-and-draft',async page=>{
  const dialog=await openSettings(page);
  let active='appearance';
  for(const from of Object.keys(pages)){
   for(const to of Object.keys(pages)){
    if(from===to)continue;
    if(active!==from){await select(dialog,from);active=from;}
    await captureTransition(page,{from:state(from),to:state(to),button:pages[to],action:()=>select(dialog,to)});
    active=to;
   }
  }
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='settings').length),0);
 });
 for(const type of ['port','idle','approval']){
  await check('fsm-settings-invalid-'+type+'-from-each-section',async page=>{
   const dialog=await openSettings(page),source=type==='approval'?'agent':'connections';
   await select(dialog,source);
   const target=dialog.getByTestId(type==='port'?'worker-port':type==='idle'?'terminal-idle-minutes':'developer-compute-workspace');
   if(type==='port'){
    await dialog.getByText('默认本地服务与已有集群',{exact:true}).click();
    await dialog.getByText('作业服务高级配置',{exact:true}).click();
   }
   if(type==='approval')await dialog.getByTestId('agent-approval-mode').selectOption('full');
   else await target.fill(type==='port'?'1':'1441');
   const invalid='app.settings.error.'+type,save=dialog.getByRole('button',{name:'保存设置',exact:true});
   for(const from of Object.keys(pages)){
    await select(dialog,from);
    await captureTransition(page,{from:state(from),to:invalid,button:'保存设置',action:async()=>{
     await save.click();
     await target.and(page.locator('[aria-invalid=true]')).waitFor();
     await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-invalid')==='true');
     assert.equal(await dialog.locator('.settings-heading').innerText(),pages[source]);
     assert.equal(await page.evaluate(()=>window.__test.calls.some(c=>c.method==='settings')),false);
    }});
   }
   await captureTransition(page,{from:invalid,to:state(source),button:'修正字段',action:async()=>{
    if(type==='approval')await dialog.getByTestId('agent-approval-mode').selectOption('manual');
    else await target.fill(type==='port'?'8767':'30');
    await dialog.locator('[aria-invalid=true]').waitFor({state:'hidden'});
   }});
   await save.click();
   await page.waitForFunction(()=>window.__test.calls.filter(c=>c.method==='settings').length===1);
  });
 }
}
