import assert from 'node:assert/strict';
import {exerciseFault} from './fsm/fault-condition.mjs';
import path from 'node:path';
import {captureState,captureTransition} from './fsm/capture.mjs';

const profile={id:'guide-resource',version:4,kind:'ssh',name:'Fixture research cluster',host:'fixture.invalid',username:'fixture',port:22,ssh_client:'ssh',mode:'interactive'};
const target={environment_id:'fixture-env',cluster_id:'fixture-scheduler',queue_target_id:'fixture-queue',queue:'short',scheduler:'slurm'};
const copy={
 'zh-CN':{welcome:'欢迎使用 AIMatterLab',agent:'选择你的 AI 助手',compute:'在哪里运行计算？',ready:'开始使用工作台',next:'继续',later:'稍后配置',remote:/^远程集群/,light:'浅色',dark:'深色石墨',setup:'配置资源工具',dismiss:'关闭提示',discuss:'让 Agent 帮我配置',close:'关闭'},
 en:{welcome:'Welcome to AIMatterLab',agent:'Choose your AI assistant',compute:'Where will you compute?',ready:'Explore your workspace',next:'Continue',later:'Set up later',remote:/^Remote cluster/,light:'Light',dark:'Graphite',setup:'Set up resource tools',dismiss:'Dismiss hint',discuss:'Set up with Agent',close:'Close'}
};

async function mountGuide(page,{language='zh-CN',theme='dark',font=18,start='welcome',empty=false,fail=false,withoutProfile=false,readySsh=false}={}){
 await page.evaluate(({language,theme,font,start,empty,fail,withoutProfile,readySsh,profile,target})=>{
  const f=window.__test,original=window.studio.invoke;
  const guide={page:start,directory:'C:/fixture/aim/profile',directoryKind:'profile'};
  const projectScope={profileId:profile.id,profileVersion:profile.version,connectionId:'original-master'};
  Object.assign(f.settings,{language,theme,fontSize:font,minimumFontSize:font===24?18:17,chatFontSize:font});
  if(!withoutProfile){
   const progress={profileId:profile.id,profileVersion:profile.version,name:profile.name,step:'resource-tools',route:'fresh'};
   localStorage.setItem('studio.clusterGuide',JSON.stringify({[JSON.stringify([profile.id,profile.version])]:progress}));
  }
  f.toolReads=0;f.scans=0;
  window.studio.invoke=async(method,data)=>{
   if(method==='state')return {...await original(method,data),setupGuide:{...guide}};
   if(method==='onboarding.progress'){f.calls.push({method,data});guide.page=data.page;return {...guide};}
   if(method==='compute.resource.status')return readySsh?{...projectScope,schemaVersion:2,kind:'ssh-connection',selectionId:'guide-selection',status:'selected',authentication:'verified',workflowReady:true,managedRuns:true,alive:true,capabilities:{terminal:{status:'ready',sessionIds:[],operator:'human',agentReady:false},service:{status:'connected',workflowReady:true,operator:'human',agentReady:false},files:{status:'requires_authorized_project',via:'job-service'}}}:{schemaVersion:2,kind:null,selectionId:null,status:'none'};
   if(method==='compute.profiles.list')return {profiles:withoutProfile?[]:[profile],defaults:{distribution:'Ubuntu',root:'~/fixture',port:8767,ssh_client:'ssh'}};
   if(method==='compute.profiles.read')return profile;
   if(method==='compute.managed.snapshot')return {resources:[],conversations:[],sources:[]};
   if(['compute.console.snapshot','compute.console.refresh'].includes(method))return {resources:[],standalone:[],projects:[],observation:'unverified',checkedAt:null};
   if(method==='compute.sshConnection.list')return {connections:[]};
   if(method==='compute.sshService.registration')return {status:'unconfigured'};
   if(method==='compute.resourceWorkspace.read'){
    f.calls.push({method,data});const root='/home/fixture/AIMatterLab';
    return {...data,root,directories:[root+'/workfile',root+'/software'],status:'confirmed'};
   }
   if(readySsh&&method==='worker.request'&&data.method==='POST'&&data.target==='/api/projects'){
    f.calls.push({method,data});
    if(!data.projectScope||Object.entries(projectScope).some(([key,value])=>data.projectScope[key]!==value))throw Error('Missing exact project scope');
    if(f.projectWorkerChanged)throw Error('project_edit_unavailable');
    f.projectSaved=true;f.project={id:'reviewed-project',...data.data};return f.project;
   }
   if(method.startsWith('tools.resource.')){
    f.calls.push({method,data});
    if(data.resource_id!=='ssh:'+profile.id||data.profile_version!==profile.version)throw Error('Incorrect fixture resource');
    if(method==='tools.resource.list'){
     if(++f.toolReads===1&&fail)throw Error('Fixture tool library temporarily unavailable');
     return {setups:[],installations:readySsh?[{id:'diffraction',name:'Diffraction fit',version:'2.4',engine:'private.diffraction',activation_id:'checked-installation',target:{...target,queue:'short'},inputs:{},outputs:{},parameters:{},verification:{scope:'minimal_scheduler_test',status:'passed',environment_sha256:'c'.repeat(64)}}]:[],summaries:readySsh?[{name:'Plane-wave tool',version:'1',status:'testing',stage:'test'},{name:'Structural analysis',version:'2',status:'active',stage:'active'}]:[],targets:empty?[]:[target],...readySsh?{workfile_root:'/home/fixture/AIMatterLab/workfile',schedulers:[{id:target.cluster_id,name:'Fixture scheduler',scheduler:'slurm',queue:target.queue}]}:{}};
    }
    if(method==='tools.resource.discover'){
     if(f.holdScan)await new Promise(resolve=>{f.finishScan=resolve;});
     if(++f.scans===1&&fail)throw Error('Fixture directory scan temporarily unavailable');
     return {directory:data.directory,truncated:false,candidates:[]};
    }
    throw Error('Unexpected tool setup action '+method);
   }
   return original(method,data);
  };
  return window.renderTest('App');
 },{language,theme,font,start,empty,fail,withoutProfile,readySsh,profile,target});
}

