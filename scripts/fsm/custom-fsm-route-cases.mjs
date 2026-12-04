import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {profileFixture,loadWorkspace} from '../frontend-custom-fsm-cases.mjs';
import {captureTransition} from './capture.mjs';

const routeExpectations={
 'app.home': async page=>{
  await heading(page,'计算工作区').waitFor();
  await page.getByTestId('home-connect-ssh').waitFor();
 },
 'app.runs':async page=>{await page.getByTestId('jobs-page').getByRole('heading',{name:'运行记录',exact:true}).waitFor();},
 'app.tools':async page=>{await heading(page,'工具与资源').waitFor();await page.getByTestId('open-tool-viewer').waitFor();},
 'ops.resources':async page=>{await page.getByTestId('compute-resource-console').getByTestId('compute-console-refresh').waitFor();},
 'app.skills':async page=>{await page.getByTestId('skills-workbench').locator('.skill-function-group>summary').first().waitFor();},
 'app.relations':async page=>{await heading(page,'工具关系图').waitFor();await page.locator('.relations .relation-tools button').first().waitFor();},
 'ops.environments':async page=>{
  const view=page.getByTestId('compute-environments');
  await view.getByRole('heading',{name:'计算环境',exact:true}).waitFor();
  await view.getByRole('button',{name:'连接作业服务',exact:true}).or(view.getByTestId('discover-compute')).waitFor();
 },
 'ops.cluster':async page=>{await page.getByTestId('cluster-settings').getByRole('combobox',{name:'集群配置',exact:true}).waitFor();},
 'app.packages':async page=>{await page.getByTestId('tool-packages-panel').getByTestId('tool-package-choose').waitFor();},
 'work.training':async page=>{await heading(page,'模型与训练').waitFor();await heading(page,'HotPP').waitFor();},
 'work.bias':async page=>{await heading(page,'Bias 实验室').waitFor();await page.getByRole('button',{name:'开启任务规划',exact:true}).waitFor();},
 'work.assets':async page=>{await page.getByTestId('asset-inspector').getByTestId('asset-path').waitFor();},
 'work.deploy_index':async page=>{await heading(page,'部署与执行').waitFor();await page.getByRole('button',{name:/Fixture configurable deployment/}).waitFor();},
 'ops.chooser':async page=>{await dialog(page,'连接计算资源').getByTestId('compute-choice-ssh').waitFor();},
 'app.settings':async page=>{await dialog(page,'工作台设置').getByRole('heading',{name:'外观',exact:true}).waitFor();},
 'chat.history.list':async page=>{await dialog(page,'历史会话').getByRole('textbox',{name:'搜索历史会话',exact:true}).waitFor();},
 'app.projects':async page=>{await dialog(page,'计算项目').getByTestId('project-management').getByTestId('project-compute-resources').waitFor();},
 'app.updates':async page=>{await dialog(page,'软件更新').locator('.software-update').getByText(/local-fixture/).first().waitFor();},
 'app.commands':async page=>{await dialog(page,'搜索与命令').getByRole('textbox',{name:'搜索页面、引擎或任务…',exact:true}).waitFor();},
};
const modalRoutes=['ops.chooser','app.settings','chat.history.list','app.projects','app.updates','app.commands'];
const heading=(page,name)=>page.getByRole('heading',{name,exact:true});
const dialog=(page,name)=>page.getByRole('dialog',{name,exact:true});
const returnId='user.audit-return',returnLabel='挂接界面返回验证';
const outboundId=id=>`user.audit-exit.${id.toLowerCase()}`;
const inboundId=id=>`user.audit-enter.${id.toLowerCase()}`;
const button=(page,id)=>page.getByTestId(`custom-fsm-button-${id}`);
const outgoing=(page,id)=>page.getByTestId(`custom-fsm-edge-${outboundId(id)}`);
const surface=page=>page.getByTestId('custom-fsm-surface');
const outboundLabel='返回个人节点';
const destinationIds=Object.keys(routeExpectations);

async function currentCatalogFixture(){
 const prefix='const {graph,evidence={}}=';
 const line=(await fs.readFile('developer/frontend-state-machine.html','utf8')).split('\n').find(row=>row.startsWith(prefix));
 const {graph}=JSON.parse(line.slice(prefix.length).trim().replace(/;$/,''));
 const ids=graph.states.flatMap(state=>state.variants.map(variant=>variant.id));
 const profile=profileFixture().version('published-route-fixture',ids);
 assert.deepEqual(profile.read().catalog.nodes.map(node=>node.id).sort(),[...destinationIds].sort(),
  'Every attached published route needs a user-facing target assertion');
 return profile;
}

