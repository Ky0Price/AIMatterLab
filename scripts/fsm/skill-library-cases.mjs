import assert from 'node:assert/strict';
import {captureTransition} from './capture.mjs';

async function openSkillLibrary(page){
 await page.evaluate(()=>{
  const fixture=window.__test,original=window.studio.invoke;
  fixture.skillAudit={catalogReads:0,failNextCatalog:false,settingsWrites:[]};
  fixture.settings.pygasSkillProviders=['codex'];
  fixture.settings.scientificSkillProviders={gpumd:['kimi']};
  const route=(id,permission,source_status)=>({id,phase:'analysis',engines:['fixture'],tools:[],sources:['studio'],status:'implemented',permission,source_status});
  window.studio.invoke=async(method,data)=>{
   if(method==='scientific.skills'){
    fixture.skillAudit.catalogReads++;
    if(fixture.skillAudit.failNextCatalog){fixture.skillAudit.failNextCatalog=false;throw Error('Fixture catalog read failed');}
    return {schema_version:1,functions:[route('analysis.trajectory','allowed','registered'),route('analysis.wtmetad','permission_required','registered'),route('analysis.opes','allowed','unregistered')],sharing:{},source_scope:'Fixture public sources'};
   }
   if(method==='skills.catalog')return [{name:'Fixture single-turn local guide',path:'/fixture/skills/one/SKILL.md',enabled:true}];
   if(method==='sources.diagnose')return {sources:[{id:'pygas',name:'pyGAS fixture',root:'/fixture/scientific/pyGAS',status:'available',commit:'fixture-revision',dirty:false}],tools:[{id:'pygas.fixture',source_status:'available',adapter_status:'available',runtime_status:'not_run'}],worker:{environments:[]}};
   if(method==='settings')fixture.skillAudit.settingsWrites.push(structuredClone(data));
   return original(method,data);
  };
  return window.renderTest('App');
 });
 await page.getByRole('button',{name:'设置',exact:true}).filter({visible:true}).click();
 const dialog=page.getByRole('dialog',{name:'工作台设置'});
 await dialog.locator('.settings-nav').getByRole('button',{name:'科学资源与技能',exact:true}).click();
 await dialog.getByRole('button',{name:'打开科学资源与技能',exact:true}).click();
 const library=page.getByTestId('skills-workbench');
 await library.locator('.skill-function-group>summary').waitFor();
 return library;
}

const move=(page,from,to,button,action,description)=>captureTransition(page,{from,to,button,action,description});
const modelInvokes=page=>page.evaluate(()=>window.__test.calls.filter(call=>call.method==='agent.connect'||call.method==='agent.rpc'&&call.data?.method==='turn/start'));

