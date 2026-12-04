import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {exerciseFault} from './fault-condition.mjs';

const composer=page=>page.locator('.composer textarea');
const toast=page=>page.getByTestId('global-diagnostic-toast');
const historyState=page=>page.getByTestId('agent-history-state');
const pageReading=page=>historyState(page).getByText('正在读取所选会话…',{exact:true});
const providerOptions=page=>page.getByTestId('agent-options');
const fixtureError='Synthetic chat recovery fault';

async function setup(page){
  page.setDefaultTimeout(13000);
  await page.evaluate(()=>{
    const original=window.studio.invoke;
    const fixture=window.__test.fault={requests:[],events:[],gates:{},errors:[],handler:null};
    fixture.hold=(name)=>new Promise((resolve,reject)=>{fixture.gates[name]={resolve,reject};});
    fixture.emit=(method,params,fields={})=>{
      const event={provider:'codex',method,params,...fields};
      fixture.events.push(event);
      window.__test.events.forEach(listener=>listener(event));
    };
    fixture.agentProps={planningMode:false,onPlanningModeChange(){},context:'{}',onError:error=>fixture.errors.push(String(error))};
    window.studio.invoke=async(method,data)=>{
      const request={method,data};fixture.requests.push(structuredClone(request));
      const result=fixture.handler?.(method,data);
      if(!result?.handled)return original(method,data);
      return result.value;
    };
    fixture.reply=value=>({handled:true,value});
    fixture.wait=name=>fixture.reply(fixture.hold(name));
  });
}

const requestLog=(page,method)=>page.evaluate(method=>window.__test.fault.requests.filter(call=>call.method===method).map(call=>call.data),method);
const wait=(page,name)=>page.waitForFunction(name=>!!window.__test.fault.gates[name],name);
async function finish(page,name,value,error){
  await page.evaluate(({name,value,error})=>{
    const f=window.__test.fault,gate=f.gates[name];delete f.gates[name];
    if(error)gate.reject(Error(error));else gate.resolve(value);
  },{name,value,error});
}
const reject=(page,name,message=fixtureError)=>finish(page,name,undefined,message);
const resolve=(page,name,value)=>finish(page,name,value);
const waitErrors=(page,count=1)=>page.waitForFunction(count=>window.__test.fault.errors.length>=count,count);

function localCheck(check,out,name,run){
  return check('fsm-fault-chat-'+name,async page=>{
    await setup(page);
    await run(page);
    if(process.env.STUDIO_FSM_CAPTURE!=='1')return;
    const output=path.join(out,'fault-requests');await mkdir(output,{recursive:true});
    const data=await page.evaluate(()=>{
      const f=window.__test.fault;
      return {requests:f.requests.filter(call=>!['state','diagnostics.frontendError','frontendFsm.read'].includes(call.method)),events:f.events,errors:f.errors};
    });
    await writeFile(path.join(output,name+'.json'),JSON.stringify(data,null,2));
  });
}

async function selectionFixture(page,withOriginal){
  await page.evaluate(withOriginal=>{
    const f=window.__test.fault,record={id:'codex:original-test',provider:'codex',threadId:'original-test',name:'Original test conversation',projectId:null,taskId:null};
    f.record=record;
    if(withOriginal){
      localStorage.setItem('studio.conversation',record.id);
      localStorage.setItem('studio.composer.v1.'+JSON.stringify(['codex','thread',record.threadId]),JSON.stringify({version:1,text:'Saved test draft'}));
    }
    f.handler=(method,data)=>{
      if(method==='conversation.list')return f.reply([record]);
      if(method==='conversation.select'){
        if(data.new)return f.wait('new');
        if(f.holdRestore&&data.id===record.id)return f.wait('restore');
        return f.reply(record);
      }
      if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method)){
        if(f.holdHistory&&data.method==='thread/resume')return f.wait('history');
        return f.reply({model:'fixture-model',thread:{id:data.params.threadId,turns:[]}});
      }
      if(method==='conversation.remember')return f.reply(record);
    };
    return window.renderTest('App');
  },withOriginal);
  await composer(page).waitFor();
  if(withOriginal){
    await page.locator('.selected-conversation').filter({hasText:'Original test conversation'}).waitFor();
    await page.waitForFunction(()=>document.querySelector('.composer textarea')?.value==='Saved test draft');
  }
}

async function startNew(page){
  await page.getByTestId('new-conversation').click();await wait(page,'new');await pageReading(page).waitFor();
}

async function sidebarFaults(check,out){
  await localCheck(check,out,'sidebar-write-recovery',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault;
      window.studio.conversationHistory=true;
      const row={id:'codex:fixture-row',provider:'codex',threadId:'fixture-row',name:'Fixture thread',projectId:null,taskId:null,groupId:'fixture-group',pinned:false};
      f.handler=(method)=>{
        if(method==='conversation.list')return f.reply([row]);
        if(method==='conversation.groups')return f.reply([{id:'fixture-group',name:'Fixture group'}]);
        if(['conversation.rename','conversation.organize','conversation.history.archive','conversation.delete','conversation.createGroup','conversation.deleteGroup'].includes(method))return f.wait(method);
      };
      return window.renderTest('App');
    });
    const side=page.getByTestId('conversation-sidebar'),thread=side.getByRole('button',{name:'Fixture thread',exact:true});
    const menu=page.getByRole('menu');
    await thread.waitFor();
    async function action(label){
      const trigger=side.getByRole('button',{name:'会话菜单 · Fixture thread',exact:true});
      await trigger.focus();await trigger.press('ArrowDown');await menu.getByRole('menuitem',{name:label,exact:true}).click();
    }
    await action('置顶');await wait(page,'conversation.organize');
    await exerciseFault(page,'c-f2eb99b8c62a545c82',async()=>{
      await reject(page,'conversation.organize','Synthetic organize denied');await toast(page).filter({hasText:'Synthetic organize denied'}).waitFor();
      await thread.waitFor();assert.deepEqual(await requestLog(page,'conversation.organize'),[{id:'codex:fixture-row',pinned:true,groupId:'fixture-group'}]);
    });
    await action('归档会话');await wait(page,'conversation.history.archive');
    await exerciseFault(page,'c-c80ca9db67077ebce2',async()=>{
      await reject(page,'conversation.history.archive','Synthetic archive denied');await toast(page).filter({hasText:'Synthetic archive denied'}).waitFor();
      await thread.waitFor();assert.deepEqual(await requestLog(page,'conversation.history.archive'),[{id:'codex:fixture-row',archived:true}]);
    });
    await action('重命名会话 · Fixture thread');const rename=page.getByRole('dialog',{name:'重命名会话'});
    const name=rename.getByRole('textbox');await name.fill('  Fixture rename kept  ');await name.press('Enter');await wait(page,'conversation.rename');
    await exerciseFault(page,'c-ef111a03a420b7d22b',async()=>{
      await reject(page,'conversation.rename','Synthetic rename denied');await toast(page).filter({hasText:'Synthetic rename denied'}).waitFor();
      assert.equal(await name.inputValue(),'  Fixture rename kept  ');assert.equal((await requestLog(page,'conversation.rename'))[0].id,'codex:fixture-row');await rename.waitFor();
    });
    await rename.press('Escape');await rename.waitFor({state:'hidden'});
    await action('删除对话 · Fixture thread');const deletion=page.getByRole('dialog',{name:'删除对话'});
    const deleteButton=deletion.getByRole('button',{name:'确认删除',exact:true});await deleteButton.click();await wait(page,'conversation.delete');
    await exerciseFault(page,'c-f202308df7ae55473a',async()=>{
      await reject(page,'conversation.delete','Synthetic delete denied');await toast(page).filter({hasText:'Synthetic delete denied'}).waitFor();
      assert(await deleteButton.isEnabled());assert.deepEqual(await requestLog(page,'conversation.delete'),[{id:'codex:fixture-row'}]);
    });
    await deletion.getByRole('button',{name:'取消',exact:true}).click();await deletion.waitFor({state:'hidden'});
    await side.getByRole('button',{name:'新建会话分组',exact:true}).click();const group=page.getByRole('dialog',{name:'新建会话分组'});
    const groupName=group.getByRole('textbox');await groupName.fill('  New fixture group  ');
    const create=group.getByRole('button',{name:'创建分组',exact:true});await create.click();await wait(page,'conversation.createGroup');
    await exerciseFault(page,'c-962a578421a7ec3bc4',async()=>{
      await reject(page,'conversation.createGroup','Synthetic group create denied');await toast(page).filter({hasText:'Synthetic group create denied'}).waitFor();
      assert.equal(await groupName.inputValue(),'  New fixture group  ');assert(await create.isEnabled());
      assert.deepEqual(await requestLog(page,'conversation.createGroup'),[{name:'New fixture group'}]);
    });
    await group.press('Escape');await group.waitFor({state:'hidden'});
    const groupMenu=side.getByRole('button',{name:'分组菜单 · Fixture group',exact:true});await groupMenu.focus();await groupMenu.press('ArrowDown');
    await menu.getByRole('menuitem',{name:'删除分组 · Fixture group',exact:true}).click();const groupDelete=page.getByRole('dialog',{name:'删除会话分组'});
    const deleteGroup=groupDelete.getByRole('button',{name:'删除分组',exact:true});await deleteGroup.click();await wait(page,'conversation.deleteGroup');
    await exerciseFault(page,'c-19c5e127a55e6005d7',async()=>{
      await resolve(page,'conversation.deleteGroup',{id:'unrelated-fixture-group'});
      await toast(page).filter({hasText:'分组删除结果未能确认，请重新读取分组列表。'}).waitFor();
      assert(await deleteGroup.isEnabled());assert.deepEqual(await requestLog(page,'conversation.deleteGroup'),[{id:'fixture-group'}]);
    });
    await groupDelete.getByRole('button',{name:'取消',exact:true}).click();await thread.waitFor();await groupMenu.waitFor();
  });
}

