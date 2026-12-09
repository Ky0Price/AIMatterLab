import {useConfirm} from '../../ui/ConfirmDialog';
import Notice from '../../ui/Notice';
import Disclosure from '../../ui/Disclosure';
import {NativeOptions} from './MagusNativeOptions';
import {useEffect,useRef,useState} from 'react';
import type {TypedInvoke} from '../../../contracts/dto/ipc';
import type {ClusterRun} from '../../../contracts/dto/runs';
import type {MagusJobChoice,ResourceToolRef,ResourceToolManifest,ResourceToolLibrary} from '../../../contracts/dto/resource-tools';
import {invoke} from '../../api/studio';
import {operationErrorMessage,type OperationId} from '../../api/operation-diagnostics';
import {t} from '../../ui/i18n';
import ClusterResults from '../cluster/ClusterResults';
import {SuiteSelector} from './MagusSelfTest';
import {AnalysisOptions,analysisFiles} from './MagusAnalysis';
import {GenerateOptions} from './MagusGenerateOptions';
import {isPa,ParallelSearchOptions} from './MagusParallelSearch';
import {queuedSearch,QueueChildren,QueueLimits} from './MagusQueuedSearch';
import MagusStructureOptions from './MagusStructureOptions';
import MagusProjectManifest from './MagusProjectManifest';
import MagusValidateOptions from './MagusValidateOptions';
import {TernaryOptions} from './MagusTernary';
import {MtpInputHint,mtpLabel} from './MagusSharedMtp';
import {seedNamesFromPorts} from './MagusSearchSeeds';
import {StageEditor,stagePorts,stageRecipe} from './MagusStageChain';

const request:TypedInvoke=invoke;
const keyOf=(choice:MagusJobChoice)=>JSON.stringify([choice.project_id,choice.activation_id]);
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);

