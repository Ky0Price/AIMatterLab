import assert from 'node:assert/strict';
import {exerciseFault} from './fault-condition.mjs';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {captureState,captureTransition,registerNativeCapture} from './capture.mjs';
import {tools} from '../../frontend/features/workflows/workflow-catalog.mjs';

const destinations=[
  ['工作区','home','app.home'],['工具与资源','tools','app.tools'],['第三方工具包','extensions','app.packages'],
  ['工具关系图','relations','app.relations'],['运行记录','runs','app.runs'],['Bias 实验室','bias','work.bias'],
  ['模型与训练','training','work.training'],['数据资产','assets','work.assets'],['计算资源','compute-resources','ops.resources'],
  ['计算环境','environments','ops.environments'],['部署与执行','deployment','work.deploy_index'],['SSH 集群','ssh','ops.cluster'],['技能库','skills','app.skills'],
];
const go = async (p,from,to,button,control,ready,description) => captureTransition(p,{from,to,button,description,
  action: async()=>{ await control.click(); await ready(); }});
const section = (p,id)=>p.waitForFunction(id=>localStorage.getItem('studio.section')===id && !document.querySelector('.command-list') && document.querySelector('.workspace-content')?.innerText.trim().length>0,id);
async function shell(p) {
  await p.emulateMedia({reducedMotion:'reduce'});
  await p.evaluate(()=>{localStorage.setItem('studio.section','home');return window.renderTest('App');});
  await p.locator('.home-page').waitFor();
}
async function openCommands(p) {
  const dialog=p.getByRole('dialog',{name:'搜索与命令'});
  await go(p,'app.shell','app.commands','搜索与命令',p.getByRole('button',{name:'搜索与命令',exact:true}).filter({visible:true}),()=>dialog.waitFor(),'点击导航中的搜索入口，确认命令弹窗可见。');
  return dialog;
}

