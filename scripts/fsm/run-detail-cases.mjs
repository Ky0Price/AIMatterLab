import assert from 'node:assert/strict';
import {captureState,captureTransition} from './capture.mjs';

const cluster='ops.clusterRun';
const sourceId='d'.repeat(64);
const runId='cluster-result-audit';
const file={id:'registered-energy',name:'energy.txt',size:33,sha256:'b'.repeat(64)};
const previewText='setup\nstep 2 energy 0.1\nfinished\n';

async function clusterDetail(page,initialStatus){
 await page.evaluate(async ({initialStatus,sourceId,runId})=>{
  const React=window.React,f=window.__test,invoke=window.studio.invoke;
  const gates={},requests=[],errors=[],evidence=[];
  window.clusterRunAudit={gates,requests,errors,evidence};
  const run={...f.run,id:runId,name:'Artifact audit run',status:initialStatus,kind:'cluster-run',cluster_id:'fixture-cluster',cluster:{scheduler:'slurm'},
   snapshots:[],script:'# Existing fixture job',resources:{cpus:1,gpus:0},scientific_validation:{status:'not_run'},
   ...(initialStatus==='ready'?{job_id:null,action_revision:7,submit_attempted:false}:{job_id:'18721'})};
  window.clusterRunAudit.run=run;
  const wait=kind=>request=>{
   if(request.expectedSourceId!==sourceId||request.data.run_id!==run.id)throw Error('Cluster request lost its source or job identity');
   if(gates[kind])throw Error('Unexpected duplicate cluster '+kind+' request');
   requests.push({kind,request});
   return new Promise((resolve,reject)=>{gates[kind]={resolve,reject};});
  };
  f.responses={'/api/cluster/observation':wait('observation'),'/api/cluster/status':wait('inspect'),'/api/cluster/submit':wait('submit'),'/api/cluster/log':wait('log'),
   '/api/cluster/collect':wait('collect'),'/api/cluster/result':wait('preview')};
  window.studio.invoke=async(method,data)=>{
   if(method==='chat.evidence.stage'){evidence.push(data);return {status:'staged'};}
   return invoke(method,data);
  };
  const {default:ClusterRunPage}=await import('/frontend/features/cluster/ClusterRunPage.tsx');
  const {EvidenceConversation}=await import('/frontend/features/conversations/EvidenceSelection.tsx');
  const {useToast}=await import('/frontend/ui/Toast.tsx');
  function Fixture(){
   const {show}=useToast();
   const onError=error=>{
    errors.push(String(error.message||error));
    show({severity:'error',message:String(error.message||error),testId:'audit-worker-error'});
   };
   return React.createElement(ClusterRunPage,{id:run.id,sourceId,onError,onAgent:()=>{throw Error('Unexpected Agent action');}});
  }
  window.renderWithProviders(React.createElement(EvidenceConversation.Provider,{value:{provider:'codex',threadId:'fixture-chat',name:'Preserved audit chat'}},React.createElement(Fixture)));
 },{initialStatus,sourceId,runId});
}

function reply(page,kind,value,{reject=false,original=false}={}){
 return page.evaluate(({kind,value,reject,original})=>{
  const state=window.clusterRunAudit,gate=state.gates[kind];
  if(!gate)throw Error('No pending '+kind+' request');
  delete state.gates[kind];
  if(reject)gate.reject(Error(value));else gate.resolve(original?{...state.run,...value}:value);
 },{kind,value,reject,original});
}

const pending=(page,kind)=>page.waitForFunction(kind=>!!window.clusterRunAudit.gates[kind],kind);
const transition=(page,from,to,button,action,when)=>captureTransition(page,{from,to,button,action,when,
 description:'真实 Electron 渲染和操作；隔离作业服务只提供经断言核对的阶段回执。'});
const edge=(page,from,to,button,action,when)=>transition(page,from?`${cluster}.${from}`:cluster,to?`${cluster}.${to}`:cluster,button,action,when);
const visible=async control=>{await control.waitFor();await control.scrollIntoViewIfNeeded();};
const uniqueClick=async control=>{await visible(control);assert.equal(await control.count(),1);await control.click();};