export default function MagusResourceJobs({resource,library,suspended}:{resource:ResourceToolRef;library:ResourceToolLibrary;suspended:boolean}){
 const confirm=useConfirm();
 const choices=library.magus_jobs||[];
 const [key,setKey]=useState(''),[run,setRun]=useState<ClusterRun|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false);
 const mounted=useRef(false),flight=useRef(false),epoch=useRef(0);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;epoch.current++;};},[]);
 useEffect(()=>{epoch.current++;flight.current=false;setBusy(false);},[suspended]);
 const choice=choices.find(c=>keyOf(c)===key),recipe=library.magus_recipes?.find(r=>r.id===choice?.recipe_id);
 async function operation(work:()=>Promise<ClusterRun>,submission=false,operationId:OperationId='magus.prepare-job'){
  if(flight.current||suspended)return;flight.current=true;setBusy(true);setError('');const before=epoch.current;
  try{const r=await work();if(mounted.current&&before===epoch.current){setRun(r);setUncertain(false);}}
  catch(e){if(mounted.current&&before===epoch.current){setError(operationErrorMessage(operationId,e));if(submission)setUncertain(true);}}
  finally{if(mounted.current&&before===epoch.current){flight.current=false;setBusy(false);}}
 }
 const open=(id:string)=>void operation(()=>request('tools.resource.magusJob',{...resource,action:'read',run_id:id}),false,'magus.open-job');
 return <section className="card" data-testid="magus-science-jobs"><h3>{t('运行 MAGUS 作业')}</h3>
  {!run&&<><p>{t('使用此资源上已通过测试的功能。本次科学作业使用你选择的项目文件。')}</p>
   {choices.length?<label>{t('项目、环境、队列与功能')}<select data-testid="magus-science-target" value={key} disabled={busy||suspended} onChange={e=>{setKey(e.currentTarget.value);setError('');}}><option value="">{t('请选择')}</option>{choices.map(c=><option value={keyOf(c)} key={keyOf(c)}>{c.project_name} · {c.environment_id} · {c.scheduler} {c.queue} · {library.magus_recipes?.find(r=>r.id===c.recipe_id)?.name||c.recipe_id}{c.magus_kim?' · '+c.magus_kim.model.id:''} · {c.activation_id.slice(0,8)}</option>)}</select></label>:<p>{t('尚无项目获准使用已测试的 MAGUS 功能。请先完成队列测试，再在计算项目中授权该功能。')}</p>}
   {choice&&recipe&&<DraftForm key={key} choice={choice} recipe={recipe} resource={resource} disabled={busy||suspended} prepare={operation}/>}
   {!!library.magus_recent?.length&&<Disclosure summary={<> {t('最近的 MAGUS 作业')}</>}>{library.magus_recent.map(r=><button type="button" className="button" key={r.id} disabled={busy} onClick={()=>open(r.id)}>{r.name} · {r.project_id} · {r.status}</button>)}</Disclosure>}
  </>}
  {run&&<section data-testid="magus-science-review"><h4>{run.name}</h4><p>{run.project_id} · {run.cluster_id} · {run.cluster.scheduler} {run.resources.queue} · {run.engine}</p>
   <p>{run.status} · Job ID: {run.job_id||t(['draft','ready'].includes(run.status)?'未提交':'等待核对')} · {run.resources.cpus} CPU · {run.resources.gpus} GPU · {run.resources.memory_mb} MiB · {run.max_seconds==null?t('使用队列默认时限'):run.max_seconds+' s'}</p>
   <small>{t('运行记录')} · <code>{run.id}</code></small>
   {run.bound_invocation?.owner?.magus_input_manifest&&<p>{t('项目输入清单')} · <code>{run.bound_invocation.owner.magus_input_manifest.source}</code><br/>SHA-256 · <code>{run.bound_invocation.owner.magus_input_manifest.sha256}</code></p>}
   {queuedSearch(run.engine)&&<QueueChildren run={run}/>}
    {run.bound_invocation?.owner?.restart&&<p data-testid="magus-queue-checkpoint">{t('父作业')} · <code>{run.bound_invocation.owner.restart.parent_run}</code> · Job ID {run.bound_invocation.owner.restart.parent_job_id} · {t('重做代数')}：{run.bound_invocation.owner.restart.generation} · {t('检查点文件数')}：{Object.keys(run.bound_invocation.owner.restart.files).length}</p>}
    {['private.magus-search','private.magus-search-nep','private.magus-search-ml-nep','private.magus-search-vasp'].includes(run.engine)&&['failed','cancelled'].includes(run.status)&&(run.exit||run.identity_verified)&&run.execution_check?.status==='passed'&&<button type="button" className="button" data-testid="magus-queue-restart" disabled={busy||uncertain||suspended} onClick={()=>void operation(()=>request('tools.resource.magusJob',{...resource,run_id:run.id,action:'restart'}),false,'magus.restart-job')}>{t('创建续算草稿')}</button>}
    <dl>{run.snapshots.map(f=><div key={f.name}><dt>{f.name}</dt><dd><code>{f.source}</code><br/>SHA-256 · <code>{f.sha256}</code></dd></div>)}</dl>
   <Disclosure summary={<> {t('将执行的提交脚本')}</>}><pre>{run.script}</pre></Disclosure>
   {['draft','ready'].includes(run.status)&&<button type="button" className="button primary" disabled={busy||uncertain||suspended} data-testid="magus-science-submit" onClick={()=>void operation(()=>request('tools.resource.magusJob',{...resource,run_id:run.id,action:'submit'}),true,'run.cluster-submit')}>{t('审阅完成，提交到集群')}</button>}
   <button type="button" className="button" disabled={busy||suspended} onClick={()=>void operation(()=>request('tools.resource.magusJob',{...resource,run_id:run.id,action:'status'}),false,'magus.status-job')}>{t('核对原作业状态')}</button>
   {['queued','running'].includes(run.status)&&!run.cancellation&&<button type="button" className="button" disabled={busy||uncertain||suspended} onClick={async()=>{const before=epoch.current;if(await confirm({title:t('取消队列作业'),target:run.name+' · '+run.job_id,consequence:t('取消已核对的队列作业？'),confirmLabel:t('取消队列作业'),tone:'danger'})&&mounted.current&&before===epoch.current)void operation(()=>request('tools.resource.magusJob',{...resource,run_id:run.id,action:'cancel'}),true,'run.cluster-cancel');}}>{t('取消队列作业')}</button>}
   {run.cancellation&&<Notice compact>{t('取消请求')} · {run.cancellation.status}</Notice>}
   {uncertain&&<Notice compact>{t('请先核对原作业状态，不要重新准备或提交。')}</Notice>}
   <ClusterResults key={run.id} run={run} connected={!suspended} onError={e=>setError(errorText(e))} access={(action,name,frame)=>request('tools.resource.magusResults',{...resource,run_id:run.id,action,...name!==undefined&&{name},...frame!==undefined&&{frame}})}/>
   <button type="button" className="button" disabled={busy||uncertain} onClick={()=>{setRun(null);setKey('');setError('');}}>{t('返回作业选择')}</button>
  </section>}
  {busy&&<Notice compact>{t('处理中…')}</Notice>}{error&&<Notice compact severity="error">{error}</Notice>}
 </section>;
}

