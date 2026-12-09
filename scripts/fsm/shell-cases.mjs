import assert from 'node:assert/strict';
import {exerciseFault} from './fault-condition.mjs';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {captureState,captureTransition,registerNativeCapture} from './capture.mjs';
import {tools} from '../../frontend/features/workflows/workflow-catalog.mjs';

const destinations=[
  ['工作区','home','app.home'],['第三方工具包','extensions','app.packages'],
  ['工具关系图','relations','app.relations'],['运行记录','runs','app.runs'],['Bias 实验室','bias','work.bias'],
  ['模型与训练','training','work.training'],['数据资产','assets','work.assets'],['计算资源','compute-resources','ops.resources'],
  ['计算环境','environments','ops.environments'],['部署与执行','deployment','work.deploy_index'],['SSH 集群','ssh','ops.cluster'],['技能库','skills','app.skills'],
];
async function go(p,from,to,button,control,ready,description){
  await control.scrollIntoViewIfNeeded();
  return captureTransition(p,{from,to,button,description,action:async()=>{await control.click();await ready();}});
}
const nav=p=>p.locator('nav.sidebar:visible, nav.navigation-rail:visible');
const settingsButton=p=>nav(p).getByRole('button',{name:'设置',exact:true});
const settingsDialog=p=>p.getByRole('dialog',{name:'工作台设置',exact:true});
const section=(p,id)=>p.waitForFunction(id=>localStorage.getItem('studio.section')===id && !document.querySelector('.command-list') && document.querySelector('.workspace-content')?.innerText.trim().length>0,id);
async function openWorkspace(p){
  await nav(p).getByTestId('navigate-home').click();
  await p.getByTestId('tools-directory').waitFor();
}
async function assertNoExecution(p,start=0){
  const calls=await p.evaluate(start=>window.__test.calls.slice(start).filter(({method,data})=>
    ['compute.profiles.save','compute.profiles.remove','compute.connection.connect','compute.sshConnection.open','compute.sshConnection.openShell',
      'compute.sshConnection.close','compute.sshService.connect','compute.resource.activate','worker.connect','task.execute','task.create',
      'terminal.start','sharedTerminal.open','sharedTerminal.close','sharedTerminal.owner','sharedTerminal.input'].includes(method)||
    method==='worker.request'&&data?.method==='POST'&&data.target!=='/api/runtime-guide'||method==='agent.rpc'&&data?.method==='turn/start'),start);
  assert.deepEqual(calls.map(({method,data})=>[method,data?.target||data?.method]),[],'these entry points must not save, start, or hand off work');
}
async function shell(p) {
  await p.emulateMedia({reducedMotion:'reduce'});
  await p.evaluate(()=>{localStorage.setItem('studio.section','home');return window.renderTest('App');});
  await p.locator('.home-page').waitFor();
}
async function openCommands(p,{captureEntry=false}={}) {
  const settings=settingsDialog(p),dialog=p.getByRole('dialog',{name:'搜索与命令',exact:true});
  await settingsButton(p).click();await settings.waitFor();
  const control=settings.getByTestId('settings-search-commands');
  const ready=async()=>{
    const input=dialog.getByRole('textbox',{name:'搜索页面、引擎或任务…',exact:true});
    await input.waitFor();await settings.waitFor({state:'hidden'});
    assert(await input.evaluate(node=>node===document.activeElement));
  };
  if(captureEntry)await go(p,'app.settings','app.commands','搜索与命令',control,ready,'从设置打开命令面板，确认命令搜索输入可用。');
  else {await control.click();await ready();}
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
          ?{...data,status:'connected',sourceId:'a'.repeat(64),serviceVersion:'current',checkedAt:1}
          :{...data,status:'disconnected',checkedAt:1};
        if(method==='compute.resource.status')return {schemaVersion:2,kind:null,status:'none',selectionId:null};
        if(method==='compute.console.snapshot')return {resources:[],standalone:[],projects:[],observation:'complete',checkedAt:1};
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
    const rail=nav(p),entry=rail.getByTestId('unified-compute-entry'),chooser=p.getByTestId('compute-resource-manager');
    const status=p.getByTestId('current-compute-resource-status');
    await p.waitForFunction(online=>document.querySelector('[data-testid="current-compute-resource-status"] i')?.classList.contains('online')===online,online);
    await status.waitFor();
    if(online){
      await p.getByTestId('job-observation-cluster').getByText('已读取记录',{exact:true}).waitFor({state:'attached'});
      const before=await p.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.request'&&c.data.target==='/api/runs').length);
      await go(p,'app.shell','app.shell','刷新',p.getByRole('button',{name:'刷新',exact:true}),async()=>{
        await p.waitForFunction(count=>window.__test.calls.filter(c=>c.method==='worker.request'&&c.data.target==='/api/runs').length>count,before);
        await p.getByTestId('manual-refresh-feedback').filter({hasText:'记录已刷新'}).waitFor();
      },'兼容服务在线时显式刷新，从原服务读取运行记录。');
    }
    for(const [id,view] of [['home',p.getByTestId('tools-directory')],['runs',p.getByTestId('jobs-page')],['compute-resources',p.getByTestId('compute-resource-console')]]){
      if(id!=='home')await rail.getByTestId('navigate-'+id).click();
      await view.waitFor();
      if(id==='compute-resources')await view.getByRole('button',{name:'添加或配置连接',exact:true}).waitFor();
      assert.equal(await rail.getByRole('button',{name:'连接计算资源',exact:true}).count(),1);
      const before=await p.evaluate(()=>window.__test.calls.length);
      const ready=async()=>{
        const profiles=chooser.getByTestId('saved-compute-profile');
        await profiles.getByText('Fixture cluster',{exact:true}).waitFor();
        assert.deepEqual(await profiles.evaluateAll(rows=>rows.map(row=>[row.dataset.profileId,row.dataset.profileVersion])),[['fixture-ssh','2']]);
        assert.equal(await chooser.getByRole('button',{name:/本地 WSL/}).count(),0);
      };
      if(id==='home')await go(p,'app.shell.compact','ops.chooser','连接计算资源',entry,ready,'窄版导航直接读取可用 SSH 档案；历史 WSL 记录不会成为新连接选项。');
      else {await entry.click();await ready();}
      if(id==='home'&&!online)await go(p,'ops.chooser','ops.chooser.sshEditor','手动填写 SSH',chooser.getByTestId('compute-choice-ssh'),async()=>{
        const draft=chooser.getByTestId('compute-profile-editor');await draft.waitFor();
        for(const field of ['name','host','username'])assert.equal(await draft.getByTestId('compute-profile-'+field).inputValue(),'');
        assert.equal(await draft.getByTestId('compute-profile-mode').inputValue(),'interactive');
      },'手动填写打开空白 SSH 档案，未保存、未登录。');
      await p.keyboard.press('Escape');await chooser.waitFor({state:'hidden'});
      assert(await entry.evaluate(node=>node===document.activeElement));
      await view.waitFor();assert.equal(await p.evaluate(()=>localStorage.getItem('studio.section')),id);
      assert.equal(await p.evaluate(start=>window.__test.calls.slice(start).filter(call=>call.method==='compute.profiles.list').length,before),1);
      await assertNoExecution(p,before);
    }
  });
  await check('fsm-shell-home-first-submission-entries',async p=>{
    await p.setViewportSize({width:640,height:860});
    await p.evaluate(()=>{
      const invoke=window.studio.invoke;
      window.studio.invoke=async(method,data)=>{
        if(method==='compute.profiles.list'){
          window.__test.calls.push({method,data});
          return {profiles:[{id:'fixture-ssh',version:2,kind:'ssh',name:'Fixture cluster',host:'fixture.invalid',username:'fixture',port:22,
            ssh_client:'C:/Windows/System32/OpenSSH/ssh.exe',mode:'interactive'}],defaults:{ssh_client:'C:/Windows/System32/OpenSSH/ssh.exe'}};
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
    const home=p.locator('.home-page'),account=p.getByTestId('account-center'),chooser=p.getByTestId('compute-resource-manager');
    await home.getByTestId('tools-directory').waitFor();
    assert(await home.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'inline workspace fits the narrow viewport');
    await go(p,'app.home','ops.chooser','连接集群',home.getByTestId('home-connect-ssh'),async()=>{
      const saved=chooser.getByTestId('saved-compute-profile');await saved.waitFor();
      assert.deepEqual(await saved.evaluateAll(rows=>rows.map(row=>row.dataset.profileId)),['fixture-ssh']);
    },'从现有首页直达已保存的 SSH 档案，不开始登录。');
    await p.keyboard.press('Escape');await chooser.waitFor({state:'hidden'});
    await go(p,'app.home','ops.chooser.sshEditor','添加 SSH 集群',home.getByTestId('home-configure-ssh'),async()=>{
      const host=chooser.getByTestId('compute-profile-host');await host.waitFor();
      assert.equal(await host.inputValue(),'');assert.equal(await chooser.getByTestId('compute-profile-username').inputValue(),'');
    },'保留首页未保存的 SSH 表单入口。');
    await p.keyboard.press('Escape');await chooser.waitFor({state:'hidden'});
    await go(p,'app.home','app.account','账号与 API',home.getByTestId('open-accounts'),()=>account.waitFor(),'直接打开服务商账号配置。');
    await p.keyboard.press('Escape');await account.waitFor({state:'hidden'});
    const newChat=nav(p).getByTestId('new-conversation');
    assert.equal(await p.getByTestId('new-conversation').filter({visible:true}).count(),1);
    await go(p,'app.shell.compact','chat.select.new','新对话',newChat,
      ()=>p.waitForFunction(()=>typeof window.__test.finishHomeSelection==='function'),'在窄版导航一次点击开始准备普通会话。');
    await captureTransition(p,{from:'chat.select.new',to:'chat.composer.draft',button:'新选择回执成功',
      description:'原选择回执返回后显示普通会话输入框，没有发出消息。',
      action:async()=>{
        await p.evaluate(()=>window.__test.finishHomeSelection());
        const composer=p.getByRole('textbox',{name:'会话输入框',exact:true});await composer.waitFor();
        await p.waitForFunction(()=>document.activeElement===document.querySelector('.agent-panel .composer textarea'));
        assert.equal(await composer.inputValue(),'');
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
    await assertNoExecution(p);
  });
  await check('fsm-shell-command-help-and-image',async p=>{
    await shell(p);
    // The fixture stubs the privileged save route, not the image: it captures
    // the actual renderer after the palette closes, in this isolated run only.
    let imageReceipt;
    await p.exposeFunction('saveReviewScreenshot',async()=>{
      const filename=path.join(out,'workbench-command.png');
      assert.equal(await p.getByRole('dialog',{name:'搜索与命令',exact:true}).count(),0);
      const bytes=await p.screenshot({path:filename});
      const {width,height}=await p.evaluate(()=>({width:innerWidth,height:innerHeight}));
      imageReceipt={status:'saved',width,height,bytes:bytes.length,path:'workbench-command.png',sha256:createHash('sha256').update(bytes).digest('hex')};
      return imageReceipt;
    });
    await p.evaluate(()=>{const invoke=window.studio.invoke;window.studio.invoke=(m,data)=>m==='diagnostics.saveWorkbenchImage'?window.saveReviewScreenshot():invoke(m,data);});
    for(const [name,id,title] of [['键盘快捷键','app.keys','键盘快捷键'],['保存当前工作台图像…','app.image','工作台图像已保存']]){
      const commands=await openCommands(p,{captureEntry:id==='app.keys'});
      const target=p.getByRole('dialog',{name:title,exact:true});
      const control=id==='app.image'?commands.getByTestId('save-workbench-image'):commands.getByRole('button',{name:/键盘快捷键/});
      await go(p,'app.commands',id,name,control,()=>target.waitFor(),'从命令面板打开'+title+'。');
      if(id==='app.image'){
        const bytes=await fs.readFile(path.join(out,'workbench-command.png'));
        assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
        assert.equal(bytes.length,imageReceipt.bytes);
        assert.equal(createHash('sha256').update(bytes).digest('hex'),imageReceipt.sha256);
        await target.getByText('SHA256 · '+imageReceipt.sha256,{exact:true}).waitFor();
      }
      await captureTransition(p,{from:id,to:'app.return',button:'关闭 / Esc',action:async()=>{await target.press('Escape');await target.waitFor({state:'hidden'});await p.locator('.home-page').waitFor();}});
    }
  });
  await check('fsm-shell-missing-object-recovery',async p=>{
    await shell(p);
    const page=p.locator('.workspace-content');
    await captureTransition(p,{from:'app.shell',to:'app.missing',button:'动态页面对象缺失',action:async()=>{
      await p.evaluate(()=>window.testRoot.render(null));await p.locator('.home-page').waitFor({state:'detached'});
      await p.evaluate(()=>{localStorage.setItem('studio.section','tool:fixture-missing');return window.renderTest('App');});
      await page.getByText('找不到该页面',{exact:true}).waitFor();
    }});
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
      const directory=p.locator('.home-page').getByTestId('tools-directory');
      const management=directory.getByTestId('tool-directory-resources'),summary=management.locator('summary');
      const resourcesOpen='app.home.resourcesOpen';
      const fromHome=async()=>await management.getAttribute('open')===null?'app.home':resourcesOpen;
      const details=()=>p.locator('.tool-page').getByRole('heading',{name:tool.name,exact:true}).waitFor();
      await directory.waitFor();assert.notEqual(await management.getAttribute('open'),null);
      if(tool.id==='queue')await go(p,resourcesOpen,'app.home','算力与管理',summary,()=>summary.evaluate(el=>!el.parentElement.open),'收起管理分组，不影响其他工作区内容。');
      if(tool.id==='queue')await go(p,'app.home',resourcesOpen,'算力与管理',summary,
        ()=>management.getByTestId('open-tool-queue').waitFor(),'原位展开算力与管理分组，不离开工作区。');
      await go(p,await fromHome(),variant,tool.name,directory.getByTestId('open-tool-'+tool.id),details,'从工作区内联目录打开「'+tool.name+'」，核对工具标题。');
      const pin=p.getByTestId('pin-tool');
      await go(p,variant,variant,'固定到常用工具',pin,()=>p.waitForFunction(()=>document.querySelector('[data-testid=pin-tool]')?.getAttribute('aria-pressed')==='true'),'置顶当前工具，检查选择状态。');
      await openWorkspace(p);
      await go(p,await fromHome(),variant,'已置顶 · '+tool.name,directory.getByTestId('directory-pinned-tools').getByTestId('open-tool-'+tool.id),details,'从工作区内的常用工具打开同一工具。');
      const dialog=await openCommands(p);
      await dialog.getByRole('textbox').fill(tool.name);
      await go(p,'app.commands',variant,tool.name,dialog.getByRole('button',{name:tool.name,exact:true}),async()=>{await dialog.waitFor({state:'detached'});await details();},'通过命令搜索直接定位工具详情。');
      await openWorkspace(p);
      if(await fromHome()==='app.home')await summary.click();
      await go(p,resourcesOpen,'app.relations','工具关系图',management.getByRole('button',{name:'工具关系图',exact:true}),()=>p.locator('.relation-tools').waitFor(),'从工作区内的算力与管理打开工具关系图。');
      await go(p,'app.relations',variant,tool.name,p.locator('.relation-tools button').filter({has:p.getByText(tool.name,{exact:true})}),details,'从关系图进入工具，核对工具身份。');
    });
  }

  await check('fsm-shell-terminal-only-dock',async p=>{
    await p.evaluate(()=>{
      localStorage.setItem('studio.bottomExpanded','true');localStorage.setItem('studio.bottom','190');
      const invoke=window.studio.invoke;
      window.studio.invoke=async(method,data)=>{
        if(method==='compute.sshConnection.list'||method==='sharedTerminal.list'){
          window.__test.calls.push({method,data});
          return method==='compute.sshConnection.list'?{connections:[]}:{sessions:[]};
        }
        return invoke(method,data);
      };
    });
    await shell(p);
    const dock=p.getByTestId('bottom-panel'),toggle=dock.getByTestId('toggle-bottom-panel');
    const empty=dock.getByTestId('terminal-empty');
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    assert.equal(await empty.count(),0);
    assert.equal(await p.evaluate(()=>window.__test.calls.some(c=>c.method==='sharedTerminal.list')),false);
    await go(p,'term.hidden','term.main','终端／Ctrl+J',toggle,async()=>{
      await dock.getByTestId('terminal-connect-resources').waitFor();
      assert.equal(await toggle.getAttribute('aria-expanded'),'true');
      assert.equal(await dock.getByRole('button',{name:/运行队列|打开本地交互终端/}).count(),0);
      assert.equal(await dock.getByRole('combobox').count(),0);
      assert.equal(await dock.getByTestId('terminal-session-tabs').count(),0);
    },'展开底部只显示终端空态，不打开登录或运行队列。');
    await go(p,'term.main','term.hidden','终端／Ctrl+J',toggle,async()=>{
      await empty.waitFor({state:'hidden'});assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    },'收起终端而不关闭会话或切换当前页。');
    await p.getByTestId('tools-directory').waitFor();
    await assertNoExecution(p);
  });

  await check('fsm-shell-anchors-and-dialogs',async p=>{
    await shell(p);
    const toggle=p.getByTestId('toggle-navigation'),sidebar=p.locator('nav.sidebar');
    await go(p,'app.shell.wide','app.shell.rail','收起导航',toggle,()=>sidebar.waitFor({state:'hidden'}),'点击标题栏左上角的收起导航。');
    await go(p,'app.shell.rail','app.shell.wide','展开导航',toggle,()=>sidebar.waitFor(),'在标题栏相同位置恢复侧栏。');
    const layout=p.locator('.workspace-layout-menu > summary');
    await go(p,'app.shell','app.layout','布局',layout,()=>p.getByTestId('priority-chat').waitFor(),'展开布局菜单。');
    await captureTransition(p,{from:'app.layout',to:'app.shell',button:'Escape',description:'按 Esc，确认菜单关闭且焦点回到布局控件。',action:async()=>{await layout.press('Escape');await p.getByTestId('priority-chat').waitFor({state:'hidden'});assert(await layout.evaluate(el=>el===document.activeElement));}});
    for(const [from,label,id,name,control] of [
      ['app.shell.wide','设置','app.settings','工作台设置',settingsButton(p)],
      ['app.shell','软件更新','app.updates','软件更新',p.locator('.titlebar').getByRole('button',{name:'软件更新',exact:true})],
    ]){
      const dialog=p.getByRole('dialog',{name,exact:true});
      await go(p,from,id,label,control,()=>dialog.waitFor(),'打开「'+name+'」并识别弹窗标题。');
      await dialog.press('Escape');await dialog.waitFor({state:'hidden'});
    }
    const home=p.locator('.home-page');
    for(const [label,id] of [['按任务开始','app.homeStart'],['运行统计','app.homeStats']]){
      const trigger=home.locator('summary').filter({hasText:label});
      await go(p,'app.home',id,label,trigger,()=>p.waitForFunction(label=>[...document.querySelectorAll('.home-page details[open] > summary')].some(e=>e.textContent.includes(label)),label),'展开「'+label+'」，核对内容可见。');
      await go(p,id,'app.home',label,trigger,()=>p.waitForFunction(label=>![...document.querySelectorAll('.home-page details[open] > summary')].some(e=>e.textContent.includes(label)),label),'再次点击原位摘要并核对折叠。');
    }
    await p.setViewportSize({width:640,height:760});await p.locator('.navigation-rail').waitFor();
    await captureState(p,'app.shell.compact','640 像素宽，图标栏保留会话搜索。');
    const search=p.getByRole('dialog',{name:'搜索会话',exact:true}),searchButton=nav(p).getByTestId('open-conversation-search');
    const query=search.getByRole('textbox',{name:'搜索会话',exact:true});
    await go(p,'app.shell.compact','chat.history.list','搜索会话',searchButton,async()=>{
      await query.waitFor();
      await search.getByText('没有匹配的会话',{exact:true}).waitFor();
      assert(await query.evaluate(node=>node===document.activeElement));
    },'从窄版导航打开独立的会话搜索，不经过命令面板。');
    await search.press('Escape');await search.waitFor({state:'hidden'});
    assert(await searchButton.evaluate(node=>node===document.activeElement));
  });
}
