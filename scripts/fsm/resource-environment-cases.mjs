import assert from 'node:assert/strict';
import {packageRecord,configurationRecord} from '../../tests/helpers/tool-packages-components.mjs';
import {captureState,captureTransition} from './capture.mjs';

export async function environmentScenarios(check) {
  await check('fsm-ops-base-workspace-save',async page=>{
    await page.evaluate(()=>{
      const old=window.studio.invoke,profile={id:'fixture-base',version:1,kind:'ssh',name:'工作区示例',host:'fixture.invalid',username:'demo',port:22,ssh_client:'ssh.exe',mode:'interactive'};
      const activeResource={kind:'ssh-connection',status:'selected',connectionId:'fixture',profileId:profile.id,profileVersion:1,authentication:'verified',workflowReady:true};
      window.studio.invoke=async(method,data)=>{
        if(method==='compute.profiles.list')return {profiles:[profile],defaults:{ssh_client:'ssh.exe'}};
        if(method==='compute.workspace.setup'){
          if(data.action==='inspect')return {status:'unconfigured',suggested:{name:'示例草稿',directory:'fixture'}};
          await new Promise(resolve=>window.__test.finishBase=resolve);
          return {status:'ready',workspace:{id:'workspace-'+data.directory,name:data.name,root:'/fixture/worker/inputs',directories:[],asset_mode:'copy'}};
        }
        return old(method,data);
      };
      return window.renderTest('ComputeConnectionChooser',{initialEdit:{profileId:profile.id,profileVersion:1,nonce:'demo'},activeResource,onLocal(){},onSsh(){},onClose(){}});
    });
    const toggle=page.getByTestId('compute-base-workspace-advanced').locator('summary'),name=page.getByLabel('基础工作区名称');
    const edge=(from,to,button,action)=>captureTransition(page,{from,to,button,action});
    await edge('ops.chooser.sshEditor','ops.chooser.base','高级：基础工作区',async()=>{await toggle.click();await name.waitFor();});
    await edge('ops.chooser.base','ops.chooser.base','工作区名称／目录名',async()=>{await name.fill('工作区审核示例');await page.getByLabel('基础工作区目录名').fill('sample');});
    await edge('ops.chooser.base','ops.chooser.basePending','设为基础工作区',async()=>{await page.getByRole('button',{name:'设为基础工作区'}).click();await page.waitForFunction(()=>!!window.__test.finishBase);});
    await edge('ops.chooser.basePending','ops.chooser.base','设置完成／错误',async()=>{await page.evaluate(()=>window.__test.finishBase());await page.getByTestId('base-workspace-ready').waitFor();});
    await edge('ops.chooser.base','ops.chooser.sshEditor','折叠',async()=>{await toggle.click();await name.waitFor({state:'hidden'});});
  });
  await check('fsm-ops-env-json-validation',async page=>{
    await page.evaluate(()=>{
      const old=window.studio.invoke;localStorage.setItem('studio.section','environments');localStorage.setItem('studio.agent','false');
      window.studio.invoke=async(method,data)=>{
        if(method==='worker.request'&&data.target==='/api/environments'&&data.method==='POST'){
          await new Promise(resolve=>window.__test.finishEnvSave=resolve);return {id:'fixture-env'};
        }
        return old(method,data);
      };
      return window.renderTest('App');
    });
    const advanced=page.locator('summary').filter({hasText:'手动登记与诊断'}),edge=(from,to,button,action)=>captureTransition(page,{from,to,button,action});
    await advanced.click();
    const editor=page.getByRole('dialog',{name:'注册独立科学环境'}),input=editor.getByRole('textbox'),save=editor.getByRole('button',{name:'保存环境'});
    await edge('ops.environments.advanced','ops.environments.json','高级 JSON 配置',async()=>{await page.getByRole('button',{name:'高级 JSON 配置'}).click();await input.waitFor();});
    const value=await input.inputValue();
    await edge('ops.environments.json','ops.environments.json','编辑 JSON',async()=>{await input.fill('{');await save.click();await editor.getByText('JSON 语法有误。').waitFor();});
    await input.fill(value);
    await edge('ops.environments.json','ops.environments.jsonPending','保存环境',async()=>{await save.click();await page.waitForFunction(()=>!!window.__test.finishEnvSave);});
    await edge('ops.environments.jsonPending','ops.environments','同代次保存返回',async()=>{await page.evaluate(()=>window.__test.finishEnvSave());await editor.waitFor({state:'detached'});});
  });
  await check('fsm-ops-environment-discovery-and-form',async page=>{
    await page.evaluate(async()=>{
      const f=window.__test,env={id:'fixture-env',name:'示例解释器',executables:{python:'/fixture/python'},repositories:{},variables:{}};
      const gates=window.__envGates={},gate=name=>new Promise(resolve=>gates[name]=resolve);
      const previous=window.studio.invoke;
      window.studio.invoke=async(method,data)=>{
        if(method==='compute.setup'){await gate('scan');return {};}
        if(method!=='worker.request')return previous(method,data);
        if(data.target==='/api/compute/readiness')return {environments:[],clusters:[]};
        if(data.target==='/api/environments/drafts')return [];
        if(data.target==='/api/runtime-guide'){await gate('read');return {status:'not_run',environment_id:env.id,engine:data.data.engine};}
        if(data.target==='/api/probe'){await gate('probe');return {status:'blocked',reason:'Synthetic unavailable device'};}
        if(data.target==='/api/environments'){await gate('save');return {};}
        throw Error('Unexpected environment route');
      };
      f.showEnv=worker=>window.renderTest('ComputeEnvironments',{worker,workerGeneration:1,environments:[env],onRefresh(){},onConnect(){},onManual(){},onAgent(){},onCluster(){},onError:e=>{throw e;}});
      await f.showEnv(false);
    });
    const panel=page.getByTestId('compute-environments'),button=name=>panel.getByRole('button',{name,exact:true});
    const edge=(from,to,label,action)=>captureTransition(page,{from:'ops.environments'+from,to:'ops.environments'+to,button:label,action});
    const wait=name=>page.waitForFunction(name=>typeof window.__envGates[name]==='function',name);
    const finish=name=>page.evaluate(name=>{window.__envGates[name]();delete window.__envGates[name];},name);
    await button('连接作业服务').waitFor();await captureState(page,'ops.environments.offline','环境页尚未连接作业服务');
    await page.evaluate(()=>window.__test.showEnv(true));await wait('read');
    await edge('.receipts','','读取完成',async()=>{await finish('read');await panel.locator('[data-check=not_run]').waitFor();});
    await edge('','.scanning','重新发现并登记',async()=>{await panel.getByTestId('discover-compute').click();await wait('scan');});
    await edge('.scanning','','扫描结束',async()=>{await finish('scan');await button('重新发现并登记').waitFor();});
    await edge('','.probe','检查依赖与 GPU',async()=>{await button('检查依赖与 GPU').click();await wait('probe');await panel.locator('[data-check=checking]').waitFor();});
    await edge('.probe','','检查回执',async()=>{await finish('probe');await panel.locator('[data-check=blocked]').waitFor();});
    await edge('','.details','检查详情／路径与版本详情',async()=>{await panel.locator('summary').filter({hasText:'检查详情'}).click();await panel.getByText(/Synthetic unavailable device/).waitFor();});
    await edge('.details','','折叠详情',()=>panel.locator('summary').filter({hasText:'检查详情'}).click());
    await edge('','.advanced','手动登记与诊断',async()=>{await panel.locator('summary').filter({hasText:'手动登记与诊断'}).click();await button('手动登记已有环境').waitFor();});
    await edge('.advanced','.editor','手动登记已有环境',async()=>{await button('手动登记已有环境').click();await panel.getByTestId('environment-setup-form').waitFor();});
    const form=panel.getByTestId('environment-setup-form');
    await edge('.editor','.editor','名称／Python',async()=>{await form.getByLabel('环境名称').fill('示例环境草稿');await form.getByLabel('Python',{exact:true}).fill('/fixture/env/bin/python');});
    await edge('.editor','.saving','保存环境',async()=>{await button('保存环境').click();await wait('save');});
    await edge('.saving','','保存成功',async()=>{await finish('save');await form.waitFor({state:'detached'});});
  });

  await check('fsm-ops-wsl-guide-plan-and-receipt',async page=>{
    await page.evaluate(()=>{
      const gates=window.__envGates={},gate=name=>new Promise(resolve=>gates[name]=resolve);
      const raw={planId:'fixture-plan',scope:'task',ownerName:'示例流程',phase:'review',status:'review',intent:'existing',distributions:['Fixture WSL'],target:{distribution:'Fixture WSL',root:'/fixture/service',port:8877},connection:'disconnected'};
      let reads=0,connection={...raw};
      window.studio.invoke=async(method,data)=>{
        if(method==='compute.connection.plan'){
          await gate('read');
          if(++reads===1)throw Error('Fixture WSL temporarily unavailable');
          if(reads===2)return {...raw,needsLegacyPort:true,locked:true,target:{...raw.target,port:null}};
          return raw;
        }
        if(method==='compute.connection.connect'){connection={...raw,phase:'checking_existing',status:'connecting',connection:'checking'};await gate('connect');return connection={...raw,status:'connected',phase:'finished',connection:'connected',serviceVersion:'current'};}
        if(method==='compute.connection.status')return connection;
        if(method==='compute.connection.cancel')return {};
        throw Error('Unexpected connection IPC '+method);
      };
      return window.renderTest('ComputeConnectionGuide',{taskId:'fixture-task',onClose:()=>window.testRoot.render(null)});
    });
    const panel=page.getByTestId('compute-connection-guide'),button=name=>panel.getByRole('button',{name,exact:true});
    const edge=(from,to,label,action)=>captureTransition(page,{from:'ops.wsl'+from,to:'ops.wsl'+to,button:label,action});
    const wait=name=>page.waitForFunction(name=>typeof window.__envGates[name]==='function',name);
    const finish=name=>page.evaluate(name=>{window.__envGates[name]();delete window.__envGates[name];},name);
    await wait('read');
    await edge('.loading','.error','计划不可用',async()=>{await finish('read');await panel.getByRole('alert').waitFor();});
    await edge('.error','.loading','重新读取',async()=>{await button('重新读取').click();await wait('read');});
    await edge('.loading','.legacyPort','历史服务端口缺失',async()=>{await finish('read');await panel.getByLabel('核对原服务端口').waitFor();});
    await edge('.legacyPort','.legacyPort','核对原服务端口',()=>panel.getByLabel('核对原服务端口').fill('8877'));
    await edge('.legacyPort','.loading','核对端口并更新摘要',async()=>{await button('核对端口并更新摘要').click();await wait('read');});
    await edge('.loading','','计划审核可用',async()=>{await finish('read');await panel.getByRole('region',{name:'连接摘要'}).waitFor();});
    const advanced=panel.locator('summary').filter({hasText:'原服务目录与端口'});
    await edge('','.advanced','高级：原服务目录与端口',async()=>{await advanced.click();await panel.getByLabel('作业服务目录').waitFor();});
    await edge('.advanced','','折叠',()=>advanced.click());
    await edge('','.connecting','确认并连接',async()=>{await button('确认并连接').click();await wait('connect');});
    await edge('.connecting','.connected','连接成功',async()=>{await finish('connect');await button('完成').waitFor();});
  });

  await check('fsm-ops-package-selection-and-review',async page=>{
    const record=packageRecord(),configuration=configurationRecord(record);
    await page.evaluate(async({record,configuration})=>{
      const Panel=(await import('/frontend/features/tools/ToolPackagesPanel.tsx')).default;
      let registered=false;const f=window.__test;
      window.studio.invoke=async(method,data)=>{
        if(method==='tools.packages.list')return registered?[{...record,name:record.manifest.name}]:[];
        if(method==='tools.configurations.list')return [];
        if(method==='tools.configurations.context')return {provider:'codex',providers:[],hasConversation:true,owner_key:'fixture-chat'};
        if(method==='tools.packages.choose')return {package_root:record.package_root};
        if(method==='tools.packages.inspect')return record;
        if(method==='tools.packages.register'){registered=true;return record;}
        if(method==='worker.request'&&data.target==='/api/projects')return [{id:'project-A',name:'示例工程',policy:{engines:['installation.check'],gpus:[0],max_seconds:30,max_concurrent:1,input_roots:['/fixture/input'],environments:['environment-A']}}];
        if(method==='worker.request'&&data.target==='/api/environments')return [{id:'environment-A',name:'示例 CPU 环境',executables:{python:'/fixture/python'}}];
        if(method==='tools.configurations.plan'){if('project_id' in data)throw Error('Unexpected separate project selection');return configuration;}
        if(method==='tools.configurations.read')return {...configuration,status:'planned',guidance_resources:[],reason:'尚未执行安装及测试。'};
        throw Error('Unexpected package operation: '+method);
      };
      window.renderWithProviders(window.React.createElement(Panel,{provider:'codex',onSelect(){}}));
    },{record,configuration});
    const panel=page.getByTestId('tool-packages-panel'),button=name=>panel.getByRole('button',{name,exact:true});
    const edge=(from,to,label,action)=>captureTransition(page,{from,to,button:label,action});
    await edge('app.packages','app.pkgInspect','选择并检查工具包',async()=>{await panel.getByTestId('tool-package-choose').click();await button('登记此工具包').waitFor();});
    await edge('app.pkgInspect','app.packages','登记此工具包 / 更新为此版本 / 仅更新包位置',async()=>{await button('登记此工具包').click();await panel.getByTestId('tool-package-record').waitFor();});
    await edge('app.packages','app.pkgTarget','配置此版本',async()=>{await panel.getByTestId('tool-configuration-start').click();await panel.getByTestId('tool-configuration-target').waitFor();});
    await panel.getByLabel('工具配置环境').selectOption('environment-A');assert.equal(await panel.getByLabel('工具配置项目').count(),0);
    await edge('app.pkgTarget','app.pkgPlan','生成配置计划',async()=>{await panel.getByTestId('tool-configuration-plan').click();await panel.getByTestId('tool-configuration-result').waitFor();});
    await edge('app.pkgPlan','app.pkgSkill','生成执行技能并封存前置指导 / 查看执行技能与指导范围',async()=>{await button('查看执行技能与指导范围').click();await panel.getByTestId('tool-execution-skill').waitFor();});
    assert.equal(await panel.getByTestId('tool-execution-bind').isDisabled(),true);
  });

  await check('fsm-ops-collected-file-preview',async page=>{
    await page.evaluate(()=>{
      const f=window.__test,gates=window.__envGates={},gate=name=>new Promise(resolve=>gates[name]=resolve);
      f.responses={
        '/api/cluster/collect':async()=>{await gate('collect');return {files:[{id:'fixture',name:'sample.txt',size:3,sha256:'a'.repeat(64)}],manifest:{transfer_status:'passed'}};},
        '/api/cluster/result':async()=>{await gate('result');return {name:'sample.txt',text:'XYZ'};}
      };
      return window.renderTest('ClusterResults',{run:{id:'fixture',status:'succeeded'},onError:e=>{throw e;}});
    });
    const area=page.getByTestId('cluster-results'),collect=area.getByTestId('collect-cluster-results'),file=area.getByRole('button',{name:/sample.txt/});
    const edge=(from,to,button,action)=>captureTransition(page,{from:'ops.clusterRun.'+from,to:'ops.clusterRun.'+to,button,action});
    const wait=name=>page.waitForFunction(name=>typeof window.__envGates[name]==='function',name);
    const finish=name=>page.evaluate(name=>window.__envGates[name](),name);
    await edge('results','collecting','回收结果',async()=>{await collect.click();await wait('collect');});
    await edge('collecting','results','回收成功',async()=>{await finish('collect');await file.waitFor();});
    await edge('results','resultReading','点结果文件',async()=>{await file.click();await wait('result');});
    await edge('resultReading','resultPreview','读取完成',async()=>{await finish('result');await area.getByText('XYZ',{exact:true}).waitFor();});
    await edge('resultPreview','results','折叠预览',async()=>{await area.locator('summary').filter({hasText:'sample.txt'}).click();await area.getByText('XYZ',{exact:true}).waitFor({state:'hidden'});});
  });
}