async function smallPanelFaults(check,out){
  await localCheck(check,out,'approvals-and-workspace-copy',async page=>{
    await page.evaluate(async()=>{
      const {default:Approvals}=await import('/frontend/features/conversations/ConversationApprovals.tsx');
      const {default:Workspace}=await import('/frontend/features/conversations/SessionWorkspace.tsx');
      const f=window.__test.fault;
      f.handler=(method)=>{
        if(['conversation.approvals','conversation.revokeApproval','compute.resourceWorkspace.session'].includes(method))return f.wait(method);
      };
      Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:value=>{
        f.events.push({method:'clipboard.writeText',data:value});return f.hold('clipboard.writeText');
      }});
      const h=window.React.createElement;
      window.renderWithProviders(h('section',{className:'page'},
        h(Approvals,{provider:'codex',threadId:'fixture-approval'}),
        h(Workspace,{owner:'fixture-approval',profileId:'fixture-profile',active:true,busy:false,isCurrent:()=>true})));
    });
    const approvals=page.getByTestId('conversation-approvals');await approvals.locator('summary').click();
    await approvals.getByText('正在读取…',{exact:true}).waitFor();await wait(page,'conversation.approvals');
    await exerciseFault(page,'c-1273e7f4ba5a873007',async()=>{
      await reject(page,'conversation.approvals');await approvals.getByText('无法读取会话审批。',{exact:true}).waitFor();
    });
    await page.evaluate(()=>window.__test.fault.emit('studio/conversationApprovalChanged',{provider:'codex',threadId:'fixture-approval'}));
    await wait(page,'conversation.approvals');
    await resolve(page,'conversation.approvals',[{id:'fixture-grant',operation:'读取项目文件',lifetime:'conversation',resource:'Fixture resource',approvedAt:1700000000000,paths:['/fixture/input']}]);
    const revoke=approvals.getByRole('button',{name:'撤销审批',exact:true});await revoke.click();await wait(page,'conversation.revokeApproval');assert(await revoke.isDisabled());
    await exerciseFault(page,'c-4719fe4e253653078c',async()=>{
      await reject(page,'conversation.revokeApproval');await approvals.getByText(/撤销审批失败，请重试。/).waitFor();
      await approvals.getByText('/fixture/input',{exact:true}).waitFor();assert(await revoke.isEnabled());
      assert.deepEqual(await requestLog(page,'conversation.revokeApproval'),[{provider:'codex',threadId:'fixture-approval',id:'fixture-grant'}]);
    });
    const workspace=page.getByTestId('agent-session-workspace');await workspace.locator('summary').click();
    await wait(page,'compute.resourceWorkspace.session');
    await resolve(page,'compute.resourceWorkspace.session',{status:'verified',profileId:'fixture-profile',resourceId:'fixture-resource',workspaceId:'fixture-space',path:'/fixture/output',checkedAt:1700000000000});
    const copy=workspace.getByTestId('session-workspace-copy');await copy.click();await wait(page,'clipboard.writeText');
    await exerciseFault(page,'c-997e99c30f20436185',async()=>{
      await reject(page,'clipboard.writeText','Synthetic clipboard unavailable');await workspace.getByRole('alert').filter({hasText:'Synthetic clipboard unavailable'}).waitFor();
      assert.equal(await workspace.getByTestId('session-workspace-path').innerText(),'/fixture/output');assert(await copy.isEnabled());
    });
    await copy.click();await wait(page,'clipboard.writeText');await resolve(page,'clipboard.writeText');
    await workspace.getByText(/Synthetic clipboard unavailable/).waitFor({state:'hidden'});
  });
}