export async function skillLibraryCases({check}){
 await check('fsm-scientific-skills-catalog-refresh-attachments-and-guards',async page=>{
  const library=await openSkillLibrary(page);
  const search=library.getByRole('textbox',{name:'查找任务或工具',exact:true});
  await move(page,'app.skills','app.skills.searchEmpty','查找任务或工具',async()=>{
   await search.fill('no-fixture-match');
   await library.getByText('没有匹配的功能',{exact:true}).waitFor();
   assert.equal(await library.locator('.skill-function-group').count(),0);
  },'当前目录中没有匹配项，搜索值保留。');
  await move(page,'app.skills.searchEmpty','app.skills','清除搜索',async()=>{
   await library.getByRole('button',{name:'清除搜索',exact:true}).click();
   assert.equal(await search.inputValue(),'');
   await library.locator('.skill-function-group>summary').waitFor();
  });

  const refresh=library.getByTestId('refresh-scientific-resources'),error=library.getByTestId('scientific-resources-error');
  const refreshed=()=>page.waitForFunction(()=>document.querySelector('[data-testid=resource-refresh-status]')?.textContent.includes('已刷新')&&document.querySelector('[data-testid=refresh-scientific-resources]')?.textContent?.trim()==='刷新资源');
  const reads=await page.evaluate(()=>window.__test.skillAudit.catalogReads);
  await move(page,'app.skills','app.skills','刷新资源',async()=>{
   await refresh.click();
   await page.waitForFunction(expected=>window.__test.skillAudit.catalogReads===expected,reads+1);
   await refreshed();
   assert.equal(await error.count(),0);
  });
  await page.evaluate(()=>{window.__test.skillAudit.failNextCatalog=true;});
  await move(page,'app.skills','app.skillError','目录读取部分失败',async()=>{
   await refresh.click();
   await error.getByText('技术详情',{exact:true}).click();
   await error.getByText(/Fixture catalog read failed/).waitFor();
   await library.locator('.skill-function-group>summary').waitFor();
   assert.equal(await refresh.innerText(),'重试读取资源');
  },'单次目录读取拒绝，上一份功能目录仍可查看。');
  await move(page,'app.skillError','app.skills','重试读取资源',async()=>{
   await refresh.click();
   await error.waitFor({state:'detached'});
   await refreshed();
   assert.equal(await page.evaluate(()=>window.__test.skillAudit.catalogReads),reads+3);
  });

  await library.locator('.skill-function-group>summary').click();
  const available=library.locator('.skill-function').filter({has:page.getByText('轨迹与 CV 分析',{exact:true})});
  const blocked=library.locator('.skill-function').filter({has:page.getByText('WTMetaD 重加权',{exact:true})});
  const unregistered=library.locator('.skill-function').filter({has:page.getByText('OPES 重加权',{exact:true})});
  const attachment=row=>row.getByRole('button',{name:'用于下条消息',exact:true});
  assert.equal(await attachment(blocked).isDisabled(),true);
  await blocked.getByText('需设置共享许可',{exact:true}).waitFor();
  assert.equal(await attachment(unregistered).isDisabled(),true);
  await unregistered.getByText('公开源码未登记',{exact:true}).waitFor();
  assert.equal(await attachment(available).isEnabled(),true);
  const chip=page.locator('.composer .skill-chip');
  await move(page,'app.skills','chat.panel','用于下条消息',async()=>{
   await attachment(available).click();
   await chip.getByText(/仅下条消息.*轨迹与 CV 分析/).waitFor();
   await available.getByRole('button',{name:'已选择 · 下条消息',exact:true}).waitFor();
  },'已登记且获准的功能可引用，缺共享许可或源码登记的两个按钮均不可激活。');
  await chip.getByRole('button',{name:'移除本条消息技能',exact:true}).click();
  await chip.waitFor({state:'detached'});
  const local=library.locator('.skill-local');
  await move(page,'app.skills','app.skillLocal','高级：手动附加本地技能',async()=>{
   await local.locator(':scope>summary').click();
   await local.getByText('Fixture single-turn local guide',{exact:true}).waitFor();
  });
  await move(page,'app.skillLocal','chat.panel','用于下条消息',async()=>{
   await attachment(local).click();
   await chip.getByText(/仅下条消息.*Fixture single-turn local guide/).waitFor();
  },'显式附加本地技能，只在下条消息显示引用。');
  assert.deepEqual(await modelInvokes(page),[]);
 });

 await check('fsm-scientific-skills-sharing-diagnostics-and-relationships',async page=>{
  const library=await openSkillLibrary(page),sharing=library.locator('.skill-config');
  const summary=sharing.locator(':scope>summary'),provider=sharing.getByRole('combobox',{name:'共享给服务商',exact:true});
  await move(page,'app.skills','app.skillSharing','管理资源与公开内容共享',async()=>{
   await summary.click();
   await provider.waitFor();
   assert.equal(await provider.inputValue(),'codex');
  });
  const save=library.getByTestId('save-scientific-skills');
  assert.equal(await save.isDisabled(),true);
  await provider.selectOption('qwen');
  const gpumd=sharing.locator('.skill-sharing-options').getByRole('checkbox',{name:'GPUMD',exact:true});
  assert.equal(await gpumd.isChecked(),false);
  await gpumd.check();
  assert.equal(await save.isEnabled(),true);
  await move(page,'app.skillSharing','app.skillSharing','保存资源设置',async()=>{
   await save.click();
   await page.waitForFunction(()=>{const button=document.querySelector('[data-testid=save-scientific-skills]');return button?.disabled===true&&button.textContent.trim()==='保存资源设置';});
   assert.deepEqual(await page.evaluate(()=>window.__test.skillAudit.settingsWrites),[{scientificSkillProviders:{gpumd:['kimi','qwen']}}]);
   assert.deepEqual(await page.evaluate(()=>window.__test.settings.pygasSkillProviders),['codex']);
   assert.equal(await page.evaluate(()=>window.__test.settings.agentProvider),'codex');
   assert.equal(await provider.inputValue(),'qwen');
  },'只有待保存草稿启用按钮。回执只改变指定公开资源的共享者。');

  await sharing.locator(':scope>details>summary').click();
  const diagnostics=sharing.locator('.skill-source-observations');
  await move(page,'app.skillSharing','app.skillDiagnostics','检查工具链接',async()=>{
   await sharing.getByRole('button',{name:'检查工具链接',exact:true}).click();
   await diagnostics.getByText(/不等于运行或科学验证/).waitFor();
   await diagnostics.getByText('来源与版本',{exact:true}).click();
   await diagnostics.getByText('/fixture/scientific/pyGAS',{exact:true}).waitFor();
   await diagnostics.getByText('工具覆盖',{exact:true}).click();
   await diagnostics.getByText(/runtime: not_run/).waitFor();
  },'返回工具文件和版本观察；测试适配器保留 runtime: not_run。');
  await move(page,'app.skillDiagnostics','app.skills','管理资源与公开内容共享',async()=>{
   await summary.click();
   await provider.waitFor({state:'hidden'});
   await library.locator('.skill-function-group>summary').waitFor();
  });
  await move(page,'app.skills','app.relations','工具关系图',async()=>{
   await page.locator('.skill-navigation').getByRole('button',{name:'工具关系图',exact:true}).click();
   await page.getByRole('heading',{name:'工具关系图',exact:true}).waitFor();
   await library.waitFor({state:'detached'});
  });
  assert.deepEqual(await modelInvokes(page),[]);
 });
}
