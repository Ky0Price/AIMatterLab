import assert from 'node:assert/strict';
import {exerciseFault} from './fault-condition.mjs';
import {pygasAuditCatalog,pygasAuditGraph} from '../frontend-pygas-connection-cases.mjs';

const taskId='audit-composition';
const graphPath='/fixture/owned/workflow.json';
const tasks=page=>page.evaluate(()=>window.workComposition.calls);
const waiting=(page,method)=>page.waitForFunction(method=>window.workComposition.gates[method]?.length===1,method);
const release=(page,method,{fail=false,revision=1,result}={})=>page.evaluate(({method,fail,revision,result})=>{
 const fixture=window.workComposition,gate=fixture.gates[method].shift();
 if(fail)gate.reject(Error('Audit composition source temporarily unavailable'));
 else gate.resolve(result??fixture.response(revision,gate.request));
},{method,fail,revision,result});
const composer=page=>page.getByTestId('task-pygas-composer');
const loading=page=>composer(page).getByTestId('loading-feedback');
const composed=page=>composer(page).getByTestId('pygas-composer');
const textButton=(page,name)=>composer(page).getByRole('button',{name,exact:true});
const failure=page=>composer(page).getByText('暂时无法核对组合图',{exact:true});
async function fixture(page,worker=true){
 await page.evaluate(({taskId,graphPath,catalog,graph,worker})=>{
  const fallback=window.studio.invoke;
  const audit=window.workComposition={calls:[],states:[],gates:{},saved:0};
  audit.response=(revision,request)=>{
   const hash=String(revision).repeat(64),composition={id:'audit-pair',graphPath,sourcePath:'/fixture/owned/build_bias.py',status:request.graph?'blocked':'rendered',graph_sha256:hash,source_sha256:'e'.repeat(64),expected:{journal_sha256:'f'.repeat(64),files:{'workflow.json':hash}}};
   return {taskId,composition,catalog,graph:request.graph||graph,assets:[],render_blocked:!!request.graph,reasons:request.graph?['Audit saved but generation is blocked on this source']:[]};
  };
  window.studio.invoke=(method,request)=>{
   if(!method.startsWith('task.pygas.'))return fallback(method,request);
   audit.calls.push({method,request});
   return new Promise((resolve,reject)=>(audit.gates[method]??=[]).push({resolve,reject,request}));
  };
  audit.mount=async(worker,revision=1,newView=false)=>{
   const {default:Panel}=await import('/frontend/features/pygas/PygasTaskComposer.tsx');
   const props={key:newView?'remounted-composition':'audit-composition',task:{id:taskId,parameterRevision:revision,composition:audit.response(revision,{}).composition},worker,onSaved:()=>audit.saved++,onError:e=>{audit.error=e.message;},onDiscussion(){},onStateChange:state=>audit.states.push(state)};
   window.renderWithProviders(React.createElement(Panel,props));
  };
  return audit.mount(worker);
 },{taskId,graphPath,catalog:pygasAuditCatalog,graph:pygasAuditGraph,worker});
}
async function readInitial(page){
 await waiting(page,'task.pygas.read');await release(page,'task.pygas.read');await composed(page).waitFor();
}
async function ports(page){
 const node=composed(page).locator('.pg-node').filter({has:page.locator('.pg-node-toggle code').filter({hasText:/^collect$/})});
 const toggle=node.locator('.pg-node-toggle');
 if(await toggle.getAttribute('aria-expanded')==='false')await toggle.press('Enter');
 if(!await node.locator('.pg-connections').evaluate(el=>el.open))await node.locator('.pg-connections>summary').press('Enter');
 return node.locator('[data-param="collect.value"]').getByTestId('pygas-port-edge');
}
async function reorder(page,rows){
 await rows.first().getByRole('button',{name:'Move down collect 0',exact:true}).press('Enter');
 await page.getByTestId('pygas-ordering-review').getByText(/1 → 0 → 2/).waitFor();
 assert.match(await rows.first().innerText(),/second\.value/);
}

