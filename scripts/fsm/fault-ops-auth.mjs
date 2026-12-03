import assert from 'node:assert/strict';
import {button,calls,finish,gate} from './fault-ops-support.mjs';

async function mountAuth(page,route){
 await page.evaluate(async route=>{
  const {installResourceFixture}=await import('/scripts/fsm/fault-ops-support.mjs');
  const expected={host:'fixture.invalid',username:'owner',port:2222,identity_file:'',ssh_client:'/usr/bin/ssh',auth_mode:'interactive',proxy_jump:[],via:[]};
  const request={owner:{provider:'codex',threadId:'original-thread',taskId:'original-task'},kind:'saved-profile',clusterId:'saved-cluster',version:5,expected};
  const pane={paneId:'owned-private',paneEpoch:8,status:'review',clusterId:request.clusterId,name:'Original private connection',version:request.version,authMode:'interactive',review:expected};
  installResourceFixture({status:'awaiting_auth',readMode:'steady'},({method,data,fixture,hold,previous})=>{
   if(method==='ssh.auth.plan')return hold('plan',()=>{
    if(route==='plan-failed')throw Error('PRIVATE_FIXTURE_CONFIGURATION');
    return route==='restore'?{...pane,status:'blocked',reason:'needs_original_worker'}:pane;
   });
   if(method==='ssh.auth.start')return hold('start',()=>{
    if(route==='start-failed')throw Error('PRIVATE_FIXTURE_LAUNCH');
    return {...pane,status:'awaiting_auth'};
   });
   if(method==='ssh.auth.read'){
    if(fixture.readMode==='hold-expiry'){
     fixture.readMode='expired';
     return hold('read',()=>({...pane,status:'needs_human_auth',reason:'auth_expired',cursor:1,privateOutput:btoa('MUST_NOT_RENDER_EXPIRED_FIXTURE')}));
    }
    return {...pane,status:fixture.status,cursor:1,authenticated:fixture.status==='verified',newForwardAllowed:fixture.status==='verified',
     privateOutput:data.cursor?'':btoa('Synthetic original sign-in prompt> ')};
   }
   if(method==='ssh.auth.resize')return {accepted:true};
   if(method==='ssh.auth.input')return hold('input',()=>({accepted:false}));
   if(method==='ssh.auth.finish')return route==='restore'?hold('finish',()=>({closed:true})):{closed:true};
   if(method==='ssh.auth.closed')return {};
   if(method==='ssh.tunnel.plan')return hold('forward',()=>{throw Error('Fixture forward claim expired');});
   if(method==='compute.connection.plan')return hold('workerPlan',()=>({
    planId:'original-bound-worker',scope:'task',ownerName:'Original workflow',phase:'review',status:'review',locked:true,connection:'disconnected',
    target:{distribution:'Original Ubuntu',root:'/fixture/original-worker',port:8844},distributions:['Original Ubuntu'],
   }));
   if(method==='compute.connection.cancel')return {};
   return previous(method,data);
  });
  const {default:Auth}=await import('/frontend/features/cluster/SshConnectionGuide.tsx');
  const {default:Worker}=await import('/frontend/features/compute/ComputeConnectionGuide.tsx');
  function OriginalFlow(){
   const [view,setView]=window.React.useState('auth');
   if(view==='worker')return window.React.createElement(Worker,{taskId:request.owner.taskId,onClose:()=>setView('closed')});
   if(view==='auth')return window.React.createElement(Auth,{request,onClose:()=>setView('closed'),onWorkerUpdate:()=>setView('worker')});
   return null;
  }
  window.renderWithProviders(window.React.createElement(OriginalFlow));
 },route);
}

