import {selectFixtureConversation} from './fixtures/frontend-conversation.mjs';
import {captureState,captureTransition} from './fsm/capture.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import {writeFile} from 'node:fs/promises';
import {checkGenerated} from '../tests/helpers/historical-properties.mjs';
import {expectPaneLocation,outerScrollRoom,panePosition} from './fixtures/pane-navigation.mjs';

export async function frontendWorkflowExperienceCases({check,out}){
 const snapshot=(page,name)=>page.screenshot({path:path.join(out,name+'.png'),fullPage:true});
 async function assertTechnicalError(page,title,detail){
  const alert=page.getByRole('alert').filter({hasText:title});
  await alert.waitFor();
  assert.match(await alert.innerText(),/本地修改仍保留/);
  const state=alert.locator('..');
  assert.equal(await state.getByText(detail,{exact:false}).isVisible(),false);
  await state.getByText('技术详情',{exact:true}).click();
  await state.getByText(detail,{exact:false}).waitFor();
 }
 await check('roadmap-per-port-and-consumption-receipt',async page=>{
  await page.evaluate(async()=>{
   const {setLanguage}=await import('/frontend/ui/i18n.ts');
   const {default:Panel}=await import('/frontend/features/workflows/RoadmapExecutionPanel.tsx');
   await import('/frontend/features/workflows/workflow-roadmap.css');
   setLanguage('en');
   const inputs={task_id:'fixture',confirmed_at:1,snapshot_sha256:'b'.repeat(64),history_origin:{sourceId:'c'.repeat(64),kind:'cluster',generation:'fixture'},goals:[]};
   const source={step_id:'md',port:'trajectory',run_id:'original-md-run'};
   const rows=[{...inputs,id:'current',status:'failed',project_policy_sha256:'b'.repeat(64),nodes:{
    md:{status:'failed',run_status:'succeeded',exit:{exit_code:0},run_id:source.run_id,job_id:'42',
     outputs:{trajectory:{status:'observed',resource:'coordinates',format:'extxyz',path:'/fixture/longrunartifactdirectory/'.repeat(9)+'dump.xyz',sha256:'a'.repeat(64),size:482,producer:source,observed_at:2},
      thermodynamics:{status:'missing',resource:'thermodynamics',format:'gpumd.thermo',path:'/fixture/thermo.out',error:'Thermodynamics fixture is missing',producer:{...source,port:'thermodynamics'},observed_at:2}},
     consumption:{status:'unobserved'}},
    density:{status:'passed',run_status:'succeeded',run_id:'density-run',consumption:{status:'passed'},
     outputs:{},consumed:[{port:'trajectory',producer:source,sha256:'a'.repeat(64),bytes_read:482,samples:2}]},
    rejected:{status:'failed',run_status:'succeeded',run_id:'rejected-run',outputs:{},consumption:{status:'failed',error:'Frozen input hash differs'}}}},
    {...inputs,id:'historical',status:'passed',nodes:{historic:{status:'passed',run_status:'succeeded',run_id:'historic-run',consumed:[{port:'trajectory',sha256:'c'.repeat(64),bytes_read:100,samples:1}]}}}];
   window.studio.invoke=async(method,data)=>{window.__test.calls.push({method,data});if(method==='task.roadmap.list')return {rows:structuredClone(rows),unavailable:false};throw Error('Unexpected fixture IPC '+method);};
   document.getElementById('root').style.cssText='width:360px;max-width:100%;margin:auto;padding:8px';
   window.renderWithProviders(React.createElement(Panel,{taskId:'fixture',revision:'current',connected:true,
    disabled:false,configured:true,defaultEnvironment:'fixture',environments:[],nodes:[],onRun:request=>window.__test.selectedRun=request}));
  });
  const panel=page.getByTestId('roadmap-execution');
  await panel.locator(':scope > summary').click();
  const md=page.getByTestId('roadmap-step-receipt-md');
  await md.getByText('Actual job status · Exited successfully · Exit code 0').waitFor();
  assert.match(await md.locator('.roadmap-receipt-heading').innerText(),/Failed/);
  await captureState(page,'work.roadmap_receipt','有逐端口观测的样例作业回执区已展开。');
  const trajectory=page.getByTestId('roadmap-output-md-trajectory');
  const thermo=page.getByTestId('roadmap-output-md-thermodynamics');
  await trajectory.getByText('trajectory → coordinates · File observed').click();
  await thermo.getByText('thermodynamics → thermodynamics · File missing').focus();
  await page.keyboard.press('Enter');
  await thermo.getByText('Thermodynamics fixture is missing').waitFor();
  assert.match(await trajectory.innerText(),/482 B/);
  assert(await trajectory.evaluate(node=>node.scrollWidth-node.clientWidth<=1));
  assert.match(await page.getByTestId('roadmap-step-receipt-density').innerText(),/original-md-run · md\.trajectory → density\.trajectory · 482 B/);
  assert.match(await page.getByTestId('roadmap-consumption-rejected').innerText(),/Consumption receipt failed verification · Frozen input hash differs/);
  const historical=page.getByTestId('roadmap-step-receipt-historic');
  assert.match(await historical.innerText(),/No per-port observations recorded[\s\S]*Bytes consumed · historic\.trajectory · 100 B/);
  assert.equal(await historical.getByTestId('roadmap-consumption-historic').count(),0);
  await md.getByRole('button',{name:'42'}).click();
  assert.deepEqual(await page.evaluate(()=>window.__test.selectedRun),{taskId:'fixture',executionId:'current',stepId:'md',runId:'original-md-run',snapshotSha256:'b'.repeat(64),origin:{sourceId:'c'.repeat(64),kind:'cluster',generation:'fixture'}});
  assert.deepEqual(await page.evaluate(()=>window.__test.calls),[{method:'task.roadmap.list',data:{taskId:'fixture',history:true}}]);
  await snapshot(page,'roadmap-per-port-and-consumption-receipt');
 });
 await check('workflow-experience-roadmap-late-history-keeps-confirmed-receipt',async page=>{
  await page.evaluate(async()=>{
   const {default:Panel}=await import('/frontend/features/workflows/RoadmapExecutionPanel.tsx');
   const {setLanguage}=await import('/frontend/ui/i18n.ts');
   setLanguage('en');
   window.roadmapHistoryProperty=async({index,retry,lateError,otherCount})=>{
    const taskId='workflow-'+index,reads=[],calls=[];
    const execution='execution-'+index,sha='f'.repeat(64);
    const record=(id,job,owner=taskId)=>({task_id:owner,id,confirmed_at:1,snapshot_sha256:sha,status:'succeeded',history_origin:{sourceId:'c'.repeat(64),kind:'cluster',generation:'fixture'},goals:[],
     nodes:{compute:{status:'passed',run_id:job,job_id:job}}});
    const others=Array.from({length:otherCount},(_,offset)=>record('other-'+offset,'other-job-'+offset));
    const prior=record(execution,'old-job'),confirmed=record(execution,'confirmed-job'),observed=record(execution,'observed-job');
    const gate=Promise.withResolvers();
    window.studio.invoke=(method,data)=>{
     calls.push({method,data});
     if(method==='task.roadmap.list'){const pending=Promise.withResolvers();reads.push(pending);return pending.promise;}
     if(method==='task.roadmap.preview')return Promise.resolve({snapshot_sha256:sha,...retry?{retry_receipt:execution}:{},
      snapshot:{task_id:taskId,name:'Saved workflow',original_request:'Analyze saved data',target:{project_id:'fixture',environment_id:'fixture',gpu:0,max_seconds:30},initial:{},steps:[],goals:[]}});
     if(method==='task.roadmap.confirm')return gate.promise;
     return Promise.reject(Error('Unexpected fixture IPC '+method));
    };
    const render=owner=>window.renderWithProviders(React.createElement(Panel,{key:taskId,taskId:owner,revision:owner,
     connected:true,disabled:false,configured:true,defaultEnvironment:'fixture',environments:[],nodes:[],onRun(){}}));
    const panel=()=>document.querySelector('[data-testid="roadmap-execution"]');
    const historyAction=()=>panel().querySelector(':scope > section > .roadmap-receipt-heading > button');
    const receiptButtons=()=>Array.from(panel().querySelectorAll('.roadmap-receipt-heading button.text-button'),button=>button.textContent);
    async function until(predicate,label){
     const limit=performance.now()+3000;
     while(!predicate()){
      if(performance.now()>limit)throw Error('Waiting for '+label);
      await new Promise(requestAnimationFrame);
     }
    }
    async function click(selector){
     await until(()=>panel()?.querySelector(selector),'control '+selector);
     panel().querySelector(selector).click();
    }
    const displayed=()=>({rows:receiptButtons(),historyError:!!panel().querySelector('[role="alert"]')});
     const history=rows=>({rows,unavailable:false});
    render(taskId);
    await until(()=>panel()&&!panel().open,'fresh closed panel');
    await click(':scope > summary');
    await until(()=>reads.length===1,'initial history');
    reads[0].resolve(history(retry?[prior,...others]:others));
    await until(()=>receiptButtons().length===otherCount+Number(retry),'saved history rows');
    await click('[data-testid="roadmap-preview"]');
    await until(()=>reads.length===2,'history request started by preview');
    await click('[data-testid="roadmap-confirm"]');
    await until(()=>calls.some(({method})=>method==='task.roadmap.confirm'),'confirm request');
    // Resolve in the same browser turn, before React can run the replacement history effect.
    gate.resolve(confirmed);
    if(lateError)reads[1].reject(Error('Late previous read failed'));
    else reads[1].resolve(history(retry?[prior,...others]:others));
    await until(()=>reads.length>=3,'refresh of confirmed execution');
    const afterConfirm={...displayed(),confirmed:!!panel().querySelector('[data-testid="roadmap-confirmation-summary"]')};
    reads[2].reject(Error('Current history is temporarily unavailable'));
    await until(()=>displayed().historyError,'current history failure');
    const afterFailure=displayed();
    historyAction().click();
    await until(()=>reads.length===4,'manual retry');
    reads[3].resolve(history([observed,...others]));
    await until(()=>receiptButtons()[0]==='observed-job','fresh history');
    const afterRetry=displayed();
    historyAction().click();
    await until(()=>reads.length===5,'pending read from previous scope');
    render('next-'+taskId);
    await until(()=>reads.length===6,'read from new scope');
    reads[5].resolve(history([record('new-scope','new-scope-job','next-'+taskId)]));
    await until(()=>receiptButtons()[0]==='new-scope-job','new scope receipt');
    reads[4].resolve(history([prior,...others]));
    await new Promise(requestAnimationFrame);
    return {afterConfirm,afterFailure,afterRetry,afterSwitch:displayed(),calls};
   };
  });
  await checkGenerated(async({index,integer,pick})=>{
   const retry=pick([false,true]),lateError=index%2!==0,otherCount=integer(1,4);
   const result=await page.evaluate(values=>window.roadmapHistoryProperty(values),{index,retry,lateError,otherCount});
   const others=Array.from({length:otherCount},(_,offset)=>'other-job-'+offset);
   assert.deepEqual(result.afterConfirm,{rows:[...(retry?['old-job']:[]),...others],historyError:false,confirmed:true});
   assert.deepEqual(result.afterFailure,{rows:[],historyError:true});
   assert.deepEqual(result.afterRetry,{rows:['observed-job',...others],historyError:false});
   assert.deepEqual(result.afterSwitch,{rows:['new-scope-job'],historyError:false});
   assert.deepEqual(result.calls.filter(({method})=>method==='task.roadmap.confirm'),[{
    method:'task.roadmap.confirm',data:{taskId:'workflow-'+index,snapshotSha256:'f'.repeat(64),environments:{},...retry?{retryReceipt:'execution-'+index}:{}},
   }]);
  });
 });
 await check('workflow-experience-module-cards-direct-edit-and-secondary-locator',async page=>{
  await page.evaluate(async()=>{
   const {default:roadmap}=await import('/tests/fixtures/workflow-roadmap.json');
   const task={id:'workflow-module-fixture',name:'Saved sampling plan',artifacts:[],updatedAt:1,roadmap,
    parameters:{engine:'gpumd.md',structure:{file:'/fixture/snapshot.xyz',elements:['Cu','Ni'],atom_count:128},potential_file:'/fixture/nep.txt',dynamics:{temperature_K:310}},
    steps:[{id:'run-setup',title:'计算输入',fields:[{key:'structure.file',label:'结构文件',type:'file',required:true,display:{priority:90,advanced:false}},{key:'native.options',label:'原生控制选项',type:'object',required:true,display:{priority:10,advanced:true}}]}],
    missingFields:['核对拟用的计算队列。']};
   return window.renderTest('AgentTaskPage',{worker:false,task,environments:[],onError:()=>{},onRefresh:()=>{}});
  });
  const modules=page.getByRole('region',{name:'模块步骤与参数'}),card=modules.locator('[data-task-step="run-setup"]'),preview=card.getByTestId('module-field-preview');
  assert.match(await preview.innerText(),/结构文件[\s\S]*snapshot\.xyz/);assert.doesNotMatch(await preview.innerText(),/原生控制选项/);
  assert.equal(await page.getByTestId('workflow-entry-summary').count(),0);
  assert.equal(await modules.evaluate(element=>element.previousElementSibling?.getAttribute('data-testid')),'workflow-pinned-heading');
  await snapshot(page,'workflow-module-previews');
  await captureTransition(page,{from:'work.task_inputs_needed',to:'work.task_inputs_needed',button:'只看缺项 / 搜索流程参数',action:async()=>{
    await page.getByLabel('只看缺项').check();await page.getByLabel('搜索流程参数').fill('hidden by query');assert.equal(await page.locator('.visual-flow-step').count(),0);
  }});
  const blocker=modules.getByRole('button',{name:/^定位缺项/});await captureTransition(page,{from:'work.task_inputs_needed',to:'work.task_secondary',button:'定位缺项',action:async()=>{
    await blocker.focus();await page.keyboard.press('Enter');
    await page.waitForFunction(()=>document.activeElement?.closest('[data-field]')?.getAttribute('data-field')==='native.options');
  }});
  assert.equal(await page.locator('[data-field="native.options"] textarea').isVisible(),true);
   assert.equal(await card.locator('.advanced-field-group').evaluate(element=>element.open),true);
   assert.equal(await preview.count(),0);
   assert.equal(await card.locator('[data-field="structure.file"] .aml-field-control button').isVisible(),true);
   await card.locator('.visual-step-heading').click();
   await preview.getByRole('button',{name:/结构文件/}).click();
   await page.waitForFunction(()=>document.activeElement?.closest('[data-field]')?.getAttribute('data-field')==='structure.file');
   assert.equal(await card.locator('.advanced-field-group').evaluate(element=>element.open),false);
  assert.equal(await page.getByLabel('搜索流程参数').inputValue(),'');assert.equal(await page.getByLabel('只看缺项').isChecked(),false);
  await page.getByTestId('workflow-requirements').click();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('data-testid')==='workflow-requirements');
  assert.match(await modules.locator('.workflow-requirements[open]').innerText(),/核对拟用的计算队列/);
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>['task.edit','task.execute'].includes(c.method)).length),0);
 });
  for(const existing of [false,true])await check('workflow-experience-magus-agent-'+(existing?'existing':'new'),async page=>{
    await page.evaluate(existing=>{
     const original=window.studio.invoke;
     const chat={id:'codex:fixture-thread',provider:'codex',threadId:'fixture-thread',name:'Existing MAGUS test',projectId:null,taskId:null,updatedAt:1};
     if(existing){localStorage.setItem('studio.conversation',chat.id);window.__test.conversation=chat;}
     window.studio.invoke=async(method,data)=>{
      if(existing&&method==='conversation.list')return [chat];
      if(existing&&method==='conversation.select'&&data.id===chat.id)return chat;
      if(method==='agent.rpc'&&['thread/read','thread/resume'].includes(data.method))return {thread:{id:'fixture-thread',turns:[]}};
       if(method==='file.magusTemplate')return {text:'ENCUT = 520\nEDIFF = 1E-6\n'};
       if(method==='agent.attachments.import'){window.__test.magusAttachment=data;return data.files.map(file=>({id:'65ce849c-3624-4d00-86d1-32fc0efb3c41',name:file.name,kind:'text',mimeType:file.mimeType,size:file.size}));}
      return original(method,data);
     };
     return window.renderTest('App');
    },existing);
    const connect=page.getByTestId('agent-connect');
    if(!existing)await connect.click();
    await page.getByTestId('open-tool-magus').click();await page.getByTestId('magus-template-magus.calculate').click();
    await page.getByTestId('magus-agent-prepare').locator(':scope > summary').click();
    await page.getByLabel('能量计算方法（MainCalculator）',{exact:true}).selectOption('vasp');
     await page.getByRole('button',{name:'编辑模板 inputFold/VASP/INCAR',exact:true}).click();
     await page.getByTestId('magus-template-read-local').click();
     await page.getByTestId('magus-template-text-editor').locator('.view-lines').getByText(/ENCUT/).waitFor();
     await page.getByTestId('magus-template-save-draft').click();
     await page.getByLabel('描述你的需求',{exact:true}).fill('为铝结构核对 VASP 单点计算和模板。');
    if(existing){
      const originalDraft='需要保留的未发送草稿';
      await page.getByTestId('navigate-home').click();
      const liveComposer=page.locator('.composer textarea');
      await liveComposer.fill(originalDraft);
      const reopen=async()=>{await page.getByTestId('open-tool-magus').click();const prepare=page.getByTestId('magus-agent-prepare');if(!await prepare.evaluate(e=>e.open))await prepare.locator(':scope > summary').click();};
      await reopen();await page.getByTestId('magus-agent-send').click();
      await page.getByTestId('agent-prompt-cancel').click();
      assert.equal(await liveComposer.inputValue(),originalDraft);
      assert.equal(await page.evaluate(()=>window.__test.magusAttachment),undefined);
      await page.getByTestId('navigate-home').click();await reopen();
      await page.getByTestId('magus-agent-send').click();await page.getByTestId('agent-prompt-append').click();
     }else await page.getByTestId('magus-agent-send').click();
    const composer=page.locator('.composer textarea');await composer.waitFor();
    await page.waitForFunction(()=>document.querySelector('.composer textarea')?.value.includes('magus-draft:'));
    const prompt=await composer.inputValue(),token=prompt.match(/magus-draft:([\da-f-]{36})/)?.[1];assert(token);
     const attached=await page.evaluate(()=>window.__test.magusAttachment);
     assert.equal(attached.threadId,existing?'fixture-thread':null);
     const reviewed=JSON.parse(attached.files[0].text);
     assert.deepEqual(reviewed.map(file=>file.name),['config.yaml','inputFold/VASP/INCAR']);
     assert.match(reviewed[1].text,/ENCUT = 520/);
     assert.match(prompt,/inputFold\/VASP\/KPOINTS/);
    assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='agent.rpc'&&c.data.method==='turn/start').length),0);
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.waitForFunction(()=>window.__test.calls.some(c=>c.method==='agent.rpc'&&c.data.method==='turn/start'));
    assert.deepEqual(await page.evaluate(()=>window.__test.calls.find(c=>c.method==='agent.rpc'&&c.data.method==='turn/start').data.params.studioAttachments),['65ce849c-3624-4d00-86d1-32fc0efb3c41']);
     await page.evaluate(token=>{
     const params={threadId:'fixture-thread',turnId:'fixture-turn',itemId:'magus-fixture'};
     for(const f of window.__test.events){
      f({provider:'codex',method:'item/agentMessage/delta',params:{...params,delta:'```yaml magus-draft:'+token+'\nMainCalculator: {calculator: emt}\n```'}});
      f({provider:'codex',method:'turn/completed',params:{threadId:params.threadId,turn:{id:params.turnId,status:'completed'}}});
     }
    },token);
    await page.getByTestId('magus-adopt-agent-yaml').press('Enter');
     await page.getByRole('dialog').getByRole('button',{name:'在 MAGUS 编辑器中打开',exact:true}).click();
    await page.getByTestId('magus-yaml-editor').getByText('calculator',{exact:true}).waitFor();
    assert(!await page.evaluate(()=>window.__test.calls.some(c=>['task.execute','tools.resource.magusDraft','tools.resource.magusJob'].includes(c.method))));
   });
   await check('workflow-experience-magus-directory-and-drafts',async page=>{
   await page.evaluate(()=>window.renderTest('App'));
   const home=page.getByTestId('navigate-home'),entry=page.getByTestId('open-tool-magus');
   await entry.click();
   const actions=page.getByTestId('magus-draft-actions'),editor=page.getByTestId('magus-template-editor');
   assert.equal(await editor.count(),0);
   assert.deepEqual(await actions.locator('button strong').allTextContents(),['结构生成','结构计算','结构搜索']);
   await page.getByTestId('magus-select-resource').waitFor();
   const workflow=page.getByRole('button',{name:'先生成结构再计算能量（MAGUS）',exact:true});
   await workflow.waitFor();await snapshot(page,'magus-tool-page');
   assert.equal(await actions.getByRole('button').count(),3);
   const op=id=>actions.getByTestId('magus-template-magus.'+id);
    const openLegacy=async id=>{await op(id).click();const legacy=page.getByTestId('magus-legacy-templates');if(!await legacy.evaluate(el=>el.open))await legacy.locator(':scope > summary').click();};
   const json=async()=>JSON.parse(await editor.locator('.json-input').inputValue());
   await openLegacy('generate');assert.equal((await json()).engine,'magus.generate');
   assert.equal(await page.getByTestId('magus-calculator').count(),0);
   await openLegacy('calculate');
   const calculator=page.getByTestId('magus-calculator'),load=page.getByTestId('magus-load-preset');
   assert.equal(await load.isDisabled(),true);
   await calculator.selectOption('dftb');await load.click();
   assert.deepEqual((await json()).parameters,{mode:'scf'});
   assert('inputFold/TB/C-H.skf' in (await json()).inputs);
   await editor.getByLabel('inputFold/TB/C-H.skf',{exact:true}).fill('/project/C-H.skf');
   assert.equal((await json()).inputs['inputFold/TB/C-H.skf'],'/project/C-H.skf');
   assert.equal(await editor.locator('.json-input').isVisible(),false);
   await openLegacy('generate');await openLegacy('calculate');assert.equal((await json()).inputs['inputFold/TB/C-H.skf'],'/project/C-H.skf');
   await openLegacy('search');assert.equal(await calculator.locator('option[value="dftb"]').count(),0);
   await calculator.selectOption('qe-training-relax');await load.click();
   assert.deepEqual((await json()).parameters,{use_ml:true,train_nep:true});
   assert.deepEqual(Object.keys((await json()).inputs).sort(),['config.yaml','inputFold/ML/train.xyz','inputFold/QE/pw.relax','inputFold/QE/pw.scf','inputFold/QE/species.UPF']);
   const extra=page.getByTestId('magus-extra-templates');assert.equal(await extra.evaluate(node=>node.open),false);
   await extra.locator(':scope > summary').click();
   await page.getByTestId('magus-extra-operation').selectOption('magus.mutate');await page.getByTestId('magus-prepare-extra').click();
   assert.deepEqual((await json()).parameters,{operators:'rattle',number:2});
   await page.getByTestId('aimlab-sources-panel').locator(':scope > summary').click();await page.getByTestId('aimlab-source-choose').waitFor();
   await home.click();await entry.click();assert.equal((await json()).engine,'magus.mutate');
   await workflow.click();await page.getByTestId('workflow-plan').waitFor();
   assert(!await page.evaluate(()=>window.__test.calls.some(c=>['task.execute','tools.resource.start','tools.magus.environment','worker.connect'].includes(c.method)||c.method==='worker.request'&&c.data.method==='POST')));
  });
 for(const [engine,pinned] of [['hotpp.train',false],['nep.train',true]])await check('workflow-experience-draft-management-on-demand-'+engine,async page=>{
  const group={id:'fixture-training-tools',version:'a'.repeat(64)},id='draft-'+engine;
  await page.evaluate(async({id,engine,group,pinned})=>{
   const {default:Task}=await import('/frontend/features/workflows/AgentTaskPage.tsx');
   const nodes=['prepare','train'].map(id=>({id,tool:engine,label:id,inputs:[],outputs:[]}));
   let task={id,provider:'codex',threadId:'thread-'+id,name:engine,workflowVersion:2,updatedAt:100,parameterRevision:1,
    parameters:{engine,epochs:8},steps:[{id:'train',title:'训练参数',tool:engine,fields:[{key:'epochs',label:'轮数',type:'integer',required:true}]}],artifacts:[],
    ...(pinned?{roadmap:{schema_version:1,resources:[],inputs:[],outputs:[],steps:nodes,tool_group:group}}:{projectId:'original-project'})};
   const props={runSourceScope:'fixture-service',projectSource:pinned?undefined:'fixture-ssh',worker:true,viewActive:true,key:id};
   const calls=window.draftIpc=[];
   window.studio.invoke=async(method,data)=>{
    calls.push({method,data});
    if(method==='tools.groups.read'&&data.id===group.id&&data.version===group.version){
     const definition={steps:[{id:'prepare'},{id:'train',depends_on:['prepare']}]};
     return {...group,has_frozen_version:true,definition,definition_text:JSON.stringify(definition)};
    }
    if(method==='task.toolDisplay'&&data.taskId===id)return {taskId:id,updatedAt:task.updatedAt,steps:[]};
    if(method==='workspace.list'&&data.taskId===id)return {status:'ready',taskId:id,workspaces:[]};
    if(method==='workspace.projectStatus'&&data.taskId===id)return {access:'project_missing',epoch:1,revision:task.updatedAt,targets:[{id:'another-project',name:'Fixture project',authoringOnly:true}]};
    if(method==='task.edit'&&data.id===id){task={...task,parameters:{...task.parameters,...data.changes},parameterRevision:task.parameterRevision+1,updatedAt:task.updatedAt+1};return structuredClone(task);}
    throw Error('Unexpected draft IPC '+method);
   };
   window.showDraft=patch=>{Object.assign(props,patch);window.renderWithProviders(React.createElement('div',{hidden:!props.viewActive},React.createElement(Task,{...props,task,environments:[],onError:error=>{throw error;},onRefresh(){}})));};
   window.showDraft({});
  },{id,engine,group,pinned});
  const entry=page.getByTestId('workflow-workspace-entry'),summary=entry.locator(':scope > summary'),panel=page.getByTestId('workspace-choice');
  const field=page.locator('[data-field="epochs"] input'),card=page.locator('[data-task-step="train"] .visual-step-heading');
  const calls=()=>page.evaluate(()=>window.draftIpc),observations={};
  async function phase(label){
   // Wait for the retained renderer's effects as well as the native details toggle task.
   await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
   const log=await calls();observations[label]=log.map(({method})=>method);
   return log.filter(({method})=>!['task.toolDisplay','task.edit','tools.groups.read'].includes(method));
  }
  await summary.waitFor();
  const order=page.locator('path[data-edge-kind="order"][data-edge-from="step:prepare"][data-edge-to="step:train"]');
  if(pinned)await order.waitFor({state:'attached'}); // This edge comes only from the frozen group reply.
  assert.deepEqual(await phase('ordinary draft'),[]);
  assert.equal(await panel.count(),0);
  assert.deepEqual((await calls()).filter(c=>c.method==='tools.groups.read').map(c=>c.data),pinned?[group]:[]);
  // Edit with the service offline, then remount from just the acknowledged synthetic draft.
  await page.evaluate(()=>window.showDraft({worker:false}));await page.getByTestId('workflow-offline').waitFor();
  await card.click();await field.fill('17');await page.waitForFunction(()=>window.draftIpc.some(c=>c.method==='task.edit'));
  assert.deepEqual(await phase('offline field saved'),[]);
  assert.equal(await field.evaluate(el=>el===document.activeElement),true);
  await page.evaluate(()=>window.showDraft({worker:true,key:'reopened'}));await card.click();
  assert.equal(await field.inputValue(),'17');
  assert.deepEqual(await phase('reopened after edit'),[]);
  await summary.press('Enter');await panel.waitFor();
  await panel.getByTestId('workspace-list-state').filter({hasText:'工作区列表已读取'}).waitFor({state:'attached'});
  if(!pinned){
   await panel.getByLabel('恢复到当前服务的项目').selectOption('another-project');
   await panel.getByRole('button',{name:'恢复草稿关联'}).click();
   await panel.getByTestId('workspace-project-confirm').getByRole('button',{name:'取消'}).click();
  }
  const first=(pinned?['workspace.list']:['workspace.projectStatus','workspace.list']).map(method=>({method,data:{taskId:id}}));
  const sorted=rows=>rows.slice().sort((a,b)=>a.method.localeCompare(b.method));
  assert.deepEqual(sorted(await phase('explicit open')),sorted(first));
  await summary.press('Enter');await panel.waitFor({state:'detached'});
  await page.evaluate(()=>window.showDraft({projectSource:'changed-while-closed'}));
  assert.deepEqual(sorted(await phase('closed after source change')),sorted(first));
  await summary.press('Enter');await panel.waitFor();
  await panel.getByTestId('workspace-list-state').filter({hasText:'工作区列表已读取'}).waitFor({state:'attached'});
  await page.evaluate(()=>window.showDraft({viewActive:false}));await panel.waitFor({state:'detached'});
  const beforeReturn=await phase('left while open');
  await page.evaluate(()=>window.showDraft({viewActive:true}));await summary.waitFor();
  assert.deepEqual(await phase('returned to retained draft'),beforeReturn);
  assert.equal(await panel.count(),0);assert.equal(await entry.evaluate(el=>el.open),false);
  assert.deepEqual(sorted(beforeReturn),sorted([...first,...first]));
  assert.deepEqual((await calls()).filter(c=>c.method==='task.edit'),[{method:'task.edit',data:{id,changes:{epochs:17}}}]);
  assert((await calls()).filter(c=>c.method==='tools.groups.read').every(c=>pinned&&c.data.id===group.id&&c.data.version===group.version));
  await writeFile(path.join(out,'draft-ipc-'+engine+'.json'),JSON.stringify({engine,observations,calls:await calls()},null,2));
 });
 await check('workflow-experience-hotpp-pane-navigation',async page=>{
  await page.setViewportSize({width:1366,height:768});
  await page.evaluate(()=>{
   const field=(key,label,type,advanced=false)=>({key:'training.'+key,label,type,required:true,display:{priority:50,advanced}});
   const id='pane-hotpp',task={id,name:'HotPP · 训练参数定位夹具',workflowVersion:1,parameterRevision:1,updatedAt:1,
    parameters:{engine:'hotpp.train',files:['/fixture/train/input.yaml'],training:{epochs:8,config:'/fixture/train/input.yaml'}},
    artifacts:[],review:{status:'not_run'},missingFields:['核对拟用的计算队列。'],steps:[{id:'hotpp',title:'HotPP 训练',tool:'hotpp.train',fields:[
     field('epochs','训练轮数','number'),field('config','训练配置','file'),field('batch_size','批量大小','integer',true),
    ]}]};
   const prior=window.studio.invoke;
   window.studio.invoke=(method,data)=>method==='task.list'?Promise.resolve([task]):prior(method,data);
   window.replacePaneTask=()=>window.__test.events.forEach(listener=>listener({method:'studio/taskUpdated',params:{task:{...task,updatedAt:2,parameters:{...task.parameters,training:{...task.parameters.training,batch_size:2}}}}}));
   window.__test.settings.agentLayout='center';
   localStorage.setItem('studio.section','agent-task:'+id);
   localStorage.setItem('studio.terminalExpanded','false');
   return window.renderTest('App');
  });
  await page.locator('.workspace-shell.agent-center').waitFor();
  const terminal=page.getByTestId('toggle-bottom-panel');
  assert.equal(await terminal.getAttribute('aria-expanded'),'false');
  const pane='.workspace-content',card=page.locator('[data-task-step="hotpp"]'),summary=page.getByTestId('workflow-requirements');
  const preview=card.getByTestId('module-field-preview');
  // Lengthen the actual form, not the shell, so centering is not clamped to its initial position.
  await card.evaluate(node=>{node.querySelector('.visual-step-body').style.minHeight='720px';});
  async function locate(trigger,target,outer=null){
   // Reveal and focus the trigger inside the fixture pane before sampling.
   await outerScrollRoom(page,outer);
   await trigger.evaluate(node=>{
    const pane=node.closest('.workspace-content'),view=pane.getBoundingClientRect();
    const sticky=pane.querySelector('.workflow-pinned-heading:not([data-roadmap-scroll="natural"])');
    const top=Math.max(0,view.top+(sticky?.offsetHeight??0));
    const bottom=Math.min(innerHeight,view.bottom),rect=node.getBoundingClientRect();
    if(rect.top<top+4)pane.scrollTop+=rect.top-top-4;
    else if(rect.bottom>bottom-4)pane.scrollTop+=rect.bottom-bottom+4;
    node.focus({preventScroll:true});
   });
   const before=await panePosition(page,pane);
   await page.keyboard.press('Enter');
   await page.locator(target+':focus').waitFor();
   await expectPaneLocation(page,pane,before,target);
  }
  await locate(preview.getByRole('button',{name:/训练轮数/}),'[data-field="training.epochs"] input');
  const heading=card.locator('.visual-step-heading');
  async function collapse(){
   await heading.evaluate(node=>node.focus({preventScroll:true}));
   await page.keyboard.press('Enter');
   await preview.waitFor();
  }
  await collapse();
  await locate(preview.getByRole('button',{name:/训练配置.*input\.yaml/}),'[data-field="training.config"] .aml-field-control button',80);
  await collapse();
  const missing=page.getByRole('button',{name:/^定位缺项/});
  await locate(missing,'[data-field="training.batch_size"] input',80);
  assert.equal(await card.locator('.advanced-field-group').evaluate(node=>node.open),true);
  await page.evaluate(()=>window.replacePaneTask());
  await page.waitForFunction(()=>document.querySelector('[data-field="training.batch_size"] input')?.value==='2');
  assert.equal(await summary.evaluate(node=>node.parentElement.open),false);
  await locate(missing,'[data-testid="workflow-requirements"]',80);
  assert.match(await summary.locator('..').innerText(),/核对拟用的计算队列/);
  assert.equal(await summary.evaluate(node=>node.parentElement.open),true);
  assert.equal(await terminal.getAttribute('aria-expanded'),'false');
  assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>['task.edit','task.execute'].includes(call.method))),false);
  await outerScrollRoom(page,null);
 });
 await check('workflow-experience-training-draft-file-roles-and-stable-labels',async page=>{
  await page.evaluate(async()=>{
   const {normalizeSteps,setParameter}=await import('/contracts/workflows/task-fields.mjs');
   const {bindWorkflowInputFields}=await import('/contracts/workflows/task-input-fields.mjs');
   const train='/fixture/training/data.xyz',validation='/fixture/validation/data.xyz';
   const oldConfig='/fixture/train/input.yaml',newConfig='/fixture/review/input-v2.yaml';
   const fields=[
    {key:'training.epochs',label:'训练轮数',type:'number',required:true},
    {key:'training.cutoff',label:'邻居截断半径',type:'number',required:true},
    {key:'training.objective',label:'训练目标',type:'text',required:true},
    {key:'training.batch_size',label:'批量大小',type:'number',required:true},
    {key:'training.steps',label:'训练步数',type:'number',required:true},
    {key:'training.config',label:'训练配置',type:'file',required:true,description:'原草稿记录使用 input.yaml。'},
    {key:'training.train_file',label:'训练数据',type:'file',required:true},
    {key:'training.validation_file',label:'验证数据',type:'file',required:true},
    {key:'provenance.raw_file',label:'原始数据',type:'file',required:false,reference_only:true},
    {key:'training.required_file',label:'初始检查点',type:'file',required:true}
   ];
   const parameters={files:[oldConfig,train,validation],training:{epochs:8,cutoff:5,objective:'Energy and forces',batch_size:2,steps:50,
    config:oldConfig,train_file:train,validation_file:validation,required_file:null},provenance:{raw_file:'/fixture/source/archive.xyz'},
    optimizer:{type:'Adam',learning_rate:0.01},loss:{weights:{force:4,energy:1}}};
   const cases={
    old:[{id:'mixed',title:'旧草稿参数',fields}],
    new:[{id:'inputs',title:'训练输入',fields:fields.filter(field=>field.type==='file')}]
   };
   const original=window.studio.invoke;
   window.studio.invoke=async(method,data)=>{
    if(method==='file.choose')return newConfig;
    if(method!=='task.edit')return original(method,data);
    window.__test.calls.push({method,data});
    const task=window.__test.trainingDraft;
    if(data.id!==task.id)throw Error('Unexpected draft identity');
    const edited=Object.entries(data.changes).reduce((current,[key,value])=>setParameter(current,key,value),task.parameters);
    const revision=task.parameterRevision+1;
    const bound=bindWorkflowInputFields(task.steps,edited,{previous:task.parameters,changes:data.changes});
    const keys=JSON.stringify(edited.files)===JSON.stringify(bound.files)?Object.keys(data.changes):['files',...Object.keys(data.changes)];
    const saved={...task,parameters:bound,parameterRevision:revision,updatedAt:revision,
     manualEdits:{...task.manualEdits,...Object.fromEntries(keys.map(key=>[key,revision]))}};
    window.__test.trainingDraft=saved;
    return structuredClone(saved);
   };
   window.openTrainingDraft=(layout,reopen=false)=>{
    if(!reopen)window.__test.trainingDraft={id:'training-'+layout,name:'Energy and force training',workflowVersion:2,
     artifacts:[],updatedAt:1,parameterRevision:1,parameters:structuredClone(parameters),missingFields:['training.required_file'],
     steps:normalizeSteps(cases[layout],parameters,['training.required_file']),review:{status:'not_run'}};
    document.getElementById('root').style.width=innerWidth>1100?'760px':'555px';
    return window.renderTest('AgentTaskPage',{key:layout+(reopen?'-reopened':''),task:structuredClone(window.__test.trainingDraft),
     worker:false,environments:[],onError:error=>{throw error;},onRefresh:()=>{}});
   };
  });
  for(const [width,layout] of [[1366,'new'],[1024,'old']]){
   await page.setViewportSize({width,height:768});
   await page.evaluate(layout=>window.openTrainingDraft(layout),layout);
   const missingEntry=page.getByRole('button',{name:/^定位缺项/});
   const flow=page.getByTestId('visual-flow');
   await missingEntry.click();
   const required=flow.locator('[data-field="training.required_file"]');
   await required.locator('button:focus').waitFor();
   const config=flow.locator('[data-field="training.config"]');
   assert.match(await config.locator('.aml-field-label').innerText(),/^训练配置/);
   const row=config.locator('.parameter-file');
   assert.equal(await row.locator('.parameter-file-name strong').innerText(),'input.yaml');
   assert(await row.locator('strong').evaluate(node=>node.scrollWidth<=node.clientWidth));
   assert(await config.evaluate(node=>node.scrollWidth-node.clientWidth<=1));
   await row.getByText('完整路径',{exact:true}).click();
   assert.equal(await row.getByRole('textbox',{name:'文件路径 · input.yaml'}).inputValue(),'/fixture/train/input.yaml');
   const reference=flow.locator('[data-field="provenance.raw_file"]');
    if(!await reference.isVisible())await reference.locator('xpath=ancestor::details[contains(@class,"advanced-field-group")][1]').locator(':scope > summary').click();
   assert.equal(await reference.getByText('仅供参考',{exact:true}).isVisible(),true);
   const validation=flow.locator('[data-field="training.validation_file"]').locator('.parameter-file');
   await validation.getByText('完整路径',{exact:true}).click();
   assert.equal(await validation.getByRole('textbox',{name:'文件路径 · data.xyz'}).inputValue(),'/fixture/validation/data.xyz');
   const training=flow.locator('[data-field="training.train_file"]').locator('.parameter-file');
   await training.getByText('完整路径',{exact:true}).click();
   assert.equal(await training.getByRole('textbox',{name:'文件路径 · data.xyz'}).inputValue(),'/fixture/training/data.xyz');
   await flow.getByRole('button',{name:/优化器与损失/}).click();
    const tuning=flow.locator('[data-task-step="parameters-tuning"]'),secondary=tuning.locator('.advanced-field-group');
    if(await secondary.count())await secondary.locator(':scope > summary').click();
   assert.equal(await flow.getByText('优化器类型',{exact:true}).isVisible(),true);
   assert.equal(await flow.getByText('学习率',{exact:true}).isVisible(),true);
   const manifest=flow.locator('[data-field="files"]');
   if(!await manifest.count())await flow.getByRole('button',{name:/文件参数/}).click();
    if(!await manifest.isVisible())await manifest.locator('xpath=ancestor::details[contains(@class,"advanced-field-group")][1]').locator(':scope > summary').click();
   const manifestConfig=manifest.locator('.parameter-file').filter({hasText:'input.yaml'});
   assert.match(await manifestConfig.innerText(),/训练配置/);
   assert.equal(await manifestConfig.getByRole('button').count(),0);
   const sharedRows=manifest.locator('.parameter-file').filter({hasText:'data.xyz'});
   assert.equal(await sharedRows.count(),2);
   assert.match(await sharedRows.nth(0).innerText(),/训练数据/);
   assert.match(await sharedRows.nth(1).innerText(),/验证数据/);
   await config.locator('.aml-field-control').getByRole('button',{name:'训练配置',exact:true}).filter({hasText:'更换文件'}).click();
   await config.getByText('已手动修改',{exact:true}).click();
   assert.match(await config.locator('.aml-field-label').innerText(),/^训练配置/);
   assert.match(await config.innerText(),/原始字段说明 · 原草稿记录使用 input.yaml。/);
   const saved=await page.evaluate(()=>({task:window.__test.trainingDraft,edits:window.__test.calls.filter(call=>call.method==='task.edit')}));
   assert.deepEqual(saved.edits.at(-1).data,{id:'training-'+layout,changes:{'training.config':'/fixture/review/input-v2.yaml'}});
   assert.deepEqual(saved.task.parameters.files,['/fixture/training/data.xyz','/fixture/validation/data.xyz','/fixture/review/input-v2.yaml']);
   assert.deepEqual(saved.task.manualEdits,{files:2,'training.config':2});
   await page.evaluate(layout=>window.openTrainingDraft(layout,true),layout);
   await missingEntry.click();
   await config.locator('.aml-field-label').filter({hasText:'训练配置'}).waitFor();
   await config.getByText('已手动修改',{exact:true}).waitFor();
   assert.equal(await config.locator('.parameter-file-name strong').innerText(),'input-v2.yaml');
   await config.getByText('完整路径',{exact:true}).click();
   const pathInput=config.getByRole('textbox',{name:'文件路径 · input-v2.yaml'});
   await pathInput.fill('');
   assert.equal(await pathInput.evaluate(input=>input===document.activeElement),true);
   assert.equal(await page.evaluate(()=>window.__test.trainingDraft.parameterRevision),2);
   await pathInput.fill('/fixture/review/input-v3.yaml');
   await pathInput.press('Enter');
   await config.locator('.parameter-file-name strong').filter({hasText:'input-v3.yaml'}).waitFor();
   await page.waitForFunction(()=>window.__test.trainingDraft.parameterRevision===3);
   assert.equal(await page.evaluate(()=>window.__test.trainingDraft.parameters.training.config),'/fixture/review/input-v3.yaml');
   assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>call.method==='task.execute')),false);
   await snapshot(page,'issue13-training-'+layout+'-'+width);
  }
 });
 await check('workflow-experience-hamiltonian-directory-opens-native-drafts',async page=>{
  await selectFixtureConversation(page,'project');
  await page.evaluate(()=>{
   const f=window.__test,original=window.studio.invoke;
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.run.prepare'){
     f.calls.push({method,data});
     return new Promise((_,reject)=>{f.rejectToolDraft=()=>reject(Error('Synthetic fixture permission denied'));});
    }
    return original(method,data);
   };
   return window.renderTest('App');
  });
  const home=page.locator('nav:visible').getByTestId('navigate-home');await home.click();
  await page.getByTestId('tools-directory').getByTestId('open-tool-hamiltonian').click();
  const detail=page.locator('.tool-page');await detail.getByRole('heading',{name:'机器学习哈密顿量',exact:true}).waitFor();
  const drafts=()=>page.evaluate(()=>window.__test.calls.filter(c=>c.method==='conversation.run.prepare'));
  const draft=page.getByTestId('tool-native-draft'),json=draft.locator('textarea');
  for(const [label,id,input] of [['数据集生成','hotham.datasets','generate_dataset.py'],['模型训练','hotham.train','hotham-input.yaml'],['独立评估','hotham.eval','hotham-input.yaml'],['哈密顿量重构','hotham.export','hotham-input.yaml'],['能带与 DOS','hotham.diagonalize','diagonal.py']]){
   const action=detail.getByTestId('prepare-engine-'+id);
   assert.equal(await action.innerText(),label);await action.click();
   const spec=JSON.parse(await json.inputValue());
   assert.equal(spec.engine,id);assert.equal(spec.project_id,'project');assert.deepEqual(spec.inputs,{[input]:''});
   assert.equal(await draft.getByRole('textbox',{name:'引擎',exact:true}).getAttribute('readonly'),'');
   assert.match(await draft.innerText(),/HotHam 作业的已授权源文件路径/);
   assert.deepEqual(await drafts(),[]);
   if(id==='hotham.train'){
    await json.fill(JSON.stringify({...spec,engine:'gpumd.md'}));await draft.getByRole('button',{name:'应用 JSON'}).click();
    assert.equal(await json.getAttribute('aria-invalid'),'true');assert.equal(await draft.getByTestId('confirm-native-draft').getAttribute('aria-disabled'),'true');
   }
   await page.keyboard.press('Escape');await draft.waitFor({state:'detached'});
  }
  await snapshot(page,'hamiltonian-tool');
  await detail.getByTestId('prepare-engine-hotham.datasets').click();
  const confirmation=draft.getByTestId('confirm-native-draft');
  const editable={...JSON.parse(await json.inputValue()),inputs:{'generate_dataset.py':'/fixture/authorized/generate_dataset.py'}};
  await json.fill(JSON.stringify(editable));await draft.getByRole('button',{name:'应用 JSON'}).click();
  assert.deepEqual(await drafts(),[]);
  await confirmation.evaluate(button=>{button.click();button.click();});
  await page.waitForFunction(()=>!!window.__test.rejectToolDraft);
  assert.deepEqual((await drafts()).map(({data})=>data),[{conversationId:'codex:manual-check',spec:editable}]);
  await page.evaluate(()=>window.__test.rejectToolDraft());
  await page.getByTestId('global-diagnostic-toast').waitFor();
  assert.match(await page.getByTestId('global-diagnostic-toast').textContent(),/Synthetic fixture permission denied/);
  assert.deepEqual(JSON.parse(await json.inputValue()),editable);
  // A worker epoch change leaves the typed file input intact, but cannot issue another request.
  await page.evaluate(()=>window.__test.events.forEach(fn=>fn({method:'studio/workerConnected'})));
  await draft.getByText('会话或作业服务已变化，请重新打开草稿。',{exact:true}).waitFor();
  assert.equal(await confirmation.isDisabled(),true);assert.equal((await drafts()).length,1);
  await page.keyboard.press('Escape');await draft.waitFor({state:'detached'});
  await home.click();await page.getByTestId('open-tool-training').click();
  await detail.getByRole('button',{name:'打开已接入功能'}).click();
  for(const id of ['nep.train','nep.eval','hotpp.train','hotpp.eval','hotpp.export']){
   await page.getByTestId('prepare-engine-'+id).click();assert.equal(JSON.parse(await json.inputValue()).engine,id);
   await page.keyboard.press('Escape');await draft.waitFor({state:'detached'});
  }
  assert.equal((await drafts()).length,1);
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>['task.create','task.execute','worker.connect'].includes(c.method)||c.method==='worker.request'&&c.data.method==='POST'&&c.data.target?.startsWith('/api/run/')).length),0);
 });
 async function setup(page){await page.evaluate(async()=>{window.workflowFixtures=await import('/tests/fixtures/frontend-workflow-experience.mjs');window.workflowEvents=[];window.workflowErrors=[];document.getElementById('root').style.cssText='padding:24px;max-width:1000px;margin:auto;background:var(--bg);color:var(--text)';});}
 async function plan(page){await setup(page);await page.evaluate(async()=>{
  const {WorkflowPage}=await import('/frontend/features/workflows/Workflows.tsx');
  const {ToastProvider}=await import('/frontend/ui/Toast.tsx');window.planSaved=[];window.planAgent=[];window.planPending=[];
  window.studio.invoke=(method,value)=>{if(method!=='workflow.save')throw Error('Unexpected fixture call '+method);return new Promise(resolve=>window.planPending.push({value:structuredClone(value),resolve}));};
  window.mountPlan=initial=>window.testRoot.render(React.createElement(ToastProvider,null,React.createElement(WorkflowPage,{key:initial?.id||'new',initial,taskId:'sampling',onSaved:(value,options)=>window.planSaved.push({value,options}),onAgent:value=>window.planAgent.push(value),onTool:()=>{},onError:error=>window.workflowErrors.push(String(error))})));window.mountPlan();
 });await page.getByTestId('workflow-plan').waitFor();}
 async function stage(page,consumer=false){await setup(page);await page.evaluate(async consumer=>{
  const Component=(await import(consumer?'/frontend/features/workflows/ConsumerStageEditor.tsx':'/frontend/features/workflows/TaskStageEditor.tsx')).default;
  window.stageRead=0;window.stageSaveCalls=[];window.stageProposals=[];window.stageOperations=[];window.stageProps={taskId:'task-A',revision:1,workerReady:true,onSaved:()=>window.workflowEvents.push('saved')};
  window.stageProps.api={inspect:async({taskId,engine})=>{window.stageOperations.push('inspect');return consumer?window.workflowFixtures.consumerStage(taskId,window.stageProps.revision,++window.stageRead,engine):window.workflowFixtures.buildStage(taskId,window.stageProps.revision);},propose:async value=>{window.stageProposals.push(structuredClone(value));return {taskId:value.taskId,proposalId:'fixture-proposal',engine:'gpumd.sampling',files:[],derivedControls:{},scientificValidation:'not_run'};},save:async value=>{window.stageOperations.push('save');window.stageSaveCalls.push(structuredClone(value));if(window.stageSaveFail)throw Error('Synthetic save response unavailable');return {taskId:value.taskId,status:'draft',review:'not_run',execution:'not_run'};}};
  window.mountStage=patch=>{window.stageProps={...window.stageProps,...patch};window.testRoot.render(React.createElement(Component,window.stageProps));};window.mountStage({});
 },consumer);await page.getByTestId(consumer?'consumer-stage-editor':'task-stage-editor').waitFor();}
 async function custom(page){await setup(page);await page.evaluate(async()=>{
  const Component=(await import('/frontend/features/custom-cv/CustomCvWorkbench.tsx')).default;window.customProps=window.workflowFixtures.privateCv();window.customCalls=[];
  const callback=name=>(...args)=>{window.customCalls.push({name,args});};window.customCallbacks={onSave:callback('save'),onApproveFormula:callback('formula'),onApproveCode:callback('code'),onValidate:callback('validate'),onAttach:callback('attach'),onSharing:callback('sharing'),onSelect:callback('select'),onDiscuss:callback('discuss'),onReload:callback('reload')};
  window.mountCustom=patch=>{window.customProps={...window.customProps,...patch};window.renderWithProviders(React.createElement(Component,{...window.customProps,...window.customCallbacks}));};window.mountCustom({});
 });await page.getByTestId('custom-cv-workbench').waitFor();}

 await check('workflow-experience-plan-keeps-newer-input-and-defers-agent-handoff',async page=>{
  await plan(page);await page.getByLabel('任务名称',{exact:true}).fill('Submitted snapshot');await page.getByRole('button',{name:'交给 Agent 准备',exact:true}).click();
  await page.getByLabel('任务名称',{exact:true}).fill('Latest local edit');await page.evaluate(()=>{const request=window.planPending[0];request.resolve({...request.value,id:'plan-A'});});
  await page.getByRole('status').filter({hasText:'继续输入的修改仍待保存'}).waitFor();assert.equal(await page.getByLabel('任务名称',{exact:true}).inputValue(),'Latest local edit');assert.deepEqual(await page.evaluate(()=>window.planAgent),[]);assert.equal(await page.evaluate(()=>window.planSaved[0].options.navigate),false);
  await page.evaluate(()=>window.mountPlan(window.planSaved[0].value));await page.waitForFunction(()=>document.querySelector('[data-testid=workflow-plan] input')?.value==='Latest local edit');await page.getByRole('button',{name:'保存任务计划',exact:true}).click();await page.waitForFunction(()=>window.planPending.length===2);assert.equal(await page.evaluate(()=>window.planPending[1].value.id),'plan-A');assert.equal(await page.evaluate(()=>window.planPending[1].value.name),'Latest local edit');await snapshot(page,'workflow-plan-newer-input');
 });
 await check('workflow-experience-plan-late-save-does-not-navigate-or-send',async page=>{
  await plan(page);await page.getByLabel('任务名称',{exact:true}).fill('Save before visiting another page');await page.getByRole('button',{name:'交给 Agent 准备',exact:true}).click();await page.evaluate(()=>window.testRoot.render(React.createElement('p',{'data-testid':'other-page'},'Other page')));await page.getByTestId('other-page').waitFor();
  await page.evaluate(()=>{const request=window.planPending[0];request.resolve({...request.value,id:'plan-B'});});await page.waitForFunction(()=>window.planSaved.length===1);assert.equal(await page.evaluate(()=>window.planSaved[0].options.navigate),false);assert.deepEqual(await page.evaluate(()=>window.planAgent),[]);assert.equal(await page.getByTestId('other-page').isVisible(),true);
 });
 await check('workflow-experience-plan-undo-restores-draft-and-protects-new-edits',async page=>{
  await plan(page);
  const name=page.getByLabel('任务名称',{exact:true}),notes=page.getByLabel('补充目标与约束',{exact:true});
  const baseline=await name.inputValue(),discard=page.getByTestId('plan-discard'),toast=page.getByTestId('workflow-plan-discarded');
  await name.fill('Local sampling plan');await notes.fill('Keep this draft note');
  await captureTransition(page,{from:'work.workflow',to:'work.plan_undo',button:'丢弃本地修改',action:async()=>{
    await discard.click();await toast.waitFor();
  }});
  assert.equal(await name.inputValue(),baseline);
  await captureTransition(page,{from:'work.plan_undo',to:'work.workflow',button:'撤销',action:async()=>{
    await toast.getByRole('button',{name:'撤销',exact:true}).focus();await page.keyboard.press('Enter');
    await toast.waitFor({state:'hidden'});
  }});
  assert.equal(await name.inputValue(),'Local sampling plan');assert.equal(await notes.inputValue(),'Keep this draft note');
  await discard.click();await toast.waitFor();
  await name.fill('Newer local name');await toast.waitFor({state:'hidden'});
  assert.equal(await name.inputValue(),'Newer local name');
  assert.deepEqual(await page.evaluate(()=>[window.planPending.length,window.planAgent.length,window.workflowErrors]),[0,0,[]]);
 });
 await check('workflow-experience-build-draft-survives-offline-source-update-and-navigation',async page=>{
  await stage(page);
  const cutoff=page.locator('[data-field="cutoff"] input'),retained=page.getByTestId('stage-draft-retained');
  const inspect=page.getByTestId('stage-inspect'),save=page.getByTestId('stage-save');
  await captureTransition(page,{from:'work.native_stage',to:'work.native_stage',button:'读取当前保存图的阶段参数',action:async()=>{
   await inspect.click();
   await cutoff.waitFor();
  }});
  await captureTransition(page,{from:'work.native_stage',to:'work.native_stage',button:'计算阶段 / 原生参数',action:async()=>{
   await cutoff.fill('4.5');
   assert.equal(await cutoff.inputValue(),'4.5');
  }});
  await page.evaluate(()=>window.mountStage({workerReady:false}));
  await retained.waitFor();
  assert.equal(await cutoff.inputValue(),'4.5');
  assert.equal(await save.isDisabled(),true);
  assert.equal(await inspect.isDisabled(),true);
  await cutoff.fill('4.7');
  await page.evaluate(()=>window.mountStage({workerReady:true,revision:2}));
  await page.locator('[data-testid=stage-inspect]:enabled').waitFor();
  assert.equal(await save.isDisabled(),true);
  assert.deepEqual(await page.evaluate(()=>window.stageOperations),['inspect']);
  await inspect.click();
  await page.getByTestId('stage-draft-conflict').waitFor();
  assert.equal(await cutoff.inputValue(),'4.7');
  assert.equal(await save.isDisabled(),true);
  await captureTransition(page,{from:'work.native_stage',to:'work.native_stage',button:'已核对，采用新来源并保留可编辑项',action:async()=>{
   await page.getByRole('button',{name:'已核对，采用新来源并保留可编辑项',exact:true}).click();
   await page.locator('[data-testid=stage-save]:enabled').waitFor();
  }});
  assert.equal(await page.locator('[data-field=cv_definition] input').inputValue(),'saved definition 2');
  await page.evaluate(()=>window.mountStage({taskId:'task-B'}));
  await page.waitForFunction(()=>document.querySelector('[data-testid=task-stage-editor]')?.dataset.taskId==='task-B');
  assert.equal(await cutoff.count(),0);
  await page.evaluate(()=>window.mountStage({taskId:'task-A'}));
  await retained.waitFor();
  assert.equal(await cutoff.inputValue(),'4.7');
  assert.equal(await save.isDisabled(),true);
  assert.deepEqual(await page.evaluate(()=>window.stageOperations),['inspect','inspect']);
  await snapshot(page,'workflow-build-restored-draft');
 });
 await check('workflow-experience-unknown-stage-save-requires-read-without-resubmission',async page=>{
  await stage(page);
  const inspect=page.getByTestId('stage-inspect'),save=page.getByTestId('stage-save'),cutoff=page.locator('[data-field="cutoff"] input');
  await inspect.click();
  await cutoff.fill('5.2');
  await page.evaluate(()=>window.stageSaveFail=true);
  await save.click();
  await assertTechnicalError(page,'阶段参数操作未完成','Synthetic save response unavailable');
  assert.equal(await cutoff.inputValue(),'5.2');
  assert.equal(await save.isDisabled(),true);
  await page.getByTestId('stage-draft-retained').filter({hasText:'保存结果尚待核对'}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.stageOperations),['inspect','save']);
  await inspect.click();
  await page.locator('[data-testid=stage-save]:enabled').waitFor();
  assert.equal(await cutoff.inputValue(),'5.2');
  assert.deepEqual(await page.evaluate(()=>window.stageOperations),['inspect','save','inspect']);
  assert.deepEqual(await page.evaluate(()=>window.workflowEvents),[]);
 });
 await check('workflow-experience-consumer-retains-inputs-rebinds-exact-assets-and-isolates-stages',async page=>{
  await stage(page,true);
  const stageSelect=page.getByLabel('消费阶段',{exact:true}),potential=page.getByLabel('实际已导入 NEP4 势模型',{exact:true});
  const inspect=page.getByTestId('consumer-stage-inspect'),preview=page.getByTestId('consumer-stage-preview');
  const temperature=page.locator('[data-field="temperature_K"] input'),retained=page.getByTestId('consumer-draft-retained');
  await stageSelect.selectOption('gpumd.sampling');
  await inspect.click();
  await captureTransition(page,{from:'work.consumer',to:'work.consumer',button:'字段 / 已导入 NEP4 势 / 验证历史',action:async()=>{
   await temperature.fill('325');
   await potential.selectOption('potential-1');
   assert.equal(await potential.inputValue(),'potential-1');
  }});
  await page.evaluate(()=>window.mountStage({workerReady:false}));
  await retained.waitFor();
  assert.equal(await temperature.inputValue(),'325');
  assert.equal(await inspect.isDisabled(),true);
  await page.evaluate(()=>window.mountStage({workerReady:true}));
  await page.locator('[data-testid=consumer-stage-inspect]:enabled').waitFor();
  assert.equal(await preview.isDisabled(),true);
  await inspect.click();
  await page.locator('[data-testid=consumer-stage-preview]:enabled').waitFor();
  assert.equal(await potential.inputValue(),'potential-2');
  await captureTransition(page,{from:'work.consumer',to:'work.consumer_preview',button:'预览规范输入草稿',action:async()=>{
   await preview.click();
   await page.getByTestId('consumer-stage-proposal').waitFor();
  }});
  assert.equal(await page.evaluate(()=>window.stageProposals[0].selections.potentialId),'potential-2');
  assert.equal(await page.evaluate(()=>window.stageProposals[0].values.temperature_K),325);
  await page.evaluate(()=>{
   const inspect=window.stageProps.api.inspect;
   window.stageProps.api.inspect=async request=>{
    const response=await inspect(request);
    response.assets[0]={...response.assets[0],id:'potential-1',sha256:'e'.repeat(64)};
    return response;
   };
  });
  await inspect.click();
  await page.getByRole('alert').filter({hasText:'所选输入文件已变化或不再可用'}).waitFor();
  assert.equal(await temperature.inputValue(),'325');
  assert.equal(await preview.isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.stageProposals.length),1);
  await potential.selectOption('potential-1');
  await page.locator('[data-testid=consumer-stage-preview]:enabled').waitFor();
  await stageSelect.selectOption('bias.validate');
  await page.getByTestId('consumer-stage-proposal').waitFor({state:'detached'});
  await stageSelect.selectOption('gpumd.sampling');
  await retained.waitFor();
  assert.equal(await temperature.inputValue(),'325');
  assert.equal(await preview.isDisabled(),true);
  await page.evaluate(()=>window.mountStage({revision:2}));
  await inspect.click();
  await page.getByTestId('consumer-draft-conflict').waitFor();
  await snapshot(page,'workflow-consumer-source-review');
 });
 await check('workflow-experience-private-draft-navigation-task-isolation-and-source-conflict',async page=>{
  await custom(page);await page.getByRole('button',{name:'调整数学定义',exact:true}).click();await page.getByLabel('custom.formula',{exact:true}).fill('PRIVATE UNSAVED A');await page.getByLabel('custom.parameter.epsilon',{exact:true}).fill('0.25');await page.evaluate(()=>window.testRoot.render(React.createElement('p',{'data-testid':'other-page'},'Another page')));await page.getByTestId('other-page').waitFor();
  await page.evaluate(()=>window.mountCustom(window.workflowFixtures.privateCv('task-B','private-A')));await page.getByTestId('custom-cv-workbench').waitFor();assert.equal(await page.getByLabel('custom.parameter.epsilon',{exact:true}).inputValue(),'0.1');assert.doesNotMatch(await page.getByTestId('custom-formula').innerText(),/PRIVATE UNSAVED A/);
  await page.evaluate(()=>window.mountCustom(window.workflowFixtures.privateCv()));assert.equal(await page.getByLabel('custom.parameter.epsilon',{exact:true}).inputValue(),'0.25');assert.match(await page.getByTestId('custom-formula').innerText(),/PRIVATE UNSAVED A/);await page.evaluate(()=>window.mountCustom({entry:{...window.customProps.entry,expected:{...window.customProps.entry.expected,revision:'agent-update'}}}));await page.getByRole('alert').filter({hasText:'本地修改仍保留'}).waitFor();assert.equal(await page.getByTestId('custom-primary').isDisabled(),true);assert.deepEqual(await page.evaluate(()=>window.customCalls),[]);assert.equal(await page.evaluate(()=>Object.values(localStorage).some(value=>String(value).includes('PRIVATE UNSAVED A'))),false);await snapshot(page,'workflow-private-draft-conflict');
 });
 await check('workflow-experience-private-old-save-cannot-clear-newer-remounted-edits',async page=>{
  await custom(page);await page.evaluate(()=>{window.customCallbacks.onSave=()=>new Promise(resolve=>window.finishPrivateSave=resolve);window.mountCustom({});});await page.getByLabel('custom.parameter.epsilon',{exact:true}).fill('0.2');await page.getByTestId('custom-primary').click();await page.waitForFunction(()=>typeof window.finishPrivateSave==='function');await page.evaluate(()=>window.testRoot.render(React.createElement('p',{'data-testid':'other-page'},'Another page')));await page.getByTestId('other-page').waitFor();await page.evaluate(()=>window.mountCustom({}));await page.getByLabel('custom.parameter.epsilon',{exact:true}).fill('0.3');await page.evaluate(()=>window.finishPrivateSave());await page.waitForTimeout(50);assert.equal(await page.getByLabel('custom.parameter.epsilon',{exact:true}).inputValue(),'0.3');assert.match(await page.getByTestId('custom-primary').innerText(),/保存定义与参数/);
 });
 async function privateController(page){await setup(page);await page.evaluate(async()=>{
  const Controller=(await import('/frontend/features/custom-cv/CustomCvTaskController.tsx')).default;
  window.cvRecords={'task-A':window.workflowFixtures.privateCv(),'task-B':window.workflowFixtures.privateCv('task-B','private-B')};window.cvCalls=[];window.cvStates=[];window.cvTask='task-A';
  window.cvInvoke=async(method,payload)=>{
   window.cvCalls.push({method,payload:structuredClone(payload)});const record=window.cvRecords[payload.taskId];
   if(method==='customCv.saveSpec'){record.entry={...record.entry,spec:structuredClone(payload.spec),parameterValues:structuredClone(payload.parameterValues),expected:{...record.entry.expected,revision:'accepted-save'}};throw Error('Synthetic save response unavailable');}
   if(!['customCv.read','customCv.status'].includes(method))throw Error('Unexpected mutation '+method);
   if(window.cvReadFail)throw Error('Synthetic saved record unavailable');
   if(window.cvReadDeferred){window.cvReadDeferred=false;return new Promise(resolve=>window.cvResolveRead=resolve);}
   return structuredClone(record);
  };
  window.mountCvController=taskId=>{window.cvTask=taskId||window.cvTask;window.renderWithProviders(React.createElement(Controller,{key:window.cvTask,taskId:window.cvTask,entryId:window.cvRecords[window.cvTask].entry.id,provider:'codex',workerReady:true,invoke:window.cvInvoke,onDiscussion:()=>{throw Error('No provider request is expected');},onStateChange:value=>window.cvStates.push(value)}));};window.mountCvController('task-A');
 });await page.getByTestId('custom-cv-workbench').waitFor();}
 await check('experience-round2-private-save-unknown-read-confirms-without-resaving',async page=>{
  await privateController(page);await page.getByLabel('custom.parameter.epsilon',{exact:true}).fill('0.25');await page.getByTestId('custom-primary').click();await assertTechnicalError(page,'私有 CV 操作未完成','Synthetic save response unavailable');assert.equal(await page.getByLabel('custom.parameter.epsilon',{exact:true}).inputValue(),'0.25');await page.getByTestId('custom-read-saved').click();await page.getByTestId('custom-read-matched').waitFor();assert.equal(await page.getByLabel('custom.parameter.epsilon',{exact:true}).inputValue(),'0.25');assert.equal(await page.evaluate(()=>window.cvCalls.filter(call=>call.method==='customCv.saveSpec').length),1);assert.deepEqual(await page.evaluate(()=>window.cvCalls.map(call=>call.method)),['customCv.read','customCv.saveSpec','customCv.read']);await page.waitForFunction(()=>window.cvStates.at(-1)?.dirty===false);await snapshot(page,'experience-round2-private-confirmed-record');
 });
 await check('experience-round2-private-read-retry-differences-narrow-large-text-keyboard',async page=>{
  await privateController(page);await page.getByLabel('custom.parameter.epsilon',{exact:true}).fill('0.3');await page.evaluate(()=>{window.cvReadFail=true;});await page.getByTestId('custom-read-saved').click();await assertTechnicalError(page,'私有 CV 操作未完成','Synthetic saved record unavailable');assert.equal(await page.getByLabel('custom.parameter.epsilon',{exact:true}).inputValue(),'0.3');assert.equal(await page.evaluate(()=>window.cvStates.at(-1).dirty),true);
  await page.evaluate(()=>{window.cvReadFail=false;const entry=window.cvRecords['task-A'].entry;entry.parameterValues={epsilon:.7};entry.expected={...entry.expected,revision:'external-edit'};document.documentElement.style.setProperty('--ui-scale','1.5');document.documentElement.style.setProperty('--ui-min-font','18px');document.getElementById('root').style.cssText='padding:8px;width:390px;max-width:100%;margin:auto;background:var(--bg);color:var(--text)';});
  await captureTransition(page,{from:'work.cv_formula',to:'work.cv_conflict',button:'保留草稿，核对保存记录',action:async()=>{
    await page.getByTestId('custom-read-saved').click();await page.getByTestId('custom-read-different').waitFor();
  }});assert.equal(await page.getByTestId('custom-primary').isDisabled(),true);assert.match(await page.locator('.ccv-differences').innerText(),/当前保存版本[\s\S]*0.7[\s\S]*本地输入（未保存）[\s\S]*0.3/);assert.equal(await page.evaluate(()=>window.cvStates.at(-1).dirty),true);
  await page.getByTestId('custom-read-saved').focus();let reached=false;for(let i=0;i<12;i++){await page.keyboard.press('Tab');if(await page.evaluate(()=>document.activeElement?.getAttribute('data-testid')==='custom-continue-local')){reached=true;break;}}assert(reached,'source reconciliation action is reachable by keyboard');
  const layout=await page.getByTestId('custom-draft-reconcile').evaluate(node=>({width:node.getBoundingClientRect().width,overflow:node.scrollWidth-node.clientWidth,buttons:[...node.querySelectorAll('button')].map(button=>({width:button.getBoundingClientRect().width,text:button.textContent}))}));assert(layout.width<=390);assert(layout.overflow<=1);assert(layout.buttons.every(button=>button.width<=layout.width));await snapshot(page,'experience-round2-private-narrow-large-text');
  await captureTransition(page,{from:'work.cv_conflict',to:'work.cv_formula',button:'已核对差异，继续编辑本地草稿',action:async()=>{
    await page.keyboard.press('Enter');assert.equal(await page.getByLabel('custom.parameter.epsilon',{exact:true}).inputValue(),'0.3');
  }});assert.equal(await page.getByTestId('custom-primary').isEnabled(),true);assert(await page.evaluate(()=>window.cvCalls.every(call=>call.method==='customCv.read')));
  await page.evaluate(()=>{const entry=window.cvRecords['task-A'].entry;entry.parameterValues={epsilon:.8};entry.expected={...entry.expected,revision:'another-edit'};});await page.getByTestId('custom-read-saved').click();await captureTransition(page,{from:'work.cv_conflict',to:'work.cv_formula',button:'使用保存版本，放弃本地修改',action:async()=>{
    await page.getByTestId('custom-use-saved').click();assert.equal(await page.getByLabel('custom.parameter.epsilon',{exact:true}).inputValue(),'0.8');
  }});assert(await page.evaluate(()=>window.cvCalls.every(call=>call.method==='customCv.read')));
 });
 await check('experience-round2-private-late-read-navigation-keeps-each-task-draft',async page=>{
  await privateController(page);await page.getByLabel('custom.parameter.epsilon',{exact:true}).fill('0.2');await page.evaluate(()=>{window.cvReadDeferred=true;});await page.getByTestId('custom-read-saved').click();await page.waitForFunction(()=>typeof window.cvResolveRead==='function');await page.evaluate(()=>window.mountCvController('task-B'));await page.getByTestId('custom-cv-workbench').waitFor();await page.waitForFunction(()=>document.querySelector('[aria-label="custom.parameter.epsilon"]')?.value==='0.1');await page.getByLabel('custom.parameter.epsilon',{exact:true}).fill('0.3');await page.evaluate(()=>{const result=structuredClone(window.cvRecords['task-A']);result.entry.parameterValues={epsilon:.2};window.cvResolveRead(result);});await page.waitForTimeout(50);assert.equal(await page.getByLabel('custom.parameter.epsilon',{exact:true}).inputValue(),'0.3');await page.evaluate(()=>window.mountCvController('task-A'));await page.waitForFunction(()=>document.querySelector('[aria-label="custom.parameter.epsilon"]')?.value==='0.2');assert.equal(await page.getByTestId('custom-read-matched').count(),0);assert(await page.evaluate(()=>window.cvCalls.every(call=>call.method==='customCv.read')));
 });

}