async function historyFaults(check,out){
  await localCheck(check,out,'history-retry-details-recovery',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault,record={id:'codex:resume-fault',provider:'codex',threadId:'resume-fault',name:'Original workflow',taskId:'fixture-flow',projectId:'fixture-project'};
      localStorage.setItem('studio.composer.v1.'+JSON.stringify(['codex','thread',record.threadId]),JSON.stringify({version:1,text:'Fixture history draft'}));
      f.handler=(method,data)=>method==='agent.rpc'&&data.method==='thread/resume'?f.wait('resume'):undefined;
      return window.renderTest('Agent',{...f.agentProps,sessionSelection:{nonce:'resume-fault-selection',conversation:record}});
    });
    const state=historyState(page),retry=page.getByTestId('agent-history-retry'),details=page.getByTestId('agent-history-error-details');
    const error=state.getByText('此会话暂时无法读取',{exact:true});
    const read=async()=>{await retry.click();await wait(page,'resume');await pageReading(page).waitFor();};
    await wait(page,'resume');await reject(page,'resume','Synthetic thread history temporarily unavailable');await error.waitFor();
    await exerciseFault(page,'c-aa442af2bb49b4e921',read);
    await reject(page,'resume','Synthetic thread history details');await error.waitFor();
    await details.locator('summary').click();await details.getByText(/Synthetic thread history details/).waitFor();
    await exerciseFault(page,'c-bd99496c2a79dd61ae',async()=>{
      await details.locator('summary').click();await details.getByText(/Synthetic thread history details/).waitFor({state:'hidden'});await retry.waitFor();
    });
    await details.locator('summary').click();await details.getByText(/Synthetic thread history details/).waitFor();
    await exerciseFault(page,'c-fbe962e1b83eb3b227',read);
    await exerciseFault(page,'c-6c49334e3ae314524f',async()=>{
      await resolve(page,'resume',{studioRecovery:{status:'required',oldThreadId:'resume-fault'}});
      const recovery=page.getByTestId('conversation-recovery');await recovery.getByText(/旧聊天历史目前无法读取/).waitFor();
      assert(await recovery.getByRole('button',{name:'重新建立对话连接',exact:true}).isEnabled());
    });
    const resumed=(await requestLog(page,'agent.rpc')).filter(call=>call.method==='thread/resume');
    assert.deepEqual(resumed.map(call=>call.params.threadId),['resume-fault','resume-fault','resume-fault']);
    assert.equal(await composer(page).inputValue(),'Fixture history draft');
  });

  await localCheck(check,out,'history-missing-anchor',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault,record={id:'codex:anchor-test',provider:'codex',threadId:'anchor-test',name:'Synthetic source conversation',taskId:null,projectId:null};
      window.studio.conversationHistory=true;
      localStorage.setItem('studio.conversation',record.id);
      f.handler=(method,data)=>{
        if(method==='conversation.list')return f.reply([record]);
        if(['conversation.select','conversation.remember'].includes(method))return f.reply(record);
        if(method==='conversation.history.page')return f.reply({conversation:record,turns:[],before:null,atLatest:true});
        if(method==='conversation.history.search')return f.reply({matches:[{conversationId:record.id,turnId:'missing-turn',itemId:'missing-item',name:record.name,snippet:'Synthetic match for missing anchor',archived:false}],unavailable:0});
        if(method==='conversation.history.locate')return f.wait('locate');
        if(method==='agent.rpc'&&data.method==='thread/resume')return f.reply({thread:{id:record.threadId,turns:[]},model:'fixture-model'});
      };
      return window.renderTest('App');
    });
    const find=page.getByRole('button',{name:'在会话中查找',exact:true});await find.click();
    const search=page.getByRole('searchbox',{name:'在会话中查找',exact:true});await search.fill('anchor terms');
    await page.getByRole('button',{name:/Synthetic match for missing anchor/}).click();await wait(page,'locate');
    await exerciseFault(page,'c-4012d02014024e1128',async()=>{
      await reject(page,'locate','Synthetic original anchor unavailable');await toast(page).filter({hasText:'Synthetic original anchor unavailable'}).waitFor();
      assert.deepEqual(await requestLog(page,'conversation.history.locate'),[{conversationId:'codex:anchor-test',turnId:'missing-turn',itemId:'missing-item'}]);
      await find.waitFor();assert.equal(await page.locator('[data-located=true]').count(),0);
    });
  });
}

async function openOptions(page){
  if(await providerOptions(page).getAttribute('aria-expanded')!=='true')await providerOptions(page).click();
  await page.getByTestId('agent-provider').waitFor();
}

async function connectAgent(page){
  await page.getByTestId('agent-connect').click();await page.getByTestId('agent-connect').waitFor({state:'hidden'});
}

async function providerFaults(check,out){
  await localCheck(check,out,'provider-connect-switch-disconnect-configuration',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault;
      f.handler=(method,data)=>{
        if(method==='agent.connect'&&f.holdConnect)return f.wait('connect');
        if(method==='agent.configure')return f.wait('configure');
        if(method==='agent.rpc'&&data.method==='thread/list')return f.wait('directory');
        if(method==='conversation.select'&&data?.provider==='qwen')return f.wait('switch');
      };
      return window.renderTest('App');
    });
    await openOptions(page);const picker=page.getByTestId('agent-provider');
    await composer(page).fill('Original provider fixture draft');
    await picker.selectOption('qwen');await wait(page,'switch');
    await exerciseFault(page,'c-ab2e4a61a48bda39f3',async()=>{
      await reject(page,'switch','Synthetic provider switch denied');await toast(page).filter({hasText:'Synthetic provider switch denied'}).waitFor();
      assert.equal(await picker.inputValue(),'codex');assert.equal(await composer(page).inputValue(),'Original provider fixture draft');
    });
    const connect=page.getByTestId('agent-connect');
    await page.evaluate(()=>{window.__test.fault.holdConnect=true;});
    await connect.click();await wait(page,'connect');await connect.getByText(/正在连接服务商/).waitFor();
    await exerciseFault(page,'c-d69ab7eb90633e2cf4',async()=>{
      await reject(page,'connect','Synthetic provider integrity failure');await toast(page).filter({hasText:'Synthetic provider integrity failure'}).waitFor();
      assert(await connect.isEnabled());assert.equal(await composer(page).inputValue(),'Original provider fixture draft');
    });
    await page.evaluate(()=>{window.__test.fault.holdConnect=false;});await connectAgent(page);await openOptions(page);
    const importList=page.getByTestId('agent-import-existing');await importList.click();await wait(page,'directory');
    await page.getByText('读取会话目录中…',{exact:true}).waitFor();
    await exerciseFault(page,'c-d8044e055455ab3996',async()=>{
      await reject(page,'directory','Synthetic import directory unavailable');await toast(page).filter({hasText:'Synthetic import directory unavailable'}).waitFor();
      await page.getByLabel('选择外部会话导入',{exact:true}).waitFor();assert(await importList.isEnabled());
    });
    const settings=page.getByTestId('agent-context-apply'),budget=page.getByLabel('上下文预算 · tokens',{exact:true});
    await budget.fill('13000');await settings.click();await wait(page,'configure');assert(await settings.isDisabled());
    await exerciseFault(page,'c-da4f5e78337292cd10',async()=>{
      await reject(page,'configure','Synthetic configuration refused');await toast(page).filter({hasText:'Synthetic configuration refused'}).waitFor();
      assert(await settings.isEnabled());assert.equal(await budget.inputValue(),'13000');
    });
    await settings.click();await wait(page,'configure');
    await exerciseFault(page,'c-5e77c4ca9bdc2e4304',async()=>{
      await resolve(page,'configure',{studioRecovery:{status:'required',oldThreadId:'fixture-thread'}});
      await page.getByTestId('conversation-recovery').getByRole('button',{name:'重新建立对话连接',exact:true}).waitFor();
      assert.equal(await composer(page).inputValue(),'Original provider fixture draft');
    });
    const rpc=await requestLog(page,'agent.rpc');assert.deepEqual(rpc.find(call=>call.method==='thread/list').params,{limit:20});
    assert((await requestLog(page,'agent.configure')).every(call=>call.provider==='codex'&&call.preferences.contextWindow===13000));
  });

  await localCheck(check,out,'provider-login-block-and-disconnect',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault;
      f.handler=(method)=>{
        if(method==='agent.connect')return f.wait('connect');
        if(method==='agent.account'&&f.accountAmbiguous)return f.reply({metadataUnavailable:true,modelAccess:'not_run'});
      };
      f.accountAmbiguous=true;
      return window.renderTest('Agent',f.agentProps);
    });
    await openOptions(page);await page.getByTestId('agent-provider').selectOption('kimi');
    await page.waitForFunction(()=>document.querySelector('[data-testid=agent-provider]')?.value==='kimi');
    await composer(page).fill('Keep input during login checks');const connect=page.getByTestId('agent-connect');
    await connect.click();await wait(page,'connect');await connect.getByText(/正在连接服务商/).waitFor();
    await exerciseFault(page,'c-6af7796e830d11e069',async()=>{
      await reject(page,'connect','authentication could not be confirmed for the existing provider');
      await page.getByTestId('agent-login-required').getByRole('button',{name:'打开账号与 API',exact:true}).waitFor();
      assert.equal(await composer(page).inputValue(),'Keep input during login checks');
    });
    await page.evaluate(()=>{window.__test.fault.accountAmbiguous=false;});
    await connect.click();await wait(page,'connect');await resolve(page,'connect',{tools:{status:'ready',count:1}});await connect.waitFor({state:'hidden'});
    await page.evaluate(()=>window.__test.fault.emit('studio/codexDisconnected',{}, {provider:'codex'}));assert.equal(await connect.isVisible(),false);
    await exerciseFault(page,'c-e9eea8815066aef3b8',async()=>{
      await page.evaluate(()=>window.__test.fault.emit('studio/codexDisconnected',{}, {provider:'kimi'}));
      await connect.waitFor();assert(await connect.isEnabled());assert.equal(await composer(page).inputValue(),'Keep input during login checks');
      assert.equal(await page.getByTestId('agent-work-state').count(),0);
    });
  });

  await localCheck(check,out,'provider-reconnect-original-terminal',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault;
      f.handler=(method)=>method==='agent.connect'&&f.reconnect?f.wait('reconnect'):undefined;
      return window.renderTest('Agent',{...f.agentProps,computeResource:{kind:'ssh-terminal',status:'selected',selectionId:'fixture-resource',sessionId:'fixture-terminal',profileId:'fixture-profile',profileVersion:1,alive:true,agentReady:true,operator:'agent',authentication:'verified'}});
    });
    await connectAgent(page);await openOptions(page);const reconnect=page.getByTestId('agent-ssh-reconnect');await reconnect.waitFor();
    await page.evaluate(()=>{window.__test.fault.reconnect=true;});
    await exerciseFault(page,'c-1a7d3e9fe970d17c89',async()=>{
      await reconnect.click();await wait(page,'reconnect');assert(await reconnect.isDisabled());
      assert.deepEqual((await requestLog(page,'agent.connect')).at(-1),{provider:'codex',repairTools:false});
    });
    await resolve(page,'reconnect',{tools:{status:'ready',count:1,scope:'terminal-only'}});await reconnect.waitFor({state:'hidden'});
  });
}