export async function faultOpsAuth({check,edge}){
 for(const route of ['plan-failed','start-failed','input','forward','restore'])await check('fault-ops-private-auth-'+route,async page=>{
  await mountAuth(page,route);
  const guide=page.getByTestId('ssh-connection-guide'),original='Original private connection';
  await gate(page,'plan');await guide.getByTestId('loading-feedback').getByText('核对已保存连接…',{exact:true}).waitFor();
  const owned=()=>guide.getByText(original,{exact:true}).waitFor();
  const pick=()=>guide.locator('.ssh-private-terminal .xterm-helper-textarea');
  const press=async name=>{await pick().focus();await page.keyboard.press(name);};
  if(route==='plan-failed'){
   await edge(page,'c-dc4e4fb53397abe800',async()=>{
    await finish(page,'plan');await guide.getByText(/无法核对私有认证范围/).waitFor();
    assert.equal(await guide.getByText(/PRIVATE_FIXTURE_CONFIGURATION/).count(),0);
    assert.equal(await button(guide,'核对完成，开始认证').count(),0);
   });
  }else{
   await finish(page,'plan');await owned();
   if(route==='restore'){
    await guide.getByText(/当前作业服务与此流程原来源不同/).waitFor();
    await edge(page,'c-9f913f05ce06e1823f',async()=>{
     await button(guide,'恢复此流程的连接').click();await gate(page,'finish');
     assert.equal((await calls(page,'compute.connection.plan')).length,0);
     await finish(page,'finish');await guide.waitFor({state:'detached'});await gate(page,'workerPlan');
     await page.getByTestId('compute-connection-guide').getByText('正在读取连接配置…',{exact:true}).waitFor();
    });
    assert.deepEqual((await calls(page,'ssh.auth.finish')).map(row=>row.data),[{paneId:'owned-private',paneEpoch:8,retain:false}]);
    assert.deepEqual((await calls(page,'compute.connection.plan')).map(row=>row.data),[{taskId:'original-task'}]);
    await finish(page,'workerPlan');await page.getByTestId('compute-connection-guide').getByRole('region',{name:'连接摘要'}).getByText('Original Ubuntu',{exact:true}).waitFor();
   }else{
    await button(guide,'核对完成，开始认证').click();await gate(page,'start');
    await button(guide,'处理中…').waitFor();
    if(route==='start-failed'){
     await edge(page,'c-c1a8d8a6d9206cfd75',async()=>{
      await finish(page,'start');await guide.getByText(/认证未开始；请核对原连接后关闭重试/).waitFor();
      assert.equal(await guide.getByText(/PRIVATE_FIXTURE_LAUNCH/).count(),0);await owned();
     });
     assert.equal((await calls(page,'ssh.auth.input')).length,0);
    }else{
     await finish(page,'start');await guide.locator('[data-state="awaiting_auth"]').waitFor();
     await guide.locator('.xterm-rows').getByText('Synthetic original sign-in prompt>',{exact:false}).waitFor();
     if(route==='input'){
      await press('x');await gate(page,'input');
      await edge(page,'c-7eb6b84f8b965b7c35',async()=>{
       await finish(page,'input');await guide.getByText(/认证输入未确认.*不会自动重发/).waitFor();
       assert.equal(await guide.locator('.ssh-private-terminal-host').getAttribute('data-terminal-paste'),null);
      });
      await press('y');
      assert.deepEqual((await calls(page,'ssh.auth.input')).map(row=>row.data),[{paneId:'owned-private',paneEpoch:8,data:'x',sequence:1}]);
      await page.evaluate(()=>{window.__test.ops.readMode='hold-expiry';});await gate(page,'read');
      await edge(page,'c-2eb803362f73020eec',async()=>{
       await finish(page,'read');await guide.getByText(/认证期限已到/).waitFor();
       await pick().waitFor({state:'detached'});
       assert.equal(await guide.getByText(/MUST_NOT_RENDER_EXPIRED_FIXTURE/).count(),0);
      });
     }else{
      await page.evaluate(()=>{window.__test.ops.status='verified';});await guide.locator('[data-state=verified]').waitFor();
      await guide.locator('.ssh-forward-guide summary').click();
      await guide.getByLabel('目标服务主机').fill('only-fixture.invalid');
      const plan=button(guide,'核对转发范围');
      await plan.click();await gate(page,'forward');assert.equal(await plan.isDisabled(),true);
      await edge(page,'c-a63c3b8cf0cd309b3c',async()=>{
       await finish(page,'forward');await guide.getByText(/转发范围无效或认证已失效/).waitFor();
       assert.equal(await guide.getByLabel('目标服务主机').inputValue(),'only-fixture.invalid');assert.equal(await plan.isEnabled(),true);
      });
      assert.deepEqual((await calls(page,'ssh.tunnel.plan')).map(row=>row.data),[{paneId:'owned-private',paneEpoch:8,clusterId:'saved-cluster',version:5,localPort:10022,destinationHost:'only-fixture.invalid',destinationPort:22}]);
      assert.equal((await calls(page,'ssh.tunnel.start')).length,0);
     }
    }
    const [start]=await calls(page,'ssh.auth.start');
    assert.equal(start.data.paneId,'owned-private');assert.equal(start.data.paneEpoch,8);assert.match(start.data.requestId,/^[a-f0-9-]{36}$/);
   }
  }
  const requests=await calls(page,'ssh.auth.plan');
  assert.equal(requests.length,1);assert.equal(requests[0].data.clusterId,'saved-cluster');assert.equal(requests[0].data.version,5);
  assert.deepEqual(requests[0].data.owner,{provider:'codex',threadId:'original-thread',taskId:'original-task'});
 });
}
