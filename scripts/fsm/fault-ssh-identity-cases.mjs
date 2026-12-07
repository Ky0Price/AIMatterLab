import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {exerciseFault} from './fault-condition.mjs';

const original={connectionId:'fixture-original-master',profileId:'fixture-profile',profileVersion:3};
const loginRequestId='fixture-original-login';
const shellId='fixture-original-shell';
const ownerEpoch=4;
const panel=page=>page.getByTestId('ssh-connection-panel');
const status=page=>page.getByTestId('ssh-connection-status');
const region=page=>page.getByRole('region',{name:'SSH 终端',exact:true});
const output=page=>region(page).locator('.xterm-rows').getByText('FIXTURE ORIGINAL SHELL>',{exact:false});
const diagnostics=page=>page.getByTestId('ssh-diagnostics');
const issue=(page,text)=>diagnostics(page).getByRole('alert').or(diagnostics(page).getByRole('status')).filter({hasText:text});
const gated=(page,name)=>page.waitForFunction(name=>!!window.__test.identity.gates[name],name);
const calls=(page,name)=>page.evaluate(name=>window.__test.identity.calls.filter(row=>row.method===name).map(row=>row.data),name);

async function release(page,name,{value,error}={}){
  await page.evaluate(({name,value,error})=>{
    const f=window.__test.identity,gate=f.gates[name];delete f.gates[name];
    if(error)gate.reject(Error(error));else gate.resolve(value??gate.value);
  },{name,value,error});
}

async function refreshService(page,observation){
  await page.evaluate(observation=>{
    const f=window.__test.identity;f.serviceMode=observation;
    f.emit('studio/sshServiceChanged');
  },observation);
}

async function menu(page,testId){
  const more=page.getByTestId('ssh-more');await more.focus();await more.press('Enter');
  const button=page.getByTestId(testId);await button.waitFor();return button;
}

async function openDetails(page){
  const toggle=page.getByTestId('ssh-diagnostic-toggle');await toggle.waitFor();
  if(!await toggle.evaluate(node=>node.parentElement.open))await toggle.click();
}

