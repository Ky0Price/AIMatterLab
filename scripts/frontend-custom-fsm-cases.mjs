import assert from 'node:assert/strict';
import {exerciseFault} from './fsm/fault-condition.mjs';
import path from 'node:path';
import {captureTransition} from './fsm/capture.mjs';
import {frontendFsmCatalog} from '../contracts/frontend/custom-fsm-catalog.mjs';
import {createFrontendFsmProfile} from '../desktop/platform/frontend-fsm-profile.mjs';

const nodes=['app.home','app.runs','ops.resources','chat.history.list','app.settings','chat.composer.draft'];

export function profileFixture(){
 let row=null;
 const store={get:()=>structuredClone(row),put:(_kind,_id,value)=>{row=structuredClone(value);},transaction:fn=>fn()};
 const version=(revision,ids=nodes)=>createFrontendFsmProfile({catalog:store,base:{revision,catalog:frontendFsmCatalog(new Set(ids))}});
 return {version};
}

export async function loadWorkspace(page,profile){
 await page.exposeFunction('testFrontendFsm',async(method,request)=>profile[method](request));
 await page.evaluate(()=>{
  const invoke=window.studio.invoke;
  window.studio.invoke=async(method,request)=>{
   if(!method.startsWith('frontendFsm.'))return invoke(method,request);
   window.__test.calls.push({method,data:request});
   const result=await window.testFrontendFsm(method.split('.')[1],request);
   if(method==='frontendFsm.edit'&&result.status==='saved')window.__test.events.forEach(listener=>listener({method:'studio/frontendFsmChanged',params:{revision:result.snapshot.revision}}));
   return result;
  };
  return window.renderTest('App');
 });
}

async function settings(page){
 await page.getByRole('button',{name:'设置',exact:true}).filter({visible:true}).click();
 await page.getByTestId('settings-custom-buttons').click();
 await page.getByTestId('ui-customization-settings').filter({visible:true}).waitFor();
}

async function save(page){
 await page.getByTestId('custom-fsm-save').click();
 await page.getByTestId('custom-fsm-editor').waitFor({state:'detached'});
 await page.getByTestId('custom-fsm-feedback').waitFor();
}

async function add(page,kind,label){
 await page.getByTestId(`custom-fsm-add-${kind}`).click();
 await page.getByTestId('custom-fsm-label').fill(label);
}

