import assert from 'node:assert/strict';
import {exerciseFault} from './fault-condition.mjs';

// Service replies are isolated. All actions use the real editor or App controls.
async function assetFixture(page,component){
 await page.evaluate(async component=>{
  const original=window.studio.invoke,f=window.__test;
  const request=window.workAssetRequest={replies:[],calls:[],saved:0};
  const gate=(method,data)=>{request.calls.push({method,data});return new Promise((resolve,reject)=>request.replies.push({resolve,reject}));};
  f.responses={'/api/inspect':request=>gate('inspect',request.data),'/api/assets':request=>gate('register',request.data),'/api/structures/create':request=>gate('create',request.data)};
  window.studio.invoke=(method,data)=>['materials.search','materials.import'].includes(method)?gate(method,data):original(method,data);
  const props={worker:true,workerScope:'worker-1',projectId:'project',environments:[f.environment,{...f.environment,id:'second',name:'Second audit environment'}],onSaved:()=>request.saved++};
  if(component==='MaterialsProject'){
   const {MaterialsProjectSearch}=await import('/frontend/features/assets/MaterialsProject.tsx');
   return window.renderWithProviders(React.createElement(MaterialsProjectSearch,props));
  }
  if(component==='AssetInspector'){
   const {default:AssetInspector}=await import('/frontend/features/assets/AssetInspector.tsx');
   return window.renderWithProviders(React.createElement(AssetInspector,props));
  }
  return window.renderTest(component,props);
 },component);
}
const requests=page=>page.evaluate(()=>window.workAssetRequest.calls);
const dispatched=async(page,size)=>page.waitForFunction(size=>window.workAssetRequest.calls.length===size,size);
const reply=(page,value,fail=false)=>page.evaluate(({value,fail})=>{
 const gate=window.workAssetRequest.replies.shift();
 if(!gate)throw Error('Missing audit service request');
 if(fail)gate.reject(Error(value));else gate.resolve(value);
},{value,fail});

