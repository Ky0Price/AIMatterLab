import {captureState,captureTransition} from './fsm/capture.mjs';
// Isolated renderer controls. Optional MAGUS replay uses explicit scientific result receipts.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function frontendVisualizationExperienceCases({check,out}){
 if(process.env.STUDIO_MAGUS_RESTART)await check('experience-magus-restart-parent-review-and-submit',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_RESTART,'utf8'));assert.equal(e.status,'passed');
  const dir=path.dirname(process.env.STUDIO_MAGUS_RESTART),receipt=async name=>JSON.parse(await fs.readFile(path.join(dir,name),'utf8'));
  const original=await receipt('parent-cancelled.json'),draft=await receipt('child-draft.json');assert.equal(original.id,e.parent_id);assert.equal(draft.id,e.child_id);assert.equal(draft.status,'draft');assert.deepEqual(draft.magus_restart,e.checkpoint);
  await page.evaluate(async ({e,original,draft})=>{
   const Review=(await import('/frontend/features/runs/RunReview.tsx')).default,render=run=>window.testRoot.render(React.createElement(Review,{key:run.id,run,draftScope:'isolated-restart',environments:[],theme:'dark',onRefresh:()=>{},onError:error=>{throw error;},onReplace:render}));
   window.__test.responses={'/api/run/log':()=>({text:'',offset:0}),'/api/run/status':({data})=>{if(data.run_id!==draft.id)throw Error('Wrong restart draft');return draft;},'/api/run/resume':({data})=>{if(data.run_id!==original.id||Object.keys(data.parameters).join()!=='idempotency_key')throw Error('Restart did not bind only the parent');return draft;},'/api/run/submit':({data})=>{if(data.run_id!==draft.id)throw Error('Wrong submission');return {...draft,status:'queued'};}};
   render({...original,status:e.parent_status,exit:e.parent_exit});window.showRestartResult=()=>render({...draft,status:e.child_status,output_validation:{status:'passed',restart:e.restart},exit:e.child_exit});
  },{e,original,draft});
  await page.getByRole('button',{name:'续算',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByTestId('magus-restart-options').waitFor();assert.equal(await dialog.getByRole('textbox').count(),0);await dialog.getByRole('button',{name:'创建续算草稿',exact:true}).click();const panel=page.getByTestId('magus-restart-evidence');await panel.getByText(e.parent_id,{exact:true}).waitFor();assert.match(await panel.innerText(),/重做代数：2/);assert.equal(await page.getByTestId('execute-reviewed').count(),0);
  const writes=()=>page.evaluate(()=>window.__test.calls.filter(x=>['/api/run/submit','/api/run/revise','/api/run/resume'].includes(x.data?.target)).map(x=>x.data.target));assert.deepEqual(await writes(),['/api/run/resume']);await page.getByRole('button',{name:'提交计算',exact:true}).click();await page.waitForFunction(()=>window.__test.calls.some(x=>x.data?.target==='/api/run/submit'));assert.deepEqual(await writes(),['/api/run/resume','/api/run/submit']);await page.evaluate(()=>window.showRestartResult());await panel.getByText(/已完成至第几代：3/).waitFor();await panel.screenshot({path:path.join(out,'restart-generations.png')});
 });
 if(process.env.STUDIO_MAGUS_UPDATE)await check('experience-local-magus-isolated-update',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_UPDATE,'utf8')),run=e.cases.find(c=>c.id==='update-user');assert.equal(run.status,'passed');const proof=run.output_validation.candidate;await page.evaluate(async r=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run:{engine:'magus.update',id:r.run_id,directory:r.directory,created_at:r.exit.started_at,name:'MAGUS update',status:'succeeded',gpu:0,max_seconds:180,validation:{status:'passed'},inputs:{},parameters:{user:true,force:true},output_validation:r.output_validation},onRefresh:()=>{},onError:e=>{throw e;}}));},run);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('magus-update-candidate');await panel.getByText(proof.commit,{exact:true}).waitFor();await panel.getByText(proof.userbase,{exact:true}).waitFor();assert.match(await panel.innerText(),/当前项目仍使用原环境/);await panel.screenshot({path:path.join(out,'isolated-candidate.png')});
 });
 if(process.env.STUDIO_MAGUS_LOCAL_SELFTEST)await check('experience-local-magus-inconsistent-tests',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_LOCAL_SELFTEST,'utf8')),run=e.cases.find(c=>c.id==='test-all'),v=run.output_validation.selftest;assert.equal(v.verdict,'inconsistent');await page.evaluate(async data=>{const {SelfTestResults}=await import('/frontend/features/tools/MagusSelfTest.tsx');window.testRoot.render(window.React.createElement(SelfTestResults,{report:data}));},v);const panel=page.getByTestId('magus-selftest-result');await panel.getByText(new RegExp(`汇总通过数 ${v.native_counts.testPass}/${v.total}.*标记成功的用例行 ${v.passed}/${v.total}`)).waitFor();
 });
 if(process.env.STUDIO_MAGUS_LOCAL_SELFTEST)await check('experience-local-magus-empty-tests',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_LOCAL_SELFTEST,'utf8')),run=e.cases.find(c=>c.id==='test-empty');assert.equal(run.actual_status,'failed');await page.evaluate(async r=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run:{engine:'magus.test',id:r.run_id,directory:r.directory,created_at:r.exit.started_at,name:'MAGUS test',status:r.actual_status,gpu:0,max_seconds:90,validation:{status:'passed'},inputs:{},parameters:{totest:'no_such_suite'},output_validation:r.output_validation},onRefresh:()=>{},onError:e=>{throw e;}}));},run);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('magus-selftest-result');await panel.getByText(/没有匹配的测试/).waitFor();assert.match(await panel.innerText(),/通过 0\/0/);
 });
 if(process.env.STUDIO_MAGUS_LOCAL_ANALYSIS)await check('experience-local-magus-generation-report',async page=>{
  const data=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_LOCAL_ANALYSIS,'utf8')),run=data.cases.find(x=>x.id==='analyze-exports');assert.equal(run.status,'passed');const svg=await fs.readFile(path.join(path.dirname(process.env.STUDIO_MAGUS_LOCAL_ANALYSIS),'worker','runs',run.run_id,'results','generation-statistics.svg'),'utf8');await page.evaluate(async ({r,svg})=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.__test.responses={'/api/run/log':()=>({text:'',offset:0}),'/api/run/file':({data})=>{if(data.run_id!==r.run_id||data.name!=='generation-statistics.svg')throw Error('Wrong plot');const bytes=new TextEncoder().encode(svg),next=Math.min(data.offset+24576,bytes.length);return {name:data.name,text:new TextDecoder().decode(bytes.slice(data.offset,next)),size:bytes.length,offset:next};}};window.testRoot.render(window.React.createElement(Detail,{connected:true,run:{engine:'magus.tool',id:r.run_id,directory:r.directory,created_at:r.exit.started_at,name:'MAGUS analyze',status:'succeeded',gpu:0,max_seconds:90,validation:{status:'passed'},inputs:{},parameters:{mode:'analyze'},output_validation:r.output_validation},onRefresh:()=>{},onError:e=>{throw e;}}));},{r:run,svg});
  await page.getByRole('tab',{name:'概览'}).click();const r=page.getByTestId('magus-generation-report');await r.waitFor();assert.equal(await r.locator('tbody tr').count(),2);assert.ok((await r.innerText()).includes(String(run.analysis.best_energy)));await r.getByRole('button',{name:'查看原生统计图'}).click();await r.getByTestId('magus-native-generation-plot').evaluate(el=>el.decode());
 });
 if(process.env.STUDIO_MAGUS_DFTB)for(const file of process.env.STUDIO_MAGUS_DFTB.split(';')){const r=JSON.parse(await fs.readFile(file,'utf8')),q=r.output_validation.dftb;await check('experience-magus-dftb-'+r.id,async page=>{assert.equal(r.status,'succeeded');await page.evaluate(async run=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run,onRefresh:()=>{},onError:e=>{throw e;}}));},r);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('dftb-results');await panel.getByRole('heading',{name:'DFTB+ '+q.version+' · SCC'}).waitFor();await panel.locator('summary').click();for(const f of q.frames){const cells=await panel.locator('tbody tr').nth(f.frame).locator('td').allTextContents();assert.deepEqual(cells.slice(2),[f.energy_eV.toFixed(7),f.max_force_eV_A.toFixed(6),String(f.iterations),f.scc_error.toExponential(2),f.sampled_gap_eV?.toFixed(5)??'—']);await panel.getByText((f.frame+1)+' · '+f.charges_e.map(x=>x.toFixed(6)).join(', ')+' e',{exact:true}).waitFor();}for(const digest of Object.values(q.sk_files))await panel.getByText(digest,{exact:true}).waitFor();await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'dftb-'+r.id+'.png'),animations:'disabled'});});}
 if(process.env.STUDIO_MAGUS_PRESSURE)for(const file of process.env.STUDIO_MAGUS_PRESSURE.split(';')){const r=JSON.parse(await fs.readFile(file,'utf8')),q=r.output_validation.pressure_report;await check('experience-magus-pressure-'+r.id,async page=>{assert.equal(r.status,'succeeded');await page.evaluate(async run=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run,onRefresh:()=>{},onError:e=>{throw e;}}));},r);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('pressure-results');await panel.getByRole('heading',{name:q.calculator.toUpperCase()+' · 外压与单点焓'}).waitFor();assert.equal(await panel.locator('strong').innerText(),`${q.observed.pressure_GPa} GPa`);for(const f of q.frames){const cells=panel.locator('tbody tr').nth(f.frame).locator('td');assert.deepEqual((await cells.allTextContents()).slice(4),[f.energy_eV.toFixed(7),f.pv_eV.toFixed(7),f.enthalpy_eV_atom.toFixed(7),f.internal_pressure_GPa.toFixed(5)]);}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'pressure-'+r.id+'.png'),animations:'disabled'});});}
 if(process.env.STUDIO_MAGUS_ANI){const r=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_ANI,'utf8')),q=r.output_validation.ani;await check('experience-magus-ani-'+r.id,async page=>{assert.equal(r.status,'succeeded');await page.evaluate(async run=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run,onRefresh:()=>{},onError:e=>{throw e;}}));},r);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('ani-results');await panel.getByRole('heading',{name:'ANI-1ccx · 分子单点计算'}).waitFor();await panel.getByText(q.runtime.resource_sha256,{exact:true}).waitFor();await panel.locator('summary').click();for(const f of q.frames){const main=panel.locator('table').first().locator('tbody tr').nth(f.frame);assert.equal(await main.locator('td').last().innerText(),f.sample_sd_eV.toFixed(6));const cells=panel.locator('table').last().locator('tbody tr').nth(f.frame).locator('td');assert.deepEqual((await cells.allTextContents()).slice(1),f.member_energies_eV.map(e=>e.toFixed(7)));}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'ani-'+r.id+'.png'),animations:'disabled'});});}
 if(process.env.STUDIO_MAGUS_QUIP)for(const file of process.env.STUDIO_MAGUS_QUIP.split(';')){const r=JSON.parse(await fs.readFile(file,'utf8')),q=r.output_validation.quip;await check('experience-magus-quip-'+r.id,async page=>{assert.equal(r.status,'succeeded');await page.evaluate(async run=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run,onRefresh:()=>{},onError:e=>{throw e;}}));},r);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('quip-results');if(q.model_family==='gap-distance-2b'){await panel.getByRole('heading',{name:'QUIP · GAP distance_2b'}).waitFor();const text=await panel.getByTestId('radial-gap-kernel').innerText();assert.ok(text.includes(String(q.sparse_count))&&text.includes(q.sparse_range_A.map(v=>v.toFixed(3)).join('–')));}await panel.getByText(q.model_sha256,{exact:true}).waitFor();await panel.getByText(q.runtime.implementation_sha256,{exact:true}).waitFor();await panel.getByText('逐原子势能分解',{exact:true}).click();let n=0;for(const f of q.frames){assert.equal(await panel.locator('table').first().locator('tbody tr').nth(f.frame).locator('td').nth(2).innerText(),f.energy_eV.toFixed(8));for(const [i,s] of f.symbols.entries()){const cells=panel.locator('table').nth(1).locator('tbody tr').nth(n++).locator('td');assert.equal(await cells.nth(2).innerText(),s);assert.equal(await cells.last().innerText(),f.site_eV[i].toFixed(8));}}await panel.getByText('逐原子势能分解',{exact:true}).click();await panel.locator('summary').last().click();assert.equal(await panel.locator('table').last().locator('tbody tr').nth(2).locator('td').nth(4).innerText(),q.frames[2].stress_eV_A3[3].toFixed(7));await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'quip-'+r.id+'.png'),animations:'disabled'});});}
 if(process.env.STUDIO_MAGUS_TERNARY)for(const file of process.env.STUDIO_MAGUS_TERNARY.split(';')){const r=JSON.parse(await fs.readFile(file,'utf8')),q=r.output_validation.ternary_summary;await check('experience-magus-ternary-'+r.id,async page=>{assert.equal(r.status,'succeeded');await page.evaluate(async run=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run,onRefresh:()=>{},onError:e=>{throw e;}}));},r);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('ternary-results');await panel.getByRole('heading',{name:q.elements.join('–')+' · 三元焓凸包'}).waitFor();const edges=new Set(q.facets_by_rank.flatMap(f=>[[f[0],f[1]],[f[1],f[2]],[f[2],f[0]]].map(e=>e.sort((a,b)=>a-b).join(':'))));assert.equal((await panel.getByTestId('phase-hull-edges').getAttribute('d')).split('M').length-1,edges.size);assert.equal(await panel.locator('circle').count(),q.rows.length);assert.equal(await panel.locator('tbody tr').count(),q.shown);for(const row of q.rows.slice(0,q.shown)){const cells=panel.locator('tbody tr').nth(row.rank-1).locator('td');assert.equal(await cells.nth(1).innerText(),`${row.source} [${row.frame+1}]`);assert.equal(await cells.nth(3).innerText(),row.counts.join(' : '));assert.equal(await cells.nth(6).innerText(),row.native_ehull.toFixed(6));assert.equal(await cells.nth(7).innerText(),row.raw_ehull.toFixed(6));assert.equal(await cells.last().innerText(),row.export??'—');}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'ternary-'+r.id+'.png'),animations:'disabled'});});}
 if(process.env.STUDIO_MAGUS_MOLECULES)for(const file of process.env.STUDIO_MAGUS_MOLECULES.split(';')){const run=JSON.parse(await fs.readFile(file,'utf8')),q=run.output_validation.molecular_geometry;await check('experience-magus-molecular-'+run.id,async page=>{
  assert.equal(run.status,'succeeded');await page.evaluate(async r=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run:r,onRefresh:()=>{},onError:e=>{throw e;}}));},run);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('magus-molecular-geometry');await panel.getByRole('heading',{name:'分子晶体几何'}).waitFor();await panel.locator('summary').click();for(const b of q.blocks)await panel.getByText(b.sha256,{exact:true}).waitFor();for(const f of q.frames){const cells=panel.locator('tbody tr').nth(f.frame).locator('td');assert.equal(await cells.nth(2).innerText(),f.counts.join(', ')+' / '+f.expected_counts.join(', '));assert.equal(await cells.nth(4).innerText(),f.closest_distinct_block_A.toFixed(4));assert.equal(await cells.nth(5).innerText(),f.spacegroup+' · '+f.symbol);if(q.formula_type==='var')assert.equal(await cells.nth(6).innerText(),f.unit_counts?f.unit_counts.join(', '):'不唯一 ('+f.compatible_unit_vectors+')');}if(q.formula_type==='var'){const p=panel.getByTestId('molecular-pool-summary');await p.getByText(JSON.stringify(q.formula_matrix),{exact:true}).waitFor();assert.ok((await p.innerText()).includes(q.observed_compositions.map(v=>'('+v.counts.join(', ')+') × '+v.frames).join('；')));}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'molecular-'+run.id+'.png'),animations:'disabled'});
 });}
 if(process.env.STUDIO_MAGUS_LAMMPS)for(const file of process.env.STUDIO_MAGUS_LAMMPS.split(';')){const r=JSON.parse(await fs.readFile(file,'utf8')),q=r.output_validation.lammps;await check('experience-magus-lammps-'+r.id,async page=>{
  assert.equal(r.status,'succeeded');await page.evaluate(async run=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run,onRefresh:()=>{},onError:e=>{throw e;}}));},r);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('lammps-results');await panel.getByRole('heading',{name:`LAMMPS · ${q.version} · ${q.pair_style??'lj/cut'}`}).waitFor();if(q.pair_style==='eam/alloy'){const pot=panel.getByTestId('lammps-eam-model');await pot.getByText(q.potential.sha256,{exact:true}).waitFor();assert((await pot.innerText()).includes(q.type_elements.map((s,i)=>`${i+1} = ${s}`).join('；')));assert((await pot.innerText()).includes(q.potential.elements.join(' / ')));}await panel.getByText('拉应力与原子顺序',{exact:true}).click();await panel.getByText('程序与模板',{exact:true}).click();await panel.getByText(q.program_sha256,{exact:true}).waitFor();await panel.getByText(q.libraries_sha256,{exact:true}).waitFor();for(const f of q.frames){const a=panel.locator('table').first().locator('tbody tr').nth(f.frame).locator('td'),b=panel.locator('table').last().locator('tbody tr').nth(f.frame).locator('td');assert.equal(await a.nth(2).innerText(),f.energy_eV.toFixed(8));assert.equal(await b.nth(4).innerText(),f.tensile_stress_GPa[3].toFixed(6));assert.equal(await b.last().innerText(),f.output_to_input.map(x=>x+1).join(', '));}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'lammps-'+r.id+'.png'),animations:'disabled'});
 });}
 if(process.env.STUDIO_MAGUS_CHGNET)for(const file of process.env.STUDIO_MAGUS_CHGNET.split(';')){const run=JSON.parse(await fs.readFile(file,'utf8')),q=run.output_validation.chgnet;await check('experience-magus-chgnet-'+run.id,async page=>{
  assert.equal(run.status,'succeeded');await page.evaluate(async r=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run:r,onRefresh:()=>{},onError:e=>{throw e;}}));},run);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('chgnet-results');await panel.getByRole('heading',{name:'CHGNet · 固定势单点计算'}).waitFor();await panel.locator('summary').first().click();await panel.getByText('模型预测局域磁矩的绝对值，不给出自旋方向或净磁化。',{exact:true}).waitFor();const tables=panel.locator('table');let n=0;for(const f of q.frames){assert.equal(await tables.nth(0).locator('tbody tr').nth(f.frame).locator('td').nth(2).innerText(),f.energy_eV.toFixed(6));for(const [i,s] of f.symbols.entries()){const cells=tables.nth(1).locator('tbody tr').nth(n++).locator('td');assert.equal(await cells.nth(2).innerText(),s);assert.equal(await cells.nth(3).innerText(),f.moment_magnitudes_muB[i].toFixed(6));}}await panel.locator('summary').nth(1).click();assert.equal(await tables.nth(2).locator('tbody tr').first().locator('td').nth(4).innerText(),q.frames[0].stress_eV_A3[3].toFixed(7));await panel.locator('summary').nth(1).click();await panel.locator('summary').last().click();await panel.getByText(q.runtime.sha256,{exact:true}).waitFor();await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'chgnet-'+run.id+'.png'),animations:'disabled'});
 });}
 if(process.env.STUDIO_MAGUS_KIM_SEARCH)for(const file of process.env.STUDIO_MAGUS_KIM_SEARCH.split(';')){const run=JSON.parse(await fs.readFile(file,'utf8')),q=run.output_validation.kim_search;await check('experience-magus-kim-search-'+run.id,async page=>{
  assert.equal(run.status,'succeeded');await page.evaluate(async r=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run:r,onRefresh:()=>{},onError:e=>{throw e;}}));},run);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('kim-search-results');await panel.getByRole('heading',{name:'OpenKIM · 结构搜索 · '+(q.variable_cell?'变胞弛豫':'定胞弛豫')}).waitFor();for(const g of q.generations){const gen=panel.getByTestId('kim-generation-'+g.generation);await gen.locator('summary').click();for(const [i,c] of g.candidates.entries()){const cells=gen.locator('tbody tr').nth(i).locator('td');assert.equal(await cells.nth(1).innerText(),c.parents.join(', ')||'—');assert.equal(await cells.nth(2).innerText(),c.enthalpy_eV_atom.toFixed(7));assert.equal(await cells.nth(3).innerText(),c.optimizer_fmax.toFixed(6));assert.equal(await cells.last().innerText(),c.converged?'已满足判据':'达到步数上限，未收敛');}if(g.generation===1)await gen.locator('summary').click();}await panel.getByText('历代最佳记录 · '+q.best.join(' → '),{exact:true}).waitFor();await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'kim-search-'+run.id+'.png'),animations:'disabled'});
 });}
 if(process.env.STUDIO_MAGUS_KIM)for(const file of process.env.STUDIO_MAGUS_KIM.split(';')){const run=JSON.parse(await fs.readFile(file,'utf8')),q=run.output_validation.kim;await check('experience-magus-kim-'+run.id,async page=>{
  assert.equal(run.status,'succeeded');await page.evaluate(async r=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run:r,onRefresh:()=>{},onError:e=>{throw e;}}));},run);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('kim-results');await panel.getByRole('heading',{name:'OpenKIM · '+(q.mode==='scf'?'固定势单点计算':q.variable_cell?'变胞弛豫':'定胞弛豫')}).waitFor();await panel.locator('summary').first().click();await panel.getByText(q.runtime.driver.sha256,{exact:true}).waitFor();await panel.locator('summary').last().click();for(const f of q.frames){const cells=panel.locator('table').first().locator('tbody tr').nth(f.frame).locator('td');assert.equal(await cells.nth(2).innerText(),f.energy_eV.toFixed(7));if(q.mode==='relax')assert.match(await cells.last().innerText(),f.converged?/已满足判据/:/未收敛/);assert.equal(await panel.locator('table').last().locator('tbody tr').nth(f.frame).locator('td').nth(4).innerText(),f.stress_eV_A3[3].toFixed(7));if(q.variable_cell){const c=panel.getByTestId('kim-cell-results').locator('tbody tr').nth(f.frame).locator('td');assert.equal(await c.nth(1).innerText(),f.optimizer_fmax.toFixed(7));assert.equal(await c.nth(2).innerText(),((f.final_volume_A3/f.initial_volume_A3-1)*100).toFixed(3));assert.equal(await c.nth(3).innerText(),f.max_stress_residual_GPa.toFixed(5));}}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'kim-'+run.id+'.png'),animations:'disabled'});
 });}
 if(process.env.STUDIO_MAGUS_LAYER)for(const file of process.env.STUDIO_MAGUS_LAYER.split(';')){const run=JSON.parse(await fs.readFile(file,'utf8')),q=run.output_validation.layer_geometry;await check('experience-magus-layer-geometry-'+q.group_family,async page=>{
  assert.equal(run.status,'succeeded');await page.evaluate(async r=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run:r,onRefresh:()=>{},onError:e=>{throw e;}}));},run);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('magus-layer-geometry');await panel.getByRole('heading',{name:'二维原子层几何'}).waitFor();const rows=panel.locator('tbody tr');assert.equal(await rows.count(),q.frames.length);for(const f of q.frames){const cells=rows.nth(f.frame).locator('td');assert.equal(await cells.nth(3).innerText(),f.thickness_A.toFixed(4));assert.equal(await cells.nth(4).innerText(),f.gap_A.toFixed(4));assert.equal(await cells.nth(5).innerText(),`${f.detected_layer_group} · ${f.symbol}`);}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'layers-'+q.group_family+'.png'),animations:'disabled'});
 });}
 if(process.env.STUDIO_MAGUS_MS_RELAX)for(const file of process.env.STUDIO_MAGUS_MS_RELAX.split(';')){const run=JSON.parse(await fs.readFile(file,'utf8')),q=run.output_validation.mattersim;await check('experience-magus-ms-relax-'+run.id,async page=>{
  await page.evaluate(async r=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run:r,onRefresh:()=>{},onError:e=>{throw e;}}));},run);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('mattersim-results');await panel.getByRole('heading',{name:`MatterSim ${q.runtime.version} · ${q.variable_cell?'变胞弛豫':'定胞弛豫'}`}).waitFor();const opt=panel.getByTestId('mattersim-optimization');for(const [i,f] of q.frames.entries()){const cells=opt.locator('tbody tr').nth(i).locator('td');assert.equal(await cells.nth(1).innerText(),`${f.steps} / ${f.max_steps}`);assert.equal(await cells.nth(2).innerText(),f.converged?'已满足判据':'达到步数上限，未收敛');assert.equal(await cells.nth(3).innerText(),f.optimizer_fmax.toFixed(6));assert.equal(await cells.nth(5).innerText(),f.max_stress_residual_GPa.toFixed(4));}await opt.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'ms-relax-'+run.id+'.png'),animations:'disabled'});
 });}
 if(process.env.STUDIO_MAGUS_MATTERSIM)await check('experience-magus-mattersim-gpu',async page=>{
  const run=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_MATTERSIM,'utf8')),q=run.output_validation.mattersim;assert.equal(run.status,'succeeded');await page.evaluate(async r=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run:r,onRefresh:()=>{},onError:e=>{throw e;}}));},run);await page.getByRole('tab',{name:'概览'}).click();await page.locator('.detail-meta').getByText('GPU 编号 '+run.gpu,{exact:true}).waitFor();const panel=page.getByTestId('mattersim-results');await panel.getByRole('heading',{name:`MatterSim ${q.runtime.version} · 固定势单点计算`}).waitFor();await panel.getByText(q.model_sha256,{exact:true}).waitFor();await panel.locator('summary').click();const energy=panel.locator('table').first().locator('tbody tr'),stress=panel.locator('table').last().locator('tbody tr');for(const f of q.frames){await energy.nth(f.frame).getByText(f.energy_eV.toFixed(6),{exact:true}).waitFor();assert.equal(await stress.nth(f.frame).locator('td').nth(4).innerText(),f.stress_eV_A3[3].toFixed(6));}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'mattersim-'+run.id+'.png'),animations:'disabled'});
 });
 if(process.env.STUDIO_MAGUS_BINARY_HULL)for(const file of process.env.STUDIO_MAGUS_BINARY_HULL.split(';')){
  const {ended:run}=JSON.parse(await fs.readFile(file,'utf8'));await check('experience-magus-binary-hull-'+run.id,async page=>{
   await page.evaluate(async r=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run:r,onRefresh:()=>{},onError:e=>{throw e;}}));},run);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('binary-hull-results'),q=run.output_validation.binary_hull;await panel.getByRole('heading',{name:'Al–Cu · 二元变组成搜索'}).waitFor();assert.equal(await panel.locator('svg circle').count(),q.pooled.length);await panel.getByText(q.sampled_both_endmembers?'形成焓以本次采样的两个纯元素最低焓为参照。':'未采到两个纯元素端元，仅报告采样范围内的凸包距离。',{exact:true}).waitFor();const gen=panel.locator('details').first(),g=q.generations[0];await gen.locator('summary').click();if(g.artificial_reference_calls)await gen.getByText('原生算法曾因组成不足加入人工参考点。 × '+g.artificial_reference_calls,{exact:true}).waitFor();assert.equal(await gen.getByRole('columnheader',{name:'形成焓',exact:true}).count(),q.sampled_both_endmembers?1:0);for(const [i,c] of g.good.entries()){const cells=gen.locator('tbody tr').nth(i).locator('td');assert.equal(await cells.nth(2).innerText(),c.native_ehull.toFixed(6));assert.equal(await cells.nth(3).innerText(),q.pooled.find(x=>x.id===c.id).pooled_ehull.toFixed(6));}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'binary-hull-'+run.id+'.png'),animations:'disabled'});
  });
 }
 if(process.env.STUDIO_MAGUS_XTB)await check('experience-magus-xtb',async page=>{
  for(const key of ['scf-GFN2-xTB-None-35','scf-GFN2-xTB-water-35','relax-GFN2-xTB-None-35','relax-GFN2-xTB-None-1']){
   const r=JSON.parse(await fs.readFile(path.join(process.env.STUDIO_MAGUS_XTB,key+'-run.json'),'utf8'));assert.equal(r.status,'succeeded');await page.evaluate(async run=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{key:run.id,connected:false,run,onRefresh:()=>{},onError:e=>{throw e;}}));},r);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('xtb-results'),q=r.output_validation.xtb;await panel.getByRole('heading',{name:`xtb-python ${q.runtime_version} · ${q.method} · ${q.mode}`}).waitFor();assert.match(await panel.innerText(),new RegExp('溶剂 · '+q.options.solvent));for(const f of q.frames){const row=panel.locator('tbody tr').nth(f.frame);assert.equal(await row.locator('td').nth(1).innerText(),String(f.charge_e));assert.equal(await row.locator('td').nth(2).innerText(),String(f.unpaired_electrons));await row.getByText(f.energy_eV.toFixed(8),{exact:true}).waitFor();if(q.mode==='relax')await row.getByText(`${f.steps} · ${f.force_converged?'满足力判据':'未满足力判据'} (${f.force_threshold_eV_A} eV/Å)`,{exact:true}).waitFor();}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'xtb-'+r.id+'.png'),animations:'disabled'});
  }
 });
 if(process.env.STUDIO_MAGUS_TB_SEARCH)await check('experience-magus-tblite-search',async page=>{
  for(const file of process.env.STUDIO_MAGUS_TB_SEARCH.split(';')){const {ended}=JSON.parse(await fs.readFile(file,'utf8'));assert.equal(ended.status,'succeeded');await page.evaluate(async run=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{key:run.id,connected:false,run,onRefresh:()=>{},onError:e=>{throw e;}}));},ended);await page.getByRole('tab',{name:'概览'}).click();const p=page.getByTestId('tblite-search-results'),r=ended.output_validation.tblite_search,g=r.generations.at(-1);await p.getByRole('heading',{name:`TBLite ${r.runtime_version} · ${r.method} · 结构搜索`}).waitFor();const panel=p.locator('details').nth(g.generation-1);await panel.locator('summary').click();for(const c of g.candidates){const row=panel.getByRole('row').filter({has:page.getByRole('cell',{name:c.id,exact:true})});await row.getByText(c.enthalpy_eV_atom.toFixed(6),{exact:true}).waitFor();await row.getByText(`${c.steps} · ${c.force_converged?'满足力判据':'未满足力判据'}`,{exact:true}).waitFor();}await p.getByText(`历代最佳记录 · ${r.best.join(' → ')}`,{exact:true}).waitFor();await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'tblite-search-'+ended.id+'.png'),animations:'disabled'});}
 });
 if(process.env.STUDIO_MAGUS_TBLITE)await check('experience-magus-tblite',async page=>{
  for(const name of ['scf-GFN1-xTB-50','relax-GFN2-xTB-50','relax-GFN2-xTB-1']){const run=JSON.parse(await fs.readFile(path.join(process.env.STUDIO_MAGUS_TBLITE,name+'-run.json'),'utf8'));assert.equal(run.status,'succeeded');await page.evaluate(async r=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run:r,onRefresh:()=>{},onError:e=>{throw e;}}));},run);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('tblite-results'),q=run.output_validation.tblite;await panel.getByRole('heading',{name:`TBLite ${q.runtime_version} · ${q.method} · ${q.mode}`}).waitFor();for(const [i,r] of q.frames.entries()){const row=panel.locator('tbody tr').nth(i);await row.getByText(r.energy_eV.toFixed(8),{exact:true}).waitFor();if(q.mode==='relax')assert.match(await row.innerText(),new RegExp(r.force_converged?'· 满足力判据':'· 未满足力判据'));}if(q.mode==='relax')await panel.screenshot({path:path.join(out,name+'.png')});}
 });
 if(process.env.STUDIO_MAGUS_QE_TRAINING)await check('experience-magus-qe-training',async page=>{
  const {ended,qe_training:q}=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_QE_TRAINING,'utf8'));assert.equal(ended.status,'succeeded');await page.evaluate(async run=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');window.testRoot.render(window.React.createElement(Detail,{connected:false,run,onRefresh:()=>{},onError:e=>{throw e;}}));},ended);await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('qe-training-results');for(const g of q.rounds){const row=panel.getByTestId('qe-training-round-'+g.round);assert.match(await row.locator('summary').innerText(),new RegExp(`${g.returned} / ${g.added.length} / ${g.dataset_frames}`));}const g=q.rounds.at(-1),row=panel.getByTestId('qe-training-round-'+g.round);await row.locator('summary').click();await row.getByText(g.used_model_sha256,{exact:true}).waitFor();await row.getByText(g.model_sha256,{exact:true}).waitFor();if(q.reference_correction==='DFTRelax'){await panel.getByRole('heading',{name:'ML 搜索 · QE 弛豫末态与 GPU 训练'}).waitFor();for(const r of g.references.filter(a=>a.added))await row.getByTestId('qe-training-terminal-labels').getByText(new RegExp(r.max_displacement_A.toFixed(5))).waitFor();}await panel.screenshot({path:path.join(out,'qe-training.png')});
 });
 if(process.env.STUDIO_MAGUS_TRAINING)await check('experience-magus-trained-model-receipt',async page=>{
  const {cases:[run]}=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_TRAINING,'utf8'));assert.equal(run.status,'passed');
  await page.evaluate(async r=>{const {default:Detail}=await import('/frontend/features/runs/RunDetail.tsx');
   window.testRoot.render(window.React.createElement(Detail,{connected:false,run:{engine:'magus.search',id:r.run_id,directory:r.directory,created_at:r.exit.started_at,name:'MAGUS search -m',status:'succeeded',gpu:0,max_seconds:90,validation:{status:'passed'},inputs:{},parameters:{train_nep:true},output_validation:r.output_validation},onRefresh:()=>{},onError:e=>{throw e;}}));},run);
  await page.getByRole('tab',{name:'概览'}).click();const panel=page.getByTestId('magus-trained-model');
  await panel.getByText(run.training.model_sha256,{exact:true}).waitFor();assert((await panel.innerText()).includes(`训练轮数：${run.training.rounds} · 标注结构数：${run.training.labeled_frames}`));
  await panel.screenshot({path:path.join(out,'magus-trained-model.png')});
 });
 if(process.env.STUDIO_MAGUS_FRAMES)await check('experience-magus-collected-search-frames',async page=>{
  // Replay the exact Worker API receipts produced by magus-queue-smoke; no mock coordinates or energies.
  const evidence=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_FRAMES,'utf8'));
  const {collection,observations}=evidence;assert(observations.length>=2,'At least two observed frames needed to test navigation');
  await page.evaluate(({collection,observations})=>{
   const name='simulation/final-generation.traj';window.__test.responses={
    '/api/cluster/collect':({data})=>{if(data.run_id!==collection.run)throw Error('Unexpected collection');return collection;},
    '/api/cluster/result':({data})=>{if(data.run_id!==collection.run||data.name!==name||!Number.isInteger(data.frame))throw Error('Unexpected result');return observations[data.frame];}};
   return window.renderTest('ClusterResults',{run:{id:collection.run,status:'succeeded'},onError:e=>{throw e;}});
  },evidence);
  await page.getByTestId('collect-cluster-results').click();await page.getByRole('button',{name:'查看末代结构',exact:true}).click();
  const viewer=page.getByTestId('magus-frame-viewer');await viewer.locator('canvas').waitFor();
  for(let i=0;i<2;i++){
   if(i)await viewer.getByRole('button',{name:'下一帧',exact:true}).click();
   await viewer.getByText(`${i+1} / ${observations.length}`,{exact:true}).waitFor();
   await viewer.getByText(`${observations[i].structure.energy_eV} eV`,{exact:true}).waitFor();
   assert((await viewer.locator('canvas').boundingBox()).height>100);
  }
  await viewer.getByText('本次计算使用的势文件',{exact:true}).click();await viewer.getByText(observations[1].models[0].sha256,{exact:true}).waitFor();
  await viewer.screenshot({path:path.join(out,'magus-search-result.png')});
  const reads=await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.request').map(c=>c.data));
  assert.deepEqual(reads.filter(c=>c.target==='/api/cluster/result').map(c=>c.data.frame),[0,1]);assert(!reads.some(c=>c.target.includes('submit')));
 });
 const settle=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 await check('experience-materials-search-before-environment',async page=>{
  await page.evaluate(async()=>{
   const {MaterialsProjectSearch}=await import('/frontend/features/assets/MaterialsProject.tsx');
   document.getElementById('root').style.cssText='padding:24px;color:var(--text);background:var(--bg);height:100vh;overflow:auto';
   window.__test.mpCalls=[];const original=window.studio.invoke;
   window.studio.invoke=async(method,data)=>{if(method==='materials.search'){window.__test.mpCalls.push(data);return new Promise((resolve,reject)=>{window.finishMp=window.__test.mpCalls.length===1?()=>reject(Error('Synthetic search unavailable')):()=>resolve({documents:[{material_id:'mp-demo',formula:'CuNi',n_atoms:2,symmetry:{symbol:'synthetic'}}]});});}return original(method,data);};
   window.renderWithProviders(window.React.createElement(MaterialsProjectSearch,{worker:true,workerScope:'synthetic',projectId:'project',environments:[{id:'env-a',name:'Environment A'},{id:'env-b',name:'Environment B'}],onSaved:()=>{},onError:error=>{throw error;}}));
  });
  const query=page.getByPlaceholder('Li3PS4 / mp-149'),action=page.getByRole('search').getByRole('button');
  await query.fill('CuNi');const actionBefore=await action.boundingBox();await captureTransition(page,{from:'work.asset_search',to:'work.mp_searching',button:'搜索结构',action:async()=>{
    await query.press('Enter');await page.getByRole('button',{name:'搜索中…',exact:true}).waitFor();
  }});
  await captureTransition(page,{from:'work.mp_searching',to:'work.mp_search_error',button:'查询失败',action:async()=>{
    await page.evaluate(()=>window.finishMp());await page.getByRole('button',{name:'重新搜索',exact:true}).waitFor();
  }});
  assert.equal(await page.getByRole('button',{name:/^(重新搜索|搜索结构)$/}).count(),1);
  const actionAfter=await action.boundingBox();assert.equal(actionAfter.y,actionBefore.y);
  assert.equal(await query.inputValue(),'CuNi');await captureTransition(page,{from:'work.mp_search_error',to:'work.mp_searching',button:'重新搜索',action:async()=>{
    await action.click();await page.getByRole('button',{name:'搜索中…',exact:true}).waitFor();
  }});
  await captureTransition(page,{from:'work.mp_searching',to:'work.mp_candidates',button:'查询返回候选',action:async()=>{
    await page.evaluate(()=>window.finishMp());await page.getByText('CuNi · mp-demo',{exact:true}).waitFor();
  }});assert.equal(await page.getByRole('button',{name:'导入并校验',exact:true}).isEnabled(),false);
  for(const id of ['env-a','env-b']){await page.getByLabel('检查环境',{exact:true}).selectOption(id);assert.equal(await page.getByText('CuNi · mp-demo',{exact:true}).isVisible(),true);assert.equal(await page.getByRole('button',{name:'导入并校验',exact:true}).isEnabled(),true);}
  assert.equal(await page.evaluate(()=>window.__test.mpCalls.length),2);
  await page.screenshot({path:path.join(out,'experience-materials-search-before-environment.png')});
 });
 await check('experience-structure-view-survives-frame-and-reopen',async page=>{
  await page.evaluate(async()=>{
   const {Structure}=await import('/frontend/ui/widgets.tsx');const {useState,createElement:h}=window.React;
   const {observeStructureViews}=await import('/tests/helpers/three-viewer-probe.mjs');window.__test.structureViews=observeStructureViews();
   const data={positions:[[0,0,0],[2,0,0],[0,2,0],[0,0,2]],symbols:['Cu','Ni','Mg','O'],cell:[[4,0,0],[0,4,0],[0,0,4]],n_atoms:4};
   document.getElementById('root').style.cssText='padding:24px;max-width:1000px;margin:auto;color:var(--text);background:var(--bg);height:100vh;overflow:auto';
   function Fixture(){const[frame,setFrame]=useState(0),[open,setOpen]=useState(true);return h('div',{},h('h2',{},'结构查看 · 合成界面样例'),h('div',{className:'button-row'},h('button',{className:'button',onClick:()=>setFrame(frame+1)},'下一帧'),h('button',{className:'button',onClick:()=>setOpen(!open)},open?'关闭预览':'重新打开预览')),open?h('section',{className:'structure-card',style:{height:480}},h(Structure,{data:frame%2?{...data,positions:[[0,0,0],[3,0,0],[0,2.5,0],[0,0,1.5],[1,1,1]],symbols:[...data.symbols,'Li'],cell:[[5,0,0],[1,4,0],[0,0,3]],n_atoms:5}:data,viewKey:'synthetic-trajectory'})):h('p',{},'预览已关闭'));}
   window.testRoot.render(h(Fixture));
  });
  const canvas=page.locator('.structure canvas');await canvas.waitFor();
  const capture=async count=>{
   await page.waitForFunction(count=>window.__test.structureViews.read(document.querySelector('.structure canvas'))?.count===count,count,{polling:25});
   return canvas.evaluate(node=>window.__test.structureViews.read(node));
  };
  const colors=await page.locator('.structure-legend i').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).backgroundColor));assert.equal(new Set(colors).size,4);
  try{
   const initial=await capture(4),box=await canvas.boundingBox();
   await page.mouse.move(box.x+box.width*.55,box.y+box.height*.5);await page.mouse.down();await page.mouse.move(box.x+box.width*.75,box.y+box.height*.7,{steps:12});await page.mouse.up();
   const rotated=await capture(4);assert.notDeepEqual(rotated.view.orientation,initial.view.orientation);
   await page.mouse.wheel(0,-200);
   await page.waitForFunction(initial=>JSON.stringify(window.__test.structureViews.read(document.querySelector('.structure canvas'))?.view.position)!==JSON.stringify(initial),rotated.view.position,{polling:25});
   const before=await capture(4);await canvas.evaluate(node=>{window.__test.originalCanvas=node;});
   await page.getByRole('button',{name:'下一帧',exact:true}).click();
   const changed=await capture(5);
   assert.equal(await canvas.evaluate(node=>window.__test.originalCanvas===node),true,'retain the WebGL renderer between frames');
   assert.notDeepEqual(changed.transforms,before.transforms);assert.notDeepEqual(changed.cell,before.cell);assert.deepEqual(changed.view,before.view);
   await page.getByRole('button',{name:'关闭预览',exact:true}).click();await page.getByText('预览已关闭',{exact:true}).waitFor();
   await page.getByRole('button',{name:'重新打开预览',exact:true}).click();assert.deepEqual(await capture(5),changed,'reopening restores the user view');
   await page.getByRole('button',{name:'下一帧',exact:true}).click();assert.deepEqual(await capture(4),before,'switching back retains the rotated and zoomed view');
   await page.getByRole('button',{name:'重置视角',exact:true}).click();assert.notDeepEqual((await capture(4)).view,before.view,'explicit reset changes the rotated view');
   await page.screenshot({path:path.join(out,'experience-structure-view-survives-frame-and-reopen.png')});
  }finally{await page.evaluate(()=>window.__test.structureViews.restore());}
 });
 await check('experience-structure-frame-reuses-position-and-element-objects',async page=>{
  await page.evaluate(async()=>{
   const {Structure}=await import('/frontend/ui/widgets.tsx');
   const {useState,createElement:h}=window.React;
   const symbols=Array.from({length:72},(_,i)=>i%2?'Cu':'Xx');
   function Fixture(){
    const [frame,setFrame]=useState(0);
    const positions=symbols.map((_,i)=>[i%6,Math.floor(i/6),frame+(i%3)*frame]);
    return h('section',{className:'structure-card',style:{height:480}},
     h('button',{onClick:()=>setFrame(value=>value+1)},'推进夹具帧'),
     h(Structure,{data:{positions,symbols:[...symbols],cell:[],n_atoms:symbols.length},viewKey:'repeat-element-fixture'}));
   }
   window.testRoot.render(h(Fixture));
  });
  await page.locator('.structure canvas').waitFor();
  await page.evaluate(async()=>{const {observeAtomUpdates}=await import('/tests/helpers/three-viewer-probe.mjs');window.__test.atomProbe=observeAtomUpdates();});
  try{
   for(let frame=1;frame<=2;frame++){
    await page.getByRole('button',{name:'推进夹具帧',exact:true}).click();
    await page.waitForFunction(()=>window.__test.atomProbe.count===72);
    assert.deepEqual(await page.evaluate(()=>window.__test.atomProbe.snapshot(72)),{
     atoms:72,centerVectors:1,offsetVectors:1,offsets:72,colorObjects:2,sharedVector:true,reusedCenter:frame===2,reusedVector:frame===2
    });
   }
  }finally{await page.evaluate(()=>window.__test.atomProbe.restore());}
  assert.deepEqual(await page.locator('.structure-legend span').allTextContents(),['Xx · 36','Cu · 36']);
 });
 await check('experience-chart-range-survives-appearance-and-reopen',async page=>{
  await page.evaluate(async()=>{
   const {Chart}=await import('/frontend/ui/widgets.tsx');const{useState,createElement:h}=window.React;
   const text='# time temperature energy\n'+Array.from({length:100},(_,i)=>`${i} ${300+Math.sin(i/7)*5} ${40+Math.cos(i/8)*3}`).join('\n');
   document.getElementById('root').style.cssText='padding:24px;max-width:1100px;margin:auto;color:var(--text);background:var(--bg);height:100vh;overflow:auto';
   function Fixture(){const[open,setOpen]=useState(true),[source,setSource]=useState('file-a');return h('div',{},h('h2',{},'曲线查看 · 合成界面样例'),h('div',{className:'button-row'},h('button',{className:'button',onClick:()=>{document.documentElement.dataset.theme='light';document.documentElement.style.setProperty('--ui-min-font','16px');window.dispatchEvent(new Event('studio:appearance'));}},'浅色与大字体'),h('button',{className:'button',onClick:()=>setOpen(!open)},open?'关闭曲线':'重新打开曲线'),h('button',{className:'button',onClick:()=>setSource('file-b')},'另一份文件')),open?h('section',{style:{height:520}},h(Chart,{text,name:'thermo.out',viewKey:source})):h('p',{},'曲线已关闭'));}
   window.testRoot.render(h(Fixture));
  });
  const ready=()=>page.waitForFunction(()=>{const host=document.querySelector('.chart');return host&&window.testChart(host)?.getOption()?.series?.length===2;},undefined,{polling:25});
  await page.locator('.chart canvas').waitFor();await ready();
  const box=await page.locator('.chart').boundingBox();await page.mouse.click(box.x+50,box.y+18);
  await page.waitForFunction(()=>Object.values(window.testChart(document.querySelector('.chart')).getOption().legend[0].selected).some(v=>v===false));
  await page.mouse.move(box.x+box.width*.55,box.y+box.height*.5);await page.mouse.wheel(0,-300);
  await page.waitForFunction(()=>{const z=window.testChart(document.querySelector('.chart')).getOption().dataZoom[0];return z.end-z.start<99;});
  const capture=()=>page.evaluate(()=>{const chart=window.testChart(document.querySelector('.chart')),o=chart.getOption();return {id:chart.id,start:o.dataZoom[0].start,end:o.dataZoom[0].end,selected:o.legend[0].selected};});
  const before=await capture();await page.getByRole('button',{name:'浅色与大字体',exact:true}).click();
  await page.waitForFunction(()=>window.testChart(document.querySelector('.chart'))?.getOption()?.textStyle?.fontSize>=16,undefined,{polling:25});
  assert.deepEqual(await capture(),before,'appearance updates keep the instance, range and legend');
  await page.getByRole('button',{name:'关闭曲线',exact:true}).click();await page.getByText('曲线已关闭',{exact:true}).waitFor();await page.getByRole('button',{name:'重新打开曲线',exact:true}).click();await ready();
  const reopened=await capture();assert.notEqual(reopened.id,before.id);assert.deepEqual({...reopened,id:before.id},before);
  await page.getByRole('button',{name:'另一份文件',exact:true}).click();
  await page.waitForFunction(id=>{const chart=window.testChart(document.querySelector('.chart'));return chart?.id!==id&&chart?.getOption()?.series?.length===2;},reopened.id,{polling:25});
  const other=await capture();assert.equal(other.start,0);assert.equal(other.end,100);assert(!Object.values(other.selected).includes(false));
  await page.screenshot({path:path.join(out,'experience-chart-range-survives-appearance-and-reopen.png')});
 });
 await check('experience-chart-resize-bursts-share-a-frame-and-cancel-on-close',async page=>{
  await page.evaluate(async()=>{
   const {Chart}=await import('/frontend/ui/widgets.tsx'),{useState,createElement:h}=window.React;
   const OriginalObserver=window.ResizeObserver,raf=window.requestAnimationFrame.bind(window),cancel=window.cancelAnimationFrame.bind(window);
   const queued=new Map();let nextId=-1,duringNotify=false;
   const fixture=window.__test.resizeProbe={cancelled:0,disconnected:0,resizes:0,patches:0,queued};
   window.requestAnimationFrame=callback=>{
    if(!duringNotify)return raf(callback);
    const id=nextId--;queued.set(id,callback);return id;
   };
   window.cancelAnimationFrame=id=>{if(queued.delete(id))fixture.cancelled++;else cancel(id);};
   window.ResizeObserver=class extends OriginalObserver{
    constructor(callback){super(callback);this.callback=callback;}
    observe(host,options){
     if(!host.matches('.chart')){super.observe(host,options);return;}
     this.chartHost=host;
     fixture.notify=(width,count)=>{
      host.style.width=width+'px';duringNotify=true;
      try{for(let i=0;i<count;i++)this.callback([],this);}finally{duringNotify=false;}
     };
    }
    disconnect(){if(this.chartHost)fixture.disconnected++;super.disconnect();}
   };
   fixture.flush=()=>{for(const [id,callback] of queued){queued.delete(id);callback(performance.now());}};
   document.getElementById('root').style.cssText='width:960px;padding:24px';
   function Fixture(){
    const[open,setOpen]=useState(true);
    return h('section',{},h('button',{onClick:()=>setOpen(false)},'关闭测试图表'),open&&h(Chart,{text:'# time value\n0 1\n1 2\n2 3',name:'resize.out'}));
   }
   window.testRoot.render(h(Fixture));
  });
  await page.locator('.chart canvas').waitFor();
  await page.waitForFunction(()=>window.testChart(document.querySelector('.chart'))?.getOption()?.xAxis?.length===1&&window.__test.resizeProbe.notify);
  const first=await page.evaluate(()=>{
   const f=window.__test.resizeProbe,chart=f.chart=window.testChart(document.querySelector('.chart'));
   const resize=chart.resize,option=chart.setOption;
   chart.resize=function(...args){f.resizes++;return resize.apply(this,args);};
   chart.setOption=function(...args){f.patches++;return option.apply(this,args);};
   f.notify(310,4);
   return {resizes:f.resizes,patches:f.patches,queued:f.queued.size};
  });
  assert.deepEqual(first,{resizes:0,patches:0,queued:1});
  const result=await page.evaluate(()=>{
   const f=window.__test.resizeProbe;
   f.flush();const first={resizes:f.resizes,patches:f.patches,width:f.chart.getWidth(),ticks:f.chart.getOption().xAxis[0].splitNumber};
   f.notify(311,3);f.flush();
   const second={resizes:f.resizes,patches:f.patches,width:f.chart.getWidth(),ticks:f.chart.getOption().xAxis[0].splitNumber};
   f.notify(600,2);
   return {first,second,queued:f.queued.size};
  });
  assert.deepEqual(result,{first:{resizes:1,patches:1,width:310,ticks:3},second:{resizes:2,patches:1,width:311,ticks:3},queued:1});
  await page.getByRole('button',{name:'关闭测试图表',exact:true}).click();
  await page.waitForFunction(()=>window.__test.resizeProbe.chart.isDisposed(),undefined,{polling:25});
  assert.deepEqual(await page.evaluate(()=>{
   const f=window.__test.resizeProbe;f.flush();return {resizes:f.resizes,patches:f.patches,queued:f.queued.size,cancelled:f.cancelled,disconnected:f.disconnected,disposed:f.chart.isDisposed()};
  }),{resizes:2,patches:1,queued:0,cancelled:1,disconnected:1,disposed:true});
 });
 await check('experience-structure-cell-follows-theme-without-reset',async page=>{
  await page.evaluate(async()=>{
   const {Structure}=await import('/frontend/ui/widgets.tsx'),{observeStructureViews}=await import('/tests/helpers/three-viewer-probe.mjs'),h=window.React.createElement;
   window.__test.structureViews=observeStructureViews();
   document.documentElement.dataset.theme='dark';
   const root=document.getElementById('root');root.style.cssText='padding:24px;max-width:900px;background:var(--bg)';
   const appear=theme=>{document.documentElement.dataset.theme=theme;window.dispatchEvent(new Event('studio:appearance'));};
   window.testRoot.render(h('section',{},h('button',{onClick:()=>appear('light')},'浅色外观'),h('button',{onClick:()=>appear('dark')},'深色外观'),
    h('section',{className:'structure-card',style:{height:430}},h(Structure,{data:{n_atoms:2,positions:[[0,0,0],[1,1,1]],symbols:['Cu','O'],cell:[[4,0,0],[0,4,0],[0,0,4]]},viewKey:'theme-cell-fixture'}))));
  });
  const canvas=page.locator('.structure canvas');await canvas.waitFor();
  const capture=()=>canvas.evaluate(node=>({scene:window.__test.structureViews.read(node),background:getComputedStyle(document.getElementById('root')).backgroundColor.match(/\d+/g).map(Number)}));
  const contrast=({scene,background})=>{
   const color=scene.cellAppearance.color.match(/../g).map(value=>parseInt(value,16)),alpha=scene.cellAppearance.opacity;
   const displayed=color.map((value,i)=>alpha*value+(1-alpha)*background[i]);
   const luminance=channels=>channels.map(v=>{const n=v/255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
   const values=[luminance(displayed),luminance(background)];return (Math.max(...values)+.05)/(Math.min(...values)+.05);
  };
  try{
   await page.waitForFunction(()=>window.__test.structureViews.read(document.querySelector('.structure canvas'))?.cellAppearance,undefined,{polling:25});
   const before=await capture();await canvas.evaluate(node=>window.__test.originalCanvas=node);
   assert(contrast(before)>=4.5);
   await page.getByRole('button',{name:'浅色外观',exact:true}).press('Enter');
   const light=await capture();assert(contrast(light)>=4.5);assert.notEqual(light.scene.cellAppearance.color,before.scene.cellAppearance.color);
   assert.deepEqual({...light.scene,cellAppearance:before.scene.cellAppearance},before.scene);
   assert.equal(await canvas.evaluate(node=>window.__test.originalCanvas===node),true);
   await page.getByRole('button',{name:'深色外观',exact:true}).press('Enter');assert.deepEqual(await capture(),before);
   await page.screenshot({path:path.join(out,'experience-structure-cell-follows-theme.png')});
  }finally{await page.evaluate(()=>window.__test.structureViews.restore());}
 });

 await check('experience-monaco-artifact-theme-and-computed-font-stay-live',async page=>{
  await page.evaluate(()=>{
   const f=window.__test,style=document.createElement('style');document.head.append(style);
   f.editorAppearance=(theme,base,min)=>{
    document.documentElement.dataset.theme=theme;
    style.textContent=`:root { --editor-font-size:${base}; --ui-min-font:${min}px; }`;
    window.dispatchEvent(new Event('studio:appearance'));
   };
   f.editorAppearance('dark',10,11);
   f.responses={'/api/run/collect':()=>({run:f.run.id,artifacts:[{name:'numbers.txt',size:14}]}),'/api/run/file':()=>({text:'41 42\n43 44\n',offset:12,size:12})};
   return window.renderTest('RunDetail',{run:{...f.run,status:'succeeded'},connected:true,onRefresh:()=>{},onError:error=>{throw error;}});
  });
  await page.getByRole('tab',{name:'结果',exact:true}).click();
  await page.locator('.file-list').getByRole('button',{name:/numbers\.txt/}).click();
  const editor=page.locator('.artifact-preview .monaco-editor');
  await editor.locator('.view-lines').getByText(/41/).waitFor();
  const snapshot=()=>editor.evaluate(node=>({
   dark:node.classList.contains('vs-dark'),light:node.classList.contains('vs'),
   font:getComputedStyle(node.querySelector('.view-lines')).fontSize,
   background:getComputedStyle(node.querySelector('.monaco-editor-background')).backgroundColor,
   lineNumber:getComputedStyle(node.querySelector('.line-numbers:not(.active-line-number)')).color,
   text:node.querySelector('.view-lines').textContent,
  }));
  const start=await snapshot();assert.equal(start.dark,true);assert.equal(start.font,'10px');
  await editor.evaluate(node=>window.__test.originalEditor=node);
  await page.evaluate(()=>window.__test.editorAppearance('light',24,18));
  const light=await snapshot();assert.equal(light.light,true);assert.equal(light.font,'24px');
  const colors=await editor.evaluate(node=>{
   const probe=document.createElement('span');node.append(probe);
   probe.style.background='var(--surface-sunken)';probe.style.color='var(--text-subtle)';
   const style=getComputedStyle(probe),result={background:style.backgroundColor,lineNumber:style.color};
   probe.remove();return result;
  });
  assert.equal(light.background,colors.background);assert.equal(light.lineNumber,colors.lineNumber);
  assert.equal(light.text,start.text);assert.equal(await editor.evaluate(node=>window.__test.originalEditor===node),true);
  await page.evaluate(()=>window.__test.editorAppearance('dark',17,18));
  const dark=await snapshot();assert.equal(dark.dark,true);assert.equal(dark.font,'17px');assert.equal(dark.background,start.background);
 });

 await check('experience-run-log-retains-tail-and-evidence-boundary-after-overflow',async page=>{
  await page.evaluate(async()=>{
   const {default:RunDetail}=await import('/frontend/features/runs/RunDetail.tsx');
   const {EvidenceConversation}=await import('/frontend/features/conversations/EvidenceSelection.tsx');
   const {LOG_LIMIT}=await import('/frontend/features/runs/log-buffer.mjs');
   const h=window.React.createElement,f=window.__test;
   const probe=f.logRetention={text:'first log line\n',large:Array.from({length:20000},(_,i)=>`step=${String(i).padStart(6,'0')} temperature[K]=300.5 total_energy[eV]=-12.3 value=synthetic\n`).join(''),
    latest:'end of synthetic log\n',limit:LOG_LIMIT,emptyReads:0};
   f.responses={'/api/run/log':({data})=>{
    if(data.run_id!==f.run.id)throw Error('Unexpected log ownership');
    const offset=Math.min(data.offset+256*1024,probe.text.length),text=probe.text.slice(data.offset,offset);
    if(!text)probe.emptyReads++;
    return {offset,text};
   }};
   window.renderWithProviders(h(EvidenceConversation.Provider,{value:{provider:'codex',threadId:'synthetic-log-owner',name:'Synthetic log conversation'}},
    h(RunDetail,{run:{...f.run,status:'running'},connected:true,onRefresh:()=>{},onError:cause=>{throw cause;}})));
  });
  const log=page.locator('pre.console'),evidence=page.getByTestId('chat-evidence');
  await log.getByText('first log line',{exact:true}).waitFor();
  await evidence.waitFor();
  async function waitForTail(){
   await page.waitForFunction(()=>{
    const text=document.querySelector('pre.console')?.textContent;
    return text?.endsWith(window.__test.logRetention.text.slice(-128));
   },undefined,{timeout:9000,polling:25});
  }
  const observe=()=>log.evaluate(pre=>{
   const f=window.__test.logRetention,marker=pre.firstElementChild?.textContent??'';
   const chunks=[...pre.children].slice(1).map(span=>span.textContent),tail=chunks.join('');
   return {codeUnits:tail.length,exactTail:tail===f.text.slice(-f.limit),marker:marker.includes('较早输出已省略'),chunks:chunks.length};
  });
  await page.evaluate(()=>{const f=window.__test.logRetention;f.text+=f.large;});
  await waitForTail();
  const overflow=await observe();assert.deepEqual(overflow,{codeUnits:1048576,exactTail:true,marker:true,chunks:1});
  await evidence.waitFor({state:'detached'});
  await page.evaluate(()=>{const f=window.__test.logRetention;f.text+=f.latest;});
  await waitForTail();
  const appended=await observe();assert.deepEqual(appended,{codeUnits:1048576,exactTail:true,marker:true,chunks:2});
  assert.equal(await evidence.count(),0);
  const readCount=await page.evaluate(()=>window.__test.logRetention.emptyReads);
  await page.waitForFunction(count=>window.__test.logRetention.emptyReads>count,readCount,{timeout:9000,polling:25});
  // Allow the empty response to settle in the rendered log before checking its receipt.
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));
  const empty=await observe();assert.deepEqual(empty,appended);assert.equal(await evidence.count(),0);
  await fs.writeFile(path.join(out,'run-log-retention.json'),JSON.stringify({
   scope:'Actual RunDetail with synthetic incremental log IPC and an attached evidence context',inputLines:20000,appendedCodeUnits:21,
   overflow,appended,empty,evidenceBeforeOverflow:true,evidenceAfterOverflow:false,
  },null,2)+'\n');
 });

 await check('experience-structure-narrow-large-text-controls-remain-visible',async page=>{
  await page.evaluate(async()=>{
   const {Structure}=await import('/frontend/ui/widgets.tsx'),h=window.React.createElement;
   document.documentElement.style.setProperty('--ui-min-font','18px');document.getElementById('root').style.cssText='width:350px;margin:24px;color:var(--text);background:var(--bg);height:calc(100vh - 48px);overflow:auto';
   window.testRoot.render(h('section',{className:'structure-card'},h('p',{className:'mono'},'/synthetic/project/trajectory.extxyz · 结构帧序号 0'),h(Structure,{viewKey:'narrow-large',data:{positions:[[0,0,0],[2,0,0],[0,2,0],[0,0,2]],symbols:['Cu','Ni','Mg','O'],cell:[[4,0,0],[0,4,0],[0,0,4]],n_atoms:4}})));
  });
  await page.locator('.structure canvas').waitFor();await settle(page);
  const geometry=await page.evaluate(()=>{const card=document.querySelector('.structure-card'),button=card.querySelector('button'),note=card.querySelector('.chart-note'),c=card.getBoundingClientRect(),b=button.getBoundingClientRect(),n=note.getBoundingClientRect();return {cardBottom:c.bottom,buttonBottom:b.bottom,noteBottom:n.bottom,overflowX:card.scrollWidth-card.clientWidth,hit:button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))};});
  assert(geometry.buttonBottom<=geometry.cardBottom&&geometry.noteBottom<=geometry.cardBottom,'controls and notes fit inside the adaptive card');assert.equal(geometry.hit,true);assert(geometry.overflowX<=1);
  await page.getByRole('button',{name:'重置视角',exact:true}).focus();await page.keyboard.press('Enter');await page.screenshot({path:path.join(out,'experience-structure-narrow-large-text-controls-remain-visible.png')});
 });
}
