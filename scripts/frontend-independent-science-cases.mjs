// Isolated renderer and synthetic worker receipts only. No execution route is allowed.
import assert from 'node:assert/strict';
import {withFirstRendererError} from './fixtures/headless-renderer-regression.mjs';

const panel=page=>page.getByTestId('independent-scientific-review');
const row=(page,id,stage)=>panel(page).locator(`[data-scientific-row="${id}"]${stage?`[data-stage="${stage}"]`:''}`);
const noExecution=async page=>assert.deepEqual(await page.evaluate(()=>window.__test.independent.unexpected),[]);

async function fixture(page){
 await page.evaluate(async()=>{
  const Review=(await import('/frontend/features/runs/RunReview.tsx')).default;
  const {setLanguage}=await import('/frontend/ui/i18n.ts');setLanguage('zh-CN');
  const encoder=new TextEncoder(),hex=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value))),n=>n.toString(16).padStart(2,'0')).join('');
  const environment={id:'fixture-science',name:'Fixture environment',executables:{nep:'/fixture/nep',gpumd:'/fixture/gpumd',python:'/fixture/python'}};
  const nep='type 2 1 8 # keep\r\ncutoff 5 4\r\nlambda_e 0 # explicit\r\nlambda_f 2\r\n';
  const md='potential nep.txt\nvelocity 240\ntime_step 1\nensemble npt_mttk temp 260 290 x 1 2 y 3 4 tperiod 50 pperiod 200 # keep\ndump_exyz 100\nrun 1000\nensemble nvt_nhc 300 310 100\ndump_exyz 20\nrun 500\n';
  const contents={first:nep,second:nep.replace('2 1 8','2 1 7'),md,py:'# no Python evaluation\n',unknown:'fixture\n'};
  const records={};
  for(const [id,content] of Object.entries(contents)){
   const engine={md:'gpumd.md',py:'pydyn.md',unknown:'hotpp.train'}[id]??'nep.train';
   const filename={md:'run.in',py:'run.py',unknown:'input.yaml'}[id]??'nep.in',python=id==='py';
   const exe=environment.executables[python?'python':id==='md'?'gpumd':'nep'];
   const asset={name:filename,source:'/fixture/original/'+id+'/'+filename,sha256:await hex(content),size:encoder.encode(content).length};
   records[id]={id,name:'Independent '+id,project_id:'p',environment_id:environment.id,environment_snapshot:environment,engine,status:'draft',gpu:0,max_seconds:30,
    action_revision:0,directory:'/fixture/run/'+id,validation:{status:'not_run'},created_at:1,updated_at:1,
    executable_snapshot:{path:exe,resolved_path:exe,sha256:await hex(exe),size:1,mtime_ns:1,hash_status:'snapshot'},command:python?[exe,'run.py']:[exe],
    inputs:{[filename]:asset.source,'other.txt':'/fixture/untouched'},snapshots:[asset],parameters:python?{temperature_K:290,seed:2}:id==='unknown'?{flag:false,nested:{value:3}}:id==='md'?{steps:1500,md:{n_steps:1500},seed:2}:{seed:2}};
  }
  const f=window.__test.independent={requests:[],unexpected:[],mode:'ready',scope:'a'.repeat(64),release:[]};
  window.studio.invoke=async(method,data)=>{
   // Read-only history can activate a log subscription. It is not a review write.
   if(method==='worker.request'&&data.target==='/api/run/log'&&data.method==='POST'&&
      Object.hasOwn(records,data.data?.run_id)&&data.expectedSourceId===f.scope)return {text:'',offset:data.data.offset??0};
   if(method!=='worker.request'||data.target!=='/api/run/input'||data.method!=='POST'){
    f.unexpected.push({method,data});throw Error('Unexpected independent review IPC: '+(data?.target??method));
   }
   f.requests.push(data);
   const record=records[data.data.run_id],snapshot=record?.snapshots[0];
   if(!snapshot||data.data.name!==snapshot.name||data.expectedSourceId!==f.scope){
    f.unexpected.push({method,data});throw Error('Unexpected snapshot destination');
   }
   const response={...snapshot,text:contents[record.id].replaceAll('\r\n','\n'),editable:true};
   if(f.mode==='mismatch')return {...response,sha256:'e'.repeat(64)};
   if(f.mode==='binary')return {...response,editable:false,text:undefined,reason:'Binary input; review SHA256 and source'};
   if(f.mode==='defer')return new Promise(resolve=>f.release.push(()=>resolve(response)));
   return response;
  };
  f.show=(id,overrides={})=>window.renderWithProviders(window.React.createElement(Review,{run:{...records[id],...overrides.run},draftScope:JSON.stringify(['worker-source',f.scope]),connected:overrides.connected??true,
    environments:[environment],theme:'light',onRefresh(){},onReplace(){throw Error('Unexpected independent review replacement');},onError:error=>{throw error;}}));
 });
}