async function fixture(page,mode){
  page.setDefaultTimeout(12500);
  await page.evaluate(async({mode,original,loginRequestId,shellId,ownerEpoch})=>{
    const previous=window.studio.invoke;
    const pending=['auto-auth','manual-auth'].includes(mode),manual=mode==='manual-auth';
    const connection={...original,schemaVersion:2,loginRequestId,status:pending?'authenticating':'authenticated',authentication:pending?'pending':'verified',
      capabilities:{multiplex:!manual,...manual?{manualHandoff:true}:{}},terminalSessionIds:pending?[]:[shellId],serviceIds:[],revision:1};
    const shell={sessionId:shellId,connectionId:original.connectionId,kind:'ssh',mode:'interactive',name:'Fixture original shell',
      owner:'human',ownerEpoch,alive:true,status:'running',resource:{kind:'ssh-connection',...original}};
    const hosted={...original,kind:'ssh',resourceId:'ssh:'+original.profileId,name:'Fixture SSH original',serviceReady:true,serviceStatus:'ready'};
    const service={...original,schemaVersion:2,status:'connected',serviceActive:true,workflowReady:true,operator:'human',attemptId:'fixture-service-attempt'};
    const foreign={...connection,connectionId:'fixture-foreign-master',loginRequestId:'foreign-login',terminalSessionIds:['foreign-shell']};
    const f=window.__test.identity={calls:[],events:[],errors:[],gates:{},pending,mode,connection,shell,service,hosted,
      serviceMode:'ready',shellReadMode:'ready',listingMode:mode==='exact-missing'?'hold':mode==='open-unknown'?'empty':'original'};
    f.emit=method=>{f.events.push({method});window.__test.events.forEach(listener=>listener({method}));};
    f.hold=(name,value)=>new Promise((resolve,reject)=>{f.gates[name]={resolve,reject,value};});
    const authState=value=>({connection,login:value??{status:pending?'waiting_authentication':'complete'}});
    window.studio.invoke=async(method,data)=>{
      if(!['compute.managed.snapshot','compute.resource.status'].includes(method)&&!method.startsWith('compute.sshConnection.')&&
         !method.startsWith('compute.sshService.')&&!method.startsWith('compute.managed.')&&!method.startsWith('sharedTerminal.'))return previous(method,data);
      f.calls.push({method,data:structuredClone(data)});
      if(method==='compute.sshConnection.list'){
        if(f.listingMode==='hold')return f.hold('listing',{connections:[foreign]});
        return {connections:f.listingMode==='empty'?[]:[connection]};
      }
      if(method==='compute.sshConnection.open'){
        connection.loginRequestId=data.requestId;
        return f.hold('open',{...connection});
      }
      if(method==='compute.sshConnection.loginStatus'){
        if(f.automaticResult)return authState(f.automaticResult);
        return authState();
      }
      if(method==='compute.sshConnection.completeLogin')return f.hold('complete',authState({status:'failed',code:'ssh_authentication_unconfirmed'}));
      if(method==='compute.sshConnection.authRead')return {...original,state:connection,cursor:1,dropped:false,output:data.cursor?'':'Fixture gateway$ '};
      if(method==='compute.sshConnection.authResize'||method==='sharedTerminal.resize')return {accepted:true};
      if(method==='compute.sshConnection.openShell')return f.hold('open-shell',{...shell,sessionId:'fixture-new-shell'});
      if(method==='compute.sshConnection.close')return f.hold('close-connection',{...connection,closed:false});
      if(method==='compute.managed.snapshot')return {resources:mode==='service'?[hosted]:[],conversations:[],sources:[]};
      if(method==='compute.resource.status')return {schemaVersion:2,status:'none'};
      if(method==='compute.sshService.status'||method==='compute.managed.serviceStatus'){
        if(f.serviceMode==='reject')throw Error('worker_health_invalid');
        if(f.serviceMode==='hold'&&method==='compute.managed.serviceStatus')return f.hold('service-status',service);
        if(f.serviceMode==='failed')return {...service,status:'failed',workflowReady:false,serviceActive:false,error:{code:'python_start_failed'}};
        if(f.serviceMode==='connecting')return {...service,status:'connecting',workflowReady:false,phase:'checking'};
        return service;
      }
      if(method==='compute.managed.configureService')return f.hold('configure',hosted);
      if(method==='sharedTerminal.list')return {sessions:pending?[]:[shell]};
      if(method==='sharedTerminal.read'){
        const value={...shell,output:data.cursor?'':'FIXTURE ORIGINAL SHELL> ',cursor:1,dropped:false};
        if(f.shellReadMode==='hold'){f.shellReadMode='reject';return f.hold('shell-read',value);}
        if(f.shellReadMode==='recover')return f.hold('shell-recovery',value);
        if(f.shellReadMode==='reject')throw Error('terminal_unavailable');
        return value;
      }
      if(method==='sharedTerminal.close')return f.hold('close-shell',{closed:false});
      throw Error('Unexpected fixture route '+method);
    };
    await Promise.all([
      import('/frontend/features/terminal/shared-terminal.css'),
      import('/node_modules/@xterm/xterm/css/xterm.css'),
    ]);
    const {default:Panel}=await import('/frontend/features/terminal/SshConnectionPanel.tsx');
    const exact=!['open-unknown','auto-auth','manual-auth'].includes(mode);
    const request={nonce:'fixture-view',profileId:original.profileId,version:original.profileVersion,profileName:'Fixture SSH original',
      ...mode!=='open-unknown'?{connectionId:original.connectionId}:{},...exact?{exact:true}:{},...['exact-missing','shell'].includes(mode)?{sessionId:shellId}:{}};
    window.renderWithProviders(window.React.createElement(Panel,{visible:true,request,resourceScope:'fixture-owner',provider:'codex',
      onError:error=>f.errors.push({code:error.code,action:error.action,presentation:error.presentation}),onResourceChange(){}}));
  },{mode,original,loginRequestId,shellId,ownerEpoch});
}

