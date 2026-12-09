// Exercise the built renderer, production main/preload and an isolated catalog of planning fixtures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {_electron as electron} from 'playwright';
import {Catalog} from '../backend/main/workspace/catalog.mjs';
import {TaskRecords} from '../backend/main/workspace/task-records.mjs';
import plan from '../tests/fixtures/workflow-roadmap.json' with {type:'json'};

const root=fileURLToPath(new URL('../',import.meta.url));
const runtime=path.join(root,'.studio');fs.mkdirSync(runtime,{recursive:true});
const out=fs.mkdtempSync(path.join(runtime,'workflow-roadmap-')),profile=path.join(out,'profile');
const catalog=new Catalog(path.join(profile,'studio')),records=new TaskRecords(catalog,()=>{});
function seed(name,roadmap,files=['model.xyz','run.in']){
 const task=records.create({provider:'deepseek',planningMode:true,workflowVersion:2,request:name});
 const thread='fixture-'+task.id;
 records.attach(task.id,'deepseek',thread);
 const fields=['structure_file','potential_file','control_file'].map(key=>({key,label:key,type:'file',required:true}));
 const steps=[{id:'sources',title:'输入文件',fields},
  {id:'observables',title:'采样条件',fields:[
   {key:'sampling.stride',label:'采样间隔',type:'integer',required:true,unit:'fs',display:{advanced:false,priority:90,reason:'The sampling cadence controls the main output.'}},
   {key:'sampling.seed',label:'采样种子',type:'integer',required:false,display:{advanced:true,priority:60,reason:'A repeatability setting normally kept unchanged.'}},
  ]},...Array.from({length:18},(_,i)=>({id:'form-'+i,title:'参数分组 '+(i+1),fields:[]}))];
 records.event({provider:'deepseek',method:'item/completed',params:{threadId:thread,item:{tool:'present_task',
  result:{id:task.id,kind:'task-parameters',name,steps,parameters:{engine:'gpumd.md',structure_file:'model.xyz',control_file:'run.in',potential_file:null,files,sampling:{stride:12,seed:4}},missing_fields:['potential_file'],...(roadmap?{roadmap}:{})}}}});
 return task.id;
}
const oldFiles=['基准计算/含有长名称的初始结构目录/第一组/model.xyz','重复计算/含有长名称的另一结构目录/第二组/model.xyz'];
const id=seed('分子动力学轨迹、热力学与结构分析',plan),old=seed('既有 MD 草稿',undefined,oldFiles);
const longPlan={schema_version:1,resources:Array.from({length:33},(_,i)=>({id:'r'+i,label:'产物 '+i,basis:'user'})),inputs:['r0'],outputs:['r32'],
 steps:Array.from({length:32},(_,i)=>({id:'s'+i,tool:'example.transform',label:'处理 '+(i+1),inputs:[{port:'source',resource:'r'+i}],outputs:[{port:'product',resource:'r'+(i+1)}]}))};