async function composerFaults(check,out){
  await localCheck(check,out,'composer-restore-draft-and-preview',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault,original={id:'codex:fixture-unbound',provider:'codex',threadId:'fixture-unbound',name:'Synthetic saved conversation',projectId:null,taskId:null};
      localStorage.setItem('studio.conversation',original.id);
      const file={id:'90aedc46-7473-4c23-b161-7a309c3cca61',name:'synthetic-notes.txt',kind:'text',mimeType:'text/plain',size:8};
      localStorage.setItem('studio.composer.v1.'+JSON.stringify(['codex','thread',original.threadId]),JSON.stringify({version:1,text:'Saved draft with fixture attachment',files:[file]}));
      f.handler=(method,data)=>{
        if(method==='agent.rpc'&&data.method==='thread/resume')return f.wait('resume');
        if(method==='agent.rpc'&&data.method==='thread/read')return f.reply({model:'fixture-model',thread:{id:original.threadId,turns:[]}});
        if(method==='conversation.remember')return f.reply(original);
        if(method==='agent.attachments.preview')return f.wait('preview');
      };
      return window.renderTest('Agent',f.agentProps);
    });
    await connectAgent(page);const restore=page.getByTestId('agent-restore-draft');await restore.waitFor();
    await exerciseFault(page,'c-5e547ee70e74ebf9a0',async()=>{
      await restore.click();await wait(page,'resume');await pageReading(page).waitFor();
      const resumed=(await requestLog(page,'agent.rpc')).filter(call=>call.method==='thread/resume');
      assert.deepEqual(resumed.map(call=>call.params.threadId),['fixture-unbound']);
    });
    await resolve(page,'resume',{model:'fixture-model',thread:{id:'fixture-unbound',turns:[]}});await historyState(page).waitFor({state:'hidden'});
    const file=page.getByTestId('chat-file-chip').getByRole('button',{name:'synthetic-notes.txt',exact:true});
    await file.click();await wait(page,'preview');
    await exerciseFault(page,'c-07ecf3f9c0d0579c45',async()=>{
      await reject(page,'preview','Synthetic attachment preview denied');await waitErrors(page);
      assert.equal(await composer(page).inputValue(),'Saved draft with fixture attachment');
      assert.equal(await page.getByTestId('chat-file-preview').count(),0);assert(await file.isEnabled());
      assert.deepEqual((await requestLog(page,'agent.attachments.preview')).map(call=>[call.provider,call.threadId,call.id]),[['codex','fixture-unbound','90aedc46-7473-4c23-b161-7a309c3cca61']]);
    });
  });

  await localCheck(check,out,'codex-import-choice-and-evidence',async page=>{
    await page.evaluate(async()=>{
      const {default:CodexEnvImportDialog}=await import('/frontend/features/conversations/CodexEnvImportDialog.tsx');
      const {EvidenceSelection,EvidenceConversation}=await import('/frontend/features/conversations/EvidenceSelection.tsx');
      const f=window.__test.fault,requestId='fixture-codex-env';
      f.handler=(method)=>{
        if(method==='codex.envImport.pending')return f.reply({requestId,sourceState:'available',hasSystemProxy:false,hasModelDefaults:true});
        if(method==='codex.envImport.decide'||method==='chat.evidence.stage')return f.wait(method);
      };
      const h=window.React.createElement;
      window.renderWithProviders(h('section',{className:'page'},h(CodexEnvImportDialog),h(EvidenceConversation.Provider,
        {value:{provider:'codex',threadId:'fixture-evidence',name:'Synthetic evidence conversation'}},
        h(EvidenceSelection,{source:{kind:'log',runId:'fixture-run',target:'local'},text:'first fixture line\nsecond fixture line\nthird fixture line'}))));
    });
    const dialog=page.getByRole('dialog',{name:'首次启动 Codex'}),save=dialog.getByRole('button',{name:'继续启动',exact:true});
    const defaults=dialog.getByRole('checkbox',{name:'沿用本机默认模型和推理强度',exact:true});await defaults.check();
    await save.click();await wait(page,'codex.envImport.decide');assert(await defaults.isDisabled());
    await exerciseFault(page,'c-57c43f45b626bac17a',async()=>{
      await reject(page,'codex.envImport.decide',"Error invoking remote method 'codex.envImport.decide': Error: Synthetic import choice unavailable");
      await dialog.getByText('Synthetic import choice unavailable',{exact:true}).waitFor();assert(await save.isEnabled());assert(await defaults.isChecked());
      assert.deepEqual(await requestLog(page,'codex.envImport.decide'),[{requestId:'fixture-codex-env',mode:'proxy',useModelDefaults:true,useSystemProxy:false}]);
    });
    await dialog.getByRole('button',{name:'取消',exact:true}).click();await wait(page,'codex.envImport.decide');
    await resolve(page,'codex.envImport.decide',{cancelled:true});
    await page.evaluate(()=>window.__test.fault.emit('studio/codexEnvImport',{prompt:null}));await dialog.waitFor({state:'hidden'});
    const evidence=page.getByTestId('chat-evidence');await evidence.locator('summary').click();
    const first=evidence.getByRole('spinbutton',{name:'起始行',exact:true}),last=evidence.getByRole('spinbutton',{name:'结束行',exact:true});
    await last.fill('2');await first.fill('2');const comment=evidence.getByRole('textbox');await comment.fill('Please keep the selected fixture evidence');
    const add=evidence.getByRole('button',{name:'把所选行加入草稿',exact:true});await add.click();await wait(page,'chat.evidence.stage');
    await exerciseFault(page,'c-55432e3c39286778fb',async()=>{
      await reject(page,'chat.evidence.stage','Synthetic evidence revision changed');await evidence.getByText('Synthetic evidence revision changed',{exact:true}).waitFor();
      assert(await add.isEnabled());assert.equal(await first.inputValue(),'2');assert.equal(await last.inputValue(),'2');
      assert.equal(await comment.inputValue(),'Please keep the selected fixture evidence');
      assert.deepEqual((await requestLog(page,'chat.evidence.stage')).map(call=>[call.provider,call.threadId,call.source.runId,call.selection]),
        [['codex','fixture-evidence','fixture-run',{firstLine:2,lastLine:2}]]);
    });
  });

  await localCheck(check,out,'composer-workspace-observation-retry',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault;let reads=0;
      f.handler=(method)=>method==='compute.managed.snapshot'?f.wait('managed-'+(++reads)):undefined;
      return window.renderTest('App');
    });
    await wait(page,'managed-1');await reject(page,'managed-1');
    await page.getByTestId('composer-approval').click();await page.getByTestId('composer-approval-full').click();
    const popup=page.getByTestId('composer-approval-menu');await popup.getByText('无法读取计算资源状态。',{exact:true}).waitFor();
    await exerciseFault(page,'c-1c300c24d827f72b4f',async()=>{
      await popup.getByRole('button',{name:'重试',exact:true}).click();await wait(page,'managed-2');
      await resolve(page,'managed-2',{resources:[],conversations:[],sources:[],notices:[]});
      await popup.getByText('请先在「计算资源」连接 SSH 并确认工作区。',{exact:true}).waitFor();
      assert.deepEqual(await requestLog(page,'compute.managed.snapshot'),[{},{}]);
    });
    assert(await page.getByTestId('composer-approval-save').isDisabled());
  });
}

