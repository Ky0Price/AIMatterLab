// Exercise the built renderer, production main/preload and an isolated catalog of planning fixtures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {_electron as electron} from 'playwright';
import {Catalog} from '../backend/main/workspace/catalog.mjs';
import {TaskRecords} from '../backend/main/workspace/task-records.mjs';
import plan from '../tests/fixtures/workflow-roadmap.json' with {type:'json'};
import checkpointPlan,{checkpointFixtureName} from '../tests/fixtures/checkpoint-roadmap.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const runtime=path.join(root,'.studio');fs.mkdirSync(runtime,{recursive:true});
const checkpointMode=process.argv.find(arg=>arg.startsWith('--checkpoint='))?.split('=')[1];
assert(!checkpointMode||['before','after'].includes(checkpointMode),'Use --checkpoint=before or --checkpoint=after');
const evidence=path.join(runtime,'compact-roadmap-evidence');
const baselineName=process.argv.find(arg=>arg.startsWith('--baseline='))?.split('=')[1];
assert(!baselineName||(checkpointMode==='after'&&/^before-[A-Za-z0-9]+$/.test(baselineName)),'Compare using --checkpoint=after --baseline=before-<id>');
const baseline=baselineName?JSON.parse(fs.readFileSync(path.join(evidence,baselineName,'receipt.json'),'utf8')):null;
if(checkpointMode)fs.mkdirSync(evidence,{recursive:true});
const out=fs.mkdtempSync(path.join(checkpointMode?evidence:runtime,checkpointMode?checkpointMode+'-':'workflow-roadmap-')),profile=path.join(out,'profile');
const catalog=new Catalog(path.join(profile,'studio')),records=new TaskRecords(catalog,()=>{});
function seed(name,roadmap,files=['model.xyz','run.in']){
 // Seed the same owned conversation/turn that the existing renderer route selects.
 const provider='deepseek',task=records.create({provider,planningMode:true,workflowVersion:2,request:name});
 const threadId='fixture-'+task.id;
 records.remember({provider,threadId,name,planningMode:true});
 const turn=records.prepareTurnState(provider,{threadId,studioTaskId:task.id,planningMode:true,input:[{type:'text',text:name}]});
 assert.equal(turn.interaction.workflow?.id,task.id);
 assert.equal(turn.interaction.planningMode,true);
 assert.equal(turn.interaction.reviewMode,false);
 const fields=['structure_file','potential_file','control_file'].map(key=>({key,label:key,type:'file',required:true}));
 const steps=[{id:'sources',title:'输入文件',fields},
  {id:'observables',title:'采样条件',fields:[
   {key:'sampling.stride',label:'采样间隔',type:'integer',required:true,unit:'fs',display:{advanced:false,priority:90,reason:'The sampling cadence controls the main output.'}},
   {key:'sampling.seed',label:'采样种子',type:'integer',required:false,display:{advanced:true,priority:60,reason:'A repeatability setting normally kept unchanged.'}},
  ]},...Array.from({length:18},(_,i)=>({id:'form-'+i,title:'参数分组 '+(i+1),fields:[]}))];
 const parameters={engine:'gpumd.md',structure_file:'model.xyz',control_file:'run.in',potential_file:null,files,sampling:{stride:12,seed:4}};
 records.presentDraft(provider,threadId,{task_id:task.id,name,steps,parameters,missing_fields:['potential_file'],...(roadmap?{roadmap}:{})});
 records.event({provider,method:'turn/completed',params:{threadId,turn:{status:'completed'}}});
 // Check the persisted draft before Electron starts, not a renderer timeout.
 const saved=catalog.get('agent-task',task.id),owner=catalog.get('conversation',provider+':'+threadId);
 assert(saved&&owner,'The native fixture must persist both the draft and its owning conversation: '+name);
 assert.deepEqual([saved.id,saved.provider,saved.threadId,saved.workflowVersion],[task.id,provider,threadId,2]);
 assert.deepEqual([owner.id,owner.provider,owner.threadId,owner.taskId],[provider+':'+threadId,provider,threadId,task.id]);
 assert.equal(records.bound(provider,threadId)?.id,task.id);
 assert.equal(owner.planningMode,true);
 assert.equal(saved.parameterRevision,1,'The owned present must be accepted before launch: '+name);
 assert.equal(saved.phase,'review');
 assert.equal(saved.name,name);
 assert.deepEqual(saved.steps,steps);
 assert.deepEqual(saved.parameters,parameters);
 assert.deepEqual(saved.missingFields,['potential_file']);
 assert.deepEqual(saved.roadmap,roadmap);
 if(roadmap)assert.equal(saved.roadmap.steps.length,roadmap.steps.length);
 else assert.deepEqual(saved.parameters.files.map(file=>file.split('/').at(-1)),['model.xyz','model.xyz']);
 assert.equal(saved.review.status,'not_run');
 assert.deepEqual(saved.artifacts,[]);
 assert.equal(saved.execution,undefined);
 assert.deepEqual(catalog.roadmapExecutionsForTask(task.id),[]);
 return task.id;
}
const oldFiles=['基准计算/含有长名称的初始结构目录/第一组/model.xyz','重复计算/含有长名称的另一结构目录/第二组/model.xyz'];
const id=seed('分子动力学轨迹、热力学与结构分析',plan),old=seed('既有 MD 草稿',undefined,oldFiles);
const longPlan={schema_version:1,resources:Array.from({length:33},(_,i)=>({id:'r'+i,label:'产物 '+i,basis:'user'})),inputs:['r0'],outputs:['r32'],
 steps:Array.from({length:32},(_,i)=>({id:'s'+i,tool:'example.transform',label:'处理 '+(i+1),inputs:[{port:'source',resource:'r'+i}],outputs:[{port:'product',resource:'r'+(i+1)}]}))};