async function renderRouteApp(page,profile){
 await page.evaluate(()=>{
  const original=window.studio.invoke;
  const audit=window.__routeAudit={};
  window.studio.invoke=async(method,request)=>{
   if(method==='compute.profiles.list')return {profiles:[],defaults:{distribution:'Ubuntu',ssh_client:'ssh',port:8767,root:'/fixture/app'}};
   if(method==='compute.console.snapshot')return {checkedAt:1700000000000,observation:'complete',resources:[],standalone:[],projects:[]};
   if(method==='tools.packages.list')return [];
   if(method==='task.list')return [{id:'fixture-audit-deploy',name:'Fixture configurable deployment',workflowVersion:2,updatedAt:1,steps:[],parameters:{},artifacts:[]}];
   if(method==='file.open')return {id:'fixture-audit-source',name:'custom-audit.py',path:'/fixture/custom-audit.py',content:'# custom audit original'};
   if(method==='conversation.select'&&request?.new&&audit.holdConversations)return new Promise(resolve=>{
    audit.finishConversation=()=>{delete audit.finishConversation;resolve({fresh:true});};
   });
   if(method==='settings'&&audit.holdSettings)return new Promise((resolve,reject)=>{
    audit.finishSettings=()=>{delete audit.finishSettings;Promise.resolve(original(method,request)).then(resolve,reject);};
   });
   return original(method,request);
  };
 });
 return loadWorkspace(page,profile);
}

function holdActivation(profile){
 let held;
 return {
  api:{...profile,activate:async request=>{
   const result=profile.activate(request);
   if(held?.id===request.id&&held.kind===request.kind){
    const failure=await held.wait;
    if(failure)throw failure;
   }
   return result;
  }},
  next(kind,id){
   assert.equal(held,undefined,'release previous activation before arming another');
   let resolve;
   const wait=new Promise(done=>resolve=done);
   held={kind,id,wait};
   return failure=>{held=undefined;resolve(failure);};
  },
 };
}

function edit(profile,changes){
 const result=profile.edit({expectedRevision:profile.read().revision,changes});
 assert.equal(result.status,'saved');
 return result.snapshot.revision;
}

function publishRevision(page,revision){
 return page.evaluate(value=>window.__test.events.forEach(listener=>listener({method:'studio/frontendFsmChanged',params:{revision:value}})),revision);
}

function observe(page,from,to,buttonLabel,action,description){
 return captureTransition(page,{from,to,button:buttonLabel,action,description});
}

async function readyControl(page,control){
 await control.waitFor();
 await control.click();
 await page.waitForFunction(testId=>document.querySelector(`[data-testid="${testId}"]`)?.getAttribute('aria-busy')==='true',await control.getAttribute('data-testid'));
}

async function verifyRoutes(page,ids){
 const profile=await currentCatalogFixture();
 const catalog=profile.read().catalog;
 edit(profile,[{kind:'put-node',node:{id:returnId,label:returnLabel}},...ids.map(id=>({
  kind:'put-button',button:{id:inboundId(id),label:`挂接 ${catalog.nodes.find(node=>node.id===id).label}`,placement:'workspace-header',action:{kind:'navigate',target:id}},
 }))]);
 const activation=holdActivation(profile);
 await renderRouteApp(page,activation.api);
 if(ids.includes('app.home')){
  await page.getByTestId('navigate-tools').click();
  await routeExpectations['app.tools'](page);
 }
 for(const [index,id] of ids.entries()){
  const {label}=catalog.nodes.find(node=>node.id===id);
  const open=button(page,inboundId(id));
  const releaseEntry=activation.next('button',inboundId(id));
  if(index===0)await observe(page,'app.shell','app.customControl','点击自定义按钮',()=>readyControl(page,open),`实际触发工作区顶部控件，等待「${label}」入口的主进程回执。`);
  else await readyControl(page,open);
  await observe(page,'app.customControl',id,label,async()=>{
   releaseEntry();
   await routeExpectations[id](page);
  },`从真实可点击的自定义入口进入「${label}」。`);

  const source=outgoing(page,id);
  assert.equal(await source.count(),0);
  await observe(page,id,'app.customLinks','显示当前页面的连线',async()=>{
   await publishRevision(page,edit(profile,[{kind:'put-edge',edge:{id:outboundId(id),from:id,to:returnId,label:outboundLabel}}]));
   await source.waitFor();
   assert.equal(await source.innerText(),outboundLabel);
   assert.equal(await source.locator('..').getAttribute('data-fsm-source'),id);
   const opensAsDialog=await source.evaluate(node=>Boolean(node.closest('[role=dialog]')));
   assert.equal(opensAsDialog,modalRoutes.includes(id));
   assert.equal(await source.isEnabled(),true);
  },`此官方界面显示与真实当前源点一致的个人连线。`);

  const releaseBack=activation.next('edge',outboundId(id));
  if(id==='ops.cluster'){
   await source.hover();
   const tip=page.getByRole('tooltip').filter({hasText:outboundLabel});
   await tip.waitFor();
   assert.equal(await tip.evaluate(node=>getComputedStyle(node).pointerEvents),'none');
  }
  if(index===0)await observe(page,'app.customLinks','app.customControl','点击自定义连线',()=>readyControl(page,source));
  else await readyControl(page,source);
  const back=async()=>{
   releaseBack();
   await dialog(page,returnLabel).waitFor();
   assert.equal(await surface(page).getAttribute('data-fsm-node'),returnId);
   assert.equal(await page.getByRole('dialog').count(),1);
  };
  if(index===0)await observe(page,'app.customControl','app.customNode','打开自定义节点',back);
  else await back();
  await dialog(page,returnLabel).getByRole('button',{name:'关闭',exact:true}).click();
  await surface(page).waitFor({state:'detached'});
 }
 assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>call.method==='agent.rpc'&&call.data?.method==='turn/start')),false);
}