function checkSsh(check,out,name,run){
  return check('fsm-fault-ssh-identity-'+name,async page=>{
    await run(page);
    if(process.env.STUDIO_FSM_CAPTURE!=='1')return;
    const directory=path.join(out,'fault-requests');await mkdir(directory,{recursive:true});
    const trace=await page.evaluate(()=>{
      const {calls,events,errors}=window.__test.identity;return {calls: calls.filter(row=>!row.method.endsWith('authRead')&&!row.method.endsWith('authResize')),events,errors};
    });
    await writeFile(path.join(directory,name+'.json'),JSON.stringify(trace,null,2));
  });
}

export async function faultSshIdentityCases({check,out}){
  await checkSsh(check,out,'exact-missing-shell-does-not-open-another',async page=>{
    await fixture(page,'exact-missing');await gated(page,'listing');await panel(page).getByText('正在打开终端…',{exact:true}).waitFor();
    await exerciseFault(page,'c-41879eda735225bdd1',async()=>{
      await release(page,'listing');await panel(page).getByText('原终端当前不可用，请核对连接。',{exact:true}).waitFor();
      assert.equal(await region(page).count(),0);assert.deepEqual(await calls(page,'compute.sshConnection.open'),[]);
      assert.deepEqual(await calls(page,'compute.sshConnection.openShell'),[]);
    });
  });

  await checkSsh(check,out,'unknown-login-retry-uses-original-request-id',async page=>{
    await fixture(page,'open-unknown');await gated(page,'open');
    await release(page,'open',{error:'terminal_open_unknown'});await status(page).getByText('等待登录回执',{exact:true}).waitFor();
    const prior=(await calls(page,'compute.sshConnection.open'))[0];
    await exerciseFault(page,'c-f5d5321d30ef95f653',async()=>{
      await page.getByTestId('ssh-login-retry').click();await gated(page,'open');
      assert.deepEqual(await calls(page,'compute.sshConnection.open'),[prior,prior]);
      assert.equal(prior.profileId,original.profileId);assert.equal(prior.profileVersion,original.profileVersion);
      await page.evaluate(()=>{window.__test.identity.listingMode='original';});
      await release(page,'open');await status(page).and(page.locator('[data-state="authenticated"]')).waitFor();
    });
  });

  await checkSsh(check,out,'terminal-start-failure-before-login-keeps-details-and-request',async page=>{
    await fixture(page,'open-unknown');
    await gated(page,'open');
    await release(page,'open',{error:'terminal_start_failed'});
    const details=page.getByTestId('ssh-diagnostic-toggle'),code=page.getByTestId('ssh-error-code');
    await details.click();
    assert.equal(await code.innerText(),'terminal_start_failed');
    const observations=await calls(page,'compute.sshConnection.list');
    await page.waitForFunction(count=>window.__test.identity.calls.filter(row=>row.method==='compute.sshConnection.list').length>=count+2,observations.length,{timeout:10000});
    assert.equal(await code.isVisible(),true);
    const opens=await calls(page,'compute.sshConnection.open');
    assert.equal(opens.length,1);
    await page.getByTestId('ssh-login-retry').click();
    await gated(page,'open');
    assert.deepEqual(await calls(page,'compute.sshConnection.open'),[opens[0],opens[0]]);
    await release(page,'open',{error:'terminal_start_failed'});
    await details.click();
    assert.equal(await code.innerText(),'terminal_start_failed');
  });

  await checkSsh(check,out,'original-automatic-login-check',async page=>{
    await fixture(page,'auto-auth');await gated(page,'complete');
    await page.getByTestId('ssh-login-progress').getByText(/正在检查原登录/).waitFor();
    await exerciseFault(page,'c-13e053ba16e40ec733',async()=>{
      await page.evaluate(()=>{window.__test.identity.automaticResult={status:'failed',code:'ssh_authentication_unconfirmed'};});
      await release(page,'complete');await page.getByTestId('ssh-login-continue').waitFor();
      const checked=await calls(page,'compute.sshConnection.completeLogin');
      assert.deepEqual(checked,[{connectionId:original.connectionId,requestId:loginRequestId}]);
    });
    await page.getByTestId('ssh-login-continue').click();await gated(page,'complete');
    assert.deepEqual(await calls(page,'compute.sshConnection.completeLogin'),[
      {connectionId:original.connectionId,requestId:loginRequestId},{connectionId:original.connectionId,requestId:loginRequestId}]);
    await release(page,'complete');assert.deepEqual(await calls(page,'compute.sshConnection.open'),[]);
  });

  await checkSsh(check,out,'manual-authentication-unconfirmed',async page=>{
    await fixture(page,'manual-auth');
    const confirm=page.getByTestId('ssh-publish-resource');
    await page.getByRole('region',{name:'SSH 登录终端',exact:true}).locator('.xterm-rows').getByText(/Fixture gateway/).waitFor();
    await confirm.click();await gated(page,'complete');
    await page.getByTestId('ssh-login-progress').getByText(/正在检查原登录/).waitFor();
    await exerciseFault(page,'c-0823c1b5e67ff129f1',async()=>{
      await release(page,'complete',{error:'ssh_authentication_unconfirmed'});await diagnostics(page).waitFor();await openDetails(page);
      assert.equal(await page.getByTestId('ssh-error-code').innerText(),'ssh_authentication_unconfirmed');assert(await confirm.isEnabled());
      assert.deepEqual(await calls(page,'compute.sshConnection.completeLogin'),[{connectionId:original.connectionId,requestId:loginRequestId,userConfirmed:true}]);
      assert.deepEqual(await calls(page,'compute.managed.publish'),[]);assert.deepEqual(await calls(page,'compute.sshConnection.open'),[]);
    });
  });

  await checkSsh(check,out,'retained-shell-read-open-and-close',async page=>{
    await fixture(page,'shell');await output(page).waitFor();
    await page.evaluate(()=>{const f=window.__test.identity;f.shellNode=document.querySelector('.xterm-rows');f.shellReadMode='hold';});
    await gated(page,'shell-read');
    await exerciseFault(page,'c-80a9cb57dfb0d5791d',async()=>{
      await release(page,'shell-read',{error:'terminal_unavailable'});
      await issue(page,'终端输出读取失败').waitFor();await output(page).waitFor();
      assert(await page.evaluate(()=>document.querySelector('.xterm-rows')===window.__test.identity.shellNode));
      const read=(await calls(page,'sharedTerminal.read')).at(-1);assert.equal(read.sessionId,shellId);assert.equal(read.ownerEpoch,ownerEpoch);
    });
    await openDetails(page);
    const readError=page.getByTestId('ssh-read-error-code');
    await readError.waitFor();
    assert.equal(await readError.innerText(),'terminal_unavailable');
    await page.evaluate(()=>{window.__test.identity.shellReadMode='recover';});
    await gated(page,'shell-recovery');
    assert.equal(await readError.innerText(),'terminal_unavailable');
    const recoveredRead=(await calls(page,'sharedTerminal.read')).at(-1);
    assert.equal(recoveredRead.sessionId,shellId);assert.equal(recoveredRead.ownerEpoch,ownerEpoch);assert.equal(recoveredRead.cursor,1);
    await page.evaluate(()=>{window.__test.identity.shellReadMode='ready';});
    await release(page,'shell-recovery');
    await issue(page,'终端输出读取失败').waitFor({state:'hidden'});
    await page.getByTestId('ssh-read-observation').waitFor({state:'detached'});
    await output(page).waitFor();
    assert(await page.evaluate(()=>document.querySelector('.xterm-rows')===window.__test.identity.shellNode));
    await page.keyboard.press('Escape');
    const openShell=await menu(page,'ssh-open-shell');await openShell.click();await gated(page,'open-shell');
    const firstOpen=(await calls(page,'compute.sshConnection.openShell'))[0];
    await exerciseFault(page,'c-3e72e9a410f8241b61',async()=>{
      await release(page,'open-shell',{error:'terminal_shell_open_unknown'});
      await issue(page,'终端通道需要核对').waitFor();await output(page).waitFor();
      assert.equal(await status(page).getAttribute('data-state'),'authenticated');assert.equal(firstOpen.connectionId,original.connectionId);
    });
    const closeShell=await menu(page,'ssh-shell-close');await closeShell.click();await gated(page,'close-shell');
    await exerciseFault(page,'c-8a21634c1ca432e3e4',async()=>{
      await release(page,'close-shell');await issue(page,'SSH 连接需要核对').waitFor();await output(page).waitFor();
      assert.deepEqual(await calls(page,'sharedTerminal.close'),[{sessionId:shellId}]);
      assert.equal(await status(page).getAttribute('data-state'),'authenticated');
    });
    const close=await menu(page,'ssh-connection-close');await close.click();await page.getByTestId('ssh-connection-close-confirm').click();await gated(page,'close-connection');
    await exerciseFault(page,'c-55dc6ffa942fd7282d',async()=>{
      await release(page,'close-connection');await panel(page).getByText('连接关闭尚未确认，请刷新原连接。',{exact:true}).waitFor();
      await output(page).waitFor();assert.deepEqual(await calls(page,'compute.sshConnection.close'),[{connectionId:original.connectionId}]);
      assert.deepEqual(await calls(page,'compute.sshConnection.open'),[]);
    });
  });

  await checkSsh(check,out,'original-service-status-and-prepare-retry',async page=>{
    await fixture(page,'service');const ready=page.getByTestId('ssh-worker-ready');await ready.waitFor();
    await refreshService(page,'reject');const reread=page.getByTestId('ssh-service-status-retry');await reread.waitFor();
    const startReads=(await calls(page,'compute.managed.serviceStatus')).length;
    await exerciseFault(page,'c-36b7682bd1d42bc76d',async()=>{
      await page.evaluate(()=>{window.__test.identity.serviceMode='hold';});
      await reread.click();await gated(page,'service-status');
      const observations=await calls(page,'compute.managed.serviceStatus');assert(observations.length>startReads);
      assert.deepEqual(observations.at(-1),original);
      assert.equal(await ready.count(),0);assert.equal(await status(page).getAttribute('data-state'),'authenticated');
    },'显示原待核对提示，原 SSH 身份保留；同一作业服务状态请求正在等待回执。');
    await page.evaluate(()=>{window.__test.identity.serviceMode='ready';});await release(page,'service-status');
    await ready.waitFor();await reread.waitFor({state:'hidden'});
    await refreshService(page,'failed');await issue(page,'作业服务需要核对').waitFor();
    await openDetails(page);const retry=page.getByTestId('ssh-service-retry');await retry.waitFor();
    await exerciseFault(page,'c-cd33282b5a760dfb5f',async()=>{
      await retry.click();await gated(page,'configure');await refreshService(page,'connecting');
      await page.getByTestId('ssh-worker-preparing').waitFor();
      assert.deepEqual(await calls(page,'compute.managed.configureService'),[original]);
      assert.equal(await status(page).getAttribute('data-state'),'authenticated');
    });
    await refreshService(page,'ready');await release(page,'configure');await ready.waitFor();
    assert.deepEqual(await calls(page,'compute.sshConnection.open'),[]);
  });
}