const longId=seed('32 次调用的接口示例',longPlan);
const checkpointId=checkpointMode?seed(checkpointFixtureName,checkpointPlan):null;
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
  if(checkpointMode){
   await open(checkpointId);
   const view={};
   for(const [label,width,height] of [['desktop',1600,900],['laptop',1366,768]]){
    await app.evaluate(({BrowserWindow},[w,h])=>{const win=BrowserWindow.getAllWindows()[0];win.setMinimumSize(640,480);win.setContentSize(w,h);win.webContents.setZoomFactor(1);},[width,height]);
    await page.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h,[width,height]);
    await scrollTo(0);
    await drawing.getByRole('button',{name:'适应全图',exact:true}).click();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    view[label]=await canvas.evaluate(svg=>{
     const rounded=value=>Math.round(value*100)/100;
     const rect=({x,y,width,height})=>({x:rounded(x),y:rounded(y),width:rounded(width),height:rounded(height)});
     const graph=svg.querySelector('.roadmap-graph');
     const nodes=[...svg.querySelectorAll('[data-node-key]')].map(node=>({key:node.dataset.nodeKey,row:Number(node.dataset.nodeRow),name:node.dataset.fullName}));
     const row=new Map(nodes.map(node=>[node.key,node.row]));
     const edges=[...svg.querySelectorAll('path.roadmap-edge')].map(edge=>{
      const {edgeKind:kind,edgeFrom:from,edgeTo:to,edgeStart:start}=edge.dataset;
      return {kind,from,to,start:start||from,sourceRow:Number(edge.dataset.edgeSourceRow??row.get(from)),targetRow:Number(edge.dataset.edgeTargetRow??row.get(to)),length:rounded(edge.getTotalLength()),dash:getComputedStyle(edge).strokeDasharray};
     });
     const cross=edges.filter(edge=>Number.isFinite(edge.sourceRow)&&Number.isFinite(edge.targetRow)&&edge.sourceRow!==edge.targetRow);
     const logicalCross=edges.filter(edge=>row.has(edge.from)&&row.has(edge.to)&&row.get(edge.from)!==row.get(edge.to));
     const busPaths=[...svg.querySelectorAll('path.roadmap-bus, path[data-edge-kind="bus"]')];
     const buses=busPaths.map(edge=>rounded(edge.getTotalLength()));
     // The pre-checkpoint renderer embeds its outer rails in ordinary paths.
     // Count those vertical spans outside all main node boxes independently of CSS class names.
     const nodeExtents=[...svg.querySelectorAll('.roadmap-node .roadmap-box')].map(box=>{
      const {x,width}=box.getBBox(),matrix=graph.getCTM().inverse().multiply(box.getCTM());
      return [x+matrix.e,x+matrix.e+width];
     });
     const left=Math.min(...nodeExtents.map(([a])=>a)),right=Math.max(...nodeExtents.map(([,b])=>b));
     const rails=[];
     for(const edge of svg.querySelectorAll('path.roadmap-edge')){
      const tokens=edge.getAttribute('d')?.trim().split(/\s+/)||[];
      if(tokens[0]!=='M'||tokens.slice(3).some((token,i)=>i%2===0&&!['H','V'].includes(token)))continue;
      let x=Number(tokens[1]),y=Number(tokens[2]);
      for(let i=3;i<tokens.length;i+=2){
       const n=Number(tokens[i+1]);
       if(tokens[i]==='H')x=n;
       else {if(x<left-1||x>right+1)rails.push(Math.abs(n-y));y=n;}
      }
     }
     const sum=items=>rounded(items.reduce((total,n)=>total+n,0));
     return {viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},canvas:rect(svg.getBoundingClientRect()),bounds:rect(graph.getBBox()),camera:graph.getAttribute('transform'),
      rows:new Set(nodes.filter(node=>node.key.startsWith('step:')).map(node=>node.row)).size,nodes,
      edges:{total:edges.length,length:sum(edges.map(edge=>edge.length)),crossRow:cross.length,crossRowLength:sum(cross.map(edge=>edge.length)),logicalCrossRow:logicalCross.length,bus:buses.length,busLength:sum(buses),outerRailSegments:rails.length,outerRailLength:sum(rails),order:edges.filter(edge=>edge.kind==='order'),details:edges},
      checkpointCount:svg.querySelectorAll('.roadmap-checkpoint[data-resource-key]').length,
      references:[...svg.querySelectorAll('[data-resource-key]')].map(node=>({resourceKey:node.dataset.resourceKey,selectKey:node.dataset.selectKey,className:node.getAttribute('class')})),
     };
    });
    assert.equal(view[label].nodes.filter(node=>node.key.startsWith('step:')).length,checkpointPlan.steps.length);
    assert.equal(view[label].edges.order.length,3);
    assert(view[label].edges.order.every(edge=>edge.dash!=='none'&&edge.length>0));
    if(checkpointMode==='after'){
     const base=view[label],checkpoints=base.references.filter(entry=>entry.className?.includes('roadmap-checkpoint'));
     assert(checkpoints.length>0,'the native drawing exposes intermediate checkpoints');
     const copies=base.references.filter(entry=>entry.resourceKey==='potential');
     assert(copies.length>=2&&copies.every(entry=>entry.selectKey==='checkpoint:potential'),'NEP handoffs have one stable selection identity');
     const input=base.references.filter(entry=>entry.resourceKey==='interface-run');
     assert(input.length>=2&&input.every(entry=>entry.className?.split(' ').includes('input')&&entry.selectKey==='input:interface-run'),'reused initial control remains an input with the original selection identity');
     for(const key of ['ice-run','water-run','interface-run'])assert(base.nodes.some(node=>node.key==='input:'+key),'preserved distinct control identity: '+key);
     for(const [from,to] of [['review','train'],['evaluate','ice-equilibrate'],['evaluate','water-equilibrate']]){
      assert(base.edges.order.some(edge=>edge.from==='step:'+from&&edge.to==='step:'+to),`pure ordering dependency ${from} → ${to}`);
     }
     for(const step of checkpointPlan.steps){
      for(const {resource} of step.inputs){
       const producer=checkpointPlan.steps.find(candidate=>candidate.outputs.some(port=>port.resource===resource));
       const from=producer?'step:'+producer.id:'input:'+resource;
       assert(base.edges.details.some(edge=>edge.kind==='data'&&edge.from===from&&edge.to==='step:'+step.id),`logical dependency ${from} → ${step.id} (${resource})`);
      }
     }
     assert(base.edges.details.some(edge=>edge.start.startsWith('ref:')&&edge.sourceRow===edge.targetRow),'continuations feed their own row');
     const target=drawing.locator('.roadmap-checkpoint[data-resource-key="potential"]').first();
     await target.focus();await target.press('Enter');
     const detail=drawing.locator('.roadmap-node-detail');await detail.waitFor();
     assert.equal(await page.getByTestId('roadmap-invocation-editor').count(),0);
      const text=await detail.innerText();
     assert.match(text,/NEP|nep\.txt/);assert.match(text,/NEP 势训练/);assert.match(text,/独立评估/);assert.match(text,/二分收敛/);
     assert.equal(await target.getAttribute('aria-expanded'),'true');
     await drawing.getByRole('button',{name:'关闭节点详情'}).click();
     assert(await target.evaluate(el=>document.activeElement===el));
     const paired=drawing.locator('.roadmap-checkpoint[data-resource-key="potential"]').last();
     assert(await paired.evaluate((el,first)=>el!==first,await target.elementHandle()),'different rendered markers');
     await paired.focus();await paired.press('Space');await detail.waitFor();
     assert.equal(await detail.innerText(),text,'producer and continuation open the same resource details');
     await drawing.getByRole('button',{name:'关闭节点详情'}).click();
     assert(await paired.evaluate(el=>document.activeElement===el));
     await page.mouse.move(0,0);await paired.evaluate(el=>el.blur());
     // Keyboard navigation can intentionally pan to an offscreen marker. Restore
     // and re-measure Fit before saving evidence so it matches the reported camera.
     await drawing.getByRole('button',{name:'适应全图',exact:true}).click();
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
     assert.equal(await transform(),base.camera);
    }
    await capture(drawing,label+'-fit');
    // Fit is recorded separately; center both revisions at an identical SVG scale
    // for a size comparison without changing the real renderer viewport or zoom.
    const fixedTransform=await canvas.evaluate((svg,bounds)=>{
     const graph=svg.querySelector('.roadmap-graph'),fit=graph.getAttribute('transform'),scale=0.25;
     const {width,height}=svg.getBoundingClientRect();
     const x=(width-bounds.width*scale)/2-bounds.x*scale,y=(height-bounds.height*scale)/2-bounds.y*scale;
     graph.setAttribute('transform',`translate(${x} ${y}) scale(${scale})`);
     return {fit,fixed:graph.getAttribute('transform')};
    },view[label].bounds);
    view[label].fixedCamera=fixedTransform.fixed;
    try{await capture(drawing,label+'-scale025');}
    finally{await canvas.evaluate((svg,fit)=>svg.querySelector('.roadmap-graph').setAttribute('transform',fit),fixedTransform.fit);}
   }
   assert.deepEqual(errors,[]);
   const compare=(before,after)=>({before,after,change:Math.round((after-before)*100)/100,percent:before?Math.round((after/before-1)*1000)/10:null});
   const comparison=baseline&&Object.fromEntries(Object.entries(view).map(([label,actual])=>{
    const before=baseline.view[label];
    assert.deepEqual(actual.viewport,before.viewport,'paired evidence must use the identical viewport and pixel density');
    assert.equal(actual.canvas.width,before.canvas.width,'paired evidence uses the same canvas width');
    assert.equal(actual.canvas.height,before.canvas.height,'paired evidence uses the same canvas height');
    assert.match(actual.fixedCamera,/scale\(0\.25\)$/);assert.match(before.fixedCamera,/scale\(0\.25\)$/);
    assert(actual.bounds.height<before.bounds.height,'the drawing itself must be shorter in SVG units, not merely zoomed out');
    assert(actual.edges.length<before.edges.length&&actual.edges.total===before.edges.total,'reduce wiring without removing dependencies');
    assert(actual.edges.crossRowLength<before.edges.crossRowLength,'cross-row routes must be shorter than the same baseline fixture');
    assert(actual.edges.outerRailLength<before.edges.outerRailLength,'existing outer return rails must be reduced');
    return [label,{width:compare(before.bounds.width,actual.bounds.width),height:compare(before.bounds.height,actual.bounds.height),
     edgeLength:compare(before.edges.length,actual.edges.length),crossRowEdges:compare(before.edges.crossRow,actual.edges.crossRow),
     crossRowLength:compare(before.edges.crossRowLength,actual.edges.crossRowLength),outerRailLength:compare(before.edges.outerRailLength,actual.edges.outerRailLength)}];
   }));
   const receipt={status:'passed',mode:checkpointMode,baseline:baselineName,comparison,view,scope:'Isolated native Electron planning fixtures. No model or calculation. Graph bounds/lengths use unscaled SVG units.'};
   fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(receipt,null,2));
   console.log(JSON.stringify({out,mode:checkpointMode,comparison,view:Object.fromEntries(Object.entries(view).map(([key,{nodes,references,edges,...metrics}])=>[key,{...metrics,edges:{total:edges.total,length:edges.length,crossRow:edges.crossRow,crossRowLength:edges.crossRowLength,bus:edges.bus,busLength:edges.busLength,outerRailSegments:edges.outerRailSegments,outerRailLength:edges.outerRailLength}}]))}));
  }else{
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
  [drawing.locator('.roadmap-handoff, .roadmap-checkpoint').filter({hasText:'位移序列'}).first(),'位移序列',plan.resources[5].label],
 ];
 for(const [item,short,full] of names){
  assert.equal(await item.locator('text:not(.roadmap-tool-status)').textContent(),short);
  await item.hover();await hint.waitFor();assert.equal(await hint.textContent(),full);
  await header.locator('h1').hover();await hint.waitFor({state:'hidden'});
  await item.focus();await hint.waitFor();assert.equal(await hint.textContent(),full);
 }
 assert.equal(await drawing.locator('.roadmap-port text').count(),0);
 assert.equal(await drawing.locator('.roadmap-canvas text').allTextContents().then(names=>names.some(n=>n.includes('…'))),false);
 for(const key of ['msd','rdf'])assert(await drawing.locator(`.roadmap-handoff[data-resource-key="${key}"], .roadmap-checkpoint[data-resource-key="${key}"]`).count()>0,'intermediate '+key);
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
 assert(await execution.getByText('新执行需要保存计算资源；读取原回执不需要重新配置。').isVisible());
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
 const beforeLocate=await page.evaluate(taskId=>window.studio.invoke('task.read',{id:taskId}),id);
  const beforeOwner=await page.evaluate(()=>localStorage.getItem('studio.conversation'));
  await drawing.locator('[data-node-key="input:model"]').press('Enter');
 const inputDetail=drawing.locator('.roadmap-node-detail');await inputDetail.waitFor();
  assert.equal(await inputDetail.locator('.roadmap-detail-heading strong').textContent(),plan.resources.find(resource=>resource.id==='model').label);
  assert.equal(await inputDetail.locator('.roadmap-detail-body > p').first().textContent(),'初始输入 · model');
  assert.equal(await inputDetail.locator('.roadmap-detail-issues').textContent(),'待提供');
  assert.equal(await inputDetail.getByRole('button').count(),1);
   assert.equal(await inputDetail.locator('input, select, textarea').count(),0);
  assert.equal(await inputDetail.getByRole('button',{name:'定位参数'}).count(),0);
  assert.equal(await page.getByTestId('roadmap-invocation-editor').count(),0);
  await inputDetail.getByRole('button',{name:'关闭节点详情'}).click();
  assert(await node('input:model').evaluate(element=>document.activeElement===element));
  await page.locator('[data-task-step="sources"]').getByRole('button',{name:'定位模块缺项 · 输入文件',exact:true}).click();
 await page.waitForFunction(()=>document.activeElement?.matches('button:enabled')&&document.activeElement.closest('[data-task-step="sources"] [data-field="potential_file"]')!==null);
 const afterLocate=await page.evaluate(taskId=>window.studio.invoke('task.read',{id:taskId}),id);
  assert.deepEqual(afterLocate.parameters,beforeLocate.parameters);assert.equal(afterLocate.parameterRevision,beforeLocate.parameterRevision);
  assert.deepEqual(afterLocate.roadmap,beforeLocate.roadmap);
   assert.deepEqual(afterLocate.artifacts,beforeLocate.artifacts);
   assert.equal(afterLocate.execution,beforeLocate.execution);
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.conversation')),beforeOwner);
  checked('initial resource shows only original source; the module missing action focuses the original editable field without mutation');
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
  const invocation=page.getByTestId('roadmap-invocation-editor');await invocation.waitFor();
  assert(await invocation.evaluate(element=>element.previousElementSibling?.matches('[data-testid="workflow-pinned-heading"]')&&element.nextElementSibling?.matches('.workflow-modules')));
 await drawing.locator('.roadmap-step-detail').getByRole('button',{name:'编辑步骤依赖与组件',exact:true}).click();
 const editor=drawing.getByRole('form',{name:'编辑步骤依赖与组件',exact:true});
  const beforeCycle=await page.evaluate(taskId=>window.studio.invoke('task.read',{id:taskId}),id);
 const cycle=editor.getByRole('checkbox',{name:plan.steps.find(step=>step.id==='rdf').label,exact:true});
 await cycle.check();await editor.getByRole('button',{name:'保存步骤'}).click();
 assert.match(await editor.getByRole('alert').innerText(),/Cyclic roadmap/);
  const afterCycle=await page.evaluate(taskId=>window.studio.invoke('task.read',{id:taskId}),id);
  assert.deepEqual(afterCycle.roadmap,beforeCycle.roadmap);assert.equal(afterCycle.parameterRevision,beforeCycle.parameterRevision);
 await cycle.uncheck();
 await editor.getByRole('button',{name:'移除',exact:true}).last().click();
 await editor.getByRole('textbox',{name:'组件标识'}).first().fill('nep');
 await editor.getByRole('button',{name:'保存步骤'}).click();
 await editor.waitFor({state:'hidden'});
 await drawing.locator('[data-component-role="potential"]').waitFor();
  await drawing.locator('.roadmap-step-detail').getByRole('button',{name:'关闭节点详情',exact:true}).waitFor();
  assert.equal(await node('step:md').getAttribute('aria-expanded'),'true');
 const loaded=await page.evaluate(taskId=>window.studio.invoke('task.read',{id:taskId}),id);
 assert.equal(loaded.roadmap.steps.find(step=>step.id==='md').components[0].id,'nep');
 assert.equal(loaded.roadmap.steps.find(step=>step.id==='md').runtime,undefined);
 const rdfStep=plan.steps.find(step=>step.id==='rdf'),msdStep=plan.steps.find(step=>step.id==='msd');
 await drawing.locator('.roadmap-step-detail').getByRole('button',{name:'关闭节点详情',exact:true}).click();
  await node('step:rdf').press('Enter');
 await drawing.locator('.roadmap-step-detail').getByRole('button',{name:'编辑步骤依赖与组件',exact:true}).click();
 await editor.getByRole('checkbox',{name:msdStep.label,exact:true}).check();
 await editor.getByRole('button',{name:'保存步骤'}).click();
 await editor.waitFor({state:'hidden'});
 const savedOrder=await page.evaluate(taskId=>window.studio.invoke('task.read',{id:taskId}),id);
  assert.deepEqual(savedOrder.roadmap.steps.find(step=>step.id==='rdf').depends_on,['msd']);
  assert.deepEqual(savedOrder.roadmap.steps.find(step=>step.id==='rdf').inputs,rdfStep.inputs);
  assert.deepEqual(savedOrder.artifacts,beforeLocate.artifacts);
  const order=drawing.locator('[data-edge-kind="order"]');await order.waitFor({state:'attached'});
 assert.equal(await order.getAttribute('data-full-name'),`先决步骤 · ${msdStep.label} → ${rdfStep.label}`);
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
 const longCheckpoint=drawing.locator('.roadmap-checkpoint[data-select-key]').first();
  await longCheckpoint.press('Enter');
  const checkpointDetail=drawing.locator('.roadmap-node-detail');await checkpointDetail.waitFor();
  assert.equal(await checkpointDetail.locator('.roadmap-detail-heading strong').textContent(),await longCheckpoint.getAttribute('data-full-name'));
  assert.equal(await page.getByTestId('roadmap-invocation-editor').count(),0);
  assert.equal(await checkpointDetail.getByRole('button').count(),1);
   assert.equal(await checkpointDetail.locator('input, select, textarea').count(),0);
  await checkpointDetail.getByRole('button',{name:'关闭节点详情',exact:true}).click();
  assert(await longCheckpoint.evaluate(element=>document.activeElement===element));
  const longAfter=await page.evaluate(taskId=>window.studio.invoke('task.read',{id:taskId}),longId);
  assert.equal(longAfter.parameterRevision,1);assert.deepEqual(longAfter.roadmap,longPlan);assert.deepEqual(longAfter.artifacts,[]);
  checked('32-invocation chain opens at readable size, keyboard reaches output and read-only checkpoint, and Fit shows both boundaries');
 assert.deepEqual(errors,[]);
 fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify({status:'passed',checks,scope:'Offline planning fixtures, real Electron pointer/keyboard input; no model or calculation.'},null,2));
 console.log(JSON.stringify({out,checks}));
 }
}catch(error){console.error('Native workflow check failed after:',checks.at(-1),'in',out,error);throw error;}finally{await app.close();}