const stop=page=>page.getByTestId('agent-stop');
const work=page=>page.getByTestId('agent-work-state');
const rpc=(page,name)=>requestLog(page,'agent.rpc').then(calls=>calls.filter(call=>call.method===name));
const emit=(page,method,params,fields)=>page.evaluate(({method,params,fields})=>window.__test.fault.emit(method,params,fields),{method,params,fields});
const send=async(page,text)=>{await composer(page).fill(text);await page.getByRole('button',{name:'发送',exact:true}).click();};
const threadId='fixture-thread',turnId='fixture-turn',nextTurnId='fixture-turn-next';
const turnCompleted=(page,id=turnId)=>emit(page,'turn/completed',{threadId,turn:{id,status:'interrupted'}});
const waitTurnAccepted=page=>page.waitForFunction(()=>document.querySelector('.composer textarea')?.value==='');

async function turnFaults(check,out){
  await localCheck(check,out,'turn-prepare-submit-stop-and-recovery',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault;
      f.handler=(method,data)=>{
        if(method==='agent.rpc'&&data.method==='thread/start'&&f.failPreparation)return f.wait('prepare');
        if(method==='agent.rpc'&&data.method==='turn/start')return f.wait('submit');
      };
      f.failPreparation=true;
      return window.renderTest('App');
    });
    await connectAgent(page);await send(page,'Prepare this ordinary fixture chat');await wait(page,'prepare');
    await work(page).getByText('正在准备消息…',{exact:true}).waitFor();
    await exerciseFault(page,'c-937a8570ecaa9c1ab7',async()=>{
      await reject(page,'prepare','Synthetic preparation failed');await toast(page).filter({hasText:'Synthetic preparation failed'}).waitFor();
      assert.equal(await composer(page).inputValue(),'Prepare this ordinary fixture chat');assert.equal((await rpc(page,'turn/start')).length,0);
    });
    await page.evaluate(()=>{window.__test.fault.failPreparation=false;});
    await send(page,'Original optimistic fixture');await wait(page,'submit');
    const log=page.getByRole('log');await log.getByText('Original optimistic fixture',{exact:true}).waitFor();
    await exerciseFault(page,'c-b75127a5e0a170b06a',async()=>{
      await resolve(page,'submit',{});await log.getByText('Original optimistic fixture',{exact:true}).waitFor({state:'hidden'});
      await toast(page).filter({hasText:'Agent did not acknowledge the submitted message'}).waitFor();
      assert.equal(await composer(page).inputValue(),'Original optimistic fixture');
    });
    await send(page,'Stop while receipt is unknown');await wait(page,'submit');await stop(page).click();
    await work(page).getByText('正在确认提交，随后停止…',{exact:true}).waitFor();
    await exerciseFault(page,'c-cd97ed0ef7d2525ad8',async()=>{
      await reject(page,'submit','Synthetic no turn receipt while waiting to stop');
      await toast(page).filter({hasText:'Synthetic no turn receipt while waiting to stop'}).waitFor();
      await stop(page).waitFor({state:'hidden'});assert.equal(await composer(page).inputValue(),'Stop while receipt is unknown');
      assert.equal((await rpc(page,'turn/interrupt')).length,0);
    });
    await send(page,'Original thread requires recovery');await wait(page,'submit');
    await exerciseFault(page,'c-fbef6ff95b34469ce9',async()=>{
      await resolve(page,'submit',{studioRecovery:{status:'required',oldThreadId:threadId}});
      await page.getByTestId('conversation-recovery').getByRole('button',{name:'重新建立对话连接',exact:true}).waitFor();
      assert.equal(await composer(page).inputValue(),'Original thread requires recovery');
      assert.equal((await rpc(page,'turn/start')).length,3);
    });
  });

  await localCheck(check,out,'running-retrying-and-recheck-stop',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault;
      let count=0;
      f.handler=(method,data)=>{
        if(method==='agent.rpc'&&data.method==='turn/start')return f.reply({turn:{id:count++?'fixture-turn-next':'fixture-turn'}});
        if(method==='agent.rpc'&&data.method==='turn/interrupt')return f.wait('interrupt');
      };
      return window.renderTest('App');
    });
    await connectAgent(page);await send(page,'Running fixture that can be interrupted');await waitTurnAccepted(page);await work(page).getByText('Agent 正在工作',{exact:true}).waitFor();
    const pending=async()=>{await stop(page).click();await wait(page,'interrupt');await work(page).getByText('等待服务确认停止…',{exact:true}).waitFor();};
    await exerciseFault(page,'c-405c5e544607e43417',pending);
    await reject(page,'interrupt','Synthetic stop lost');await work(page).getByText('停止结果待确认',{exact:true}).waitFor();
    await exerciseFault(page,'c-74a876fbc44222bf7d',pending);
    await resolve(page,'interrupt',{});await turnCompleted(page);await stop(page).waitFor({state:'hidden'});
    await send(page,'Retrying fixture that can be interrupted');
    await waitTurnAccepted(page);
    await emit(page,'error',{threadId,turnId:nextTurnId,willRetry:true,error:{message:'Synthetic model reconnect'}});
    await work(page).getByText('正在重新连接模型服务…',{exact:true}).waitFor();
    await exerciseFault(page,'c-c5303400d112723e71',pending);
    await resolve(page,'interrupt',{});await turnCompleted(page,nextTurnId);await stop(page).waitFor({state:'hidden'});
    const interrupted=(await rpc(page,'turn/interrupt')).map(call=>call.params);
    assert.deepEqual(interrupted,[{threadId,turnId},{threadId,turnId},{threadId,turnId:nextTurnId}]);
  });

  await localCheck(check,out,'question-and-approval-replies',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault;
      let count=0;
      f.handler=(method,data)=>{
        if(method==='agent.respond')return f.wait('respond');
        if(method==='agent.rpc'&&data.method==='turn/start')return f.reply({turn:{id:count++?'fixture-turn-next':'fixture-turn'}});
        if(method==='agent.rpc'&&data.method==='turn/interrupt')return f.wait('interrupt');
      };
      return window.renderTest('App');
    });
    await connectAgent(page);await send(page,'Fixture interaction requiring a question');await waitTurnAccepted(page);await stop(page).waitFor();
    const questionId='question-fixture',permissionsId='permissions-fixture',commandId='command-fixture';
    const card=id=>page.getByTestId('agent-question-request').and(page.locator(`[data-request-id="${id}"]`));
    await emit(page,'item/tool/requestUserInput',{threadId,turnId,questions:[{id:'purpose',question:'Fixture question'}]},{id:questionId});
    const question=card(questionId);await question.waitFor();
    const answer=question.getByTestId('agent-question-input');await answer.fill('My original fixture answer');
    await question.getByTestId('agent-question-submit').click();await wait(page,'respond');
    assert.equal(await question.getAttribute('aria-busy'),'true');
    await exerciseFault(page,'c-9a268e412884c68ce3',async()=>{
      await reject(page,'respond','Synthetic answer send failure');await toast(page).filter({hasText:'Synthetic answer send failure'}).waitFor();
      assert.equal(await answer.inputValue(),'My original fixture answer');assert(await question.getByTestId('agent-question-submit').isEnabled());
      assert.deepEqual((await requestLog(page,'agent.respond')).at(-1),{provider:'codex',threadId,id:questionId,result:{answers:{purpose:{answers:['My original fixture answer']}}}});
    });
    await toast(page).getByRole('button',{name:'关闭通知',exact:true}).click();
    await exerciseFault(page,'c-2c02083c01f7dd5264',async()=>{
      await stop(page).click();await wait(page,'interrupt');assert(await stop(page).isDisabled());
      assert.deepEqual((await rpc(page,'turn/interrupt')).at(-1).params,{threadId,turnId});
    });
    await resolve(page,'interrupt',{});await turnCompleted(page);await question.waitFor({state:'hidden'});
    await send(page,'Fixture interaction requiring permission');await waitTurnAccepted(page);await stop(page).waitFor();
    const permissions={fileSystem:{read:['/fixture/input']}};
    await emit(page,'item/permissions/requestApproval',{threadId,turnId:nextTurnId,permissions,reason:'Fixture permission request'},{id:permissionsId});
    const permission=card(permissionsId);await permission.waitFor();
    await exerciseFault(page,'c-91707cbb76ea1b0d41',async()=>{
      await permission.getByRole('button',{name:'本轮允许所示权限',exact:true}).click();await wait(page,'respond');
      assert.equal(await permission.getAttribute('aria-busy'),'true');
      assert.deepEqual((await requestLog(page,'agent.respond')).at(-1),{provider:'codex',threadId,id:permissionsId,result:{permissions,scope:'turn'}});
    });
    await resolve(page,'respond',{});await permission.waitFor({state:'hidden'});
    await emit(page,'item/commandExecution/requestApproval',{threadId,turnId:nextTurnId,command:'fixture command',reason:'Fixture command review'},{id:commandId});
    const command=card(commandId);await command.waitFor();
    const once=command.getByRole('button',{name:'允许一次',exact:true});
    await exerciseFault(page,'c-685aa0078f0ccf0a00',async()=>{
      await once.click();await wait(page,'respond');assert.equal(await command.getAttribute('aria-busy'),'true');
      assert.deepEqual((await requestLog(page,'agent.respond')).at(-1),{provider:'codex',threadId,id:commandId,result:{decision:'accept'}});
    });
    await exerciseFault(page,'c-46b0f03ec6de4d7a90',async()=>{
      await reject(page,'respond','Synthetic permission reply unavailable');await toast(page).filter({hasText:'Synthetic permission reply unavailable'}).waitFor();
      assert(await once.isEnabled());await command.getByText('fixture command',{exact:true}).waitFor();
    });
    await toast(page).getByRole('button',{name:'关闭通知',exact:true}).click();
    await command.getByRole('button',{name:'拒绝',exact:true}).click();await wait(page,'respond');
    assert.deepEqual((await requestLog(page,'agent.respond')).at(-1),{provider:'codex',threadId,id:commandId,result:{decision:'decline'}});
    await resolve(page,'respond',{});await command.waitFor({state:'hidden'});
  });
}