export async function shellFsmCases({check,out}){
  await check('fault-app-render-boundary-retry',async page=>{
    await page.evaluate(async()=>{
      const {default:Boundary}=await import('/frontend/ui/ViewBoundary.tsx');
      const react=window.React;const f=window.__test;
      function Child(){if(f.failView)throw Error('Synthetic component rendering failure');return react.createElement('div',{'data-testid':'recovered-content'},'Original task');}
      f.renderSubject=()=>window.renderWithProviders(react.createElement(Boundary,null,react.createElement(Child)));f.renderSubject();
    });
    const content=page.getByTestId('recovered-content');await content.waitFor();
    await exerciseFault(page,'c-90408857ca56507759',async()=>{await page.evaluate(()=>{window.__test.failView=true;window.__test.renderSubject();});await page.getByTestId('view-error').waitFor();});
    await exerciseFault(page,'c-0828031bd35669c32c',async()=>{await page.evaluate(()=>window.__test.failView=false);await page.getByRole('button',{name:'重试当前页面',exact:true}).click();await content.waitFor();assert.equal(await page.getByTestId('view-error').count(),0);});
  });
  for(const online of [false,true])await check('fsm-shell-rail-connect-compute-'+(online?'online':'offline'),async(p,{application})=>{
    const nativeWindow=application&&p.viewportSize()===null&&await application.browserWindow(p);
    if(nativeWindow){
      await nativeWindow.evaluate(window=>window.setContentSize(1000,840));
    }else await p.setViewportSize({width:1000,height:840});
    if(application){
      // Capture the current renderer frame. Hidden Electron can return a previous
      // compositor frame from webContents.capturePage during the dialog transition.
      registerNativeCapture(p,()=>p.screenshot({type:'jpeg',quality:73,animations:'disabled'}));
    }
    await p.waitForFunction(()=>innerWidth===1000);
    await p.evaluate(online=>{
      const invoke=window.studio.invoke;
      window.studio.invoke=async(method,data)=>{
        if(method==='worker.status'||method==='worker.restore')return online
          ?{status:'connected',sourceId:'a'.repeat(64),serviceVersion:'current',checkedAt:1}
          :{status:'disconnected',checkedAt:1};
        if(method==='compute.profiles.list'){
          window.__test.calls.push({method,data});
          return {profiles:[
            {id:'fixture-ssh',version:2,kind:'ssh',name:'Fixture cluster',host:'fixture.invalid',username:'fixture',port:22,ssh_client:'ssh.exe',mode:'interactive'},
            {id:'fixture-wsl',version:2,kind:'wsl',name:'Fixture local',distribution:'Ubuntu',root:'/fixture/local',port:8767,intent:'standard'}
          ],defaults:{ssh_client:'ssh.exe'}};
        }
        return invoke(method,data);
      };
    },online);
    await shell(p);
    const home=p.locator('.home-page'),entry=p.getByTestId('rail-connect-compute');
    await home.getByTestId(online?'home-environments':'unified-compute-entry').waitFor();
    assert.equal(await entry.isVisible(),online);
    if(online)await exerciseFault(p,'c-b8edac2d4ff01171cc',async()=>{
      const before=await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.request'&&c.data.target==='/api/runs').length);
      await p.getByRole('button',{name:'刷新',exact:true}).filter({visible:true}).click();
      await p.waitForFunction(count=>window.__test.calls.filter(c=>c.method==='worker.request'&&c.data.target==='/api/runs').length>count,before);
      await p.getByTestId('manual-refresh-feedback').filter({hasText:'记录已刷新'}).waitFor();
    });
    await p.getByTestId('navigate-tools').click();
    await p.getByTestId('tool-directory-resources').waitFor();
    assert.equal(await p.getByRole('button',{name:'连接计算资源',exact:true}).count(),1);
    await p.getByTestId('workspace-modebar').getByRole('button',{name:'工作区',exact:true}).click();
    const chooser=p.getByTestId('compute-resource-manager');
    const before=await p.evaluate(()=>window.__test.calls.length);
    await go(p,'app.shell.compact','ops.chooser','连接计算资源',entry,async()=>{
      const profiles=chooser.getByTestId('saved-compute-profile');
      await profiles.first().waitFor();
      assert.deepEqual(await profiles.evaluateAll(rows=>rows.map(row=>row.dataset.profileId).sort()),['fixture-ssh','fixture-wsl']);
    },'窄版主导航一次点击打开通用列表，当前工作区不换页。');
    await p.keyboard.press('Escape');
    await chooser.waitFor({state:'hidden'});
    await p.waitForFunction(()=>document.activeElement?.getAttribute('data-testid')==='rail-connect-compute');
    assert.equal(await p.evaluate(()=>localStorage.getItem('studio.section')),'tools');
    const calls=await p.evaluate(start=>window.__test.calls.slice(start).filter(call=>/^(compute\.|worker\.connect|task\.execute|terminal\.)/.test(call.method)),before);
    assert.deepEqual(calls.map(call=>call.method),['compute.profiles.list']);
    await p.getByTestId('navigate-compute-resources').click();
    await p.getByTestId('compute-resource-console').getByRole('button',{name:'添加或配置连接',exact:true}).waitFor();
    assert.equal(await entry.isVisible(),false);
  });
  await check('fsm-shell-home-first-submission-entries',async p=>{
    await p.setViewportSize({width:640,height:860});
    await p.evaluate(()=>{
      const invoke=window.studio.invoke;
      window.studio.invoke=async(method,data)=>{
        if(method==='compute.profiles.list'){
          window.__test.calls.push({method,data});
          return {profiles:[
            {id:'fixture-ssh',version:2,kind:'ssh',name:'Fixture cluster',host:'fixture.invalid',username:'fixture',port:22,ssh_client:'C:/Windows/System32/OpenSSH/ssh.exe',mode:'interactive'},
            {id:'fixture-local',version:2,kind:'wsl',name:'Fixture local',distribution:'Ubuntu',root:'/fixture/local',port:8767,intent:'standard'}
          ],defaults:{ssh_client:'C:/Windows/System32/OpenSSH/ssh.exe'}};
        }
        if(method==='conversation.select'&&data?.new){
          window.__test.calls.push({method,data});
          return new Promise(resolve=>window.__test.finishHomeSelection=()=>resolve({fresh:true}));
        }
        if(method==='agent.connect'&&data?.provider==='codex'){
          window.__test.calls.push({method,data});
          return new Promise(resolve=>window.__test.finishHomeModelConnection=()=>resolve({loginRequired:true,provider:'codex'}));
        }
        return invoke(method,data);
      };
    });
    await shell(p);
    const home=p.locator('.home-page'),chooser=p.getByTestId('compute-resource-manager');
    assert(await home.evaluate(node=>node.scrollWidth<=node.clientWidth),'narrow home action groups must fit');
    async function entry(id){
      const button=home.getByTestId(id);
      assert.equal(await button.count(),1,id);await button.waitFor();return button;
    }
    async function escape(){
      await p.keyboard.press('Escape');await chooser.waitFor({state:'hidden'});
    }
    await go(p,'app.home','ops.chooser.sshOnly','连接集群',await entry('home-connect-ssh'),async()=>{
      const saved=chooser.getByTestId('saved-compute-profile');await saved.waitFor();
      assert.deepEqual(await saved.evaluateAll(rows=>rows.map(row=>row.dataset.profileId)),['fixture-ssh']);
      assert.equal(await chooser.getByTestId('compute-choice-local').count(),0);
    },'首页一次点击打开 SSH 档案，只读取列表。');
    await escape();
    await go(p,'app.home','ops.chooser.sshEditor','添加 SSH 集群',await entry('home-configure-ssh'),async()=>{
      const host=chooser.getByTestId('compute-profile-host');await host.waitFor();
      assert.equal(await host.inputValue(),'');
      assert.equal(await chooser.getByTestId('compute-profile-username').inputValue(),'');
    },'首页一次点击直达未保存的 SSH 表单。');
    await escape();
    const account=p.getByTestId('account-center');
    await go(p,'app.home','app.account','账号与 API',await entry('open-accounts'),()=>account.waitFor(),'直接打开服务商账号配置。');
    await p.keyboard.press('Escape');await account.waitFor({state:'hidden'});
    await go(p,'app.home','app.projNew','新建计算项目',await entry('home-new-project'),
      ()=>p.getByTestId('project-authorization').waitFor(),'服务在线时，直接打开独立计算项目的授权表单。');
    await p.keyboard.press('Escape');await p.getByTestId('project-management').waitFor();
    await p.keyboard.press('Escape');await p.getByTestId('project-management').waitFor({state:'hidden'});
    await go(p,'app.home','ops.environments','计算环境',await entry('home-environments'),
      ()=>p.getByTestId('compute-environments').waitFor(),'直接打开已登记的计算环境。');
    await p.getByTestId('navigate-home').filter({visible:true}).click();await home.waitFor();
    await go(p,'app.home','chat.select.new','新对话',await entry('new-conversation'),
      ()=>p.waitForFunction(()=>typeof window.__test.finishHomeSelection==='function'),'一次点击开始准备普通会话。');
    await captureTransition(p,{from:'chat.select.new',to:'chat.composer.draft',button:'新选择回执成功',
      description:'原选择回执返回后显示普通会话输入框，没有发出消息。',
      action:async()=>{
        await p.evaluate(()=>window.__test.finishHomeSelection());
        await p.getByRole('textbox',{name:'会话输入框',exact:true}).waitFor();
        assert.equal(await p.getByTestId('agent-planning-mode').isChecked(),false);
      }});
    const modelConnect=p.getByTestId('agent-connect');
    assert.equal(await modelConnect.count(),1);
    await go(p,'chat.provider.disconnected','chat.provider.connecting','连接服务商',modelConnect,
      ()=>p.waitForFunction(()=>typeof window.__test.finishHomeModelConnection==='function'),'点击连接 Codex 后等待当前服务商回执。');
    await captureTransition(p,{from:'chat.provider.connecting',to:'app.account',button:'需要账号登录',
      description:'当前服务商回执明确需要登录，直接打开账号配置。',
      action:async()=>{await p.evaluate(()=>window.__test.finishHomeModelConnection());await account.waitFor();}});
    const calls=await p.evaluate(()=>window.__test.calls);
    assert.equal(calls.filter(c=>c.method==='conversation.select'&&c.data?.new).length,1);
    const unexpected=calls.filter(c=>['compute.profiles.save','compute.connection.connect','worker.connect','task.execute','terminal.start'].includes(c.method)||
      c.method==='worker.request'&&c.data?.method==='POST'&&c.data.target!=='/api/runtime-guide'||c.method==='agent.rpc'&&c.data?.method==='turn/start');
    assert.deepEqual(unexpected.map(c=>[c.method,c.data?.target||c.data?.method]),[],'opening setup destinations only performs reads');
  });
  await check('fsm-shell-project-forms-and-return',async p=>{
    await shell(p);
    await p.evaluate(()=>window.studio.invoke('worker.connect'));
    await p.waitForFunction(()=>window.__test.calls.some(c=>c.data?.target==='/api/projects'));
    const openProjects=()=>p.getByTestId('open-project-selector').click();
    await openProjects();
    const projects=p.getByTestId('project-management');
    const fresh=p.getByRole('dialog',{name:'新建计算项目',exact:true});
    await go(p,'app.projects','app.projNew','新建计算项目',projects.getByTestId('new-project'),()=>fresh.getByTestId('project-authorization').waitFor(),'从项目列表打开新表单。');
    await go(p,'app.projNew','app.projects','取消',fresh.getByRole('button',{name:'取消',exact:true}),()=>projects.waitFor(),'取消新建，回到项目列表。');
    const editor=p.getByRole('dialog',{name:'计算权限设置',exact:true});
    await go(p,'app.projects','app.projEdit','计算权限设置',projects.getByRole('button',{name:'计算权限设置 · Fixture project',exact:true}),()=>editor.getByTestId('project-authorization').waitFor(),'进入已有项目的权限表单。');
    await captureTransition(p,{from:'app.projEdit',to:'app.return',button:'关闭 / Esc',description:'从首页进入的项目编辑器关闭后恢复首页。历史返回点随调用入口而变化。',action:async()=>{await editor.press('Escape');await editor.waitFor({state:'hidden'});await p.locator('.home-page').waitFor();}});
  });
  await check('fsm-shell-command-help-and-image',async p=>{
    await shell(p);
    // The fixture returns the hash and byte count of this real window image.
    // Simulate only the file picker; keep the file in this isolated run.
    await p.exposeFunction('saveReviewScreenshot',async()=>{
      const filename=path.join(out,'workbench-command.png');
      const bytes=await p.screenshot({path:filename});
      const {width,height}=await p.evaluate(()=>({width:innerWidth,height:innerHeight}));
      return {status:'saved',width,height,bytes:bytes.length,path:'workbench-command.png',sha256:createHash('sha256').update(bytes).digest('hex')};
    });
    await p.evaluate(()=>{const invoke=window.studio.invoke;window.studio.invoke=(m,data)=>m==='diagnostics.saveWorkbenchImage'?window.saveReviewScreenshot():invoke(m,data);});
    for(const [name,id,title] of [['键盘快捷键','app.keys','键盘快捷键'],['保存当前工作台图像…','app.image','工作台图像已保存']]){
      const commands=await openCommands(p);
      const target=p.getByRole('dialog',{name:title,exact:true});
      const control=id==='app.image'?commands.getByTestId('save-workbench-image'):commands.getByRole('button',{name:/键盘快捷键/});
      await go(p,'app.commands',id,name,control,()=>target.waitFor(),'从命令面板打开'+title+'。');
      if(id==='app.image')assert((await fs.stat(path.join(out,'workbench-command.png'))).size>0);
      await captureTransition(p,{from:id,to:'app.return',button:'关闭 / Esc',action:async()=>{await target.press('Escape');await target.waitFor({state:'hidden'});await p.locator('.home-page').waitFor();}});
    }
  });
  await check('fsm-shell-missing-object-recovery',async p=>{
    await shell(p);
    const page=p.locator('.workspace-content');
    await exerciseFault(p,'c-6b09a47a0c4ccfb83e',async()=>{
      await p.evaluate(async()=>{window.testRoot.render(null);await new Promise(done=>setTimeout(done,30));localStorage.setItem('studio.section','tool:fixture-missing');return window.renderTest('App');});
      await page.getByText('找不到该页面',{exact:true}).waitFor();
    });
    await go(p,'app.missing','app.home','返回工作台',page.getByRole('button',{name:'返回工作台',exact:true}),()=>p.locator('.home-page').waitFor(),'打开已失效的工具标识，再从空状态返回首页。');
  });
  for(const [label,id,target] of destinations){
    await check('fsm-shell-command-'+id,async p=>{
      await shell(p);
      const dialog=await openCommands(p);
      await dialog.getByRole('textbox').fill(label);
      await go(p,'app.commands',target,label,dialog.getByRole('button',{name:label,exact:true}),()=>section(p,id),'在命令搜索中选择「'+label+'」，验证页面路由与可见工作区。');
    });
  }

  for(const tool of tools){
    const variant='app.tool.'+tool.id;
    await check('fsm-shell-tool-'+tool.id,async p=>{
      await shell(p);
      const navigate=p.getByTestId('navigate-tools').filter({visible:true});
      const directory=p.getByTestId('tools-directory');
      await go(p,'app.shell','app.tools','工具与资源',navigate,()=>directory.waitFor(),'点击主导航，确认工具目录出现。');
      const management=p.getByTestId('tool-directory-resources');
      if(tool.id==='queue') await go(p,'app.tools','app.tools','算力与管理',management.locator('summary'),()=>management.getByTestId('open-tool-queue').waitFor(),'展开算力与管理分组，检查队列工具入口。');
      const details=()=>p.locator('.tool-page').getByRole('heading',{name:tool.name,exact:true}).waitFor();
      await go(p,'app.tools',variant,tool.name,p.getByTestId('open-tool-'+tool.id),details,'从原分组进入「'+tool.name+'」并核对工具标题。');
      const pin=p.getByTestId('pin-tool');
      await go(p,variant,variant,'固定到常用工具',pin,()=>p.waitForFunction(()=>document.querySelector('[data-testid=pin-tool]')?.getAttribute('aria-pressed')==='true'),'置顶当前工具，检查选择状态。');
      await navigate.click();
      await go(p,'app.tools',variant,'已置顶 · '+tool.name,p.getByTestId('directory-pinned-tools').getByTestId('open-tool-'+tool.id),details,'从常用工具打开同一工具。');
      const dialog=await openCommands(p);
      await dialog.getByRole('textbox').fill(tool.name);
      await go(p,'app.commands',variant,tool.name,dialog.getByRole('button',{name:tool.name,exact:true}),async()=>{await dialog.waitFor({state:'detached'});await details();},'通过命令搜索直接定位工具详情。');
      await navigate.click();
      if(await management.getAttribute('open')===null)await management.locator('summary').click();
      await go(p,'app.tools','app.relations','工具关系图',directory.getByRole('button',{name:'工具关系图',exact:true}),()=>p.locator('.relation-tools').waitFor(),'从算力与管理打开工具关系图。');
      await go(p,'app.relations',variant,tool.name,p.locator('.relation-tools button').filter({has:p.getByText(tool.name,{exact:true})}),details,'从关系图进入工具，核对工具身份。');
    });
  }

  await check('fsm-shell-anchors-and-dialogs',async p=>{
    await shell(p);
    const toggle=p.getByTestId('toggle-navigation'),sidebar=p.locator('nav.sidebar');
    await go(p,'app.shell.wide','app.shell.rail','收起导航',toggle,()=>sidebar.waitFor({state:'hidden'}),'点击标题栏左上角的收起导航。');
    await go(p,'app.shell.rail','app.shell.wide','展开导航',toggle,()=>sidebar.waitFor(),'在标题栏相同位置恢复侧栏。');
    const layout=p.locator('.workspace-layout-menu > summary');
    await go(p,'app.shell','app.layout','布局',layout,()=>p.getByTestId('priority-chat').waitFor(),'展开布局菜单。');
    await captureTransition(p,{from:'app.layout',to:'app.shell',button:'Escape',description:'按 Esc，确认菜单关闭且焦点回到布局控件。',action:async()=>{await layout.press('Escape');await p.getByTestId('priority-chat').waitFor({state:'hidden'});assert(await layout.evaluate(el=>el===document.activeElement));}});
    for(const [label,id,name] of [['选择计算项目','app.projects','计算项目'],['账号与 API','app.account','账号与 API'],['设置','app.settings','工作台设置'],['软件更新','app.updates','软件更新']]){
      const dialog=p.getByRole('dialog',{name,exact:true});
      const control=label==='选择计算项目'?p.getByTestId('open-project-selector'):p.getByRole('button',{name:label,exact:true}).filter({visible:true}).first();
      await go(p,'app.shell',id,label,control,()=>dialog.waitFor(),'打开「'+name+'」并识别弹窗标题。');
      await dialog.press('Escape');await dialog.waitFor({state:'hidden'});
    }
    const home=p.locator('.home-page');
    for(const [label,id] of [['按任务开始','app.homeStart'],['记录统计与高级入口','app.homeStats']]){
      const trigger=home.locator('summary').filter({hasText:label});
      await go(p,'app.home',id,label,trigger,()=>p.waitForFunction(label=>[...document.querySelectorAll('.home-page details[open] > summary')].some(e=>e.textContent.includes(label)),label),'展开「'+label+'」，核对内容可见。');
      await go(p,id,'app.home',label,trigger,()=>p.waitForFunction(label=>![...document.querySelectorAll('.home-page details[open] > summary')].some(e=>e.textContent.includes(label)),label),'再次点击原位摘要并核对折叠。');
    }
    await p.setViewportSize({width:640,height:760});await p.locator('.navigation-rail').waitFor();
    await captureState(p,'app.shell.compact','640 像素宽，图标栏中可打开历史会话。');
  });
}
