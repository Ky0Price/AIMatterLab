import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';

// The packaged HTML must work when opened directly, including local attachments and export.
const input=path.resolve(process.argv[2]||'developer/frontend-state-machine.html');
const output=path.resolve(process.argv[3]||'validation/local/fsm-canvas');
await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:process.env.STUDIO_BROWSER_CHANNEL||'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1500,height:920},offline:true});
const page=await context.newPage();
const errors=[];
page.on('pageerror',err=>errors.push(err.message));
try{
 await page.goto(pathToFileURL(input).href);
 const node=page.locator('#diagram .node'),edge=page.locator('#diagram .edge-path');
 await node.first().waitFor({timeout:10000});
 const totals={nodes:await node.count(),edges:await edge.count()};
 assert(totals.nodes>100&&totals.edges>1000);
 await page.screenshot({path:path.join(output,'full-graph.png')});
 const transform=()=>page.locator('#world').getAttribute('transform');
 const start=await transform();await page.getByRole('button',{name:'放大',exact:true}).click();
 assert.notEqual(await transform(),start);
 const diagram=page.locator('#diagram'),bounds=await diagram.boundingBox();
 const beforePan=await transform();await page.mouse.move(bounds.x+15,bounds.y+30);await page.mouse.down();await page.mouse.move(bounds.x+85,bounds.y+65,{steps:5});await page.mouse.up();
 assert.notEqual(await transform(),beforePan);
 await diagram.focus();await page.keyboard.press('0');
 const source=await node.first().getAttribute('data-state');
 await page.locator('#search').fill(source);
 await page.locator('#states-tab').click();await page.locator('#index .list button').first().click();
 assert.equal(await page.locator('#detail>code').textContent(),source);
 await page.getByRole('button',{name:'图中定位'}).click();assert((await node.count())<totals.nodes);
 const review=page.locator('#detail .review');
 await review.getByLabel('走查结果').selectOption('failed');
 await review.getByLabel('测试备注').fill('本机走查 <img src=x onerror=alert(1)>');
 const actualShot=await page.screenshot({clip:{x:0,y:0,width:220,height:90},type:'png'});
 await review.locator('input[type=file]').setInputFiles({name:'走查截图.png',mimeType:'image/png',buffer:actualShot});
 await review.locator('figure img').waitFor();assert.equal(await review.locator('img').count(),1);
 await review.getByRole('button',{name:/放大截图/}).click();await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape');
 await page.reload();await page.locator('#states-tab').click();await page.locator('#index .list button').first().click();
 assert.equal(await review.getByLabel('走查结果').inputValue(),'failed');
 assert.match(await review.getByLabel('测试备注').inputValue(),/onerror/);
 await review.locator('figure img').waitFor();
 await page.locator('#group').selectOption('term');await page.locator('#states-tab').click();assert.match(await page.locator('#index .list small').first().textContent(),/^term\./);
 await page.locator('#all').click();
 const ids=await page.evaluate(()=>{
  const endpoints=new Map();
  for(const e of edges){const k=e.from+' → '+e.to;if(!endpoints.has(k))endpoints.set(k,[]);endpoints.get(k).push(e);}
  return [edges.find(e=>e.from===e.to).id,[...endpoints.values()].find(rows=>rows.length>1&&rows[0].from!==rows[0].to)[1].id];
 });
 for(const id of ids){
  await page.locator('#search').fill(id);
  const route=page.locator('#diagram path.edge-path').first();
  assert.equal(await route.getAttribute('data-edge'),id);
  const target=await route.evaluate(path=>{
   const matrix=path.getScreenCTM(),len=path.getTotalLength();
   for(let i=1;i<24;i++){
    const p=path.getPointAtLength(len*i/24).matrixTransform(matrix);
    if(document.elementFromPoint(p.x,p.y)?.closest('[data-edge]')?.dataset.edge===path.dataset.edge)return {x:p.x,y:p.y};
   }
  });
  assert(target,'an actual pointer hit on '+id);await page.mouse.click(target.x,target.y);
  assert.equal(await page.locator('#detail>code').textContent(),id);
 }
 assert(await page.getByText(/同一方向的其他动作/).isVisible());
 await page.locator('#all').click();await page.locator('#edges-tab').click();
 const list=page.locator('#index .list button'),first=await list.first().textContent();
 await page.getByRole('button',{name:'下一页',exact:true}).click();assert.notEqual(await list.first().textContent(),first);
 await list.first().click();const eid=await page.locator('#detail>code').textContent();
 await page.locator('#detail').getByLabel('具体转移条件').selectOption({index:1});
 await review.getByLabel('走查结果').selectOption('passed');
 for(const phase of ['before','after']){
  assert.equal(await review.getByLabel('截图时机').inputValue(),phase);
  await review.locator('input[type=file]').setInputFiles({name:phase+'.png',mimeType:'image/png',buffer:actualShot});
  await review.locator('figcaption').filter({hasText:(phase==='before'?'操作前':'操作后')+' · '+phase+'.png'}).waitFor();
 }
 const data=page.locator('#detail details').filter({has:page.getByText('查看结构化数据快照',{exact:true})});
 await data.locator('summary').click();
 assert.match(await data.locator('pre').textContent(),/fromVariant/);
 assert.equal(await data.locator('pre').evaluate(el=>JSON.parse(el.textContent).edgeId),eid);
 await page.locator('#review-filter').selectOption('passed');await page.locator('#edges-tab').click();
 assert.equal(await list.count(),1);
 const downloadPromise=page.waitForEvent('download');await page.locator('#download').click();const download=await downloadPromise;
 const exported=path.join(output,'test-export.json');await download.saveAs(exported);
 const records=JSON.parse(await fs.readFile(exported,'utf8'));assert.equal(records.records.length,2);
 assert.deepEqual(records.records.find(([key])=>key.startsWith('case:'))[1].images.map(i=>i.phase),['before','after']);
 await page.evaluate(()=>localStorage.clear());await page.reload();
 await page.locator('#import-file').setInputFiles(exported);await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('已合并 2 项'));
 await page.locator('#review-filter').selectOption('failed');await page.locator('#states-tab').click();
 await list.first().click();assert.match(await review.getByLabel('测试备注').inputValue(),/onerror/);await review.locator('figure img').waitFor();
 await page.locator('#all').click();await page.getByRole('button',{name:'图中定位'}).click();
 const nodesToClick=page.locator('#diagram g.node.chosen rect').first();
 await nodesToClick.click();assert.equal(await page.locator('#detail>code').textContent(),source);
 const operation=await page.evaluate(()=>{
  const edge=edges.find(edge=>edge.operationId&&(graph.operationToEdges?.[edge.operationId]?.length??1)===1);
  return edge&&{id:edge.id,operationId:edge.operationId,version:graph.version};
 });
 if(path.basename(input)==='frontend-state-machine.html')assert(operation,'the current canvas indexes a diagnostic operation');
 if(operation){
  const {id,operationId,version}=operation,search=page.locator('#search');
  const reference=version+'@'+operationId;
  await search.fill('示例报错 ['+reference+']');
  assert.equal(await page.locator('#index .list button').count(),1);
  await search.press('Enter');
  assert.equal(await page.locator('#detail>code').textContent(),id);
  assert.equal(await page.locator('#detail p code').first().textContent(),reference);
  const legacyVersion=version==='0.0.0'?'0.0.1':'0.0.0';
  await search.fill(legacyVersion+'@'+operationId);
  await search.press('Enter');
  assert.equal(await page.locator('#detail>code').textContent(),id);
  assert.match(await page.locator('#notice').textContent(),new RegExp('记录版本 '+legacyVersion));
  const link=await page.getByRole('link',{name:/操作链接/}).getAttribute('href');
  await page.goto(pathToFileURL(input).href+link);
  assert.equal(await page.locator('#detail>code').textContent(),id);
 }
 const operationRoutes=await page.evaluate(()=>Object.entries(graph.operationToEdges||{}));
 await page.locator('#all').click();
 for(const [operationId,routeIds] of operationRoutes){
  await page.locator('#search').fill(operationId);
  const listed=await page.locator('#index [data-record-id]').evaluateAll(rows=>rows.map(row=>row.dataset.recordId));
  assert.deepEqual(new Set(listed),new Set(routeIds),'Wrong canvas routes for '+operationId);
 }
 const multiple=operationRoutes.find(([,routes])=>routes.length>1);
 if(path.basename(input)==='frontend-state-machine.html')assert(multiple,'the current canvas retains multiple routes for an operation');
 if(multiple){
  const [operationId,routeIds]=multiple,search=page.locator('#search');
  await page.locator('#all').click();
  await search.fill(operationId);
  assert.deepEqual(new Set(await page.locator('#index [data-record-id]').evaluateAll(rows=>rows.map(row=>row.dataset.recordId))),new Set(routeIds));
  await search.press('Enter');
  assert.equal(await page.locator('#detail>code').textContent(),routeIds[0]);
  const alternatives=page.locator('#detail details').filter({hasText:'同一报错编号的其他操作路径'});
  await alternatives.locator('summary').click();
  await alternatives.locator('[data-record-id]').first().waitFor();
  assert.deepEqual(await alternatives.locator('[data-record-id]').evaluateAll(rows=>rows.map(row=>row.dataset.recordId)),routeIds.slice(1));
  await alternatives.locator('[data-record-id]').first().click();
  assert.equal(await page.locator('#detail>code').textContent(),routeIds[1]);
  assert.match(await page.locator('#detail p code').first().textContent(),new RegExp('@'+operationId+'$'));
  const exact=await page.getByRole('link',{name:'操作链接'}).getAttribute('href');
  assert.equal(exact,'#edge/'+routeIds[1]);
  await page.goto(pathToFileURL(input).href+'#edge/'+operationId);
  assert.equal(await page.locator('#detail>code').textContent(),routeIds[0]);
  await page.goto(pathToFileURL(input).href+exact);
  assert.equal(await page.locator('#detail>code').textContent(),routeIds[1]);
  await page.goto(pathToFileURL(input).href+'#view/'+source);
  assert.equal(await page.locator('#detail>code').textContent(),source);
 }
 await page.setViewportSize({width:640,height:760});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.screenshot({path:path.join(output,'narrow-review.png'),fullPage:true});
 assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(output,'result.json'),JSON.stringify({...totals,checks:'passed',offline:true,renderer:await browser.version(),input},null,2));
 console.log(JSON.stringify({status:'passed',...totals}));
}catch(error){
 await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
 throw error;
}finally{await browser.close();}