async function assertOnlyFixtureRequests(page,expected){
 const calls=await page.evaluate(()=>window.clusterRunAudit.requests);
 assert.deepEqual(calls.map(call=>call.kind),expected);
 assert(calls.every(call=>call.request.expectedSourceId===sourceId&&call.request.data.run_id===runId));
 assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>call.method==='worker.request'&&/\/(submit|cancel|revise)$/.test(call.data?.target))),false);
}

function selectTextLine(element,needle){
 const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
 let node,offset=-1;
 while((node=walker.nextNode())){offset=node.textContent.indexOf(needle);if(offset>=0)break;}
 if(!node)throw Error('Missing fixture text');
 const range=document.createRange();range.setStart(node,offset);range.setEnd(node,offset+needle.length);
 const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
 element.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
}

export async function runDetailCases({check}){
 await check('experience-local-aoti-validation-scope-history',async page=>{
  const oldScope='serialized bias ABI and sampled finite differences; target-engine and restart parity require run evidence';
  const newScope='serialized AOTI bias ABI checks only, finite differences not_run; target-engine and restart parity require run evidence';
  const legacySummary='旧 AOTI 回执未记录独立有限差分。';
  const historicalLabel='历史验证回执原文';
  const passedArtifact={status:'passed',artifact_status:'passed',scientific_status:'not_run'};
  const cases=[
   {name:'Legacy AOTI',file:'bias.pt2',summary:legacySummary,historical:true,validation:{...passedArtifact,scope:oldScope,derivatives:null}},
   {name:'Current AOTI',file:'bias.pt2',summary:newScope,validation:{...passedArtifact,scope:newScope,derivatives:{status:'not_run',reason:'AOTI ABI only'}}},
   {name:'Sampled TorchScript',file:'bias.pt',summary:oldScope,validation:{...passedArtifact,scope:oldScope,
    derivatives:{status:'passed',device:'cuda',force_max_abs_error:0.000001,virial_max_abs_error:0.000002,force_checked_atom_indices:[0,2]}}},
  ];
  await page.evaluate(()=>{
   window.showBiasValidation=async(fixture,surface)=>{
    const f=window.__test;
    const run={...f.run,id:fixture.name.replaceAll(' ','-'),name:fixture.name,status:'ready',engine:'bias.validate',
     parameters:{mode:'static',bias_file:fixture.file},inputs:{[fixture.file]:'/fixture/'+fixture.file},validation:fixture.validation};
    if(surface==='detail')return window.renderTest('RunDetail',{run,sourceScope:'fixture-validation',connected:false,onError:error=>{throw error;},onRefresh(){}});
    f.responses={'/api/run/status':({data})=>{if(data.run_id!==run.id)throw Error('Unexpected run identity');return run;}};
    const task={id:'scope-'+run.id,provider:'codex',threadId:'fixture-bias',title:'Fixture Bias Flow',parameters:{engine:run.engine},
     steps:[],parameterRevision:1,artifacts:[{id:run.id,kind:'run',preparedRevision:1}]};
    return window.renderTest('AgentTaskPage',{task,worker:true,runSourceScope:'fixture-validation',environments:[],theme:'light',
     onError:error=>{throw error;},onReview(){},onRun(){},onCluster(){},onSetup(){},onReplace(){},onAgent(){},onRefresh(){}});
   };
  });
  const show=(fixture,surface)=>page.evaluate(({fixture,surface})=>window.showBiasValidation(fixture,surface),{fixture,surface});
  for(const fixture of cases){
   await show(fixture,'detail');
   await page.getByRole('heading',{name:fixture.name,exact:true}).waitFor();
   await page.getByRole('tab',{name:'概览',exact:true}).click();
   const checks=page.locator('.run-checks');
   assert.equal(await checks.locator(':scope > p').first().innerText(),fixture.summary);
   const original=checks.getByText(historicalLabel,{exact:true});
   assert.equal(await original.isVisible(),false);
   const disclosure=checks.locator('details').first();
   await disclosure.locator('summary').press('Enter');
   assert.equal(await original.isVisible(),!!fixture.historical);
   assert.deepEqual(JSON.parse(await disclosure.locator('pre').first().innerText()),fixture.validation);
   if(fixture.historical)await captureState(page,'work.run','作业详情在标明历史原文的验证详情中保留原始 AOTI 回执');

   await show(fixture,'workflow');
   const workflow=page.getByTestId('workflow-run-history');
   await workflow.getByText('输入契约检查 · passed · '+fixture.summary,{exact:true}).waitFor();
   if(fixture.historical)assert.equal(await workflow.getByText(oldScope,{exact:false}).count(),0);
  }
  assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>/\/api\/run\/(submit|validate)$/.test(call.data?.target))),false);
 });

 await check('fsm-experience-cluster-unknown-submission-requires-original-status',async page=>{
  await page.clock.install();
  await clusterDetail(page,'ready');
  const detail=page.getByTestId('cluster-review');
  const submit=detail.getByRole('button',{name:'审阅完成，提交到集群',exact:true});
  const confirm=page.getByTestId('confirm-cluster-run-submit');
  const warning=detail.getByTestId('cluster-submission-unconfirmed');
  const inspect=detail.getByRole('button',{name:'核对作业与日志',exact:true});
  const observation=page.getByTestId('cluster-observation-status');
  const sent=()=>page.evaluate(()=>window.clusterRunAudit.requests.filter(call=>call.kind==='submit').map(call=>call.request));
  const beginInspect=async()=>{await uniqueClick(inspect);await pending(page,'inspect');};
  await pending(page,'observation');
  await reply(page,'observation',{},{original:true});
  await visible(submit);
  await edge(page,'','submitConfirm','审阅完成，提交到集群',async()=>{
   await uniqueClick(submit);await visible(confirm);assert.equal((await sent()).length,0);
  });
  await edge(page,'submitConfirm','pending','提交作业',async()=>{await uniqueClick(confirm);await pending(page,'submit');});
  await edge(page,'pending','submissionUnconfirmed','提交回执不确定',async()=>{
   await reply(page,'submit','ssh_service_response_unknown',{reject:true});
   await visible(warning);
   assert.equal(await submit.isDisabled(),true);
   assert.equal((await sent()).length,1);
  });
  await pending(page,'observation');
  await edge(page,'submissionUnconfirmed','submissionUnconfirmed','仍只观察到待提交记录',async()=>{
   await reply(page,'observation',{},{original:true});
   await warning.waitFor();
   await submit.press('Enter');
   assert.equal(await submit.isDisabled(),true);
   assert.equal(await confirm.count(),0);
   assert.equal((await sent()).length,1);
  });
  await edge(page,'submissionUnconfirmed','inspect','核对作业与日志',beginInspect);
  await edge(page,'inspect','submissionUnconfirmed','无法核实原作业提交',async()=>{
   await reply(page,'inspect',{id:'different-audit-run'},{original:true});
   await observation.getByText(/记录读取失败 · 保留上次记录/).waitFor();
   assert.equal(await submit.isDisabled(),true);
   assert.equal((await sent()).length,1);
  });
  await edge(page,'submissionUnconfirmed','inspect','核对作业与日志',beginInspect);
  await edge(page,'inspect','','核实原草稿仍未提交',async()=>{
   await reply(page,'inspect',{},{original:true});
   await warning.waitFor({state:'detached'});
   assert.equal(await submit.isEnabled(),true);
   assert.equal((await sent()).length,1);
  });
  await uniqueClick(submit);
  await visible(confirm);
  assert.equal((await sent()).length,1);
  await uniqueClick(confirm);
  await pending(page,'submit');
  await reply(page,'submit',{job_id:'18722',status:'queued',submit_attempted:true},{original:true});
  await detail.getByText('Job ID · 18722',{exact:true}).waitFor();
  assert.deepEqual(await sent(),Array.from({length:2},()=>({method:'POST',target:'/api/cluster/submit',data:{run_id:runId,expected_revision:7},expectedSourceId:sourceId})));
  const reads=await page.evaluate(()=>window.clusterRunAudit.requests.filter(call=>call.kind==='inspect').map(call=>call.request));
  assert.deepEqual(reads,Array.from({length:2},()=>({method:'POST',target:'/api/cluster/status',data:{run_id:runId},expectedSourceId:sourceId})));
 });

 await check('fsm-experience-cluster-results-collect-recover-read-select',async page=>{
  await clusterDetail(page,'succeeded');
  const detail=page.getByTestId('cluster-review'),results=page.getByTestId('cluster-results'),collect=results.getByTestId('collect-cluster-results');
  const loading=results.getByText('正在回收并校验结果…',{exact:true});
  const files=results.getByTestId('collection-status'),row=results.getByRole('button',{name:/^energy\.txt/});
  const reading=results.getByTestId('loading-feedback').filter({hasText:'正在读取结果预览…'});
  const preview=results.locator('details').filter({has:page.locator('pre.console')});
  const error=page.getByTestId('audit-worker-error');
  const collection={files:[file],manifest:{transfer_status:'verified-transfer'}};
  await pending(page,'observation');
  await reply(page,'observation',{},{original:true});
  await visible(collect);
  assert.equal(await files.count(),0);
  async function beginCollection(){
   await uniqueClick(collect);
   await pending(page,'collect');
   await visible(loading);
   assert.equal(await collect.isDisabled(),true);
  }
  await edge(page,'','collecting','回收结果',beginCollection);
  await edge(page,'collecting','','回收失败',async()=>{
   await reply(page,'collect','Controlled artifact transfer failure',{reject:true});
   await error.getByText('Controlled artifact transfer failure',{exact:true}).waitFor();
   assert.equal(await collect.isEnabled(),true);
   assert.equal(await files.count(),0);
   assert.equal(await detail.getByRole('heading',{name:'Artifact audit run'}).count(),1);
  });
  await uniqueClick(error.getByRole('button',{name:'关闭通知',exact:true}));
  await visible(collect);
  await edge(page,'','collecting','回收结果',beginCollection);
  const finishCollection=async()=>{
   await reply(page,'collect',collection);
   await visible(row);
   assert.match(await files.innerText(),/回收完成 · 1 个文件 · verified-transfer/);
   assert.match(await row.innerText(),new RegExp(file.size+' B · SHA256 '+file.sha256));
   assert.equal(await loading.count(),0);
  };
  await edge(page,'collecting','results','回收成功',finishCollection);
  await visible(collect);
  await edge(page,'results','collecting','回收结果',beginCollection);
  await edge(page,'collecting','results','回收成功',finishCollection);
  const beginPreview=async()=>{
   await uniqueClick(row);
   await pending(page,'preview');
   await visible(reading);
   assert.equal(await row.isDisabled(),true);
   assert.equal(await preview.count(),0);
  };
  await edge(page,'results','resultReading','点结果文件',beginPreview);
  await edge(page,'resultReading','results','读取错误',async()=>{
   await reply(page,'preview',{name:file.name,text:'Wrong artifact data',artifact_id:'different',size:file.size,sha256:file.sha256});
   await error.getByText('作业服务返回的记录与所选作业不一致。',{exact:true}).waitFor();
   await visible(row);
   assert.equal(await row.isEnabled(),true);
   assert.equal(await preview.count(),0);
   assert.equal(await reading.count(),0);
  });
  await uniqueClick(error.getByRole('button',{name:'关闭通知',exact:true}));
  await visible(row);
  await edge(page,'results','resultReading','点结果文件',beginPreview);
  const details=preview;
  const previewBody=details.locator('pre.console');
  await edge(page,'resultReading','resultPreview','读取完成',async()=>{
   await reply(page,'preview',{name:file.name,text:previewText,artifact_id:file.id,size:file.size,sha256:file.sha256});
   await visible(previewBody);
   assert.equal(await previewBody.textContent(),previewText);
   assert.equal(await details.evaluate(node=>node.open),true);
  });
  const evidence=details.getByTestId('chat-evidence');
  await uniqueClick(evidence.locator(':scope > summary'));
  await evidence.getByRole('spinbutton',{name:'起始行'}).waitFor();
  await visible(previewBody);
  await edge(page,'resultPreview','resultPreview','选择证据范围',async()=>{
   await previewBody.evaluate(selectTextLine,'step 2 energy 0.1');
   await page.waitForFunction(()=>document.querySelector('.cluster-results input[aria-label="起始行"]')?.value==='2');
   assert.equal(await evidence.getByRole('spinbutton',{name:'结束行'}).inputValue(),'2');
   await uniqueClick(evidence.getByRole('button',{name:'把所选行加入草稿',exact:true}));
   await page.waitForFunction(()=>window.clusterRunAudit.evidence.length===1);
   const request=await page.evaluate(()=>window.clusterRunAudit.evidence[0]);
   assert.deepEqual(request.source,{kind:'artifact',runId,name:file.name,target:'cluster'});
   assert.deepEqual(request.selection,{firstLine:2,lastLine:2});
   assert.equal(request.threadId,'fixture-chat');
  });
  await visible(details.locator(':scope > summary'));
  await edge(page,'resultPreview','results','折叠预览',async()=>{
   await uniqueClick(details.locator(':scope > summary'));
   assert.equal(await details.evaluate(node=>node.open),false);
   assert.equal(await previewBody.isVisible(),false);
   await visible(row);
  });
  await assertOnlyFixtureRequests(page,['observation','collect','collect','collect','preview','preview']);
  const previews=await page.evaluate(()=>window.clusterRunAudit.requests.filter(call=>call.kind==='preview').map(call=>call.request.data));
  assert.deepEqual(previews,[{run_id:runId,project_id:'project',cluster_id:'fixture-cluster',name:file.name},{run_id:runId,project_id:'project',cluster_id:'fixture-cluster',name:file.name}]);
 });

 await check('fsm-experience-cluster-original-status-read-failure-and-log-retry',async page=>{
  await page.clock.install();
  await clusterDetail(page,'running');
  const status=page.getByTestId('cluster-observation-status');
  const detail=page.getByTestId('cluster-review');
  await pending(page,'observation');
  await visible(page.getByText('读取任务中…',{exact:true}));
  await edge(page,'loading','stale','读取失败或连接未就绪',async()=>{
   await reply(page,'observation','Controlled original cluster unavailable',{reject:true});
   await status.getByText('读取作业记录失败。',{exact:true}).waitFor();
   assert.equal(await detail.count(),0);
  });
  const retry=status.getByRole('button',{name:'重试',exact:true});
  await edge(page,'stale','inspect','重试',async()=>{await uniqueClick(retry);await pending(page,'observation');assert(await retry.isDisabled());});
  await reply(page,'observation',{},{original:true});
  const inspect=detail.getByRole('button',{name:'核对作业与日志',exact:true});
  await visible(inspect);
  const latest=await status.locator('time').getAttribute('dateTime');
  await pending(page,'observation');
  await edge(page,'','stale','最近记录读取异常',async()=>{
   await reply(page,'observation','Controlled polling failure',{reject:true});
   await status.getByText(/记录读取失败 · 保留上次记录/).waitFor();
   assert.equal(await status.locator('time').getAttribute('dateTime'),latest);
   assert.equal(await detail.getByRole('heading',{name:'Artifact audit run'}).count(),1);
  });
  const startInspect=async()=>{await uniqueClick(inspect);await pending(page,'inspect');assert(await inspect.isDisabled());};
  await visible(inspect);
  await edge(page,'stale','inspect','核对作业与日志',startInspect);
  await edge(page,'inspect','stale','读取状态失败',async()=>{
   await reply(page,'inspect','Controlled status failure',{reject:true});
   await status.getByText(/记录读取失败 · 保留上次记录/).waitFor();
   assert(await inspect.isEnabled());
   assert.equal(await status.locator('time').getAttribute('dateTime'),latest);
  });
  await edge(page,'stale','inspect','核对作业与日志',startInspect);
  await reply(page,'inspect',{status:'succeeded'},{original:true});
  await pending(page,'log');
  await edge(page,'inspect','logError','日志异常',async()=>{
   await reply(page,'log','Controlled unreadable job log',{reject:true});
   await visible(detail.getByText('日志连接暂不可用',{exact:true}));
   assert.equal(await detail.locator('pre.console').count(),0);
  });
  await edge(page,'logError','inspect','核对作业与日志',startInspect);
  await reply(page,'inspect',{status:'succeeded'},{original:true});
  await pending(page,'log');
  const log=detail.locator('pre.console');
  await edge(page,'inspect','','状态和日志读取',async()=>{
   await reply(page,'log',{text:'initialized\nkept existing log line\nfinished\n'});
   await visible(log);
   assert.match(await log.textContent(),/kept existing log line/);
   assert.equal(await status.getAttribute('data-stale'),'false');
   assert(await inspect.isEnabled());
  });
  await captureState(page,cluster,'仍显示原记录、同一个 Job ID 及显式读回的日志。');
  const evidence=detail.getByTestId('chat-evidence');
  await uniqueClick(evidence.locator(':scope > summary'));
  await visible(log);
  await edge(page,'','','在日志中选证据',async()=>{
   await log.evaluate(selectTextLine,'kept existing log line');
   await page.waitForFunction(()=>document.querySelector('.cluster-review input[aria-label="起始行"]')?.value==='2');
   assert.equal(await evidence.getByRole('spinbutton',{name:'结束行'}).inputValue(),'2');
   await uniqueClick(evidence.getByRole('button',{name:'把所选行加入草稿',exact:true}));
   await page.waitForFunction(()=>window.clusterRunAudit.evidence.length===1);
   const request=await page.evaluate(()=>window.clusterRunAudit.evidence[0]);
   assert.deepEqual(request.source,{kind:'log',runId,target:'cluster'});
   assert.deepEqual(request.selection,{firstLine:2,lastLine:2});
  });
  const channels=await page.evaluate(()=>window.clusterRunAudit.requests.map(item=>item.kind));
  assert.equal(channels.filter(kind=>kind==='inspect').length,3);
  assert.equal(channels.filter(kind=>kind==='log').length,2);
  assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>call.method==='worker.request'&&/\/(submit|cancel|revise)$/.test(call.data?.target))),false);
 });

 await check('fsm-experience-local-run-log-evidence-retry-and-tabs',async page=>{
  await page.clock.install();
  const localId='local-run-audit';
  await page.evaluate(async ({localId,sourceId})=>{
   const React=window.React,f=window.__test,invoke=window.studio.invoke;
   const run={...f.run,id:localId,status:'running'};
   const audit=window.localRunLogAudit={gate:null,offsets:[],evidence:[]};
   f.responses={'/api/run/log':request=>{
    if(request.expectedSourceId!==sourceId||request.data.run_id!==localId||audit.gate)throw Error('Wrong local run log request');
    audit.offsets.push(request.data.offset);
    return new Promise((resolve,reject)=>{audit.gate={resolve,reject};});
   }};
   window.studio.invoke=async(method,data)=>{
    if(method==='chat.evidence.stage'){audit.evidence.push(data);return {status:'staged'};}
    return invoke(method,data);
   };
   const {default:RunDetail}=await import('/frontend/features/runs/RunDetail.tsx');
   const {EvidenceConversation}=await import('/frontend/features/conversations/EvidenceSelection.tsx');
   window.mountLocalAudit=connected=>window.renderWithProviders(React.createElement(EvidenceConversation.Provider,{value:{provider:'codex',threadId:'local-audit-chat',name:'Local audit chat'}},
    React.createElement(RunDetail,{run,sourceScope:JSON.stringify(['worker-source',sourceId]),connected,onRefresh:()=>{},onError:error=>{throw error;}})));
   window.mountLocalAudit(true);
  },{localId,sourceId});
  const waiting=()=>page.waitForFunction(()=>!!window.localRunLogAudit.gate);
  const receive=async(text,offset,reject=false)=>page.evaluate(({text,offset,reject})=>{
   const audit=window.localRunLogAudit,gate=audit.gate;audit.gate=null;
   if(reject)gate.reject(Error(text));else gate.resolve({text,offset});
  },{text,offset,reject});
  const logs='work.run_logs',attention='work.run_log_attention',run='work.run',inputs='work.run_inputs';
  const log=page.getByRole('tabpanel',{name:'日志'}).locator('pre.console');
  const observation=page.getByTestId('run-log-observation');
  const overview=page.getByRole('tab',{name:'概览',exact:true});
  const source=page.getByRole('tab',{name:'输入',exact:true});
  const retry=observation.getByRole('button',{name:'重新查询',exact:true});
  const initial='first line\naudit marker\n';
  const recovered='new line after manual refresh\n';
  await waiting();
  await visible(log);
  assert.match(await log.textContent(),/尚无进程输出/);
  await transition(page,logs,logs,'自动读取日志',async()=>{
   await receive(initial,initial.length);
   await log.getByText(/audit marker/).waitFor();
   assert.equal(await observation.count(),0);
  });
  const evidence=page.getByTestId('chat-evidence');
  await uniqueClick(evidence.locator(':scope > summary'));
  await visible(log);
  await transition(page,logs,logs,'把所选行加入草稿',async()=>{
   await log.evaluate(selectTextLine,'audit marker');
   await page.waitForFunction(()=>document.querySelector('.run-detail input[aria-label="起始行"]')?.value==='2');
   await uniqueClick(evidence.getByRole('button',{name:'把所选行加入草稿',exact:true}));
   await page.waitForFunction(()=>window.localRunLogAudit.evidence.length===1);
   const request=await page.evaluate(()=>window.localRunLogAudit.evidence[0]);
   assert.deepEqual(request.source,{kind:'log',runId:localId,target:'run'});
   assert.deepEqual(request.selection,{firstLine:2,lastLine:2});
   assert.equal(request.threadId,'local-audit-chat');
  });
  await page.clock.fastForward(2100);
  await waiting();
  await visible(log);
  await transition(page,logs,attention,'读取失败或连接中断',async()=>{
   await receive('Controlled local log read error',0,true);
   await visible(observation.getByText('日志读取失败；保留最近输出。',{exact:true}));
   assert.match(await log.textContent(),/audit marker/);
   assert(await retry.isEnabled());
  });
  const retryReady=()=>page.waitForFunction(()=>document.querySelector('[data-testid="run-log-observation"] button')?.matches(':enabled'));
  // Exercise the real backoff and pause automatic reads before using the manual control.
  // Capturing a hidden Electron frame can otherwise race and disable the retry during an in-flight read.
  await page.clock.fastForward(4200);
  await waiting();await receive('Second controlled local log read error',0,true);await retryReady();
  await page.clock.fastForward(8200);
  await waiting();await receive('Third controlled local log read error',0,true);
  await observation.getByText('日志连续读取失败，已暂停自动查询。',{exact:true}).waitFor();
  await retryReady();
  await transition(page,attention,run,'概览',async()=>{
   await uniqueClick(overview);
   await visible(page.getByRole('tabpanel',{name:'概览'}).getByText('验证范围'));
   assert.equal(await overview.getAttribute('aria-selected'),'true');
  });
  await uniqueClick(page.getByRole('tab',{name:'日志',exact:true}));
  await visible(retry);
  await transition(page,attention,logs,'重新查询',async()=>{
   await uniqueClick(retry);
   await waiting();
   assert.equal(await retry.isDisabled(),true);
   await receive(recovered,initial.length+recovered.length);
   await observation.waitFor({state:'hidden'});
   assert.equal(await log.textContent(),initial+recovered);
  });
  await transition(page,logs,run,'概览',async()=>{
   await uniqueClick(overview);
   await page.getByRole('tabpanel',{name:'概览'}).getByText('验证范围').waitFor();
  });
  await uniqueClick(page.getByRole('tab',{name:'日志',exact:true}));
  await transition(page,logs,inputs,'输入',async()=>{
   await uniqueClick(source);
   await page.getByRole('tabpanel',{name:'输入'}).getByText('run.py',{exact:true}).waitFor();
   assert.equal(await source.getAttribute('aria-selected'),'true');
  });
  await uniqueClick(page.getByRole('tab',{name:'日志',exact:true}));
  await transition(page,logs,attention,'读取失败或连接中断',async()=>{
   await page.evaluate(()=>window.mountLocalAudit(false));
   await visible(observation.getByText('日志连接暂不可用',{exact:true}));
   if(await page.evaluate(()=>!!window.localRunLogAudit.gate))await receive('late discarded source output',300);
   assert.equal(await retry.isDisabled(),true);
   assert.equal(await log.textContent(),initial+recovered);
  });
  const continued='same job after reconnection\n';
  await transition(page,attention,logs,'连接恢复 / 自动读取成功',async()=>{
   await page.evaluate(()=>window.mountLocalAudit(true));
   await waiting();
   await receive(continued,initial.length+recovered.length+continued.length);
   await log.getByText(/same job after reconnection/).waitFor();
   assert.equal(await log.textContent(),initial+recovered+continued);
   assert.equal(await observation.count(),0);
  });
  const offsets=await page.evaluate(()=>window.localRunLogAudit.offsets);
  assert.deepEqual(offsets.slice(0,5),[0,initial.length,initial.length,initial.length,initial.length]);
  assert(offsets.length>=6&&offsets.slice(5).every(offset=>offset===initial.length+recovered.length));
  assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>call.method==='worker.request'&&/\/(submit|cancel|revise)$/.test(call.data?.target))),false);
 });
}
