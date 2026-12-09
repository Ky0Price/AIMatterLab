// User gestures against the production React components; only transport data is synthetic.
import assert from 'node:assert/strict';
import path from 'node:path';

export async function frontendWorkspaceFlowCases({check,out}) {
 for (const width of [1440,1024]) await check(`workspace-flow-navigation-${width}`,async page=>{
  await page.setViewportSize({width,height:920});
  await page.evaluate(()=>{
   localStorage.setItem('studio.section','home');
   const invoke=window.studio.invoke;
   window.studio.invoke=(method,data)=>{
    if(method==='compute.profiles.list')return Promise.resolve({profiles:[
     {kind:'ssh',id:'profile-example',version:1,name:'测试集群',host:'example.invalid',username:'reader',port:22,mode:'interactive',ssh_client:'ssh.exe'},
     // A retained pre-upgrade registration is not an invitation to start a local worker.
     {kind:'wsl',id:'profile-legacy',version:1,name:'旧本机计算',distribution:'Ubuntu',root:'/old',port:8767},
    ],defaults:{ssh_client:'ssh.exe'}});
    return invoke(method,data);
   };
   return window.renderTest('App');
  });
  const side=page.locator('nav.sidebar:visible,nav.navigation-rail:visible');
  const dock=page.getByTestId('bottom-panel'),toggle=page.getByTestId('toggle-bottom-panel');
  await page.getByTestId('tools-directory').waitFor();
  assert.equal(await side.getByRole('button',{name:/^(?:工具与资源|新建计算|历史会话|搜索与命令)$/}).count(),0);
  assert.equal(await toggle.getAttribute('aria-expanded'),'false');
  const newChat=side.getByRole('button',{name:'新对话',exact:true}),plug=side.getByRole('button',{name:'连接计算资源',exact:true});
  for(const destination of ['home','runs']) {
   await side.getByTestId('navigate-'+destination).click();
   await plug.click();
   const chooser=page.getByTestId('compute-resource-manager');await chooser.waitFor();
   await chooser.getByText('测试集群',{exact:true}).first().waitFor();
   assert.equal(await chooser.getByText('旧本机计算',{exact:true}).count(),0);
   assert.equal(await chooser.getByRole('button',{name:/本地 WSL/}).count(),0);
   await page.keyboard.press('Escape');await chooser.waitFor({state:'hidden'});
   await newChat.click();await page.locator('.composer textarea:visible').waitFor();
   const plan=page.getByTestId('agent-planning-mode');await plan.waitFor({state:'attached'});
   assert.equal(await plan.isChecked(),false);assert.equal(await plan.getAttribute('aria-label'),'生成计算流程');
   await page.locator('.composer-plan-toggle').getByText('生成计算流程',{exact:true}).waitFor();
  }
  if(width>=1180){
   await side.getByTestId('navigate-home').click();await toggle.click();
   assert.equal(await toggle.getAttribute('aria-expanded'),'true');
   assert.equal(await dock.getByText('运行队列',{exact:true}).count(),0);
   assert.equal(await dock.getByRole('button',{name:/本地终端|本地交互终端/}).count(),0);
   assert.equal(await dock.getByRole('combobox',{name:'共享终端会话'}).count(),0);
   await toggle.click();
   const settings=side.getByRole('button',{name:'设置',exact:true});await settings.click();
   const dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'搜索与命令',exact:true}).first().click();
   await page.getByRole('dialog',{name:'搜索与命令',exact:true}).waitFor();
   await page.keyboard.press('Escape');
  }
  const calls=await page.evaluate(()=>window.__test.calls.map(row=>row.method));
  assert(!calls.some(name=>['sharedTerminal.open','compute.sshConnection.open','compute.connection.connect','task.execute'].includes(name)));
  await page.screenshot({path:path.join(out,`workspace-${width}.png`)});
 });
 await check('workspace-flow-terminal-tabs',async page=>{
  await page.evaluate(async()=>{
   const {default:Panel}=await import('/frontend/features/terminal/SharedTerminalPanel.tsx');
   const rows=['A','B'].map((id,i)=>({sessionId:'saved-shell-'+id,name:'已有 SSH '+id,kind:'ssh',mode:'key',owner:'human',ownerEpoch:1,alive:true,status:'running',sequence:1,
    resource:{kind:'ssh-terminal',profileId:'saved-'+id,profileVersion:i+1}}));
   const original=window.studio.invoke,trace=window.terminalTrace=[];
   window.studio.invoke=async(method,data)=>{trace.push({method,data});
    const s=rows.find(s=>s.sessionId===data?.sessionId);
    if(method==='compute.sshConnection.list')return {connections:[]};
    if(method==='sharedTerminal.list')return {sessions:rows};
    if(method==='compute.resource.activate')return {schemaVersion:1,kind:'ssh-terminal',selectionId:s.sessionId,sessionId:s.sessionId,profileId:s.resource.profileId,profileVersion:s.resource.profileVersion,status:'selected',operator:'human',processStatus:'running',alive:true,authentication:'verified'};
    if(method==='compute.sshService.status')return {schemaVersion:2,status:'disconnected'};
    if(method==='sharedTerminal.read')return {...s,cursor:1,output:data.cursor===0?'existing buffer '+s.name+'\r\n':'',dropped:false};
    if(method==='sharedTerminal.resize')return {accepted:true};
    return original(method,data);
   };
   const host=document.getElementById('root');host.style.cssText='width:680px;height:260px';
   window.renderWithProviders(window.React.createElement(Panel,{visible:true,provider:'codex',resourceScope:'current-only',canShare:true,onError:e=>{throw e;}}));
  });
  const list=page.getByTestId('terminal-session-tabs');await list.waitFor();
  const first=list.getByRole('tab',{name:/已有 SSH A/}),second=list.getByRole('tab',{name:/已有 SSH B/});
  for(const [tab,id] of [[first,'A'],[second,'B'],[first,'A']]){
   await tab.click();await page.waitForFunction(id=>document.querySelector('[data-terminal-key][aria-selected="true"]')?.dataset.terminalKey.includes('saved-shell-'+id),id);
   const output=page.locator('.shared-terminal-host:visible');await output.waitFor();
   assert.equal(await page.getByRole('combobox',{name:'共享终端会话'}).count(),0);
   const [content,bottom]=await Promise.all([output.boundingBox(),list.boundingBox()]);assert(bottom.y>=content.y+content.height-1,'tabs sit under the displayed output');
  }
  const effects=await page.evaluate(()=>window.terminalTrace.filter(c=>['sharedTerminal.open','sharedTerminal.close','sharedTerminal.owner','compute.resource.activate','compute.sshConnection.open','compute.sshService.connect','task.execute'].includes(c.method)));
  assert.deepEqual(effects,[],'selection does not restart a shell or transfer its owner');
  await page.screenshot({path:path.join(out,'existing-terminal-tabs.png')});
 });
 await check('workspace-flow-terminal-tabs-mixed-lanes',async page=>{
  await page.evaluate(async()=>{
   const {default:Panel}=await import('/frontend/features/terminal/SharedTerminalPanel.tsx');
   const shared={sessionId:'shared-A',kind:'ssh',mode:'interactive',name:'Plain A',owner:'human',ownerEpoch:1,alive:true,status:'running',sequence:1};
   const master={schemaVersion:2,connectionId:'master-B',profileId:'profile-B',profileVersion:3,status:'authenticated',authentication:'verified',capabilities:{multiplex:true},terminalSessionIds:['managed-B','foreign-B'],serviceIds:[],revision:1,loginRequestId:'original-B'};
   const shell={...shared,sessionId:'managed-B',name:'Managed B',connectionId:master.connectionId,resource:{kind:'ssh-connection',connectionId:master.connectionId,profileId:master.profileId,profileVersion:master.profileVersion}};
   const foreign={...shell,sessionId:'foreign-B',owner:'agent',conversationTerminal:true,currentConversation:false};
   const auth={...master,connectionId:'master-C',profileId:'profile-C',status:'authenticating',authentication:'pending',terminalSessionIds:[],loginRequestId:'original-C'};
   const trace=window.mixedTerminalTrace=[];
   window.studio.invoke=async(method,data)=>{
    trace.push({method,data});
    if(method==='compute.sshConnection.list')return {connections:[master,auth]};
    if(method==='sharedTerminal.list')return {sessions:[shared,shell,foreign,{...shared,kind:'local',sessionId:'retired-shell',name:'Retired local shell'}]};
    if(method==='compute.sshService.status')return {schemaVersion:2,status:'disconnected'};
    if(method==='sharedTerminal.read'){
     const row=[shared,shell].find(item=>item.sessionId===data.sessionId);
     if(!row)throw Error('Foreign shell must not be read');
     return {...row,output:data.cursor?'':row.name+' original output\r\n',cursor:1,dropped:false};
    }
    if(method==='compute.sshConnection.authRead'&&data.connectionId===auth.connectionId)return {connectionId:auth.connectionId,state:auth,output:data.cursor?'':'Private sign-in prompt\r\n',cursor:1,dropped:false};
    if(method==='compute.sshConnection.loginStatus'&&data.connectionId===auth.connectionId&&data.requestId===auth.loginRequestId)return {connection:auth,login:{status:'waiting_authentication'}};
    if(method==='sharedTerminal.resize'||method==='compute.sshConnection.authResize')return {accepted:true};
    if(method==='compute.resource.status')return {schemaVersion:1,status:'none',selectionId:null,kind:null};
    if(method==='compute.managed.snapshot')return {resources:[],conversations:[],sources:[]};
    throw Error('Unexpected terminal selection IPC '+method);
   };
   const host=document.getElementById('root');host.style.cssText='width:700px;height:300px';
   window.renderMixedTerminals=visible=>window.renderWithProviders(window.React.createElement(Panel,{visible,provider:'codex',resourceScope:'current-only',canShare:true,onError:e=>{throw e;}}));
   window.renderMixedTerminals(false);
  });
  await page.getByTestId('shared-terminal-panel').waitFor({state:'attached'});
  assert.deepEqual(await page.evaluate(()=>window.mixedTerminalTrace),[]);
  await page.evaluate(()=>window.renderMixedTerminals(true));
  const list=page.getByTestId('terminal-session-tabs');
  const key=(...parts)=>JSON.stringify(parts);
  const tab=(...parts)=>list.locator(`[data-terminal-key=${JSON.stringify(key(...parts))}]`);
  const plain=tab('shared','shared-A'),base=tab('managed','master-B','connection',null),shell=tab('managed','master-B','shell','managed-B'),signIn=tab('managed','master-C','auth',null);
  await shell.waitFor();await signIn.waitFor();
  assert.equal(await tab('managed','master-B','shell','foreign-B').count(),0);
  assert.equal(await tab('shared','retired-shell').count(),0);
  assert.equal(await list.locator('[aria-selected="true"]').count(),0);
  assert.deepEqual(await page.evaluate(()=>[...new Set(window.mixedTerminalTrace.map(row=>row.method))].sort()),['compute.sshConnection.list','sharedTerminal.list']);
  const output=page.locator('.shared-terminal-host:visible .xterm-rows');
  await plain.click();await output.getByText('Plain A original output',{exact:true}).waitFor();
  const originalTerminal=await output.elementHandle();
  // Independent catalogues may complete in either order. Home and End move
  // focus to the rendered ends without activating or reordering a session.
  const available=list.getByRole('tab').and(page.locator(':enabled'));
  await plain.press('End');assert.equal(await available.last().evaluate(node=>node===document.activeElement),true);
  assert.equal(await plain.getAttribute('aria-selected'),'true','keyboard focus does not activate a terminal');
  await available.last().press('Home');assert.equal(await available.first().evaluate(node=>node===document.activeElement),true);
  await base.click();await page.waitForFunction(()=>document.querySelector('[data-terminal-key][aria-selected="true"]')?.dataset.terminalKey===JSON.stringify(['managed','master-B','connection',null]));
  assert.equal(await output.count(),0,'viewing the master does not select a shell');
  await shell.click();await output.getByText('Managed B original output',{exact:true}).waitFor();
  await signIn.click();await output.getByText('Private sign-in prompt',{exact:true}).waitFor();
  await plain.click();await output.getByText('Plain A original output',{exact:true}).waitFor();
  assert.equal(await originalTerminal.evaluate(node=>node===document.querySelector('.terminal-view:not([hidden]) .xterm-rows')),true);
  await shell.click();await output.getByText('Managed B original output',{exact:true}).waitFor();
  const trace=await page.evaluate(()=>window.mixedTerminalTrace);
  assert.equal(trace.filter(row=>row.method==='sharedTerminal.read'&&row.data.sessionId==='managed-B'&&row.data.cursor===0).length,1);
  assert(!trace.some(row=>['compute.resource.activate','compute.sshConnection.open','compute.sshConnection.completeLogin','compute.sshConnection.openShell','compute.sshService.connect','sharedTerminal.open','sharedTerminal.owner','sharedTerminal.close'].includes(row.method)));
 });
 await check('workspace-flow-adopt-agent-draft-in-original-chat',async page=>{
  await page.setViewportSize({width:1440,height:920});
  await page.evaluate(()=>{
   const owner='chat-adoption',original=window.studio.invoke,test=window.__test;
   const rows=new Map(),tasks=new Map();for(const threadId of [owner,'another-chat'])rows.set(threadId,{provider:'codex',threadId,id:'codex:'+threadId,name:threadId,projectId:null,taskId:null,updatedAt:1});
   localStorage.setItem('studio.conversation','codex:'+owner);localStorage.setItem('studio.section','home');
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.list')return [...rows.values()];if(method==='task.list')return [...tasks.values()];
    if(method==='conversation.select')return rows.get(data.id?.split(':')[1]);if(method==='conversation.remember')return rows.get(data.threadId);
    if(method==='conversation.setPlanning'){test.calls.push({method,data});const row={...rows.get(data.threadId),planningMode:data.enabled,updatedAt:5};rows.set(data.threadId,row);return row;}
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {thread:{id:data.params.threadId,turns:[]},model:'fixture-model'};
    return original(method,data);
   };
   // Same ordered receipts as the SQLite transaction; this case tests their renderer consumer.
   window.savedWorkflowReceipt=threadId=>{const id='draft-'+threadId,conversation={...rows.get(threadId),taskId:id,planningMode:true,updatedAt:3};rows.set(threadId,conversation);
    const task={id,provider:'codex',threadId,name:'讨论整理 · '+threadId,workflowVersion:2,conversationDraft:true,phase:'review',parameterRevision:1,updatedAt:3,parameters:{stride:4},steps:[{id:'sampling',title:'采样',fields:[{key:'stride',label:'采样间隔',type:'integer',required:true}]}],missingFields:[],artifacts:[],review:{status:'not_run'}};tasks.set(id,task);
    for(const event of [{method:'studio/conversationUpdated',params:{conversation,planningChanged:true}},{method:'studio/taskUpdated',params:{task,showFlow:false}}])test.events.forEach(fn=>fn({...event,provider:'codex'}));};
   return window.renderTest('App');
  });
  const owner='chat-adoption',plan=page.getByTestId('agent-planning-mode');await page.locator('.agent-heading-title').getByText(owner,{exact:true}).waitFor();
  assert.equal(await plan.isChecked(),false);await page.evaluate(()=>window.savedWorkflowReceipt('another-chat'));
  assert.equal(await plan.isChecked(),false);assert.equal(await page.getByTestId('agent-current-workflow').count(),0);
  await page.evaluate(id=>window.savedWorkflowReceipt(id),owner);await page.waitForFunction(()=>document.querySelector('[data-testid=agent-planning-mode]')?.checked);
  await page.getByTestId('agent-current-workflow').click();const flow=page.getByTestId('agent-task-page');await flow.waitFor();await flow.getByRole('heading',{name:'讨论整理 · '+owner,exact:true}).waitFor();
  await plan.uncheck();await page.waitForFunction(()=>document.querySelector('[data-testid=agent-planning-mode]')?.checked===false);
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.conversation')),'codex:'+owner);
  assert.deepEqual(await page.evaluate(()=>window.__test.calls.filter(c=>['worker.connect','task.create','task.execute','task.deployment.prepare'].includes(c.method)||c.method==='agent.rpc'&&c.data.method==='turn/start')),[]);
 });
 await check('workspace-flow-native-wheel-streaming',async page=>{
  await page.evaluate(()=>{
   document.getElementById('root').style.cssText='height:100vh;display:flex;justify-content:center';
   return window.renderTest('Agent',{width:600,planningMode:false,onPlanningModeChange(){},context:'{}',onError:error=>{throw error;}});
  });
  await page.getByTestId('agent-connect').click();await page.locator('.composer textarea').fill('测试滚动行为');
  await page.getByRole('button',{name:'发送',exact:true}).click();
  await page.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='turn/start'));
  await page.evaluate(()=>{
   const delta=(itemId,text)=>window.__test.events.forEach(fn=>fn({provider:'codex',method:'item/agentMessage/delta',params:{threadId:'fixture-thread',itemId,delta:text}}));
   for(let i=0;i<120;i++)delta('scroll-'+i,'正文 '+i+' · 核对这个步骤的输入。'.repeat(8));
   window.appendDuringScroll=()=>delta('scroll-119',' 新内容');
  });
  await page.locator('[data-message-id="scroll-119"]').waitFor({state:'attached'});
  const log=page.locator('.chat-scroll'),metrics=()=>log.evaluate(n=>({top:n.scrollTop,max:n.scrollHeight-n.clientHeight}));
  await page.waitForFunction(()=>{const n=document.querySelector('.chat-scroll');return n.scrollTop>1000;});
  await log.hover();await page.mouse.wheel(0,-1800);
  await page.waitForFunction(()=>{const n=document.querySelector('.chat-scroll');return n.scrollTop < n.scrollHeight-n.clientHeight-700;});
  const before=await metrics();
  // Keep receiving deltas while the user scrolls down from the middle. The old
  // restore-on-every-update effect could pull the viewport back to the saved anchor.
  await page.evaluate(()=>{const node=document.querySelector('.chat-scroll');window.scrollTrace=[];
   const trace=(event,delta)=>{const p=window.scrollTrace;p.push([event,delta,Math.round(node.scrollTop),node.scrollHeight-node.clientHeight]);if(p.length>28)p.shift();};
   node.addEventListener('wheel',e=>trace('wheel',e.deltaY),{passive:true});node.addEventListener('scroll',()=>trace('scroll',null),{passive:true});
   window.streamTimer=setInterval(window.appendDuringScroll,16);
  });
  try {
   for(let i=0;i<4;i++)await page.mouse.wheel(0,130);
   await page.waitForFunction(top=>document.querySelector('.chat-scroll').scrollTop>top+250,before.top);
   const reading=await metrics();assert(reading.top<reading.max-64,'manual reading position does not jump to the end');
   await page.mouse.wheel(0,6000);
   await page.waitForFunction(()=>{const n=document.querySelector('.chat-scroll');return n.scrollHeight-n.clientHeight-n.scrollTop<5;});
  }catch(error){throw new Error(error.message+'; native scroll (event,delta,top,max)='+JSON.stringify(await page.evaluate(()=>window.scrollTrace)));}
  finally{await page.evaluate(()=>clearInterval(window.streamTimer));}
  assert.equal(await page.getByRole('button',{name:'本次计算文件在哪？'}).count(),0);
 });
}
