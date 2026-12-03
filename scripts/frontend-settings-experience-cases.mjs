// Real DOM interaction, backed only by synthetic IPC. No provider, SSH or worker connection.
import assert from 'node:assert/strict';
import path from 'node:path';
import {captureState,captureTransition} from './fsm/capture.mjs';
import {resourceScenarios} from './fsm/resource-scenarios.mjs';
import {environmentScenarios} from './fsm/resource-environment-cases.mjs';
import {frontendResourceConsoleCases} from './frontend-resource-console-cases.mjs';

export async function frontendSettingsExperienceCases({check,out}){
 const snapshot=(page,name)=>page.screenshot({path:path.join(out,name+'.png'),fullPage:true});
 if(process.env.STUDIO_FSM_CAPTURE==='1'){
  await resourceScenarios(check);
  await environmentScenarios(check);
  await frontendResourceConsoleCases({out,check:(name,run)=>check(name,page=>run(page,label=>page.screenshot({path:path.join(out,label+'.png'),timeout:20000,animations:'disabled'})))});
 }
 await check('fsm-resource-settings-sections-and-skills',async page=>{
  await page.evaluate(()=>window.renderTest('App'));
  await page.getByRole('button',{name:'设置',exact:true}).filter({visible:true}).click();
  const dialog=page.getByRole('dialog',{name:'工作台设置'}),nav=dialog.locator('.settings-nav');
  let from='app.settings.appearance';
  const steps=[['layout','工作区布局'],['language','语言'],['agent','Agent'],['connections','计算连接'],['permissions','计算权限'],['data','数据源'],['updates','软件更新'],['science','科学资源与技能']];
  for(const [category,label] of steps){
   const to='app.settings.'+category;
   await captureTransition(page,{from,to,button:label,action:async()=>{
    await nav.getByRole('button',{name:label,exact:true}).click();
    await dialog.getByRole('heading',{level:2,name:label,exact:true}).first().waitFor();
    assert.equal(await nav.locator('[aria-current=page]').count(),1);
   }});
   from=to;
  }
  const skills=page.getByTestId('skills-workbench'),search=page.getByRole('textbox',{name:'查找任务或工具'}),clear=page.getByRole('button',{name:'清除搜索'});
  await captureTransition(page,{from,to:'app.skills',button:'打开科学资源与技能',action:async()=>{
   await dialog.getByRole('button',{name:'打开科学资源与技能'}).click();
   await skills.locator('.skill-function-group>summary').first().waitFor();
  }});
  await captureTransition(page,{from:'app.skills',to:'app.skills.searchEmpty',button:'查找任务或工具',action:async()=>{
   await search.fill('no-such-tool-fixture');await clear.waitFor();
  }});
  await captureTransition(page,{from:'app.skills.searchEmpty',to:'app.skills',button:'清除搜索',action:async()=>{
   await clear.click();await skills.locator('.skill-function-group>summary').first().waitFor();
  }});
  await captureTransition(page,{from:'app.skills',to:'app.skillSharing',button:'管理资源与公开内容共享',action:async()=>{
   await skills.locator('.skill-config>summary').click();await skills.getByRole('combobox',{name:'共享给服务商'}).waitFor();
  }});
 });
 await check('experience-settings-github-first-update-access',async page=>{
  await page.evaluate(()=>{
   const original=window.studio.invoke;
   const access={nju:true,github:false};
   const state={phase:'idle',currentVersion:'1.2.3',sequence:1};
   window.__test.updateWrites=[];
   window.studio.invoke=async(method,data)=>{
    if(method==='updates.status'||method==='updates.check')return state;
    if(method==='updates.accessStatus')return {...access};
    if(method==='updates.setAccess'){
     window.__test.updateWrites.push(data);
     access[data.source]=data.token!==null;
     return {...access};
    }
    return original(method,data);
   };
   return window.renderTest('App');
  });
  await page.getByRole('button',{name:'软件更新',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await captureState(page,'app.updates','软件更新窗口的发布信息与检查入口');
  await dialog.getByText('私有仓库访问',{exact:true}).click();
  const source=dialog.getByRole('combobox',{name:/发布源/}),token=dialog.getByLabel('只读访问令牌');
  assert.equal(await source.inputValue(),'github');
  await captureState(page,'app.updateAccess','当前为 GitHub 发布源，令牌输入为空');
  await token.fill('unsaved-github-fixture');
  await source.selectOption('nju');
  assert.equal(await token.inputValue(),'');
  await dialog.getByRole('button',{name:'移除令牌'}).waitFor();
  await token.fill('nju-fixture');
  await dialog.getByRole('button',{name:'保存并检查'}).click();
  await source.selectOption('github');
  assert.equal(await token.inputValue(),'');
  assert.equal(await dialog.getByRole('button',{name:'移除令牌'}).count(),0);
  assert.deepEqual(await page.evaluate(()=>window.__test.updateWrites),[{source:'nju',token:'nju-fixture'}]);
 });
 await check('experience-settings-app-update-and-installer-fallback',async page=>{
  await page.evaluate(()=>{
   const original=window.studio.invoke;
   const current={phase:'idle',currentVersion:'1.2.3',sequence:1};
   const available={...current,phase:'available',version:'1.2.4',mode:'app',bytes:4194304,fullBytes:4194304,sequence:2};
   window.__test.updateActions=[];
   window.studio.invoke=async(method,data)=>{
    if(method==='updates.status')return current;
    if(method==='updates.accessStatus')return {github:false,nju:false};
    if(method==='updates.check')return available;
    if(method==='updates.run'){
     window.__test.updateActions.push(method);
     return {...available,mode:'delta',reason:'app',bytes:8388608,fullBytes:16777216,sequence:3};
    }
    return original(method,data);
   };
   return window.renderTest('App');
  });
  await page.getByRole('button',{name:'软件更新',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'检查更新',exact:true}).click();
  await dialog.getByText('应用更新包 · 4.0 MiB',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'下载并重启安装',exact:true}).click();
  await dialog.getByText('将使用安装包继续更新。',{exact:true}).waitFor();
  await dialog.getByText('增量下载 · 8.0 MiB',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__test.updateActions),['updates.run']);
 });
 await check('experience-settings-cluster-distinguishes-empty-limit-from-zero',async page=>{
  await page.evaluate(()=>{
   const test=window.__test;
   window.studio.invoke=async(method,data)=>{
    if(method==='ssh.existing')return [];
    if(method==='worker.request'&&data.target==='/api/clusters'){
     if(data.method==='POST')test.savedCluster={...data.data,id:'limit-fixture',version:1};
     return data.method==='POST'?test.savedCluster:test.savedCluster?[test.savedCluster]:[];
    }
    if(method==='worker.request'&&data.target==='/api/cluster/profile')return test.savedCluster;
    throw Error('Unexpected cluster limit fixture request: '+method);
   };
   return window.renderTest('ClusterPage',{worker:true,serviceVersion:'current',settings:{},onError:e=>{throw e;},onRefresh(){}});
  });
  await page.getByRole('button',{name:'显示私有连接字段',exact:true}).click();
  await page.getByTestId('ssh-host').fill('fixture.invalid');
  await page.getByTestId('ssh-username').fill('fixture');
  await page.locator('.settings-advanced>summary').filter({hasText:/^更多/}).click();
  await page.getByRole('button',{name:'提交 Skill',exact:true}).click();
  const limit=page.getByRole('spinbutton',{name:'gpus',exact:true});
  await limit.fill('');
  assert.equal(await limit.inputValue(),'');
  await page.getByRole('button',{name:'保存连接',exact:true}).click();
  await page.getByText('请填写资源上限。 · gpus',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>!!window.__test.savedCluster),false);
  await limit.fill('0');
  await page.getByRole('button',{name:'保存连接',exact:true}).click();
  await page.getByTestId('toast-region').getByText('连接已保存；项目授权未改变。',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__test.savedCluster.limits),{cpus:64,gpus:0,memory_mb:262144});
 });
 await check('third-settings-empty-port-stays-blank-until-valid-save',async page=>{
  await page.evaluate(()=>window.renderTest('App'));
  await page.getByRole('button',{name:'设置',exact:true}).filter({visible:true}).click();
  const dialog=page.getByRole('dialog'),connections=dialog.getByRole('button',{name:'计算连接',exact:true}),port=dialog.getByTestId('worker-port');
  async function openPort(){await connections.click();for(const title of ['默认本地服务与已有集群','作业服务高级配置']){const summary=dialog.locator('summary').filter({hasText:title});if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();}}
  await openPort();await port.fill('');await port.press('Tab');assert.equal(await port.inputValue(),'');
  await dialog.getByRole('button',{name:'外观',exact:true}).click();await openPort();assert.equal(await port.inputValue(),'');
  await dialog.getByRole('button',{name:'外观',exact:true}).click();
  await captureTransition(page,{from:'app.settings.appearance',to:'app.settings.error.port',button:'保存设置',action:async()=>{
   await dialog.getByRole('button',{name:'保存设置',exact:true}).click();await dialog.getByRole('alert').filter({hasText:'作业服务端口须为'}).waitFor();
  }});
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='settings').length),0);
  await dialog.getByRole('alert').filter({hasText:'作业服务端口须为'}).waitFor();assert.equal(await port.getAttribute('aria-invalid'),'true');
  assert.equal(await port.evaluate(el=>el===document.activeElement),true);
  await captureTransition(page,{from:'app.settings.error.port',to:'app.settings.connections',button:'修正字段',action:async()=>{
   await port.fill('19191');await dialog.getByRole('alert').filter({hasText:'作业服务端口须为'}).waitFor({state:'detached'});
  }});
  await dialog.getByRole('button',{name:'保存设置',exact:true}).press('Enter');
  await page.waitForFunction(()=>window.__test.settings.workerPort===19191);
  const toast=page.getByTestId('settings-save-feedback');
  await toast.getByRole('status').filter({hasText:'设置已保存'}).waitFor();
  assert.equal(await toast.getAttribute('data-toast-severity'),'success');
  assert.equal(await dialog.locator('.settings-footer').getByText('设置已保存',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='settings').length),1);
 });
 await check('experience-settings-storage-denied-language-preview-and-cancel',async page=>{
  await page.evaluate(()=>{
   window.__test.workerStatus={status:'disconnected',checkedAt:1};
   Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Fixture: storage disabled','SecurityError');}});
   return window.renderTest('App');
  });
  const settings=page.getByRole('button',{name:'设置',exact:true}).filter({visible:true});
  await settings.click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'语言',exact:true}).click();
  await dialog.locator('#settings-language').selectOption('en');
  await dialog.getByRole('button',{name:'Cancel',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.lang),'en');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  await settings.waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.lang),'zh-CN');
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='settings').length),0);
 });
 await check('experience-settings-idle-edit-and-save-when-preference-writes-fail',async page=>{
  const warnings=[];
  page.on('console',msg=>{if(/NaN/.test(msg.text()))warnings.push(msg.text());});
  await page.evaluate(()=>{
   Storage.prototype.setItem=()=>{throw new DOMException('Fixture: quota exhausted','QuotaExceededError');};
   return window.renderTest('App');
  });
  await page.getByRole('button',{name:'设置',exact:true}).filter({visible:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'计算连接',exact:true}).click();
  const idle=page.getByTestId('terminal-idle-minutes');
  await idle.fill('0');
  await dialog.getByRole('button',{name:'外观',exact:true}).click();
  await captureTransition(page,{from:'app.settings.appearance',to:'app.settings.error.idle',button:'保存设置',action:async()=>{
   await dialog.getByRole('button',{name:'保存设置',exact:true}).click();await dialog.getByRole('alert').filter({hasText:'终端空闲时长须为'}).waitFor();
  }});
  assert.equal(await idle.getAttribute('aria-invalid'),'true');
  assert.equal(await idle.evaluate(el=>el===document.activeElement),true);
  await idle.fill('');
  assert.equal(await idle.inputValue(),'');
  await idle.pressSequentially('30');
  await dialog.getByRole('button',{name:'保存设置',exact:true}).click();
  await page.waitForFunction(()=>window.__test.settings.terminalIdleMinutes===30);
  assert.deepEqual(warnings,[]);
 });
 async function account(page){await page.evaluate(()=>{
  const f=window.__settingsFixture={calls:[],errors:[],saved:{schemaVersion:1,id:'fixture-api',provider:'compatible',credentialStored:true,revision:1,preset:'custom',api:'openai-completions',baseUrl:'https://fixture.invalid/v1',models:[{id:'fixture-model-a'}],defaultModel:'fixture-model-a',name:'Fixture API'}};
  window.studio.invoke=async(method,data)=>{f.calls.push({method,data});if(method==='models.profiles.list')return [f.saved];if(method==='models.profiles.save'){f.saved={...data.profile,revision:f.saved.revision+1,credentialStored:true,defaultModel:data.profile.models[0].id};return f.saved;}if(method==='models.profiles.test')return new Promise((resolve,reject)=>{f.finishTest=()=>{f.saved={...f.saved,modelAccess:'passed'};resolve({status:'passed',model:f.saved.defaultModel});};f.failTest=()=>reject(Error('Synthetic API unavailable'));});throw Error('Unexpected synthetic account action '+method);};
  document.getElementById('root').style.cssText='max-width:820px;margin:24px auto;padding:20px;background:var(--panel);color:var(--text)';
  return window.renderTest('ProviderLogin',{provider:'compatible',embedded:true,onClose(){},onConfigured(){},onError:error=>f.errors.push(String(error))});
 });await page.getByTestId('provider-base-url').waitFor();await page.waitForFunction(()=>document.querySelector('[data-testid=api-model-id-0]')?.value==='fixture-model-a');}
 async function files(page){await page.evaluate(()=>{
  const profile=id=>({id,name:id==='cluster-a'?'Fixture Cluster A':'Fixture Cluster B',version:1,auth_mode:'key',proxy_jump:[],host:'synthetic.invalid',username:'fixture',port:22,identity_file:'',ssh_client:'ssh',scheduler:'slurm',remote_root:'~/runs',read_roots:['~/inputs'],via:[],queue:'fixture',activation:'',environment:{executables:{python:'/synthetic/python'},repositories:{},variables:{}},limits:{cpus:1,gpus:0,memory_mb:1024}});
  const f=window.__settingsFixture={calls:[],errors:[],pending:[],delayBrowse:false,downloadMode:'cancel',file:(text='Synthetic preview A')=>({exists:true,base64:btoa(text),sha256:'a'.repeat(64),size:text.length})};
  window.studio.invoke=async(method,data)=>{f.calls.push({method,data});if(method==='ssh.existing')return [];if(method==='cluster.download'){if(f.downloadMode==='error')throw Error('Synthetic download error');if(f.downloadMode==='pending')return new Promise(resolve=>f.finishDownload=resolve);return f.downloadMode==='cancel'?null:{bytes:9,sha256:'a'.repeat(64)};}if(method==='worker.request'){if(data.target==='/api/clusters')return [profile('cluster-a'),profile('cluster-b')];if(data.target==='/api/cluster-runs')return [];if(data.target==='/api/cluster/profile')return profile(data.data.cluster_id);if(data.target==='/api/cluster/browse')return f.delayBrowse?new Promise((resolve,reject)=>f.pending.push({resolve,reject})):f.file();}throw Error('Unexpected synthetic file action '+method);};
  return window.renderTest('ClusterPage',{worker:true,serviceVersion:'current',project:{id:'project-a'},settings:{language:'zh-CN'},selectedClusterId:'cluster-a',onError:error=>f.errors.push(String(error)),onRefresh(){},onAgent(){},onRun(){},onTerminal(){},onConnectCompute:async()=>{},onAuthenticate(){}});
 });await page.locator('.cluster-selection select').first().selectOption('cluster-a');await page.locator('.settings-advanced>summary').filter({hasText:/^更多/}).click();await page.getByRole('button',{name:'远程文件',exact:true}).click();await page.getByTestId('cluster-files').waitFor();await page.getByRole('button',{name:'浏览 / 预览',exact:true}).waitFor();}
 async function preview(page,name='a.xyz'){await page.getByLabel('相对路径',{exact:true}).fill(name);await page.getByRole('button',{name:'浏览 / 预览',exact:true}).click();await page.getByRole('button',{name:'下载文件',exact:true}).waitFor();}
 const noRuns=async page=>assert.deepEqual(await page.evaluate(()=>window.__settingsFixture.calls.filter(c=>c.method==='task.execute'||c.method==='agent.rpc'||c.method==='worker.request'&&!['/api/clusters','/api/cluster-runs','/api/cluster/profile','/api/cluster/browse'].includes(c.data.target))),[]);
 if(process.env.STUDIO_FSM_CAPTURE==='1')await check('fsm-ops-cluster-file-browse',async page=>{
  await files(page);
  const area=page.getByTestId('cluster-files'),read=area.getByRole('button',{name:'浏览 / 预览'}),relative=area.getByLabel('相对路径');
  await page.evaluate(()=>window.__settingsFixture.delayBrowse=true);
  const edge=(from,to,button,action)=>captureTransition(page,{from,to,button,action});
  const resolve=(value,error=false)=>page.evaluate(({value,error})=>{
   const op=window.__settingsFixture.pending.shift();if(error)op.reject(Error(value));else op.resolve(value);
  },{value,error});
  const wait=()=>page.waitForFunction(()=>window.__settingsFixture.pending.length===1);
  const begin=async()=>{await read.click();await wait();};
  await edge('ops.cluster.files','ops.cluster.filesReading','浏览 / 预览',begin);
  await edge('ops.cluster.filesReading','ops.cluster.filesList','目录回执',async()=>{await resolve({exists:true,entries:[{name:'sample.xyz',size:3}]});await area.getByRole('button',{name:/sample.xyz/}).waitFor();});
  await edge('ops.cluster.filesList','ops.cluster.filesReading','点目录或文件行',async()=>{await area.getByRole('button',{name:/sample.xyz/}).click();await wait();});
  await edge('ops.cluster.filesReading','ops.cluster.filesPreview','文件回执',async()=>{await resolve({exists:true,size:3,base64:'WFla',sha256:'a'.repeat(64)});await area.getByText('XYZ',{exact:true}).waitFor();});
  const download=area.getByRole('button',{name:'下载文件'});
  await page.evaluate(()=>window.__settingsFixture.downloadMode='pending');
  await edge('ops.cluster.filesPreview','ops.cluster.filesDownloading','下载文件',async()=>{await download.click();await area.getByRole('button',{name:'正在准备下载…'}).waitFor();});
  await edge('ops.cluster.filesDownloading','ops.cluster.filesPreview','保存位置取消',async()=>{await page.evaluate(()=>window.__settingsFixture.finishDownload(null));await download.waitFor();});
  await edge('ops.cluster.filesPreview','ops.cluster.files','已授权读取根目录／相对路径',async()=>{await relative.fill('missing');await download.waitFor({state:'detached'});});
  await edge('ops.cluster.files','ops.cluster.filesReading','浏览 / 预览',begin);
  await edge('ops.cluster.filesReading','ops.cluster.filesMissing','目录尚不存在',async()=>{await resolve({exists:false});await area.getByRole('heading',{name:'目录尚不存在'}).waitFor();});
  await relative.fill('unavailable');await begin();
  await edge('ops.cluster.filesReading','ops.cluster.filesError','读取错误',async()=>{await resolve('Fixture read unavailable',true);await area.getByRole('alert').waitFor();});
  await relative.fill('old');await begin();
  await edge('ops.cluster.filesReading','ops.cluster.filesStale','路径或连接变化',async()=>{await relative.fill('new');await area.getByTestId('cluster-files-stale').waitFor();});
  await resolve({exists:false});await noRuns(page);
 });

 await check('experience-settings-api-save-and-verify',async page=>{
  await account(page);await page.getByTestId('test-api-provider').click();await page.waitForFunction(()=>typeof window.__settingsFixture.finishTest==='function');assert.equal(await page.getByTestId('api-model-id-0').isDisabled(),true);assert.equal(await page.getByRole('button',{name:'保存服务商配置',exact:true}).isDisabled(),true);await snapshot(page,'api-validation-pending');
  await page.evaluate(()=>window.__settingsFixture.finishTest());await page.getByText('测试调用成功 · fixture-model-a',{exact:true}).waitFor();await page.getByTestId('api-model-id-0').fill('fixture-model-b');assert.equal(await page.getByText('测试调用成功 · fixture-model-a',{exact:true}).count(),0);assert.equal(await page.getByTestId('test-api-provider').isDisabled(),true);await page.getByRole('button',{name:'保存服务商配置',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[data-testid=test-api-provider]').disabled);await page.getByTestId('test-api-provider').click();await page.evaluate(()=>window.__settingsFixture.finishTest());await page.getByText('测试调用成功 · fixture-model-b',{exact:true}).waitFor();await snapshot(page,'api-current-configuration-verified');assert.deepEqual(await page.evaluate(()=>window.__settingsFixture.errors),[]);
 });
 await check('experience-settings-api-error-and-retry',async page=>{
  await account(page);
  await captureTransition(page,{from:'app.modelEdit',to:'app.modelTest',button:'验证 API 连接',action:async()=>{await page.getByTestId('test-api-provider').click();await page.waitForFunction(()=>typeof window.__settingsFixture.failTest==='function');}});
  await page.evaluate(()=>window.__settingsFixture.failTest());await page.getByText('Synthetic API unavailable',{exact:true}).waitFor();assert.equal(await page.getByTestId('test-api-provider').isEnabled(),true);await page.getByTestId('test-api-provider').click();await page.evaluate(()=>window.__settingsFixture.finishTest());await page.getByText('测试调用成功 · fixture-model-a',{exact:true}).waitFor();
 });
 await check('experience-settings-file-preview-follows-selection',async page=>{
  await files(page);await preview(page);await page.getByLabel('相对路径',{exact:true}).fill('b.xyz');assert.equal(await page.getByRole('button',{name:'下载文件',exact:true}).count(),0);assert.equal(await page.getByText('Synthetic preview A',{exact:true}).count(),0);await preview(page);await page.getByLabel('已授权读取根目录',{exact:true}).selectOption('1');assert.equal(await page.getByLabel('相对路径',{exact:true}).inputValue(),'');assert.equal(await page.getByRole('button',{name:'下载文件',exact:true}).count(),0);
  await page.evaluate(()=>window.__settingsFixture.delayBrowse=true);await page.getByLabel('相对路径',{exact:true}).fill('slow.xyz');await page.getByRole('button',{name:'浏览 / 预览',exact:true}).click();await page.waitForFunction(()=>window.__settingsFixture.pending.length===1);await page.getByLabel('相对路径',{exact:true}).fill('current.xyz');await page.getByRole('button',{name:'浏览 / 预览',exact:true}).click();await page.waitForFunction(()=>window.__settingsFixture.pending.length===2);await page.evaluate(()=>{const f=window.__settingsFixture;f.pending[1].resolve(f.file('Current selected file'));});await page.getByText('Current selected file',{exact:true}).waitFor();await page.evaluate(()=>{const f=window.__settingsFixture;f.pending[0].resolve(f.file('Obsolete file'));});assert.equal(await page.getByText('Obsolete file',{exact:true}).count(),0);await snapshot(page,'remote-current-file');await page.locator('.cluster-selection select').first().selectOption('cluster-b');await page.waitForFunction(()=>document.querySelector('.cluster-selection select')?.value==='cluster-b');assert.equal(await page.getByRole('button',{name:'下载文件',exact:true}).count(),0);await noRuns(page);
 });
 await check('experience-settings-file-download-cancel-error-success',async page=>{
  await files(page);await preview(page);await page.getByRole('button',{name:'下载文件',exact:true}).click();await page.waitForFunction(()=>window.__settingsFixture.calls.some(c=>c.method==='cluster.download'));assert.equal(await page.getByText('文件已下载并通过 SHA256 核对',{exact:true}).count(),0);
  await page.evaluate(()=>window.__settingsFixture.downloadMode='error');await page.getByRole('button',{name:'下载文件',exact:true}).click();await page.getByRole('alert').getByText('Synthetic download error',{exact:true}).waitFor();await page.evaluate(()=>window.__settingsFixture.downloadMode='pending');await page.getByRole('button',{name:'下载文件',exact:true}).click();await page.waitForFunction(()=>typeof window.__settingsFixture.finishDownload==='function');assert.equal(await page.getByRole('button',{name:'正在准备下载…',exact:true}).isDisabled(),true);await snapshot(page,'remote-download-pending');await page.evaluate(()=>window.__settingsFixture.finishDownload({bytes:9,sha256:'a'.repeat(64)}));await page.getByTestId('toast-region').getByText('文件已下载并通过 SHA256 核对',{exact:true}).waitFor();const downloads=await page.evaluate(()=>window.__settingsFixture.calls.filter(c=>c.method==='cluster.download').map(c=>c.data));assert.equal(downloads.length,3);assert(downloads.every(data=>data.cluster_id==='cluster-a'&&data.relative==='a.xyz'&&data.expected_sha256==='a'.repeat(64)));await noRuns(page);
 });
}
