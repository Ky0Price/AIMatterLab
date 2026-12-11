import assert from 'node:assert/strict';
import {exerciseFault} from './fsm/fault-condition.mjs';
import path from 'node:path';
import fs from 'node:fs/promises';

const resourceTestTarget={cluster_id:'tool-check-cluster',environment_id:'tool-check-env',queue_target_id:'tool-check-queue',queue:'fixture',scheduler:'slurm'};
const resourceTestManifest={id:'fixture-analysis',name:'Fixture analysis',version:'1.2.0',source:{kind:'installed',executable:'/fixture/analysis'},argv:[],inputs:{},outputs:{},test:{inputs:{},max_seconds:120}};

async function openManualForm(panel,labels){
 await panel.getByTestId('resource-tool-custom').click();
 await panel.getByTestId('resource-tool-manual').locator('summary').click();
 for(const [label,value] of [[labels[0],resourceTestManifest.name],[labels[1],resourceTestManifest.id],[labels[2],resourceTestManifest.version],[labels[3],resourceTestManifest.source.executable]]){
  await panel.getByLabel(label,{exact:true}).fill(value);
 }
}

async function openResourceToolForm(page,language='zh-CN',recipes=[],science){
  await page.evaluate(({language,target,recipes,science})=>{
   const f=window.__test,standard=window.studio.invoke,now=Date.now();
   Object.assign(f.settings,{language});localStorage.setItem('studio.language',language);
   localStorage.setItem('studio.section','compute-resources');localStorage.setItem('studio.agent','false');
   const profileId='tool-check-profile',profileVersion=7,resource_id='ssh:'+profileId,connectionId='tool-check-conn';
   const resource={key:connectionId,kind:'ssh',profileId,profileVersion,connectionId,current:true,mode:'interactive',name:'Fixture tool resource',target:'fixture.invalid:22',
    master:{status:'online',checkedAt:now},service:{kind:'private',status:'online',checkedAt:now},managedId:resource_id,terminals:[],channels:[],projectPolicies:[]};
   const snapshot={checkedAt:now,observation:'complete',resources:[resource],standalone:[],projects:[]};
   f.manualToolCalls=[];
   const chat={id:'codex:tool-check',provider:'codex',threadId:'tool-check',name:'Resource check',projectId:null};
   localStorage.setItem('studio.conversation',chat.id);
   window.studio.invoke=async(method,data)=>{
    if(method==='conversation.list')return [chat];
    if(method==='conversation.select')return chat;
    if(method==='agent.rpc'&&['thread/read','thread/resume'].includes(data.method))return {thread:{id:chat.threadId,turns:[]}};
    if(['compute.console.snapshot','compute.console.refresh'].includes(method))return snapshot;
    if(method==='compute.resourceWorkspace.read')return {...data,status:'confirmed',root:'/fixture',account:'fixture',hostname:'fixture.invalid',checkedAt:now};
    if(!method.startsWith('tools.resource.'))return standard(method,data);
    f.manualToolCalls.push({method,data});
    if(data.resource_id!==resource_id||data.profile_version!==profileVersion)throw Error('Unexpected resource for manifest editor');
    if(method==='tools.resource.list')return {setups:[],targets:[target],magus_recipes:recipes,...science&&{magus_jobs:science.choices??[science.choice],magus_recent:science.parent?[science.parent]:[]}};
     if(science){
      if(science.parent&&method==='tools.resource.magusJob'&&data.run_id===science.parent.id&&['read','restart'].includes(data.action))return data.action==='restart'?science.draft:science.parent;
       if(method==='tools.resource.magusDraft')return science.draft;
      if(data.run_id!==science.draft.id)throw Error('Wrong scientific run');
      if(method==='tools.resource.magusJob'&&data.action==='submit')return science.submitted;
      if(method==='tools.resource.magusJob'&&data.action==='cancel')throw Error('Cancelled confirmation must not dispatch');
      if(method==='tools.resource.magusJob'&&data.action==='status')return science.ended;
      if(method==='tools.resource.magusResults'&&data.action==='collect')return science.collection;
      if(method==='tools.resource.magusResults'&&data.action==='result')return science.previews?.[data.name]||science.observations[data.frame];
     }
    if(method==='tools.resource.plan'){
     if(Object.hasOwn(data.manifest,'future'))throw Error('Invalid resource tool request fields');
     return {id:'manual-tool-plan',resource_id,workspace_id:'fixture-workspace',route:'custom',status:'planned',stage:'review',revision:1,plan_sha256:'a'.repeat(64),manifest:data.manifest,target,install_root:'/fixture/software',activity:[]};
    }
    throw Error('Unexpected resource tool operation '+method);
   };
   return window.renderTest('App');
  },{language,target:resourceTestTarget,recipes,science});
  const labels=language==='en'?['Tool name','Tool ID','Tool version','Absolute remote executable path']:['工具名称','工具 ID','工具版本','远端程序绝对路径'];
  await page.locator('nav').getByTestId('navigate-compute-resources').filter({visible:true}).click();
  await page.getByTestId('resource-configure-tools').click();
  const panel=page.getByRole('dialog',{name:language==='en'?'Set up resource tools':'配置资源工具',exact:true});
  if(!recipes.length)await openManualForm(panel,labels);
   return panel;
}

const openAdvancedJson=panel=>panel.getByTestId('resource-tool-advanced-json').click();
const planCalls=page=>page.evaluate(()=>window.__test.manualToolCalls.filter(call=>call.method!=='tools.resource.list'));