export async function workAssetFaults({check}){
 await check('fault-work-assets-retry-preview-and-retire-old-registration',async page=>{
  await assetFixture(page,'AssetInspector');
  const panel=page.getByTestId('asset-inspector'),path=panel.getByTestId('asset-path');
  await panel.getByTestId('asset-environment').selectOption('env');
  await path.fill('/fixture/trajectory.xyz');
  const frame=panel.getByTestId('asset-frame');await frame.fill('3');
  const preview=panel.getByTestId('asset-preview');await preview.click();await dispatched(page,1);
  await reply(page,'Original frame service unavailable',true);
  await panel.getByText('无法读取结构预览',{exact:true}).waitFor();
  assert.equal(await path.inputValue(),'/fixture/trajectory.xyz');assert.equal(await frame.inputValue(),'3');
  await exerciseFault(page,'c-ad9be93de1611ca46a',async()=>{
   await preview.getByText('重试预览',{exact:true}).click();await dispatched(page,2);
   await reply(page,{frame:3,symbols:['Cu'],positions:[[0,0,0]],cell:[[3,0,0],[0,3,0],[0,0,3]],pbc:[true,true,true]});
   await panel.getByTestId('asset-preview-result').getByText('结构帧序号 3',{exact:true}).waitFor();
  },'原帧读取失败，实际按钮保留文件与帧；重新读取同一原样例。');
  await panel.getByTestId('asset-register').click();await dispatched(page,3);
  await reply(page,{id:'fixture-asset',name:'Registered original trajectory',kind:'dataset',sha256:'a'.repeat(64),metadata:{frames:4}});
  await panel.getByTestId('asset-register-result').getByText('Registered original trajectory',{exact:true}).waitFor();
  await exerciseFault(page,'c-0a70fcc9fb43a828b2',async()=>{
   await path.fill('/fixture/replacement.xyz');
   await panel.getByTestId('asset-register-result').waitFor({state:'detached'});
   await panel.getByTestId('asset-stale-status').waitFor();
   assert.equal(await path.inputValue(),'/fixture/replacement.xyz');
  },'路径修改后撤下旧已登记回执，先前确认的登记只发送一次。');
  const read={project_id:'project',environment_id:'env',path:'/fixture/trajectory.xyz',kind:'structure',frame:3};
  assert.deepEqual(await requests(page),[{method:'inspect',data:read},{method:'inspect',data:read},
   {method:'register',data:{project_id:'project',environment_id:'env',path:read.path,kind:'dataset'}}]);
  assert.equal(await page.evaluate(()=>window.workAssetRequest.saved),1);
 });

 await check('fault-work-ase-creation-uncertain-retains-recipe',async page=>{
  await assetFixture(page,'StructureBuilder');
  await page.getByLabel('检查环境',{exact:true}).selectOption('env');
  const formula=page.getByLabel('元素或分子名称',{exact:true});await formula.fill('Si');
  const generate=page.getByRole('button',{name:'生成结构并校验',exact:true});
  await generate.press('Enter');await dispatched(page,1);await page.getByTestId('loading-feedback').waitFor();
  await exerciseFault(page,'c-1798eb42c7faac5e2a',async()=>{
   await reply(page,'No confirmed structure write acknowledgment',true);
   await page.getByText('未能确认结构生成',{exact:true}).waitFor();
   assert.equal(await formula.inputValue(),'Si');assert.equal(await page.locator('.structure-result-summary').count(),0);
  },'实际生成按钮发送隔离写请求，未取得回执时保持原配方并提示核对资产清单。');
  assert.deepEqual(await requests(page),[{method:'create',data:{project_id:'project',environment_id:'env',recipe:{kind:'bulk',name:'Si',repeat:[1,1,1]}}}]);
  assert.equal(await page.evaluate(()=>window.workAssetRequest.saved),0);
 });

 await check('fault-work-materials-candidate-and-unconfirmed-import',async page=>{
  await assetFixture(page,'MaterialsProject');
  const query=page.getByLabel('化学式或 MP-ID',{exact:true}),search=page.getByRole('button',{name:'搜索结构',exact:true});
  const env=page.getByLabel('检查环境',{exact:true}),importControl=page.getByRole('button',{name:'导入并校验',exact:true});
  const stale=page.getByText(/输入已变化，旧结果已隐藏/),candidate=page.getByText('Si · mp-149',{exact:true});
  const found={documents:[{material_id:'mp-149',formula:'Si',n_atoms:2,symmetry:{symbol:'Fd-3m'}}]};
  await query.fill('Si');await search.click();await dispatched(page,1);
  await exerciseFault(page,'c-feff750466d5fc0c86',async()=>{
   await query.fill('mp-149');await stale.waitFor();await reply(page,found);
   assert.equal(await candidate.count(),0);assert.equal(await query.inputValue(),'mp-149');
  },'查询在请求中编辑；旧查询结果返回后没有混入当前范围。');
  await search.click();await dispatched(page,2);await reply(page,found);await candidate.waitFor();
  await exerciseFault(page,'c-f7e57466b7aac0f910',async()=>{
   assert.equal(await importControl.isDisabled(),true);await env.selectOption('env');
   assert.equal(await importControl.isEnabled(),true);assert.equal(await candidate.count(),1);
  },'已读候选保留。选择明确环境只解锁导入，无写请求。');
  assert.equal((await requests(page)).length,2);
  await importControl.click();await dispatched(page,3);
  await exerciseFault(page,'c-802224e6150958b879',async()=>{
   await reply(page,'Original import response unavailable',true);
   await page.getByText('未能确认结构导入',{exact:true}).waitFor();assert.equal(await candidate.count(),1);
  },'当前输入对应一次导入；受控响应拒绝时保留候选和当前环境。');
  await importControl.click();await dispatched(page,4);
  await exerciseFault(page,'c-d55f0501dffbe74ae5',async()=>{
   await env.selectOption('second');await stale.waitFor();
   await reply(page,{path:'/fixture/old-service/result.xyz'});
   await stale.waitFor();assert.equal(await env.inputValue(),'second');assert.equal(await page.locator('.materials-project .asset-result').count(),0);
  },'用户重新明确导入后在等待期间切换环境。旧响应结束，未生成当前环境的导入回执。');
  const imported={project_id:'project',environment_id:'env',material_id:'mp-149'};
  assert.deepEqual(await requests(page),[{method:'materials.search',data:{query:'Si'}},{method:'materials.search',data:{query:'mp-149'}},
   {method:'materials.import',data:imported},{method:'materials.import',data:imported}]);
  assert.equal(await page.evaluate(()=>window.workAssetRequest.saved),0);
 });
}