export async function frontendIndependentScienceCases({check:runCheck}){
 const check=(name,run)=>runCheck(name,page=>withFirstRendererError(page,()=>run(page)));
 await check('independent-science-nep-keyboard-reopen-and-exact-draft',async page=>{
  await fixture(page);await page.evaluate(()=>window.__test.independent.show('first'));
  const elements=row(page,'elements'),weights=row(page,'loss-weights');
  await elements.getByText('H、O',{exact:true}).waitFor();
  assert.equal(await panel(page).locator('details.advanced-field-group').evaluate(node=>node.open),false);
  await weights.getByText(/0（未填/).waitFor();
  assert.match(await row(page,'energy').innerText(),/\b0\b/);
  const second=elements.getByRole('textbox').nth(1);
  await second.fill('C');await second.press('Enter');await elements.getByText('H、C',{exact:true}).waitFor();
  const force=row(page,'force').getByRole('textbox');await force.fill('3');await row(page,'force').getByTestId('native-operand-save').click();
  const saved=await page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('studio.runReview.v1.')).map(key=>JSON.parse(localStorage.getItem(key))).find(value=>JSON.parse(value.identity)[1]==='first'));
  assert.deepEqual(saved.values.edits,{'nep.in':'type 2 1 6 # keep\r\ncutoff 5 4\r\nlambda_e 0 # explicit\r\nlambda_f 3\r\n'});
  assert.equal(saved.values.inputs['other.txt'],'/fixture/run/first/simulation/other.txt');
  await page.evaluate(()=>window.__test.independent.show('second'));await elements.getByText('H、N',{exact:true}).waitFor();
  await page.evaluate(()=>window.renderWithProviders(null));await panel(page).waitFor({state:'detached'});
  await page.evaluate(()=>window.__test.independent.show('first'));await elements.getByText('H、C',{exact:true}).waitFor();
  assert.match(await row(page,'force').innerText(),/\b3\b/);await noExecution(page);
 });
 await check('independent-science-gpumd-stage-fields-fallback-and-history',async page=>{
  await fixture(page);await page.evaluate(()=>window.__test.independent.show('md'));
  const temp=row(page,'temperature',1),trajectory=row(page,'trajectory',1),steps=row(page,'run-steps',1);
  await temp.getByRole('textbox').nth(1).fill('296');await temp.getByRole('textbox').nth(1).press('Enter');await temp.getByText('296',{exact:true}).waitFor();
  await steps.getByRole('textbox').fill('1100');await steps.getByRole('textbox').press('Enter');await steps.getByText('1100',{exact:true}).waitFor();
  const mdDraft=await page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('studio.runReview.v1.')).map(key=>JSON.parse(localStorage.getItem(key))).find(value=>JSON.parse(value.identity)[1]==='md').values);
  assert.deepEqual(JSON.parse(mdDraft.parameters),{steps:1600,md:{n_steps:1600},seed:2});
  assert.match(mdDraft.edits['run.in'],/run 1100\n[\s\S]*run 500/);
  await trajectory.getByRole('textbox').fill('50');await trajectory.getByRole('textbox').press('Enter');await trajectory.getByText('50',{exact:true}).waitFor();
  assert.match(await row(page,'trajectory',2).innerText(),/\b20\b/);
  const advanced=panel(page).locator('details.advanced-field-group>summary');await advanced.focus();await advanced.press('Enter');
  const period=row(page,'pperiod',1);await period.getByRole('textbox').fill('220');await period.getByTestId('native-operand-save').click();await period.getByText('220',{exact:true}).waitFor();
  await page.evaluate(()=>window.__test.independent.show('py'));
  const field=panel(page).locator('[data-field="temperature_K"] input');await field.fill('310');
  await page.evaluate(()=>{const f=window.__test.independent;f.show('unknown');});
  await page.locator('[data-field="flag"] input').check();assert.equal(await page.locator('[data-field="nested.value"] input').inputValue(),'3');
  assert.equal(await panel(page).count(),0);
  const before=await page.evaluate(()=>window.__test.independent.requests.length);
  await page.evaluate(()=>window.__test.independent.show('md',{run:{tool_function:{package_id:'external-md',package_version:'a'.repeat(64),function_id:'gpumd.md'}}}));
  await page.locator('[data-field="steps"] input').waitFor();assert.equal(await panel(page).count(),0);
  assert.equal(await page.evaluate(()=>window.__test.independent.requests.length),before);
  await page.evaluate(()=>window.__test.independent.show('py'));assert.equal(await field.inputValue(),'310');
  for(const overrides of [{status:'queued'},{studio_workflow_binding:{schema_version:1,workflow_id:'old-graph',execution_id:'frozen',step_id:'old-step',snapshot_sha256:'b'.repeat(64)}}]){
   await page.evaluate(run=>window.__test.independent.show('md',{run}),overrides);
   await page.getByTestId('task-review').waitFor({state:'detached'});assert.equal(await page.getByTestId('native-operand-save').count(),0);
  }
  await noExecution(page);
 });
 await check('independent-science-offline-conflict-replacement-and-late-source',async page=>{
  await fixture(page);await page.evaluate(()=>window.__test.independent.show('first'));await row(page,'elements').getByText('H、O',{exact:true}).waitFor();
  const name=page.getByLabel('nep.in',{exact:true});await name.fill('/fixture/neighbour/nep.in');
  await panel(page).getByText(/原生来源与已绑定路径不一致/).waitFor();assert.equal(await panel(page).getByTestId('native-operand-save').count(),0);
  await page.evaluate(()=>window.__test.independent.show('second',{connected:false}));await panel(page).getByText(/原服务未连接/).waitFor();
  await page.evaluate(()=>{const f=window.__test.independent;f.mode='mismatch';f.show('second');});await panel(page).getByText(/原生来源已变化/).waitFor();
  await page.evaluate(()=>{window.__test.independent.mode='binary';});await panel(page).getByRole('button',{name:'重新读取输入快照'}).click();
  await panel(page).getByText(/原生来源不是可编辑文本/).waitFor();
  await page.evaluate(()=>{window.__test.independent.mode='defer';});await panel(page).getByRole('button',{name:'重新读取输入快照'}).click();
  await page.waitForFunction(()=>window.__test.independent.release.length===1);
  await page.evaluate(()=>{const f=window.__test.independent;f.scope='b'.repeat(64);f.mode='ready';f.show('first');});
  await row(page,'elements').getByText('H、O',{exact:true}).waitFor();
  await page.evaluate(()=>window.__test.independent.release.shift()());
  assert.match(await row(page,'elements').innerText(),/H、O/);
  assert.equal(await page.evaluate(()=>window.__test.independent.requests.some(row=>row.data.name!=='nep.in')),false);
  await noExecution(page);
 });
 await check('independent-science-jobs-graph-count-and-real-gaps',async page=>{
  await page.evaluate(async()=>{
   const Jobs=(await import('/frontend/features/runs/JobsPage.tsx')).default;
   const {setLanguage}=await import('/frontend/ui/i18n.ts');setLanguage('zh-CN');
   const unexpected=[];window.__test.independent={unexpected};
   window.studio.invoke=async(method,data)=>{unexpected.push({method,data});throw Error('Unexpected Jobs fixture IPC: '+method);};
   const graph={schema_version:1,inputs:['initial'],outputs:['done'],resources:[{id:'initial',label:'Initial',basis:'user',field:'input'},{id:'middle',label:'Middle'},{id:'done',label:'Done',basis:'user'}],steps:[
    {id:'prepare',label:'Prepare',tool:'gpumd.md',inputs:[{resource:'initial',port:'control'}],outputs:[{resource:'middle',port:'trajectory'}]},
    {id:'consume',label:'Consume',tool:'trajectory.density',inputs:[{resource:'middle',port:'trajectory'}],outputs:[{resource:'done',port:'density'}]},
   ]};
   const tasks=[{id:'complete',name:'Complete graph',roadmap:graph,parameters:{input:'/fixture/run.in'},review:{status:'not_run'}},
    {id:'incomplete',name:'Incomplete graph',roadmap:graph,parameters:{},review:{status:'ready'}},{id:'legacy',name:'Legacy task',review:{status:'not_run'}}];
   return window.renderWithProviders(window.React.createElement(Jobs,{tasks,local:[],cluster:[],observations:{local:{loaded:true},cluster:{loaded:true}},conversations:[],worker:true,busy:false,onRefresh(){},onOpen(){},onConversation(){}}));
  });
  const cards=page.locator('.planning-cards button');
  assert.match(await page.getByRole('button',{name:/^Complete graph 计算流程图 · 2 个调用 · 草稿$/u}).innerText(),/计算流程图.*2 个调用.*草稿/);
  assert.match(await page.getByRole('button',{name:/^Incomplete graph 计算流程图 · 2 个调用 · 1 处待补充或确认$/u}).innerText(),/1 处待补充或确认/);
  assert.match(await cards.filter({hasText:'Legacy task'}).innerText(),/待选择引擎.*待完善/);
  await noExecution(page);
 });
}
