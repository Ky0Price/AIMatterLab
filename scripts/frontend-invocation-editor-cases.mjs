// Renderer coverage with an isolated conversation and synthetic IPC only.
import assert from 'node:assert/strict';

async function fixture(page,{worker=false,nativeMode='ready',extended=false}={}){
 await page.evaluate(async({worker,nativeMode,extended})=>{
  const f=window.__test,original=window.studio.invoke;
  const {setLanguage}=await import('/frontend/ui/i18n.ts');setLanguage('zh-CN');
  const {setParameter}=await import('/contracts/workflows/task-fields.mjs');
   const {validateRoadmap}=await import('/contracts/workflows/roadmap.mjs');
  const {projectScientificParameters}=await import('/contracts/workflows/scientific-parameter-view.mjs');
  const id='invocation-editor-fixture',scope='invocation-owner',temps=['cold','warm','hot'];
  const fields=(stepId,index)=>({id:stepId,title:['260 K','285 K','310 K'][index],tool:'gpumd.md',fields:[
   {key:stepId+'.temperature_K',label:'Desktop target '+stepId,type:'number',required:true,unit:'K'},
   {key:stepId+'.seed',label:'Seed '+stepId,type:'integer',display:{priority:1,advanced:true},required:false},
  ]});
  const steps=temps.map((stepId,index)=>({id:stepId,tool:'gpumd.md',label:fields(stepId,index).title,parameter_field:stepId,
   inputs:[{port:'control',resource:stepId+'-control'}],outputs:[{port:'trajectory',resource:stepId+'-trajectory'}]}));
  if(extended){
    steps[0].inputs.push({port:'alternate',resource:'cold-alternate'});
    steps.push({id:'native-only',tool:'gpumd.md',label:'Native-only invocation',inputs:[{port:'control',resource:'native-only-control'}],outputs:[]});
   }
   const nativeIds=extended?[...temps,'native-only']:temps;
   const controls=nativeIds.map(id=>({id:id+'-control',label:id+' original control',field:'control.'+id,file_name:'run.in'}));
  if(extended)controls.push({id:'cold-alternate',label:'Another initial port with the same filename',field:'control.alternate',file_name:'run.in'});
   const products=temps.map(id=>({id:id+'-trajectory',label:id+' original trajectory'}));
  const ordered=[steps[0],{id:'inspect-a',tool:'demo.inspect',label:'Inspect cold',inputs:[{port:'trajectory',resource:'cold-trajectory'}],outputs:[]},
   steps[1],{id:'inspect-b',tool:'demo.inspect',label:'Inspect warm',inputs:[{port:'trajectory',resource:'warm-trajectory'}],outputs:[]},...steps.slice(2)];
  const plan={schema_version:1,inputs:controls.map(row=>row.id),outputs:['hot-trajectory'],resources:[...controls,...products],steps:ordered,
   display_groups:[{id:'sweep',label:'三温点温扫',members:temps,primary:[...temps.map(step_id=>({kind:'field',label:step_id+' target',step_id,field:step_id+'.temperature_K'})),
    {kind:'resource',label:'暖点原来源',step_id:'warm',resource_id:'warm-control'}, {kind:'note',label:'Agent observation',text:'Three independent invocations'}]}]};
  if(extended){
    const group=plan.display_groups[0];group.members=[...nativeIds];
    group.primary.push({kind:'field',label:'Cold note',step_id:'cold',field:'cold.note'},
     {kind:'field',label:'Cold readout',step_id:'cold',field:'cold.readout'},
     {kind:'native',label:'Cold integration steps',step_id:'cold',port:'control',row_id:'run-steps',stage:1},
     {kind:'native',label:'No receipt for alternate port',step_id:'cold',port:'alternate',row_id:'run-steps',stage:1},
     {kind:'native',label:'Warm integration steps',step_id:'warm',port:'control',row_id:'run-steps',stage:1},
     {kind:'native',label:'Native-only integration steps',step_id:'native-only',port:'control',row_id:'run-steps',stage:1});
   }
   const run='  ensemble npt_mttk temp 260 290 x 1 2 y 3 4 tperiod 50 # 保留注释\n'+'potential model.txt\ntime_step 1 0.12\ndump_exyz 100\nrun 1000\n';
  const initial={cold:{temperature_K:260,seed:12},warm:{temperature_K:285,seed:13},hot:{temperature_K:310,seed:14},
   control:Object.fromEntries(nativeIds.map(id=>[id,'/fixture/'+id+'/run.in']))};
   const formSteps=temps.map(fields);
   if(extended){
    initial.control.alternate='/fixture/alternate/run.in';
     Object.assign(initial.cold,{note:'original cold note',readout:'samples'});
    formSteps[0].fields.push({key:'cold.note',label:'Cold note',type:'text',required:false},
     {key:'cold.readout',label:'Cold readout',type:'select',options:['samples','counts'],required:false});
   }
  f.invocationTask={id,provider:'codex',threadId:scope,name:'Invocation editor',workflowVersion:2,parameterRevision:1,updatedAt:1,parameters:initial,artifacts:[],missingFields:[],
   steps:formSteps,roadmap:validateRoadmap(plan),review:{status:'ready',parameterRevision:1},
   deployment:{workerBinding:{kind:'ssh',profileId:'fixture',profileVersion:1},config:{target:'cluster',projectId:'p',targetId:'q'}}};
  f.invocationCalls=[];f.nativeDraws=[];f.nativeText=Object.fromEntries(nativeIds.map(id=>[id,run]));
  f.drawInvocation=(runSourceScope='original-fixture')=>window.renderTest('AgentTaskPage',{worker,runSourceScope,environments:[],
   task:structuredClone(f.invocationTask),onError:error=>{throw error;},onRefresh:()=>f.drawInvocation(),onReview:()=>assertUnexpected(),onAgent:()=>assertUnexpected()});
  function assertUnexpected(){throw Error('Fixture must not invoke the Agent');}
  function receipt(stepId,revision){
   const path=f.invocationTask.parameters.control[stepId],sourceText=f.nativeText[stepId];
   if(!path)throw Error('Wrong fixture step: '+stepId);
   const source=projectScientificParameters({engine:'gpumd.md',sourceName:'run.in',sourcePath:path,
     ...(extended&&{inputs:[{name:'run.in',path,source:{kind:'input',resourceId:stepId+'-control',port:'control'}}]}),
    ...(nativeMode==='ready'?{sourceText,sourceComplete:true}:{})});
   const projectRow=({binding,slots,...row})=>({...row,...slots&&{slots:slots.map(projectRow)},
    ...binding?.kind==='native'&&{edit:{key:[stepId,row.source.line,row.source.operand].join(':'),syntax:binding.syntax,affectedStages:binding.affectedStages}}});
   return {taskId:id,stepId,parameterRevision:revision,projection:{...source,sections:source.sections.map(section=>({...section,rows:section.rows.map(projectRow)}))},readOnlyReason:extended&&stepId==='warm'?'execution_locked':null,
    ...(nativeMode==='ready'?{status:'ready',source:{id:stepId+'-source-'+revision,etag:stepId+'-etag-'+revision,name:'run.in',path,text:sourceText,sha256:'a'.repeat(64),size:sourceText.length}}:{status:'offline',source:null})};
  }
  window.studio.invoke=async(method,data)=>{
   f.invocationCalls.push({method,data});
   if(method==='task.read'||method==='task.edit'){
    if(data.id!==id)throw Error('Wrong task identity');
    if(method==='task.edit'){
     for(const [key,value] of Object.entries(data.changes))f.invocationTask.parameters=setParameter(f.invocationTask.parameters,key,value);
     f.invocationTask.parameterRevision++;f.invocationTask.updatedAt++;f.invocationTask.review={status:'not_run'};
    }
    return structuredClone(f.invocationTask);
   }
   if(method.startsWith('task.nativeParameters.')&&data.taskId!==id)throw Error('Wrong fixture owner');
   if(method==='task.nativeParameters.read'){
    const current=receipt(data.stepId,f.invocationTask.parameterRevision);
    return f.offlineNative?{...current,status:'offline',source:null,projection:{...current.projection,sourceRead:false,sections:[]}}:current;
   }
   if(method==='task.nativeParameters.save'){
    if(f.conflictNative){f.conflictNative=false;f.leaveSourceUnread=true;return {taskId:id,stepId:data.stepId,status:'conflict',parameterRevision:f.invocationTask.parameterRevision};}
    const {stepId,parameterRevision,sourceId,etag,bindingKey,value}=data;
    const before=receipt(stepId,parameterRevision);
    if(parameterRevision!==f.invocationTask.parameterRevision||sourceId!==before.source.id||etag!==before.source.etag||bindingKey!==stepId+(extended?':5:1':':1:4')||extended&&stepId!=='cold')throw Error('Wrong source CAS');
    f.nativeText[stepId]=extended?f.nativeText[stepId].replace('run 1000','run '+value):f.nativeText[stepId].replace('260 290','260 '+value);
    f.invocationTask.parameterRevision++;f.invocationTask.updatedAt++;f.invocationTask.review={status:'not_run'};
    f.invocationTask.parameters.control[stepId]='/fixture/copy/'+stepId+'/run.in';
    const actual=receipt(stepId,f.invocationTask.parameterRevision),{text,...source}=actual.source;
    if(f.leaveSourceUnread)f.offlineNative=true;
    return {taskId:id,stepId,status:'saved',parameterRevision:actual.parameterRevision,source,scientificValidation:'not_run'};
   }
   if(method==='task.roadmap.list')return {rows:[],unavailable:false};
   if(method==='task.roadmap.preview')return {task_id:id,verified_steps:[],missing_tools:[]};
   if(/execute|submit|confirm|turn\/start/.test(method)||data?.method==='turn/start')throw Error('Unexpected execution');
   return original(method,data);
  };
  await f.drawInvocation();
 },{worker,nativeMode,extended});
}
const writes=page=>page.evaluate(()=>window.__test.invocationCalls.filter(({method})=>['task.edit','task.nativeParameters.save'].includes(method)));
const opened=page=>page.getByTestId('roadmap-invocation-editor');
const node=(page,id)=>page.locator(`[data-node-key="step:${id}"]`);
const module=(page,id)=>page.locator(`[data-task-step="${id}"]`);
async function noExecution(page){
 assert.deepEqual(await page.evaluate(()=>window.__test.invocationCalls.filter(({method,data})=>/task\.execute|task\.roadmap\.confirm|submit/.test(method)||data?.method==='turn/start')),[]);
}