export async function frontendManagedToolCases({check,out}){
 for(const op of ['generate','calculate','search'])await check('experience-resource-tool-magus-edited-'+op,async page=>{
  const text='# reviewed\r\nstructureType: bulk\r\n'+(op==='generate'?'symbols: [Al]\r\nformula: [1]\r\n':'MainCalculator: {calculator: emt, jobPrefix: EMT, mode: serial}\r\n');
  const recipe={...resourceTestManifest,id:'magus-'+op,name:'MAGUS '+op,parameters:op==='generate'?{number:3}:op==='calculate'?{mode:'scf'}:{},inputs:{config:{filename:'config.yaml',format:'yaml'},...op==='calculate'?{structures:{filename:'structures.traj',format:'ase-traj'}}:{},...op==='generate'?{}:{template:{filename:'inputFold/EMT/emt.yaml',format:'yaml'}}}};
  const choice={...resourceTestTarget,activation_id:'b'.repeat(64),recipe_id:recipe.id,project_id:'fixture-project',project_name:'Fixture',required_gpus:0};
  await page.evaluate(({op,text,recipe,choice})=>{
   const standard=window.studio.invoke;
   const resource={resource_id:'ssh:fixture',profile_version:1,workspace_id:'c'.repeat(64)};
   const run={id:'a'.repeat(24),name:recipe.name,project_id:choice.project_id,cluster_id:choice.cluster_id,cluster:{scheduler:'slurm'},engine:'private.'+recipe.id,status:'draft',resources:{queue:'fixture',cpus:1,gpus:0,memory_mb:512},max_seconds:null,snapshots:[],script:'fixture script'};
   window.__test.magusAuthorCalls=[];
   window.studio.invoke=async(method,data)=>{
    if(!method.startsWith('tools.resource.'))return standard(method,data);
    window.__test.magusAuthorCalls.push({method,data});
    if(method==='tools.resource.magusDraft')return run;
    if(method==='tools.resource.magusJob'&&data.action==='validate')return {...run,status:'ready',validation:{status:'passed'}};
    throw Error('Unexpected dispatch: '+method);
   };
   return window.renderTest('MagusResourceJobs',{resource,library:{magus_recipes:[recipe],magus_jobs:[choice],magus_authored_input:true},initialOperation:op,suspended:false,authorInput:{text,paths:op==='calculate'?{'structures.traj':'/fixture/input.traj'}:{},mode:op==='calculate'?'relax':undefined,number:op==='generate'?8:undefined,calculator:op==='generate'?undefined:'emt',pool:false}});
  },{op,text,recipe,choice});
  const panel=page.getByTestId('magus-science-jobs');await panel.getByTestId('magus-science-target').selectOption({index:1});
  assert.equal(await panel.getByLabel('config.yaml',{exact:true}).count(),0);
  await panel.getByText('核对本次使用的 YAML',{exact:true}).click();assert.equal(await panel.getByTestId('magus-job-yaml').textContent(),text);
  await panel.getByTestId('magus-science-draft').click();await panel.getByTestId('magus-science-review').waitFor();
  await panel.getByTestId('magus-science-preflight').click();await panel.getByText('已核对冻结输入和队列资源；未运行 MAGUS 科学计算。',{exact:true}).waitFor();
  const [draft,preflight,...extra]=await page.evaluate(()=>window.__test.magusAuthorCalls);
  assert.equal(draft.method,'tools.resource.magusDraft');assert.equal(draft.data.authored_files['config.yaml'],text);assert.equal(preflight.data.action,'validate');assert.equal(extra.length,0);
  assert.deepEqual(draft.data.inputs,op==='calculate'?{structures:'/fixture/input.traj'}:{});
  assert.deepEqual(draft.data.parameters,op==='generate'?{number:8}:op==='calculate'?{mode:'relax'}:{});
 });
 for(const native of [true,false])await check('experience-resource-tool-magus-advanced-'+(native?'native':'stages'),async page=>{
   const op=native?'search':'calculate';
   const text=native?'MainCalculator: {calculator: emt, jobPrefix: EMT, mode: serial}\nMLCalculator: {calculator: mace-noselect, jobPrefix: ML, mode: serial}\n':'MainCalculator: {connect: naive, calculator: [lj, emt], jobPrefix: [Coarse, Final], mode: serial}\n';
   const paths=native?{'inputFold/ML/mace_setting.yaml':'/fixture/settings.yaml'}:{'inputFold/Coarse/lj.yaml':'/fixture/lj.yaml','inputFold/Final/emt.yaml':'/fixture/emt.yaml','structures.traj':'/fixture/structures.traj'};
   const port=filename=>({filename,format:'yaml'});
   const recipe={...resourceTestManifest,id:native?'magus-native-search-cuda':'magus-calculate-stages',name:'MAGUS',parameters:native?{options:'{}'}:{stage_chain:'EMT:emt,LJ:lj',mode:'relax'},inputs:{config:port('config.yaml'),...native?{models:port('native-models.yaml')}:{structures:port('structures.traj'),'stage-1':port('inputFold/EMT/emt.yaml'),'stage-2':port('inputFold/LJ/lj.yaml')}}};
   const choice={...resourceTestTarget,activation_id:'b'.repeat(64),recipe_id:recipe.id,project_id:'fixture-project',project_name:'Fixture',required_gpus:Number(native)};
   await page.evaluate(({op,text,paths,recipe,choice})=>{
    const standard=window.studio.invoke;
    const resource={resource_id:'ssh:fixture',profile_version:1,workspace_id:'c'.repeat(64)};
    window.__test.magusAdvancedCalls=[];
    window.studio.invoke=async(method,data)=>{
     if(!method.startsWith('tools.resource.'))return standard(method,data);
     window.__test.magusAdvancedCalls.push({method,data});
     if(method!=='tools.resource.magusDraft')throw Error('Unexpected dispatch: '+method);
     return {id:'a'.repeat(24),name:recipe.name,project_id:choice.project_id,cluster_id:choice.cluster_id,cluster:{scheduler:'slurm'},engine:'private.'+recipe.id,status:'draft',resources:{queue:'fixture',cpus:1,gpus:choice.required_gpus,memory_mb:512},max_seconds:null,snapshots:[],script:'fixture script'};
    };
    return window.renderTest('MagusResourceJobs',{resource,library:{magus_recipes:[recipe],magus_jobs:[choice],magus_authored_input:true,magus_native_inline:true},initialOperation:op,suspended:false,authorInput:{text,paths,mode:op==='calculate'?'scf':undefined,pool:false}});
   },{op,text,paths,recipe,choice});
   const panel=page.getByTestId('magus-science-jobs');await panel.getByTestId('magus-science-target').selectOption({index:1});
   await panel.getByTestId(native?'magus-job-native-route':'magus-job-stage-route').waitFor();
   await panel.getByTestId('magus-science-draft').click();await panel.getByTestId('magus-science-review').waitFor();
   const [draft,...extra]=await page.evaluate(()=>window.__test.magusAdvancedCalls);
   assert.equal(extra.length,0);assert.equal(draft.data.authored_files['config.yaml'],text);
   if(native){assert.equal(draft.data.authored_files['native-models.yaml'],'{}\n');assert.deepEqual(draft.data.inputs,paths);assert.deepEqual(JSON.parse(draft.data.parameters.options),{native_plugin:'mace-noselect',native_ml:true,model_device:'cuda',mode:'relax'});}
   else{assert.deepEqual(draft.data.inputs,{structures:'/fixture/structures.traj','stage-1':'/fixture/lj.yaml','stage-2':'/fixture/emt.yaml'});assert.deepEqual(draft.data.parameters,{stage_chain:'Coarse:lj,Final:emt',mode:'scf'});}
  });
  if(process.env.STUDIO_MAGUS_MOLECULE_QUEUE)for(const file of process.env.STUDIO_MAGUS_MOLECULE_QUEUE.split(';')){
  const e=JSON.parse(await fs.readFile(file,'utf8')),text=e.previews['simulation/magus-receipt.json'].text,q=JSON.parse(text).output_validation.molecular_geometry;
  await check('experience-queue-molecular-'+e.submitted.job_id,async page=>{
   const dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),p=dialog.getByTestId('magus-science-jobs');await p.getByTestId('magus-science-target').selectOption({index:1});await p.getByTestId('molecular-tested-runtime').getByText(e.choice.magus_molecular.sha256,{exact:true}).waitFor();for(const s of e.draft.snapshots)await p.getByLabel(s.name,{exact:true}).fill(s.source);
   const options=p.getByTestId('magus-generate-options'),params=e.draft.parameters;await options.getByLabel('结构数量',{exact:true}).fill(String(params.number));await options.getByLabel('生成进程数',{exact:true}).fill(String(params.workers));if(params.workers>1)await options.getByLabel('每批结构数',{exact:true}).fill(String(params.chunk_size));await p.getByLabel('CPU',{exact:true}).fill(String(e.draft.resources.cpus));await p.getByTestId('magus-science-draft').click();const [draft]=await planCalls(page);assert.equal(draft.data.project_id,e.draft.project_id);assert.deepEqual(draft.data.parameters,params);assert.deepEqual(Object.keys(draft.data.inputs).sort(),['block-1','block-2','config','formula-pool']);for(const [k,v] of Object.entries(draft.data.inputs))assert.equal(v,e.draft.snapshots.find(s=>s.name===e.recipe.inputs[k].filename).source);
   await p.getByTestId('magus-science-submit').click();await p.getByRole('button',{name:'刷新作业状态'}).click();await p.getByTestId('collect-cluster-results').click();await p.getByRole('button',{name:'查看分子晶体'}).click();const panel=p.getByTestId('magus-molecular-geometry');await panel.getByRole('heading',{name:'分子晶体几何'}).waitFor();await panel.getByText('构件顺序 · '+q.blocks.map(b=>b.formula).join(' / '),{exact:false}).waitFor();for(const f of q.frames){const row=panel.locator('tbody tr').nth(f.frame).locator('td');assert.equal(await row.nth(2).innerText(),f.counts.join(', ')+' / '+f.expected_counts.join(', '));if(q.formula_type==='var')assert.equal(await row.nth(6).innerText(),f.unit_counts?.join(', ')??`不唯一 (${f.compatible_unit_vectors})`);}
   await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'queue-molecular-'+e.submitted.job_id+'.png'),animations:'disabled'});await p.getByRole('button',{name:'查看并行生成记录'}).click();await p.getByTestId('magus-generation-workers').getByText(new RegExp('已写入结构数：'+params.number)).waitFor();await p.getByRole('button',{name:'查看生成结构'}).click();await p.getByTestId('magus-frame-number').getByText('1 / '+params.number).waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
   const negatives=await page.evaluate(async({r,a,text})=>{const {collectedMolecularGeometry:f}=await import('/frontend/features/tools/collectedMolecularGeometry.ts');const changed=JSON.parse(text);changed.output_validation.molecular_geometry.frames[0].expected_counts=[111,222];return [f({...r,id:'other'},a,text),f({...r,project_id:'other'},a,text),f({...r,snapshots:[]},a,text),f(r,a.filter(x=>!x.name.endsWith('block-2.xyz')),text),f(r,a,JSON.stringify(changed))];},{r:e.ended,a:e.collection.files,text});assert.deepEqual(negatives,[null,null,null,null,null]);
  });
 }
 if(process.env.STUDIO_MAGUS_LAYER_QUEUE)for(const file of process.env.STUDIO_MAGUS_LAYER_QUEUE.split(';')){
  const e=JSON.parse(await fs.readFile(file,'utf8')),text=e.previews['simulation/magus-receipt.json'].text,q=JSON.parse(text).output_validation.layer_geometry;
  await check('experience-queue-atomic-layers-'+e.submitted.job_id,async page=>{
   const dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),p=dialog.getByTestId('magus-science-jobs');await p.getByTestId('magus-science-target').selectOption({index:1});await p.getByTestId('layer-tested-runtime').getByText(e.choice.magus_layer.sha256,{exact:true}).waitFor();for(const s of e.draft.snapshots)await p.getByLabel(s.name,{exact:true}).fill(s.source);const options=p.getByTestId('magus-generate-options'),params=e.draft.parameters;await options.getByLabel('结构数量',{exact:true}).fill(String(params.number));await options.getByLabel('生成进程数',{exact:true}).fill(String(params.workers));if(params.workers>1)await options.getByLabel('每批结构数',{exact:true}).fill(String(params.chunk_size));await p.getByLabel('CPU',{exact:true}).fill(String(e.draft.resources.cpus));await p.getByTestId('magus-science-draft').click();const [draft]=await planCalls(page);assert.equal(draft.data.project_id,e.draft.project_id);assert.equal(draft.data.resources.cpus,e.draft.resources.cpus);assert.deepEqual(draft.data.parameters,params);assert.deepEqual(Object.keys(draft.data.inputs).sort(),['config','formula-pool']);await p.getByTestId('magus-science-submit').click();await p.getByRole('button',{name:'刷新作业状态'}).click();await p.getByTestId('collect-cluster-results').click();await p.getByRole('button',{name:'查看二维原子层'}).click();const panel=p.getByTestId('magus-layer-geometry');await panel.getByRole('heading',{name:'二维原子层几何'}).waitFor();for(const f of q.frames){const cells=panel.locator('tbody tr').nth(f.frame).locator('td');assert.equal(await cells.nth(3).innerText(),f.thickness_A.toFixed(4));assert.equal(await cells.nth(4).innerText(),f.gap_A.toFixed(4));}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'queue-layers-'+e.submitted.job_id+'.png'),animations:'disabled'});await p.getByRole('button',{name:'查看并行生成记录'}).click();await p.getByTestId('magus-generation-workers').getByText(/已写入结构数：8/).waitFor();await p.getByRole('button',{name:'查看生成结构'}).click();await p.getByTestId('magus-frame-number').getByText('1 / 8').waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
   const negatives=await page.evaluate(async({run,assets,text})=>{const {collectedLayer:f}=await import('/frontend/features/tools/MagusLayerGeometry.tsx');const x=JSON.parse(text);x.output_validation.layer_geometry.frames[0].gap_A+=1;return [f({...run,project_id:'other'},assets,text),f({...run,id:'other'},assets,text),f(run,assets.filter(a=>!a.name.endsWith('generation-workers.json')),text),f(run,assets,JSON.stringify(x)),f({...run,snapshots:[]},assets,text)];},{run:e.ended,assets:e.collection.files,text});assert.deepEqual(negatives,[null,null,null,null,null]);
  });
 }
 if(process.env.STUDIO_MAGUS_BINARY_QUEUE)for(const file of process.env.STUDIO_MAGUS_BINARY_QUEUE.split(';')){
  const e=JSON.parse(await fs.readFile(file,'utf8')),text=e.previews['simulation/magus-receipt.json'].text,q=JSON.parse(text).output_validation.binary_hull;
  await check('experience-queue-binary-hull-'+e.submitted.job_id,async page=>{
   const dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),p=dialog.getByTestId('magus-science-jobs');await p.getByTestId('magus-science-target').selectOption({index:1});await p.getByTestId('binary-tested-runtime').getByText(e.choice.magus_binary_hull.sha256,{exact:true}).waitFor();for(const s of e.draft.snapshots)await p.getByLabel(s.name,{exact:true}).fill(s.source);await p.getByTestId('magus-science-draft').click();const [draft]=await planCalls(page);assert.equal(draft.data.project_id,'alloy');assert.deepEqual(draft.data.parameters,{});assert.deepEqual(Object.keys(draft.data.inputs).sort(),['config','formula-pool','template-EMT-emt']);await p.getByTestId('magus-science-submit').click();await p.getByText(new RegExp('调度器作业号: '+e.submitted.job_id)).waitFor();await p.getByRole('button',{name:'刷新作业状态'}).click();await p.getByTestId('collect-cluster-results').click();await p.getByRole('button',{name:'查看二元焓凸包'}).click();
   const panel=p.getByTestId('binary-hull-results'),gen=panel.locator('details').last(),g=q.generations.at(-1);await panel.getByRole('heading',{name:'Al–Cu · 二元变组成搜索'}).waitFor();await gen.locator('summary').click();assert.equal(await panel.locator('svg circle').count(),q.pooled.length);assert.equal(await gen.getByRole('columnheader',{name:'形成焓',exact:true}).count(),q.sampled_both_endmembers?1:0);if(g.artificial_reference_calls)await gen.getByText(/原生算法曾因组成不足加入人工参考点/).waitFor();for(const [i,v] of g.good.entries()){const cells=gen.locator('tbody tr').nth(i).locator('td');assert.equal(await cells.nth(2).innerText(),v.native_ehull.toFixed(6));assert.equal(await cells.nth(3).innerText(),q.pooled.find(c=>c.id===v.id).pooled_ehull.toFixed(6));}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'queue-binary-hull-'+e.submitted.job_id+'.png'),animations:'disabled'});await p.getByRole('button',{name:'查看末代结构'}).click();await p.getByTestId('magus-frame-number').getByText('1 / '+g.survivors.length).waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
   const negative=await page.evaluate(async({run,files,text})=>{const {collectedBinaryHull:test}=await import('/frontend/features/tools/MagusBinaryHull.tsx');const changed=JSON.parse(text);changed.magus_binary_hull.sha256='different';return [test(run,files,JSON.stringify(changed)),test({...run,project_id:'other'},files,text),test({...run,id:'other'},files,text),test(run,files.filter(f=>!f.name.endsWith('binary-hull-files.zip')),text),test({...run,snapshots:run.snapshots.filter(s=>s.name!=='formula-pool.txt')},files,text)];},{run:e.ended,files:e.collection.files,text});assert.deepEqual(negative,[null,null,null,null,null]);
  });
 }
 if(process.env.STUDIO_MAGUS_ANI_QUEUE)for(const file of process.env.STUDIO_MAGUS_ANI_QUEUE.split(';')){
  const e=JSON.parse(await fs.readFile(file,'utf8')),text=e.previews['simulation/magus-receipt.json'].text,q=JSON.parse(text).output_validation.ani;
  await check('experience-queue-ani-'+e.submitted.job_id,async page=>{
   const dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),p=dialog.getByTestId('magus-science-jobs');await p.getByTestId('magus-science-target').selectOption({index:1});await p.getByTestId('ani-tested-ensemble').getByText(e.choice.magus_ani.resource_sha256,{exact:true}).waitFor();for(const f of e.draft.snapshots)await p.getByLabel(f.name,{exact:true}).fill(f.source);await p.getByTestId('magus-science-draft').click();const [c]=await planCalls(page);assert.equal(c.data.project_id,'peroxide');assert.equal(c.data.resources.gpus,0);assert.deepEqual(c.data.parameters,{});assert.deepEqual(Object.keys(c.data.inputs).sort(),['config','structures','template-ANI-ani']);await p.getByTestId('magus-science-submit').click();await p.getByText(new RegExp('调度器作业号: '+e.submitted.job_id)).waitFor();await p.getByRole('button',{name:'刷新作业状态'}).click();await p.getByTestId('collect-cluster-results').click();await p.getByRole('button',{name:'查看 ANI 分子计算'}).click();const panel=p.getByTestId('ani-results');await panel.getByRole('heading',{name:'ANI-1ccx · 分子单点计算'}).waitFor();await panel.locator('summary').click();for(const f of q.frames){assert.equal(await panel.locator('table').first().locator('tbody tr').nth(f.frame).locator('td').last().innerText(),f.sample_sd_eV.toFixed(6));assert.deepEqual((await panel.locator('table').last().locator('tbody tr').nth(f.frame).locator('td').allTextContents()).slice(1),f.member_energies_eV.map(v=>v.toFixed(7)));}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'queue-ani-'+e.submitted.job_id+'.png'),animations:'disabled'});await p.getByRole('button',{name:'查看计算结构'}).click();await p.getByTestId('magus-frame-number').getByText('1 / 6').waitFor();await p.getByRole('button',{name:'下一帧'}).click();await p.getByTestId('magus-frame-number').getByText('2 / 6').waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
   const rejected=await page.evaluate(async({run,files,text})=>{const {collectedAni}=await import('/frontend/features/tools/MagusAni.tsx');const edited=JSON.parse(text);edited.output_validation.ani.frames[0].member_energies_eV[0]+=1;const drift=JSON.parse(text);drift.output_validation.ani.runtime.implementation_sha256='changed';return [collectedAni(run,files,JSON.stringify(edited)),collectedAni(run,files,JSON.stringify(drift)),collectedAni({...run,project_id:'other'},files,text),collectedAni({...run,snapshots:[]},files,text),collectedAni(run,files.filter(a=>!a.name.endsWith('ani-batch.zip')),text)];},{run:e.ended,files:e.collection.files,text});assert.deepEqual(rejected,[null,null,null,null,null]);
  });
 }
 if(process.env.STUDIO_MAGUS_XTB_QUEUE)for(const file of process.env.STUDIO_MAGUS_XTB_QUEUE.split(';')){
  const e=JSON.parse(await fs.readFile(file,'utf8')),text=e.previews['simulation/magus-receipt.json'].text,q=JSON.parse(text).output_validation.xtb;
  await check('experience-queue-xtb-'+e.submitted.job_id,async page=>{
   const dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),p=dialog.getByTestId('magus-science-jobs');await p.getByTestId('magus-science-target').selectOption({index:1});await p.getByTestId('xtb-tested-library').getByText(e.choice.magus_xtb.libxtb_sha256,{exact:true}).waitFor();await p.getByLabel('xTB mode',{exact:true}).selectOption(q.mode);
   for(const f of e.draft.snapshots)await p.getByLabel(f.name,{exact:true}).fill(f.source);await p.getByTestId('magus-science-draft').click();const [draft]=await planCalls(page);assert.equal(draft.data.project_id,'hydroxyl');assert.equal(draft.data.resources.gpus,0);assert.deepEqual(draft.data.parameters,{mode:q.mode});assert.deepEqual(Object.keys(draft.data.inputs).sort(),['config','structures','template-XTB-xtb']);await p.getByTestId('magus-science-submit').click();await p.getByText(new RegExp('调度器作业号: '+e.submitted.job_id)).waitFor();await p.getByRole('button',{name:'刷新作业状态'}).click();await p.getByTestId('collect-cluster-results').click();await p.getByRole('button',{name:'查看 xTB 分子计算'}).click();
   const panel=p.getByTestId('xtb-results');await panel.getByRole('heading',{name:`xtb-python ${q.runtime_version} · ${q.method} · ${q.mode}`}).waitFor();assert.match(await panel.innerText(),new RegExp('溶剂 · '+q.options.solvent));for(const f of q.frames){const row=panel.locator('tbody tr').nth(f.frame);assert.equal(await row.locator('td').nth(1).innerText(),String(f.charge_e));assert.equal(await row.locator('td').nth(2).innerText(),String(f.unpaired_electrons));await row.getByText(f.energy_eV.toFixed(8),{exact:true}).waitFor();if(q.mode==='relax')await row.getByText(`${f.steps} · ${f.force_converged?'满足力判据':'未满足力判据'} (${f.force_threshold_eV_A} eV/Å)`,{exact:true}).waitFor();}await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'queue-xtb-'+e.submitted.job_id+'.png'),animations:'disabled'});
   await p.getByRole('button',{name:'查看计算结构'}).click();await p.getByTestId('magus-frame-number').getByText('1 / 2').waitFor();await p.getByRole('button',{name:'下一帧'}).click();await p.getByTestId('magus-frame-number').getByText('2 / 2').waitFor();await p.getByTestId('magus-frame-viewer').getByText(`${e.observations[1].structure.energy_eV} eV`,{exact:true}).waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
   const rejects=await page.evaluate(async({run,files,text})=>{const {collectedXtb}=await import('/frontend/features/tools/MagusXtb.tsx');const wrong=JSON.parse(text);wrong.output_validation.xtb.runtime.files.libxtb.sha256='mismatch';return [collectedXtb(run,files,JSON.stringify(wrong)),collectedXtb(run,files.filter(f=>!f.name.endsWith('xtb-batch.zip')),text),collectedXtb({...run,id:'another-run'},files,text),collectedXtb({...run,snapshots:[]},files,text)];},{run:e.ended,files:e.collection.files,text});assert.deepEqual(rejects,[null,null,null,null]);
  });
 }
 if(process.env.STUDIO_MAGUS_TBS_QUEUE)for(const file of process.env.STUDIO_MAGUS_TBS_QUEUE.split(';')){
  const e=JSON.parse(await fs.readFile(file,'utf8')),text=e.previews['simulation/magus-receipt.json'].text,q=JSON.parse(text).output_validation.tblite_search;
  await check('experience-queue-tblite-search-'+e.submitted.job_id,async page=>{
   const dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),p=dialog.getByTestId('magus-science-jobs');await p.getByTestId('magus-science-target').selectOption({index:1});await p.getByTestId('tblite-tested-library').getByText(e.choice.magus_tblite.native_sha256,{exact:true}).waitFor();
   for(const f of e.draft.snapshots)await p.getByLabel(f.name,{exact:true}).fill(f.source);
   await p.getByTestId('magus-science-draft').click();const [draft]=await planCalls(page);assert.equal(draft.data.project_id,'carbon');assert.deepEqual(draft.data.parameters,{});assert.deepEqual(Object.keys(draft.data.inputs).sort(),['config','template-TB-tblite']);await p.getByTestId('magus-science-submit').click();await p.getByText(new RegExp('调度器作业号: '+e.submitted.job_id)).waitFor();await p.getByRole('button',{name:'刷新作业状态'}).click();await p.getByTestId('collect-cluster-results').click();await p.getByRole('button',{name:'查看 TBLite 搜索候选'}).click();
   const panel=p.getByTestId('tblite-search-results'),g=q.generations[1],gen=panel.locator('details').nth(1);await gen.locator('summary').click();for(const c of g.candidates){const row=gen.getByRole('row').filter({has:page.getByRole('cell',{name:c.id,exact:true})});await row.getByText(c.enthalpy_eV_atom.toFixed(6),{exact:true}).waitFor();await row.getByText(`${c.steps} · ${c.force_converged?'满足力判据':'未满足力判据'}`,{exact:true}).waitFor();}await panel.getByText('历代最佳记录 · '+q.best.join(' → '),{exact:true}).waitFor();await gen.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'queue-tbs-'+e.submitted.job_id+'.png'),animations:'disabled'});
   await p.getByRole('button',{name:'查看末代结构'}).click();await p.getByTestId('magus-frame-number').getByText('1 / '+g.population.length).waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
   const rejected=await page.evaluate(async({run,files,text})=>{const {collectedTblite}=await import('/frontend/features/tools/MagusTblite.tsx');const bad=run.snapshots.map(s=>({...s,sha256:'different'}));return [collectedTblite({...run,snapshots:bad},files,text,true),collectedTblite(run,files.filter(f=>!f.name.endsWith('tblite-search-files.zip')),text,true),collectedTblite({...run,command:[...run.command.slice(0,2),'calculate-tblite']},files,text,true)];},{run:e.ended,files:e.collection.files,text});assert.deepEqual(rejected,[null,null,null]);
  });
 }
 if(process.env.STUDIO_MAGUS_TBLITE_QUEUE)for(const file of process.env.STUDIO_MAGUS_TBLITE_QUEUE.split(';')){
  const e=JSON.parse(await fs.readFile(file,'utf8'));
  await check('experience-queue-tblite-'+e.submitted.job_id,async page=>{
   const dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),p=dialog.getByTestId('magus-science-jobs');await p.getByTestId('magus-science-target').selectOption({index:1});await p.getByTestId('tblite-tested-library').getByText(e.choice.magus_tblite.native_sha256,{exact:true}).waitFor();await p.getByLabel('TBLite mode').selectOption(e.tblite.mode);for(const f of e.draft.snapshots)await p.getByLabel(f.name,{exact:true}).fill(f.source);await p.getByTestId('magus-science-draft').click();const [draft]=await planCalls(page);assert.deepEqual(Object.keys(draft.data.inputs).sort(),['config','structures','template-TB-tblite']);assert.equal(draft.data.parameters.mode,e.tblite.mode);assert.equal(draft.data.resources.gpus,0);await p.getByTestId('magus-science-submit').click();await p.getByText(new RegExp('调度器作业号: '+e.submitted.job_id)).waitFor();await p.getByRole('button',{name:'刷新作业状态'}).click();await p.getByTestId('collect-cluster-results').click();await p.getByRole('button',{name:'查看紧束缚计算结果'}).click();const table=p.getByTestId('tblite-results');await table.getByRole('heading',{name:`TBLite ${e.tblite.runtime_version} · ${e.tblite.method} · ${e.tblite.mode}`}).waitFor();for(const r of e.tblite.frames){const row=table.getByRole('row').nth(r.frame+1);await row.getByText(r.energy_eV.toFixed(8),{exact:true}).waitFor();if(e.tblite.mode==='relax')await row.getByText(`${r.steps} · ${r.force_converged?'满足力判据':'未满足力判据'} (${r.force_threshold_eV_A} eV/Å)`,{exact:true}).waitFor();}await table.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'queue-tblite-'+e.submitted.job_id+'.png'),animations:'disabled'});await p.getByRole('button',{name:'查看计算结构'}).click();await p.getByTestId('magus-frame-number').getByText('1 / 2').waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
  });
 }
 if(process.env.STUDIO_MAGUS_QE_QUEUE_TRAINING)await check('experience-queue-qe-training',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_QE_QUEUE_TRAINING,'utf8')),dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),p=dialog.getByTestId('magus-science-jobs');await p.getByTestId('magus-science-target').selectOption({index:1});await p.getByTestId('qe-reviewed-executable').getByText(e.qe_training.program_sha256,{exact:true}).waitFor();await p.getByTestId('magus-queue-trainer').getByText(e.qe_training.trainer_sha256,{exact:true}).waitFor();for(const f of e.draft.snapshots)await p.getByLabel(f.name,{exact:true}).fill(f.source);await p.getByTestId('magus-science-draft').click();const [draft]=await planCalls(page);assert.equal(draft.data.resources.gpus,1);const ionic=e.qe_training.reference_correction==='DFTRelax';assert.deepEqual(Object.keys(draft.data.inputs).sort(),['config',...(ionic?['pw-relax']:[]),'pw-scf','train-ML-xyz','upf']);await p.getByTestId('magus-science-submit').click();await p.getByText(new RegExp('调度器作业号: '+e.submitted.job_id)).waitFor();await p.getByRole('button',{name:'刷新作业状态'}).click();await p.getByTestId('collect-cluster-results').click();await p.getByRole('button',{name:'查看 QE 标注与逐轮模型'}).click();const last=e.qe_training.rounds.at(-1),panel=p.getByTestId('qe-training-results'),row=panel.getByTestId('qe-training-round-'+last.round);await row.locator('summary').click();await row.getByText(last.used_model_sha256,{exact:true}).waitFor();await row.getByText(last.model_sha256,{exact:true}).waitFor();if(ionic){await panel.getByRole('heading',{name:'ML 搜索 · QE 弛豫末态与 GPU 训练'}).waitFor();const labels=row.getByTestId('qe-training-terminal-labels');assert.equal(await labels.locator('li').count(),last.added.length);for(const a of last.references.filter(a=>a.added))await labels.getByText(a.id+' · BFGS '+a.bfgs_steps+' · 最大位移 '+a.max_displacement_A.toFixed(5)+' Å',{exact:true}).waitFor();}await panel.screenshot({path:path.join(out,'queue-qe-training.png')});await p.getByRole('button',{name:'查看末代结构'}).click();await p.getByTestId('magus-frame-number').waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
 });
 if(process.env.STUDIO_MAGUS_QE_SEARCH)await check('experience-magus-qe-search',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_QE_SEARCH,'utf8')),dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),p=dialog.getByTestId('magus-science-jobs');await p.getByTestId('magus-science-target').selectOption({index:1});await p.getByTestId('qe-reviewed-executable').getByText(e.qe.program_sha256,{exact:true}).waitFor();for(const f of e.draft.snapshots)await p.getByLabel(f.name,{exact:true}).fill(f.source);await p.getByTestId('magus-science-draft').click();const [draft]=await planCalls(page);assert.deepEqual(Object.keys(draft.data.inputs).sort(),['config','pw-relax','upf']);await p.getByTestId('magus-science-submit').click();await p.getByText(new RegExp('调度器作业号: '+e.submitted.job_id)).waitFor();await p.getByRole('button',{name:'刷新作业状态'}).click();await p.getByTestId('collect-cluster-results').click();await p.getByRole('button',{name:'查看 QE 搜索候选'}).click();const gen=p.getByTestId('qe-search-generation-2');await gen.locator('summary').click();for(const c of e.qe.generations[1].candidates){const row=gen.getByRole('row').filter({has:page.getByRole('cell',{name:c.id,exact:true})});await row.getByRole('cell',{name:c.enthalpy_eV_atom.toFixed(6),exact:true}).waitFor();}await gen.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'qe-search.png'),animations:'disabled'});await p.getByRole('button',{name:'查看末代结构'}).click();await p.getByTestId('magus-frame-number').getByText('1 / '+e.qe.generations[1].population.length).waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
 });
 for(const [kind,evidence] of [['scf',process.env.STUDIO_MAGUS_QE],['relax',process.env.STUDIO_MAGUS_QE_RELAX]])if(evidence)await check('experience-magus-qe-'+kind,async page=>{
  const e=JSON.parse(await fs.readFile(evidence,'utf8')),dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),p=dialog.getByTestId('magus-science-jobs');await p.getByTestId('magus-science-target').selectOption({index:1});await p.getByTestId('qe-reviewed-executable').getByText(e.qe.program_sha256,{exact:true}).waitFor();for(const f of e.draft.snapshots)await p.getByLabel(f.name,{exact:true}).fill(f.source);await p.getByTestId('magus-science-draft').click();const [draft]=await planCalls(page);assert.equal(draft.data.inputs.upf,e.draft.snapshots.find(s=>s.name.endsWith('.UPF')).source);await p.getByTestId('magus-science-submit').click();await p.getByText(new RegExp('调度器作业号: '+e.submitted.job_id)).waitFor();await p.getByRole('button',{name:'刷新作业状态'}).click();await p.getByTestId('collect-cluster-results').click();await p.getByRole('button',{name:kind==='relax'?'查看离子弛豫结果':'查看电子自洽结果'}).click();const summary=p.getByTestId('qe-'+kind+'-results');for(const r of e.qe.frames)await summary.getByRole('cell',{name:r.energy_eV.toFixed(8),exact:true}).waitFor();if(kind==='relax'){const hist=summary.getByTestId('qe-ionic-history');await hist.locator('summary').click();assert.equal(await hist.locator('li').count(),e.qe.frames.reduce((s,f)=>s+f.ionic_evaluations,0));}await summary.getByText('应力、赝势和程序版本',{exact:true}).click();await summary.getByText(e.qe.program_sha256,{exact:true}).waitFor();await summary.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'qe-'+kind+'.png'),animations:'disabled'});await p.getByRole('button',{name:'查看计算结构'}).click();await p.getByTestId('magus-frame-number').getByText('1 / 2').waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
 });
 if(process.env.STUDIO_MAGUS_SMFR)await check('experience-magus-smfr-queue',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_SMFR,'utf8')),dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),p=dialog.getByTestId('magus-science-jobs');await p.getByTestId('magus-science-target').selectOption({index:1});for(const f of e.draft.snapshots)await p.getByLabel(f.name,{exact:true}).fill(f.source);await p.getByTestId('magus-science-draft').click();const [draft]=await planCalls(page);assert.deepEqual(draft.data.parameters,{});assert.equal(draft.data.inputs['formula-pool'],e.draft.snapshots.find(s=>s.name==='formula-pool.txt').source);await p.getByTestId('magus-science-submit').click();await p.getByText(new RegExp('调度器作业号: '+e.submitted.job_id)).waitFor();await p.getByRole('button',{name:'刷新作业状态'}).click();await p.getByTestId('collect-cluster-results').click();await p.getByRole('button',{name:'查看空间群与片段记录'}).click();const summary=p.getByTestId('magus-smfr-results'),r=e.numerics.at(-1);await summary.getByRole('cell',{name:r.geometry_verified_candidates+' / '+r.random,exact:true}).waitFor();await summary.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'smfr.png'),animations:'disabled'});await p.getByRole('button',{name:'查看末代结构'}).click();await p.getByTestId('magus-frame-number').getByText('1 / '+r.selected).waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
 });
 if(process.env.STUDIO_MAGUS_PAMAGUS)await check('experience-magus-pa-queue',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_PAMAGUS,'utf8')),dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),p=dialog.getByTestId('magus-science-jobs');await p.getByTestId('magus-science-target').selectOption({index:1});for(const f of e.draft.snapshots)await p.getByLabel(f.name,{exact:true}).fill(f.source);const controls=p.getByTestId('magus-pa-options');await controls.getByLabel('生成进程数').fill('2');await controls.getByLabel('弛豫进程数').fill('2');await p.getByTestId('magus-science-draft').click();const [draft]=await planCalls(page);assert.deepEqual(draft.data.parameters,e.draft.parameters);assert.equal(draft.data.resources.cpus,2);await p.getByTestId('magus-science-submit').click();await p.getByText(new RegExp('调度器作业号: '+e.submitted.job_id)).waitFor();await p.getByRole('button',{name:'刷新作业状态'}).click();await p.getByTestId('collect-cluster-results').click();await p.getByRole('button',{name:'查看并行搜索记录'}).click();const report=p.getByTestId('magus-pa-results');for(const r of e.processes.generations)await report.getByRole('cell',{name:r.relaxation.pids.join(', '),exact:true}).waitFor();await report.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'pamagus.png'),animations:'disabled'});await p.getByRole('button',{name:'查看末代结构'}).click();await p.getByTestId('magus-frame-number').getByText('1 / '+e.numerics[1].selected).waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
 });
 if(process.env.STUDIO_MAGUS_SEARCH_CHILDREN)await check('experience-magus-search-queue-children',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_SEARCH_CHILDREN,'utf8')),dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),panel=dialog.getByTestId('magus-science-jobs');await panel.getByTestId('magus-science-target').selectOption({index:1});for(const f of e.draft.snapshots)await panel.getByLabel(f.name,{exact:true}).fill(f.source);await panel.getByLabel('最多并行子作业',{exact:true}).fill(String(e.draft.parameters.fanout));await panel.getByLabel('整次搜索的子作业上限',{exact:true}).fill(String(e.draft.parameters.max_children));await panel.getByTestId('magus-science-draft').click();const review=panel.getByTestId('magus-search-child-review');await review.getByText(new RegExp(`最多并行子作业：${e.draft.parameters.fanout}.*整次搜索的子作业上限：${e.draft.parameters.max_children}`)).waitFor();const [call]=await planCalls(page);assert.deepEqual(call.data.parameters,e.draft.parameters);await panel.getByTestId('magus-science-submit').click();await panel.getByText(new RegExp('调度器作业号: '+e.submitted.job_id)).waitFor();await panel.getByRole('button',{name:'刷新作业状态'}).click();for(const c of e.children)await review.getByText(new RegExp('Job ID '+c.job_id+' .*轨迹已返回父搜索')).waitFor();await review.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'generation-children.png'),animations:'disabled'});await panel.getByTestId('collect-cluster-results').click();if(e.training_pool){const model=panel.getByTestId('magus-queue-trained-model');await model.locator('p code').filter({hasText:e.collection.magus_training.model_sha256}).first().waitFor();const rounds=model.getByTestId('magus-training-timeline');await rounds.locator('summary').click();for(const r of e.collection.magus_training.timeline)await rounds.getByText(r.model_sha256,{exact:true}).waitFor();await model.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(out,'mlpool-trained-model.png'),animations:'disabled'});}await panel.getByRole('button',{name:'查看末代结构'}).click();await panel.getByTestId('magus-frame-number').getByText('1 / '+e.generations[1].selected_frames).waitFor();assert.equal((await planCalls(page)).filter(c=>c.data.action==='submit').length,1);
 });
 if(process.env.STUDIO_MAGUS_QUEUE_GENERATE)await check('experience-magus-parallel-generate',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_QUEUE_GENERATE,'utf8')),dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),panel=dialog.getByTestId('magus-science-jobs');await panel.getByTestId('magus-science-target').selectOption({index:1});for(const f of e.draft.snapshots)await panel.getByLabel(f.name,{exact:true}).fill(f.source);await panel.getByLabel('结构数量',{exact:true}).fill('12');await panel.getByLabel('每批结构数').fill('2');assert.equal(await panel.getByLabel('生成进程数').inputValue(),'2');await panel.getByTestId('magus-science-draft').click();await panel.getByText(e.draft.id,{exact:true}).waitFor();const [c]=await planCalls(page);assert.equal(c.data.resources.cpus,2);assert.deepEqual(c.data.parameters,e.draft.parameters);await panel.getByTestId('magus-science-submit').click();await panel.getByText(new RegExp('调度器作业号: '+e.submitted.job_id)).waitFor();await panel.getByRole('button',{name:'刷新作业状态'}).click();await panel.getByTestId('collect-cluster-results').click();await panel.getByRole('button',{name:'查看并行生成记录'}).click();const summary=panel.getByTestId('magus-generation-workers');await summary.getByText(/实际参与的进程数：2.*完成的分块数：6.*已写入结构数：12/).waitFor();await summary.getByText(e.proof.pool_sha256,{exact:true}).waitFor();await page.screenshot({path:path.join(out,'process-pool.png'),animations:'disabled'});await panel.getByRole('button',{name:'查看生成结构'}).click();await panel.getByTestId('magus-frame-number').getByText('1 / 12').waitFor();await panel.getByRole('button',{name:'下一帧'}).click();await panel.getByTestId('magus-frame-number').getByText('2 / 12').waitFor();
 });
 if(process.env.STUDIO_MAGUS_QUEUE_RESTART)await check('experience-resource-magus-queue-restart',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_QUEUE_RESTART,'utf8')),dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),panel=dialog.getByTestId('magus-science-jobs');
  await panel.getByText('最近的 MAGUS 作业',{exact:true}).click();await panel.getByRole('button',{name:new RegExp(e.parent.name)}).click();await panel.getByTestId('magus-queue-restart').click();const checkpoint=panel.getByTestId('magus-queue-checkpoint');await checkpoint.getByText(e.parent.id,{exact:true}).waitFor();assert.match(await checkpoint.innerText(),/重做代数：2/);await panel.getByText(e.draft.id,{exact:true}).waitFor();assert.deepEqual((await planCalls(page)).map(c=>[c.data.action,c.data.run_id]),[['read',e.parent.id],['restart',e.parent.id]]);await checkpoint.screenshot({path:path.join(out,'queue-restart-checkpoint.png')});
  await panel.getByTestId('magus-science-submit').click();await panel.getByText(new RegExp(`调度器作业号: ${e.submitted.job_id}`)).waitFor();await panel.getByRole('button',{name:'刷新作业状态'}).click();await panel.getByTestId('collect-cluster-results').click();await panel.getByRole('button',{name:'查看续算结果',exact:true}).click();await panel.getByTestId('magus-queue-restart-result').getByText(/已完成至第几代：3/).waitFor();await page.waitForFunction(()=>document.querySelector('[data-testid="cluster-results"] pre.console')?.textContent?.includes('last_generation'));const r=JSON.parse(await panel.locator('pre.console').innerText());assert.equal(r.output_validation.restart.parent_run,e.parent.id);assert.equal(r.output_validation.restart.last_generation,3);assert.deepEqual((await planCalls(page)).filter(c=>c.data.action==='submit').map(c=>c.data.run_id),[e.draft.id]);
 });
 if(process.env.STUDIO_MAGUS_SELFTEST)await check('experience-resource-magus-native-tests',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_SELFTEST,'utf8')),dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),panel=dialog.getByTestId('magus-science-jobs');await panel.getByTestId('magus-science-target').selectOption({index:1});await panel.getByLabel('自测套件或匹配模式').fill(e.parameters.totest);await panel.getByTestId('magus-science-draft').click();await panel.getByText(e.draft.id,{exact:true}).waitFor();const [d]=await planCalls(page);assert.deepEqual(d.data.parameters,e.parameters);assert.deepEqual(d.data.inputs,{});await panel.getByTestId('magus-science-submit').click();await panel.getByText(new RegExp(`调度器作业号: ${e.submitted.job_id}`)).waitFor();await panel.getByRole('button',{name:'刷新作业状态'}).click();await panel.getByTestId('collect-cluster-results').click();await panel.getByRole('button',{name:'查看自测结果'}).click();const r=panel.getByTestId('magus-selftest-result');await r.waitFor();await r.locator('summary').click();assert.equal(await r.locator('li').count(),3);await r.getByText(/GeneratorConfigTests.test_aliases_and_invalid_nested_values/).waitFor();await r.screenshot({path:path.join(out,'native-tests.png')});
 });
 if(process.env.STUDIO_MAGUS_ANALYSIS)await check('experience-resource-magus-generation-analysis',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_ANALYSIS,'utf8')),dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),panel=dialog.getByTestId('magus-science-jobs');await panel.getByTestId('magus-science-target').selectOption({index:1});
  await panel.getByLabel('连续代数').fill('2');await panel.getByLabel('导出 Excel 表格').check();await panel.getByLabel('导出 SVG 图').check();await panel.getByLabel('绘图算子标签（可选，逗号分隔）').fill('random');for(const s of e.draft.snapshots)await panel.getByLabel(s.name,{exact:true}).fill(s.source);
  await panel.getByTestId('magus-science-draft').click();await panel.getByText(e.draft.id,{exact:true}).waitFor();const [d]=await planCalls(page);assert.deepEqual(d.data.parameters,e.parameters);assert.equal(d.data.inputs.raw2,e.draft.inputs['results/raw2.traj']);await panel.getByTestId('magus-science-submit').click();await panel.getByText(new RegExp(`调度器作业号: ${e.submitted.job_id}`)).waitFor();await panel.getByRole('button',{name:'刷新作业状态'}).click();await panel.getByTestId('collect-cluster-results').click();await panel.getByRole('button',{name:'查看代际统计'}).click();const r=panel.getByTestId('magus-generation-report');await r.waitFor();assert.equal(await r.locator('tbody tr').count(),2);assert.ok((await r.innerText()).includes(String(e.comparison.best_energy)));await r.getByRole('button',{name:'查看逐代统计图'}).click();const img=r.getByTestId('magus-native-generation-plot');await img.waitFor();await img.evaluate(el=>el.decode());assert.ok(await img.evaluate(el=>el.naturalWidth>250));await r.screenshot({path:path.join(out,'generation-statistics.png')});
 });
 if(process.env.STUDIO_MAGUS_GETSLAB)await check('experience-resource-magus-getslab',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_GETSLAB,'utf8')),dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),panel=dialog.getByTestId('magus-science-jobs');
  await panel.getByTestId('magus-science-target').selectOption({index:1});for(const s of e.draft.snapshots)await panel.getByLabel(s.name,{exact:true}).fill(s.source);
  await panel.getByTestId('magus-science-draft').click();await panel.getByText(e.draft.id,{exact:true}).waitFor();await panel.getByTestId('magus-science-submit').click();await panel.getByText(new RegExp(`调度器作业号: ${e.submitted.job_id}`)).waitFor();await panel.getByRole('button',{name:'刷新作业状态'}).click();await panel.getByTestId('collect-cluster-results').click();await panel.getByRole('button',{name:'查看合并后的板层'}).click();
  const viewer=panel.getByTestId('magus-frame-viewer');await viewer.locator('canvas').waitFor();await viewer.getByText('1 / 1',{exact:true}).waitFor();const locks=viewer.getByTestId('magus-slab-constraints');await locks.locator('summary').click();assert.match(await locks.innerText(),/12 \/ 18/);assert.match(await locks.innerText(),/18: abc/);assert.ok(await viewer.getByRole('button',{name:'下一帧'}).isDisabled());assert.doesNotMatch(await viewer.innerText(),/总能量|最大原子力/);await viewer.locator('canvas').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,'native-assembled-slab.png'),animations:'disabled'});
 });
 if(process.env.STUDIO_MAGUS_SUBSTRATE)await check('experience-resource-magus-substrate-symmetry',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_SUBSTRATE,'utf8')),dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),panel=dialog.getByTestId('magus-science-jobs');
  await panel.getByTestId('magus-science-target').selectOption({index:1});await panel.getByLabel('Ref/layerslices.traj',{exact:true}).fill(e.draft.snapshots[0].source);
  await panel.getByTestId('magus-science-draft').click();await panel.getByText(e.draft.id,{exact:true}).waitFor();await panel.getByTestId('magus-science-submit').click();await panel.getByText(new RegExp(`调度器作业号: ${e.submitted.job_id}`)).waitFor();
  await panel.getByRole('button',{name:'刷新作业状态'}).click();await panel.getByTestId('collect-cluster-results').click();await panel.getByRole('button',{name:'查看衬底对称性'}).click();const result=panel.getByTestId('magus-substrate-result');
  assert.match(await result.innerText(),/Pmmm \(47\)/);assert.match(await result.innerText(),/3 \/ 3/);assert.ok((await result.innerText()).includes(e.report.layer_groups.join(', ')));await result.locator('summary').click();await result.screenshot({path:path.join(out,'native-substrate-symmetry.png')});
 });
 if(process.env.STUDIO_MAGUS_STRUCTURE_DIR)for(const [id,label] of [['magus-mutate','查看子代结构'],['magus-tool-inputslab','查看各层结构']])await check('experience-resource-'+id+'-structures',async page=>{
  const e=JSON.parse(await fs.readFile(path.join(process.env.STUDIO_MAGUS_STRUCTURE_DIR,id+'.json'),'utf8'));
  const dialog=await openResourceToolForm(page,'zh-CN',[e.recipe],e),panel=dialog.getByTestId('magus-science-jobs');
  await panel.getByTestId('magus-science-target').selectOption({index:1});
  for(const snap of e.draft.snapshots)await panel.getByLabel(snap.name,{exact:true}).fill(snap.source);
  if(id==='magus-mutate')await panel.getByLabel('子代结构数').fill(String(e.parameters.number));
  else await panel.getByLabel('分数坐标 z 切层边界（逗号分隔）').fill(e.parameters.slices);
  await panel.getByTestId('magus-science-draft').click();await panel.getByText(e.draft.id,{exact:true}).waitFor();const [draft]=await planCalls(page);assert.deepEqual(draft.data.parameters,e.parameters);
  await panel.getByTestId('magus-science-submit').click();await panel.getByText(new RegExp(`调度器作业号: ${e.submitted.job_id}`)).waitFor();
  await panel.getByRole('button',{name:'刷新作业状态'}).click();await panel.getByTestId('collect-cluster-results').click();await panel.getByRole('button',{name:label,exact:true}).click();
  const viewer=panel.getByTestId('magus-frame-viewer');await viewer.locator('canvas').waitFor();await viewer.getByRole('button',{name:'下一帧'}).click();await viewer.getByText('2 / 3',{exact:true}).waitFor();assert.doesNotMatch(await viewer.innerText(),/总能量|最大原子力/);
  await viewer.locator('canvas').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,id+'-frame.png'),animations:'disabled'});
 });
 if(process.env.STUDIO_MAGUS_INDEPENDENT)await check('experience-resource-magus-independent-job',async page=>{
  const e=JSON.parse(await fs.readFile(process.env.STUDIO_MAGUS_INDEPENDENT,'utf8'));
  const recipe={id:e.choice.recipe_id,name:'MAGUS search · NEP',source:{kind:'installed',executable:'/fixture/magus_queue.py'},inputs:{config:{filename:'config.yaml',format:'yaml'},'model-NEP-nep':{filename:'inputFold/NEP/nep.txt',format:'nep-model'}},test:{resources:e.draft.resources},version:'eff10ec6'};
  if(e.training){recipe.inputs['train-ML-xyz']={filename:'inputFold/ML/train.xyz',format:'extxyz'};recipe.name='MAGUS search -m · GPU NEP training';}
  const dialog=await openResourceToolForm(page,'zh-CN',[recipe],e),panel=dialog.getByTestId('magus-science-jobs');
  await panel.getByTestId('magus-science-target').selectOption({index:1});
  for(const snap of e.draft.snapshots){const input=panel.getByLabel(snap.name,{exact:true});assert.equal(await input.inputValue(),'');await input.fill(snap.source);}
  await panel.getByLabel('计算名称',{exact:true}).fill(e.draft.name);await panel.getByLabel('时长上限 · s',{exact:true}).fill(String(e.draft.max_seconds));
  await panel.getByTestId('magus-science-draft').click();await panel.getByTestId('magus-science-review').getByText(e.draft.id,{exact:true}).waitFor();
  const [draft]=await planCalls(page);assert.equal(draft.method,'tools.resource.magusDraft');assert.equal(draft.data.project_id,e.choice.project_id);
  assert.equal(draft.data.inputs['model-NEP-nep'],e.draft.inputs['inputFold/NEP/nep.txt']);assert.equal(draft.data.activation_id,e.choice.activation_id);
  if(e.training){assert.equal(draft.data.resources.gpus,1);assert.equal(draft.data.inputs['train-ML-xyz'],e.draft.inputs['inputFold/ML/train.xyz']);}
  await panel.getByTestId('magus-science-submit').click();await panel.getByText(new RegExp(`调度器作业号: ${e.submitted.job_id}`)).waitFor();
  const cancel=panel.getByRole('button',{name:'取消队列作业',exact:true});await cancel.waitFor();await page.evaluate(()=>{window.confirm=()=>false;});await cancel.click();
  await panel.getByRole('button',{name:'刷新作业状态',exact:true}).click();await panel.getByTestId('collect-cluster-results').click();
  if(e.training){const trained=panel.getByTestId('magus-queue-trained-model');await trained.getByText(e.training.model_sha256,{exact:true}).waitFor();await trained.locator('summary').click();await trained.getByText(e.training.trainer_sha256,{exact:true}).waitFor();assert.match(await trained.innerText(),/训练轮数 · 2/);await trained.screenshot({path:path.join(out,'queue-trained-model.png')});}
  await panel.getByRole('button',{name:'查看末代结构',exact:true}).click();const viewer=panel.getByTestId('magus-frame-viewer');await viewer.locator('canvas').waitFor();
  await viewer.getByRole('button',{name:'下一帧',exact:true}).click();await viewer.getByText(`${e.observations[1].structure.energy_eV} eV`,{exact:true}).waitFor();
  await viewer.getByText('本次计算使用的势文件',{exact:true}).click();await viewer.getByText(e.observations[1].models[0].sha256,{exact:true}).waitFor();await viewer.screenshot({path:path.join(out,'independent-search-result.png')});
  const calls=await planCalls(page);assert.deepEqual(calls.map(c=>[c.method,c.data.action||'draft']),[['tools.resource.magusDraft','draft'],['tools.resource.magusJob','submit'],['tools.resource.magusJob','status'],['tools.resource.magusResults','collect'],['tools.resource.magusResults','result'],['tools.resource.magusResults','result']]);
 });
  await check('experience-resource-tool-magus-operation-filter',async page=>{
   const recipes=['generate','calculate','search'].map(op=>({...resourceTestManifest,id:'magus-'+op,name:'MAGUS '+op}));
   const choices=recipes.map((recipe,i)=>({activation_id:String(i+1).repeat(64),recipe_id:recipe.id,project_id:'fixture-project',project_name:'Fixture project',environment_id:'fixture-env',scheduler:'slurm',queue:'fixture',cluster_id:'fixture-cluster'}));
   const panel=await openResourceToolForm(page,'zh-CN',recipes,{choices});
   const operation=panel.getByTestId('magus-science-operation'),target=panel.getByTestId('magus-science-target');
   await operation.waitFor();assert.equal(await target.locator('option').count(),4);
   for(const [op,text] of [['generate','生成结构'],['calculate','结构计算'],['search','结构搜索']]){
    await operation.selectOption(op);assert.equal(await target.locator('option').count(),2);
    assert((await target.locator('option').nth(1).textContent()).includes(text));
    assert.equal(await target.inputValue(),'');
   }
   await operation.selectOption('other');assert.equal(await target.count(),0);
   assert.deepEqual(await planCalls(page),[]);
  });
 await check('experience-resource-tool-magus-recipe-review',async page=>{
  const recipe={id:'magus-doctor',name:'MAGUS doctor · CPU',version:'eff10ec6',source:{kind:'installed',executable:'/fixture/magus_queue.py',sha256:'a'.repeat(64)},interpreter:'python',argv:['doctor'],support_files:['magus_cpu_input.py','magus_cpu_output.py'],inputs:{},outputs:{report:{filename:'report.json',format:'json'}},test:{inputs:{},max_seconds:90,resources:{cpus:1,gpus:0,memory_mb:512}}};
  const panel=await openResourceToolForm(page,'zh-CN',[recipe]);
  await panel.getByTestId('resource-built-in-magus').locator(':scope > summary').click();await panel.getByTestId('magus-queue-recipe').selectOption(recipe.id);
  assert.match(await panel.getByTestId('magus-resource-inputs').innerText(),/检查运行环境/);
  assert.equal(await panel.getByTestId('resource-tool-manual').count(),0);
  assert.deepEqual(await planCalls(page),[]);
  await panel.getByTestId('resource-tool-plan').click();await panel.getByTestId('resource-tool-receipt').waitFor();
  const calls=await planCalls(page);assert.deepEqual(calls.map(x=>x.method),['tools.resource.plan']);
  assert.deepEqual(calls[0].data.manifest,recipe);assert.equal(calls[0].data.queue_target_id,resourceTestTarget.queue_target_id);
 });
 await check('experience-resource-tool-magus-nep-inputs',async page=>{
  const recipe={id:'magus-search-nep',name:'MAGUS search · NEP (nep-noselect)',version:'eff10ec6',source:{kind:'installed',executable:'/fixture/magus_queue.py',sha256:'a'.repeat(64)},interpreter:'python',argv:['search-nep'],inputs:{config:{filename:'config.yaml',format:'yaml'},'model-NEP-nep':{filename:'inputFold/NEP/nep.txt',format:'nep-model'}},outputs:{receipt:{filename:'magus-receipt.json',format:'json'}},test:{inputs:{config:{path:'/fixture/workfile/search-nep.yaml'},'model-NEP-nep':{path:'/fixture/workfile/nep.txt'}},max_seconds:90}};
  const panel=await openResourceToolForm(page,'zh-CN',[recipe]);await panel.getByTestId('resource-built-in-magus').locator(':scope > summary').click();await panel.getByTestId('magus-queue-recipe').selectOption(recipe.id);
  await panel.getByLabel('inputFold/NEP/nep.txt',{exact:true}).fill('/fixture/workfile/models/carbon.nep');
  assert.equal(await panel.getByTestId('resource-tool-manual').count(),0);assert.deepEqual(await planCalls(page),[]);
  await panel.getByTestId('resource-tool-plan').click();await panel.getByTestId('resource-tool-receipt').waitFor();
  const calls=await planCalls(page);assert.deepEqual(calls.map(c=>c.method),['tools.resource.plan']);
  assert.deepEqual(calls[0].data.manifest.test.inputs['model-NEP-nep'],{path:'/fixture/workfile/models/carbon.nep'});
  assert.deepEqual(calls[0].data.manifest.argv,['search-nep']);assert.equal(calls[0].data.queue_target_id,resourceTestTarget.queue_target_id);
 });
 await check('fault-app-tool-route-drafts',async page=>{
  const panel=await openResourceToolForm(page);
  for(const [from,to,id] of [['fresh','fresh','c-a47d0549c6e500c198'],['existing','fresh','c-db393d35cdc0575cae'],['custom','fresh','c-bebee36a42b8555aaf'],['existing','existing','c-f9532d8b75df2f934f'],['custom','existing','c-1d7ab39b7dbee33730'],['fresh','custom','c-542cbb3d0d7fb3a765'],['custom','custom','c-ceaa73e9cf8543ec2e']]){
   const control=route=>panel.getByTestId('resource-tool-'+route);
   await control(from).click();assert.equal(await control(from).getAttribute('aria-pressed'),'true');
   await exerciseFault(page,id,async()=>{await control(to).click();await panel.getByTestId('resource-tool-target').waitFor();assert.equal(await control(to).getAttribute('aria-pressed'),'true');});
  }
 });
 for(const language of ['zh-CN','en'])await check(`experience-resource-tool-json-field-errors-${language}`,async page=>{
   const panel=await openResourceToolForm(page,language);
   await openAdvancedJson(panel);
   const fields=language==='en'?['Command arguments (JSON)','Inputs and outputs (JSON)','Test inputs and resources (JSON)']:['命令参数（JSON）','输入输出（JSON）','测试输入与资源（JSON）'];
   const reasons=language==='en'?['Invalid JSON syntax.','Command arguments must be a JSON array of strings.','Enter a JSON object.']:['JSON 语法有误。','运行参数必须是 JSON 字符串列表。','请填写 JSON 对象。'];
  const submit=panel.getByTestId('resource-tool-plan');
  const good=['["{output:summary}"]','{"inputs":{},"outputs":{"summary":{"filename":"summary.txt","format":"text"}},"dependencies":["fixture"]}','{"inputs":{},"max_seconds":120}'];
  const inputs=fields.map(name=>panel.getByRole('textbox',{name,exact:true}));
  for(let i=0;i<3;i++)await inputs[i].fill(good[i]);
  for(const [i,syntax,shape] of [[0,'["first" "second"]','[42]'],[1,'{"inputs":{} "outputs":{}}','null'],[2,'{"inputs":{} "max_seconds":120}','[]']]){
   for(const [value,reason] of [[syntax,reasons[0]],[shape,reasons[i===0?1:2]]]){
    await inputs[i].fill(value);await submit.click();
    const error=panel.getByText(reason,{exact:true});await error.waitFor();
    const errorId=await error.getAttribute('id');
    assert(errorId,'field feedback has an accessible reference');
    assert((await inputs[i].getAttribute('aria-describedby')??'').split(/\s+/).includes(errorId),'feedback is associated with the edited field');
    assert.equal(await inputs[i].getAttribute('aria-invalid'),'true');
    assert.equal(await inputs[i].inputValue(),value,'preserve the field text for correction');
    if(i===0&&value===syntax)await page.screenshot({path:path.join(out,`resource-tool-json-${language}.png`)});
   }
   await inputs[i].fill(good[i]);
  }
  assert.equal(await page.evaluate(()=>window.__test.manualToolCalls.some(call=>call.method==='tools.resource.plan')),false);
  await submit.click();await panel.getByTestId('resource-tool-receipt').waitFor();
  const operations=await planCalls(page);
  assert.equal(operations.length,1);
  const {method,data}=operations[0];assert.equal(method,'tools.resource.plan');
  assert.equal(data.resource_id,'ssh:tool-check-profile');assert.equal(data.profile_version,7);assert.equal(data.route,'custom');
  const {cluster_id,environment_id,queue_target_id}=resourceTestTarget;
  assert.deepEqual([data.project_id,data.cluster_id,data.environment_id,data.queue_target_id],[undefined,cluster_id,environment_id,queue_target_id]);
  assert.deepEqual(JSON.parse(JSON.stringify(data.manifest)),{...resourceTestManifest,argv:['{output:summary}'],outputs:{summary:{filename:'summary.txt',format:'text'}},dependencies:['fixture']});
 });

  await check('experience-resource-tool-structured-manifest-without-json',async page=>{
   const panel=await openResourceToolForm(page);
   const primary=panel.locator('button[data-variant="primary"]:visible');
   assert.equal(await primary.count(),1);
   assert.equal(await primary.getAttribute('data-testid'),'resource-tool-plan');
   assert.equal(await panel.getByTestId('resource-tool-io').isVisible(),false);
   const argv=['--label=seed A','{input:settings}','{input:seed}','{output:summary}'];
   for(const [index,argument] of [...argv,'unused'].entries()){
    await panel.getByTestId('resource-tool-add-argument').click();
    await panel.getByTestId('resource-tool-argument').nth(index).fill(argument);
   }
   await panel.getByRole('button',{name:'移除参数 5',exact:true}).click();
   const addPort=async(direction,id,filename,format)=>{
    await panel.getByTestId('resource-tool-'+direction+'-name').fill(id);
    await panel.getByTestId('resource-tool-'+direction+'-port-add').click();
    const row=panel.locator(`[data-testid="resource-tool-${direction}-port"][data-port-id="${id}"]`);
    await row.getByTestId('resource-tool-port-filename').fill(filename);
    await row.getByTestId('resource-tool-port-format').fill(format);
   };
   await addPort('input','settings','settings.ini','text');
   await addPort('input','seed','seed.xyz','xyz');
   await addPort('output','summary','summary.txt','text');
   const setFixture=async(name,kind,value)=>{
    const row=panel.locator(`[data-testid="resource-tool-test-input"][data-port-id="${name}"]`);
    await row.getByTestId('resource-tool-test-input-kind').selectOption(kind);
    await row.getByTestId('resource-tool-test-input-value').fill(value);
   };
   await setFixture('settings','text','mode=sample\nshots=4\n');
   await setFixture('seed','path','/fixture/authorized/seed.xyz');
   for(const [field,value] of Object.entries({'max-seconds':'45',cpus:'2',gpus:'0','memory-mb':'128',qos:'short'})){
    await panel.getByTestId('resource-tool-test-'+field).fill(value);
   }
   const submit=panel.getByTestId('resource-tool-plan'),pendingPort=panel.getByTestId('resource-tool-output-name');
   await pendingPort.fill('unapplied');
   await submit.click();
   assert.match(await pendingPort.evaluate(node=>node.validationMessage),/请添加端口或清空/);
   assert.deepEqual(await planCalls(page),[]);
   await pendingPort.clear();
   await panel.getByTestId('resource-tool-test-max-seconds').scrollIntoViewIfNeeded();
   await page.screenshot({path:path.join(out,'resource-tool-structured-manifest.png')});
   await submit.click();
   await panel.getByTestId('resource-tool-receipt').waitFor();
   assert.equal(await primary.count(),1);
   assert.equal(await primary.getAttribute('data-testid'),'resource-tool-start');
   const [call,...extra]=await planCalls(page);
   assert.deepEqual(extra,[]);assert.equal(call.method,'tools.resource.plan');
   const {cluster_id,environment_id,queue_target_id}=resourceTestTarget;
   assert.deepEqual([call.data.resource_id,call.data.profile_version,call.data.project_id,call.data.cluster_id,call.data.environment_id,call.data.queue_target_id],['ssh:tool-check-profile',7,undefined,cluster_id,environment_id,queue_target_id]);
   assert.deepEqual(call.data.manifest,{...resourceTestManifest,argv,
    inputs:{settings:{filename:'settings.ini',format:'text'},seed:{filename:'seed.xyz',format:'xyz'}},
    outputs:{summary:{filename:'summary.txt',format:'text'}},
    test:{inputs:{settings:{text:'mode=sample\nshots=4\n'},seed:{path:'/fixture/authorized/seed.xyz'}},max_seconds:45,resources:{cpus:2,gpus:0,memory_mb:128,qos:'short'}}});
  });

  await check('experience-resource-tool-advanced-source-and-invalid-draft-remain-intact',async page=>{
   const panel=await openResourceToolForm(page,'en');
   await openAdvancedJson(panel);
   const io=panel.getByTestId('resource-tool-io'),test=panel.getByTestId('resource-tool-test');
   const original='{"inputs":{},"outputs":{"summary":{"filename":"before.txt","format":"text"}},"parameters":{"scale":0.01230e+2},"future":{"extra":9007199254740993},"support_files":["seed.dat"],"dependencies":["python"]}';
   const testSource='{"inputs":{}, "max_seconds":120, "outputs":{"summary":{"min_bytes":1,"contains":"done"}}}';
   await io.fill(original);
   await test.fill(testSource);
   await panel.getByTestId('resource-tool-port-filename').fill('after.txt');
   await panel.getByTestId('resource-tool-test-max-seconds').fill('33');
   const edited=original.replace('before.txt','after.txt');
   assert.equal(await io.inputValue(),edited);
   assert.equal(await test.inputValue(),testSource.replace('120','33'));
   const submit=panel.getByTestId('resource-tool-plan');
   await submit.click();
   await panel.getByText('A JSON number would lose precision when saved.',{exact:true}).waitFor();
   assert.equal(await io.getAttribute('aria-invalid'),'true');
   const describedBy=await io.getAttribute('aria-describedby');
   assert.equal(await page.evaluate(id=>document.getElementById(id)?.textContent,describedBy),'A JSON number would lose precision when saved.');
   assert.deepEqual(await planCalls(page),[]);
   assert.equal(await io.inputValue(),edited);
   const unsupported=edited.replace('9007199254740993','41');
   await io.fill(unsupported);
   await submit.click();
   const fault=panel.locator('.aml-error-state').filter({hasText:'Cannot check resource tools right now'});
   await fault.getByRole('alert').waitFor();
   await fault.locator('summary').click();
   await fault.getByText(/Invalid resource tool request fields/).waitFor();
   assert.deepEqual((await planCalls(page)).map(call=>call.data.manifest.future),[{extra:41}]);
   assert.equal(await io.inputValue(),unsupported);
   const name=panel.getByTestId('resource-tool-input-name');
   await name.fill('unapplied');
   await io.fill('{"outputs":');
   await name.waitFor({state:'hidden'});
   assert.equal(await io.inputValue(),'{"outputs":');
   const corrected=edited.replace('"future":{"extra":9007199254740993},','');
   await io.fill(corrected);
   await name.waitFor();
   assert.equal(await name.inputValue(),'unapplied');
   await name.clear();
   await submit.click();
   await panel.getByTestId('resource-tool-receipt').waitFor();
   const [,call,...extra]=await planCalls(page);
   assert.deepEqual(extra,[]);
   assert.deepEqual(call.data.manifest,{...resourceTestManifest,...JSON.parse(corrected),test:JSON.parse(testSource.replace('120','33'))});
  });

 await check('experience-resource-tool-late-reads-and-writes-stay-with-their-owner',async page=>{
  await page.evaluate(async({target,manifest})=>{
   const Component=(await import('/frontend/features/tools/ResourceToolSetup.tsx')).default;
   const standard=window.studio.invoke;
   const destinations={
    'ssh:first:2':[{...target,environment_id:'first-v2'}],
    'ssh:second:7':[{...target,environment_id:'second-v7-one'},{...target,environment_id:'second-v7-two',queue_target_id:'other-queue'}],
    'ssh:second:8':[{...target,environment_id:'second-v8'}]
   };
   const f=window.__test.resourceOwners={destinations,calls:[],latest:{},gates:{},waiting:{}};
   f.open=(resourceId,profileVersion,options={})=>window.testRoot.render(window.React.createElement(Component,{resourceId,profileVersion,resourceName:'Same-name fixture',conversationId:'codex:tool-check',onClose(){},...options}));
   f.notify=resource_id=>window.__test.events.forEach(listener=>listener({method:'studio/resourceToolSetupChanged',params:{resource_id}}));
   f.defer=(method,key,name)=>{f.gates[method+' '+key]=name;};
   window.studio.invoke=async(method,data)=>{
    if(!method.startsWith('tools.resource.'))return standard(method,data);
    const key=`${data.resource_id}:${data.profile_version}`;
    f.calls.push({method,data});
    if(!(key in destinations))throw Error('Unknown fixture resource scope');
    let result;
    if(method==='tools.resource.list')result={targets:destinations[key],setups:f.latest[key]?[f.latest[key]]:[]};
    else if(method==='tools.resource.plan'){
     const chosen=destinations[key].find(item=>item.environment_id===data.environment_id&&item.queue_target_id===data.queue_target_id);
     if(!chosen)throw Error('Fixture plan selected a replaced target');
     result={id:'plan-'+key,resource_id:data.resource_id,workspace_id:'fixture-workspace',route:'custom',status:'planned',stage:'review',revision:1,plan_sha256:'a'.repeat(64),manifest:{...manifest,name:'Plan '+key},target:chosen,install_root:'/fixture/software',activity:[]};
    }else throw Error('Unexpected fixture operation '+method);
    const gate=f.gates[method+' '+key];delete f.gates[method+' '+key];
    if(gate)await new Promise((resolve,reject)=>{f.waiting[gate]={resolve,reject};});
    if(method==='tools.resource.plan')f.latest[key]=result;
    return result;
   };
   f.defer('tools.resource.list','ssh:first:2','oldResourceList');f.open('ssh:first',2);
  },{target:resourceTestTarget,manifest:resourceTestManifest});
  const panel=page.getByTestId('resource-tool-setup'),target=panel.getByTestId('resource-tool-target');
  const labels=['工具名称','工具 ID','工具版本','远端程序绝对路径'];
  const calls=()=>page.evaluate(()=>window.__test.resourceOwners.calls);
  const waiting=gate=>page.waitForFunction(name=>!!window.__test.resourceOwners.waiting[name],gate);
  await waiting('oldResourceList');
  await page.evaluate(()=>window.__test.resourceOwners.open('ssh:second',7));
  await openManualForm(panel,labels);
  await target.locator('option').filter({hasText:'second-v7-one'}).waitFor({state:'attached'});
  await target.selectOption({label:'second-v7-one · slurm fixture'});
  await page.evaluate(()=>{
   const f=window.__test.resourceOwners;
   f.waiting.oldResourceList.reject(Error('Late failure from earlier resource'));
   f.defer('tools.resource.list','ssh:second:7','oldEventList');f.notify('ssh:second');
  });
  await waiting('oldEventList');
  await page.evaluate(()=>{
   const f=window.__test.resourceOwners;
   f.destinations['ssh:second:7']=f.destinations['ssh:second:7'].slice(1);f.notify('ssh:second');
  });
  await target.locator('option').filter({hasText:'second-v7-one'}).waitFor({state:'detached'});
  await page.evaluate(async()=>{
   window.__test.resourceOwners.waiting.oldEventList.resolve();
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  assert.equal(await target.inputValue(),'','an explicit disappeared target must be reselected');
  assert.equal(await target.locator('option').filter({hasText:'second-v7-one'}).count(),0);
  assert.equal(await panel.getByRole('alert').count(),0);
  assert.equal(await panel.getByTestId('resource-tool-plan').isEnabled(),false);
  await target.selectOption({label:'second-v7-two · slurm fixture'});
  await page.evaluate(()=>window.__test.resourceOwners.defer('tools.resource.plan','ssh:second:7','oldVersionPlan'));
  await panel.getByTestId('resource-tool-plan').click();await waiting('oldVersionPlan');
  await page.evaluate(()=>window.__test.resourceOwners.open('ssh:second',8));
  await openManualForm(panel,labels);
  await target.locator('option').filter({hasText:'second-v8'}).waitFor({state:'attached'});
  await page.evaluate(async()=>{
   window.__test.resourceOwners.waiting.oldVersionPlan.resolve();
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  assert.equal(await panel.getByTestId('resource-tool-receipt').count(),0);
  assert.equal(await panel.getByRole('alert').count(),0);
  await page.evaluate(()=>window.__test.resourceOwners.defer('tools.resource.plan','ssh:second:8','currentPlan'));
  await panel.getByTestId('resource-tool-plan').click();await waiting('currentPlan');
  const listsBefore=(await calls()).filter(call=>call.method==='tools.resource.list').length;
  await page.evaluate(()=>{
   const f=window.__test.resourceOwners;
   f.notify('ssh:first');f.notify('ssh:second');f.notify('ssh:second');
  });
  assert.equal((await calls()).filter(call=>call.method==='tools.resource.list').length,listsBefore);
  await page.evaluate(()=>window.__test.resourceOwners.waiting.currentPlan.resolve());
  const receipt=panel.getByTestId('resource-tool-receipt');await receipt.getByRole('heading',{name:'Plan ssh:second:8 · 1.2.0',exact:true}).waitFor();
  const after=await calls();
  assert.equal(after.filter(call=>call.method==='tools.resource.list').length,listsBefore+1);
  assert.deepEqual(after.filter(call=>call.method==='tools.resource.plan').map(({data})=>[data.resource_id,data.profile_version,data.environment_id]),[
   ['ssh:second',7,'second-v7-two'],['ssh:second',8,'second-v8']
  ]);
 });

 await check('experience-resource-tool-poll-keeps-the-latest-revision',async page=>{
  await page.evaluate(async({manifest,target})=>{
   const Component=(await import('/frontend/features/tools/ResourceToolSetup.tsx')).default;
   const standard=window.studio.invoke,resourceId='ssh:poll-fixture',profileVersion=6;
   const receipt={id:'checking-tool',resource_id:resourceId,workspace_id:'fixture-workspace',route:'custom',status:'testing',stage:'test',revision:1,plan_sha256:'d'.repeat(64),manifest,target,install_root:'/fixture/software',activity:[],message:'First testing observation'};
   const f=window.__test.toolPoll={calls:[],row:receipt};
   f.notify=()=>window.__test.events.forEach(listener=>listener({method:'studio/resourceToolSetupChanged',params:{resource_id:resourceId}}));
   window.studio.invoke=async(method,data)=>{
    if(!method.startsWith('tools.resource.'))return standard(method,data);
    f.calls.push({method,data});
    if(data.resource_id!==resourceId||data.profile_version!==profileVersion)throw Error('Status used a different resource scope');
    if(method==='tools.resource.list')return {setups:[f.row],targets:[target]};
    if(method!=='tools.resource.status'||data.setup_id!==receipt.id)throw Error('Unexpected resource tool operation');
    if(!f.finishOldPoll)return new Promise(resolve=>{f.finishOldPoll=()=>resolve({...receipt,message:'Late first observation'});});
    return f.row;
   };
   window.testRoot.render(window.React.createElement(Component,{resourceId,profileVersion,resourceName:'Polling fixture',onClose(){}}));
  },{manifest:resourceTestManifest,target:resourceTestTarget});
  const panel=page.getByTestId('resource-tool-setup');
  await panel.getByRole('button',{name:'Fixture analysis · 1.2.0',exact:true}).click();
  const receipt=panel.getByTestId('resource-tool-receipt');
  await receipt.getByText('First testing observation',{exact:true}).waitFor();
  await page.waitForFunction(()=>typeof window.__test.toolPoll.finishOldPoll==='function');
  await page.evaluate(()=>{
   const f=window.__test.toolPoll;
   f.row={...f.row,revision:2,message:'Current testing observation'};f.notify();
  });
  await receipt.getByText('Current testing observation',{exact:true}).waitFor();
  await page.evaluate(async()=>{
   window.__test.toolPoll.finishOldPoll();
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  assert.equal(await receipt.getByText('Current testing observation',{exact:true}).isVisible(),true);
  assert.equal(await receipt.getByText('Late first observation',{exact:true}).count(),0);
  const statusCalls=()=>page.evaluate(()=>window.__test.toolPoll.calls.filter(call=>call.method!=='tools.resource.list'));
  const before=(await statusCalls()).length;
  await page.evaluate(()=>{const f=window.__test.toolPoll;f.row={...f.row,revision:3,status:'active',stage:'active',message:'Current activation receipt'};});
  await receipt.getByTestId('resource-tool-refresh').click();
  await receipt.getByText('Current activation receipt',{exact:true}).waitFor();
  await exerciseFault(page,'c-a73680a1c7d0cb7902',async()=>{
   await page.evaluate(()=>{const f=window.__test.toolPoll;f.row={...f.row,revision:4,status:'failed',stage:'test',message:'Tool execution failed on original target'};});
   await receipt.getByTestId('resource-tool-refresh').click();
   await receipt.getByText('Tool execution failed on original target',{exact:true}).waitFor();
  });
  const after=await statusCalls();assert(after.length>before);
  for(const call of after)assert.deepEqual(call,{method:'tools.resource.status',data:{resource_id:'ssh:poll-fixture',profile_version:6,setup_id:'checking-tool'}});
 });

 await check('managed-tools-experience-follows-the-restored-conversation',async page=>{
  await page.evaluate(()=>{
   const original=window.studio.invoke;
   const provider='deepseek',threadId='isolated-managed-tool-chat';
   const conversation={id:provider+':'+threadId,provider,threadId,name:'隔离测试 · 集群队列',projectId:null,taskId:null};
   const ready={status:'blocked',count:0,managedCompute:true,threadId,managedTools:{status:'ready',count:3}};
   const f=window.managedToolFixture={calls:[],compute:0,errors:[],sendStatus(params){
    window.__test.events.forEach(fn=>fn({provider,method:'studio/toolsStatus',params:{...ready,...params}}));
   }};
   window.studio.invoke=async(method,data)=>{
    f.calls.push({method,data});
    if(method==='agent.connect')return {tools:ready};
    if(method==='agent.tools')return ready;
    if(method==='agent.account')return {credentialStored:true};
    if(method==='conversation.remember')return conversation;
    if(method==='conversation.list')return [conversation];
    if(method==='agent.rpc'){
     if(data.method==='model/list')return {data:[{id:'fixture-model',model:'fixture-model',isDefault:true}]};
     if(['thread/read','thread/resume'].includes(data.method))return {thread:{id:threadId,turns:[]},model:'fixture-model'};
    }
    return original(method,data);
   };
   return window.renderTest('Agent',{planningMode:false,onPlanningModeChange(){},context:'{}',computeConnected:false,
    onConnectCompute:()=>{f.compute++;},onError:error=>f.errors.push(String(error)),sessionSelection:{nonce:'fixture-restore',conversation}});
  });
  await page.getByTestId('agent-options-summary').getByText(/fixture-model/).waitFor();
  await page.getByTestId('agent-options').click();
  const status=page.getByTestId('agent-tools-status');
  await status.getByText('托管计算工具通道已连接',{exact:true}).waitFor();
  assert.equal(await status.getAttribute('data-status'),'ready');
  assert.equal(await page.getByTestId('agent-tool-repair').count(),0);
  assert.equal(await page.getByTestId('agent-workflow-tools-status').count(),0);
  await page.screenshot({path:path.join(out,'managed-tools-restored-ready.png')});

  // A status for another chat must not replace the displayed one.
  const incomplete={status:'blocked',count:2,message:'当前对话的托管计算工具清单不完整。'};
  await page.evaluate(managedTools=>window.managedToolFixture.sendStatus({threadId:'foreign-chat',managedTools}),incomplete);
  assert.equal(await status.getAttribute('data-status'),'ready');
  await page.evaluate(managedTools=>window.managedToolFixture.sendStatus({managedTools}),incomplete);
  const repair=page.getByTestId('agent-managed-tools-repair');
  await repair.waitFor();
  assert.equal(await repair.innerText(),'修复工具连接');
  await page.screenshot({path:path.join(out,'managed-tools-incomplete.png')});
  await page.locator('.composer textarea').fill('继续查询同一个资源。');
  await repair.click();
  await status.getByText('托管计算工具通道已连接',{exact:true}).waitFor();
  assert.equal(await page.locator('.composer textarea').inputValue(),'继续查询同一个资源。');
  const {calls,compute,errors}=await page.evaluate(()=>window.managedToolFixture);
  assert.equal(compute,0);assert.deepEqual(errors,[]);
  assert.deepEqual(calls.filter(call=>call.method==='agent.connect').at(-1).data,
   {provider:'deepseek',threadId:'isolated-managed-tool-chat',repairTools:'managed'});
  assert(!calls.some(call=>call.method==='worker.connect'||call.method==='agent.rpc'&&call.data.method==='turn/start'));
 });
}
