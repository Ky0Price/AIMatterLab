import {captureState,captureTransition} from './fsm/capture.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import pkg from '../package.json' with {type:'json'};
import {formatOperationReference} from '../contracts/frontend/operation-diagnostics.mjs';

export async function frontendSshReloginCases({check,out}){
 await check('ssh-registration-identity-experience-review-original-workspace-and-return',async page=>{
  const target={connectionId:'identity-original',profileId:'identity-profile',profileVersion:4};
  await page.evaluate(async target=>{
   const root='/fixture/original/workspace',name='Fixture SSH',calls=[];
   const connection={...target,schemaVersion:2,status:'authenticated',authentication:'verified',revision:1,
    capabilities:{multiplex:true},terminalSessionIds:[],serviceIds:[]};
   const hosted={...target,kind:'ssh',resourceId:'ssh:'+target.profileId,name,serviceReady:false,serviceStatus:'configuration_required'};
   const service={...target,schemaVersion:2,status:'failed',operator:'human',serviceActive:false,workflowReady:false,
    error:{code:'ssh_service_registration_identity_changed'}};
   window.__test.identityReviewCalls=calls;
   window.studio.invoke=async(method,data)=>{
    calls.push({method,data});
    if(method==='compute.sshConnection.list')return {connections:[connection]};
    if(method==='sharedTerminal.list')return {sessions:[]};
    if(method==='compute.managed.snapshot')return {resources:[hosted],conversations:[],sources:[]};
    if(method==='compute.sshService.status')return {...service,status:'idle',error:undefined};
    if(method==='compute.managed.serviceStatus')return service;
    if(method==='compute.resourceWorkspace.preview')return {...target,schemaVersion:2,resourceName:name,root,account:'fixture',hostname:'node.invalid',
     directories:[root+'/workfile',root+'/software'],status:'confirmation_required',confirmationId:'fixture-review',
     serviceDiscovery:'existing',existingServiceRoot:'/fixture/original/service'};
    if(method==='compute.resourceWorkspace.cancel')return {};
    throw Error('Unexpected registration review operation: '+method);
   };
   const Panel=(await import('/frontend/features/terminal/SshConnectionPanel.tsx')).default;
   window.renderWithProviders(React.createElement(Panel,{visible:true,provider:'codex',resourceScope:'fixture-chat',
    request:{nonce:'fixture-identity',profileId:target.profileId,version:target.profileVersion,connectionId:target.connectionId,exact:true,profileName:name},
    onError:error=>{throw error;}}));
  },target);
  await page.getByTestId('ssh-diagnostic-toggle').click();
  const card=page.getByTestId('ssh-worker-error');
  await card.getByText(/与此 SSH 连接已保存的登记不一致/).waitFor();
  assert.match(await card.getByTestId('ssh-service-identity-notice').innerText(),/SSH 认证有效/);
  await page.screenshot({path:path.join(out,'ssh-registration-identity-card.png')});
  await card.getByTestId('ssh-service-review-workspace').click();
  const review=page.getByRole('dialog',{name:'核对原工作区与作业服务'});
  await review.getByText('/fixture/original/service',{exact:true}).waitFor();
  await review.getByText('fixture@node.invalid',{exact:true}).waitFor();
  await page.screenshot({path:path.join(out,'ssh-registration-original-workspace.png')});
  await review.getByRole('button',{name:'返回作业服务',exact:true}).click();
  await review.waitFor({state:'detached'});
  const reviewAgain=card.getByTestId('ssh-service-review-workspace');
   if(!await reviewAgain.isVisible())await page.getByTestId('ssh-diagnostic-toggle').click();
   await reviewAgain.waitFor();
  const calls=await page.evaluate(()=>window.__test.identityReviewCalls);
  assert(calls.some(c=>c.method==='compute.managed.serviceStatus'));
  for(const call of calls.filter(c=>c.method==='compute.managed.serviceStatus'))assert.deepEqual(call.data,target);
  assert.deepEqual(calls.filter(c=>c.method.startsWith('compute.resourceWorkspace.')),[
   {method:'compute.resourceWorkspace.preview',data:target},
   {method:'compute.resourceWorkspace.cancel',data:{...target,confirmationId:'fixture-review'}},
  ]);
  const observed=new Set(['compute.sshConnection.list','sharedTerminal.list','compute.managed.snapshot','compute.sshService.status',
   'compute.managed.serviceStatus','compute.resourceWorkspace.preview','compute.resourceWorkspace.cancel']);
  assert.deepEqual(calls.filter(c=>!observed.has(c.method)),[]);
 });
 await check('ssh-service-settings-preserves-newer-observation-across-unverified-replies',async page=>{
  await page.evaluate(async()=>{
   const {default:Settings}=await import('/frontend/features/compute/IndependentSshServiceSettings.tsx');
   const profile={kind:'ssh',id:'status-profile',version:1,name:'Status fixture'};
   const ref={connectionId:'status-connection',profileId:profile.id,profileVersion:profile.version};
   const connection={...ref,schemaVersion:2,status:'authenticated',authentication:'verified',revision:1,capabilities:{multiplex:true},terminalSessionIds:[],serviceIds:[]};
   const safe={...ref,schemaVersion:2,status:'connected',serviceActive:true,workflowReady:true,serviceId:'fixture-service',attemptId:'verified-attempt',operator:'human',revision:1};
   const fixture=window.__test.serviceObservations={reads:0,calls:[],state:safe};
   window.studio.invoke=async(method,data)=>{
    fixture.calls.push({method,data});
    if(method==='compute.sshConnection.list')return {connections:[connection]};
    if(method==='compute.sshService.registration')return {...ref,status:'configured',registration:{checkedAt:1}};
    if(method==='compute.sshService.status'){
     if(fixture.holdNext){
      fixture.holdNext=false;
      return new Promise(resolve=>fixture.release=()=>resolve({...safe,status:'failed',workflowReady:false,revision:2}));
     }
     fixture.reads++;return fixture.state;
    }
    if(method==='worker.request'&&data.method==='GET'&&data.target==='/api/clusters')return [];
    throw Error('Unexpected SSH service request '+method);
   };
   window.renderWithProviders(window.React.createElement(Settings,{profile,onClose(){},onLogin(){throw Error('Unexpected login');}}));
  });
  const view=page.getByTestId('ssh-service-settings');
  await view.getByText('作业服务：已连接',{exact:false}).waitFor();
  await page.evaluate(()=>{
   const fixture=window.__test.serviceObservations;fixture.holdNext=true;fixture.state={...fixture.state,status:'unknown',workflowReady:false,revision:3};
   document.querySelector('[aria-label="刷新作业服务设置"]').click();
  });
  await page.waitForFunction(()=>typeof window.__test.serviceObservations.release==='function');
  await view.getByText('作业服务：状态未知',{exact:false}).waitFor();
  await page.evaluate(()=>window.__test.serviceObservations.release());
  await page.waitForFunction(()=>!document.querySelector('[aria-label="刷新作业服务设置"]')?.disabled);
  assert.match(await view.innerText(),/作业服务：状态未知/);
  const read=await page.evaluate(()=>{
   const fixture=window.__test.serviceObservations;fixture.state={...fixture.state,schemaVersion:1,status:'failed',revision:4};return fixture.reads;
  });
  await page.waitForFunction(read=>window.__test.serviceObservations.reads>read,read);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.match(await view.innerText(),/作业服务：状态未知/);
  assert.equal(await page.evaluate(()=>window.__test.serviceObservations.calls.some(call=>['compute.sshService.connect','compute.sshService.disconnect'].includes(call.method))),false);
 });
 await check('ssh-service-original-check-reopens-scheduler-settings',async page=>{
  await page.evaluate(async()=>{
   const {default:Settings}=await import('/frontend/features/compute/IndependentSshServiceSettings.tsx');
   const profile={kind:'ssh',id:'fixture-profile',version:1,name:'Fixture SSH'};
   const ref={connectionId:'fixture-connection',profileId:profile.id,profileVersion:profile.version};
   const connection={...ref,schemaVersion:2,status:'authenticated',authentication:'verified',revision:1,capabilities:{multiplex:true},terminalSessionIds:[],serviceIds:['fixture-service']};
   const service={...ref,schemaVersion:2,status:'unknown',serviceActive:true,workflowReady:false,phase:'ready',serviceId:'fixture-service',attemptId:'original-attempt',operator:'human'};
   const fixture=window.__test.originalService={calls:[]};
   window.studio.invoke=async(method,data)=>{
    fixture.calls.push({method,data});
    if(method==='compute.sshConnection.list')return {connections:[connection]};
    if(method==='compute.sshConnection.state')return connection;
    if(method==='compute.sshService.registration')return {...ref,status:'configured',registration:{checkedAt:1}};
    if(method==='compute.sshService.status')return {...service};
    if(method==='compute.sshService.check')return {...Object.assign(service,{status:'connected',workflowReady:true})};
    if(method==='worker.request'&&data.method==='GET'&&data.target==='/api/clusters')return [];
    throw Error('Unexpected service-settings call '+method);
   };
   function render(){window.renderWithProviders(window.React.createElement(Settings,{profile,activeResource:{...ref,kind:'ssh-connection',status:'selected',authentication:'verified',capabilities:{service:{workflowReady:service.workflowReady}}},onChanged:render,onClose(){},onLogin(){throw Error('Unexpected new login');}}));}
   render();
  });
  const before=page.getByTestId('ssh-service-check');await before.waitFor();
  await page.waitForFunction(()=>!document.querySelector('[data-testid="ssh-service-check"]').disabled);
  assert.equal(await page.getByTestId('ssh-service-update').isDisabled(),true);
  await before.click();
  await captureTransition(page,{from:'ops.chooser.service',to:'ops.chooser.scheduler',button:'配置队列与环境',action:async()=>{await page.getByTestId('ssh-scheduler-open').click();await page.getByTestId('ssh-scheduler-setup').waitFor();}});
  assert(await page.getByTestId('ssh-scheduler-setup').getByRole('heading',{name:'当前作业服务的调度器与科学环境'}).isVisible());
  const calls=await page.evaluate(()=>window.__test.originalService.calls);
  assert.deepEqual(calls.filter(c=>c.method==='compute.sshService.check').map(c=>c.data),[{connectionId:'fixture-connection',attemptId:'original-attempt'}]);
  assert(!calls.some(c=>['compute.resource.activate','compute.sshConnection.open','compute.sshService.connect','compute.sshService.disconnect'].includes(c.method)));
 });
 await check('ssh-workflow-attachment-error-and-explicit-retry',async page=>{
  await page.evaluate(async()=>{
   const f=window.__test,original=window.studio.invoke;
   const ref={connectionId:'test-master',profileId:'test-profile',profileVersion:1};
   const connection={...ref,schemaVersion:2,status:'authenticated',authentication:'verified',revision:1,
    capabilities:{multiplex:true},terminalSessionIds:[],serviceIds:['test-service']};
   const hosted={...ref,kind:'ssh',resourceId:'ssh:'+ref.profileId,name:'Test SSH',serviceReady:true,serviceStatus:'ready'};
   const service={...ref,schemaVersion:2,serviceId:'test-service',attemptId:'current',operator:'human',status:'connected',serviceActive:true,workflowReady:true};
   window.studio.invoke=async(method,data)=>{
    if(method==='compute.sshConnection.list')return {connections:[connection]};
    if(method==='sharedTerminal.list')return {sessions:[]};
    if(method==='compute.managed.snapshot')return {resources:[hosted],conversations:[],sources:[]};
    if(method==='compute.managed.serviceStatus'||method==='compute.sshService.status'){
     if(f.serviceReadRejected)throw Error('IPC refused read: worker_health_invalid');
     return service;
    }
    return original(method,data);
   };
   f.bindingAttempts=0;
   const Panel=(await import('/frontend/features/terminal/SshConnectionPanel.tsx')).default;
   const {ConfirmProvider}=await import('/frontend/ui/ConfirmDialog.tsx'),{ToastProvider}=await import('/frontend/ui/Toast.tsx');
   const render=props=>window.testRoot.render(React.createElement(ToastProvider,null,React.createElement(ConfirmProvider,null,React.createElement(Panel,props))));
   const props={visible:true,resourceScope:'chat',request:{nonce:'view',profileId:ref.profileId,version:1,connectionId:ref.connectionId,exact:true},
    onError:e=>{f.bindingError={code:e.code,action:e.action};},onUseForWorkflow:async()=>{
     if(++f.bindingAttempts===1){await new Promise(resolve=>f.failWorkflowBind=resolve);throw Error('worker_health_invalid');}
     render({...props,activeResource:{...ref,capabilities:{service}}});
     return service;
    }};
   render(props);
  });
  await page.getByTestId('ssh-worker-ready').waitFor();
  await captureState(page,'term.ssh.serviceReady','主连接已认证，当前资源已托管，作业服务可用');
  const more=page.getByTestId('ssh-more');
  await more.focus();
  await page.getByRole('tooltip',{name:'更多'}).waitFor();
  assert.equal(await more.getAttribute('aria-label'),'更多');
  const hit=await more.boundingBox();
  assert(hit.width>=28&&hit.height>=28);
  await more.press('Enter');
  await page.getByTestId('ssh-connection-close').waitFor();
  await captureState(page,'term.ssh.more','已托管的主连接显示终端操作、工作区更换和断开主连接');
  await more.press('Escape');
  await page.getByTestId('ssh-connection-close').waitFor({state:'hidden'});
  await more.press('Enter');
  await captureTransition(page,{from:'term.ssh.more',to:'term.ssh.closingConfirm',button:'断开主连接',action:async()=>{
   await page.getByTestId('ssh-connection-close').press('Enter');await page.getByTestId('ssh-connection-close-confirm').waitFor();
  }});
  await page.keyboard.press('Escape');await page.getByTestId('ssh-connection-close-confirm').waitFor({state:'detached'});
  await page.evaluate(()=>{
   const f=window.__test;f.serviceReadRejected=true;
   f.events.forEach(listener=>listener({method:'studio/sshServiceChanged'}));
  });
  const readRetry=page.getByTestId('ssh-service-status-retry');
  await readRetry.waitFor();
  await captureState(page,'term.ssh.issue','主连接仍认证，服务状态读取失败，可以单独重读状态');
  assert.equal(await page.getByTestId('ssh-worker-ready').count(),0);
  assert.equal(await page.getByTestId('ssh-connection-status').getAttribute('data-state'),'authenticated');
  await page.getByTestId('ssh-diagnostic-toggle').click();
  assert.equal(await page.getByTestId('ssh-service-status-error-code').innerText(),'worker_health_invalid');
  await captureState(page,'term.ssh.issueDetail','展开当前资源服务读取失败的详细诊断');
  await page.keyboard.press('Escape');
  await page.evaluate(()=>document.querySelector('[data-testid="ssh-service-status-retry"]').addEventListener('click',()=>{window.__test.serviceReadRejected=false;},{once:true}));
  await readRetry.click();
  await readRetry.waitFor({state:'detached'});
  await page.getByTestId('ssh-worker-ready').waitFor();
  assert.equal(await page.evaluate(()=>window.__test.bindingAttempts),0);
  const button=page.getByTestId('ssh-use-for-workflow');
  await captureTransition(page,{from:'term.ssh.serviceReady',to:'term.ssh.workflowPending',button:'用于当前流程',action:async()=>{
   await button.click();await page.waitForFunction(()=>!!window.__test.failWorkflowBind);
  }});
  await captureTransition(page,{from:'term.ssh.workflowPending',to:'term.ssh.issue',button:'原流程绑定待核对',action:async()=>{
   await page.evaluate(()=>window.__test.failWorkflowBind());await page.getByText('当前流程的作业服务待接入',{exact:true}).first().waitFor();
  }});
  assert.equal(await page.getByTestId('ssh-connection-status').getAttribute('data-state'),'authenticated');
  assert.equal(await page.getByTestId('ssh-worker-ready').innerText(),'作业服务可用');
  assert.equal(await page.getByTestId('ssh-login-error').count(),0);
  await page.getByTestId('ssh-diagnostic-toggle').click();
  await page.getByTestId('ssh-workflow-error').getByText('worker_health_invalid',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__test.bindingError),{code:'worker_health_invalid',action:'compute.managed.useForWorkflow'});
  await page.keyboard.press('Escape');await button.click();
  await page.getByTestId('ssh-workflow-error').waitFor({state:'detached'});await button.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.__test.bindingAttempts),2);
 });
 await check('ssh-manual-handoff-experience-retries-workspace-on-the-selected-node',async page=>{
  await page.evaluate(async()=>{
   const f=window.__test,original=window.studio.invoke;
   const ref={connectionId:'fixture-connection',profileId:'fixture-gateway',profileVersion:1};
   const pending={...ref,schemaVersion:2,loginRequestId:'fixture-login',status:'authenticating',authentication:'pending',
    capabilities:{multiplex:false,manualHandoff:true},terminalSessionIds:[],serviceIds:[],revision:1};
   const verified={...pending,status:'authenticated',authentication:'verified',capabilities:{multiplex:true},revision:2};
   const root='/fixture/node-two/workspace';
   const preview={...ref,schemaVersion:2,resourceName:'Fixture gateway',root,account:'fixture',hostname:'node-two',
    directories:[root+'/workfile',root+'/software'],status:'confirmation_required',confirmationId:'fixture-review'};
   f.handoffCalls=[];f.gatewaySelection='';f.manualVerified=false;f.pathConfirmed=false;
   let confirmAttempts=0,publishAttempts=0;
   window.studio.invoke=async(method,data)=>{
    const state=f.manualVerified?verified:pending;
    if(method==='compute.sshConnection.list')return {connections:[state]};
    if(method==='compute.managed.snapshot')return {resources:[],conversations:[],sources:[]};
    if(method==='sharedTerminal.list')return {sessions:[]};
    if(method==='compute.sshService.status'||method==='compute.managed.serviceStatus')return {schemaVersion:2,...ref,status:'idle',serviceActive:false,workflowReady:false};
    if(method==='compute.sshConnection.authResize')return {resized:true};
    if(method==='compute.sshConnection.authRead'){
     const selected=f.gatewaySelection==='2\r',cursor=selected?2:1;
     return {...ref,state,cursor,dropped:false,output:data.cursor>=cursor?'':selected?'\r\nnode-two$ ':'Select login node [1/2]: '};
    }
    if(method==='compute.sshConnection.authInput'){f.gatewaySelection+=data.data;return {accepted:true};}
    if(method==='compute.sshConnection.loginStatus')return {connection:state,login:{status:f.manualVerified?'complete':'waiting_authentication'}};
    if(/completeLogin|openShell|sshConnection\.open|resourceWorkspace\.|managed\.publish/.test(method))f.handoffCalls.push({method,data});
    if(method==='compute.sshConnection.completeLogin'){
     if(data.userConfirmed!==true||f.gatewaySelection!=='2\r')throw Error('Inexact fixture handoff');
     f.manualVerified=true;return {connection:verified,login:{status:'complete'}};
    }
    if(method==='compute.resourceWorkspace.preview'){
     if(!data.directory)throw Error('ssh_workspace_unconfirmed');
     if(data.directory!==root)throw Error('Wrong fixture directory');
      await new Promise(resolve=>{f.finishWorkspacePreview=resolve;});
     return preview;
    }
    if(method==='compute.resourceWorkspace.confirm'){
     if(data.confirmationId!==preview.confirmationId)throw Error('Workspace confirmation changed');
      if(++confirmAttempts===1){await new Promise(resolve=>{f.finishWorkspaceConfirmation=resolve;});throw Error('ssh_workspace_timeout');}
     await new Promise(resolve=>{f.finishRetryConfirmation=resolve;});
     f.pathConfirmed=true;return {...preview,status:'confirmed',confirmationId:undefined};
    }
    if(method==='compute.managed.publish'){
     if(!f.pathConfirmed)throw Error('Unconfirmed fixture work area');
      if(++publishAttempts===1){await new Promise(resolve=>{f.finishWorkspaceHandoff=resolve;});throw Error('ssh_control_timeout');}
     await new Promise(resolve=>{f.finishRetryHandoff=resolve;});
     return {...ref,resourceId:'ssh:'+ref.profileId,kind:'ssh',name:'Fixture gateway'};
    }
    return original(method,data);
   };
   const Panel=(await import('/frontend/features/terminal/SshConnectionPanel.tsx')).default;
   const {ConfirmProvider}=await import('/frontend/ui/ConfirmDialog.tsx'),{ToastProvider}=await import('/frontend/ui/Toast.tsx');
   window.testRoot.render(React.createElement(ToastProvider,null,React.createElement(ConfirmProvider,null,React.createElement(Panel,{visible:true,request:{nonce:'fixture-request',profileId:ref.profileId,
    version:ref.profileVersion,profileName:'Fixture gateway'},provider:'codex',resourceScope:'fixture-chat',
    onError:error=>{window.__test.loginError=String(error);}}))));
  });
  const auth=page.getByRole('region',{name:'SSH 登录终端',exact:true});
  await auth.locator('.xterm-rows').getByText('Select login node [1/2]:',{exact:false}).waitFor();
  await auth.locator('.xterm-helper-textarea').focus();
  await page.keyboard.press('Digit2');await page.keyboard.press('Enter');
  await auth.locator('.xterm-rows').getByText('node-two$',{exact:false}).waitFor();
  await captureState(page,'term.ssh.auth','原登录终端已显示所选节点的命令提示符，仍待人工交接');
  assert.deepEqual(await page.evaluate(()=>window.__test.handoffCalls),[]);
  await page.getByRole('button',{name:'登录完成，交由 AIMatterLab 管理',exact:true}).click();
  const review=page.getByTestId('resource-workspace-review');
  await review.getByRole('alert').getByText('远端工作区需要核对',{exact:true}).waitFor();
  assert.equal(await page.getByTestId('ssh-login-error').count(),0);
  const preview=review.getByTestId('resource-workspace-preview'),confirm=review.getByTestId('resource-workspace-confirm');
  assert.equal(await confirm.count(),0);
  assert.equal(await preview.innerText(),'重试核对目录');
  async function waitStage(button,label,gate){
   await review.getByRole('button',{name:label,exact:true}).waitFor();
   assert.equal(await button.getAttribute('aria-busy'),'true');
   await page.waitForFunction(gate=>typeof window.__test[gate]==='function',gate);
  }
  const finish=gate=>page.evaluate(gate=>window.__test[gate](),gate);
  const edge=(from,to,button,action)=>captureTransition(page,{from:'term.workspace.'+from,to:to.startsWith('term.')?to:'term.workspace.'+to,button,action});
  const diagnostic=(text,operation)=>review.getByText(`${text} [${formatOperationReference(pkg.version,operation)}]`,{exact:true});
  await edge('error','edit','修改路径',async()=>{
   await review.getByTestId('resource-workspace-path').fill('/fixture/node-two/workspace');
   await review.getByRole('button',{name:'核对目录',exact:true}).waitFor();
  });
  await edge('edit','previewing','核对目录',async()=>{
   await preview.click();await waitStage(preview,'正在核对目录…','finishWorkspacePreview');
  });
  await edge('previewing','review','目录可确认',async()=>{
   await finish('finishWorkspacePreview');await review.getByText('fixture@node-two',{exact:true}).waitFor();
  });
  assert.equal(await preview.innerText(),'重新核对');
  await edge('review','confirming','确认并交接',async()=>{
   await confirm.click();await waitStage(confirm,'正在确认目录…','finishWorkspaceConfirmation');
  });
  await edge('confirming','confirmError','确认失败，原目录仍可复查',async()=>{
   await finish('finishWorkspaceConfirmation');await diagnostic('目录确认结果待核对。再次确认会先检查原目录。','compute.workspace-confirm').waitFor();
  });
  assert.equal(await preview.count(),0);
  await edge('confirmError','confirming','重试确认',async()=>{
   await review.getByRole('button',{name:'重试确认',exact:true}).click();await waitStage(confirm,'正在确认目录…','finishRetryConfirmation');
  });
  await edge('confirming','publishing','目录确认后交接',async()=>{
   await finish('finishRetryConfirmation');await waitStage(confirm,'正在交接…','finishWorkspaceHandoff');
  });
  await edge('publishing','resume','发布失败，目录已确认',async()=>{
   await finish('finishWorkspaceHandoff');await diagnostic('目录已确认。可在原 SSH 连接上点击「继续交接」。','terminal.ssh-publish').waitFor();
  });
  assert.equal(await preview.count(),0);
  assert.equal(await review.getByText('目录已确认',{exact:true}).count(),1);
  await edge('resume','publishing','继续交接',async()=>{
   await review.getByRole('button',{name:'继续交接',exact:true}).click();await waitStage(confirm,'正在交接…','finishRetryHandoff');
  });
  await edge('publishing','term.ssh.hosted','托管发布已确认',async()=>{
   await finish('finishRetryHandoff');await page.getByTestId('ssh-managed-status').waitFor();
  });
  await page.getByTestId('ssh-open-shell').waitFor();
  const calls=await page.evaluate(()=>window.__test.handoffCalls);
  assert.deepEqual(calls.map(call=>call.method),['compute.sshConnection.completeLogin','compute.resourceWorkspace.preview',
   'compute.resourceWorkspace.preview','compute.resourceWorkspace.confirm','compute.resourceWorkspace.confirm','compute.managed.publish','compute.managed.publish']);
  assert(calls.every(call=>call.data.connectionId==='fixture-connection'));
  assert.equal(await page.evaluate(()=>window.__test.loginError),undefined);
 });

 await check('ssh-relogin-experience-fresh-request-reopens-exact-terminal',async page=>{
  await page.evaluate(async()=>{
   const f=window.__test,original=window.studio.invoke,profile={id:'relogin-profile',version:1,kind:'ssh',name:'Fixture school SSH',host:'fixture.invalid',username:'fixture',port:22,ssh_client:'ssh',mode:'interactive'};
   f.sshConnections=[];f.sshAuthenticated=false;f.sshSession=null;f.sshOpenCount=0;f.sshInventoryReads=0;
   window.studio.invoke=async(method,data)=>{
    if(method==='compute.profiles.list')return {profiles:[profile],defaults:{distribution:'Ubuntu',root:'~/fixture',port:8767,ssh_client:'ssh'}};
    if(method==='compute.profiles.read')return profile;
    if(method==='compute.sshConnection.list'){f.sshInventoryReads++;return {connections:f.sshConnections};}
    if(method==='compute.managed.snapshot')return {resources:f.sshHosted?[f.sshHosted]:[],conversations:[],sources:[]};
    if(method==='compute.resourceWorkspace.preview'){
     f.calls.push({method,data});const root=data.directory||'/home/fixture/AIMatterLab';
     return {...data,root,directories:[root+'/workfile',root+'/software'],status:'confirmation_required',source:data.directory?'custom':'suggested',confirmationId:'fixture-confirm',account:'fixture',hostname:'fixture-host',resourceName:profile.name,checkedAt:Date.now()};
    }
    if(method==='compute.resourceWorkspace.cancel'){f.calls.push({method,data});return {cancelled:true};}
    if(method==='compute.resourceWorkspace.confirm'){
     f.calls.push({method,data});const preview=f.calls.findLast(row=>row.method==='compute.resourceWorkspace.preview');
     return {...data,root:preview.data.directory||'/home/fixture/AIMatterLab',status:'confirmed',source:'confirmed',account:'fixture',hostname:'fixture-host',resourceName:profile.name,checkedAt:Date.now()};
    }
    if(method==='compute.managed.publish'){
     f.calls.push({method,data});
     const current=f.sshConnections.find(c=>c.connectionId===data.connectionId&&c.status==='authenticated');
     if(!current||current.profileId!==data.profileId||current.profileVersion!==data.profileVersion)throw Error('unexpected SSH publication');
     f.sshHosted={...data,name:profile.name,kind:'ssh',resourceId:'ssh:'+profile.id,serviceStatus:'idle',terminalReady:true};
     f.events.forEach(notify=>notify({method:'studio/managedActivity'}));return f.sshHosted;
    }
    if(method==='compute.sshConnection.open'){
     f.calls.push({method,data});const ordinal=++f.sshOpenCount,next={schemaVersion:2,connectionId:'relogin-'+ordinal,profileId:profile.id,profileVersion:1,loginRequestId:data.requestId,status:ordinal===1?'unavailable':'authenticating',authentication:ordinal===1?'not_observed':'pending',capabilities:{multiplex:ordinal!==1},terminalSessionIds:[],serviceIds:[],revision:1,...ordinal===1?{error:{code:'terminal_start_failed'}}:{}};
     f.sshConnections.push(next);if(ordinal===2)await new Promise(resolve=>f.finishSshOpen=resolve);return next;
    }
    if(method==='compute.sshConnection.completeLogin'||method==='compute.sshConnection.loginStatus'){
     f.calls.push({method,data});let current=f.sshConnections.find(c=>c.connectionId===data.connectionId);if(current.loginRequestId!==data.requestId)throw Error('ssh_request_changed');
     if(!f.sshAuthenticated)return {connection:current,login:{status:'waiting_authentication'}};
     f.sshSession??={sessionId:'relogin-shell-'+current.connectionId,connectionId:current.connectionId,name:'Fixture exact shell',kind:'ssh',mode:'interactive',owner:'human',ownerEpoch:1,alive:true,status:'running',resource:{kind:'ssh-connection',connectionId:current.connectionId,profileId:profile.id,profileVersion:1}};
     current={...current,status:'authenticated',authentication:'verified',terminalSessionIds:[f.sshSession.sessionId],revision:2};f.sshConnections=f.sshConnections.map(c=>c.connectionId===current.connectionId?current:c);
     if(f.recoverHosted){
      f.sshHosted={connectionId:current.connectionId,profileId:profile.id,profileVersion:1,name:profile.name,kind:'ssh',resourceId:'ssh:'+profile.id,serviceStatus:'ready',terminalReady:true};
      for(const notify of f.events)notify({method:'studio/managedActivity'});
     }
     return {connection:current,shell:f.sshSession,login:{status:'complete'}};
    }
    if(method==='compute.sshConnection.authRead'){const state=f.sshConnections.find(c=>c.connectionId===data.connectionId);return {connectionId:state.connectionId,state,output:data.cursor?'':'SYNTHETIC SSH LOGIN> ',cursor:1,dropped:false};}
    if(method==='compute.sshConnection.authResize')return {resized:true};
    if(method==='compute.sshService.status')return {schemaVersion:2,status:'disconnected',workflowReady:false,serviceActive:false};
    if(method==='compute.managed.serviceStatus')return {...data,schemaVersion:2,status:'idle',workflowReady:false,serviceActive:false,operator:'human'};
    if(method==='sharedTerminal.list')return {sessions:f.sshSession?[f.sshSession]:[]};
    if(method==='sharedTerminal.read')return {...f.sshSession,output:data.cursor?'':'SYNTHETIC EXACT SHELL> ',cursor:1,dropped:false};
    if(method==='sharedTerminal.resize')return {accepted:true};
    if(method==='compute.resource.activate'){f.calls.push({method,data});return {...data,schemaVersion:2,status:'selected'};}
    if(method==='compute.resource.status'){
     const restored=f.recoverHosted&&f.sshHosted;
     return {schemaVersion:2,kind:'ssh-connection',selectionId:'old-selection',connectionId:restored?.connectionId||'previous-desktop',profileId:profile.id,profileVersion:profile.version,
      status:restored?'selected':'unavailable',alive:restored?true:null,authentication:restored?'verified':'not_observed'};
    }
    return original(method,data);
   };
   const App=(await import('/frontend/app/App.tsx')).default;window.reloginApp=App;window.testRoot.render(React.createElement(React.StrictMode,null,React.createElement(App)));
  });
  await page.getByTestId('new-conversation').click();await page.locator('.composer textarea').fill('Preserve these unsent school connection instructions');
  const openSaved=async name=>{await page.getByTestId('unified-compute-entry').click();await page.getByTestId('saved-compute-profile').getByRole('button',{name,exact:true}).click();};
  await openSaved('恢复 SSH 连接');
  const retry=page.getByTestId('ssh-login-retry'),code=page.getByTestId('ssh-error-code');
  await retry.waitFor();
  await page.getByTestId('ssh-diagnostic-toggle').click();
  assert.equal(await code.innerText(),'terminal_start_failed');
  const detailsOpened=await page.evaluate(()=>({reads:window.__test.sshInventoryReads,time:performance.now()}));
  await page.waitForFunction(start=>window.__test.sshInventoryReads>=start.reads+2&&performance.now()-start.time>=4000,detailsOpened,{timeout:10000});
  assert.equal(await code.isVisible(),true,'Terminal error details remain readable across inventory refreshes');
  assert.equal(await page.evaluate(()=>window.__test.sshOpenCount),1,'Inspection preserves the original login attempt');
  await retry.click();
  await page.waitForFunction(()=>typeof window.__test.finishSshOpen==='function');
  assert.equal(await page.getByTestId('ssh-login-error').count(),0);
  assert.equal(await page.getByTestId('ssh-login-progress').count(),0);
  await page.evaluate(()=>window.__test.finishSshOpen());await page.getByTestId('ssh-login-progress').getByText('请在原终端完成密码或验证码输入。',{exact:true}).waitFor();await page.getByRole('region',{name:'SSH 登录终端',exact:true}).locator('.xterm').waitFor();assert.equal(await page.getByTestId('ssh-login-error').count(),0);await page.screenshot({path:path.join(out,'ssh-relogin-fresh-authentication.png')});
  await page.evaluate(()=>window.__test.sshAuthenticated=true);await page.getByTestId('ssh-publish-resource').waitFor();await page.getByRole('region',{name:'SSH 终端',exact:true}).locator('.xterm').waitFor();assert.equal(await page.locator('.composer textarea').inputValue(),'Preserve these unsent school connection instructions');
  await page.getByTestId('ssh-publish-resource').click();
  await page.getByTestId('resource-workspace-review').waitFor();
  assert.match(await page.getByTestId('resource-workspace-review').innerText(),/fixture@fixture-host/);
  await page.keyboard.press('Escape');
  await page.getByTestId('resource-workspace-review').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='compute.managed.publish'||call.method==='compute.resourceWorkspace.confirm').length),0);
  await page.getByTestId('ssh-publish-resource').click();
  await page.getByTestId('resource-workspace-path').fill('/project/fixture/AIMatterLab');
  assert.equal(await page.getByTestId('resource-workspace-confirm').count(),0);
  await page.getByTestId('resource-workspace-preview').click();
  await page.getByTestId('resource-workspace-resolved').getByText('/project/fixture/AIMatterLab').waitFor();
  await page.getByTestId('resource-workspace-confirm').click();
  await page.getByTestId('ssh-managed-status').waitFor();
  await page.waitForFunction(()=>document.querySelector('[data-testid="current-compute-resource-status"]')?.textContent.includes('Fixture school SSH'));
  assert.equal(await page.getByTestId('agent-ssh-resource-notice').count(),0);
  await openSaved('继续原连接');
  await page.waitForFunction(()=>document.querySelector('.shared-terminal-host .xterm-rows')?.textContent.replace(/\s+/g,' ').includes('SYNTHETIC EXACT SHELL>'));
  assert.equal(await page.evaluate(()=>window.__test.sshOpenCount),2);
  const opened=await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='compute.sshConnection.open'));
  assert.notEqual(opened[0].data.requestId,opened[1].data.requestId);
  const bindings=await page.evaluate(()=>window.__test.calls.filter(c=>['compute.sshConnection.completeLogin','compute.sshConnection.loginStatus'].includes(c.method)));
  assert(bindings.length>0);assert(bindings.every(c=>c.data.connectionId==='relogin-2'&&c.data.requestId===opened[1].data.requestId));
  const unrelated=await page.evaluate(()=>window.__test.calls.filter(c=>['task.execute','compute.resource.activate','compute.profiles.save','compute.sshConnection.close','sharedTerminal.close','sharedTerminal.owner'].includes(c.method)||c.method==='agent.rpc'&&c.data.method==='turn/start'));
  assert.equal(unrelated.length,0);
  await page.screenshot({path:path.join(out,'ssh-relogin-reopened-exact-shell.png')});
  await page.evaluate(()=>{
   const f=window.__test;
   f.sshConnections=f.sshConnections.map(connection=>connection.connectionId==='relogin-2'?{...connection,status:'unavailable',authentication:'lost',terminalSessionIds:[],revision:3}:connection);
   f.sshHosted=null;f.sshSession=null;f.sshAuthenticated=false;f.recoverHosted=true;
   for(const notify of f.events)notify({method:'studio/sshConnectionChanged'});
  });
  await page.getByTestId('ssh-login-retry').click();
  await page.getByTestId('ssh-login-progress').getByText('请在原终端完成密码或验证码输入。',{exact:true}).waitFor();
  await page.evaluate(()=>window.__test.sshAuthenticated=true);
  await page.getByTestId('ssh-managed-status').waitFor();
  assert.equal(await page.getByTestId('ssh-publish-resource').count(),0);
  assert.equal(await page.locator('.composer textarea').inputValue(),'Preserve these unsent school connection instructions');
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='compute.managed.publish').length),1);
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='compute.resourceWorkspace.confirm').length),1);
  assert.equal(await page.evaluate(()=>window.__test.sshHosted.connectionId),'relogin-3');
  await page.screenshot({path:path.join(out,'ssh-relogin-restored-original-hosting.png')});
 });

 await check('ssh-relogin-restores-private-prompt-and-shell-while-completion-is-in-flight',async page=>{
  await page.evaluate(async()=>{
   const original=window.studio.invoke,profile={id:'campus',version:1,kind:'ssh',name:'Campus SSH',mode:'interactive'};
   const pending={schemaVersion:2,profileId:profile.id,profileVersion:1,connectionId:'live-ssh',loginRequestId:'original-login',status:'authenticating',authentication:'pending',capabilities:{multiplex:false},terminalSessionIds:[],serviceIds:[],revision:1};
   const shell={sessionId:'original-shell',connectionId:pending.connectionId,name:'My terminal',kind:'ssh',mode:'interactive',owner:'human',ownerEpoch:1,alive:true};
   const verified={...pending,status:'authenticated',authentication:'verified',capabilities:{multiplex:true},terminalSessionIds:[shell.sessionId],revision:2};
   const f=window.__test;
   f.loginCalls=[];f.remoteReady=false;
   window.studio.invoke=async(method,data)=>{
    const connection=f.remoteReady?verified:pending;
    if(method==='compute.profiles.list')return {profiles:[profile],defaults:{distribution:'Ubuntu',root:'~/fixture',port:8767,ssh_client:'ssh'}};
    if(method==='compute.profiles.read')return profile;
    if(method==='compute.sshConnection.list')return {connections:[connection]};
    if(method.startsWith('compute.sshConnection.'))f.loginCalls.push({method,connectionId:data.connectionId,requestId:data.requestId});
    if(method==='compute.sshConnection.loginStatus')return f.remoteReady?{connection,shell,login:{status:'complete'}}:{connection,login:{status:'waiting_authentication'}};
    if(method==='compute.sshConnection.completeLogin'){await new Promise(resolve=>f.finishReceipt=resolve);return {connection:verified,shell,login:{status:'complete'}};}
    if(method==='compute.sshConnection.authRead')return {connectionId:connection.connectionId,state:connection,output:data.cursor?'':'Verification code: ',cursor:1,dropped:false};
    if(method==='compute.sshConnection.authResize'||method==='sharedTerminal.resize')return {resized:true};
    if(method==='compute.sshService.status')return new Promise(resolve=>f.finishService=resolve);
    if(method==='sharedTerminal.list')return {sessions:f.remoteReady?[shell]:[]};
    if(method==='sharedTerminal.read')return {...shell,output:data.cursor?'':'RESTORED REMOTE SHELL> ',cursor:1,dropped:false};
    return original(method,data);
   };
   const App=(await import('/frontend/app/App.tsx')).default;
   window.testRoot.render(React.createElement(React.StrictMode,null,React.createElement(App)));
  });
  await page.getByTestId('unified-compute-entry').click();
  await page.getByTestId('saved-compute-profile').getByRole('button',{name:'交互式登录',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.shared-terminal-host .xterm-rows')?.textContent.replace(/\s+/g,' ').includes('Verification code:'));
  await page.waitForFunction(()=>typeof window.__test.finishReceipt==='function');
  await page.getByTestId('toggle-bottom-panel').click();
  await page.locator('#workspace-terminal').waitFor({state:'hidden'});
  await page.evaluate(()=>{window.__test.remoteReady=true;});
  await page.getByRole('button',{name:'终端',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.shared-terminal-host .xterm-rows')?.textContent.replace(/\s+/g,' ').includes('RESTORED REMOTE SHELL>'));
  const calls=await page.evaluate(()=>{
   const f=window.__test;f.finishReceipt();
   f.finishService?.({schemaVersion:2,status:'disconnected',serviceActive:false,workflowReady:false,connectionId:'live-ssh'});
   return f.loginCalls;
  });
  for(const method of ['compute.sshConnection.open','compute.sshConnection.authInput'])assert(!calls.some(call=>call.method===method));
  assert.equal(calls.filter(call=>call.method==='compute.sshConnection.completeLogin').length,1);
  assert(calls.filter(call=>call.method.endsWith('Login')||call.method.endsWith('loginStatus')).every(call=>call.requestId==='original-login'&&call.connectionId==='live-ssh'));
 });
}