async function queueFixture(page){
  await page.evaluate(()=>{
    const f=window.__test.fault,owner={provider:'codex',threadId:'fixture-thread'};
    let revision=0;
    f.queue=(items=[],pause=null,after=null)=>({...owner,revision:++revision,items,pause,after});
    f.publish=(items=[],pause=null,after=null)=>f.emit('studio/agentQueueChanged',f.queue(items,pause,after));
    f.item={id:'fixture-queue-id',text:'Original queued fixture',status:'queued',steerable:true};
    f.handler=(method,data)=>{
      if(method==='agent.queue')return data.action==='read'?f.reply({queue:f.queue()}):f.wait('queue-'+data.action);
      if(method==='agent.rpc'&&data.method==='turn/interrupt')return f.wait('interrupt');
    };
    return window.renderTest('Agent',f.agentProps);
  });
  await connectAgent(page);await send(page,'Original active fixture');await page.getByTestId('agent-queue').waitFor();
  await page.waitForFunction(()=>window.__test.fault.requests.some(call=>call.method==='agent.queue'&&call.data.action==='read'));
}

const queued=page=>page.getByTestId('agent-queued-message');
const queueBox=page=>page.getByTestId('agent-follow-up-queue');
const queueRequests=(page,action)=>requestLog(page,'agent.queue').then(calls=>calls.filter(call=>call.action===action));
const publishQueue=(page,status,pause=null,after=null)=>page.evaluate(({status,pause,after})=>{
  const f=window.__test.fault;f.publish([{...f.item,status}],pause,after);
},{status,pause,after});
const queueReceipt=(page,name,status,pause=null)=>page.evaluate(({name,status,pause})=>{
  const f=window.__test.fault,source=f.gates['queue-'+name];delete f.gates['queue-'+name];
  source.resolve({queue:f.queue([{...f.item,status}],pause),admitted:name==='enqueue'});
},{name,status,pause});

