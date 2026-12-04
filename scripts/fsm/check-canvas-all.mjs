import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';

const input=path.resolve(process.argv[2]||'validation/local/fsm-review/index.html');
const output=path.resolve(process.argv[3]||'validation/local/fsm-canvas-all');
await fs.mkdir(output,{recursive:true});
const htmlDigest=createHash('sha256').update(await fs.readFile(input)).digest('hex');
const browser=await chromium.launch({channel:process.env.STUDIO_BROWSER_CHANNEL||'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1480,height:900},offline:true});
const records=[],errors=[],samples=new Set(),keys=new Set();
const scope='Offline browser traversal of every canvas detail through its index and condition selectors. This validates review UI, source and state descriptions, and screenshot association. Application transitions use their separate native receipts.';
const runtimeErrors=[];
page.on('pageerror',error=>runtimeErrors.push(String(error)));

// This runs in the browser. The graph supplies expected values. Only rendered index
// buttons and native select change events open a detail; no application handlers are called directly.
function visitPage(view){
 const index=document.querySelector('#index'),tab=document.querySelector('#'+view+'-tab');
 const ids=[...index.querySelectorAll('button[data-record-id]')].map(b=>b.dataset.recordId);
 const rows=[];
 const check=(ok,message)=>{if(!ok)throw Error(message);};
 const squash=value=>String(value||'').replace(/\s+/g,'');
 const detail=document.querySelector('#detail');
 function inspect(kind,id,parent,expected,owner){
  const result={kind,id,parent,status:'passed'};
  try{
   check(!detail.hidden,'detail is hidden');
   const frame=detail.querySelector('[data-snapshot]'),card=frame?.querySelector('svg');
   check(frame?.dataset.snapshot===kind&&frame?.dataset.key===id,'wrong snapshot identity');
   check(card?.getClientRects().length&&card.viewBox.baseVal.height>30,'snapshot layout missing');
   const graphic=squash(card.textContent);check(graphic.includes(squash(id)),'missing snapshot identifier');
   const exportButton=[...frame.querySelectorAll('button')].find(b=>b.textContent==='导出 SVG');check(exportButton&&!exportButton.disabled,'SVG export unavailable');
   const state=kind==='state'||kind==='variant';
   const cases=kind==='edge'?expected.cases:kind==='case'?[expected]:[];
   const verifyText=value=>{if(value)check(graphic.includes(squash(value)),'snapshot omitted '+String(value).slice(0,120));};
   if(state){[expected.label,expected.see,expected.can].forEach(verifyText);}else{
    verifyText(owner.button);
    for(const entry of cases){
     const before=variantMap.get(entry.fromVariant),after=variantMap.get(entry.toVariant);
     [entry.fromVariant,entry.toVariant,entry.when,entry.gain,before.see,after.see].forEach(verifyText);
    }
   }
   const expectedSources=state?[expected.src]:[...(owner.operationSources||[]),...cases.map(c=>c.src)];
   const anchors=[...detail.querySelectorAll('details')].filter(d=>d.querySelector('summary')?.textContent.startsWith('源码快照'));
   check(anchors.length===expectedSources.length,'source count mismatch');
   expectedSources.forEach((src,i)=>{
    const snapshot=graph.sourceSnapshots[src],box=anchors[i];
    check(snapshot?.text&&box.querySelector('pre')?.textContent===snapshot.text,'source text differs at '+src);
    const note=box.querySelector('.source-note')?.textContent||'';
    check(note.includes(snapshot.file)&&note.includes(String(snapshot.line))&&note.includes(snapshot.origin==='checkout'?'本次独立源码':'历史版本 '+snapshot.origin),'source attribution differs');
    check(box.querySelector('summary').textContent.includes(src),'source receipt mismatch');
   });
   const review=detail.querySelector('.review');
   check(review?.dataset.reviewKey===kind+':'+id,'review key mismatch');
   check([...review.querySelector('select').options].map(o=>o.value).join(',')==='pending,passed,failed','review statuses missing');
   check(review.querySelector('textarea')&&review.querySelector('input[type=file]'),'notes or upload missing');
   const record=kind==='state'?evidence.nodeSamples?.[id]:kind==='variant'?evidence.states?.[id]:evidence.edges?.[id];
   const caption=state?'窗口实拍':'操作前后实拍';
   const block=[...detail.querySelectorAll('section')].find(s=>s.querySelector('h3')?.textContent===caption);
   check(block,'screenshot block missing');
   const expectedShots=state?[record?.image]:[record?.before,record?.after];
   const real=expectedShots.filter(Boolean),images=[...block.querySelectorAll('img')];
   check(images.length===real.length,'screenshot count mismatch');
   real.forEach((ref,i)=>check(images[i].getAttribute('src')===(evidence.images?.[ref]||ref),'incorrect screenshot'));
   if(kind==='state'&&record)check(block.querySelector('figcaption')?.textContent.includes(record.variant),'representative variant missing');
   if(record?.description)check(block.textContent.includes(record.description),'screenshot provenance missing');
   if(real.length!==expectedShots.length)check(block.textContent.includes('暂无实拍'),'missing capture not labeled');
   const refs=kind==='case'&&!real.length?[expected.fromVariant,expected.toVariant].filter(v=>evidence.states?.[v]?.image):[];
   const secondary=detail.querySelector('[data-endpoint-references]'),endpointImages=[...secondary?.querySelectorAll('img')||[]];
   check(endpointImages.length===refs.length,'independent endpoint reference count mismatch');
   if(refs.length)check(secondary.textContent.includes('此操作尚待实测'),'separate captures not labeled');
   refs.forEach((v,i)=>{const image=evidence.states[v].image;check(endpointImages[i].getAttribute('src')===(evidence.images?.[image]||image),'incorrect reference variant');});
   const nodeSamples=kind==='edge'&&!real.length?[expected.from,expected.to].map(k=>evidence.nodeSamples?.[k]).filter(s=>s?.image):[];
   const groupRefs=detail.querySelector('[data-group-references]'),groupImages=[...groupRefs?.querySelectorAll('figure')||[]];
   check(groupImages.length===nodeSamples.length,'group endpoint sample count mismatch');
   if(nodeSamples.length)check(groupRefs.textContent.includes('分别实拍'),'group examples not distinguished');
   nodeSamples.forEach((sample,i)=>{check(groupImages[i].querySelector('img')?.getAttribute('src')===(evidence.images?.[sample.image]||sample.image),'incorrect group sample');check(groupImages[i].querySelector('figcaption')?.textContent.includes(sample.variant),'group sample variant missing');});
   const json=detail.querySelector('details:has(> summary + pre:not(.source-code)) pre');
   check(json,'no structured snapshot');check(JSON.parse(json.textContent).id===id,'structured snapshot identity mismatch');
   result.sourceAnchors=expectedSources.length;result.captureRefs=real;result.endpointVariants=refs;result.groupSamples=nodeSamples.map(s=>s.variant);result.graphic='present';result.review='available';
  }catch(err){result.status='failed';result.error=err.message;}
  rows.push(result);
 }
 for(const id of ids){
  const opener=[...index.querySelectorAll('button[data-record-id]')].find(b=>b.dataset.recordId===id);check(opener,'index lost position '+id);opener.click();
  const isState=view==='states',parent=isState?stateMap.get(id):edgeMap.get(id);
  inspect(isState?'state':'edge',id,'',parent,parent);
  for(const item of isState?parent.variants:parent.cases){
   const picker=detail.querySelector('label>select');check(picker,'missing condition selector');picker.value=item.id;
   picker.dispatchEvent(new Event('change',{bubbles:true}));inspect(isState?'variant':'case',item.id,id,item,parent);
  }
  tab.click();
 }
 return rows;
}

try{
 await page.goto(pathToFileURL(input).href);await page.locator('#diagram .node').first().waitFor();
 for(const view of ['states','edges']){
  await page.locator('#'+view+'-tab').click();
  let number=0;
  do{
   const rows=await page.evaluate(visitPage,view);
   for(const row of rows){const key=row.kind+':'+row.id;assert(!keys.has(key),'duplicate receipt '+key);keys.add(key);if(row.status!=='passed')errors.push(row);}
   records.push(...rows);number++;
   await fs.writeFile(path.join(output,'progress.json'),JSON.stringify({view,page:number,visited:records.length,failed:errors.length}));
   // Prevent an incompatible export from generating thousands of identical errors.
   if(errors.length>100)throw Error('Repeated canvas failures: '+JSON.stringify(errors.slice(0,2)));
   const next=page.getByRole('button',{name:'下一页',exact:true});if(await next.isDisabled())break;await next.click();
  }while(true);
 }
 const expected=await page.evaluate(()=>({state:graph.states.length,variant:graph.states.reduce((n,s)=>n+s.variants.length,0),edge:edges.length,case:edges.reduce((n,e)=>n+e.cases.length,0)}));
 const totals=Object.fromEntries(Object.keys(expected).map(kind=>[kind,records.filter(r=>r.kind===kind).length]));assert.deepEqual(totals,expected);
 const images=await page.evaluate(async()=>{
  const refs=Object.keys(evidence.images||{}),failures=[];
  for(const key of refs){const image=new Image();image.src=evidence.images[key];try{await image.decode();if(!image.naturalWidth||!image.naturalHeight)throw Error('zero-size');}catch(err){failures.push({key,error:err.message});}}
  return {total:refs.length,failures};
 });
 assert.deepEqual(images.failures,[]);
 // Exercise the actual file download path once per snapshot representation.
 for(const [view,child,kind] of [['states',false,'state'],['states',true,'variant'],['edges',false,'edge'],['edges',true,'case']]){
  await page.locator('#'+view+'-tab').click();await page.locator('#index button[data-record-id]').first().click();
  if(child)await page.locator('#detail label>select').first().selectOption({index:1});
  const frame=page.locator('#detail [data-snapshot]');assert.equal(await frame.getAttribute('data-snapshot'),kind);
  const pending=page.waitForEvent('download');await frame.getByRole('button',{name:'导出 SVG'}).click();const file=await pending;
  await file.saveAs(path.join(output,'sample-'+kind+'.svg'));
  const parsed=await page.evaluate(text=>{const root=new DOMParser().parseFromString(text,'image/svg+xml').documentElement;return {name:root.localName,box:root.getAttribute('viewBox'),error:!!root.querySelector('parsererror')};},await fs.readFile(path.join(output,'sample-'+kind+'.svg'),'utf8'));
  assert.equal(parsed.name,'svg');assert(parsed.box&&!parsed.error);samples.add(kind);
 }
 assert.deepEqual(runtimeErrors,[]);
 const summary={status:errors.length?'failed':'passed',scope,input,htmlDigest,renderer:await browser.version(),totals,total:records.length,failed:errors.length,images,exportedKinds:[...samples]};
 await fs.writeFile(path.join(output,'summary.json'),JSON.stringify(summary,null,2));console.log(JSON.stringify(summary));
 if(errors.length)throw Error('Canvas detail failed: '+JSON.stringify(errors.slice(0,2)));
}finally{
 await fs.writeFile(path.join(output,'items.json'),JSON.stringify({htmlDigest,scope,records},null,2));await browser.close();
}