const longId=seed('32 次调用的接口示例',longPlan);
catalog.db.close();
const wrapper=path.join(out,'harness.mjs');
fs.writeFileSync(wrapper,`import {app} from 'electron';
app.setPath('userData',${JSON.stringify(profile)});
app.setPath('sessionData',${JSON.stringify(path.join(out,'session'))});
app.on('browser-window-created',(_event,win)=>{win.show=()=>{};win.showInactive=()=>{};win.webContents.setBackgroundThrottling(false);});
await import(${JSON.stringify(pathToFileURL(path.join(root,'desktop/main.mjs')).href)});`);
fs.mkdirSync(path.join(out,'session'));
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('STUDIO_')&&!['ELECTRON_RUN_AS_NODE','NODE_OPTIONS'].includes(key)));
const app=await electron.launch({args:[wrapper,'--disable-renderer-backgrounding','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows','--disable-features=CalculateNativeWinOcclusion'],env:{...env,STUDIO_PROFILE_DIR:profile}});
const checks=[];
function checked(message){checks.push(message);if(process.env.FLOW_CHECK_TRACE)console.log(message);}
if(process.env.FLOW_CHECK_TRACE)console.log('Native workflow evidence:',out);
try{
 const page=await app.firstWindow();page.setDefaultTimeout(13000);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')errors.push(message.text().slice(0,800));});
 const header=page.getByTestId('workflow-pinned-heading'),drawing=page.getByTestId('workflow-roadmap');
 const canvas=drawing.locator('.roadmap-canvas'),transform=()=>page.getByTestId('roadmap-transform').getAttribute('transform');
 const scroller=page.locator('.workspace-content');
 async function open(taskId){
  await page.locator('.workspace-shell').waitFor();
  await page.evaluate(key=>{localStorage.setItem('studio.conversation','deepseek:fixture-'+key);localStorage.setItem('studio.section','agent-task:'+key);},taskId);
  await page.reload();try{await header.waitFor();}catch(error){const state=await page.evaluate(()=>({route:localStorage.getItem('studio.section'),owner:localStorage.getItem('studio.conversation'),headings:[...document.querySelectorAll('h1,h2,[role="alert"]')].map(el=>el.textContent?.slice(0,90)).slice(0,10)}));throw Error('Original draft did not open: '+JSON.stringify({state,errors})+'; '+error.message);}
 }
 async function scrollTo(y){await scroller.evaluate((el,top)=>el.scrollTop=top,y);await page.evaluate(()=>new Promise(requestAnimationFrame));}
 async function capture(element,name){
  const {x,y,width,height}=await element.boundingBox();
  const png=await app.evaluate(async ({BrowserWindow},rect)=>{
   const window=BrowserWindow.getAllWindows()[0];
   return (await window.webContents.capturePage(rect,{stayHidden:true,stayAwake:true})).toPNG().toString('base64');
  },{x:Math.round(x),y:Math.round(y),width:Math.round(width),height:Math.round(height)});
  fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(png,'base64'));
 }
 async function assertVisibleBoundaries(){
  // ResizeObserver measures the actual SVG after the flex and pane size commit.
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const points=await canvas.evaluate(svg=>{
   const viewport=svg.getBoundingClientRect();
   return Array.from(svg.querySelectorAll('.roadmap-node:is(.input,.missing,.output)')).map(node=>{
    const box=node.getBoundingClientRect();
    const hit=document.elementFromPoint((box.left+box.right)/2,(box.top+box.bottom)/2);
    return {key:node.getAttribute('data-node-key'),fits:box.left>=viewport.left&&box.right<=viewport.right&&box.top>=viewport.top&&box.bottom<=viewport.bottom,hittable:node.contains(hit)};
   });
  });
  assert(points.length>0&&points.every(node=>node.fits&&node.hittable),JSON.stringify(points));
 }
 await open(id);
 await assertVisibleBoundaries();
 assert.equal(await drawing.locator('.roadmap-node.step').count(),4);
 assert.equal(await drawing.locator('.roadmap-edge').count(),10);
 assert.equal(await drawing.locator('.roadmap-runtime').count(),2);
 assert.equal(await page.getByText('CONVERSATION WORKFLOW',{exact:false}).count(),0);
 assert.equal(await page.getByText('在对话中持续调整，或展开步骤直接填写参数与文件。').count(),0);
 const hint=drawing.getByRole('tooltip'),node=key=>drawing.locator('[data-node-key="'+key+'"]');
 const names=[
  [node('input:structure'),'结构',plan.resources[0].label],
  [node('step:md'),'MD 采样',plan.steps[2].label],
  [node('output:thermo'),'热力学',plan.resources[4].label],
  [drawing.locator('.roadmap-runtime[data-side="top"]'),'NEP',plan.steps[2].runtime_labels.top.label],
  [drawing.locator('.roadmap-handoff').filter({hasText:'位移序列'}),'位移序列',plan.resources[5].label],
 ];
 for(const [item,short,full] of names){
  assert.equal(await item.locator('text:not(.roadmap-tool-status)').textContent(),short);
  await item.hover();await hint.waitFor();assert.equal(await hint.textContent(),full);
  await header.locator('h1').hover();await hint.waitFor({state:'hidden'});
  await item.focus();await hint.waitFor();assert.equal(await hint.textContent(),full);
 }
 assert.equal(await drawing.locator('.roadmap-port text').count(),0);
 assert.equal(await drawing.locator('.roadmap-canvas text').allTextContents().then(names=>names.some(n=>n.includes('…'))),false);
 assert.equal(await drawing.locator('.roadmap-handoff').count(),2);
 await header.locator('h1').click();await node('output:thermo').hover();await hint.waitFor();
 await capture(drawing,'hover');
 await header.locator('h1').click();await hint.waitFor({state:'hidden'});
 checked('input, tool, output, in-process module and handoff show the short label and reveal the exact full name on hover and keyboard focus');
 await capture(header,'expanded');checked('four invocations, branching and joining artifact edges, internal runtime ports');
 await capture(scroller,'parameter-panel');
 const moduleCard=page.locator('.visual-flow-step').filter({has:page.getByRole('button',{name:/采样条件/})});
 const cardToggle=moduleCard.locator('.visual-step-heading');
 assert.equal(await cardToggle.getAttribute('aria-expanded'),'false');
 const summary=moduleCard.getByTestId('module-field-preview');
 assert.match(await summary.innerText(),/采样间隔/);assert.match(await summary.innerText(),/12\s*fs/);
 assert.doesNotMatch(await summary.innerText(),/采样种子/);await cardToggle.click();
 const primary=moduleCard.locator('[data-field="sampling.stride"] input');await primary.fill('15');await primary.press('Tab');
 const secondary=moduleCard.locator('.advanced-field-group');assert.equal(await secondary.getAttribute('open'),null);
 await secondary.locator(':scope > summary').click();const seedInput=secondary.locator('[data-field="sampling.seed"] input');
 await seedInput.fill('9');await seedInput.press('Tab');
 await page.waitForFunction(async id=>{const t=await window.studio.invoke('task.read',{id});return t.parameters.sampling.stride===15&&t.parameters.sampling.seed===9;},id);
 const afterEdit=await page.evaluate(id=>window.studio.invoke('task.read',{id}),id);
 assert.equal(afterEdit.parameters.potential_file,null);assert.deepEqual(afterEdit.artifacts,[]);
 await cardToggle.click();await scrollTo(0);checked('declared primary/secondary parameter edits persist through real main/preload without executing a task');
 const execution=page.getByTestId('roadmap-execution');
 await execution.locator(':scope > summary').click();
 assert(await execution.getByRole('button',{name:'核对执行快照'}).isDisabled());
 assert(await execution.getByText('请先保存所选计算资源。').isVisible());
 assert.equal(await execution.getByLabel('执行回执').count(),0);
 await execution.locator(':scope > summary').click();await scrollTo(0);checked('execution panel opens and exposes missing deployment without submitting or claiming a receipt');
 const panelBox=await scroller.boundingBox(),graphBox=await drawing.boundingBox();
 assert(graphBox.width>=panelBox.width*.90,`graph width ${graphBox.width}/${panelBox.width}`);
 assert(graphBox.height>=panelBox.height*.60-2,`initial graph height ${graphBox.height}/${panelBox.height}`);
 const divider=header.getByRole('separator',{name:'调整流程图高度',exact:true}),handle=await divider.boundingBox(),initialHeight=graphBox.height;
 await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down();
 await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2-72,{steps:7});await page.mouse.up();
 const dragged=(await drawing.boundingBox()).height;assert(dragged<initialHeight-30,`resize ${initialHeight} -> ${dragged}`);
 await divider.focus();await divider.press('ArrowDown');
 const adjustedHeight=(await drawing.boundingBox()).height;assert(adjustedHeight>dragged,'keyboard can grow the same panel');
 await divider.press('Home');assert.equal(await divider.getAttribute('aria-valuenow'),await divider.getAttribute('aria-valuemin'));
 const minimum=Number(await divider.getAttribute('aria-valuenow'));
 await divider.press('Shift+ArrowDown');assert.equal(Number(await divider.getAttribute('aria-valuenow')),minimum+1);
 await divider.press('End');assert.equal(await divider.getAttribute('aria-valuenow'),await divider.getAttribute('aria-valuemax'));
 await divider.dblclick();assert.equal((await drawing.boundingBox()).height,initialHeight);
 const pinnedY=(await header.boundingBox()).y;
 await scrollTo(150);assert((await scroller.evaluate(el=>el.scrollTop))>75);
 assert(Math.abs((await header.boundingBox()).y-pinnedY)<2,'expanded header remains pinned while the flow pane scrolls');
 checked('wide graph starts at least 60% tall, mouse drag and keyboard resize it, and the remaining panel can scroll');
 const box=await canvas.boundingBox(),cx=box.x+15,cy=box.y+box.height*.7;
 await header.locator('h1').click();const inactive=await transform(),initialScroll=await scroller.evaluate(el=>el.scrollTop);
 await page.mouse.move(cx,cy);await page.mouse.wheel(0,95);await page.waitForFunction(top=>document.querySelector('.workspace-content').scrollTop>top,initialScroll);
 assert.equal(await transform(),inactive);
 await page.mouse.click(cx,cy);await page.mouse.move(cx,cy);const before=await transform();
 const scrollBefore=await scroller.evaluate(el=>el.scrollTop);
 await page.mouse.wheel(0,-160);await page.waitForFunction(v=>document.querySelector('[data-testid="roadmap-transform"]').getAttribute('transform')!==v,before);
 assert.equal(await scroller.evaluate(el=>el.scrollTop),scrollBefore);
 const zoomed=await transform();await page.mouse.down();await page.mouse.move(cx+42,cy+16,{steps:4});await page.mouse.up();
 assert.notEqual(await transform(),zoomed);
 await page.getByRole('button',{name:'适应全图',exact:true}).click();assert.equal(await transform(),before);
 checked('pointer-centred wheel zoom, drag pan, fit and independent panel scroll');
 await scrollTo(0);
 await drawing.locator('[data-node-key="output:report"]').press('Enter');
 assert.match(await drawing.locator('.roadmap-node-detail').innerText(),/所需初始输入/);
 await page.getByRole('button',{name:'关闭节点详情'}).click();
 await node('output:thermo').click();
 assert.match(await drawing.locator('.roadmap-node-detail').innerText(),/采样间隔 0\.1 ps/);
 await page.getByRole('button',{name:'在对话中确认'}).click();
 await page.waitForFunction(owner=>localStorage.getItem('studio.conversation')===owner,'deepseek:fixture-'+id);
 await page.waitForFunction(()=>[...document.querySelectorAll('.composer textarea')].some(input=>input.value.includes('output:thermo')&&input.value.includes('采样间隔 0.1 ps')));
 assert.equal((await page.evaluate(taskId=>window.studio.invoke('task.read',{id:taskId}),id)).roadmap.resources.find(item=>item.id==='thermo').basis,'inferred');
 checked('inferred goal opens an editable confirmation in its own chat and stays pending before sending');
 await drawing.locator('[data-node-key="input:model"]').press('Enter');
 await page.getByRole('button',{name:'定位参数'}).click();
 await page.waitForFunction(()=>document.activeElement?.closest('[data-field]')?.getAttribute('data-field')==='potential_file');
 checked('requested product traces to initial inputs and a missing input focuses its editable form');
 await page.getByRole('button',{name:'收起计算流程图'}).click();
 assert.equal(await drawing.getAttribute('data-roadmap-size'),'compact');
 assert.equal(await drawing.locator('.roadmap-node.step').count(),4);
 assert.equal(await divider.count(),0);
 await assertVisibleBoundaries();
 const reduced=await drawing.boundingBox(),compactCanvas=await canvas.boundingBox();
 assert(compactCanvas.height>=140&&reduced.height<initialHeight-60,`compact view heights: canvas=${compactCanvas.height}, section=${reduced.height}, expanded=${initialHeight}`);
 assert(reduced.width>=panelBox.width*.9,'compact view keeps the width of the flow pane');
 const compactFit=await transform();
 await drawing.getByRole('button',{name:'放大流程图',exact:true}).press('Enter');assert.notEqual(await transform(),compactFit);
 await drawing.getByRole('button',{name:'适应全图',exact:true}).click();await assertVisibleBoundaries();
 const reportNode=node('output:report');await reportNode.press('Space');
 const compactDetail=drawing.locator('.roadmap-node-detail');await compactDetail.waitFor();
 assert.equal(await reportNode.getAttribute('aria-expanded'),'true');
 assert.equal(await reportNode.getAttribute('aria-controls'),await compactDetail.getAttribute('id'));
 await drawing.getByRole('button',{name:'关闭节点详情'}).click();
 assert(await reportNode.evaluate(el=>document.activeElement===el));
 await reportNode.dispatchEvent('click',{detail:0});await compactDetail.waitFor();
 await drawing.getByRole('button',{name:'关闭节点详情'}).click();
 await capture(header,'collapsed');
 await page.getByRole('button',{name:'展开计算流程图'}).press('Enter');
 assert((await drawing.boundingBox()).height>reduced.height);checked('compact graph keeps every node and full-width interaction; keyboard restores the large view');
 await node('step:md').press('Enter');
 await drawing.getByRole('button',{name:'编辑步骤依赖与组件'}).click();
 const editor=drawing.getByRole('form',{name:'编辑步骤依赖与组件'});
 const cycle=editor.getByRole('checkbox',{name:plan.steps.find(step=>step.id==='rdf').label,exact:true});
 await cycle.check();await editor.getByRole('button',{name:'保存步骤'}).click();
 assert.match(await editor.getByRole('alert').innerText(),/Cyclic roadmap/);
 await cycle.uncheck();
 await editor.getByRole('button',{name:'移除',exact:true}).last().click();
 await editor.getByRole('textbox',{name:'组件标识'}).first().fill('nep');
 await editor.getByRole('button',{name:'保存步骤'}).click();
 await editor.waitFor({state:'hidden'});
 await drawing.locator('[data-component-role="potential"]').waitFor();
 const loaded=await page.evaluate(taskId=>window.studio.invoke('task.read',{id:taskId}),id);
 assert.equal(loaded.roadmap.steps.find(step=>step.id==='md').components[0].id,'nep');
 assert.equal(loaded.roadmap.steps.find(step=>step.id==='md').runtime,undefined);
 const rdfStep=plan.steps.find(step=>step.id==='rdf'),msdStep=plan.steps.find(step=>step.id==='msd');
 await node('step:rdf').press('Enter');
 await drawing.getByRole('button',{name:'编辑步骤依赖与组件'}).click();
 await editor.getByRole('checkbox',{name:msdStep.label,exact:true}).check();
 await editor.getByRole('button',{name:'保存步骤'}).click();
 await editor.waitFor({state:'hidden'});
 const order=drawing.locator('[data-edge-kind="order"]');await order.waitFor({state:'attached'});
 assert.match(await order.getAttribute('data-full-name'),new RegExp(rdfStep.label));
 assert(await order.evaluate(path=>path.getTotalLength()>0&&getComputedStyle(path).strokeDasharray!=='none'));
 await page.getByRole('button',{name:'关闭节点详情'}).click();
 await capture(drawing,'edited');
 checked('step editor rejects a data-and-order cycle, converts an explicitly edited legacy component, and persists an order-only edge through native IPC');
 async function resize(width,height){
  await app.evaluate(({BrowserWindow},[w,h])=>{const win=BrowserWindow.getAllWindows()[0];win.setMinimumSize(640,480);win.setContentSize(w,h);},[width,height]);
  await page.waitForFunction(w=>Math.abs(innerWidth-w)<=1,width);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 }
 await resize(1366,768);await scrollTo(0);
 await assertVisibleBoundaries();await capture(drawing,'laptop');
 await resize(1024,768);
 await page.evaluate(()=>{
  document.documentElement.dataset.theme='light';
  document.documentElement.style.setProperty('--ui-scale',String(24/13));
  document.documentElement.style.setProperty('--ui-min-font','18px');
  window.dispatchEvent(new Event('studio:appearance'));
 });
 const narrow=await canvas.boundingBox();assert(narrow.width>120&&narrow.height>70);
 await assertVisibleBoundaries();
 // Resizing text may rewrap the toolbar. Fit after the live viewport settles,
 // not against a transform read during an earlier ResizeObserver callback.
 const fitNarrow=page.getByRole('button',{name:'适应全图',exact:true});await fitNarrow.click();
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const fitted=await transform();
 const zoomIn=page.getByRole('button',{name:'放大流程图',exact:true});
 await zoomIn.focus();await page.keyboard.press('Enter');assert.notEqual(await transform(),fitted);
 await page.getByRole('button',{name:'适应全图',exact:true}).click();assert.equal(await transform(),fitted);
 await node('output:thermo').focus();await hint.waitFor();
 const bubble=await hint.boundingBox();assert(bubble.x>=narrow.x&&bubble.x+bubble.width<=narrow.x+narrow.width+1);
 await node('output:thermo').press('Enter');const detail=drawing.locator('.roadmap-node-detail');await detail.waitFor();
 assert.match(await detail.innerText(),/采样间隔 0\.1 ps/);
 assert(await detail.evaluate(node=>parseFloat(getComputedStyle(node).fontSize)>=18));
 await page.getByRole('button',{name:'关闭节点详情'}).click();
 await page.getByRole('button',{name:'适应全图',exact:true}).click();
 await capture(drawing,'narrow-light');
 checked('visible and hittable endpoints at launch, 1366 and 1024 pixels; large text, light theme, keyboard zoom and readable node details');
 // Chromium zoom changes the renderer's CSS-pixel viewport inside the same native window.
 async function setZoom(factor){
  const width=await app.evaluate(({BrowserWindow},zoom)=>{
   const win=BrowserWindow.getAllWindows()[0];win.webContents.setZoomFactor(zoom);return win.getContentSize()[0];
  },factor);
  await page.waitForFunction(w=>Math.abs(innerWidth-w)<=2,width/factor);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 }
 await resize(800,500);await setZoom(1.25);
 const showWorkflow=page.getByTestId('show-workspace');
 if(!await drawing.isVisible()&&await showWorkflow.isVisible())await showWorkflow.click();
 await canvas.waitFor();await scrollTo(0);
 const short=await canvas.boundingBox(),pane=await scroller.boundingBox();
 assert(short.width>=pane.width*.9&&short.height>=48);
 await node('output:report').focus();await hint.waitFor();assert.equal(await hint.textContent(),plan.resources.find(item=>item.id==='report').label);
 await node('output:report').press('Enter');await drawing.locator('.roadmap-node-detail').waitFor();
 await drawing.getByRole('button',{name:'关闭节点详情',exact:true}).click();
 await drawing.getByRole('button',{name:'适应全图',exact:true}).click();
 await assertVisibleBoundaries();
 await setZoom(1);await resize(1024,768);
 checked('short native window with 125% renderer zoom preserves width, keyboard node reach and fit');
 await open(old);
 assert.equal(await drawing.locator('.roadmap-node.step').count(),1);
 assert.equal(await drawing.locator('.roadmap-node.output').count(),0);
 for(const [i,full] of oldFiles.entries()){
  const input=node('input:file-'+i);
  assert.equal(await input.locator('text').textContent(),'model.xyz · '+(i+1));
  await input.hover();await hint.waitFor();assert.equal(await hint.textContent(),full);
 }
 await drawing.getByRole('button',{name:/待明确/}).click();assert.match(await drawing.locator('.roadmap-findings').innerText(),/待定义目标产物/);
 checked('legacy files preserve both full paths on hover, distinguish matching basenames and preserve unknown outputs');
 await open(longId);assert.equal(await drawing.locator('.roadmap-node.step').count(),32);
 const rows=await drawing.locator('.roadmap-node.step').evaluateAll(nodes=>nodes.map(el=>el.getAttribute('data-node-row')));
 assert(new Set(rows).size>=3,'the chain uses more than one band');
 const firstBox=await node('step:s0').locator('.node-label').boundingBox();
 assert(firstBox.height>=12);
 await node('output:r32').focus();await hint.waitFor();assert.equal(await hint.textContent(),'产物 32');
 await drawing.getByRole('button',{name:'适应全图',exact:true}).click();
 await assertVisibleBoundaries();
 checked('32-invocation chain opens at readable size, keyboard reaches its last output and Fit shows both boundaries');
 assert.deepEqual(errors,[]);
 fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify({status:'passed',checks,scope:'Offline planning fixtures, real Electron pointer/keyboard input; no model or calculation.'},null,2));
 console.log(JSON.stringify({out,checks}));
}catch(error){console.error('Native workflow check failed after:',checks.at(-1),'in',out,error);throw error;}finally{await app.close();}