async function visibleInWindow(locator){
 await locator.scrollIntoViewIfNeeded();
 const box=await locator.boundingBox(),viewport=locator.page().viewportSize();
 assert.ok(box&&box.x>=-1&&box.y>=-1&&box.x+box.width<=viewport.width+1&&box.y+box.height<=viewport.height+1,JSON.stringify({box,viewport}));
}

async function noDispatch(page){
 const actions=await page.evaluate(()=>window.__test.calls.filter(({method,data})=>[
  'compute.sshConnection.open','compute.sshService.connect','compute.managed.publish','compute.resourceWorkspace.confirm','task.execute','sharedTerminal.owner'
 ].includes(method)||method==='agent.rpc'&&data.method==='turn/start'||method.startsWith('tools.resource.')&&!['tools.resource.list','tools.resource.discover'].includes(method)));
 assert.deepEqual(actions,[]);
}

export async function frontendClusterOnboardingCases({check,out}){
 await check('fault-app-reopen-setup-guide',async page=>{
  await mountGuide(page,{start:'complete'});
  const open=page.getByTestId('open-setup-guide');await open.waitFor();
  await exerciseFault(page,'c-8e5ceed2989239d261',async()=>{await open.click();await page.getByTestId('setup-assistant').getByRole('heading',{name:'欢迎使用 AIMatterLab'}).waitFor();});
 });
 if(process.env.STUDIO_FSM_CAPTURE==='1')await check('fsm-ops-guided-asset-and-resource-tools',async page=>{
  await mountGuide(page,{start:'ready'});
  const guide=page.getByTestId('setup-assistant'),back=page.getByTestId('setup-lesson');
  await guide.locator('.setup-tour-start').press('Enter');
  await captureTransition(page,{from:'setup.tour.assets',to:'setup.lesson.assets',button:'打开数据资产',action:async()=>{
   await guide.getByRole('button',{name:'打开数据资产'}).press('Enter');await page.locator('[data-lesson=assets]').waitFor();
   await page.locator('.guide-spotlight[data-ready=true]').waitFor();
  }});
  await back.press('Enter');await guide.waitFor();
  await captureTransition(page,{from:'setup.ready',to:'setup.lesson.tools',button:'配置科学工具',action:async()=>{
   await guide.getByTestId('setup-first-resource-tool').press('Enter');await page.getByTestId('resource-tool-setup').waitFor();await page.locator('.guide-spotlight[data-ready=true]').waitFor();
  }});
 });
 for(const purpose of ['login','service'])if(process.env.STUDIO_FSM_CAPTURE==='1')await check('fsm-ops-guided-ssh-'+purpose,async page=>{
  await mountGuide(page,{start:'compute'});
  const guide=page.getByTestId('setup-assistant');
  await guide.getByRole('button',{name:/远程集群/}).click();
  await guide.getByRole('button',{name:'配置 SSH 连接'}).press('Enter');const manager=page.getByTestId('compute-resource-manager');
  const profile=manager.getByTestId('saved-compute-profile');await profile.waitFor();
  if(purpose==='service'){
   await profile.getByRole('button',{name:/编辑连接/}).press('Enter');
   const editor=manager.getByTestId('compute-profile-editor');
   await editor.locator('summary').filter({hasText:'高级：Python 环境'}).press('Enter');
   await editor.getByTestId('compute-service-agent-help').press('Enter');
   await page.locator('[data-lesson=ssh-service]').waitFor();
   await page.waitForFunction(()=>document.querySelector('.composer textarea')?.value.includes('作业服务环境'));
   await captureState(page,'setup.lesson.service','从已保存目标进入环境协助，服务课节与待发送的草稿同时可见');
  }else{
   await page.evaluate(()=>{
    const f=window.__test,original=window.studio.invoke;
    const pending={schemaVersion:2,profileId:'guide-resource',profileVersion:4,connectionId:'fixture-login',status:'authenticating',authentication:'pending',capabilities:{multiplex:false,manualHandoff:true},terminalSessionIds:[],serviceIds:[],revision:1};
    window.studio.invoke=async(method,data)=>{
     if(method==='compute.sshConnection.list')return {connections:f.guideOpened?[pending]:[]};
     if(method==='compute.sshConnection.open'){f.guideOpened=true;return {...pending,loginRequestId:data.requestId};}
     if(method==='compute.sshConnection.loginStatus')return {connection:pending,login:{status:'waiting_authentication'}};
     if(method==='compute.sshConnection.authRead')return {...pending,state:pending,cursor:1,output:data.cursor?'':'Synthetic SSH lesson login prompt',dropped:false};
     if(method==='compute.sshConnection.authResize')return {resized:true};
     return original(method,data);
    };
   });
   await profile.getByRole('button',{name:'交互式登录',exact:true}).press('Enter');
   await page.locator('[data-lesson=ssh-login]').waitFor();
   await page.getByRole('region',{name:'SSH 登录终端'}).locator('.xterm-rows').getByText('Synthetic SSH lesson login prompt',{exact:false}).waitFor();
   await captureState(page,'setup.lesson.login','已保存的 SSH 连接进入人工登录，原私有终端、引导及返回控件可见');
  }
 });
 if(process.env.STUDIO_FSM_CAPTURE==='1')await check('fsm-ops-guide-first-load',async page=>{
  await page.evaluate(()=>{
   const original=window.studio.invoke;
   window.studio.invoke=async(method,data)=>{
    if(method==='state'){
     await new Promise(resolve=>window.__test.finishGuideLoad=resolve);
     return {...await original(method,data),setupGuide:{page:'welcome',directory:'C:/fixture/profile',directoryKind:'profile'}};
    }
    return original(method,data);
   };
   return window.renderTest('App');
  });
  await page.waitForFunction(()=>!!window.__test.finishGuideLoad);
  await captureTransition(page,{from:'setup.entry',to:'setup.welcome',button:'读取欢迎进度',action:async()=>{
   await page.evaluate(()=>window.__test.finishGuideLoad());await page.getByRole('heading',{name:'欢迎使用 AIMatterLab'}).waitFor();
  }});
 });
 if(process.env.STUDIO_FSM_CAPTURE==='1')await check('fsm-ops-onboarding-preferences-and-lessons',async page=>{
  await mountGuide(page,{start:'welcome'});
  const guide=page.getByTestId('setup-assistant'),edge=(from,to,button,action)=>captureTransition(page,{from,to,button,action});
  await guide.getByRole('heading',{name:'欢迎使用 AIMatterLab'}).waitFor();
  await page.evaluate(()=>{
   const original=window.studio.invoke;let attempts=0;
   window.studio.invoke=async(method,data)=>{
    if(method==='onboarding.progress'&&data.page==='agent'){
     const n=++attempts;await new Promise(resolve=>window.__test.finishGuidePage=resolve);
     if(n===1)throw Error('Fixture progress save unavailable');
    }
    return original(method,data);
   };
  });
  const next=guide.getByRole('button',{name:'继续',exact:true}),fail=guide.getByRole('alert');
  const start=async()=>{await page.evaluate(()=>window.__test.finishGuidePage=null);await next.click();await page.waitForFunction(()=>!!window.__test.finishGuidePage);};
  const finish=()=>page.evaluate(()=>window.__test.finishGuidePage());
  await edge('setup.welcome','setup.pending','继续',start);
  await edge('setup.pending','setup.error','提交失败',async()=>{await finish();await fail.getByText('Fixture progress save unavailable').waitFor();});
  await edge('setup.error','setup.pending','重新操作',start);
  await edge('setup.pending','setup.agent','助手偏好或助手页提交成功',async()=>{await finish();await guide.getByRole('heading',{name:'选择你的 AI 助手'}).waitFor();});
  const dialog=page.getByRole('dialog',{name:/账号与 API/});
  await edge('setup.agent','setup.account','配置账号',async()=>{await guide.getByRole('button',{name:'配置账号',exact:true}).click();await dialog.waitFor();});
  await edge('setup.account','setup.agent','关闭账号配置',async()=>{
   const tip=page.getByTestId('guide-spotlight');
   if(await tip.isVisible())await tip.getByRole('button',{name:'关闭提示'}).press('Enter');
   await dialog.getByRole('button',{name:'关闭',exact:true}).first().press('Enter');await dialog.waitFor({state:'detached'});
  });
  await edge('setup.agent','setup.lesson.model','试发一条消息',async()=>{
   await guide.getByRole('button',{name:'试发一条消息'}).press('Enter');await page.locator('[data-lesson="model-test"]').waitFor();
  });
  const back=page.getByTestId('setup-lesson');
  const returnToGuide=async()=>{await back.press('Enter');await guide.waitFor();};
  await edge('setup.lesson.model','setup.agent','返回引导',returnToGuide);
  await next.press('Enter');await guide.getByRole('heading',{name:'在哪里运行计算？'}).waitFor();
  await captureState(page,'setup.compute','计算位置选择及恢复集群课节入口');
  await exerciseFault(page,'c-da7d9540a7abb4127f',async()=>{
   await guide.getByRole('button',{name:/远程集群/}).click();
   await guide.getByTestId('setup-resume-cluster').waitFor();
  });
  await captureState(page,'setup.cluster.resume','此 SSH 目标已有课节记录，显示继续集群实操');
  await guide.getByRole('button',{name:'稍后配置',exact:true}).press('Enter');await guide.getByRole('heading',{name:'开始使用工作台'}).waitFor();
  await edge('setup.ready','setup.ready.checks','验证计算环境',async()=>{
   await guide.getByRole('button',{name:'验证计算环境'}).click();await guide.getByLabel('选择安装短例').waitFor();
  });
  await edge('setup.ready.checks','setup.lesson.check','在对话中准备短例',async()=>{
   await guide.getByRole('button',{name:'在对话中准备短例'}).press('Enter');await page.locator('[data-lesson="short-check"]').waitFor();
  });
  await edge('setup.lesson.check','setup.ready','返回引导',returnToGuide);
  await edge('setup.ready','setup.lesson.terminal','用对话练习终端操作',async()=>{
   await guide.getByTestId('setup-terminal-practice').press('Enter');await page.locator('[data-lesson="ssh-terminal-practice"]').waitFor();
  });
  await edge('setup.lesson.terminal','setup.ready','返回引导',returnToGuide);
 });
 await check('setup-spotlight-preserves-modal-close',async page=>{
  await page.setViewportSize({width:1024,height:768});
  await mountGuide(page,{language:'en',font:20,start:'ready'});
  const guide=page.getByTestId('setup-assistant');
  await guide.getByTestId('setup-first-resource-tool').click();
  const dialog=page.getByRole('dialog',{name:'Set up resource tools',exact:true});
  await page.locator('.guide-spotlight[data-ready="true"][data-step="resource-tools"][data-modal="true"]').waitFor();
  const close=dialog.getByRole('button',{name:'Close',exact:true});
  assert.equal(await close.evaluate(element=>{
   const {x,y,width,height}=element.getBoundingClientRect();
   return element.contains(document.elementFromPoint(x+width/2,y+height/2));
  }),true);
  await close.click();
  await dialog.waitFor({state:'detached'});
  await noDispatch(page);
 });
 const dimensions=[{width:1366,height:768,font:18,route:'fresh'},{width:1024,height:768,font:24,route:'existing'},{width:630,height:720,font:18,route:'custom'}];
 for(const {width,height,font,route} of dimensions)for(const language of ['zh-CN','en'])for(const theme of ['dark','light']){
  const name=`cluster-novice-experience-${width}x${height}-${language}-${theme}`;
  await check(name,async page=>{
   await page.setViewportSize({width,height});
   await mountGuide(page,{language:language==='en'?'zh-CN':'en',theme:theme==='dark'?'light':'dark',font});
   const labels=copy[language],guide=page.getByTestId('setup-assistant');
   await guide.getByRole('button',{name:language==='en'?'English':'简体中文',exact:true}).press('Enter');
   await guide.getByRole('heading',{name:labels.welcome,exact:true}).waitFor();
   await captureState(page,'setup.welcome','引导的界面语言、主题和本地目录选择');
   await guide.getByRole('button',{name:labels[theme],exact:true}).press('Enter');
   await page.waitForFunction(({theme,language,font})=>document.documentElement.dataset.theme===theme&&document.documentElement.lang===language&&Math.abs(parseFloat(getComputedStyle(document.documentElement).fontSize)-font)<.1,{theme,language,font});
   await guide.getByRole('button',{name:labels.next,exact:true}).press('Enter');
   await guide.getByRole('heading',{name:labels.agent,exact:true}).waitFor();
   await captureState(page,'setup.agent','选择 AI 助手，当前服务商被明确选中');
   assert.equal(await page.locator('#setup-heading').evaluate(el=>el===document.activeElement),true);
   await guide.getByRole('button',{name:labels.later,exact:true}).press('Enter');
   await guide.getByRole('heading',{name:labels.compute,exact:true}).waitFor();
   await captureState(page,'setup.compute','选择本地 WSL、远程集群或稍后连接');
   await guide.getByRole('button',{name:labels.remote}).press('Enter');
   const later=guide.getByRole('button',{name:labels.later,exact:true});
   await visibleInWindow(later);await later.press('Enter');
   await guide.getByRole('heading',{name:labels.ready,exact:true}).waitFor();
   await captureState(page,'setup.ready','引导完成页显示科学工具、环境及练习入口');
   const opener=guide.getByTestId('setup-first-resource-tool');
   await visibleInWindow(opener);await opener.press('Enter');

   const spotlight=page.getByTestId('guide-spotlight'),dismiss=spotlight.getByRole('button',{name:labels.dismiss,exact:true});
   const dialog=page.getByRole('dialog',{name:labels.setup,exact:true});
   await dismiss.waitFor();await visibleInWindow(spotlight.locator('.guide-focus-tip'));
   await captureState(page,'setup.lesson.spotlight','资源工具窗口上的定位提示');
   await dismiss.focus();await page.keyboard.press('Tab');
   assert.equal(await dialog.evaluate(el=>el.contains(document.activeElement)&&!document.activeElement?.closest('.guide-spotlight')),true);
   await page.keyboard.press('Escape');await spotlight.waitFor({state:'hidden'});
   await captureTransition(page,{from:'app.resourceTool',to:'app.rt.'+route,button:{fresh:'安装新工具',existing:'我已有提交脚本',custom:'接入其他软件'}[route],action:async()=>{
    await dialog.getByTestId('resource-tool-'+route).press('Enter');await dialog.getByTestId('resource-tool-target').waitFor();
   }});
   assert.equal(await dialog.getByTestId('resource-tool-'+route).getAttribute('aria-pressed'),'true');
   assert.match(await dialog.innerText(),/Fixture research cluster/);
   assert.equal(await dialog.getByTestId('resource-tool-argv').isVisible(),false);
   assert.equal(await dialog.locator('.modal-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
   await visibleInWindow(dialog.getByRole('button',{name:labels.discuss,exact:true}));
   await page.screenshot({path:path.join(out,name+'.png')});

   const close=dialog.getByRole('button',{name:labels.close,exact:true});
   await close.focus();await page.keyboard.press('Shift+Tab');
   assert.equal(await page.evaluate(()=>document.activeElement?.closest('[data-testid="resource-tool-manual"]')?.tagName==='DETAILS'&&document.activeElement.tagName==='SUMMARY'),true,await page.evaluate(()=>document.activeElement?.outerHTML.slice(0,200)));
   await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
   await page.getByTestId('setup-lesson').press('Enter');await opener.waitFor();
   await page.waitForFunction(()=>document.activeElement?.getAttribute('data-testid')==='setup-first-resource-tool');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await noDispatch(page);
  });
 }

 await check('cluster-novice-experience-empty-library-scan-errors-and-scheduler-return',async page=>{
  await page.setViewportSize({width:630,height:720});
  await mountGuide(page,{start:'ready',empty:true,fail:true});
  await page.getByTestId('setup-first-resource-tool').click();
  const spotlight=page.getByTestId('guide-spotlight');
  await spotlight.getByRole('button',{name:'关闭提示',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'配置资源工具',exact:true}),failure=dialog.locator('.aml-error-state');
  await failure.getByRole('alert').filter({hasText:'暂时无法核对资源工具'}).waitFor();
  if(!await failure.locator('details').evaluate(el=>el.open))await failure.locator('summary').click();
  await failure.getByText('Fixture tool library temporarily unavailable').waitFor();
  const retry=failure.getByRole('button',{name:'刷新状态',exact:true});await retry.waitFor();assert.equal(await retry.count(),1);
  await retry.focus();assert.equal(await retry.evaluate(element=>document.activeElement===element),true);await retry.press('Enter');
  const existing=dialog.getByTestId('resource-tool-existing');await existing.waitFor();assert.equal(await existing.count(),1);await existing.click();
  await dialog.getByRole('heading',{name:'没有可用的测试目标',exact:true}).waitFor();
  assert.equal(await dialog.getByTestId('resource-tool-target').count(),0);
  assert.equal(await dialog.getByTestId('resource-tool-configure-project').count(),0);
  await dialog.getByTestId('resource-tool-scan-path').fill('/home/fixture/scripts');
  const scan=dialog.getByTestId('resource-tool-scan');
  const scanFrom=async from=>{
   await page.evaluate(()=>{window.__test.holdScan=true;window.__test.finishScan=null;});
   await captureTransition(page,{from,to:'app.rt.scanning',button:'扫描脚本',action:async()=>{
    await scan.click();await page.waitForFunction(()=>!!window.__test.finishScan);
    assert.equal(await scan.getAttribute('aria-busy'),'true');
   }});
  };
  const finishScan=()=>page.evaluate(()=>{window.__test.holdScan=false;window.__test.finishScan();});
  await scanFrom('app.rt.existing');
  await captureTransition(page,{from:'app.rt.scanning',to:'app.rt.scanError',button:'扫描失败',action:async()=>{
   await finishScan();await failure.locator('summary').click();await failure.getByText('Fixture directory scan temporarily unavailable').waitFor();
  }});
  await scanFrom('app.rt.scanError');
  await captureTransition(page,{from:'app.rt.scanning',to:'app.rt.existing',button:'扫描完成',action:async()=>{
   await finishScan();await dialog.getByText('在此目录中没有找到可登记的脚本。',{exact:true}).waitFor();
  }});
  assert.equal(await dialog.getByTestId('resource-tool-scan-path').inputValue(),'/home/fixture/scripts');
  await dialog.getByTestId('resource-tool-manual').locator('summary').click();
  assert.equal(await dialog.getByTestId('resource-tool-plan').isDisabled(),true);
  await captureState(page,'app.rt.manual','展开当前资源的手动配置表单，尚无可用的测试目标');
  await dialog.getByTestId('resource-tool-manual').locator('summary').click();
  await page.screenshot({path:path.join(out,'cluster-novice-empty-retry.png')});
  await dialog.getByTestId('resource-tool-configure-scheduler').click();
  const service=page.getByTestId('ssh-service-settings');await service.waitFor();
  await captureState(page,'ops.chooser.service','原资源的作业服务设置');
  assert.match(await service.innerText(),/Fixture research cluster/);
  await page.keyboard.press('Escape');await dialog.waitFor();
  assert.equal(await dialog.getByTestId('resource-tool-existing').getAttribute('aria-pressed'),'true');
  await dialog.getByRole('heading',{name:'没有可用的测试目标',exact:true}).waitFor();
  assert.equal(await dialog.getByTestId('resource-tool-scan-path').inputValue(),'/home/fixture/scripts');
  await dialog.getByText('在此目录中没有找到可登记的脚本。',{exact:true}).waitFor();
  const calls=await page.evaluate(()=>window.__test.calls);
  assert.deepEqual(calls.filter(call=>call.method==='tools.resource.discover').map(call=>call.data.directory),['/home/fixture/scripts','/home/fixture/scripts']);
  assert.deepEqual(calls.filter(call=>call.method==='compute.resourceWorkspace.read').map(call=>call.data),[{profileId:profile.id,profileVersion:profile.version}]);
  await noDispatch(page);
 });

 await check('cluster-novice-experience-unconfigured-first-use',async page=>{
  await page.setViewportSize({width:630,height:720});
  await mountGuide(page,{start:'ready',withoutProfile:true,language:'en',theme:'light'});
  await page.getByTestId('setup-first-resource-tool').click();
  const console=page.getByTestId('compute-resource-console');await console.waitFor();
  await console.getByText('No saved compute connections',{exact:true}).waitFor();
  await page.getByTestId('setup-lesson').click();await page.getByTestId('setup-first-resource-tool').waitFor();
  assert.equal(await page.getByTestId('resource-tool-setup').count(),0);
  await noDispatch(page);
 });

 await check('session-ssh-files-preview-and-hashed-download-without-project',async page=>{
  await page.evaluate(async()=>{
   const Component=(await import('/frontend/features/cluster/ClusterFiles.tsx')).default;
   window.__test.fileReads=[];
   window.studio.invoke=async(method,data)=>{
    window.__test.fileReads.push({method,data});
    if(method==='conversation.clusterFiles.browse')return {relative:data.relative,exists:true,base64:btoa('preview'),sha256:'a'.repeat(64),size:7};
    if(method==='conversation.clusterFiles.download')return {path:'saved.xyz',sha256:data.expected_sha256,bytes:7};
    throw Error('Unexpected file operation '+method);
   };
   window.renderWithProviders(window.React.createElement(Component,{conversationId:'codex:files',profileVersion:3,clusterId:'remote',scope:'original',roots:['/fixture'],enabled:true}));
  });
  await page.getByLabel('相对路径',{exact:true}).fill('structure.xyz');
  await page.getByRole('button',{name:'浏览 / 预览',exact:true}).click();
  await page.getByTestId('cluster-file-preview-size').waitFor();
  await page.getByRole('button',{name:'下载文件',exact:true}).click();
  const target={conversationId:'codex:files',cluster_id:'remote',profile_version:3,relative:'structure.xyz',root_index:0};
  assert.deepEqual(await page.evaluate(()=>window.__test.fileReads),[{method:'conversation.clusterFiles.browse',data:target},{method:'conversation.clusterFiles.download',data:{...target,expected_sha256:'a'.repeat(64)}}]);
 });

 await check('session-resource-inventory-works-without-selecting-a-project',async page=>{
  await mountGuide(page,{start:'ready',readySsh:true});
  await page.getByTestId('setup-first-resource-tool').click();
  await page.getByTestId('guide-spotlight').getByRole('button',{name:'关闭提示',exact:true}).press('Enter');
  const tools=page.getByRole('dialog',{name:'配置资源工具',exact:true});
  const installation=tools.getByTestId('cluster-installed-tool');
  await installation.waitFor({state:'attached'});
  if(!await installation.isVisible())await tools.locator('summary').filter({hasText:'此集群已安装的工具'}).click();
  await installation.waitFor();assert.match(await installation.innerText(),/Diffraction fit · 2.4/);assert.match(await installation.innerText(),/fixture-env · short/);
  assert.equal(await installation.getByRole('button').count(),0);
  const inventory=tools.getByTestId('resource-tool-summary').first().locator('..');
  if(!await inventory.isVisible())await tools.locator('summary').filter({hasText:'此资源的工具与配置记录'}).click();
  assert.match(await inventory.innerText(),/Plane-wave tool.*最小测试中/s);assert.match(await inventory.innerText(),/Structural analysis.*工具已激活/s);
  assert.equal(await inventory.getByRole('button').count(),0);
  await tools.getByTestId('resource-tool-custom').click();
  const targets=tools.getByTestId('resource-tool-target');
  await targets.waitFor();assert.match(await targets.innerText(),/fixture-env/);
  assert.equal(await tools.getByTestId('resource-tool-configure-project').count(),0);
  assert.equal(await tools.getByTestId('resource-tool-plan').isDisabled(),true);
  await tools.getByTestId('resource-tool-description').fill('Inspect the existing tools on this resource.');
  await tools.getByTestId('resource-tool-discuss').click();
  await page.waitForFunction(()=>document.querySelector('.composer textarea')?.value.includes('list_resource_tools'));
  assert.equal(await page.getByTestId('agent-planning-mode').isChecked(),false);
  await noDispatch(page);
 });

 await check('cluster-novice-experience-offline-workspace-copy-stays-with-the-saved-chat',async page=>{
  await page.evaluate(()=>{
   const f=window.__test,original=window.studio.invoke;
   const saved={provider:'kimi',threadId:'offline-workflow',id:'kimi:offline-workflow',name:'Saved workflow',taskId:'workflow',projectId:null};
   const other={...saved,threadId:'other',id:'kimi:other',name:'Second saved chat'};
   const receipt={status:'last_confirmed',profileId:'guide-resource',resourceId:'workspace-owner',workspaceId:'workspace',root:'/home/fixture/AIMatterLab',path:'/home/fixture/AIMatterLab/workfile/2026-11-20/task-0001',date:'2026-11-20',taskNumber:1,checkedAt:Date.now()};
   f.copied=[];f.workspaceReadCount=0;
   Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{f.copied.push(value);}}});
   window.studio.invoke=async(method,data)=>{
    if(method==='agent.connect')throw Error('Fixture model provider offline');
    if(method==='compute.resourceWorkspace.session'){
     f.calls.push({method,data});
     if(data.profileId!==receipt.profileId)throw Error('Incorrect workspace resource');
     if(++f.workspaceReadCount===1)return new Promise(resolve=>{f.completeOldWorkspace=()=>resolve(receipt);});
     return f.workspaceOwner.id===other.id?{status:'unassigned'}:receipt;
    }
    return original(method,data);
   };
   f.openWorkspaceOwner=(viewer,nonce)=>{
    f.workspaceOwner=viewer==='saved'?saved:other;
    return window.renderTest('Agent',{workspaceProfileId:receipt.profileId,selectedLocalConversation:f.workspaceOwner,sessionSelection:{nonce,conversation:f.workspaceOwner},planningMode:false,onPlanningModeChange(){},context:'{}',onError(){}});
   };
   return f.openWorkspaceOwner('saved','first');
  });
  const workspace=page.getByTestId('agent-session-workspace'),summary=workspace.locator('summary');
  await summary.click();await page.waitForFunction(()=>typeof window.__test.completeOldWorkspace==='function');
  await page.evaluate(()=>window.__test.openWorkspaceOwner('other','second'));
  await page.waitForFunction(()=>document.querySelector('[data-testid="agent-session-workspace"]')?.open===false);
  await summary.click();await workspace.getByText(/此会话尚未执行计算流程/).waitFor();
  await page.evaluate(()=>window.__test.completeOldWorkspace());
  assert.equal(await workspace.getByTestId('session-workspace-path').count(),0);
  await page.evaluate(()=>window.__test.openWorkspaceOwner('saved','restored'));
  await page.waitForFunction(()=>document.querySelector('[data-testid="agent-session-workspace"]')?.open===false);
  await summary.click();await workspace.getByTestId('session-workspace-copy').click();
  await page.getByTestId('toast-region').getByText(/已复制工作目录/).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__test.copied),['/home/fixture/AIMatterLab/workfile/2026-11-20/task-0001']);
  await noDispatch(page);
 });

 await check('setup-experience-workspace-guide-targets-the-directory-input',async page=>{
  await page.evaluate(async()=>{
   const {default:Review}=await import('/frontend/features/compute/ResourceWorkspaceReview.tsx');
   const {default:Lesson}=await import('/frontend/features/onboarding/SetupLesson.tsx');
   const {createElement:h,Fragment}=window.React,prior=window.studio.invoke;
   const owner={connectionId:'fixture-login',profileId:'fixture-profile',profileVersion:3};
   const receipt=root=>({...owner,schemaVersion:2,root,account:'fixture',hostname:'fixture-host',
    directories:[root+'/workfile',root+'/software'],status:'confirmation_required',confirmationId:'reviewed'});
   const observed=window.__workspaceInput={calls:[],confirmed:null};
   window.studio.invoke=async(method,data)=>{
    if(!method.startsWith('compute.resourceWorkspace.'))return prior(method,data);
    observed.calls.push({method,data});
    if(method==='compute.resourceWorkspace.preview')return receipt('/home/fixture/custom');
    if(method==='compute.resourceWorkspace.confirm')return {...receipt('/home/fixture/custom'),status:'confirmed',confirmationId:undefined};
    throw Error('Unexpected workspace mutation');
   };
   window.testRoot.render(h(Fragment,null,h(Lesson,{lesson:{destination:'ssh-workspace'},page:'compute',english:false,
    showFocus:true,onDismiss(){},onRehighlight(){},onReturn(){}}),h(Review,{
    target:owner,resourceName:'Fixture',initial:receipt('/home/fixture/default'),isCurrent:()=>true,
    onClose:()=>window.testRoot.render(null),onConfirmed:value=>{observed.confirmed=value.root;}
   })));
  });
  const input=page.getByTestId('resource-workspace-path'),confirm=page.getByTestId('resource-workspace-confirm'),preview=page.getByTestId('resource-workspace-preview');
  const spotlight=page.getByTestId('guide-spotlight');
  const highlighted=target=>page.waitForFunction(target=>document.querySelector('.guide-spotlight[data-ready="true"]')?.dataset.target===target,target);
  await highlighted('ssh-workspace-confirm');
  await captureState(page,'setup.lesson.workspace','实际工作区确认窗口，指引定位至可用的确认按钮');
  assert.equal(await confirm.isEnabled(),true);
  assert.equal(await preview.innerText(),'重新核对');
  assert.deepEqual(await page.evaluate(()=>window.__workspaceInput.calls),[]);
  await input.click();
  assert.equal(await input.evaluate(element=>element===document.activeElement),true);
  await input.fill('~/custom');
  assert.equal(await confirm.count(),0);
  await highlighted('ssh-workspace-path');
  await input.press('Enter');
  await page.getByText('/home/fixture/custom',{exact:true}).waitFor();
  await highlighted('ssh-workspace-confirm');
  assert.equal(await input.getAttribute('data-guide-target'),null);
  assert.equal(await preview.getAttribute('data-guide-target'),null);
  await input.fill('~/another');
  await highlighted('ssh-workspace-path');
  assert.equal(await confirm.count(),0);
  await input.fill('~/custom');
  await preview.click();
  await highlighted('ssh-workspace-confirm');
  await confirm.click();
  await spotlight.waitFor({state:'detached'});
  await page.waitForFunction(()=>window.__workspaceInput.confirmed==='/home/fixture/custom');
  const calls=await page.evaluate(()=>window.__workspaceInput.calls);
  assert.deepEqual(calls.map(call=>call.method),['compute.resourceWorkspace.preview','compute.resourceWorkspace.preview','compute.resourceWorkspace.confirm']);
  assert.equal(calls[0].data.directory,'~/custom');assert.equal(calls[2].data.confirmationId,'reviewed');
 });
}