export async function customFsmRouteCases({check}){
 await check('experience-custom-fsm-published-page-routes',page=>verifyRoutes(page,destinationIds.filter(id=>!modalRoutes.includes(id))));
 await check('experience-custom-fsm-published-dialog-routes',page=>verifyRoutes(page,modalRoutes));
 await check('experience-custom-fsm-fixed-actions-and-placement-routes',async page=>{
  const profile=await currentCatalogFixture(),catalog=profile.read().catalog;
  const defaultControls=catalog.buttons.map(control=>({id:control.id,placement:control.placement,target:`user.audit-override.${control.id}`,label:`修改后的 ${control.id}`}));
  for(const placement of ['sidebar','rail'])for(const id of ['home','runs','tools','compute-resources','search','history','settings'])
   assert(defaultControls.some(control=>control.id===`builtin.${placement}.${id}`));
  edit(profile,[...defaultControls.flatMap(control=>[
   {kind:'put-node',node:{id:control.target,label:control.label}},
   {kind:'put-button',button:{id:control.id,label:control.label,placement:control.placement,action:{kind:'navigate',target:control.target}}},
  ]),...['new-conversation','new-computation'].map(id=>({
   kind:'put-button',button:{id:`user.audit.${id}`,label:id==='new-conversation'?'核对普通对话':'核对规划对话',placement:'workspace-header',action:{kind:'action',id}},
  }))]);
  const activation=holdActivation(profile);
  await renderRouteApp(page,activation.api);
  const nav=page.getByTestId('toggle-navigation');
  await page.getByTestId('custom-fsm-sidebar').waitFor();
  for(const placement of ['sidebar','rail']){
   const region=page.getByTestId(`custom-fsm-${placement}`);
   if(placement==='rail')await nav.click();
   await region.waitFor();
   const visibleNav=page.locator('nav:visible');
   assert.equal(await visibleNav.locator('[data-testid^="navigate-"]').count(),0);
   for(const name of ['设置','历史会话','搜索与命令']){
    assert.equal(await visibleNav.getByRole('button',{name,exact:true}).count(),0);
   }
   for(const control of defaultControls.filter(entry=>entry.placement===placement)){
    await region.getByTestId(`custom-fsm-button-${control.id}`).click();
    const node=dialog(page,control.label);
    await node.waitFor();
    assert.equal(await surface(page).getAttribute('data-fsm-node'),control.target);
    await node.getByRole('button',{name:'关闭',exact:true}).click();
    await node.waitFor({state:'detached'});
   }
  }
  await page.keyboard.press('Control+,');
  const recovery=dialog(page,'工作台设置');
  await recovery.getByTestId('settings-custom-buttons').click();
  await recovery.getByText('可自定义的内置按钮',{exact:true}).click();
  await recovery.getByTestId('custom-fsm-edit-builtin.rail.settings').click();
  await recovery.getByTestId('custom-fsm-remove').click();
  await dialog(page,'恢复内置按钮').getByTestId('custom-fsm-confirm-remove').click();
  await recovery.getByTestId('custom-fsm-editor').waitFor({state:'detached'});
  await recovery.getByRole('button',{name:'关闭',exact:true}).click();
  await page.locator('nav:visible').getByRole('button',{name:'设置',exact:true}).click();
  await recovery.getByRole('heading',{name:'外观',exact:true}).waitFor();
  await recovery.getByRole('button',{name:'关闭',exact:true}).click();
  await page.evaluate(()=>{window.__routeAudit.holdConversations=true;});
  const planning=page.getByTestId('agent-planning-mode'),input=page.locator('.composer textarea');
  for(const [action,label,expected] of [['new-conversation','新对话',false],['new-computation','新建计算',true]]){
   const id=`user.audit.${action}`,release=activation.next('button',id);
   const control=page.getByTestId('custom-fsm-workspace-header').getByTestId(`custom-fsm-button-${id}`);
   await readyControl(page,control);
   await observe(page,'app.customControl','chat.select.new',label,async()=>{
    release();
    await page.waitForFunction(()=>typeof window.__routeAudit.finishConversation==='function');
    await page.getByTestId('agent-history-state').filter({hasText:'正在读取所选会话…'}).waitFor();
   },`顶部自定义按钮进入${label}的普通选择流程并等待保存回执。`);
   await page.evaluate(()=>window.__routeAudit.finishConversation());
   await page.getByTestId('agent-history-state').waitFor({state:'detached'});
   await page.waitForFunction(expected=>document.querySelector('[data-testid=agent-planning-mode]')?.checked===expected,expected);
   assert.equal(await planning.isChecked(),expected);
   await input.fill(expected?'未发送的计算规划草稿':'未发送的普通会话草稿');
   assert.match(await input.inputValue(),/未发送/);
  }
  assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>call.method==='agent.rpc'&&call.data?.method==='turn/start')),false);
 });

 await check('experience-custom-fsm-delayed-rejection-keeps-source-ownership',async page=>{
  const profile=await currentCatalogFixture();
  const id=inboundId('app.settings');
  edit(profile,[{kind:'put-button',button:{id,label:'打开工作台设置',placement:'workspace-header',action:{kind:'navigate',target:'app.settings'}}}]);
  const activation=holdActivation(profile);
  await renderRouteApp(page,activation.api);
  const control=button(page,id),composer=page.locator('.composer textarea'),toast=page.getByTestId('global-diagnostic-toast');
  await composer.fill('保留尚未发送的试算问题');
  await control.waitFor();assert.equal(await control.count(),1);

  const rejectCurrent=activation.next('button',id);
  await readyControl(page,control);
  await observe(page,'app.customControl','app.return','控件核对失败',async()=>{
   rejectCurrent(Error('Controlled customization check unavailable'));
   await toast.getByTestId('diagnostic-operation-reference').waitFor();
   assert.match(await toast.getByTestId('diagnostic-operation-reference').innerText(),/^[^@]+@ui-customization\.activate-button$/);
   await toast.locator('details summary').click();
   await toast.getByText('Controlled customization check unavailable',{exact:true}).waitFor();
   assert.equal(await dialog(page,'工作台设置').count(),0);
  });
  await toast.getByRole('button',{name:'关闭通知',exact:true}).click();
  await toast.waitFor({state:'detached'});

  const rejectAfterNavigation=activation.next('button',id);
  await readyControl(page,control);
  await observe(page,'app.customControl','app.return','控件或来源已变化',async()=>{
   const runs=page.getByTestId('navigate-runs');assert.equal(await runs.count(),1);await runs.click();
   await routeExpectations['app.runs'](page);
   rejectAfterNavigation(Error('Controlled rejection from the previous page'));
   await control.and(page.locator(':enabled')).waitFor();
   assert.equal(await toast.count(),0);
   assert.equal(await dialog(page,'工作台设置').count(),0);
   assert.equal(await composer.inputValue(),'保留尚未发送的试算问题');
  },'当前页为运行记录。原工作台控件的迟到失败不显示在当前页，草稿保留。');
  const calls=await page.evaluate(id=>window.__test.calls.filter(call=>call.method==='frontendFsm.activate'&&call.data.id===id).length,id);
  assert.equal(calls,2);
  const reported=await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='diagnostics.frontendError'&&call.data.edgeId==='ui-customization.activate-button').map(call=>call.data.message));
  assert.equal(reported.length,1,'Only the failure in the original source is recorded');
  assert.match(reported[0],/Controlled customization check unavailable/);
 });

 await check('experience-custom-fsm-dirty-and-stale-source-guards',async page=>{
  const profile=await currentCatalogFixture();
  edit(profile,[{kind:'put-node',node:{id:returnId,label:returnLabel}},
   ...['ops.chooser','app.settings'].map(id=>({kind:'put-edge',edge:{id:outboundId(id),from:id,to:returnId,label:outboundLabel}})),
   ...['app.tools','ops.chooser','app.settings'].map(id=>({kind:'put-button',button:{id:inboundId(id),label:`挂接 ${id}`,placement:'workspace-header',action:{kind:'navigate',target:id}}})),
  ]);
  const activation=holdActivation(profile);
  await renderRouteApp(page,activation.api);
  const panel=page.getByTestId('toggle-bottom-panel');
  if(await panel.getAttribute('aria-expanded')==='false')await panel.click();
  await page.getByRole('button',{name:'打开源码',exact:true}).click();
  const editor=page.locator('.monaco-editor textarea.inputarea');
  await editor.waitFor({timeout:30000});
  await editor.press('End');
  await page.keyboard.type(' dirty');
  await page.locator('.editor-path').getByText('未保存',{exact:true}).waitFor();
  const toolsButton=button(page,inboundId('app.tools'));
  const confirm=dialog(page,'离开编辑器');
  await toolsButton.click();
  await confirm.getByTestId('confirm-editor-replace').waitFor();
  await confirm.getByRole('button',{name:'取消',exact:true}).click();
  await confirm.waitFor({state:'detached'});
  assert.match(await page.locator('.monaco-editor .view-lines').innerText(),/custom\s+audit\s+original\s+dirty/);
  await toolsButton.click();
  await confirm.getByTestId('confirm-editor-replace').click();
  await routeExpectations['app.tools'](page);

  const settingsButton=button(page,inboundId('app.settings'));
  const releaseBackground=activation.next('button',inboundId('app.settings'));
  await readyControl(page,settingsButton);
  await page.getByTestId('navigate-runs').click();
  await routeExpectations['app.runs'](page);
  await settingsButton.waitFor();
  releaseBackground();
  await page.waitForFunction(id=>document.querySelector(`[data-testid="${id}"]`)?.getAttribute('aria-busy')!=='true',`custom-fsm-button-${inboundId('app.settings')}`);
  await routeExpectations['app.runs'](page);
  assert.equal(await dialog(page,'工作台设置').count(),0,'a persistent control cannot replace a later page selection');

  await button(page,inboundId('ops.chooser')).click();
  const chooser=dialog(page,'连接计算资源');
  await routeExpectations['ops.chooser'](page);
  const release=activation.next('edge',outboundId('ops.chooser'));
  const source=outgoing(page,'ops.chooser');
  await readyControl(page,source);
  await observe(page,'app.customControl','app.return','控件或来源已变化',async()=>{
   await chooser.getByTestId('compute-choice-ssh').click();
   const name=chooser.getByTestId('compute-profile-name');
   await name.fill('保留原始 SSH 草稿');
   await source.waitFor({state:'detached'});
   release();
   await page.waitForFunction(id=>document.querySelector(`[data-testid="${id}"]`)?.disabled===false,`custom-fsm-button-${inboundId('app.settings')}`);
   assert.equal(await name.inputValue(),'保留原始 SSH 草稿');
   assert.equal(await surface(page).count(),0);
  },'回执到达前进入连接编辑器，原连线已离开当前来源，保存前的 SSH 草稿保持可编辑。');
  await chooser.getByRole('button',{name:'关闭',exact:true}).click();
  const discard=dialog(page,'放弃连接修改');
  await discard.getByRole('button',{name:'取消',exact:true}).click();
  assert.equal(await chooser.getByTestId('compute-profile-name').inputValue(),'保留原始 SSH 草稿');
  await chooser.getByRole('button',{name:'关闭',exact:true}).click();
  await discard.getByRole('button',{name:'放弃修改',exact:true}).click();
  await chooser.waitFor({state:'detached'});

  await button(page,inboundId('app.settings')).click();
  const settings=dialog(page,'工作台设置');
  const settingsSource=outgoing(page,'app.settings');
  await settings.getByRole('combobox',{name:'主题',exact:true}).selectOption('light');
  const releaseSettingsEdge=activation.next('edge',outboundId('app.settings'));
  await readyControl(page,settingsSource);
  await page.evaluate(()=>{window.__routeAudit.holdSettings=true;});
  await settings.getByRole('button',{name:'保存设置',exact:true}).click();
  await settingsSource.waitFor({state:'detached'});
  releaseSettingsEdge();
  assert.equal(await settings.getByRole('button',{name:'关闭',exact:true}).isDisabled(),true);
  assert.equal(await surface(page).count(),0);
  await page.evaluate(()=>window.__routeAudit.finishSettings());
  await settings.getByTestId('settings-save-feedback').waitFor();
  assert.equal(await settings.getByRole('combobox',{name:'主题',exact:true}).inputValue(),'light');
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'light');
  await settingsSource.click();
  await dialog(page,returnLabel).waitFor();
 });
}
