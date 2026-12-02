import assert from 'node:assert/strict';
import {captureState,captureTransition} from './capture.mjs';

export async function sidebarFsmCases({check}){
  await check('fsm-chat-provider-connect-and-import',async p=>{
    await p.evaluate(()=>{
      const invoke=window.studio.invoke;
      window.studio.invoke=async(m,d)=>{
        if(m==='agent.connect')return new Promise(resolve=>{window.acceptProvider=()=>resolve({tools:{status:'ready',count:1}});});
        if(m==='agent.rpc'&&d.method==='thread/list'&&window.gateImport)return new Promise(resolve=>{window.acceptImport=()=>resolve({data:[{id:'outline-thread',name:'模拟会话目录'}]});});
        return invoke(m,d);
      };
      return window.renderTest('Agent',{planningMode:false,onPlanningModeChange(){},context:'{}',onError:e=>{throw e;}});
    });
    const step=(from,to,button,action)=>captureTransition(p,{from,to,button,action});
    const connect=p.getByTestId('agent-connect');
    if(!await connect.isVisible())await p.getByTestId('agent-options').click();
    await step('chat.provider.disconnected','chat.provider.connecting','连接服务商',async()=>{await connect.click();await p.waitForFunction(()=>typeof window.acceptProvider==='function');await connect.getByText(/正在连接服务商/).waitFor();});
    await step('chat.provider.connecting','chat.provider.connected','连接成功',async()=>{await p.evaluate(()=>window.acceptProvider());await connect.waitFor({state:'hidden'});await p.getByTestId('composer-model').waitFor();});
    const options=p.getByTestId('agent-options'),start=p.getByTestId('agent-import-existing');
    if(await options.getAttribute('aria-expanded')!=='true')await options.click();
    await start.waitFor();await p.evaluate(()=>window.gateImport=true);
    await step('chat.options.open','chat.options.importing','导入已有 Agent 会话',async()=>{await start.click();await p.getByText('读取会话目录中…',{exact:true}).waitFor();});
    const choose=p.getByLabel('选择外部会话导入',{exact:true});
    await step('chat.options.importing','chat.options.import','目录请求成功',async()=>{await p.evaluate(()=>window.acceptImport());await choose.waitFor();assert(await choose.locator('option').filter({hasText:'模拟会话目录'}).count());});
    await step('chat.options.import','chat.options.open','收起会话导入',async()=>{await start.click();await choose.waitFor({state:'hidden'});});
  });
  await check('fsm-chat-workspace-and-approval-receipts',async p=>{
    await p.evaluate(async()=>{
      const {default:Approvals}=await import('/frontend/features/conversations/ConversationApprovals.tsx');
      const {default:Workspace}=await import('/frontend/features/conversations/SessionWorkspace.tsx');
      const invoke=window.studio.invoke;
      const grant={id:'test-grant',operation:'读取项目文件',lifetime:'conversation',resource:'本机测试工作区',approvedAt:1700000000000,paths:['/fixture/input']};
      window.studio.invoke=(m,d)=>{
        if(m==='conversation.approvals')return new Promise(resolve=>{window.finishApprovalRead=()=>resolve([grant]);});
        if(m==='conversation.revokeApproval')return new Promise(resolve=>{window.finishRevoke=()=>resolve([{...grant,revokedAt:1700000001000}]);});
        if(m==='compute.resourceWorkspace.session')return new Promise((resolve,reject)=>{
          window.finishWorkspace=()=>resolve({status:'verified',profileId:'test-profile',resourceId:'fixture',workspaceId:'test',path:'/fixture/project-a',checkedAt:1700000000000});
          window.failWorkspace=()=>reject(Error('Synthetic workspace read failed'));
        });
        return invoke(m,d);
      };
      const h=window.React.createElement;
      window.renderWithProviders(h('section',{className:'page'},h(Approvals,{provider:'codex',threadId:'review-thread'}),h(Workspace,{owner:'review-thread',profileId:'test-profile',active:true,busy:false,isCurrent:()=>true})));
    });
    const approvals=p.getByTestId('conversation-approvals'),workspace=p.getByTestId('agent-session-workspace');
    const run=(from,to,button,action)=>captureTransition(p,{from,to,button,action,description:'使用真实会话控件和隔离回执。'});
    await approvals.locator('summary').click();await approvals.getByText('正在读取…',{exact:true}).waitFor();
    const revoke=approvals.getByRole('button',{name:'撤销审批',exact:true});
    await run('chat.approvals.loading','chat.approvals.open','读取审批记录',async()=>{await p.evaluate(()=>window.finishApprovalRead());await revoke.waitFor();});
    await run('chat.approvals.open','chat.approvals.revoking','撤销审批',async()=>{await revoke.click();await p.waitForFunction(()=>typeof window.finishRevoke==='function');assert(await revoke.isDisabled());});
    await run('chat.approvals.revoking','chat.approvals.open','撤销回执成功',async()=>{await p.evaluate(()=>window.finishRevoke());await approvals.getByText(/已撤销/).waitFor();});
    const summary=workspace.locator('summary'),wait=workspace.getByText('正在核对…',{exact:true}),path=workspace.getByTestId('session-workspace-path');
    await run('chat.workspace.closed','chat.workspace.loading','本次计算文件在哪？',async()=>{await summary.click();await wait.waitFor();});
    await run('chat.workspace.loading','chat.workspace.error','目录读取失败',async()=>{await p.evaluate(()=>window.failWorkspace());await workspace.getByText('工作目录核对失败',{exact:true}).waitFor();});
    await run('chat.workspace.error','chat.workspace.loading','刷新状态',async()=>{await workspace.getByRole('button',{name:'刷新状态',exact:true}).click();await wait.waitFor();});
    await run('chat.workspace.loading','chat.workspace.open','目录状态回执',async()=>{await p.evaluate(()=>window.finishWorkspace());await path.getByText('/fixture/project-a',{exact:true}).waitFor();});
    await run('chat.workspace.open','chat.workspace.closed','本次计算文件在哪？',async()=>{await summary.click();await path.waitFor({state:'hidden'});});
  });
  await check('fsm-sidebar-menu-rename-move-delete',async p=>{
    await p.evaluate(()=>{
      const original=window.studio.invoke;
      const row={id:'codex:review-menu',provider:'codex',threadId:'review-menu',name:'相变路径的讨论',projectId:null,taskId:null,pinned:false};
      window.studio.invoke=async(method,data)=>{
        if(method==='conversation.list')return [row];
        if(method==='conversation.groups')return [{id:'review-group',name:'研究笔记'}];
        if(method==='conversation.rename')return new Promise(resolve=>{window.finishReviewRename=()=>{row.name=data.name;resolve({...row});};});
        if(method==='conversation.organize')return new Promise(resolve=>{window.finishReviewOrganize=()=>{Object.assign(row,data);resolve({...row});};});
        if(method==='conversation.delete')return new Promise(resolve=>{window.finishReviewDelete=()=>resolve({id:data.id,taskIds:[]});});
        return original(method,data);
      };
      return window.renderTest('App');
    });
    const menu=p.getByRole('menu'),side=p.locator('nav.sidebar');
    const row=side.locator('.conversation-row').filter({has:side.page().locator('.conversation-item')}).first();
    await row.waitFor();
    const open=async()=>{
      await row.hover();
      await captureTransition(p,{from:'chat.sidebar',to:'chat.menu.open',button:'会话菜单',action:async()=>{await row.locator('.conversation-menu-trigger').click();await menu.waitFor();}});
    };
    await open();
    const move=menu.getByRole('menuitem',{name:/移动会话到分组/});
    await captureTransition(p,{from:'chat.menu.open',to:'chat.menu.groups',button:'移动到分组',action:async()=>{await move.click();await menu.getByRole('menuitemradio',{name:'研究笔记'}).waitFor();}});
    await captureTransition(p,{from:'chat.menu.groups',to:'chat.menu.open',button:'移动到分组／左箭头返回',action:async()=>{await p.keyboard.press('ArrowLeft');await move.waitFor();}});
    const rename=p.getByRole('dialog',{name:'重命名会话'});
    await captureTransition(p,{from:'chat.menu.open',to:'chat.rename.edit',button:'重命名',action:async()=>{await menu.getByRole('menuitem',{name:/重命名会话/}).click();await rename.waitFor();}});
    const name=rename.getByRole('textbox');
    await captureTransition(p,{from:'chat.rename.edit',to:'chat.rename.edit',button:'会话简称',action:async()=>{await name.fill('路径讨论第二版');assert.equal(await name.inputValue(),'路径讨论第二版');}});
    await captureTransition(p,{from:'chat.rename.edit',to:'chat.rename.pending',button:'保存名称／Enter',action:async()=>{await name.press('Enter');await p.waitForFunction(()=>typeof window.finishReviewRename==='function');}});
    await captureTransition(p,{from:'chat.rename.pending',to:'chat.sidebar',button:'重命名回执成功',action:async()=>{await p.evaluate(()=>window.finishReviewRename());await rename.waitFor({state:'hidden'});await row.getByText('路径讨论第二版').waitFor();}});
    await open();
    await captureTransition(p,{from:'chat.menu.open',to:'chat.menu.organizePending',button:'置顶／取消置顶',description:'点击置顶后菜单关闭，保存回执在隔离测试中暂缓。',action:async()=>{await menu.getByRole('menuitem',{name:'置顶',exact:true}).click();await menu.waitFor({state:'hidden'});await p.waitForFunction(()=>typeof window.finishReviewOrganize==='function');}});
    await p.evaluate(()=>window.finishReviewOrganize());await side.getByText('置顶',{exact:true}).waitFor();
    const dialog=p.getByRole('dialog',{name:'删除对话'});
    async function reviewDelete(){
      await open();
      await captureTransition(p,{from:'chat.menu.open',to:'chat.delete.confirm',button:'删除对话',action:async()=>{await menu.getByRole('menuitem',{name:/删除对话/}).click();await dialog.waitFor();}});
    }
    await reviewDelete();
    await captureTransition(p,{from:'chat.delete.confirm',to:'chat.sidebar',button:'取消／关闭',action:async()=>{await dialog.getByRole('button',{name:'取消',exact:true}).click();await dialog.waitFor({state:'hidden'});await row.waitFor();}});
    await reviewDelete();
    await captureTransition(p,{from:'chat.delete.confirm',to:'chat.delete.pending',button:'确认删除',description:'仅删除隔离夹具中的测试会话。',action:async()=>{await dialog.getByRole('button',{name:'确认删除'}).click();await p.waitForFunction(()=>typeof window.finishReviewDelete==='function');}});
    await captureTransition(p,{from:'chat.delete.pending',to:'chat.sidebar',button:'删除回执成功',action:async()=>{await p.evaluate(()=>window.finishReviewDelete());await dialog.waitFor({state:'hidden'});await row.waitFor({state:'detached'});}});
  });

  await check('fsm-sidebar-group-and-restore-panels',async p=>{
    await p.evaluate(()=>{
      const invoke=window.studio.invoke;
      window.studio.invoke=(method,data)=>method==='conversation.groups'?[{id:'fixture-group',name:'结构分析'}]:invoke(method,data);
      return window.renderTest('App');
    });
    const side=p.locator('nav.sidebar');await side.waitFor();
    const go=async(from,to,button,action)=>captureTransition(p,{from,to,button,action});
    async function groupMenu(){
      const trigger=side.getByRole('button',{name:'分组菜单 · 结构分析'});
      await trigger.focus();await trigger.press('ArrowDown');await p.getByRole('menuitem',{name:/删除分组/}).waitFor();
    }
    await go('chat.sidebar','chat.group.menu','分组菜单',groupMenu);
    await go('chat.group.menu','chat.group.delete','删除分组',async()=>{await p.getByRole('menuitem',{name:/删除分组/}).click();await p.getByRole('dialog',{name:'删除会话分组'}).waitFor();});
    await go('chat.group.delete','chat.sidebar','取消／关闭',async()=>{await p.getByRole('button',{name:'取消',exact:true}).click();await p.getByRole('dialog').waitFor({state:'hidden'});});
    const newGroup=side.getByRole('button',{name:'新建会话分组'});
    await side.getByRole('button',{name:'分组菜单 · 结构分析'}).focus();
    await p.getByRole('tooltip').filter({hasText:'分组菜单'}).waitFor();
    assert(await newGroup.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}));
    await go('chat.sidebar','chat.group.create','新建会话分组',async()=>{await newGroup.click();await p.getByRole('dialog',{name:'新建会话分组'}).waitFor();});
    await go('chat.group.create','chat.group.create','分组名称',async()=>{const input=p.getByLabel('会话分组名称');await input.fill('新分组');assert.equal(await input.inputValue(),'新分组');});
    await go('chat.group.create','chat.sidebar','关闭',async()=>{await p.getByRole('dialog').press('Escape');await p.getByRole('dialog').waitFor({state:'hidden'});});
    const composer=p.locator('.composer textarea');await composer.waitFor();
    await captureState(p,'chat.panel','宽窗中助手和输入框可见。');
    await go('app.shell','chat.panel.hidden','收起助手',async()=>{await p.getByRole('button',{name:'收起助手',exact:true}).click();await composer.waitFor({state:'hidden'});});
    await go('app.shell','chat.panel','展开助手',async()=>{await p.getByTestId('expand-assistant').click();await composer.waitFor();});
    const options=p.getByTestId('agent-options');
    await options.click();await p.locator('#agent-options-region').waitFor();
    await captureState(p,'chat.options.open','实际工作台的助手选项，位于当前会话中。');
    await go('chat.options.open','chat.panel','Agent 选项',async()=>{await options.click();await p.waitForFunction(()=>document.querySelector('[data-testid=agent-options]')?.getAttribute('aria-expanded')==='false');});
  });
}