export async function frontendInvocationEditorCases({check}){
 await check('invocation-editor-offline-graph-list-scoped-batch-and-keyboard',async page=>{
  await fixture(page,{nativeMode:'offline'});
  await node(page,'cold').locator('.roadmap-box').click();
  const panel=opened(page);await panel.waitFor();
  assert.equal(await panel.evaluate(host=>host.previousElementSibling?.matches('[data-testid="workflow-pinned-heading"]')&&host.nextElementSibling?.matches('.workflow-modules')),true);
  await panel.getByTestId('invocation-native-status').getByText('无法确认 · 原服务未连接',{exact:false}).waitFor();
  const cold=panel.locator('[data-field="cold.temperature_K"] input');assert.equal(await cold.isEnabled(),true);
  await cold.fill('261');await page.waitForFunction(()=>window.__test.invocationTask.parameters.cold.temperature_K===261);
  assert.equal((await writes(page)).at(-1).data.changes['cold.temperature_K'],261);
  await panel.getByTestId('close-roadmap-invocation').press('Enter');
  await page.waitForFunction(()=>document.activeElement?.getAttribute('data-select-key')==='step:cold');
  await module(page,'cold').locator('.visual-step-heading').click();
  const coldModule=module(page,'cold').locator('[data-field="cold.temperature_K"] input');assert.equal(await coldModule.inputValue(),'261');
  await node(page,'cold').press('Space');await cold.waitFor();
  assert.equal(await page.locator('[data-field="cold.temperature_K"] input:visible').count(),1);
  await page.locator('[data-node-key="input:cold-control"]').press('Enter');
  await panel.waitFor({state:'detached'});const source=page.locator('.roadmap-node-detail');
  assert.equal(await source.getByText('/fixture/cold/run.in',{exact:true}).count(),1);
   assert.equal(await source.getByRole('button',{name:'定位参数',exact:true}).count(),0);
   assert.equal((await writes(page)).length,1);
  const output=page.locator('[data-node-key="output:hot-trajectory"]');
   await output.press('Space');assert.equal(await panel.count(),0);
   assert.equal(await source.locator('.roadmap-detail-heading strong').textContent(),'hot original trajectory');
   assert.equal(await source.locator('input, select, textarea').count(),0);
   assert.equal((await writes(page)).length,1);
   const group=page.locator('[data-roadmap-group="sweep"]');await group.press('Enter');
  assert.match(await group.innerText(),/cold.*warm.*hot/s);await panel.getByText('Three independent invocations').waitFor();
  assert.equal(await page.locator('.roadmap-node.step').count(),5);
  await panel.locator('.invocation-group-members > summary').click();
  await panel.locator('[data-group-member="hot"]').waitFor();
  assert.deepEqual(await panel.locator('[data-group-member]').evaluateAll(nodes=>nodes.map(node=>node.dataset.groupMember)),['cold','warm','hot']);
  assert.match(await panel.locator('[data-group-member="warm"]').innerText(),/输入端口.*warm original control/s);
  await panel.getByText('选择具体成员后批量修改独立字段',{exact:true}).click();
  const targets=panel.getByRole('checkbox');assert.equal(await targets.count(),3);
  for(let i=0;i<3;i++)assert.equal(await targets.nth(i).isChecked(),false);
  await targets.nth(0).check();await targets.nth(2).check();await panel.getByLabel('共同新值').fill('299');
  await panel.getByRole('button',{name:'预览批量修改',exact:true}).click();
  assert.match(await panel.getByTestId('invocation-batch-preview').innerText(),/将修改 2 \/ 2/);
  assert.equal((await writes(page)).length,1);
  await panel.getByTestId('invocation-batch-save').click();
  await page.waitForFunction(()=>window.__test.invocationTask.parameters.hot.temperature_K===299);
  assert.deepEqual((await writes(page)).at(-1).data.changes,{'cold.temperature_K':299,'hot.temperature_K':299});
  assert.equal(await page.evaluate(()=>window.__test.invocationTask.parameters.warm.temperature_K),285);
  await page.locator('[data-module-group="sweep"]').click();await page.getByTestId('module-group-editor').waitFor();
  assert.equal(await panel.count(),0);
  assert(await page.evaluate(()=>{const ids=[...document.querySelectorAll('[id]')].map(node=>node.id);return new Set(ids).size===ids.length;}));
  await noExecution(page);
 });
 await check('invocation-editor-native-one-operand-cas-conflict-and-real-readback',async page=>{
  await fixture(page);
  await node(page,'cold').press('Enter');
  const panel=opened(page),operand=panel.locator('[data-native-binding="cold:1:4"]');
  await operand.waitFor();await operand.getByRole('textbox').fill('305');
  await panel.getByTestId('close-roadmap-invocation').click();
  await module(page,'cold').locator('.visual-step-heading').click();
  const matching=module(page,'cold').locator('[data-native-binding="cold:1:4"]');
  await matching.waitFor();assert.equal(await matching.getByRole('textbox').inputValue(),'305');
  await page.evaluate(()=>window.__test.conflictNative=true);
  await matching.getByTestId('native-operand-save').click();
  await module(page,'cold').getByText('原生来源已变化；请核对回读后再编辑',{exact:true}).waitFor();
  await matching.waitFor();
  assert.equal((await writes(page)).length,1);
  await matching.getByTestId('native-operand-save').click();
  await module(page,'cold').getByTestId('recheck-invocation-native').waitFor();
   await module(page,'cold').getByText('已收到保存回执，但尚未回读其实际来源',{exact:true}).waitFor();
    await module(page,'cold').getByTestId('invocation-native-status').getByText('无法确认 · 原服务未连接',{exact:false}).waitFor();
    assert.equal(await module(page,'cold').getByText('已保存并回读实际来源（未运行科学验证）',{exact:true}).count(),0);
   assert.equal(await module(page,'cold').getByTestId('native-operand-save').count(),0);
   assert.equal((await writes(page)).length,2);
   await page.evaluate(()=>window.__test.drawInvocation('other-service-fixture'));
   await page.waitForFunction(()=>!document.querySelector('[data-testid="recheck-invocation-native"]')&&window.__test.invocationCalls.slice(window.__test.invocationCalls.findLastIndex(call=>call.method==='task.nativeParameters.save')+1).filter(call=>call.method==='task.nativeParameters.read').length===2);
   assert.equal((await writes(page)).length,2);
   await page.evaluate(()=>window.__test.drawInvocation());
   await module(page,'cold').getByTestId('recheck-invocation-native').waitFor();
   await page.evaluate(()=>window.__test.offlineNative=false);
   await module(page,'cold').getByTestId('recheck-invocation-native').click();
   await module(page,'cold').getByText('已保存并回读实际来源（未运行科学验证）',{exact:true}).waitFor();
   assert.equal((await writes(page)).length,2);
  const calls=await page.evaluate(()=>window.__test.invocationCalls),save=calls.findLastIndex(call=>call.method==='task.nativeParameters.save');
  assert.deepEqual(calls[save].data,{taskId:'invocation-editor-fixture',stepId:'cold',parameterRevision:1,sourceId:'cold-source-1',etag:'cold-etag-1',bindingKey:'cold:1:4',value:'305'});
  assert.equal(calls[save+1].method,'task.read');
  assert.deepEqual(calls.slice(save+1).filter(call=>['task.read','task.nativeParameters.read'].includes(call.method)),[
    {method:'task.read',data:{id:'invocation-editor-fixture'}},
    {method:'task.nativeParameters.read',data:{taskId:'invocation-editor-fixture',stepId:'cold'}},
    {method:'task.nativeParameters.read',data:{taskId:'invocation-editor-fixture',stepId:'cold'}}, // other view owner; no write
    {method:'task.read',data:{id:'invocation-editor-fixture'}},
    {method:'task.nativeParameters.read',data:{taskId:'invocation-editor-fixture',stepId:'cold'}},
   ]);
  await module(page,'cold').locator('[data-scientific-row="ensemble"] > pre').waitFor();
   const currentModule=module(page,'cold');
   const details=currentModule.locator('.advanced-field-group');
   if(await details.getAttribute('open')===null)await details.locator(':scope > summary').click();
   const verifiedSource=currentModule.getByText('已核对的原生来源',{exact:true});await verifiedSource.click();
   const currentSource=details.locator('details').filter({has:page.getByText('已核对的原生来源',{exact:true})});
   assert.equal(await currentSource.count(),1);
   assert.equal(await currentSource.locator('code').textContent(),'/fixture/copy/cold/run.in');
   assert.equal(await currentSource.locator('p').textContent(),`SHA256 · ${'a'.repeat(64)} · ${await page.evaluate(()=>window.__test.nativeText.cold.length)} bytes`);
   await currentModule.locator('.visual-step-heading').click();
   await node(page,'cold').press('Enter');
   const reopened=panel.locator('[data-native-binding="cold:1:4"] input');await reopened.waitFor();
   assert.equal(await reopened.getAttribute('placeholder'),'305');
   assert.equal(await panel.locator('[data-scientific-row="ensemble"] > pre').textContent(),'  ensemble npt_mttk temp 260 305 x 1 2 y 3 4 tperiod 50 # 保留注释');
  assert.match(await page.evaluate(()=>window.__test.nativeText.warm),/260 290/);
  assert.equal(await page.evaluate(()=>window.__test.invocationTask.review.status),'not_run');
   await noExecution(page);
  });
  await check('invocation-group-native-operand-text-and-enum-through-both-entries',async page=>{
   await fixture(page,{extended:true});
   await page.locator('[data-roadmap-group="sweep"]').press('Enter');
   const panel=opened(page);
   const groupRow=(host,step,port='control')=>host.locator(`[data-group-native-step="${step}"][data-group-native-port="${port}"][data-group-native-row="run-steps"][data-group-native-stage="1"]`);
   const cold=groupRow(panel,'cold'),warm=groupRow(panel,'warm'),alternate=groupRow(panel,'cold','alternate');
   const operand=cold.locator('[data-native-binding="cold:5:1"] input');await operand.waitFor();
   await warm.locator('[data-scientific-row="run-steps"]').waitFor();
   assert.equal(await warm.locator('.scientific-operand').count(),0);
   assert.equal(await alternate.locator('.scientific-operand').count(),0);
   assert.equal(await alternate.getByText('/fixture/alternate/run.in',{exact:false}).count(),1);
   assert.equal(await alternate.getByText('无法确认 · 请核对该成员的实际原生来源。',{exact:true}).isVisible(),true);
   assert.equal(await cold.locator('.scientific-provenance code').textContent(),'/fixture/cold/run.in · cold-control · control · 行 5 · 操作数 1');
   assert.equal(await panel.locator('.invocation-group-members').getAttribute('open'),null);
   const note=panel.locator('[data-field="cold.note"] input'),option=panel.locator('[data-field="cold.readout"] select');
   assert.equal(await note.inputValue(),'original cold note');
   assert.deepEqual(await option.locator('option').evaluateAll(options=>options.map(option=>option.value)),['','samples','counts']);
   await note.fill('cold only');await page.waitForFunction(()=>window.__test.invocationTask.parameters.cold.note==='cold only');
   assert.equal(await note.inputValue(),'cold only');
   await option.selectOption('counts');await page.waitForFunction(()=>window.__test.invocationTask.parameters.cold.readout==='counts');
   await operand.waitFor();await operand.fill('274');await operand.press('Enter');
   await cold.getByText('已保存并回读实际来源（未运行科学验证）',{exact:true}).waitFor();
   const listGroup=page.locator('[data-module-group="sweep"]');await listGroup.click();
   const list=page.getByTestId('module-group-editor'),reopened=groupRow(list,'cold');
   const reopenedInput=reopened.locator('[data-native-binding="cold:5:1"] input');await reopenedInput.waitFor();
   assert.equal(await reopenedInput.getAttribute('placeholder'),'274');
   assert.equal(await reopened.locator('.scientific-raw').textContent(),'run 274');
   assert.equal(await reopened.locator('.scientific-provenance code').textContent(),'/fixture/copy/cold/run.in · cold-control · control · 行 5 · 操作数 1');
   assert.equal(await list.locator('[data-field="cold.note"] input').inputValue(),'cold only');
   assert.equal(await list.locator('[data-field="cold.readout"] select').inputValue(),'counts');
   await listGroup.click();
   const only=module(page,'native-only');await only.locator('.visual-step-heading').click();
   const onlyInput=only.locator('[data-native-binding="native-only:5:1"] input');await onlyInput.waitFor();
   assert.equal(await onlyInput.getAttribute('placeholder'),'1000');
   assert.deepEqual(await writes(page),[
    {method:'task.edit',data:{id:'invocation-editor-fixture',changes:{'cold.note':'cold only'}}},
    {method:'task.edit',data:{id:'invocation-editor-fixture',changes:{'cold.readout':'counts'}}},
    {method:'task.nativeParameters.save',data:{taskId:'invocation-editor-fixture',stepId:'cold',parameterRevision:3,sourceId:'cold-source-3',etag:'cold-etag-3',bindingKey:'cold:5:1',value:'274'}},
   ]);
   assert.equal(await page.evaluate(()=>window.__test.nativeText.warm===window.__test.nativeText['native-only']),true);
   assert.equal(await page.evaluate(()=>window.__test.invocationTask.parameters.control.warm),'/fixture/warm/run.in');
  await noExecution(page);
 });
}