export async function workCompositionFaults({check}){
 await check('fault-work-pygas-offline-edit-and-explicit-recovery',async page=>{
  await fixture(page);await readInitial(page);
  await exerciseFault(page,'c-3a5c42c553885a26d6',async()=>{
   await page.evaluate(()=>window.workComposition.mount(true,2));await waiting(page,'task.pygas.read');await loading(page).waitFor();
  },'当前流程已保存参数身份发生变化；真实组合图入口读取新一轮原服务回执。');
  await release(page,'task.pygas.read',{revision:2});await loading(page).waitFor({state:'detached'});
  let rows=await ports(page);
  await exerciseFault(page,'c-d95c139fc49b0f54a4',async()=>{
   await page.evaluate(()=>window.workComposition.mount(false,2));await page.getByTestId('composition-offline').waitFor();await composed(page).waitFor();
   assert.equal(await page.getByTestId('save-pygas-composition').isDisabled(),true);
  },'原作业服务断开时保留已加载的同一图，禁用远端保存。');
  await exerciseFault(page,'c-701bf455c9a0e58895',async()=>{
   await reorder(page,rows);await textButton(page,'放弃本地修改并重新载入').waitFor();
   assert.equal(await page.getByTestId('save-pygas-composition').isDisabled(),true);
  },'离线在既有图中正常用键盘移动连线，产生本地草稿，无写请求。');
  await exerciseFault(page,'c-6c5171ecf97fcc5d08',async()=>{
   await page.evaluate(()=>window.workComposition.mount(true,2));await waiting(page,'task.pygas.read');
   await loading(page).waitFor();
  },'同一原服务恢复，重新读取其保存身份后才能保存。');
  await release(page,'task.pygas.read',{revision:2});await loading(page).waitFor({state:'detached'});
  await page.evaluate(()=>window.workComposition.mount(true,2,true));await waiting(page,'task.pygas.read');await loading(page).waitFor();
  await exerciseFault(page,'c-49a08110476e631ed9',async()=>{
   await release(page,'task.pygas.read',{revision:2});await composed(page).waitFor();
   rows=await ports(page);assert.match(await rows.first().innerText(),/second\.value/);await textButton(page,'放弃本地修改并重新载入').waitFor();
  },'重开原图，只在读到相同实际基线后复用本机草稿。');
  assert.deepEqual((await tasks(page)).map(c=>c.method),Array(4).fill('task.pygas.read'));
  assert((await tasks(page)).every(c=>c.request.taskId===taskId&&c.request.path===graphPath));
 });

 await check('fault-work-pygas-conflict-reread-and-explicit-discard',async page=>{
  await fixture(page);await readInitial(page);
  await exerciseFault(page,'c-889c825afbe0a6b618',async()=>{
   await textButton(page,'重新载入实际组合图').press('Enter');await waiting(page,'task.pygas.read');
   await release(page,'task.pygas.read');await loading(page).waitFor({state:'detached'});await composed(page).waitFor();
  },'在线且空闲时，通过正常入口重新读原组合图，不自动保存。');
  const rows=await ports(page);
  await reorder(page,rows);await page.evaluate(()=>window.workComposition.mount(true,2));await waiting(page,'task.pygas.read');
  await exerciseFault(page,'c-8be5bb12792bbeba5a',async()=>{
   await release(page,'task.pygas.read',{revision:2});await failure(page).waitFor();
   assert.match(await rows.first().innerText(),/second\.value/);assert.equal(await page.getByTestId('save-pygas-composition').isDisabled(),true);
  },'同一真实来源上的基线散列变化，保留本地顺序但暂停保存等待核对。');
  await exerciseFault(page,'c-e3a536e2e4934bc3f5',async()=>{
   await textButton(page,'重新读取').press('Enter');await waiting(page,'task.pygas.read');await loading(page).waitFor();
  },'冲突状态仍提供只读查询原服务的实际组合图。');
  await release(page,'task.pygas.read',{revision:2});await failure(page).waitFor();
  await exerciseFault(page,'c-618fe3c30f53d41a0d',async()=>{
   await textButton(page,'放弃本地修改并重新载入').press('Enter');await waiting(page,'task.pygas.read');await loading(page).waitFor();
  },'仅用户明确放弃后从原版本重新载入；不会调用保存接口。');
  await release(page,'task.pygas.read',{revision:2});await failure(page).waitFor({state:'detached'});
  assert.match(await (await ports(page)).first().innerText(),/first\.value/);
  assert.deepEqual((await tasks(page)).map(c=>c.method),Array(5).fill('task.pygas.read'));
 });

 await check('fault-work-pygas-order-save-and-blocked-generation',async page=>{
  await fixture(page);await readInitial(page);
  const rows=await ports(page);
  await exerciseFault(page,'c-25b048bc5715ff6a3a',()=>reorder(page,rows),
   '键盘移动同一 Collect 端口的真实 CV 连接；实际顺序与关联 Bias 参数的置换同时显示。');
  await exerciseFault(page,'c-a3b3d0b691d8f35a69',async()=>{
   await page.getByTestId('save-pygas-composition').press('Enter');await waiting(page,'task.pygas.save');await loading(page).waitFor();
  },'有实际本机草稿、来源可写时，用户明确保存才发送写请求。');
  await exerciseFault(page,'c-f7071916989da43cbe',async()=>{
   await release(page,'task.pygas.save',{revision:2});
   await composer(page).getByText('Audit saved but generation is blocked on this source',{exact:true}).waitFor();
   await textButton(page,'按当前组合图重新生成源码').waitFor();
   assert.equal(await page.evaluate(()=>window.workComposition.states.at(-1).renderBlocked),true);
  },'后端已保存草稿，但返回生成受限；没有自动规范化、构建或执行。');
  const sequence=await tasks(page);assert.deepEqual(sequence.map(c=>c.method),['task.pygas.read','task.pygas.save']);
  const saved=sequence[1].request;assert.equal(saved.taskId,taskId);assert.equal(saved.path,graphPath);assert.equal(saved.expected.files['workflow.json'],'1'.repeat(64));
  assert.deepEqual(saved.graph.nodes.find(node=>node.id==='bias').params,{sigma:[2,1,3],scale:[0,1,1]});
 });

 await check('fault-work-private-cv-read-edit-save-and-explicit-sharing',async page=>{
  await page.evaluate(async()=>{
   const {privateCv}=await import('/tests/fixtures/frontend-workflow-experience.mjs');
   const Component=(await import('/frontend/features/custom-cv/CustomCvTaskController.tsx')).default;
   const initial=privateCv('audit-cv','private-first'),next=privateCv('audit-cv','private-second');
   next.entry.name='Second existing definition';next.entry.spec.formula='PRIVATE FORMULA SECOND';next.entries[0].name=next.entry.name;
   initial.entries=next.entries=[...initial.entries,...next.entries];
   const records={'private-first':initial,'private-second':next};
   const audit=window.workComposition={calls:[],gates:{},oneFailure:true,changes:0};
   const invoke=async(method,request)=>{
    audit.calls.push({method,request});const data=records[request.id];
    if(method==='customCv.read'){
     if(audit.oneFailure){audit.oneFailure=false;throw Error('Original private library unavailable');}
     return structuredClone(data);
    }
    if(method==='customCv.saveSpec'){
     data.entry={...data.entry,spec:request.spec,parameterValues:request.parameterValues,expected:{...data.entry.expected,revision:'new-audit-save'}};
     return structuredClone(data);
    }
    if(method==='customCv.sharing'){
     data.entry={...data.entry,sharing:{...data.entry.sharing,[request.provider]:request.enabled}};
     return structuredClone(data);
    }
    throw Error('Unexpected private mutation '+method);
   };
   audit.mount=workerReady=>window.renderWithProviders(React.createElement(Component,{workerReady,taskId:'audit-cv',entryId:'private-first',provider:'codex',invoke,onDiscussion:()=>{throw Error('No provider request expected');},onChanged:()=>audit.changes++}));
   audit.mount(false);
  });
  await page.locator('.custom-cv-waiting-worker').waitFor();
  await exerciseFault(page,'c-f06a05e929cd9cef16',async()=>{
   await page.evaluate(()=>window.workComposition.mount(true));await page.getByText('私有 CV 记录暂不可用',{exact:true}).waitFor();
  },'原服务恢复，读取当前流程及现有私有条目；隔离读响应暂失败。');
  const panel=page.getByTestId('custom-cv-workbench');
  await exerciseFault(page,'c-08ae3fa1e7f4e37db0',async()=>{
   await page.getByRole('button',{name:'重试',exact:true}).press('Enter');await panel.waitFor();
  },'在原任务和同一提供商的现有记录上显式重读，未保存或共享。');
  const select=panel.getByLabel('custom.library',{exact:true});
  await exerciseFault(page,'c-7331e439c7c35977af',async()=>{
   await select.selectOption('private-second');await panel.getByRole('heading',{name:'Second existing definition',exact:true}).waitFor();
  },'没有待保存改动、无冲突且空闲，选择同一工作流已有私有条目。');
  const primary=panel.getByTestId('custom-primary');
  await exerciseFault(page,'c-a562c6fc56a9ab5888',async()=>{
   await panel.getByRole('button',{name:'刷新实际记录',exact:true}).press('Enter');
   await primary.getByText('确认数学定义并生成实现',{exact:true}).waitFor();
   assert.match(await panel.getByTestId('custom-formula').innerText(),/PRIVATE FORMULA SECOND/);
   assert.equal(await panel.locator('.ccv-steps [aria-current="step"]').count(),1);
  },'读回现有而尚未确认的定义时保留数学阶段，不生成源码。');
  await exerciseFault(page,'c-ac498210f24aa22b98',async()=>{
   await panel.getByRole('button',{name:'调整数学定义',exact:true}).press('Enter');
   await panel.getByLabel('custom.formula',{exact:true}).fill('AUDIT CORRECTED FORMULA');
   await panel.getByLabel('custom.parameter.epsilon',{exact:true}).fill('0.2');
   await primary.getByText('保存定义与参数',{exact:true}).waitFor();
  },'当前私有定义无冲突。公式和参数均由实际输入产生，但尚未保存或生成。');
  await exerciseFault(page,'c-802ccabe8dbbca22ae',async()=>{
   await primary.press('Enter');await primary.getByText('确认数学定义并生成实现',{exact:true}).waitFor();
   assert.equal(await panel.getByTestId('custom-formula').innerText(),'AUDIT CORRECTED FORMULA');
  },'关键定义完整，仅保存当前条目的字段，仍处于待人工确认数学定义。');
  await panel.locator('.ccv-sharing>summary').press('Enter');
  const sharing=panel.getByLabel('custom.share',{exact:true});
  await exerciseFault(page,'c-4d81de7c5ce84a9bd5',async()=>{
   await sharing.check();await sharing.and(page.locator(':checked')).waitFor();
  },'清楚限定当前服务商的授权范围；没有发给模型或从另一个条目继承。');
  const calls=await tasks(page);assert.deepEqual(calls.map(c=>c.method),['customCv.read','customCv.read','customCv.read','customCv.read','customCv.saveSpec','customCv.sharing']);
  assert(calls.every(c=>c.request.provider==='codex'&&c.request.taskId==='audit-cv'));
  assert.deepEqual(calls.slice(2).map(c=>c.request.id),Array(4).fill('private-second'));
  assert.equal(calls[4].request.parameterValues.epsilon,0.2);assert.equal(calls[5].request.enabled,true);
 });
}
