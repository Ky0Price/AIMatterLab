import {captureState,captureTransition} from './fsm/capture.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import {packageRecord,configurationRecord} from '../tests/helpers/tool-packages-components.mjs';
import {executionConfiguration, groupRecord, workflowRead} from '../tests/helpers/tool-workflows-components.mjs';
import {sshSourceId} from '../backend/main/compute/worker-service-version.mjs';

export async function frontendContinuousWorkCases({check,out}){
 await check('continuous-work-late-update-check-rejection-keeps-ready-observation',async page=>{
  await page.evaluate(async()=>{
   const {SoftwareUpdate,useWorkspaceUpdate}=await import('/frontend/features/settings/SoftwareUpdate.tsx');
   const fixture=window.__test, original=window.studio.invoke;
   window.studio.invoke=async(method,data)=>{
    if(method==='updates.status')return {phase:'idle',sequence:1,currentVersion:'0.2.20'};
    if(method==='updates.check')return new Promise((_resolve,reject)=>{fixture.rejectUpdate=reject;});
    return original(method,data);
   };
   function Screen(){return window.React.createElement(SoftwareUpdate,useWorkspaceUpdate());}
   window.renderWithProviders(window.React.createElement(Screen));
  });
  await page.getByRole('button',{name:'检查更新',exact:true}).click();
  await page.waitForFunction(()=>!!window.__test.rejectUpdate);
  await page.evaluate(()=>{
   const event={method:'studio/update',params:{phase:'ready',sequence:2,currentVersion:'0.2.20',version:'0.2.21'}};
   for(const receive of window.__test.events)receive(event);
  });
  const ready=page.getByText('更新已就绪，可在方便时重启。',{exact:true});
  await ready.waitFor();
  await page.evaluate(async()=>{
   window.__test.rejectUpdate(Error('Delayed check transport rejected'));
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  assert.equal(await ready.isVisible(),true);
  assert.equal(await page.getByText('检查或安装更新失败。',{exact:true}).count(),0);
 });
 await check('continuous-work-roadmap-preview-needs-new-check-after-reconnecting',async page=>{
  await page.evaluate(async()=>{
   const {default:Panel}=await import('/frontend/features/workflows/RoadmapExecutionPanel.tsx');
   const fixture=window.__test;fixture.previews=[];
   window.studio.invoke=async(method,data)=>{
    fixture.calls.push({method,data});
    if(method==='task.roadmap.list')return {rows:[],unavailable:false};
    if(method==='task.roadmap.preview')return new Promise(resolve=>fixture.previews.push(resolve));
    throw Error('Unexpected isolated roadmap request');
   };
   fixture.renderConnection=connected=>window.renderWithProviders(window.React.createElement(Panel,{
    taskId:'same-roadmap',revision:'same-revision',connected,configured:true,disabled:false,
    nodes:[],environments:[],onRun(){},focusKey:'open',
   }));
   fixture.finishPreview=(index,label)=>fixture.previews[index]({snapshot_sha256:'a'.repeat(64),
    snapshot:{original_request:label,initial:{},target:{environment_id:'fixture'},steps:[],goals:[]}});
   fixture.renderConnection(true);
  });
  const preview=page.getByTestId('roadmap-preview'), confirm=page.getByTestId('roadmap-confirm');
  await preview.click();
  await page.waitForFunction(()=>window.__test.previews.length===1);
  await page.evaluate(async()=>{
   window.__test.renderConnection(false);
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   window.__test.renderConnection(true);
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   window.__test.finishPreview(0,'Expired roadmap');
  });
  await page.getByRole('button',{name:'核对执行快照',exact:true}).waitFor();
  assert.equal(await confirm.count(),0);
  assert.equal(await page.getByText('Expired roadmap',{exact:true}).count(),0);
  await preview.click();
  await page.waitForFunction(()=>window.__test.previews.length===2);
  await page.evaluate(()=>window.__test.finishPreview(1,'Current roadmap'));
  await page.getByText('Current roadmap',{exact:true}).waitFor();
  assert.equal(await confirm.isVisible(),true);
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(row=>row.method==='task.roadmap.confirm').length),0);
 });
 await check('continuous-work-roadmap-queue-read-error-survives-edit-and-reopen-retries',async page=>{
  await page.evaluate(async()=>{
   const {default:Panel}=await import('/frontend/features/workflows/RoadmapExecutionPanel.tsx');
   const fixture=window.__test;
   fixture.queueReads=[];
   window.studio.invoke=async(method,data)=>{
    fixture.calls.push({method,data});
    if(method==='task.roadmap.list')return {rows:[],unavailable:false};
    if(method==='task.deployment.context')return new Promise((resolve,reject)=>fixture.queueReads.push({resolve,reject}));
    throw Error('Unexpected roadmap operation');
   };
   fixture.renderRevision=revision=>window.renderWithProviders(window.React.createElement(Panel,{
    taskId:'queue-roadmap',revision,cluster:true,connected:true,configured:true,disabled:false,
    defaultEnvironment:'cluster',projectId:'project',nodes:[{id:'step',label:'Step'}],environments:[],onRun(){},
   }));
   fixture.renderRevision('r1');
  });
  const panel=page.getByTestId('roadmap-execution'),summary=panel.locator(':scope > summary');
  await summary.click();
  await page.waitForFunction(()=>window.__test.queueReads.length===1);
  await page.evaluate(async()=>{
   window.__test.renderRevision('r2');
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   window.__test.queueReads[0].reject(Error('Queue directory unavailable'));
  });
  await panel.getByText('Queue directory unavailable',{exact:true}).waitFor();
  await summary.click();
  await page.waitForFunction(()=>!document.querySelector('[data-testid="roadmap-execution"]').open);
  await summary.click();
  await page.waitForFunction(()=>window.__test.queueReads.length===2);
  await page.evaluate(()=>window.__test.queueReads[1].resolve({taskId:'queue-roadmap',
   clusters:[{id:'cluster',version:1,queue_targets:[{id:'q',queue:'Recovered queue',enabled:true}]}],
   projects:[{id:'project',policy:{cluster_queue_policies:{cluster:{profile_version:1,new_submission_order:['q']}}}}],
  }));
  await panel.locator('summary').filter({hasText:'各步骤的队列与环境'}).click();
  await panel.locator('option[value="q"]').waitFor({state:'attached'});
  assert.equal(await panel.locator('option[value="q"]').textContent(),'Recovered queue · q');
  assert.equal(await panel.getByText('Queue directory unavailable',{exact:true}).count(),0);
  assert.deepEqual(await page.evaluate(()=>window.__test.calls.map(call=>call.method)
   .filter(method=>method!=='task.roadmap.list')),['task.deployment.context','task.deployment.context']);
 });
 await check('continuous-work-consumer-target-confirmation-follows-rendered-revision',async page=>{
  await page.evaluate(async()=>{
   const {default:DeploymentPanel}=await import('/frontend/features/workflows/DeploymentPanel.tsx');
   const f=window.__test,original=window.studio.invoke;
   const task={id:'consumer-revision',name:'Consumer review',provider:'codex',threadId:'consumer',workflowVersion:2,
    parameters:{engine:'bias.validate'},parameterRevision:1,updatedAt:1,steps:[],artifacts:[],workspaceChoice:'draft',
    deployment:{revision:1,config:{target:'local',projectId:'project',targetId:'env',inputSource:'local',directoryName:'consumer-review',
     maxSeconds:60,gpu:0,resources:{cpus:1,gpus:1,memory_mb:1024,queue:'',account:''}}}};
   f.targetStatusReads=[];f.targetAdvisoryCommits=[];
   window.studio.invoke=async(method,data)=>{
    if(method==='task.consumerTarget.status'){
     f.calls.push({method,data});
     return new Promise(resolve=>f.targetStatusReads.push(resolve));
    }
    if(method==='task.localReview.status')return {taskId:task.id,provider:task.provider,threadId:task.threadId,
     parameterRevision:f.consumerRevision,scope:'local',status:'not_run'};
    return original(method,data);
   };
   function Probe({task}){
    window.React.useLayoutEffect(()=>{
     f.targetAdvisoryCommits.push({revision:task.parameterRevision,
      advisory:!!document.querySelector('[data-testid="deployment-target-advisory"]')});
    },[task]);
    return window.React.createElement(DeploymentPanel,{task,worker:true,projects:[],environments:[],
     onTask(){},onRun(){},onError(){},onRefresh(){}});
   }
   f.renderConsumerRevision=revision=>{
    f.consumerRevision=revision;
    window.renderWithProviders(window.React.createElement(Probe,{task:{...task,parameterRevision:revision}}));
   };
   f.confirmConsumerRevision=(index,parameterRevision)=>f.targetStatusReads[index]({
    taskId:task.id,parameterRevision,deploymentRevision:1,status:'current',
   });
   f.renderConsumerRevision(1);
  });
  const advisory=page.getByTestId('deployment-target-advisory');
  await advisory.waitFor();
  await page.waitForFunction(()=>window.__test.targetStatusReads.length===1);
  await page.evaluate(()=>window.__test.confirmConsumerRevision(0,1));
  await advisory.waitFor({state:'hidden'});
  await page.evaluate(()=>window.__test.renderConsumerRevision(2));
  await advisory.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__test.targetAdvisoryCommits),
   [{revision:1,advisory:true},{revision:2,advisory:true}]);
  await page.waitForFunction(()=>window.__test.targetStatusReads.length===2);
  await page.evaluate(()=>window.__test.confirmConsumerRevision(1,2));
  await advisory.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='task.execute').length),0);
 });
 await check('continuous-work-current-wording-app-advanced-inputs-are-advisory',async page=>{
  await page.evaluate(()=>{const f=window.__test,original=window.studio.invoke;f.conversation={id:'codex:wording',provider:'codex',threadId:'wording',name:'Wording review',projectId:'project',taskId:null};localStorage.setItem('studio.conversation',f.conversation.id);window.studio.invoke=async(method,data)=>method==='conversation.list'?[f.conversation]:method==='worker.status'?{status:'connected',checkedAt:1}:method==='worker.request'&&['/api/runs','/api/cluster-runs'].includes(data.target)?[]:original(method,data);return window.renderTest('App');});
  await page.getByTestId('navigate-home').filter({visible:true}).click();await page.locator('.recent-runs').waitFor();assert.match(await page.locator('.recent-runs').innerText(),/尚无运行记录|尚未读取运行记录/);
  await page.getByTestId('open-tool-md').click();
   await page.getByText('直接准备引擎输入（高级）',{exact:true}).click();
   await page.getByTestId('prepare-engine-gpumd.md').click();
  await page.getByRole('button',{name:'创建输入快照与草稿',exact:true}).waitFor();const modal=page.getByRole('dialog');assert.match(await modal.innerText(),/检查结果单独记录，可在授权范围内提交/);assert.doesNotMatch(await modal.innerText(),/验证通过后才能提交|复核后才能提交/);assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute'||c.method==='worker.request'&&c.data?.method==='POST').length),0);
 });
 for(const language of ['zh-CN','en'])await check('continuous-work-current-wording-pygas-stale-checks-'+language,async page=>{
  await page.evaluate(language=>{
   const sha='a'.repeat(64),template={input:{inputs:{},outputs:{pos:'pos'}},collect:{inputs:{value:'value'},outputs:{cv:'cv'}},output:{inputs:{cv:'cv'},outputs:{}},reduce:{inputs:{value:'value'},outputs:{value:'value'}}};
   const catalog={schema_version:1,status:'passed',source:{files:{'tools/graph_workflow.py':sha}},catalog:{cv:[],bias:[],switch:[],neighbor:[]},ports:{status:'passed',source_sha256:sha,classes:{},templates:{cvonly:template,metad:template},multiple_inputs:[['collect','value']],compatible_pairs:[],reductions:['identity','sum']}},graph={version:2,mode:'cvonly',settings:{cutoff:3},nodes:[],edges:[]};
   window.__test.beforeGraph=structuredClone(graph);return window.renderTest('PygasComposer',{ownerKey:'wording',catalog,sourceReceipt:catalog.source,graph,language,onChange:next=>window.__test.changedGraph=next,onSave:async()=>{},currentSHA:''});
  },language);
  await page.locator('.pg-framework>summary').click();const copy=await page.locator('.pg-framework').innerText();assert.match(copy,language==='en'?/Previous checks.*become stale/:/旧检查将标记过期/);assert.equal(await page.getByTestId('save-pygas-composition').isEnabled(),true);await page.getByLabel('pygas.graph.mode',{exact:true}).selectOption('metad');const graphs=await page.evaluate(()=>({before:window.__test.beforeGraph,after:window.__test.changedGraph}));assert.deepEqual(graphs.after,{...graphs.before,mode:'metad'});assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute'||c.method==='worker.request'&&c.data?.method==='POST').length),0);
 });
 await check('continuous-work-diagnostic-repair-preserves-draft-and-never-auto-sends',async page=>{
  await page.evaluate(async()=>{
   const f=window.__test,original=window.studio.invoke;f.conversation={id:'codex:repair-owner',provider:'codex',threadId:'repair-owner',name:'Repair owner',projectId:'project',taskId:'repair-task'};f.other={...f.conversation,id:'codex:other-owner',threadId:'other-owner',name:'Other conversation',taskId:null};f.task={id:'repair-task',name:'Repair current workflow',provider:'codex',threadId:'repair-owner',projectId:'project',workflowVersion:2,parameterRevision:3,updatedAt:1,parameters:{engine:'pydyn.md'},steps:[],artifacts:[],review:{status:'not_run'},workspaceChoice:'draft',deployment:{revision:2,config:{target:'local',projectId:'project',targetId:'env',inputSource:'local',directoryName:'repair-attempt',maxSeconds:60,gpu:0,resources:{cpus:1,gpus:1,memory_mb:1024,queue:'',account:''}}}};localStorage.setItem('studio.conversation',f.conversation.id);localStorage.setItem('studio.section','agent-task:'+f.task.id);
   const {deploymentDiagnosticJournal,diagnosticContext}=await import('/frontend/features/diagnostics/ui-diagnostics.mjs');deploymentDiagnosticJournal.add(Error('Synthetic actual-input failure: missing required run.py'),diagnosticContext(f.task,f.task.deployment.config,'prepare'));
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.list')return [f.conversation,f.other];
    if(method==='conversation.select'){
     if(data.id===f.conversation.id&&f.deferRepairSelection){
      f.deferRepairSelection=false;
      return new Promise(resolve=>{f.releaseRepairSelection=()=>resolve(f.conversation);});
     }
     return data.id===f.conversation.id?f.conversation:f.other;
    }
    if(method==='conversation.remember')return data.threadId===f.conversation.threadId?f.conversation:f.other;
    if(method==='task.list')return [f.task];
    if(method==='compute.resource.status')return {schemaVersion:1,kind:null,status:'none',selectionId:null};
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method)){
     const original=data.params.threadId===f.conversation.threadId;
     return {model:'fixture-model',thread:{id:data.params.threadId,turns:[{items:[{id:'saved-repair',type:'agentMessage',text:original?'Saved repair history':'Other saved history'}]}]}};
    }
    return original(method,data);
   };
   return window.renderTest('App');
  });
  await page.getByTestId('agent-task-page').waitFor();
  await page.getByTestId('workflow-run-entry').locator(':scope > summary').click();
   await page.getByTestId('open-deployment').click();
  await page.getByTestId('deployment-page').waitFor();
  await page.getByText('Saved repair history',{exact:true}).waitFor();
  const input=page.locator('.composer textarea'),repair=page.getByTestId('diagnostic-repair');
  const sends=()=>page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute'||c.method==='agent.rpc'&&c.data?.method==='turn/start').length);
  await input.fill('Keep my existing unsent instructions');
  const before=await sends();
  await repair.click();
  await page.getByTestId('agent-prompt-proposal').waitFor();
  assert.equal(await input.inputValue(),'Keep my existing unsent instructions');
  await page.getByTestId('agent-prompt-append').click();
  const draft=await input.inputValue();
  assert.match(draft,/^Keep my existing unsent instructions/);
  assert.match(draft,/missing required run.py/);
  assert.match(draft,/"parameterRevision": 3/);
  assert.match(draft,/"taskId": "repair-task"/);
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.conversation')),'codex:repair-owner');
  await page.screenshot({path:path.join(out,'continuous-app-repair-draft.png'),timeout:20000});
  await page.evaluate(()=>{window.__test.deferRepairSelection=true;});
  await repair.click();
  await page.waitForFunction(()=>typeof window.__test.releaseRepairSelection==='function');
  const sidebar=page.getByTestId('conversation-sidebar');
  await sidebar.getByRole('button',{name:'Other conversation',exact:true}).click();
  await page.getByText('Other saved history',{exact:true}).waitFor();
  await input.fill('Keep the other conversation draft');
  await page.evaluate(async()=>{
   window.__test.releaseRepairSelection();
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  assert.equal(await input.inputValue(),'Keep the other conversation draft');
  assert.equal(await page.getByTestId('agent-prompt-proposal').count(),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.conversation')),'codex:other-owner');
  await sidebar.getByRole('button',{name:'Repair owner',exact:true}).click();
  await page.getByText('Saved repair history',{exact:true}).waitFor();
  assert.equal(await input.inputValue(),draft);
  assert.equal(await sends(),before);
 });
 await check('continuous-work-repair-grant-purpose-and-durable-notice',async page=>{
  const record=packageRecord(),configuration=configurationRecord(record,'failed');configuration.install.status='passed';configuration.tests=configuration.tests.map(value=>({...value,status:'failed',reason:'Synthetic functional check finding'}));await page.evaluate(async({record,configuration})=>{
   const f=window.__test,original=window.studio.invoke;document.getElementById('root').className='application';
   window.studio.invoke=async(method,data)=>{
    if(method==='tools.packages.list')return [{...record,name:record.manifest.name}];if(method==='tools.packages.read')return record;
    if(method==='tools.configurations.list')return [{...configuration,worker_binding:{distribution:'Fixture',root:'/fixture',port:1},project_id:configuration.target.project_id,environment_id:configuration.target.environment_id}];
    if(method==='tools.configurations.context')return {provider:'codex',providers:['codex'],hasConversation:true,configuration_id:configuration.configuration_id,owner_key:'isolated-owner'};
    if(method==='tools.configurations.status')return configuration;
    if(method==='tools.configurations.activate'){f.calls.push({method,data});return {...configuration,status:'active',guidance_resources:[],archived_resources:[],execution_skill:{id:'execution',body:'Synthetic execution guidance',sha256:'a'.repeat(64)}};}
    if(method==='tools.configurations.bind'){f.calls.push({method,data});return {status:'bound',configuration_id:configuration.configuration_id};}
    if(method==='tools.configurations.read')return {...configuration,status:'stale',check_findings:[{status:'warning',code:'environment_changed',message:'Original environment evidence is stale'}],guidance_resources:[{id:'registered-installation',role:'installation',paths:['/fixture/installation.md']}],archived_resources:[],execution_skill:{id:'execution',body:'Synthetic execution guidance',sha256:'a'.repeat(64)}};
    if(method==='tools.configurations.grant'){f.calls.push({method,data});return data.purpose==='repair'?{status:'granted',duration:'delegation',expires_at:null}:{status:'granted',duration:'temporary',expires_at:Date.now()+600000};}
    return original(method,data);
   };const {default:Panel}=await import('/frontend/features/tools/ToolPackagesPanel.tsx');window.renderWithProviders(window.React.createElement(Panel,{provider:'codex',onSelect(){}}));
  },{record,configuration});
  await page.getByLabel('已登记工具包',{exact:true}).selectOption(record.package_id);await page.getByLabel('已登记配置',{exact:true}).selectOption(configuration.configuration_id);await page.getByTestId('tool-configuration-activate').click();await page.getByTestId('tool-package-notice').getByText(/执行技能已生成/).waitFor();await page.getByRole('button',{name:'查看执行技能与指导范围',exact:true}).click();await page.getByTestId('tool-environment-findings').waitFor();await page.getByLabel('执行技能服务商',{exact:true}).selectOption('codex');await page.getByTestId('tool-execution-bind').click();await page.getByTestId('tool-package-notice').getByText(/已授权当前对话引用执行技能/).waitFor();await page.getByText('配置、修复或升级的指导授权',{exact:true}).click();await page.locator('.tool-guidance-resource input').check();assert.match(await page.getByTestId('tool-guidance-grant').innerText(),/本次委托/);await page.getByTestId('tool-guidance-grant').click();await page.getByTestId('tool-package-notice').getByText(/重启后保留/).waitFor();assert.match(await page.getByTestId('tool-package-notice').innerText(),/撤销/);await page.getByLabel('前置指导读取用途',{exact:true}).selectOption('update');assert.match(await page.getByTestId('tool-guidance-grant').innerText(),/限时/);await page.getByTestId('tool-guidance-grant').click();await page.getByTestId('tool-package-notice').getByText(/限时授权至/).waitFor();assert.equal(await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='tools.configurations.grant').length),2);assert.equal(await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='tools.configurations.execute'||call.method==='task.execute').length),0);
 });
 await check('continuous-work-app-run-details-retains-chat-until-associated-action',async page=>{
  const group=groupRecord(),configuration=executionConfiguration(undefined,'configuration-A','env');
  const bundle=workflowRead({group,configuration,id:'attempt',taskId:'owner-task',workspaceId:'project'});
  const workerBinding={kind:'ssh',version:2,profileId:'historical-test-profile',profileVersion:1,hostIdentity:{hostname:'fixture',uid:1000,machineId:'historical-test-host'},root:'/synthetic-worker',runtime:'/synthetic-runtime',runtimeId:'a'.repeat(20)};
  const sourceId=sshSourceId(workerBinding);
  await page.evaluate(({bundle,group,workerBinding,sourceId})=>{
   const f=window.__test,original=window.studio.invoke;
   const service={status:'connected',checkedAt:1,sourceKind:'ssh',sourceId,profileId:workerBinding.profileId,
    profileVersion:workerBinding.profileVersion,connectionId:'historical-test-connection',serviceVersion:'current'};
   const {workflow,execution}=bundle,step=execution.steps.at(-1);
   step.run_id=f.run.id;step.status='completed';step.run_status='succeeded';execution.status='completed';workflow.run_ids=[step.run_id];
   f.conversations=['current','owner'].map(id=>({id:'codex:'+id,provider:'codex',threadId:id,name:'Conversation '+id,projectId:'project',taskId:id==='owner'?'owner-task':null}));
   f.task={id:'owner-task',provider:'codex',threadId:'owner',projectId:'project',name:'Associated workflow',workflowVersion:2,workerSourceId:sourceId,parameters:{engine:'pydyn.md'},steps:[],artifacts:[{kind:'run',id:f.run.id}],workspaceChoice:'workspace',workspace:{id:'project',root:'/fixture',workerBinding}};
   f.run={...f.run,status:'succeeded',project_id:execution.target.project_id,environment_id:execution.target.environment_id,
    studio_workflow_binding:{schema_version:1,workflow_id:workflow.id,execution_id:execution.id,step_id:step.id,snapshot_sha256:execution.snapshot_sha256,group_id:execution.group.id,group_version:execution.group.version,configuration_id:step.configuration_id,execution_skill_id:step.execution_skill_id,execution_skill_sha256:'d'.repeat(64)}};
   localStorage.setItem('studio.conversation','codex:current');
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.list')return f.conversations;if(method==='task.list')return [f.task];if(method==='compute.resource.status')return {schemaVersion:1,kind:null,status:'none',selectionId:null};
    if(method==='worker.status')return service;
    if(method==='worker.restore'){
     f.calls.push({method,data});
     if(data?.conversationId==='codex:current'&&Object.keys(data).length===1)return {...service,conversationId:data.conversationId};
     if(data?.taskId===f.task.id&&Object.keys(data).length===1)return {...service,taskId:data.taskId};
     throw Error('Unexpected historical service owner');
    }
    if(method==='worker.request'&&['/api/run/status','/api/run/log'].includes(data.target)){
     f.calls.push({method,data});
     // App.openTask pins sourceId explicitly. AgentTaskPage's status poll uses its
     // already-matched task source; RunDetail's log read pins that same source.
     const log=data.target==='/api/run/log',pinned=data.expectedSourceId!==undefined;
     if(data.method!=='POST'||data.data?.run_id!==f.run.id||Object.keys(data.data).length!==(log?2:1)||
      Object.keys(data).length!==(pinned?4:3)||(pinned&&data.expectedSourceId!==sourceId)||
      (log&&(!pinned||data.data.offset!==0)))throw Error('Unexpected historical run read');
     return log?{offset:0,text:''}:structuredClone(f.run);
    }
    if(method==='conversation.select'){
     f.calls.push({method,data});const selected=f.conversations.find(value=>value.id===data.id);
     return selected?.taskId===f.task.id?{...selected,task:f.task}:selected;
    }
    if(method==='conversation.remember')return f.conversations.find(value=>value.threadId===data.threadId);
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {model:'fixture-model',thread:{id:data.params.threadId,turns:[{items:[{id:'saved-'+data.params.threadId,type:'agentMessage',text:'History for '+data.params.threadId}]}]}};
    if(method==='tools.workflows.locateRun'){
     f.calls.push({method,data});if(data?.origin?.sourceId!==sourceId||data?.binding?.snapshot_sha256!==execution.snapshot_sha256)throw Error('Wrong original run locator');if(f.missingWorkflowLocation)throw Error('Fixture workflow reference unavailable');
     return {task_id:'owner-task',provider:'codex',thread_id:'owner',conversation_id:'codex:owner',workspace_id:'project',workflow_id:workflow.id,execution_id:execution.id,step_id:step.id,run_id:f.run.id,source_id:sourceId,snapshot_sha256:execution.snapshot_sha256};
    }
    if(method==='tools.workflows.context'){
     if(data?.task_id!==f.task.id||Object.keys(data).length!==1)throw Error('Wrong historical workflow owner');
     return {task_id:f.task.id,source_id:sourceId,owner_key:'fixture-owner',workspace_id:f.task.workspace.id,worker_binding:workerBinding,groups:[],configurations:[],creations:[],workflows:[{schema_version:1,task_id:f.task.id,workspace_id:f.task.workspace.id,execution_id:execution.id,workflow_id:workflow.id,group_id:group.id,group_version:group.version,name:workflow.name,target:execution.target,worker_binding:workerBinding,created_at:1,last_revision:execution.revision,snapshot_sha256:execution.snapshot_sha256}]};
    }
    if(method==='tools.groups.read'){f.calls.push({method,data});if(data?.id!==group.id||data?.version!==group.version)throw Error('Wrong historical group source');return structuredClone(group);}
    if(method==='tools.workflows.read'){
     f.calls.push({method,data});
     if(data?.task_id!==f.task.id||data?.execution_id!==execution.id||Object.keys(data).length!==2)throw Error('Wrong historical execution scope');
     return structuredClone(bundle);
    }
    return original(method,data);
   };return window.renderTest('App');
  },{bundle,group,workerBinding,sourceId});
  await page.getByText('History for current',{exact:true}).waitFor();await page.locator('.composer textarea').fill('Keep current unsent draft');await page.locator('[data-testid="navigate-runs"]:visible').click();await page.locator('.job-record-open').first().click();await page.getByTestId('tool-workflow-run-readonly').waitFor();assert.equal(await page.locator('.composer textarea').inputValue(),'Keep current unsent draft');assert.equal(await page.evaluate(()=>localStorage.getItem('studio.conversation')),'codex:current');assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='tools.workflows.locateRun').length),0);await page.screenshot({path:path.join(out,'continuous-app-run-details.png')});
  await page.getByTestId('open-tool-workflow-step').click();await page.getByText('History for owner',{exact:true}).waitFor();
  const workflowPage=page.getByTestId('agent-task-page'),history=workflowPage.getByTestId('workflow-run-history');
  const returnToStep=history.getByTestId('open-tool-workflow-step');
  const step=workflowPage.getByTestId('tool-workflow-step-step-2').and(workflowPage.locator('[data-focused="true"]'));
  await step.waitFor();
  await page.waitForFunction(()=>document.activeElement?.id==='tool-flow-step-attempt-step-2');
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.conversation')),'codex:owner');
  assert.equal(await returnToStep.count(),0,'The embedded run is not mounted before opening history');
  await history.locator(':scope > summary').click();
  await history.getByTestId('tool-workflow-run-readonly').waitFor();
  await returnToStep.click();await page.waitForFunction(()=>window.__test.calls.filter(c=>c.method==='tools.workflows.read').length===2);
  await page.waitForFunction(()=>document.activeElement?.id==='tool-flow-step-attempt-step-2');
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.section')),'agent-task:owner-task');
  await page.evaluate(()=>{window.__test.missingWorkflowLocation=true;});await returnToStep.click();
  await page.getByTestId('diagnostic-notice').filter({hasText:'无法核对原作业记录。'}).waitFor();
  const calls=await page.evaluate(()=>window.__test.calls);
  const binding=await page.evaluate(()=>window.__test.run.studio_workflow_binding);
   assert.deepEqual(calls.filter(c=>c.method==='tools.workflows.locateRun').map(c=>c.data),Array(3).fill({run_id:'run',kind:'local',origin:{sourceId},binding}));
  assert.deepEqual(calls.filter(c=>c.method==='tools.workflows.read').map(c=>c.data),[{task_id:'owner-task',execution_id:'attempt'},{task_id:'owner-task',execution_id:'attempt'}]);
  assert.deepEqual(calls.filter(c=>c.method==='tools.groups.read').map(c=>c.data),Array(2).fill({id:group.id,version:group.version}));
  assert.deepEqual(calls.filter(c=>c.method==='conversation.select').map(c=>c.data),[{id:'codex:current'},{id:'codex:owner'}]);
  const runReads=calls.filter(c=>c.method==='worker.request'&&c.data.target==='/api/run/status').map(c=>c.data);
  assert(runReads.some(call=>call.expectedSourceId===sourceId),'Run records open the original source');
  assert(runReads.length>=2&&runReads.every(call=>call.expectedSourceId===sourceId),'The run page and embedded history both pin their original service');
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.conversation')),'codex:owner');
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.section')),'agent-task:owner-task');
  assert.equal(await step.isVisible(),true);
  assert(!calls.some(c=>['tools.workflows.create','tools.workflows.retryCreate','tools.workflows.prepareStep','tools.workflows.executeStep','tools.groups.compile','tools.groups.save','task.deployment.prepare','task.execute'].includes(c.method)||c.method==='worker.request'&&/\/(?:prepare|execute|submit|resume|cancel)$/.test(c.data.target)||c.method==='agent.rpc'&&c.data?.method==='turn/start'));
  assert.equal(await workflowPage.locator('[data-testid^="tool-step-prepare-"],[data-testid^="tool-step-execute-"],[data-testid="tool-workflow-create"]').count(),0);
 });
 for(const theme of ['dark','light'])await check('continuous-work-resume-repair-modal-'+theme,async page=>{
  let nativeDialogs=0;page.on('dialog',async dialog=>{nativeDialogs++;await dialog.dismiss();});
  await page.evaluate(async theme=>{
   const {setLanguage}=await import('/frontend/ui/i18n.ts');setLanguage(theme==='light'?'en':'zh-CN');
   document.documentElement.dataset.theme=theme;
   localStorage.setItem('studio.resume.run','{malformed');localStorage.setItem('studio.resume.other','keep this record');
   return window.renderTest('RunDetail',{run:{...window.__test.run,status:'failed'},onRefresh:()=>{},onError:()=>{}});
  },theme);
  const english=theme==='light',clearLabel=english?'Checked; clear damaged record':'已核对，清除损坏记录',open=page.getByRole('button',{name:clearLabel,exact:true});
  const dialog=page.getByRole('dialog',{name:english?'Clear damaged local continuation record':'清除损坏的本地续算记录'});
  await captureTransition(page,{from:'work.run',to:'work.run_resume_repair',button:'已核对，清除损坏记录',action:async()=>{await open.click();await dialog.waitFor();}});
  assert.match(await dialog.innerText(),/Fixture run · run/);assert.equal(await dialog.evaluate(node=>node.closest('html').dataset.theme),theme);
  await page.waitForFunction(expected=>document.activeElement?.textContent===expected,english?'Cancel':'取消');
  await page.screenshot({path:path.join(out,'continuation-repair-'+theme+'.png')});
  await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
  assert.equal(await open.evaluate(node=>document.activeElement===node),true);
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.resume.run')),'{malformed');
  await open.click();await dialog.getByRole('button',{name:clearLabel,exact:true}).click();await dialog.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>[localStorage.getItem('studio.resume.run'),localStorage.getItem('studio.resume.other')]),[null,'keep this record']);
  assert.equal(await page.getByRole('button',{name:english?'Continue':'续算',exact:true}).isEnabled(),true);
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/run/resume').length),0);assert.equal(nativeDialogs,0);
 });
  await check('continuous-work-resume-repair-closes-when-narrow-layout-hides-workspace',async page=>{
   await page.setViewportSize({width:640,height:800});
   await page.evaluate(()=>{
    window.__test.run={...window.__test.run,status:'failed'};
    localStorage.setItem('studio.section','runs');
    const {settings,run}=window.__test;
    const scope=JSON.stringify(['global-source',settings.distribution,settings.workerRoot,settings.workerPort]);
    const identity=JSON.stringify([scope,run.id,run.project_id,run.environment_id,run.directory]);
    window.__test.invalidResumeKey='studio.resume.v2.'+identity;
    localStorage.setItem(window.__test.invalidResumeKey,'{malformed');
    return window.renderTest('App');
   });
   await page.locator('[data-job-key="local:run"] .job-record-open').click();
   const open=page.getByRole('button',{name:'已核对，清除损坏记录',exact:true});
   await open.waitFor();
   await page.getByTestId('show-agent').click();
   const composer=page.locator('.agent-panel .composer textarea');
   await composer.waitFor();
   await open.waitFor({state:'hidden'});
   await page.setViewportSize({width:1100,height:800});
   await open.click();
   const dialog=page.locator('.run-detail [role="dialog"]');
   await dialog.waitFor();
   assert.match(await dialog.innerText(),/Fixture run · run/);
   await page.setViewportSize({width:640,height:800});
   await dialog.waitFor({state:'detached'});
   await composer.focus();
   assert.equal(await composer.evaluate(node=>document.activeElement===node),true);
   await page.keyboard.type('Keep this conversation draft');
   assert.equal(await composer.inputValue(),'Keep this conversation draft');
   await page.screenshot({path:path.join(out,'continuation-repair-narrow-conversation.png')});
   await page.setViewportSize({width:1100,height:800});
   await open.waitFor();
   assert.equal(await dialog.count(),0);
   assert.equal(await page.evaluate(()=>localStorage.getItem(window.__test.invalidResumeKey)),'{malformed');
   assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.data?.target==='/api/run/resume').length),0);
  });
 await check('continuous-work-embedded-run-without-workflow-navigator',async page=>{
  await page.evaluate(()=>{
   const f=window.__test;f.run={...f.run,status:'succeeded',studio_workflow_binding:{schema_version:1}};f.openedRuns=[];
   const task={id:'standalone-legacy-task',name:'Retained run',steps:[],parameters:{},artifacts:[{kind:'run',id:f.run.id,name:'Open retained computation'}]};
   return window.renderTest('AgentTaskPage',{task,worker:true,environments:[f.environment],onRun:id=>f.openedRuns.push(id),onError:()=>{},onRefresh:()=>{}});
  });
  const history=page.getByTestId('workflow-run-history');await history.locator(':scope > summary').click();await history.getByTestId('tool-workflow-run-readonly').waitFor();
  assert.equal(await history.getByTestId('open-tool-workflow-step').count(),0);
  await page.getByText('模块草稿与输入记录',{exact:false}).click();await page.getByRole('button',{name:'Open retained computation'}).click();
  assert.deepEqual(await page.evaluate(()=>window.__test.openedRuns),['run']);
 });
 for(const theme of ['dark','light'])await check('continuous-work-history-anchor-replay-'+theme,async page=>{
  await page.evaluate(async theme=>{
   document.documentElement.dataset.theme=theme;const root=document.getElementById('root');root.className='application';root.style.cssText='height:100vh;display:flex;flex-direction:row;justify-content:center;align-items:stretch';
   const f=window.__test,original=window.studio.invoke;f.chat=id=>({id:'codex:'+id,provider:'codex',threadId:id,name:'Saved conversation '+id,projectId:null,taskId:null});
   window.studio.invoke=async(method,data)=>{if(method==='conversation.remember')return f.chat(data.threadId);if(method==='agent.rpc'&&data.method==='thread/resume')return {thread:{id:data.params.threadId},model:'fixture-model'};if(method==='agent.rpc'&&data.method==='thread/read')return {thread:{id:data.params.threadId,turns:[{items:[...Array.from({length:50},(_,i)=>({id:data.params.threadId+'-'+i,type:'agentMessage',text:'Saved message '+i+'\n\nThe calculation inputs and observations stay available while you read earlier work.'})),{id:'command',type:'commandExecution',command:'python check_inputs.py',aggregatedOutput:'Input shape mismatch',exitCode:1,status:'completed'},{id:'change',type:'fileChange',status:'completed',changes:[{path:'input.py',diff:'-old\n+fixed',kind:{type:'update'}}]}]}]}};return original(method,data);};
   window.chatProps={width:480,planningMode:false,onPlanningModeChange(){},context:'{}',onError:error=>{throw error;},sessionSelection:{nonce:'a',conversation:f.chat('a')}};window.renderChat=value=>window.renderTest('Agent',window.chatProps={...window.chatProps,...value});return window.renderChat({});
  },theme);
  const tools=page.getByTestId('tool-group').filter({has:page.locator('[data-message-id="change"]')});
  const summary=tools.locator(':scope > summary'),change=page.locator('[data-message-id="change"]');
  await change.waitFor();assert.equal(await tools.getAttribute('data-severity'),'error');
  await summary.press('Space');await change.waitFor({state:'hidden'});
  await summary.press('Enter');await change.waitFor();
  assert.match(await page.locator('[data-message-id="command"]').innerText(),/命令执行失败/);assert.match(await change.innerText(),/文件修改完成/);
  await page.locator('.composer textarea').fill('Keep draft for A');await page.evaluate(()=>{const scroll=document.querySelector('.chat-scroll');scroll.scrollTop=540;scroll.dispatchEvent(new Event('scroll'));window.__test.readingTop=scroll.scrollTop;});
  await page.evaluate(()=>window.renderChat({sessionSelection:{nonce:'b',conversation:window.__test.chat('b')}}));await page.locator('[data-message-id="b-49"]').waitFor();await page.locator('.composer textarea').fill('Keep draft for B');await page.evaluate(()=>window.renderChat({sessionSelection:{nonce:'a-return',conversation:window.__test.chat('a')}}));await page.locator('[data-message-id="a-49"]').waitFor();
  assert.equal(await page.locator('.composer textarea').inputValue(),'Keep draft for A');const position=await page.evaluate(()=>({top:document.querySelector('.chat-scroll').scrollTop,want:window.__test.readingTop}));assert(Math.abs(position.top-position.want)<=2,JSON.stringify(position));
  await page.evaluate(()=>window.renderChat({hidden:true}));await page.locator('.agent-panel').waitFor({state:'hidden'});await page.evaluate(()=>window.renderChat({hidden:false}));await page.locator('.agent-panel').waitFor({state:'visible'});assert.equal(await page.locator('.composer textarea').inputValue(),'Keep draft for A');await page.screenshot({path:path.join(out,'continuous-history-'+theme+'.png')});assert.equal(await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='agent.rpc'&&call.data.method==='turn/start').length),0);
 });

 for(const status of ['not_run','stale','unknown','consumer','preview','target'])await check('continuous-work-deployment-'+status,async page=>{
  await page.evaluate(async status=>{
   const f=window.__test,original=window.studio.invoke;f.task={id:'continuous',name:'Continuous exploration',workflowVersion:2,parameters:{engine:'pydyn.md'},parameterRevision:3,review:{status:status==='stale'?'ready':'not_run',parameterRevision:1},deployment:{revision:2,config:{target:'local',projectId:'project',targetId:'env',inputSource:'local',directoryName:'attempt',gpu:0,maxSeconds:60,resources:{cpus:1,gpus:1,memory_mb:1024,queue:'',account:''}}},...(status==='unknown'?{execution:{phase:'unknown',artifactId:'old-run'}}:{})};
   const consumer=status==='consumer'||status==='target';
   if(consumer){f.task.provider='codex';f.task.threadId='consumer';f.task.parameters.engine='bias.validate';f.project.policy.engines=['bias.validate'];}
   const {snapshotIdentity}=await import('/contracts/compute/deployment.mjs');
   const hashed={name:'run.py',source:'/fixture/prepared/run.py',sha256:'a'.repeat(64),size:42};
   const prepareRecord=(id,phase)=>{
    f.prepared={...f.run,id,status:phase,snapshots:[hashed]};
    f.task={...f.task,deployment:{...f.task.deployment,prepared:{artifactId:id,parameterRevision:3,deploymentRevision:2}}};
    f.task.deployment.prepared.inputIdentity=snapshotIdentity(f.task,f.prepared);
    return f.prepared;
   };
   if(status==='unknown')prepareRecord('old-run','unknown');
   window.studio.invoke=async(method,data)=>{
    if(consumer&&method==='task.localReview.status')return {taskId:f.task.id,parameterRevision:3,provider:'codex',threadId:'consumer',status:'current',scope:'local',authority:{kind:'local-human',id:'local-review',sha256:'b'.repeat(64)}};
    if(consumer&&method==='task.consumerTarget.status')return {taskId:f.task.id,parameterRevision:3,deploymentRevision:2,status:'not_run'};
    if(method==='task.consumerTarget.inspect'){
     f.calls.push({method,data});
     if(data.taskId!==f.task.id)throw Error('Unexpected consumer target owner');
     return {taskId:f.task.id,challengeId:'fixture-target-challenge',scope:{taskId:f.task.id,parameterRevision:3,deploymentRevision:2,config:f.task.deployment.config,
      configuredPython:'python',observedPython:'/fixture/env/bin/python',scienceClosureSha:'b'.repeat(64),configurationSha:'c'.repeat(64),
      runtimeReceiptSha:'d'.repeat(64),scopeSha:'e'.repeat(64)},entries:[{...hashed,role:'driver'}]};
    }
    if(method==='task.deployment.save'){f.calls.push({method,data});f.task={...f.task,deployment:{...f.task.deployment,config:data.value}};return f.task;}
    if(method==='task.deployment.prepare'){f.calls.push({method,data});return prepareRecord('new-attempt','draft');}
    if(method==='task.execute'){f.calls.push({method,data});f.execution=data;return {...f.prepared,status:'queued'};}
    if(method==='task.linkRun'){f.calls.push({method,data});return f.task;}
    if(method==='worker.request'&&data.target==='/api/run/status'&&f.prepared){f.calls.push({method,data});if(data.data.run_id!==f.prepared.id)throw Error('Unexpected source run');return f.prepared;}
    if(method==='worker.request'&&data.target==='/api/run/input'&&status==='preview'){
     f.calls.push({method,data});
     if(data.data.run_id!==f.prepared.id||data.data.name!==hashed.name)throw Error('Unexpected input preview owner');
     return {name:hashed.name,sha256:hashed.sha256,text:'# Prepared source bytes in this fixture'};
    }
    return original(method,data);
   };
   window.deployProps={task:f.task,worker:true,projects:[f.project],environments:[f.environment],onTask(){},onRun(id){f.openedRun=id;},onError(error){f.error=String(error);},onRefresh:()=>window.renderTest('DeploymentPanel',{...window.deployProps,task:f.task})};return window.renderTest('DeploymentPanel',window.deployProps);
  },status);
  await page.getByTestId('deployment-review-advisory').waitFor();const execute=page.getByTestId('execute-deployment');await page.waitForFunction(()=>!document.querySelector('.deployment-settings').disabled);
  const reads=()=>page.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.request'&&c.data.target==='/api/run/status').map(c=>c.data.data.run_id));
  const move=(from,to,button,action)=>captureTransition(page,{from,to,button,action});
  if(status==='unknown'){
   const active=page.getByTestId('deployment-active-attempt'),reconcile=page.getByTestId('reconcile-deployment-run');
   await active.scrollIntoViewIfNeeded();assert.equal(await execute.isDisabled(),true);
   await captureState(page,'work.deploy_receipt','原作业回执仍未确认，禁止再次提交；只保留对原记录的核对入口。');
   await page.waitForFunction(()=>window.__test.calls.some(call=>call.method==='task.linkRun'));
   const before=await reads();assert.deepEqual(before,['old-run']);
   await reconcile.scrollIntoViewIfNeeded();
   await move('work.deploy_receipt','work.deploy_receipt','核对运行状态',async()=>{
    await reconcile.click();await page.waitForFunction(()=>window.__test.calls.filter(call=>call.method==='task.linkRun').length===2);
    assert.deepEqual(await reads(),['old-run','old-run']);assert(await execute.isDisabled());
    const requests=await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='task.linkRun').map(call=>call.data));
    assert(requests.every(data=>data.taskId==='continuous'&&data.runId==='old-run'&&data.expectedPrepared.artifactId==='old-run'));
    await active.scrollIntoViewIfNeeded();
   });
   await page.getByLabel('工作目录名',{exact:true}).fill('next-attempt');await page.waitForFunction(()=>window.__test.task.deploymentDraft?.config.directoryName==='next-attempt');
   assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute').length),0);
  }
  else if(status==='preview'){
   const control=page.getByTestId('prepare-deployment'),row=page.getByRole('button',{name:/^run\.py/});
   const identity=page.locator('.snapshot-input-identity'),review=page.getByTestId('review-input-snapshots');
   await control.scrollIntoViewIfNeeded();
   await move('work.deploy','work.deploy_preview','准备输入快照',async()=>{
    await control.click();await row.waitFor();await page.waitForFunction(()=>document.querySelector('[data-testid="review-input-snapshots"]')?.matches(':enabled'));
    assert.equal(await row.count(),1);await row.scrollIntoViewIfNeeded();
    const receipt=await page.evaluate(()=>window.__test.task.deployment.prepared);assert.equal(receipt.artifactId,'new-attempt');assert.equal(receipt.parameterRevision,3);assert.equal(receipt.deploymentRevision,2);assert(receipt.inputIdentity);
   });
   await move('work.deploy_preview','work.deploy_preview','技术详情 / 实际文件身份 / 完整路径',async()=>{
    await identity.locator('summary').click();assert.match(await identity.innerText(),/\/fixture\/prepared\/run\.py[\s\S]*42 bytes[\s\S]*SHA256/);
   });
   await move('work.deploy_preview','work.deploy_preview','点击实际输入文件',async()=>{
    await row.click();const preview=page.getByText('# Prepared source bytes in this fixture',{exact:true});await preview.waitFor();await preview.scrollIntoViewIfNeeded();
    assert.match(await row.innerText(),/当前查看/);
   });
   await move('work.deploy_preview','work.deploy_preview','已人工核对实际输入（可选）',async()=>{
    await review.check();assert.equal(await review.isChecked(),true);
   });
   await captureState(page,'work.deploy_preview','保存版本匹配准备回执；实际输入路径、大小、散列和可核对原文已读回。');
   assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute').length),0);
  }
  else if(status==='target'){
   const target=page.getByTestId('consumer-target-review'),inspect=target.getByTestId('consumer-target-inspect');
   await inspect.scrollIntoViewIfNeeded();
   await captureState(page,'work.target_review','保存的消费端目标可核对；此阶段先读精确身份，尚无执行请求。');
   await move('work.target_review','work.target_review','读取实际目标身份 / 重新读取',async()=>{
    await inspect.click();await target.getByText('/fixture/env/bin/python',{exact:true}).waitFor();
    assert.equal(await target.getByTestId('consumer-target-confirm').isEnabled(),true);
   });
   await move('work.target_review','work.target_review','精确收据与输入范围',async()=>{
    await target.getByText('精确收据与输入范围',{exact:true}).click();
    const hash=target.getByText('Scope SHA256 '+ 'e'.repeat(64),{exact:true});await hash.waitFor();await hash.scrollIntoViewIfNeeded();
    assert.match(await target.innerText(),/run\.py · 42 bytes · driver/);
   });
   assert.deepEqual(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.consumerTarget.inspect').map(c=>c.data)),[{taskId:'continuous'}]);
   assert.equal(await page.evaluate(()=>window.__test.calls.some(c=>c.method==='task.consumerTarget.confirm'||c.method==='task.execute')),false);
  }
  else{if(status==='consumer'){await page.getByTestId('deployment-target-advisory').waitFor();await page.getByTestId('consumer-target-review').waitFor();}assert.equal(await execute.isEnabled(),true);await execute.click();await page.waitForFunction(()=>window.__test.openedRun==='new-attempt');assert.match(await page.evaluate(()=>window.__test.execution.inputReceipt),/new-attempt/);assert.equal(await page.evaluate(()=>window.__test.task.review.parameterRevision),1);assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute').length),1);}
  await page.screenshot({path:path.join(out,'continuous-deployment-'+status+'.png')});
 });
}
