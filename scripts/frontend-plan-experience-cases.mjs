import {additionalChatCases} from './fsm/task-chat-extras.mjs';
import {scientificViewCases} from './fsm/scientific-scenarios.mjs';
import {taskStateCases} from './fsm/task-scenarios.mjs';
import {captureState,captureTransition} from './fsm/capture.mjs';
// Actual React and DOM interactions; all provider/worker replies are synthetic.
import assert from 'node:assert/strict';
import path from 'node:path';

export async function frontendPlanExperienceCases({check,out}){
 const shot=(page,name)=>page.screenshot({path:path.join(out,name+'.png'),fullPage:true,timeout:20000});
 await check('experience-roadmap-node-evidence-and-user-choice',async page=>{
  await page.evaluate(()=>{
   const f=window.__test, original=window.studio.invoke;
   const steps=[['analysis','private.analysis'],['report','other.report'],['md','gpumd.md']].map(([id,tool])=>({id,tool,label:id,
    inputs:[{resource:'input',port:'input'}],outputs:[{resource:id+'-out',port:'out'}],...(id==='md'?{components:[{id:'online',role:'bias'}]}:{})}));
   const task={id:'roadmap-options',name:'Tool evidence',workflowVersion:2,provider:'codex',threadId:'fixture',parameterRevision:1,updatedAt:1,
    deployment:{workerBinding:{kind:'ssh',profileId:'fixture',profileVersion:1},config:{target:'cluster',projectId:'p',targetId:'q'}},
    parameters:{file:'/fixture/input'},artifacts:[],roadmap:{schema_version:1,inputs:['input'],outputs:steps.map(s=>s.id+'-out'),
     resources:[{id:'input',label:'Fixture input',field:'file'},...steps.map(s=>({id:s.id+'-out',label:s.id+' output'}))],steps}};
   let checked=false;f.toolChoices=[];
   window.studio.invoke=async(method,data)=>{
    if(method==='task.roadmap.list')return {rows:f.executionHistory||[],unavailable:false};
    if(method==='task.deployment.context')return {taskId:task.id,projects:[],clusters:[]};
    if(method==='task.roadmap.preview'){
     if(f.nativeStep)return {snapshot_sha256:'c'.repeat(64),snapshot:{task_id:task.id,name:task.name,original_request:'Native check',initial:{},goals:[],target:{cluster_id:'q',max_seconds:60},steps:[{...f.nativeStep,version:{version:'e'.repeat(64)},entry:{kind:'native_adapter'},environment:{id:'q'},environment_sha256:'f'.repeat(64),inputs:{},outputs:{},argv:['gpumd'],parameters:{}}]}};
     f.calls.push({method,data});const verified=checked;checked=true;
     return {task_id:task.id,verified_steps:verified?[{step_id:'analysis',verification_sha256:'b'.repeat(64),activation_id:'a'.repeat(64)}]:[],
      missing_tools:[...verified?[]:[{step_id:'analysis',tool:'private.analysis',reason:'tool_not_configured'}],
       {step_id:'report',tool:'other.report',reason:'unsupported_graph_tool'},{step_id:'md',tool:'gpumd.md',reason:'unsupported_in_process_components'}]};
    }
    return original(method,data);
   };
   f.drawToolGraph=()=>window.renderTest('AgentTaskPage',{worker:true,runSourceScope:'original',environments:[],task,onError:e=>{throw e;},onReview(){},onRefresh(){},
    onAgent:text=>f.toolChoices.push(text),onMissingTool:(_task,tool,step)=>f.toolChoices.push([tool,step||'existing'])});
   f.invalidateToolGraph=()=>{task.parameterRevision++;return f.drawToolGraph();};
   f.useNativeStep=()=>{f.nativeStep={...steps[2],components:[]};task.roadmap={...task.roadmap,steps:[f.nativeStep],outputs:['md-out']};return f.invalidateToolGraph();};
   f.recordLoaderFailure=()=>{f.executionHistory=[{id:'d'.repeat(64),task_id:task.id,snapshot_sha256:'c'.repeat(64),status:'failed',confirmed_at:1,goals:[],nodes:{md:{status:'failed',reason:'target loader unavailable'}}}];};
   return f.drawToolGraph();
  });
  const label=id=>page.getByTestId('tool-evidence-'+id),node=id=>page.locator('[data-node-key="step:'+id+'"]');
  assert.equal(await label('md').textContent(),'执行能力待核对');
  await page.getByTestId('roadmap-execution').locator('summary').first().click();
  await page.getByTestId('roadmap-preview').click();await page.getByTestId('roadmap-missing-tools').waitFor();
  assert.equal(await label('analysis').textContent(),'工具配置不足');assert.equal(await label('md').textContent(),'此图适配器未支持');
  await node('md').press('Enter');assert.equal(await page.getByRole('button',{name:'登记临时后处理工具'}).count(),0);
  await page.getByRole('button',{name:'询问 Agent 可选方案'}).click();
  await node('report').press('Enter');await page.getByRole('button',{name:'登记临时后处理工具'}).click();
  await node('analysis').press('Enter');await page.getByRole('button',{name:'配置已有工具'}).click();
  const choices=await page.evaluate(()=>window.__test.toolChoices);
  assert.match(choices[0],/联合测试.*等我选择/);assert.deepEqual(choices.slice(1),[['other.report','report'],['private.analysis','existing']]);
  await page.getByTestId('roadmap-preview').click();await page.waitForFunction(()=>document.querySelector('[data-testid="tool-evidence-analysis"]').textContent==='已实测 · 可派发');
  assert.equal(await page.getByTestId('roadmap-confirm').count(),0);
  await page.evaluate(()=>window.__test.invalidateToolGraph());await page.waitForFunction(()=>document.querySelector('[data-testid="tool-evidence-analysis"]').textContent==='执行能力待核对');
  await page.evaluate(()=>window.__test.useNativeStep());
  await page.getByTestId('roadmap-preview').click();await page.waitForFunction(()=>document.querySelector('[data-testid="tool-evidence-md"]').textContent==='可派发 · 待检查');
  await node('md').press('Enter');await page.getByText('已核对适配器、程序与输入。目标节点将在启动时检查实际运行环境。',{exact:true}).waitFor();
  await page.evaluate(()=>window.__test.recordLoaderFailure());await page.getByRole('button',{name:'刷新回执',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-testid="tool-evidence-md"]').textContent==='执行能力待核对');
  assert.match(await page.locator('.roadmap-node-detail').innerText(),/target loader unavailable/);
  assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>call.method==='task.roadmap.confirm'||call.method==='tools.resource.start')),false);
 });
 async function app(page,{theme='dark',large=false}={}){
  await page.evaluate(async({theme,large})=>{
   const f=window.__test,original=window.studio.invoke;
   f.settings={...f.settings,theme,...large?{fontSize:20,minimumFontSize:18,chatFontSize:22}:{}};
   f.conversations=['first','second'].map(id=>({id:'codex:'+id,threadId:id,provider:'codex',name:'Saved '+id,projectId:'project',taskId:null,updatedAt:1}));
   localStorage.setItem('studio.conversation','codex:first');
   f.initialRun=JSON.stringify(f.run);
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.list')return f.conversations;
    if(method==='compute.resource.status')return {schemaVersion:1,kind:null,status:'none',selectionId:null};
    if(method==='conversation.groups')return [{id:'group',name:'Research chats'}];
    if(method==='conversation.select')return data.new?{fresh:true}:f.conversations.find(c=>c.id===data.id);
    if(method==='conversation.remember')return f.conversations.find(c=>c.threadId===data.threadId);
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {model:'fixture-model',thread:{id:data.params.threadId,turns:[{items:Array.from({length:30},(_,i)=>({id:'m-'+i,type:'agentMessage',text:data.params.threadId+' saved message '+i+'\n'.repeat(2)+'Synthetic history retained.'}))}]}};
    return original(method,data);
   };
   return window.renderTest('App');
  },{theme,large});
  await page.locator('.chat-scroll .message').first().waitFor();
 }
 async function noExecution(page){
  assert.deepEqual(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute'||c.method==='agent.rpc'&&['turn/start','turn/interrupt'].includes(c.data?.method)||c.method==='worker.request'&&['/api/run/submit','/api/runs/prepare','/api/run/resume','/api/cluster/submit'].includes(c.data?.target))),[]);
  assert.equal(await page.evaluate(()=>JSON.stringify(window.__test.run)===window.__test.initialRun),true);
 }
 const nav=(page,id)=>page.locator('[data-testid="navigate-'+id+'"]:visible');

 await check('compact-composer-approval-target',async page=>{
  const workspaceId='c'.repeat(64),pendingId='d'.repeat(64);
  await page.evaluate(({workspaceId,pendingId})=>{
   const test=window.__test,original=window.studio.invoke;
   test.initialRun=JSON.stringify(test.run);
   window.studio.invoke=async(method,data)=>{
    if(method==='compute.managed.snapshot')return {resources:[
     {resourceId:'ssh:verified',profileId:'verified',kind:'ssh',name:'Verified fixture',
      workspace:{account:'tester',hostname:'verified.invalid',root:'/fixture/verified',workspaceId}},
     {resourceId:'ssh:pending',profileId:'pending',kind:'ssh',name:'Pending fixture',verificationPending:true,
      workspace:{account:'tester',hostname:'pending.invalid',root:'/fixture/pending',workspaceId:pendingId}},
    ],conversations:[],sources:[]};
    if(method==='conversation.select'&&data.new)return {fresh:true};
    return original(method,data);
   };
   return window.renderTest('App');
  },{workspaceId,pendingId});
  await page.getByTestId('agent-connect').click();
  const toolbar=page.locator('.composer-bottom');
  const model=toolbar.getByTestId('composer-model');
  const modelMenu=page.getByTestId('composer-model-menu');
  await model.waitFor();
  assert.equal(await model.getAttribute('data-model'),'fixture-model');
  assert.equal(await model.getAttribute('data-effort'),'');
  await model.click();
  const fixed=modelMenu.getByRole('menuitemradio');
  await fixed.waitFor();
  assert.equal(await fixed.count(),1);
  assert.equal(await fixed.getAttribute('aria-checked'),'true');
  assert.equal(await page.getByTestId('composer-effort').count(),0);
  await page.keyboard.press('Escape');
  await modelMenu.waitFor({state:'hidden'});

  const trigger=toolbar.getByTestId('composer-approval');
  const approval=page.getByTestId('composer-approval-menu');
  const mode=value=>approval.getByTestId('composer-approval-'+value);
  const writes=()=>page.evaluate(()=>window.__test.calls.filter(c=>c.method==='settings'&&Object.hasOwn(c.data,'agentApprovalMode')).map(c=>c.data));
  assert.match(await trigger.getAttribute('aria-label'),/手动审批/);
  await captureTransition(page,{from:'chat.composer.draft',to:'chat.composer.approval',button:'操作审批',action:async()=>{
    await trigger.press('Enter');
    await approval.waitFor();
  }});
  await captureTransition(page,{from:'chat.composer.approval',to:'chat.composer.draft',button:'自动审批',action:async()=>{
    await mode('auto').press('Enter');
    await approval.waitFor({state:'hidden'});
  }});
  assert.match(await trigger.getAttribute('aria-label'),/自动审批/);
  assert.deepEqual(await writes(),[]);

  const composer=page.locator('.composer textarea');
  await composer.fill('Keep the unsent draft while changing approval mode.');
  await trigger.click();
  await captureTransition(page,{from:'chat.composer.approval',to:'chat.composer.workspace',button:'完全权限',action:async()=>{
    await mode('full').click();
    await approval.getByTestId('composer-approval-workspace').waitFor();
  }});
  const workspace=approval.getByTestId('composer-approval-workspace'),save=approval.getByTestId('composer-approval-save');
  await workspace.locator(`option[value="${workspaceId}"]`).waitFor({state:'attached'});
  assert.deepEqual(await workspace.locator('option').evaluateAll(options=>options.map(option=>option.value)),['',workspaceId]);
  assert.equal(await workspace.inputValue(),'');
  assert.equal(await save.isDisabled(),true);
  assert.equal(await save.evaluate(button=>{
   const bounds=button.getBoundingClientRect(),menu=button.closest('[data-testid="composer-approval-menu"]').getBoundingClientRect();
   return bounds.top>=menu.top-1&&bounds.bottom<=Math.min(menu.bottom,innerHeight)+1;
  }),true,'The target form shows its save action in the default conversation pane');
  assert.equal((await writes()).length,0);
  assert.match(await trigger.getAttribute('aria-label'),/自动审批/);
  await shot(page,'compact-composer-approval-workspace');
  await captureTransition(page,{from:'chat.composer.workspace',to:'chat.composer.workspace',button:'选择工作区',action:async()=>{
    await workspace.selectOption(workspaceId);
    assert.equal(await save.isEnabled(),true);
  }});
  await captureTransition(page,{from:'chat.composer.workspace',to:'chat.composer.draft',button:'Escape',action:async()=>{
    await save.press('Escape');
    await approval.waitFor({state:'hidden'});
  }});
  assert.equal((await writes()).length,0);
  assert.match(await trigger.getAttribute('aria-label'),/自动审批/);
  await trigger.click();
  await mode('full').click();
  assert.equal(await workspace.inputValue(),'');
  await workspace.selectOption(workspaceId);
  await captureTransition(page,{from:'chat.composer.workspace',to:'chat.composer.draft',button:'保存',action:async()=>{
    await save.click();
    await approval.waitFor({state:'hidden'});
  }});
  assert.match(await trigger.getAttribute('aria-label'),/完全权限/);
  assert.deepEqual(await writes(),[]);

  await trigger.click();
  await captureTransition(page,{from:'chat.composer.approval',to:'chat.composer.draft',button:'手动审批',action:async()=>{
    await mode('manual').click();
    await approval.waitFor({state:'hidden'});
  }});
  assert.match(await trigger.getAttribute('aria-label'),/手动审批/);
  assert.deepEqual(await writes(),[]);
  assert.equal(await composer.inputValue(),'Keep the unsent draft while changing approval mode.');
  await noExecution(page);
 });

 await check('settings-agent-approval-modes',async page=>{
  await app(page);
  await page.evaluate(()=>{
   const original=window.studio.invoke;
   window.studio.invoke=async(method,data)=>method==='compute.managed.snapshot'?{resources:[{
    resourceId:'ssh:fixture',profileId:'fixture',kind:'ssh',name:'Developer test cluster',
    workspace:{account:'tester',hostname:'test.invalid',root:'/scratch/tester',workspaceId:'c'.repeat(64)}
   }],conversations:[],sources:[]}:original(method,data);
  });
  await page.getByRole('button',{name:'设置',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'工作台设置',exact:true});
  await dialog.getByRole('button',{name:'Agent',exact:true}).click();
  const mode=dialog.getByTestId('agent-approval-mode'),workspace=dialog.getByTestId('developer-compute-workspace');
  const save=dialog.getByRole('button',{name:'保存设置',exact:true});
  const saved=page.getByTestId('settings-save-feedback').last().getByRole('status').filter({hasText:'设置已保存'});
  const writes=()=>page.evaluate(()=>window.__test.calls.filter(c=>c.method==='settings').map(c=>[c.data.agentApprovalMode,c.data.developerComputeWorkspaceId]));
  assert.equal(await mode.inputValue(),'manual');
  assert.equal(await workspace.count(),0);
  await mode.selectOption('auto');
  await save.click();
  await saved.waitFor();
  assert.deepEqual((await writes()).at(-1),['auto',null]);

  await mode.selectOption('full');
  const before=(await writes()).length;
  await save.click();
  await dialog.getByText('请为完全权限选择一个已验证的 SSH 工作区。',{exact:true}).waitFor();
  assert.equal((await writes()).length,before);
  await workspace.selectOption('c'.repeat(64));
  await save.click();
  await saved.waitFor();
  assert.deepEqual((await writes()).at(-1),['full','c'.repeat(64)]);
  await shot(page,'agent-approval-settings');

  await mode.selectOption('manual');
  assert.equal(await workspace.count(),0);
  await save.click();
  await saved.waitFor();
  assert.deepEqual((await writes()).at(-1),['manual',null]);
  await noExecution(page);
 });

 await check('settings-agent-approval-legacy-workspace',async page=>{
  await page.evaluate(()=>{window.__test.settings.developerComputeWorkspaceId='c'.repeat(64);});
  await app(page);
  await page.getByRole('button',{name:'设置',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'工作台设置',exact:true});
  await dialog.getByRole('button',{name:'Agent',exact:true}).click();
  assert.equal(await dialog.getByTestId('agent-approval-mode').inputValue(),'full');
  assert.equal(await dialog.getByTestId('developer-compute-workspace').inputValue(),'c'.repeat(64));
  await dialog.getByText('等待选定的 SSH 工作区重新连接',{exact:true}).waitFor({state:'attached'});
  await dialog.getByRole('button',{name:'保存设置',exact:true}).click();
  await page.getByTestId('settings-save-feedback').getByRole('status').filter({hasText:'设置已保存'}).waitFor();
  assert.equal(await page.evaluate(()=>window.__test.settings.developerComputeWorkspaceId),'c'.repeat(64));
  await noExecution(page);
 });

 await check('planning-retains-saved-project-without-file-location-entry',async page=>{
  await page.evaluate(async()=>{
   const {default:Agent}=await import('/frontend/features/conversations/Agent.tsx');
   const test=window.__test,invoke=window.studio.invoke,owner={id:'codex:fixture-thread',threadId:'fixture-thread',provider:'codex',name:'Saved project chat',projectId:'original-project',taskId:null,updatedAt:1};
   const sessionSelection={nonce:'restore-original',conversation:owner};
   test.conversation={...owner};
   test.planningOwnerReceipts=[];
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.remember'){
     test.calls.push({method,data});
     if(data.provider!==owner.provider||data.threadId!==owner.threadId)throw Error('Unexpected conversation owner');
     // Like TaskRecords.remember, a stored project takes precedence over a workbench default.
     const previous=test.conversation;
     return test.conversation={...previous,projectId:previous.projectId||data.projectId||null,updatedAt:previous.updatedAt+1};
    }
    if(method==='compute.resourceWorkspace.session'){test.calls.push({method,data});throw Error('Chat must not look up the workspace on its own');}
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method)){
     test.calls.push({method,data});
     return {model:'fixture-model',thread:{id:data.params.threadId,turns:[{items:[{type:'agentMessage',id:'prior',text:'Original discussion retained'}]}]}};
    }
    return invoke(method,data);
   };
   function Host(){
    const [planningMode,setPlanningMode]=window.React.useState(false);
    return window.React.createElement(Agent,{sessionSelection,selectedLocalConversation:owner,
     projectId:'another-workbench-project',planningMode,onPlanningModeChange:setPlanningMode,
     onConversation:record=>{if(record)test.planningOwnerReceipts.push(record);},onError:error=>{test.planningError=String(error);},context:'{}'});
   }
   window.renderWithProviders(window.React.createElement(Host));
  });
  await page.getByText('Original discussion retained',{exact:true}).waitFor();
  assert.equal(await page.getByTestId('agent-session-workspace').count(),0);
  assert.equal(await page.getByLabel('生成计算流程',{exact:true}).isChecked(),false);
  const before=await page.evaluate(()=>window.__test.calls.length);
  await page.getByTestId('agent-planning-mode').check();
  assert.equal(await page.getByTestId('agent-planning-mode').isChecked(),true);
  const message='继续原项目，只制定流程，暂不执行';
  const startsTurn=call=>call.method==='agent.rpc'&&call.data.method==='turn/start';
  assert.equal(await page.evaluate(offset=>window.__test.calls.slice(offset).some(call=>call.method==='task.create'||call.method==='agent.rpc'&&call.data.method==='turn/start'),before),false);
  await page.locator('.composer textarea').fill(message);
  await page.locator('.composer .send').click();
  await page.waitForFunction(()=>window.__test.calls.some(call=>call.method==='agent.rpc'&&call.data.method==='turn/start')||window.__test.planningError);
  const observed=await page.evaluate(()=>({calls:window.__test.calls,error:window.__test.planningError,
   receipts:window.__test.planningOwnerReceipts,task:window.__test.task}));
  assert.equal(observed.error,undefined);
  assert.deepEqual(observed.calls.filter(call=>call.method==='task.create'),[]);
  assert.equal(observed.task,undefined);
  const remembers=observed.calls.filter(call=>call.method==='conversation.remember').map(call=>call.data);
  assert.deepEqual(remembers.map(data=>[data.provider,data.threadId,data.intent]),[
   ['codex','fixture-thread',undefined],['codex','fixture-thread',message],
  ]);
  assert.equal(remembers[0].projectId,'original-project','restoration uses the saved project, not the separate workbench default');
  assert.equal(remembers[1].planningMode,true);
  assert.deepEqual(observed.receipts.map(row=>[row.id,row.projectId,row.taskId]),[
   ['codex:fixture-thread','original-project',null],['codex:fixture-thread','original-project',null],
  ]);
  const turns=observed.calls.filter(startsTurn);assert.equal(turns.length,1);
  const [{data:{provider,params}}]=turns;
  assert.equal(provider,'codex');assert.equal(params.planningMode,true);assert.equal(params.reviewMode,false);
  assert.equal(params.threadId,'fixture-thread');assert.equal(params.input[0].text,message);assert.equal(params.studioTaskId,undefined);
  assert.equal(await page.getByTestId('agent-current-workflow').count(),0);
  assert.equal(await page.getByTestId('agent-session-workspace').count(),0);
  assert.equal(observed.calls.some(call=>['compute.resourceWorkspace.session','agent.bindProject','task.execute','task.roadmap.confirm','compute.resource.activate'].includes(call.method)||call.method==='agent.rpc'&&call.data.method==='thread/start'),false);
  await shot(page,'planning-retains-saved-project-without-file-location-entry');
 });

 await check('planning-execution-preview-shows-existing-session-directory',async page=>{
  const directory='/fixture/AIMatterLab/workfile/2026-11-20/task-1';
  await page.evaluate(async directory=>{
   const {default:RoadmapExecutionPanel}=await import('/frontend/features/workflows/RoadmapExecutionPanel.tsx');
   const test=window.__test,invoke=window.studio.invoke;
   window.studio.invoke=async(method,data)=>{
    if(method==='task.roadmap.list')return {rows:[],unavailable:false};
    if(method==='task.roadmap.preview'){
     test.calls.push({method,data});
     return {snapshot_sha256:'a'.repeat(64),snapshot:{task_id:data.taskId,name:'Saved plan',original_request:'Continue the original flow',
      workspace:{choice:'session',id:'kept-workspace',root:directory},target:{project_id:'original-project',cluster_id:'original-queue',max_seconds:120},
      initial:{},steps:[],goals:[]}};
    }
    return invoke(method,data);
   };
   window.testRoot.render(window.React.createElement(RoadmapExecutionPanel,{taskId:'planned-task',revision:'1',connected:true,configured:true,
    cluster:true,nodes:[],environments:[],onRun(){}}));
  },directory);
  await page.getByTestId('roadmap-execution').locator('summary').first().click();
  await captureTransition(page,{from:'work.roadmap_exec',to:'work.roadmap_snapshot',button:'核对执行快照',action:async()=>{
   await page.getByTestId('roadmap-preview').click();
   await page.getByTestId('roadmap-confirm').waitFor();
  }});
  assert.equal(await page.getByText(directory,{exact:true}).isVisible(),true);
  const operations=await page.evaluate(()=>window.__test.calls.filter(call=>call.method.startsWith('task.roadmap.')));
  assert.deepEqual(operations.map(call=>call.method),['task.roadmap.preview']);
  await shot(page,'planning-execution-preview-shows-existing-session-directory');
 });

 await check('plan-experience-navigation-preserves-session-draft-and-reading-position',async page=>{
  await app(page);await page.locator('.composer textarea').fill('Unsent first conversation draft');
  await page.locator('.chat-scroll').evaluate(node=>{node.scrollTop=30;node.dispatchEvent(new Event('scroll'));});
  const before=await page.locator('.chat-scroll').evaluate(node=>node.scrollTop);
  await nav(page,'runs').click();await page.getByTestId('jobs-page').waitFor();assert.equal(await nav(page,'runs').getAttribute('aria-current'),'page');
  await nav(page,'home').click();await page.getByTestId('tools-directory').waitFor();assert.equal(await nav(page,'home').getAttribute('aria-current'),'page');
  assert.equal(await page.locator('.composer textarea').inputValue(),'Unsent first conversation draft');
  assert.equal(await page.locator('.chat-scroll').evaluate(node=>node.scrollTop),before);
  assert.equal(await page.locator('.composer textarea').count(),1);
  await page.getByTestId('open-conversation-search').click();const dialog=page.getByRole('dialog',{name:'搜索会话',exact:true});
  await dialog.locator('.conversation-item').filter({hasText:'Saved second'}).click();await page.locator('.chat-scroll').getByText(/second saved message 0/).waitFor();
  await page.locator('.composer textarea').fill('Second conversation draft');
  await page.getByTestId('open-conversation-search').click();await dialog.locator('.conversation-item').filter({hasText:'Saved first'}).click();
  await page.waitForFunction(()=>document.querySelector('.composer textarea')?.value==='Unsent first conversation draft');
  await page.getByRole('button',{name:'收起助手',exact:true}).click();assert.equal(await page.locator('.agent-panel').isVisible(),false);
  await page.getByTestId('expand-assistant').click();assert.equal(await page.locator('.composer textarea').inputValue(),'Unsent first conversation draft');
  await noExecution(page);await shot(page,'plan-dark-history-and-navigation');
 });

 await check('plan-experience-service-version-disclosure-is-optional-and-never-reconnects',async page=>{
  await page.setViewportSize({width:1024,height:768});await app(page,{large:true});const notice=page.getByTestId('worker-service-version'),summary=page.getByTestId('worker-service-version-summary');await summary.waitFor();assert.equal(await notice.getAttribute('open'),null);const calls=await page.evaluate(()=>window.__test.calls.length);const closed=await notice.boundingBox();assert(closed.height<80,'collapsed service notice stays compact');await summary.focus();await page.keyboard.press('Enter');assert.notEqual(await notice.getAttribute('open'),null);assert(await notice.locator('p').isVisible());await page.keyboard.press('Enter');assert.equal(await notice.getAttribute('open'),null);const input=await page.locator('.composer textarea').boundingBox();assert(input&&input.y+input.height<=768);assert.equal(await page.getByRole('button',{name:'新对话',exact:true}).isVisible(),true);assert.equal(await page.evaluate(before=>window.__test.calls.slice(before).some(call=>['worker.connect','compute.connection.connect','task.execute','task.deployment.prepare'].includes(call.method)),calls),false);await noExecution(page);await shot(page,'plan-service-version-collapsed');
 });

 for(const width of [1366,1024,640])for(const theme of ['dark','light'])await check('plan-experience-layout-'+width+'-'+theme,async page=>{
  await page.setViewportSize({width,height:768});await app(page,{theme,large:width===1024});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const panels=await page.locator('.agent-panel').isVisible();assert.equal(panels,true);
  if(width>=1024){assert.equal(await page.locator('.main-column').isVisible(),true);if(width===1024)assert.equal(await page.locator('.sidebar').isVisible(),false);}
  else{await page.getByTestId('show-workspace').click();assert.equal(await page.locator('.main-column').isVisible(),true);await page.getByTestId('show-agent').click();assert.equal(await page.getByRole('button',{name:'收起助手',exact:true}).count(),0);await nav(page,'runs').click();await page.getByTestId('show-agent').click();assert.equal(await page.locator('.agent-panel').isVisible(),true);}
  const input=await page.locator('.composer textarea').boundingBox();assert(input&&input.x>=0&&input.x+input.width<=width+1&&input.y+input.height<=768,'composer remains reachable');
  if(width===1366){await page.getByRole('button',{name:'收起导航',exact:true}).click();assert.equal(await page.locator('.sidebar').isVisible(),false);await page.getByRole('button',{name:'展开导航',exact:true}).click();assert.equal(await page.locator('.sidebar').isVisible(),true);}
  await noExecution(page);await shot(page,'plan-'+width+'-'+theme);
 });

 await check('plan-experience-status-cards-preserve-all-other-filters',async page=>{
  await page.evaluate(async()=>{const {default:JobsPage}=await import('/frontend/features/runs/JobsPage.tsx');const f=window.__test;f.initialRun=JSON.stringify(f.run);const now=Date.now()/1000;
   window.testRoot.render(window.React.createElement(JobsPage,{local:[{...f.run,id:'local',created_at:now,status:'running'}],cluster:[{...f.run,id:'cluster',kind:'cluster-run',created_at:now,status:'queued'}],observations:{local:{loaded:true,at:now,stale:false},cluster:{loaded:true,at:now,stale:true}},projects:[f.project],projectId:f.project.id,tasks:[],conversations:[],worker:true,busy:false,onOpen:()=>{},onConversation:()=>{},onRefresh:()=>{}}));});
  await page.getByLabel('计算位置筛选',{exact:true}).selectOption('cluster');await page.locator('.jobs-more-filters>summary').click();await page.getByLabel('任务时间筛选',{exact:true}).selectOption('7');assert.equal(await page.getByLabel('任务项目筛选',{exact:true}).count(),0);await page.getByLabel('搜索任务',{exact:true}).fill('Fixture');
  await page.getByTestId('jobs-overview-running').click();assert.equal(await page.locator('.job-record').count(),0);
  assert.equal(await page.getByLabel('计算位置筛选',{exact:true}).inputValue(),'cluster');assert.equal(await page.getByLabel('任务时间筛选',{exact:true}).inputValue(),'7');assert.equal(await page.getByLabel('搜索任务',{exact:true}).inputValue(),'Fixture');
  await page.getByTestId('jobs-overview-queued').click();assert.equal(await page.locator('.job-record').count(),1);await page.getByRole('button',{name:'清除筛选',exact:true}).click();assert.equal(await page.locator('.job-record').count(),2);await noExecution(page);
 });

 await check('plan-experience-result-tabs-keep-selected-file-and-execution-gates',async page=>{
  await page.evaluate(()=>{const f=window.__test;f.run={...f.run,engine:'nep.train',status:'succeeded'};f.initialRun=JSON.stringify(f.run);f.responses={
   '/api/run/collect':()=>({run:f.run.id,artifacts:[{name:'force.out',size:40}]}),'/api/run/file':()=>({text:'1 2\n2 3\n3 4\n',offset:12,size:12}),'/api/inspect':()=>({status:'not_run',scope:'synthetic regression fixture'})};
   return window.renderTest('RunDetail',{run:f.run,connected:true,onRefresh:()=>{},onError:e=>{throw e;}});});
  const tab=name=>page.getByRole('tab',{name,exact:true});
  await captureTransition(page,{from:'work.run_logs',to:'work.run_logs',button:'方向键 / Home / End',action:async()=>{
    await tab('日志').focus();await page.keyboard.press('ArrowRight');
  }});
  assert.equal(await tab('结果').evaluate(node=>node===document.activeElement),true);
  assert.equal(await tab('日志').getAttribute('aria-selected'),'true');
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/run/collect').length),0);
  await page.keyboard.press('End');assert.equal(await tab('输入').evaluate(node=>node===document.activeElement),true);
  await page.keyboard.press('Home');await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowLeft');
  await captureTransition(page,{from:'work.run_logs',to:'work.run_files',button:'结果',action:async()=>{
    await page.keyboard.press('Enter');
    await page.locator('.file-list').getByRole('button').waitFor();
  }});
  assert.equal(await page.getByRole('tabpanel',{name:'结果',exact:true}).getAttribute('id'),await tab('结果').getAttribute('aria-controls'));
  const curve=page.getByRole('button',{name:'曲线',exact:true});
  await captureTransition(page,{from:'work.run_files',to:'work.run_file_loading',button:'文件条目',action:async()=>{
   await page.evaluate(()=>{window.__test.responses['/api/run/file']=()=>new Promise(resolve=>{window.finishFile=()=>resolve({text:'1 2\n2 3\n3 4\n',offset:12,size:12});});});
   await page.locator('.file-list').getByRole('button').click();await page.locator('.artifact-preview').getByText('正在读取文件…',{exact:true}).waitFor();
  }});
  await captureTransition(page,{from:'work.run_file_loading',to:'work.run_file_preview',button:'返回文本',action:async()=>{
   await page.evaluate(()=>window.finishFile());await page.waitForFunction(()=>!document.querySelector('.result-subtabs button:nth-child(2)').disabled);
  }});
  assert.equal(await curve.count(),1);await captureTransition(page,{from:'work.run_file_preview',to:'work.run_curve',button:'曲线',action:async()=>{
    await curve.click();await page.locator('.chart-wrap, .chart-empty').first().waitFor();
  }});assert.equal(await page.getByRole('tab',{name:'结果',exact:true}).getAttribute('aria-selected'),'true');
  await captureTransition(page,{from:'work.run_curve',to:'work.run_file_preview',button:'文件',action:async()=>{
    await page.getByRole('button',{name:'文件',exact:true}).click();assert.match(await page.locator('.file-list [aria-current=true]').innerText(),/force.out/);
  }});
  await page.evaluate(()=>window.__test.responses['/api/inspect']=()=>new Promise(resolve=>{window.finishEvaluation=()=>resolve({status:'not_run'});}));
  await page.getByRole('button',{name:'评估指标',exact:true}).click();await captureTransition(page,{from:'work.run_file_preview',to:'work.run_logs',button:'日志',action:async()=>{
    await tab('日志').click();await page.getByRole('tabpanel',{name:'日志',exact:true}).waitFor();
  }});
  await captureTransition(page,{from:'work.run_logs',to:'work.run_logs',button:'评估读取完成',action:async()=>{
    await page.evaluate(()=>window.finishEvaluation());await page.getByText('正在读取评估指标…',{exact:true}).waitFor({state:'detached'});
  }});
  assert.equal(await tab('日志').getAttribute('aria-selected'),'true');
  await captureTransition(page,{from:'work.run_logs',to:'work.run_file_preview',button:'结果',action:async()=>{
    await tab('结果').click();await page.locator('.file-list [aria-current=true]').waitFor();
  }});await captureTransition(page,{from:'work.run_file_preview',to:'work.run_evaluation',button:'评估',action:async()=>{
    await page.getByRole('button',{name:'评估',exact:true}).click();assert.match(await page.locator('.report').innerText(),/not_run/);
  }});
  await captureTransition(page,{from:'work.run_evaluation',to:'work.run',button:'概览',action:async()=>{
    await page.getByRole('tab',{name:'概览',exact:true}).click();assert.match(await page.locator('.run-overview').innerText(),/env/);
  }});await captureTransition(page,{from:'work.run',to:'work.run_inputs',button:'输入',action:async()=>{
    await page.getByRole('tab',{name:'输入',exact:true}).click();assert.match(await page.locator('.input-record').innerText(),/300/);
  }});await noExecution(page);
 });

 await check('plan-experience-settings-preview-cancel-and-save',async page=>{
  await app(page);await page.getByRole('button',{name:'设置',exact:true}).click();const dialog=page.getByRole('dialog',{name:'工作台设置',exact:true});
  await dialog.locator('select').first().selectOption('light');await dialog.locator('.settings-footer').getByText('未保存修改',{exact:true}).waitFor();assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
  await dialog.getByRole('button',{name:'取消',exact:true}).click();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  await page.getByRole('button',{name:'设置',exact:true}).click();await dialog.locator('select').first().selectOption('light');await dialog.getByRole('button',{name:'保存设置',exact:true}).click();await page.getByTestId('settings-save-feedback').waitFor();await dialog.getByRole('button',{name:'取消',exact:true}).click();assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
  await noExecution(page);
 });
 await taskStateCases({check});
 await scientificViewCases({check});
 await additionalChatCases({check});
}
