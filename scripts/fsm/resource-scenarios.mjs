import assert from 'node:assert/strict';
import {captureState,captureTransition} from './capture.mjs';

const edges = page => (from,to,button,action) => captureTransition(page,{from,to,button,action});
const waitGate = (page,name) => page.waitForFunction(name => typeof window.__fsmGates[name] === 'function',name);
const finish = (page,name) => page.evaluate(name => {window.__fsmGates[name]();delete window.__fsmGates[name];},name);

export async function resourceScenarios(check) {
  await check('fsm-ops-hidden-terminal-and-borrowed-service',async page=>{
    await page.evaluate(()=>{localStorage.setItem('studio.agent','false');return window.renderTest('App');});
    const dock=page.getByTestId('toggle-bottom-panel');await dock.waitFor();
    if(await dock.getAttribute('aria-expanded')==='true')await dock.press('Enter');
    assert.equal(await dock.getAttribute('aria-expanded'),'false');
    await captureState(page,'term.hidden','底部区域已折叠，终端内容不可见，展开按钮仍可用');
    await page.evaluate(()=>{
      const original=window.studio.invoke,f=window.__test;
      const session={sessionId:'fixture-shell',name:'示例托管通道',kind:'ssh',mode:'interactive',owner:'human',ownerEpoch:1,status:'running',alive:true,serviceActive:true,serviceStatus:'connected'};
      const status={schemaVersion:2,status:'connected',phase:'ready',sessionId:session.sessionId,revision:1,serviceActive:true,workflowReady:true,terminalAccess:'reserved',operator:'agent'};
      window.studio.invoke=async(method,data)=>{
        if(method==='compute.sshService.status'){if(f.holdRead)await new Promise(resolve=>f.finishServiceRead=resolve);return f.openedService?status:{status:'disconnected'};}
        if(method==='sharedTerminal.open'){f.openedService=true;return session;}
        if(method==='sharedTerminal.list')return {sessions:f.openedService?[session]:[]};
        if(method==='sharedTerminal.read')return {...session,cursor:1,output:data.cursor?'':'Synthetic service channel'};
        if(method==='sharedTerminal.resize')return {accepted:true};
        return original(method,data);
      };
      document.getElementById('root').style.cssText='height:320px;width:900px;margin:20px auto';
      return window.renderTest('SharedTerminalPanel',{visible:true,request:{nonce:'fixture-borrowed',kind:'ssh',mode:'interactive'},canShare:true,onError(){}});
    });
    const refresh=page.getByTestId('ssh-service-refresh'),edge=edges(page);
    await page.getByTestId('ssh-service-phase').getByText('作业服务已就绪').waitFor();
    await page.evaluate(()=>window.__test.holdRead=true);
    await edge('term.shared.serviceObserved','term.shared.serviceChecking','重新核对状态',async()=>{await refresh.press('Enter');await page.waitForFunction(()=>!!window.__test.finishServiceRead);});
    await edge('term.shared.serviceChecking','term.shared.serviceObserved','原通道状态回执',async()=>{await page.evaluate(()=>{window.__test.holdRead=false;window.__test.finishServiceRead();});await page.getByRole('button',{name:'重新核对状态'}).waitFor();});
  });
  await check('fsm-ops-ssh-select-original-and-close',async page=>{
    await page.evaluate(()=>{
      const gates=window.__fsmGates={},gate=name=>new Promise(resolve=>gates[name]=resolve);
      const fixture=window.__test.sshSelect={loaded:false,closed:[]};
      const connections=['session-A','session-B'].map(connectionId=>({schemaVersion:2,connectionId,profileId:'fixture-profile',profileVersion:1,status:'authenticated',authentication:'verified',capabilities:{multiplex:true},terminalSessionIds:[],serviceIds:[],revision:1}));
      const previous=window.studio.invoke;
      let listing;
      window.studio.invoke=async(method,data)=>{
        if(method==='compute.sshConnection.list'){if(!fixture.loaded){listing??=gate('list');await listing;fixture.loaded=true;}return {connections};}
        if(method==='compute.sshConnection.close'){const item=connections.find(row=>row.connectionId===data.connectionId);await gate('disconnect');fixture.closed.push(item.connectionId);return Object.assign(item,{status:'closed',authentication:'lost',revision:2,closed:true});}
        if(method==='sharedTerminal.list')return {sessions:[]};
        if(method==='compute.managed.snapshot')return {resources:[],conversations:[],sources:[]};
        if(method==='compute.sshService.status')return {schemaVersion:2,connectionId:data.connectionId,status:'idle',workflowReady:false,serviceActive:false};
        return previous(method,data);
      };
      return window.renderTest('SharedTerminalPanel',{visible:true,canShare:true,request:{kind:'ssh',nonce:'fixture',profileId:'fixture-profile',version:1,profileName:'原连接示例'},onError(){}});
    });
    const edge=edges(page),more=page.getByTestId('ssh-more'),state=page.getByTestId('ssh-connection-status');
    await waitGate(page,'list');
    await edge('term.ssh.listing','term.ssh.choose','发现多个打开的连接',async()=>{await finish(page,'list');await page.getByText('在“更多”中选择已打开的连接。',{exact:true}).waitFor();});
    await edge('term.ssh.choose','term.ssh.more','更多',async()=>{await more.press('Enter');await page.getByText('已打开的终端',{exact:true}).waitFor();});
    await edge('term.ssh.more','term.ssh.authenticated','选择已打开的连接',async()=>{await page.getByRole('button',{name:/终端 2/}).click();await page.getByTestId('ssh-publish-resource').waitFor();});
    await more.press('Enter');await page.getByTestId('ssh-connection-close').click();
    await edge('term.ssh.closingConfirm','term.ssh.closing','断开主连接',async()=>{await page.getByTestId('ssh-connection-close-confirm').click();await waitGate(page,'disconnect');});
    await edge('term.ssh.closing','term.ssh.closed','原连接已确认关闭',async()=>{await finish(page,'disconnect');await state.and(page.locator('[data-state=closed]')).waitFor();});
    assert.deepEqual(await page.evaluate(()=>window.__test.sshSelect.closed),['session-B']);
  });
  for (const mode of ['interactive','key']) await check('fsm-ops-private-auth-'+mode,async page=>{
    await page.evaluate(async mode=>{
      const gates=window.__fsmGates={},gate=name=>new Promise(resolve=>gates[name]=resolve);
      const expected={host:'fixture.invalid',username:'reviewer',port:22,identity_file:'',ssh_client:'ssh',auth_mode:mode,proxy_jump:[],via:[]};
      const pane={paneId:'fixture-private',paneEpoch:1,status:'review',clusterId:'fixture',name:'示例集群',version:1,authMode:mode,review:expected};
      const tunnel={tunnelId:'fixture-local-forward',status:'review',review:{localPort:10022,destinationHost:'service.invalid',destinationPort:22}};
      const original=window.studio.invoke;
      window.__fsmPrivate={verified:false,finishCount:0};
      window.studio.invoke=async(method,data)=>{
        if(method==='ssh.auth.plan'){await gate('plan');return {...pane};}
        if(method==='ssh.auth.start'){await gate('start');pane.status=mode==='key'?'key_verified':'awaiting_auth';return {...pane,keyCheckStatus:mode==='key'?'passed':undefined};}
        if(method==='ssh.auth.read'){
          if(window.__fsmPrivate.verified)Object.assign(pane,{status:'verified',authenticated:true,newForwardAllowed:true});
          return {...pane,cursor:1,privateOutput:data.cursor?'':btoa('Synthetic sign-in prompt for this renderer fixture only.')};
        }
        if(method==='ssh.auth.resize'||method==='ssh.auth.input')return {accepted:true};
        if(method==='ssh.auth.finish'){
          const count=++window.__fsmPrivate.finishCount;await gate('finish');
          if(count===1&&mode==='interactive')throw Error('fixture cleanup receipt unavailable');
          return {};
        }
        if(method==='ssh.auth.closed')return {};
        if(method.startsWith('ssh.tunnel.')){
          const operation=method.slice('ssh.tunnel.'.length);
          await gate('forward');
          if(operation==='start')tunnel.status='listener_ready';
          if(operation==='close')tunnel.status='closed';
          return {tunnel:{...tunnel}};
        }
        return original(method,data);
      };
      return window.renderTest('SshConnectionGuide',{request:{owner:null,kind:'saved-profile',clusterId:'fixture',version:1,expected},onClose:()=>window.testRoot.render(null)});
    },mode);
    const edge=edges(page),dialog=page.getByTestId('ssh-connection-guide'),button=name=>dialog.getByRole('button',{name,exact:true});
    const state=id=>dialog.locator('[data-state="'+id+'"]');
    await waitGate(page,'plan');await dialog.waitFor();
    await edge('ops.auth.loading','ops.auth','计划回执',async()=>{await finish(page,'plan');await state('review').waitFor();});
    const advanced=dialog.locator('summary').filter({hasText:'核对原连接与客户端'});
    await edge('ops.auth','term.private.advanced','高级：核对原连接与客户端',async()=>{await advanced.click();await dialog.getByText('fixture.invalid',{exact:true}).waitFor();});
    await edge('term.private.advanced','ops.auth','高级：核对原连接与客户端',async()=>{await advanced.click();await dialog.getByText('fixture.invalid',{exact:true}).waitFor({state:'hidden'});});
    const startLabel=mode==='key'?'只读检查原密钥连接':'核对完成，开始认证';
    await edge('ops.auth','ops.auth.starting',startLabel,async()=>{await button(startLabel).click();await waitGate(page,'start');await button('处理中…').waitFor();});
    if(mode==='key'){
      await edge('ops.auth.starting','term.private.keyResult','只读密钥检查有结果',async()=>{await finish(page,'start');await state('key_verified').waitFor();});
      await edge('term.private.keyResult','ops.auth.closing','完成检查／关闭',async()=>{await button('完成检查').click();await waitGate(page,'finish');});
    }else{
      await edge('ops.auth.starting','ops.auth.input','交互等待输入',async()=>{await finish(page,'start');await state('awaiting_auth').waitFor();});
      await edge('ops.auth.input','ops.auth.verified','认证已核验',async()=>{await page.evaluate(()=>window.__fsmPrivate.verified=true);await state('verified').waitFor();});
      const disclosure=dialog.locator('.ssh-forward-guide>summary');
      await edge('ops.auth.verified','ops.auth.forward','可选：设置自有本地转发',async()=>{await disclosure.click();await dialog.getByLabel('目标服务主机').fill('service.invalid');});
      const forward=async(from,to,action,label,next,text)=>{
        await edge(from,to,action,async()=>{await button(label).click();await waitGate(page,'forward');await button('处理中…').waitFor();});
        await edge(to,next[0],next[1],async()=>{await finish(page,'forward');await dialog.getByText(text,{exact:true}).waitFor();});
      };
      await forward('ops.auth.forward','ops.auth.forwardPending','核对转发范围','核对转发范围',['term.private.forwardReview','返回计划'],'等待确认转发');
      await forward('term.private.forwardReview','ops.auth.forwardPending','确认并建立自有转发','确认并建立自有转发',['term.private.forwardReady','确认回环监听'],'回环监听已建立');
      await forward('term.private.forwardReady','ops.auth.forwardPending','检查自有监听／关闭此自有转发','关闭此自有转发',['term.private.forwardStatus','转发已关闭／失效／未知'],'转发已关闭');
      await edge('term.private.forwardStatus','ops.auth.verified','可选：设置自有本地转发',async()=>{await disclosure.click();await dialog.getByText('转发已关闭',{exact:true}).waitFor({state:'hidden'});});
      await edge('ops.auth.verified','ops.auth.closing','完成并保留已核验连接／完成检查',async()=>{await button('完成并保留已核验连接').click();await waitGate(page,'finish');});
      await edge('ops.auth.closing','ops.auth.closeUnconfirmed','清理尚未确认',async()=>{await finish(page,'finish');await button('重试保留连接并关闭').waitFor();});
      await edge('ops.auth.closeUnconfirmed','ops.auth.closing','重试保留连接并关闭／重试取消认证并关闭',async()=>{await button('重试保留连接并关闭').click();await waitGate(page,'finish');});
    }
    await finish(page,'finish');await dialog.waitFor({state:'detached'});
  });

  await check('fsm-ops-shared-terminal-ownership',async page=>{
    await page.evaluate(()=>{
      const gates=window.__fsmGates={},gate=name=>new Promise(resolve=>gates[name]=resolve);
      const original=window.studio.invoke;
      const session={sessionId:'fixture-local',name:'示例本地终端',kind:'local',mode:'interactive',owner:'human',ownerEpoch:1,alive:true,status:'running',sequence:0};
      let open=false,attempt=0;
      window.studio.invoke=async(method,data)=>{
        if(method==='compute.sshService.status')return {schemaVersion:2,status:'disconnected',serviceActive:false,workflowReady:false};
        if(method==='sharedTerminal.list')return {sessions:open?[{...session}]:[]};
        if(method==='sharedTerminal.open'){await gate('open');if(++attempt===1)throw Error('terminal_recovery_required');open=true;return {...session};}
        if(method==='sharedTerminal.read')return {...session,cursor:1,output:data.cursor?'':'Isolated sample terminal.\r\n',dropped:false};
        if(method==='sharedTerminal.resize')return {accepted:true};
        if(method==='sharedTerminal.owner'){await gate('handoff');session.owner=data.owner;session.ownerEpoch++;return {...session};}
        if(method==='sharedTerminal.close'){await gate('close');open=false;return {};}
        return original(method,data);
      };
      document.getElementById('root').style.cssText='height:320px;max-width:900px;margin:20px auto';
      return window.renderTest('SharedTerminalPanel',{visible:true,canShare:true,onError(){}});
    });
    const panel=page.getByTestId('shared-terminal-panel'),edge=edges(page),menu=panel.locator('.shared-terminal-menu>summary'),open=panel.locator('.shared-terminal-menu').getByRole('button',{name:'打开本地交互终端',exact:true});
    await edge('term.shared.empty','term.shared.menu','会话操作',async()=>{await menu.click();await open.waitFor();});
    await edge('term.shared.menu','term.shared.opening','打开本地交互终端／刷新会话列表',async()=>{await open.click();await waitGate(page,'open');});
    await edge('term.shared.opening','term.shared.recovery','原会话需核对',async()=>{await finish(page,'open');await panel.getByTestId('shared-terminal-recovery').waitFor();});
    await edge('term.shared.recovery','term.shared.opening','保留原会话，另开新连接／另开新终端',async()=>{await panel.getByTestId('shared-terminal-recovery-new').click();await waitGate(page,'open');});
    const handoff=panel.getByTestId('shared-terminal-handoff');
    await edge('term.shared.opening','term.shared.human','会话可用并附加',async()=>{await finish(page,'open');await handoff.waitFor();});
    for(const [from,to,button,receipt,label] of [['human','agent','交给 Agent／登录完成，交给 Agent','交给 Agent','由 Agent 操作'],['agent','human','我来操作','交回用户','由你操作']]){
      await edge('term.shared.'+from,'term.shared.ownership',button,async()=>{await handoff.click();await waitGate(page,'handoff');});
      await edge('term.shared.ownership','term.shared.'+to,receipt,async()=>{await finish(page,'handoff');await panel.getByText(label,{exact:true}).waitFor();});
    }
    await edge('term.shared.human','term.shared.ending','关闭当前 SSH 终端／结束此 SSH 会话／关闭终端',async()=>{await panel.getByTestId('shared-terminal-disconnect').click();await waitGate(page,'close');});
    await edge('term.shared.ending','term.shared.empty','结束成功',async()=>{await finish(page,'close');await handoff.waitFor({state:'detached'});});
  });

  await check('fsm-ops-accounts-and-cli',async page=>{
    await page.evaluate(()=>{
      const original=window.studio.invoke,gates=window.__fsmGates={};
      const missing={provider:'kimi',status:'missing',expectedVersion:'fixture-compatible'};
      let attempts=0;
      window.studio.invoke=async(method,data)=>{
        if(method==='agent.account')return {provider:data.provider,requiresOpenaiAuth:true,credentialStored:data.provider==='deepseek',phase:'signed_out'};
        if(method==='agent.cli.inspect'){if(++attempts>1)await new Promise(resolve=>gates.inspect=resolve);return missing;}
        if(method==='models.profiles.list')return [];
        if(method==='agent.login')return {provider:'codex',phase:'authorizing',loginId:'fixture',userCode:'FIXTURE-CODE'};
        if(method==='agent.login.cancel')return {provider:'codex',phase:'cancelled'};
        return original(method,data);
      };
      return window.renderTest('AccountCenter',{provider:'codex',busy:false,onError(){}});
    });
    const edge=edges(page),account=page.getByTestId('account-center'),nav=account.getByRole('navigation');
    const tab=label=>nav.getByRole('button',{name:label,exact:true});
    await captureState(page,'app.account','账号中心的服务商导航');
    await edge('app.account.codex','app.loginWait','开始登录 / 重新登录',async()=>{await account.getByRole('button',{name:'开始登录',exact:true}).click();await account.getByText('FIXTURE-CODE',{exact:true}).waitFor();});
    await account.getByRole('button',{name:'取消登录'}).click();
    await edge('app.account','app.account.kimi','Kimi',async()=>{await tab('Kimi').click();await account.getByRole('button',{name:'开始 Kimi 登录'}).waitFor();});
    await edge('app.account.kimi','app.cli','检测到缺失 CLI',async()=>{await account.getByRole('button',{name:'开始 Kimi 登录'}).click();await page.getByTestId('cli-runtime-dialog').waitFor();});
    const cli=page.getByTestId('cli-runtime-dialog');
    await edge('app.cli','app.cliBusy','重新检测',async()=>{await cli.getByTestId('cli-recheck').click();await waitGate(page,'inspect');});
    await edge('app.cliBusy','app.cli','失败或未就绪',async()=>{await finish(page,'inspect');await page.waitForFunction(()=>document.querySelector('[data-testid=cli-runtime-dialog]')?.getAttribute('aria-busy')==='false');});
    await cli.getByTestId('cli-cancel').click();await cli.waitFor({state:'detached'});
    await edge('app.account','app.account.deepseek','DeepSeek API',async()=>{await tab('DeepSeek API').click();await account.getByRole('button',{name:'移除 API 凭据'}).waitFor();});
    await edge('app.account.deepseek','app.accountRemove','移除 API 凭据',async()=>{await account.getByRole('button',{name:'移除 API 凭据'}).click();await page.getByRole('dialog',{name:'移除 API 凭据'}).waitFor();});
    await page.getByRole('dialog',{name:'移除 API 凭据'}).getByRole('button',{name:'取消',exact:true}).click();
    for(const [id,label] of [['qwen','Qwen'],['compatible','自定义 API']]){
      await edge('app.account','app.account.'+id,label,async()=>{await tab(label).click();await account.getByRole('heading',{name:'尚无服务商配置'}).waitFor();});
    }
    await edge('app.account.compatible','app.modelEdit','添加服务商 / 配置行',async()=>{await account.getByTestId('add-api-provider').click();await account.getByTestId('provider-name').waitFor();});
    assert.equal(await nav.locator('[aria-current=page]').innerText(),'自定义 API');
  });
}