async function queueFaults(check,out){
  await localCheck(check,out,'queue-admission-mutate-pause-resume',async page=>{
    await queueFixture(page);
    const queueButton=page.getByTestId('agent-queue'),draft='Fixture pending admission';
    await composer(page).fill(draft);await queueButton.click();await wait(page,'queue-enqueue');assert(await queueButton.isDisabled());
    await exerciseFault(page,'c-1cd6985b759b1d152c',async()=>{
      await reject(page,'queue-enqueue','Synthetic queue admission did not acknowledge');
      await page.getByText(/Synthetic queue admission did not acknowledge/).waitFor();
      assert.equal(await composer(page).inputValue(),draft);assert.equal(await queued(page).count(),0);
    });
    await queueButton.click();await wait(page,'queue-enqueue');
    const admissions=await queueRequests(page,'enqueue');assert.equal(admissions.length,2);
    assert.equal(admissions[0].item.id,admissions[1].item.id);
    assert.equal(admissions[0].after,turnId);
    await page.evaluate(()=>{
      const f=window.__test.fault,last=f.requests.filter(call=>call.method==='agent.queue'&&call.data.action==='enqueue').at(-1).data;
      f.item={...last.item,status:'queued',steerable:true};
    });
    await queueReceipt(page,'enqueue','queued');await queued(page).getByText(draft,{exact:true}).waitFor();
    await exerciseFault(page,'c-49c02252df13b5e13e',async()=>{
      await publishQueue(page,'queued','changed',turnId);await queueBox(page).getByText('发送环境已变化，可以把消息移回草稿。',{exact:true}).waitFor();
      assert.equal(await queued(page).getAttribute('data-status'),'queued');
    });
    await emit(page,'turn/completed',{threadId,turn:{id:turnId,status:'completed'}});await stop(page).waitFor({state:'hidden'});
    const remove=page.getByTestId('agent-queued-remove');await remove.click();await wait(page,'queue-remove');assert(await remove.isDisabled());
    await exerciseFault(page,'c-4f5a8d8d26f0ed92ca',async()=>{
      await reject(page,'queue-remove','Synthetic queue mutation failed');await page.getByText(/Synthetic queue mutation failed/).waitFor();
      await queued(page).getByText(draft,{exact:true}).waitFor();assert(await remove.isEnabled());
      assert.equal((await queueRequests(page,'remove'))[0].id,admissions[0].item.id);
    });
    const resume=page.getByTestId('agent-resume-queue');await resume.waitFor();
    await exerciseFault(page,'c-862eb17b9af2a11bdd',async()=>{
      await resume.click();await wait(page,'queue-resume');assert.deepEqual(await queueRequests(page,'resume'),[{provider:'codex',threadId,action:'resume'}]);
      await resume.click();assert.equal((await queueRequests(page,'resume')).length,1);
    });
    await queueReceipt(page,'resume','queued');await resume.waitFor({state:'hidden'});
  });

  await localCheck(check,out,'queue-unknown-delivery-and-check',async page=>{
    await queueFixture(page);
    await publishQueue(page,'submitting');
    const sending=queueBox(page).getByText('正在发送排队消息…',{exact:true});await sending.waitFor();
    await exerciseFault(page,'c-ed689caa0e74e9155d',async()=>{
      await publishQueue(page,'unconfirmed','unconfirmed');
      await page.getByTestId('agent-queued-reconcile').waitFor();assert.equal(await queued(page).getAttribute('data-status'),'unconfirmed');
      assert.equal(await page.getByTestId('agent-resume-queue').count(),0);
    });
    const reconcile=page.getByTestId('agent-queued-reconcile');await reconcile.click();await wait(page,'queue-reconcile');assert(await reconcile.isDisabled());
    await exerciseFault(page,'c-6b2c88a9f1522985f3',async()=>{
      await queueReceipt(page,'reconcile','unconfirmed','unconfirmed');await page.getByText('未找到可核对的投递回执，消息仍保留。',{exact:true}).waitFor();
      assert.equal(await queued(page).getAttribute('data-status'),'unconfirmed');assert.equal(await page.getByTestId('agent-resume-queue').count(),0);
      assert.deepEqual(await queueRequests(page,'reconcile'),[{provider:'codex',threadId,action:'reconcile',id:'fixture-queue-id'}]);
    });
    await publishQueue(page,'queued','changed');await queueBox(page).getByText('发送环境已变化，可以把消息移回草稿。',{exact:true}).waitFor();
    await exerciseFault(page,'c-648ccfb4f1168c7880',async()=>{
      await publishQueue(page,'unconfirmed','unconfirmed');await queueBox(page).getByText('有消息的发送结果待核对，队列已暂停。',{exact:true}).waitFor();
      await reconcile.waitFor();assert(await page.getByTestId('agent-queued-to-draft').isEnabled());assert.equal(await page.getByTestId('agent-resume-queue').count(),0);
      assert.equal((await rpc(page,'turn/start')).length,1);
    });
  });

  for(const phase of ['active-reply','preparing'])await localCheck(check,out,'queue-stop-'+phase,async page=>{
    await queueFixture(page);
    if(phase==='preparing'){
      await emit(page,'turn/completed',{threadId,turn:{id:turnId,status:'completed'}});await stop(page).waitFor({state:'hidden'});
    }
    await publishQueue(page,phase==='preparing'?'preparing':'submitting');
    await queueBox(page).getByText('正在发送排队消息…',{exact:true}).waitFor();
    await exerciseFault(page,'c-8cada320d3218e68af',async()=>{
      await stop(page).click();await wait(page,'queue-pause');
      const preparing=phase==='preparing';
      assert.deepEqual(await queueRequests(page,'pause'),[{provider:'codex',threadId,action:'pause',stop:preparing}]);
      if(preparing)assert.equal((await rpc(page,'turn/interrupt')).length,0);
      else{await wait(page,'interrupt');assert.deepEqual((await rpc(page,'turn/interrupt')).at(-1).params,{threadId,turnId});await resolve(page,'interrupt',{});}
      await queueReceipt(page,'pause','queued','stopped');await queueBox(page).getByText('队列已暂停。',{exact:true}).waitFor();
    });
  });
}

async function toolRecoveryFaults(check,out){
  await localCheck(check,out,'original-workflow-worker-recovery',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault,test=window.__test;
      const task={id:'fixture-original-flow',provider:'codex',threadId:'fixture-bound',projectId:'project',name:'Fixture bound workflow',workflowVersion:2,parameters:{},parameterRevision:1,steps:[],artifacts:[],updatedAt:1};
      const conversation={id:'codex:fixture-bound',provider:'codex',threadId:'fixture-bound',projectId:'project',taskId:task.id,name:'Fixture bound conversation'};
      test.task=task;test.conversation=conversation;test.offline=true;
      localStorage.setItem('studio.conversation',conversation.id);
      f.handler=(method,data)=>{
        if(method==='conversation.list')return f.reply([conversation]);
        if(['conversation.select','conversation.remember'].includes(method))return f.reply(conversation);
        if(method==='task.list')return f.reply([task]);
        if(['worker.restore','worker.status'].includes(method))return f.reply({status:'disconnected',reason:'original_unavailable'});
        if(method==='agent.connect')return f.reply({tools:{status:'blocked',count:0,managedCompute:true,workflowBound:true,managedTools:{status:'ready',count:1}}});
        if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return f.reply({thread:{id:conversation.threadId,turns:[]},model:'fixture-model'});
        if(method==='compute.connection.plan')return f.wait('worker-guide');
      };
      return window.renderTest('App');
    });
    await openOptions(page);
    const worker=page.getByRole('button',{name:'恢复原作业服务',exact:true});await worker.waitFor();
    await exerciseFault(page,'c-02527a0d277c257f17',async()=>{
      await worker.click();await wait(page,'worker-guide');await page.getByTestId('compute-connection-guide').waitFor();
      const request=(await requestLog(page,'compute.connection.plan')).at(-1);
      assert.equal(request.taskId,'fixture-original-flow');
      assert.equal((await requestLog(page,'worker.connect')).length,0);
    },'选择原流程，恢复入口打开同一流程的计算资源连接向导；与画布归入计算资源组的恢复入口相同。');
    await reject(page,'worker-guide','Synthetic original service remains unavailable');
  });

  await localCheck(check,out,'review-prepared-tool-on-original-resource',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault;
      const resource={profileId:'fixture-tool',profileVersion:2,name:'Fixture science resource',key:'fixture-resource',kind:'ssh',current:true,target:'fixture.invalid',connectionId:null,managedId:null,master:{status:'offline'},service:{status:'offline',kind:'private'},channels:[],terminals:[],projectPolicies:[],capacity:null};
      f.handler=(method)=>{
        if(method==='compute.console.snapshot')return f.reply({checkedAt:1700000000000,observation:'complete',resources:[resource],standalone:[],projects:[]});
        if(method==='tools.resource.list')return f.reply({setups:[],targets:[],tools:[],resource_id:'ssh:fixture-tool'});
      };
      return window.renderTest('App');
    });
    await page.locator('nav.sidebar').getByTestId('navigate-compute-resources').click();
    await page.getByTestId('resource-configure-tools').click();
    const dialog=page.getByRole('dialog').filter({hasText:'Fixture science resource'});
    await dialog.getByRole('button',{name:/安装新工具/}).click();
    await dialog.getByTestId('resource-tool-discuss').click();await dialog.waitFor({state:'hidden'});
    const review=page.getByTestId('agent-resource-tool-review');await review.waitFor();
    await exerciseFault(page,'c-49c67c0f19e1ffac5c',async()=>{
      await review.click();await dialog.waitFor();await dialog.getByTestId('resource-tool-discuss').waitFor();
      const lists=await requestLog(page,'tools.resource.list');assert.equal(lists.length,2);
      assert(lists.every(call=>call.resource_id==='ssh:fixture-tool'&&call.profile_version===2));
      assert.equal((await requestLog(page,'tools.resource.plan')).length,0);
    });
  });

  await localCheck(check,out,'history-tool-detail-error-and-retry',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault,record={id:'codex:tool-history',provider:'codex',threadId:'tool-history',name:'Original tool history',taskId:null,projectId:null};
      window.studio.conversationHistory=true;
      localStorage.setItem('studio.conversation',record.id);
      f.handler=(method,data)=>{
        if(method==='conversation.list')return f.reply([record]);
        if(['conversation.select','conversation.remember'].includes(method))return f.reply(record);
        if(method==='conversation.history.page')return f.reply({conversation:record,turns:[{id:'tool-turn',items:[{id:'saved-tool',type:'commandExecution',command:'fixture command',status:'completed',studioDetail:true}]}],bookmarks:[],before:null,atLatest:true});
        if(method==='conversation.history.detail')return f.wait('detail');
        if(method==='agent.rpc'&&data.method==='thread/resume')return f.reply({thread:{id:record.threadId,turns:[]},model:'fixture-model'});
      };
      return window.renderTest('App');
    });
    const detail=page.locator('summary').filter({hasText:'查看工具详情'});
    if(!await detail.isVisible()){
      const group=page.getByRole('log').locator('details > summary').first();await group.click();
    }
    await detail.click();await wait(page,'detail');await page.getByText('正在读取工具详情…',{exact:true}).waitFor();
    await exerciseFault(page,'c-8af22910354a0fb3e0',async()=>{
      await reject(page,'detail','Synthetic tool history detail unavailable');await toast(page).filter({hasText:'Synthetic tool history detail unavailable'}).waitFor();
      await detail.click();await detail.click();await wait(page,'detail');
      const requests=await requestLog(page,'conversation.history.detail');
      assert.deepEqual(requests,[{conversationId:'codex:tool-history',turnId:'tool-turn',itemId:'saved-tool'},{conversationId:'codex:tool-history',turnId:'tool-turn',itemId:'saved-tool'}]);
    });
    await resolve(page,'detail',{id:'saved-tool',type:'commandExecution',command:'fixture command',status:'completed',aggregatedOutput:'Synthetic retried details'});
    await page.getByRole('log').getByText(/Synthetic retried details/).waitFor();
  });
}