function DraftForm({choice,recipe,resource,disabled,prepare}:{choice:MagusJobChoice;recipe:ResourceToolManifest;resource:ResourceToolRef;disabled:boolean;prepare:(action:()=>Promise<ClusterRun>)=>Promise<void>}){
 const phaseJob=recipe.id==='magus-summary-phase';
 const [inputs,setInputs]=useState<Record<string,string>>(()=>Object.fromEntries(Object.entries(recipe.inputs).map(([port,f])=>[phaseJob?f.filename:port,''])));
 const [name,setName]=useState(recipe.name),[seconds,setSeconds]=useState<number|''>(''),[cpus,setCpus]=useState(recipe.test.resources?.cpus||1),[memory,setMemory]=useState(recipe.test.resources?.memory_mb||512);
 const [params,setParams]=useState(recipe.parameters||{}),identity=useRef({stamp:'',id:''});
 const [manifest,setManifest]=useState<string>();
 const dftb=choice.magus_dftb,el=String(params.elements||'C');
 const dftbPorts=(s:string)=>Object.fromEntries([['config',{filename:'config.yaml'}],['structures',{filename:'structures.traj'}],['template',{filename:'inputFold/TB/dftb.yaml'}],...[...s].flatMap(a=>[...s].map(b=>[a+'-'+b,{filename:`inputFold/TB/${a}-${b}.skf`}]))]) as Record<string,{filename:string}>;
 const staged=stageRecipe(recipe.id),calculate=recipe.id==='magus-calculate-stages';
 const poolStages=recipe.id==='magus-search-stages-pool';
 const seedNames=seedNamesFromPorts(Object.keys(inputs));
 const chainPorts=staged?stagePorts(String(params.stage_chain),calculate,poolStages,seedNames):{};
 function setChain(next:string,mode:string,seeds=seedNames){const old=Object.fromEntries(Object.entries(chainPorts).map(([port,p])=>[p.filename,inputs[port]||'']));setInputs(Object.fromEntries(Object.entries(stagePorts(next,calculate,poolStages,seeds)).map(([port,p])=>[port,old[p.filename]||''])));setParams({stage_chain:next,...(calculate?{mode}:{})});}
 return <form onSubmit={e=>{e.preventDefault();const args={...resource,activation_id:choice.activation_id,project_id:choice.project_id,cluster_id:choice.cluster_id,environment_id:choice.environment_id,name,...(manifest===undefined?{inputs}:{inputs:{},input_manifest:manifest}),parameters:params,resources:{cpus,gpus:choice.required_gpus??0,memory_mb:memory},max_seconds:seconds===''?null:seconds};
  const stamp=JSON.stringify(args);if(identity.current.stamp!==stamp)identity.current={stamp,id:crypto.randomUUID()};void prepare(()=>request('tools.resource.magusDraft',{...args,request_id:identity.current.id}));}}>
  <fieldset disabled={disabled}><legend>{recipe.name}</legend>
   {dftb&&<div data-testid="dftb-queue-binding"><p>DFTB+ {dftb.release} · SCC · ASE {dftb.ase} · NumPy {dftb.numpy}<br/>ELF SHA-256 · <code>{dftb.libraries_sha256}</code></p><label>{t('参数集元素')}<select value={el} onChange={e=>{const s=e.currentTarget.value;setParams({elements:s});setInputs(Object.fromEntries(Object.keys(dftbPorts(s)).map(k=>[k,inputs[k]||''])));}}><option value="C">C</option><option value="H">H</option><option value="HC">H + C</option></select></label></div>}
    {recipe.id.startsWith('magus-dataset-')&&<p>{recipe.id.startsWith('magus-dataset-dp-otf')?<>{t('按元素组成导出 DeePMD 数据，不划分训练集或拟合势。')} · dataset.yaml: type_map / stress_unit</>:<>{t('训练数据划分，不加载势或启动拟合。')} · dataset.yaml: split_ratios / train_mode / seed / stress_unit</>}</p>}
    {choice.magus_kim&&<div data-testid="kim-queue-binding"><p>OpenKIM · {t('模型与驱动')} · KIM API {choice.magus_kim.api_version}<br/><code>{choice.magus_kim.model.id}</code><br/>SHA-256 · <code>{choice.magus_kim.model.sha256}</code><br/><code>{choice.magus_kim.driver.id}</code></p><label>{t('计算模式')}<select value={String(params.geometry)} onChange={e=>setParams({geometry:e.target.value})}>{recipe.id==='magus-calculate-kim'&&<option value="scf">{t('固定势单点计算')}</option>}<option value="fixed">{t('固定晶胞离子弛豫')}</option><option value="variable">{t('变胞弛豫')}</option></select></label><small>MainCalculator.model: <code>{choice.magus_kim.model.id}</code>{params.geometry!=='scf'&&<> · relaxLattice: <code>{String(params.geometry==='variable')}</code></>}</small></div>}
    {choice.magus_lammps&&<p data-testid="lammps-queue-binding">LAMMPS {choice.magus_lammps.version} · {choice.magus_lammps.pair_style} · metal · run 0<br/>ELF SHA-256 · <code>{choice.magus_lammps.libraries_sha256}</code></p>}
    {choice.magus_phase&&<p>ASE {choice.magus_phase.ase} · SciPy {choice.magus_phase.scipy} · spglib {choice.magus_phase.spglib}</p>}
    {choice.magus_fixed_model?.mode==='relax'&&<p>MainCalculator · <code>relaxLattice: false</code> ({t('定胞弛豫')}) / <code>relaxLattice: true</code> ({t('变胞弛豫')})</p>}
    {choice.magus_fixed_model&&<p data-testid="fixed-model-binding">{choice.magus_fixed_model.calculator} {choice.magus_fixed_model.version} · {choice.magus_fixed_model.device.toUpperCase()} · PyTorch {choice.magus_fixed_model.torch}<br/>{t('计算环境')} SHA-256 · <code>{choice.magus_fixed_model.implementation_sha256}</code>{choice.magus_fixed_model.sha256&&<><br/>MPtrj {choice.magus_fixed_model.model_version} · SHA-256 · <code>{choice.magus_fixed_model.sha256}</code></>}</p>}
    {recipe.id.startsWith('magus-calculate-external-dp')&&<p>{t('按资源登记的模型编号和 SHA-256 选择冻结图。')} · {choice.required_gpus?'GPU':'CPU'} · relaxLattice<br/>{Object.entries(choice.magus_programs?.dp?.deepmd?.models||{}).map(([id,m])=><span key={id}>{id} · {m.type_map.join(', ')} · <code>{m.sha256}</code><br/></span>)}</p>}
    {recipe.id==='magus-calculate-external-confine'&&<p>{t('使用有受限势补丁的 VASP；PAW 留在计算资源。')} · structureType: confined_1d / confined_2d · LJ_D / LJ_A / LJ_W</p>}
    {Object.entries(choice.magus_programs||{}).map(([key,exe])=><p key={key}>{key} · <code>{exe.path}</code><br/>SHA-256 · <code>{exe.sha256}</code></p>)}
    {choice.magus_molecular&&<p data-testid="molecular-tested-runtime">MoleculeSPGGenerator · gensym {choice.magus_molecular.gensym} · NetworkX {choice.magus_molecular.networkx} · spglib {choice.magus_molecular.spglib}<br/>{t('计算环境')} SHA-256 · <code>{choice.magus_molecular.sha256}</code></p>}
   {choice.magus_layer&&<p data-testid="layer-tested-runtime">LayerSPGGenerator · gensym {choice.magus_layer.gensym} · spglib {choice.magus_layer.spglib}<br/>{t('计算环境')} SHA-256 · <code>{choice.magus_layer.sha256}</code></p>}
   {choice.magus_binary_hull&&<p data-testid="binary-tested-runtime">EMT · ASE {choice.magus_binary_hull.ase} · SciPy {choice.magus_binary_hull.scipy}<br/>{t('计算环境')} SHA-256 · <code>{choice.magus_binary_hull.sha256}</code></p>}
   {choice.magus_ani&&<p data-testid="ani-tested-ensemble">{choice.magus_ani.model} · TorchANI {choice.magus_ani.torchani} · CPU<br/>SHA-256 · <code>{choice.magus_ani.resource_sha256}</code></p>}
   {choice.magus_xtb&&<p data-testid="xtb-tested-library">xtb-python {choice.magus_xtb.version} · CPU<br/>libxtb SHA-256 · <code>{choice.magus_xtb.libxtb_sha256}</code></p>}
   {choice.magus_tblite&&<p data-testid="tblite-tested-library">TBLite {choice.magus_tblite.version} · CPU<br/>SHA-256 · <code>{choice.magus_tblite.native_sha256}</code></p>}
    {choice.magus_qe&&<p data-testid="qe-reviewed-executable">pw.x · <code>{choice.magus_qe.path}</code><br/>SHA-256 · <code>{choice.magus_qe.sha256}</code></p>}
    {choice.magus_trainer&&<p data-testid="magus-queue-trainer">{choice.required_gpus} GPU · {t('队列中的 NEP 训练程序')} · <code>{choice.magus_trainer.path}</code><br/>SHA-256 · <code>{choice.magus_trainer.sha256}</code></p>}
   <label>{t('计算名称')}<input required maxLength={120} value={name} onChange={e=>setName(e.currentTarget.value)}/></label>
   {Object.keys(recipe.inputs).length>0&&<MagusProjectManifest value={manifest} change={setManifest}/>}
    {manifest===undefined&&Object.entries(dftb?dftbPorts(el):phaseJob?Object.fromEntries(Object.keys(inputs).map(n=>[n,{filename:n}])):staged?chainPorts:choice.recipe_id==='magus-tool-analyze'?Object.fromEntries(Object.keys(inputs).map(port=>[port,{filename:`results/${port}.traj`}])):recipe.inputs).map(([port,f])=><label key={port}>{t(port.startsWith('model-')?'已有 NEP 势文件':port==='config'?'MAGUS 配置':port==='train-ML-xyz'?'带能量和力标签的初始训练集':'输入文件')} · <code>{f.filename}</code><input required aria-label={f.filename} value={inputs[port]} placeholder={t('集群上项目已授权的文件路径')} onChange={e=>setInputs({...inputs,[port]:e.currentTarget.value})}/></label>)}
   {recipe.id.startsWith('magus-native-')?<NativeOptions calculate={recipe.id.startsWith('magus-native-calculate-')} device={false} params={JSON.parse(String(params.options||recipe.parameters?.options||'{}'))} change={p=>setParams({options:JSON.stringify(p)})}/>:phaseJob?<TernaryOptions queued manifest={manifest!==undefined} disabled={disabled} inputs={inputs} bind={setInputs} params={JSON.parse(String(params.options))} change={p=>setParams({options:JSON.stringify(p)})}/>:staged?<StageEditor seeds={seedNames} manifest={manifest!==undefined} setSeeds={s=>setChain(String(params.stage_chain),'relax',s)} pool={poolStages} chain={String(params.stage_chain)} mode={String(params.mode??'relax')} calculate={calculate} onChange={setChain}/>:recipe.id.startsWith('magus-validate-')?<MagusValidateOptions fixedPorts disabled={disabled} params={{...JSON.parse(String(params.options)),target:recipe.argv[0]}} inputs={Object.fromEntries(Object.values(recipe.inputs).map(p=>[p.filename,'']))} change={({target,...options})=>setParams({options:JSON.stringify(options)})}/>:recipe.id.startsWith('magus-mtp-shared-')?<><p>{mtpLabel(recipe.id.slice('magus-mtp-shared-'.length))}</p><MtpInputHint action={recipe.id.slice('magus-mtp-shared-'.length)}/></>:(dftb||choice.magus_lammps||choice.magus_kim||recipe.id.startsWith('magus-fit-')||recipe.id.startsWith('magus-dataset-'))?null:choice.magus_programs?<label>{t('计算模式')}<select value={String(params.mode)} onChange={e=>setParams({...params,mode:e.target.value})}><option value="scf">SCF</option><option value="relax">{t(choice.recipe_id.endsWith('abacus')?'变胞弛豫':(choice.recipe_id.startsWith('magus-calculate-external-dp')||['gulp','mtp-noselect','castep','confine'].some(k=>choice.recipe_id.endsWith(k)))?'结构弛豫':'固定晶胞离子弛豫')}</option></select></label>:['magus-calculate-tblite','magus-calculate-xtb'].includes(choice.recipe_id)?<label>{t('计算模式')}<select aria-label={choice.recipe_id==='magus-calculate-xtb'?'xTB mode':'TBLite mode'} value={String(params.mode)} onChange={e=>setParams({...params,mode:e.target.value})}><option value="scf">SCF</option><option value="relax">{t('固定晶胞离子弛豫')}</option></select></label>:isPa(choice.recipe_id)?<ParallelSearchOptions queued params={params} change={setParams} cpus={cpus}/>:queuedSearch(choice.recipe_id)?<QueueLimits params={params} change={setParams} queue={choice.queue}/>:['magus-generate-workers','magus-generate-workers-pool','magus-generate-layer-pool','magus-generate-molecular-pool'].includes(choice.recipe_id)?<GenerateOptions queued cpus={cpus} params={params} change={setParams}/>:choice.recipe_id==='magus-test'?<SuiteSelector value={String(params.totest??'*')} change={v=>setParams({totest:v})}/>:choice.recipe_id==='magus-tool-analyze'?<AnalysisOptions params={params} change={p=>{setParams(p);setInputs(analysisFiles(p.generations,inputs,true));}}/>:['magus-mutate','magus-tool-inputslab'].includes(recipe.id)?<MagusStructureOptions kind={recipe.id==='magus-mutate'?'mutate':'tool'} params={params} change={setParams}/>:Object.entries(params).map(([k,v])=><label key={k}>{k}<input type={typeof v==='number'?'number':typeof v==='boolean'?'checkbox':'text'} checked={typeof v==='boolean'?v:undefined} value={typeof v==='boolean'?undefined:v} onChange={e=>setParams({...params,[k]:typeof v==='number'?Number(e.currentTarget.value):typeof v==='boolean'?e.currentTarget.checked:e.currentTarget.value})}/></label>)}
   <div className="resource-tool-grid"><label>CPU<input required type="number" min={1} value={cpus} onChange={e=>setCpus(Number(e.currentTarget.value))}/></label><label>{t('内存')} · MiB<input required type="number" min={1} value={memory} onChange={e=>setMemory(Number(e.currentTarget.value))}/></label><label>{t('时长上限 · s')}<input type="number" min={1} max={choice.max_seconds??undefined} placeholder={t('使用队列默认时限')} value={seconds} onChange={e=>setSeconds(e.currentTarget.value===''?'':Number(e.currentTarget.value))}/></label></div>
   <button className="button primary" type="submit" data-testid="magus-science-draft">{t('准备科学作业草稿')}</button>
  </fieldset>
 </form>;
}