export async function frontendCustomFsmCases({check,out}){
 await check('fault-app-custom-settings-retry',async page=>{
  const profile=profileFixture().version('retry-current');
  let reads=0,allow=false;
  await loadWorkspace(page,{...profile,read:(...args)=>{reads++;if(!allow)throw Error('Fixture user-settings read failed');return profile.read(...args);}});
  await settings(page);
  const retry=page.getByRole('button',{name:'重试读取',exact:true});await retry.waitFor();const before=reads;
  await exerciseFault(page,'c-6b50d7d45b2bf5e7fc',async()=>{allow=true;await retry.click();await page.getByTestId('custom-fsm-add-node').waitFor();assert.equal(reads,before+1);});
 });
 await check('fault-app-custom-upgrade-defer',async page=>{
  const fixture=profileFixture();const old=fixture.version('earlier');
  old.edit({expectedRevision:0,changes:[{kind:'put-node',node:{id:'user.retained',label:'用户原节点'}}]});
  const current=fixture.version('updated');await loadWorkspace(page,current);
  await page.getByTestId('custom-fsm-upgrade').waitFor();const saved=current.read();
  await exerciseFault(page,'c-b9d9f6dcf448c8f769',async()=>{await page.getByTestId('custom-fsm-upgrade-later').click();await page.getByTestId('custom-fsm-upgrade').waitFor({state:'detached'});assert.deepEqual(current.read(),saved);});
 });
 await check('experience-custom-fsm-reorder-buttons-within-placement',async page=>{
  const profile=profileFixture().version('fixture-order');
  const entries=['first','second','third'];
  profile.edit({expectedRevision:0,changes:entries.map((name,index)=>({kind:'put-button',button:{
   id:'user.'+name,label:'按钮 '+name,placement:'workspace-header',action:{kind:'action',id:'runs'},...index===2?{order:10}:{},
  }}))});
  await loadWorkspace(page,profile);
  const buttons=page.getByTestId('custom-fsm-workspace-header').getByRole('button');
  const visibleOrder=()=>buttons.evaluateAll(items=>items.map(item=>item.dataset.testid.replace('custom-fsm-button-user.','')));
  await buttons.first().waitFor();
  assert.deepEqual(await visibleOrder(),entries);
  const changeOrder=async value=>{
   await settings(page);
   await page.getByTestId('custom-fsm-edit-user.third').click();
   await page.getByTestId('custom-fsm-order').fill(value);
   await save(page);
   await page.getByRole('dialog',{name:'工作台设置'}).getByRole('button',{name:'关闭',exact:true}).click();
  };
  await changeOrder('-5');
  assert.deepEqual(await visibleOrder(),['third','first','second']);
  assert.equal(profile.read().buttons.find(item=>item.id==='user.third').order,-5);
  await changeOrder('');
  assert.deepEqual(await visibleOrder(),entries);
  assert(profile.read().buttons.every(item=>!Object.hasOwn(item,'order')));
 });

 await check('experience-custom-fsm-edit-live-controls-and-compose',async page=>{
  const profile=profileFixture().version('fixture-v2');
  await loadWorkspace(page,profile);
  const input=page.locator('.composer textarea');
  await input.fill('现有未发送草稿');
  await settings(page);
  await add(page,'node','自定义起点');
  await save(page);
  const first=profile.read().nodes[0];
  assert.equal(Object.hasOwn(first,'description'),false);
  await add(page,'node','自定义终点');
  await page.getByTestId('custom-fsm-description').fill('打开普通对话草稿');
  await save(page);
  const second=profile.read().nodes[1];
  await add(page,'edge','前往第二步');
  await page.getByTestId('custom-fsm-from').selectOption(first.id);
  await page.getByTestId('custom-fsm-target').selectOption(second.id);
  await save(page);
  await add(page,'edge','载入草稿');
  await page.getByTestId('custom-fsm-from').selectOption(second.id);
  await page.getByTestId('custom-fsm-target-kind').selectOption('draft');
  await page.getByTestId('custom-fsm-draft-prompt').fill('检查工作区的自定义入口。');
  await save(page);
  const [walk,openDraft]=profile.read().edges;

  const builtin='builtin.sidebar.runs';
  await page.getByText('可自定义的内置按钮',{exact:true}).click();
  await page.getByTestId(`custom-fsm-edit-${builtin}`).click();
  await page.getByTestId('custom-fsm-label').fill('我的运行入口');
  await page.getByTestId('custom-fsm-placement').selectOption('workspace-header');
  await page.getByTestId('custom-fsm-target-kind').selectOption('navigate');
  await page.getByTestId('custom-fsm-target').selectOption(first.id);
  await save(page);
  await page.getByRole('dialog',{name:'工作台设置'}).getByRole('button',{name:'关闭',exact:true}).click();
  assert.equal(await page.getByTestId('navigate-runs').count(),0);
  await page.getByTestId('custom-fsm-workspace-header').getByTestId(`custom-fsm-button-${builtin}`).click();
  const surface=page.getByTestId('custom-fsm-surface');
  await surface.getByTestId(`custom-fsm-edge-${walk.id}`).click();
  await page.locator(`[data-fsm-node="${second.id}"]`).waitFor();
  await page.getByTestId('custom-fsm-back').click();
  await page.locator(`[data-fsm-node="${first.id}"]`).waitFor();
  await surface.getByTestId(`custom-fsm-edge-${walk.id}`).click();
  await page.locator(`[data-fsm-node="${second.id}"]`).waitFor();
  await page.screenshot({path:path.join(out,'custom-fsm-linked-node.png'),animations:'disabled'});
  await surface.getByTestId(`custom-fsm-edge-${openDraft.id}`).click();
  await page.getByTestId('agent-prompt-proposal').waitFor();
  assert.equal(await input.inputValue(),'现有未发送草稿');
  await page.getByTestId('agent-prompt-append').click();
  assert.equal(await input.inputValue(),'现有未发送草稿\n\n检查工作区的自定义入口。');
  assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>call.method==='agent.rpc'&&call.data.method==='turn/start')),false);

  await settings(page);
  await page.getByText('可自定义的内置按钮',{exact:true}).click();
  await page.getByTestId(`custom-fsm-edit-${builtin}`).click();
  await page.getByTestId('custom-fsm-enabled').uncheck();
  await save(page);
  await page.getByRole('dialog',{name:'工作台设置'}).getByRole('button',{name:'关闭',exact:true}).click();
  await page.getByTestId('navigate-runs').waitFor();
  assert.equal(await page.getByTestId(`custom-fsm-button-${builtin}`).count(),0);
  await settings(page);
  await page.getByText('可自定义的内置按钮',{exact:true}).click();
  await page.getByTestId(`custom-fsm-edit-${builtin}`).click();
  await page.getByTestId('custom-fsm-remove').click();
  await page.getByTestId('custom-fsm-confirm-remove').click();
  await page.getByTestId('custom-fsm-editor').waitFor({state:'detached'});
  assert.equal(profile.read().buttons.length,0);

  await page.getByTestId(`custom-fsm-edit-${openDraft.id}`).click();
  await page.getByTestId('custom-fsm-target-kind').selectOption('navigate');
  await page.getByTestId('custom-fsm-target').selectOption('app.home');
  await save(page);
  assert.equal(Object.hasOwn(profile.read().edges[1],'draft'),false);
 });

 await check('experience-custom-fsm-upgrade-and-concurrent-edit',async page=>{
  const fixture=profileFixture();
  const old=fixture.version('fixture-v1',[...nodes,'app.relations']);
  old.edit({expectedRevision:0,changes:[
   {kind:'put-node',node:{id:'user.saved',label:'已存节点'}},
   {kind:'put-edge',edge:{id:'user.removed',from:'app.relations',to:'user.saved',label:'待修复连线'}},
   {kind:'put-button',button:{id:'user.open',label:'已有入口',placement:'rail',action:{kind:'navigate',target:'user.saved'}}},
  ]});
  const profile=fixture.version('fixture-v2');
  await loadWorkspace(page,profile);
  const upgrade=page.getByTestId('custom-fsm-upgrade');
  await upgrade.waitFor();
  await page.screenshot({path:path.join(out,'custom-fsm-upgrade.png'),animations:'disabled'});
  const settingsDialog=page.getByRole('dialog',{name:'工作台设置'});
  await captureTransition(page,{from:'app.customUpgrade',to:'app.customSettings',button:'查看差异',action:async()=>{
   await page.getByTestId('custom-fsm-upgrade-differences').click();
   await settingsDialog.getByTestId('custom-fsm-compatibility').waitFor();
  }});
  assert.match(await page.getByTestId('custom-fsm-config-user.removed').innerText(),/起始节点不可用/);
  await captureTransition(page,{from:'app.customSettings',to:'app.customSettings.edit',button:'编辑',action:async()=>{
   await page.getByTestId('custom-fsm-edit-user.removed').click();
   await page.getByTestId('custom-fsm-label').fill('修复后的连线');
  }});
  const updated=profile.edit({expectedRevision:profile.read().revision,changes:[{kind:'put-node',node:{id:'user.simultaneous',label:'Agent 同步测试'}}]});
  await captureTransition(page,{from:'app.customSettings.edit',to:'app.customSettings.conflict',button:'收到较新的个人配置',action:async()=>{
   await page.evaluate(revision=>window.__test.events.forEach(listener=>listener({method:'studio/frontendFsmChanged',params:{revision}})),updated.snapshot.revision);
   await page.getByTestId('custom-fsm-keep-draft').waitFor();
  }});
  assert.equal(await page.getByTestId('custom-fsm-label').inputValue(),'修复后的连线');
  assert.equal(await page.getByTestId('custom-fsm-save').isDisabled(),true);
  await captureTransition(page,{from:'app.customSettings.conflict',to:'app.customSettings.edit',button:'保留草稿并使用最新版本',action:async()=>{
   await page.getByTestId('custom-fsm-keep-draft').click();
   await page.getByTestId('custom-fsm-from').selectOption('app.home');
  }});
  await captureTransition(page,{from:'app.customSettings.edit',to:'app.customSettings',button:'保存自定义配置',action:()=>save(page)});
  await captureTransition(page,{from:'app.customSettings',to:'app.customSettings',button:'确认已核对版本',action:async()=>{
   await page.getByTestId('custom-fsm-review').click();
   await page.getByTestId('custom-fsm-compatibility').waitFor({state:'detached'});
  }});
  assert.equal(profile.read().previousBaseRevision,null);
  assert.equal(profile.read().issues.length,0);
  await settingsDialog.getByRole('button',{name:'关闭',exact:true}).click();
  await page.getByTestId('custom-fsm-edge-user.removed').click();
  await page.getByRole('dialog',{name:'已存节点'}).waitFor();
  await page.getByRole('dialog',{name:'已存节点'}).getByRole('button',{name:'关闭',exact:true}).click();
  await page.getByTestId('toggle-navigation').click();
  await page.getByTestId('custom-fsm-button-user.open').click();
  await page.getByRole('dialog',{name:'已存节点'}).waitFor();
  assert.equal(await upgrade.count(),0);
 });

 await check('experience-custom-fsm-upgrade-assistance-draft',async page=>{
  const fixture=profileFixture();
  fixture.version('fixture-v1').edit({expectedRevision:0,changes:[{kind:'put-node',node:{id:'user.saved',label:'需核对的节点'}}]});
  const profile=fixture.version('fixture-v2');
  await loadWorkspace(page,profile);
  await page.getByTestId('custom-fsm-upgrade-agent').click();
  await page.getByTestId('custom-fsm-upgrade').waitFor({state:'detached'});
  const composer=page.locator('.composer textarea');
  await page.waitForFunction(()=>document.querySelector('.composer textarea')?.value.includes('修复失效的按钮和连线'));
  assert.match(await composer.inputValue(),/合并完成后确认当前版本/);
  assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>call.method==='agent.rpc'&&call.data.method==='turn/start')),false);
  assert.notEqual(profile.read().previousBaseRevision,null);
  await settings(page);
  await page.getByTestId('custom-fsm-compatibility').waitFor();
 });

 await check('experience-custom-fsm-save-error-and-explicit-retry',async page=>{
  const profile=profileFixture().version('save-retry-fixture');
  let attempts=0;
  await loadWorkspace(page,{...profile,edit(request){
   attempts++;
   if(attempts===1)throw Error('Fixture write rejected before the transaction');
   return profile.edit(request);
  }});
  await settings(page);
  await add(page,'button','稍后复核运行记录');
  await page.getByTestId('custom-fsm-action').selectOption('runs');
  const action=page.getByTestId('custom-fsm-save');
  const feedback=page.getByTestId('custom-fsm-feedback');
  await captureTransition(page,{from:'app.customSettings.edit',to:'app.customSettings.saveError',button:'保存自定义配置',action:async()=>{
   await action.click();
   await feedback.getByText(/ui-customization\.save/).waitFor();
   assert.match(await feedback.innerText(),/暂时无法保存/);
   assert.equal(await page.getByTestId('custom-fsm-label').inputValue(),'稍后复核运行记录');
   assert.equal(await page.getByTestId('custom-fsm-action').inputValue(),'runs');
   assert.equal(await action.isEnabled(),true);
   assert.equal(attempts,1);
   assert.equal(profile.read().buttons.length,0);
  },description:'模拟保存事务前的拒绝，失败提示含稳定操作参考，标签及绑定仍在表单中。'});
  await captureTransition(page,{from:'app.customSettings.saveError',to:'app.customSettings',button:'保存自定义配置',action:async()=>{
   await save(page);
   await feedback.getByText('自定义界面设置已保存。',{exact:true}).waitFor();
   assert.equal(attempts,2);
   assert.equal(profile.read().revision,1);
   assert.equal(profile.read().buttons.length,1);
   await page.getByTestId(`custom-fsm-config-${profile.read().buttons[0].id}`).waitFor();
  },description:'用户手工重试只提交一次恢复写入，同一个按钮配置只出现一份。'});
  await page.getByRole('dialog',{name:'工作台设置',exact:true}).getByRole('button',{name:'关闭',exact:true}).click();
  await page.getByRole('button',{name:'稍后复核运行记录',exact:true}).click();
  await page.getByTestId('jobs-page').getByRole('heading',{name:'运行记录',exact:true}).waitFor();
 });

 await check('experience-custom-fsm-deleted-node-links-repair',async page=>{
  const profile=profileFixture().version('node-deletion-fixture');
  profile.edit({expectedRevision:0,changes:[
   {kind:'put-node',node:{id:'user.old',label:'旧汇总节点'}},
   {kind:'put-node',node:{id:'user.current',label:'新汇总节点'}},
   {kind:'put-edge',edge:{id:'user.summary',label:'打开个人汇总',from:'app.home',to:'user.old'}},
   {kind:'put-edge',edge:{id:'user.returns',label:'查看运行记录',from:'user.old',to:'app.runs'}},
  ]});
  await loadWorkspace(page,profile);
  const outbound=page.getByTestId('custom-fsm-edge-user.summary');
  await outbound.click();
  const oldNode=page.getByRole('dialog',{name:'旧汇总节点',exact:true});
  await oldNode.getByTestId('custom-fsm-edge-user.returns').waitFor();
  await oldNode.getByRole('button',{name:'关闭',exact:true}).click();
  await settings(page);
  const summary=page.getByTestId('custom-fsm-config-user.summary'),returns=page.getByTestId('custom-fsm-config-user.returns');
  await page.getByTestId('custom-fsm-edit-user.old').click();
  await page.getByTestId('custom-fsm-remove').click();
  await captureTransition(page,{from:'app.customSettings.edit',to:'app.customSettings',button:'确认移除／恢复内置按钮',action:async()=>{
   await page.getByTestId('custom-fsm-confirm-remove').click();
   await page.getByTestId('custom-fsm-editor').waitFor({state:'detached'});
   await summary.getByText(/目标节点不可用/).waitFor();
   await returns.getByText(/起始节点不可用/).waitFor();
   assert.equal(await outbound.count(),0);
   assert.equal(profile.read().edges.length,2);
  },description:'只移除用户选定的节点，保留两条引用及其具体不可用原因，隐藏工作台原入口。'});
  await captureTransition(page,{from:'app.customSettings',to:'app.customSettings.edit',button:'编辑',action:async()=>{
   await summary.getByRole('button',{name:/编辑/}).click();
   assert.equal(await page.getByTestId('custom-fsm-target').inputValue(),'user.old');
   await page.getByTestId('custom-fsm-target').selectOption('user.current');
  },description:'从待修复记录进入原表单，明确更换已移除的目标。'});
  await captureTransition(page,{from:'app.customSettings.edit',to:'app.customSettings',button:'保存自定义配置',action:async()=>{
   await save(page);
   assert.equal(await summary.getByText(/目标节点不可用/).count(),0);
   await returns.getByText(/起始节点不可用/).waitFor();
  },description:'先修复入口，另一条失效记录仍可见。'});
  await returns.getByRole('button',{name:/编辑/}).click();
  await page.getByTestId('custom-fsm-from').selectOption('user.current');
  await save(page);
  await page.getByTestId('custom-fsm-compatibility').waitFor({state:'detached'});
  await page.getByRole('dialog',{name:'工作台设置',exact:true}).getByRole('button',{name:'关闭',exact:true}).click();
  await outbound.click();
  await page.getByRole('dialog',{name:'新汇总节点',exact:true}).getByTestId('custom-fsm-edge-user.returns').click();
  await page.getByTestId('jobs-page').getByRole('heading',{name:'运行记录',exact:true}).waitFor();
  assert.deepEqual(profile.read().issues,[]);
 });
}