export async function faultChatCases({check,out}){
  await localCheck(check,out,'new-no-original-retry',async page=>{
    await selectionFixture(page,false);await startNew(page);
    await exerciseFault(page,'c-b8d53ff2800edb3866',async()=>{
      await reject(page,'new');await page.getByText('新对话尚未准备好，请重试。',{exact:true}).waitFor();
      assert(await page.locator('.agent-panel').getByRole('button',{name:'重试',exact:true}).isEnabled());
      assert.deepEqual(await requestLog(page,'conversation.select'),[{new:true}]);
    });
    await page.locator('.agent-panel').getByRole('button',{name:'重试',exact:true}).click();await wait(page,'new');
    await resolve(page,'new',{fresh:true});await historyState(page).waitFor({state:'hidden'});
    assert.deepEqual(await requestLog(page,'conversation.select'),[{new:true},{new:true}]);
  });

  for(const outcome of ['success','fail'])await localCheck(check,out,'new-original-restore-'+outcome,async page=>{
    await selectionFixture(page,true);
    await page.evaluate(()=>{window.__test.fault.holdRestore=true;});
    await startNew(page);
    await exerciseFault(page,'c-074d68dce28fbba2b2',async()=>{
      await reject(page,'new');await wait(page,'restore');await toast(page).filter({hasText:fixtureError}).waitFor();
      assert.deepEqual((await requestLog(page,'conversation.select')).at(-1),{id:'codex:original-test'});
    });
    if(outcome==='fail'){
      await exerciseFault(page,'c-171d336774aa55373d',async()=>{
        await reject(page,'restore','Synthetic original restore rejected');
        await page.getByText('新对话尚未准备好，请重试。',{exact:true}).waitFor();
        assert(await page.locator('.agent-panel').getByRole('button',{name:'重试',exact:true}).isEnabled());
        assert((await requestLog(page,'conversation.select')).every(call=>call.new===true||call.id==='codex:original-test'));
      });
    }else{
      const original=await page.evaluate(()=>{const f=window.__test.fault;f.holdHistory=true;return f.record;});
      await exerciseFault(page,'c-4793c789a03f95cf72',async()=>{
        await resolve(page,'restore',original);await wait(page,'history');await pageReading(page).waitFor();
      });
      await resolve(page,'history',{model:'fixture-model',thread:{id:original.threadId,turns:[]}});
      await historyState(page).waitFor({state:'hidden'});
      assert.equal(await composer(page).inputValue(),'Saved test draft');
    }
  });

  await localCheck(check,out,'history-query-stale-error-retry',async page=>{
    await page.evaluate(()=>{
      const f=window.__test.fault;
      window.studio.conversationHistory=true;
      let count=0;
      f.handler=(method)=>method==='conversation.history.search'?f.wait('search-'+(++count)):undefined;
      return window.renderTest('App');
    });
    await page.getByRole('button',{name:'历史会话',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'历史会话'});
    await dialog.getByRole('button',{name:'搜索聊天正文',exact:true}).click();
    const field=dialog.getByRole('searchbox',{name:'搜索聊天正文',exact:true});
    const searching=dialog.getByText('正在搜索聊天正文…',{exact:true});
    await exerciseFault(page,'c-ace3ff6dcdb2bd7aa0',async()=>{
      await field.fill('   ');assert.equal(await searching.count(),0);
      await field.fill('old terms');await searching.waitFor();await wait(page,'search-1');
      await field.fill('  new terms  ');await wait(page,'search-2');
      await reject(page,'search-1','Synthetic stale query');await searching.waitFor();
      assert.equal(await dialog.getByText('聊天搜索暂时不可用。',{exact:true}).count(),0);
    });
    await exerciseFault(page,'c-09ae5a95607c0a9763',async()=>{
      await reject(page,'search-2');await dialog.getByText('聊天搜索暂时不可用。',{exact:true}).waitFor();
      assert.equal(await field.inputValue(),'  new terms  ');
    });
    await exerciseFault(page,'c-dbcbbde727c4b23409',async()=>{
      await dialog.getByRole('button',{name:'重试',exact:true}).click();await searching.waitFor();await wait(page,'search-3');
    });
    await resolve(page,'search-3',{matches:[],unavailable:0});await dialog.getByText('没有匹配的消息',{exact:true}).waitFor();
    const requests=await requestLog(page,'conversation.history.search');
    assert.equal(requests[0].query,'old terms');assert.equal(requests[1].query.trim(),'new terms');assert.deepEqual(requests[1],requests[2]);
  });
  await sidebarFaults(check,out);
  await smallPanelFaults(check,out);
  await historyFaults(check,out);
  await providerFaults(check,out);
  await composerFaults(check,out);
  await turnFaults(check,out);
  await queueFaults(check,out);
  await toolRecoveryFaults(check,out);
}
