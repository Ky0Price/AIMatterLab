import {magusText,magusOperations,magusOperationLabel,magusRecipeLabel,magusRecipeOperation,magusStatusLabel,type MagusOperation} from '../../ui/magus-text';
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

import {inspectYaml,recipeMismatch,recipePlan,type JobInput} from './magus-authoring.mjs';
import {l} from './MagusAuthoringForm';

const request:TypedInvoke=invoke;
const keyOf=(choice:MagusJobChoice)=>JSON.stringify([choice.project_id,choice.activation_id]);
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);

export default function MagusResourceJobs({resource,library,suspended,initialOperation,authorInput}:{authorInput?:JobInput;resource:ResourceToolRef;library:ResourceToolLibrary;suspended:boolean;initialOperation?:MagusOperation}){
 const confirm=useConfirm();
 const [operationFilter,setOperationFilter]=useState<MagusOperation|'other'|''>(initialOperation??'');
 const choices=(library.magus_jobs||[]).filter(choice=>!operationFilter||magusRecipeOperation(choice.recipe_id)===operationFilter);
 const labelFor=(id:string)=>magusRecipeLabel(library.magus_recipes?.find(recipe=>recipe.id===id)??{id,name:id});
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
 return <section className="card" data-testid="magus-science-jobs"><h3>{magusText('ssh.title')}</h3>
   {!run&&<><p>{magusText('ssh.jobsHint')}</p>
    <label>{magusText('editor.operation')}<select data-testid="magus-science-operation" value={operationFilter} disabled={busy||suspended} onChange={e=>{setOperationFilter(e.currentTarget.value as typeof operationFilter);setKey('');setError('');}}>
     <option value="">{magusText('operation.all')}</option>{[...magusOperations,'other'].map(op=><option key={op} value={op}>{magusText('operation.'+op)}</option>)}
    </select></label>
    {choices.length?<label>{magusText('ssh.method')}<select data-testid="magus-science-target" value={key} disabled={busy||suspended} onChange={e=>{setKey(e.currentTarget.value);setError('');}}><option value="">{magusText('copy.da590a8fe3ce')}</option>{choices.map(c=><option value={keyOf(c)} key={keyOf(c)}>{c.project_name} · {labelFor(c.recipe_id)} · {c.environment_id} · {c.scheduler} {c.queue}{c.magus_kim?' · '+c.magus_kim.model.id:''}{choices.filter(row=>row.project_id===c.project_id&&row.recipe_id===c.recipe_id&&row.environment_id===c.environment_id&&row.queue===c.queue).length>1?' · '+c.activation_id.slice(0,8):''}</option>)}</select></label>:<Notice compact>{operationFilter?magusText('ssh.noChoicesForOperation',{operation:operationFilter==='other'?magusText('operation.other'):magusOperationLabel(operationFilter)}):magusText('ssh.noChoices')}</Notice>}
    {choice&&recipe&&<DraftForm key={key} choice={choice} recipe={recipe} resource={resource} authorInput={operationFilter===initialOperation?authorInput:undefined} canUseYaml={library.magus_authored_input===true} nativeInline={library.magus_native_inline===true} disabled={busy||suspended} prepare={operation}/>}
   {!!library.magus_recent?.length&&<Disclosure summary={<> {magusText('ssh.recent')}</>}>{library.magus_recent.map(r=><button type="button" className="button" key={r.id} disabled={busy} onClick={()=>open(r.id)}>{r.name} · {r.project_id} · {magusStatusLabel(r.status)}</button>)}</Disclosure>}
  </>}
  {run&&<section data-testid="magus-science-review"><h4>{run.name}</h4><p>{run.project_id} · {run.cluster_id} · {run.cluster.scheduler} {run.resources.queue} · {run.engine}</p>
   <p>{magusStatusLabel(run.status)} · {magusText('ssh.jobId')}: {run.job_id||t(['draft','ready'].includes(run.status)?magusText('copy.8032af4a590f'):magusText('copy.f273df0cc2a6'))} · {run.resources.cpus} CPU · {run.resources.gpus} GPU · {run.resources.memory_mb} MiB · {run.max_seconds==null?magusText('copy.f330c970f29b'):run.max_seconds+' s'}</p>
   <small>{magusText('copy.6e55e0f207bf')} · <code>{run.id}</code></small>
   {run.bound_invocation?.owner?.magus_input_manifest&&<p>{magusText('manifest.title')} · <code>{run.bound_invocation.owner.magus_input_manifest.source}</code><br/>SHA-256 · <code>{run.bound_invocation.owner.magus_input_manifest.sha256}</code></p>}
   {queuedSearch(run.engine)&&<QueueChildren run={run}/>}
    {run.bound_invocation?.owner?.restart&&<p data-testid="magus-queue-checkpoint">{magusText('restart.parent')} · <code>{run.bound_invocation.owner.restart.parent_run}</code> · {magusText('ssh.jobId')} {run.bound_invocation.owner.restart.parent_job_id} · {magusText('restart.generation')}：{run.bound_invocation.owner.restart.generation} · {magusText('copy.0e855a562779')}：{Object.keys(run.bound_invocation.owner.restart.files).length}</p>}
    {['private.magus-search','private.magus-search-nep','private.magus-search-ml-nep','private.magus-search-vasp'].includes(run.engine)&&['failed','cancelled'].includes(run.status)&&(run.exit||run.identity_verified)&&run.execution_check?.status==='passed'&&<button type="button" className="button" data-testid="magus-queue-restart" disabled={busy||uncertain||suspended} onClick={()=>void operation(()=>request('tools.resource.magusJob',{...resource,run_id:run.id,action:'restart'}),false,'magus.restart-job')}>{magusText('restart.prepare')}</button>}
    <dl>{run.snapshots.map(f=><div key={f.name}><dt>{f.name}</dt><dd><code>{f.source}</code><br/>SHA-256 · <code>{f.sha256}</code></dd></div>)}</dl>
   <Disclosure summary={<> {magusText('copy.0770020afbb3')}</>}><pre>{run.script}</pre></Disclosure>
   {library.magus_authored_input===true&&['draft','ready'].includes(run.status)&&<button type="button" className="button" disabled={busy||uncertain||suspended} data-testid="magus-science-preflight" onClick={()=>void operation(()=>request('tools.resource.magusJob',{...resource,run_id:run.id,action:'validate'}),false,'magus.preflight-job')}>{l('预检作业输入与资源','Check job inputs and resources')}</button>}
    {run.validation?.status==='passed'&&['draft','ready'].includes(run.status)&&<Notice compact severity="success">{l('已核对冻结输入和队列资源；未运行 MAGUS 科学计算。','Frozen inputs and queue resources checked; no MAGUS calculation was run.')}</Notice>}
    {['draft','ready'].includes(run.status)&&<button type="button" className="button primary" disabled={busy||uncertain||suspended} data-testid="magus-science-submit" onClick={()=>void operation(()=>request('tools.resource.magusJob',{...resource,run_id:run.id,action:'submit'}),true,'run.cluster-submit')}>{magusText('copy.396c7b49de41')}</button>}
   <button type="button" className="button" disabled={busy||suspended} onClick={()=>void operation(()=>request('tools.resource.magusJob',{...resource,run_id:run.id,action:'status'}),false,'magus.status-job')}>{magusText('copy.9d6059e4e2a4')}</button>
   {['queued','running'].includes(run.status)&&!run.cancellation&&<button type="button" className="button" disabled={busy||uncertain||suspended} onClick={async()=>{const before=epoch.current;if(await confirm({title:magusText('copy.28637e9435fc'),target:run.name+' · '+run.job_id,consequence:magusText('copy.67132513c307'),confirmLabel:magusText('copy.28637e9435fc'),tone:'danger'})&&mounted.current&&before===epoch.current)void operation(()=>request('tools.resource.magusJob',{...resource,run_id:run.id,action:'cancel'}),true,'run.cluster-cancel');}}>{magusText('copy.28637e9435fc')}</button>}
   {run.cancellation&&<Notice compact>{magusText('copy.6f88b3b88f3e')} · {run.cancellation.status}</Notice>}
   {uncertain&&<Notice compact>{magusText('copy.baa05fd5ac9e')}</Notice>}
   <ClusterResults key={run.id} run={run} connected={!suspended} onError={e=>setError(errorText(e))} access={(action,name,frame)=>request('tools.resource.magusResults',{...resource,run_id:run.id,action,...name!==undefined&&{name},...frame!==undefined&&{frame}})}/>
   <button type="button" className="button" disabled={busy||uncertain} onClick={()=>{setRun(null);setKey('');setError('');}}>{magusText('copy.b51787449ee6')}</button>
  </section>}
  {busy&&<Notice compact>{magusText('copy.d3d21191f32e')}</Notice>}{error&&<Notice compact severity="error">{error}</Notice>}
 </section>;
}

const nativeFile=(name:string)=>name.length<=240&&(/^(?:inputFold|Seeds|blocks|data)(?:\/[A-Za-z0-9][A-Za-z0-9_.+-]{0,95})+$/.test(name)||['formula-pool.txt','seed.vasp','POSCARS','seeds.traj'].includes(name))&&!/(?:\.(?:py|sh|so|dll|exe|pth|pt|model|pb|pkl|pickle|ckpt|bin|tar|pt2)$|\/POTCAR$)/i.test(name);
function DraftForm({choice,recipe,resource,authorInput,canUseYaml,nativeInline,disabled,prepare}:{authorInput?:JobInput;canUseYaml:boolean;nativeInline:boolean;choice:MagusJobChoice;recipe:ResourceToolManifest;resource:ResourceToolRef;disabled:boolean;prepare:(action:()=>Promise<ClusterRun>)=>Promise<void>}){
 const phaseJob=recipe.id==='magus-summary-phase',native=recipe.id.startsWith('magus-native-');
 const [inputs,setInputs]=useState<Record<string,string>>(()=>{
  const ports=Object.entries(recipe.inputs).map(([port,f])=>[phaseJob?f.filename:port,authorInput?.paths[f.filename]??'']);
  const extra=native&&nativeInline?Object.entries(authorInput?.paths||{}).filter(([name,path])=>path&&nativeFile(name)):[];
  return Object.fromEntries([...ports,...extra]);
 });
 const [extraName,setExtraName]=useState('');
 const [name,setName]=useState(recipe.name),[seconds,setSeconds]=useState<number|''>(''),[cpus,setCpus]=useState(recipe.test.resources?.cpus||1),[memory,setMemory]=useState(recipe.test.resources?.memory_mb||512);
 const [params,setParams]=useState<Record<string,string|number|boolean>>(()=>({...recipe.parameters,...Object.hasOwn(recipe.parameters??{},'number')&&typeof authorInput?.number==='number'?{number:authorInput.number}:{},...Object.hasOwn(recipe.parameters??{},'mode')&&authorInput?.mode?{mode:authorInput.mode}:{},...authorInput&&recipePlan(recipe.id,authorInput).parameters})),identity=useRef({stamp:'',id:''});
 const [manifest,setManifest]=useState<string>();
 const hasConfig=Object.values(recipe.inputs).some(port=>port.filename==='config.yaml');
 const [useYaml,setUseYaml]=useState(!!authorInput&&hasConfig&&canUseYaml);
 const [formError,setFormError]=useState('');
 const [confirmedTemplates,setConfirmedTemplates]=useState(false);
 const templateDrafts=authorInput?.templateDrafts??[];
 const inline=useYaml&&canUseYaml&&authorInput&&hasConfig&&manifest===undefined;
 const planned=inline?recipePlan(recipe.id,authorInput):undefined;
 const effective={...params,...planned?.parameters};
 const mismatch=inline?recipeMismatch(recipe.id,authorInput):undefined;
 const mismatchMessage=mismatch==='queue'?l('此作业方法只在单次资源分配内运行，不接受 MAGUS 外投子作业或自定义 preProcessing。草稿已保留；请下载 YAML，用支持子作业的 MAGUS 环境，或改选兼容的专用方法。','This method runs in a single allocation and does not accept nested jobs or custom preProcessing. Download the draft for a compatible MAGUS environment, or select a supported recipe.'):
  mismatch==='example-options'?l('此示例需要不同的原生命令选项。请选择支持该选项的已登记方法，或下载 YAML 后在对应环境使用。','This example needs different native command options. Select a compatible registered recipe or download the YAML for the matching environment.'):
  mismatch==='mode'?l('所选作业方法的单点／弛豫模式与草稿不同。请改选方法，或返回修改草稿。','Choose a recipe matching the draft single-point/relaxation mode, or edit the draft.'):
  mismatch==='geometry'?l('结构类型与所选生成方法不匹配。请改选方法，或返回修改结构类型。','Structure type does not match this generation recipe.'):
  mismatch==='fitness'?l('所选方法沿用 MAGUS 默认筛选目标；请选支持 Fitness 的原生或多阶段搜索。','This recipe uses the default objective. Choose a native or multistage recipe supporting Fitness.'):
  mismatch==='ml'?l('请为此 MLCalculator 选择 MAGUS 原生作业，或匹配的 NEP 机器学习搜索。','Choose a native MAGUS job or a matching NEP ML search for this MLCalculator.'):
  mismatch==='stages'?l('请为此阶段配置选择 MAGUS 原生作业，或匹配的 naive 多阶段方法。','Choose a native MAGUS job or a matching naive multistage recipe for this chain.'):
  mismatch==='calculator'?l('请核对 YAML 中的计算器和阶段名，或改选匹配的作业方法。','Check the YAML calculators and stage names, or select a matching recipe.') : '';
 const defaultEmt=inline&&authorInput.calculator==='emt'&&Object.entries(recipe.inputs).some(([port,p])=>p.filename==='inputFold/EMT/emt.yaml'&&!inputs[port]);
 const defaultModels=!!(inline&&native&&nativeInline&&!inputs.models);
 const recipePool=native&&nativeInline||Object.values(recipe.inputs).some(port=>port.filename==='formula-pool.txt');
 const dftb=choice.magus_dftb,el=String(params.elements||'C');
 const dftbPorts=(s:string)=>Object.fromEntries([['config',{filename:'config.yaml'}],['structures',{filename:'structures.traj'}],['template',{filename:'inputFold/TB/dftb.yaml'}],...[...s].flatMap(a=>[...s].map(b=>[a+'-'+b,{filename:`inputFold/TB/${a}-${b}.skf`}]))]) as Record<string,{filename:string}>;
 const staged=stageRecipe(recipe.id),calculate=recipe.id==='magus-calculate-stages';
 const poolStages=recipe.id==='magus-search-stages-pool';
 const seedNames=seedNamesFromPorts(Object.keys(inputs));
 const chainPorts=staged?stagePorts(String(effective.stage_chain),calculate,poolStages,seedNames):{};
 function setChain(next:string,mode:string,seeds=seedNames){const old=Object.fromEntries(Object.entries(chainPorts).map(([port,p])=>[p.filename,inputs[port]||'']));setInputs(Object.fromEntries(Object.entries(stagePorts(next,calculate,poolStages,seeds)).map(([port,p])=>[port,old[p.filename]||''])));setParams({stage_chain:next,...(calculate?{mode}:{})});}
  const embeddedChain=!!(inline&&staged&&planned?.parameters);
 const attachedPool=!!(inline&&authorInput.pool);
 const filePorts=dftb?dftbPorts(el):phaseJob?Object.fromEntries(Object.keys(inputs).map(n=>[n,{filename:n}])):staged?chainPorts:recipe.id==='magus-tool-analyze'?Object.fromEntries(Object.keys(inputs).map(port=>[port,{filename:`results/${port}.traj`}])):{...recipe.inputs,...native&&nativeInline?Object.fromEntries([...new Set([...Object.keys(inputs).filter(nativeFile),...attachedPool?['formula-pool.txt']:[]])].map(n=>[n,{filename:n}])):{}};
 const inputKey=(port:string,filename:string)=>embeddedChain&&!port.startsWith('seed-')?filename:port;
 const boundValue=(port:string,filename:string)=>inputs[inputKey(port,filename)]??authorInput?.paths[filename]??'';
return <form onSubmit={e=>{e.preventDefault();setFormError('');
   if(inline&&(!inspectYaml(authorInput.text).doc||!authorInput.text.trim())){setFormError(l('请返回 MAGUS 编辑器修正 YAML 后再预览。','Fix the YAML in the MAGUS editor before reviewing.'));return;}
   if(mismatchMessage){setFormError(mismatchMessage);return;}
    if(templateDrafts.length&&!confirmedTemplates){setFormError(l('请先核对作业所用的项目模板。编辑器保存的模板文字不会随作业提交。','Confirm the project templates for this job. Draft template text is not submitted.'));return;}
    if(inline&&authorInput.pool&&!recipePool){setFormError(l('这份草稿指定了组成池。请选择接受组成池文件的已配置方法。','This draft specifies a composition pool. Select a configured method that accepts it.'));return;}
       if(inline&&native&&!nativeInline&&Object.entries(authorInput.paths).some(([file,path])=>path&&nativeFile(file))){setFormError(l('当前作业服务的原生方法只接受项目清单中的附属文件。可下载 YAML 后使用项目清单，或在获准后更新原服务。','For native supporting files this service requires a project manifest. Download this YAML for the manifest, or update the original service when authorized.'));return;}
    const authored_files:Record<string,string>|undefined=inline?{'config.yaml':authorInput.text,...defaultEmt?{'inputFold/EMT/emt.yaml':'{}\n'}:{},...defaultModels?{'native-models.yaml':'{}\n'}:{}}:undefined;
    const boundInputs=Object.fromEntries(Object.entries(filePorts).filter(([,f])=>!authored_files||!Object.hasOwn(authored_files,f.filename)).map(([port,f])=>[port,boundValue(port,f.filename)]));
const args={...resource,activation_id:choice.activation_id,project_id:choice.project_id,cluster_id:choice.cluster_id,environment_id:choice.environment_id,name,...(manifest===undefined?{inputs:boundInputs,...authored_files?{authored_files}:{}}:{inputs:{},input_manifest:manifest}),parameters:effective,resources:{cpus,gpus:choice.required_gpus??0,memory_mb:memory},max_seconds:seconds===''?null:seconds};
  const stamp=JSON.stringify(args);if(identity.current.stamp!==stamp)identity.current={stamp,id:crypto.randomUUID()};void prepare(()=>request('tools.resource.magusDraft',{...args,request_id:identity.current.id}));}}>
  <fieldset disabled={disabled}><legend>{magusRecipeLabel(recipe)}</legend>
   {dftb&&<div data-testid="dftb-queue-binding"><p>DFTB+ {dftb.release} · SCC · ASE {dftb.ase} · NumPy {dftb.numpy}<br/>ELF SHA-256 · <code>{dftb.libraries_sha256}</code></p><label>{magusText('copy.4e4fdeab5e7a')}<select value={el} onChange={e=>{const s=e.currentTarget.value;setParams({elements:s});setInputs(Object.fromEntries(Object.keys(dftbPorts(s)).map(k=>[k,inputs[k]||''])));}}><option value="C">C</option><option value="H">H</option><option value="HC">H + C</option></select></label></div>}
    {recipe.id.startsWith('magus-dataset-')&&<p>{recipe.id.startsWith('magus-dataset-dp-otf')?<>{magusText('copy.d1e5c523b0d4')} · dataset.yaml: type_map / stress_unit</>:<>{magusText('copy.cc406ab3e4ea')} · dataset.yaml: split_ratios / train_mode / seed / stress_unit</>}</p>}
    {choice.magus_kim&&<div data-testid="kim-queue-binding"><p>OpenKIM · {magusText('copy.0d6e3151062e')} · KIM API {choice.magus_kim.api_version}<br/><code>{choice.magus_kim.model.id}</code><br/>SHA-256 · <code>{choice.magus_kim.model.sha256}</code><br/><code>{choice.magus_kim.driver.id}</code></p><label>{magusText('copy.322f17fa82d4')}<select value={String(params.geometry)} onChange={e=>setParams({geometry:e.target.value})}>{recipe.id==='magus-calculate-kim'&&<option value="scf">{magusText('method.fixedSinglePoint')}</option>}<option value="fixed">{magusText('method.ionicRelax')}</option><option value="variable">{magusText('copy.33dcdfef8da9')}</option></select></label><small>MainCalculator.model: <code>{choice.magus_kim.model.id}</code>{params.geometry!=='scf'&&<> · relaxLattice: <code>{String(params.geometry==='variable')}</code></>}</small></div>}
    {choice.magus_lammps&&<p data-testid="lammps-queue-binding">LAMMPS {choice.magus_lammps.version} · {choice.magus_lammps.pair_style} · metal · run 0<br/>ELF SHA-256 · <code>{choice.magus_lammps.libraries_sha256}</code></p>}
    {choice.magus_phase&&<p>ASE {choice.magus_phase.ase} · SciPy {choice.magus_phase.scipy} · spglib {choice.magus_phase.spglib}</p>}
    {choice.magus_fixed_model?.mode==='relax'&&<p>MainCalculator · <code>relaxLattice: false</code> ({magusText('copy.a70fc2b8bb33')}) / <code>relaxLattice: true</code> ({magusText('copy.33dcdfef8da9')})</p>}
    {choice.magus_fixed_model&&<p data-testid="fixed-model-binding">{choice.magus_fixed_model.calculator} {choice.magus_fixed_model.version} · {choice.magus_fixed_model.device.toUpperCase()} · PyTorch {choice.magus_fixed_model.torch}<br/>{magusText('copy.acb858a914c3')} SHA-256 · <code>{choice.magus_fixed_model.implementation_sha256}</code>{choice.magus_fixed_model.sha256&&<><br/>MPtrj {choice.magus_fixed_model.model_version} · SHA-256 · <code>{choice.magus_fixed_model.sha256}</code></>}</p>}
    {recipe.id.startsWith('magus-calculate-external-dp')&&<p>{magusText('copy.777e0ddf10dd')} · {choice.required_gpus?'GPU':'CPU'} · relaxLattice<br/>{Object.entries(choice.magus_programs?.dp?.deepmd?.models||{}).map(([id,m])=><span key={id}>{id} · {m.type_map.join(', ')} · <code>{m.sha256}</code><br/></span>)}</p>}
    {recipe.id==='magus-calculate-external-confine'&&<p>{magusText('copy.a2791aa0f025')} · structureType: confined_1d / confined_2d · LJ_D / LJ_A / LJ_W</p>}
    {Object.entries(choice.magus_programs||{}).map(([key,exe])=><p key={key}>{key} · <code>{exe.path}</code><br/>SHA-256 · <code>{exe.sha256}</code></p>)}
    {choice.magus_molecular&&<p data-testid="molecular-tested-runtime">MoleculeSPGGenerator · gensym {choice.magus_molecular.gensym} · NetworkX {choice.magus_molecular.networkx} · spglib {choice.magus_molecular.spglib}<br/>{magusText('copy.acb858a914c3')} SHA-256 · <code>{choice.magus_molecular.sha256}</code></p>}
   {choice.magus_layer&&<p data-testid="layer-tested-runtime">LayerSPGGenerator · gensym {choice.magus_layer.gensym} · spglib {choice.magus_layer.spglib}<br/>{magusText('copy.acb858a914c3')} SHA-256 · <code>{choice.magus_layer.sha256}</code></p>}
   {choice.magus_binary_hull&&<p data-testid="binary-tested-runtime">EMT · ASE {choice.magus_binary_hull.ase} · SciPy {choice.magus_binary_hull.scipy}<br/>{magusText('copy.acb858a914c3')} SHA-256 · <code>{choice.magus_binary_hull.sha256}</code></p>}
   {choice.magus_ani&&<p data-testid="ani-tested-ensemble">{choice.magus_ani.model} · TorchANI {choice.magus_ani.torchani} · CPU<br/>SHA-256 · <code>{choice.magus_ani.resource_sha256}</code></p>}
   {choice.magus_xtb&&<p data-testid="xtb-tested-library">xtb-python {choice.magus_xtb.version} · CPU<br/>libxtb SHA-256 · <code>{choice.magus_xtb.libxtb_sha256}</code></p>}
   {choice.magus_tblite&&<p data-testid="tblite-tested-library">TBLite {choice.magus_tblite.version} · CPU<br/>SHA-256 · <code>{choice.magus_tblite.native_sha256}</code></p>}
    {choice.magus_qe&&<p data-testid="qe-reviewed-executable">pw.x · <code>{choice.magus_qe.path}</code><br/>SHA-256 · <code>{choice.magus_qe.sha256}</code></p>}
    {choice.magus_trainer&&<p data-testid="magus-queue-trainer">{choice.required_gpus} GPU · {magusText('copy.93db1ddd0127')} · <code>{choice.magus_trainer.path}</code><br/>SHA-256 · <code>{choice.magus_trainer.sha256}</code></p>}
   <label>{magusText('copy.02268391eff1')}<input required maxLength={120} value={name} onChange={e=>setName(e.currentTarget.value)}/></label>
   {templateDrafts.length>0&&<Notice compact severity="warning"><label><input type="checkbox" checked={confirmedTemplates} onChange={e=>setConfirmedTemplates(e.currentTarget.checked)}/>{l('已核对项目文件。此作业使用项目文件，不使用模板草稿；如需使用修改版，请先另存并重新绑定。','I reviewed the project files. The job uses project files, not template drafts; save and bind any edited copies first.')}</label><small>{templateDrafts.join(' · ')}</small></Notice>}
    {authorInput&&hasConfig&&<Notice compact severity={canUseYaml?'info':'warning'}>{canUseYaml?<label><input type="checkbox" checked={useYaml} onChange={e=>{setUseYaml(e.currentTarget.checked);setManifest(undefined);}}/>{l('使用编辑器保存的 YAML 草稿','Use YAML saved in the editor')}</label>:l('当前作业服务不能直接接收 YAML 草稿。可更新原作业服务，或使用项目内已有配置文件。','This job service cannot accept YAML drafts. Update the original service or use an existing project input.')}</Notice>}
    {inline&&<Disclosure summary={l('核对本次使用的 YAML','Review YAML for this job')}><pre data-testid="magus-job-yaml">{authorInput.text}</pre></Disclosure>}
    {!inline&&Object.keys(recipe.inputs).length>0&&<MagusProjectManifest value={manifest} change={setManifest}/>}
         {manifest===undefined&&Object.entries(filePorts).filter(([,f])=>!inline||f.filename!=='config.yaml').map(([port,f])=><label key={port}>{t(port.startsWith('model-')?magusText('copy.3e42303211de'):port==='config'?magusText('copy.8a335ee38c45'):port==='train-ML-xyz'?magusText('copy.275e4765deb2'):magusText('copy.0b6979fa5ddc'))} · <code>{f.filename}</code><input required={!(defaultEmt&&f.filename==='inputFold/EMT/emt.yaml'||defaultModels&&f.filename==='native-models.yaml')} aria-label={f.filename} value={boundValue(port,f.filename)} placeholder={magusText('input.remotePath')} onChange={e=>setInputs({...inputs,[inputKey(port,f.filename)]:e.currentTarget.value})}/>{native&&nativeInline&&nativeFile(port)&&!(attachedPool&&port==='formula-pool.txt')&&<button type="button" className="button" onClick={()=>{const next={...inputs};delete next[port];setInputs(next);}}>{l('移除绑定','Remove binding')}</button>}</label>)}
     {native&&nativeInline&&manifest===undefined&&<div className="form-row"><label>{l('原生附属文件名','Native supporting file name')}<input value={extraName} placeholder="inputFold/MACE/mace_setting.yaml" onChange={e=>setExtraName(e.currentTarget.value)}/></label><button type="button" className="button" disabled={!nativeFile(extraName)||Object.hasOwn(inputs,extraName)} onClick={()=>{setInputs({...inputs,[extraName]:''});setExtraName('');}}>{l('添加文件绑定','Add file binding')}</button></div>}
{native?(inline&&planned?.parameters?<p data-testid="magus-job-native-route">{l('按 YAML 草稿准备原生作业','Native operation from the YAML draft')} · {String(JSON.parse(String(effective.options)).native_plugin)}{JSON.parse(String(effective.options)).native_ml?' · MLCalculator':''}</p>:<NativeOptions calculate={recipe.id.startsWith('magus-native-calculate-')} device={false} params={JSON.parse(String(params.options||recipe.parameters?.options||'{}'))} change={p=>setParams({options:JSON.stringify(p)})}/>):phaseJob?<TernaryOptions queued manifest={manifest!==undefined} disabled={disabled} inputs={inputs} bind={setInputs} params={JSON.parse(String(params.options))} change={p=>setParams({options:JSON.stringify(p)})}/>:staged?(embeddedChain?<p data-testid="magus-job-stage-route">{l('按 YAML 草稿中的阶段顺序','Stage order from the YAML draft')} · <code>{effective.stage_chain}</code></p>:<StageEditor seeds={seedNames} manifest={manifest!==undefined} setSeeds={s=>setChain(String(params.stage_chain),'relax',s)} pool={poolStages} chain={String(params.stage_chain)} mode={String(params.mode??'relax')} calculate={calculate} onChange={setChain}/>):recipe.id.startsWith('magus-validate-')?<MagusValidateOptions fixedPorts disabled={disabled} params={{...JSON.parse(String(params.options)),target:recipe.argv[0]}} inputs={Object.fromEntries(Object.values(recipe.inputs).map(p=>[p.filename,'']))} change={({target,...options})=>setParams({options:JSON.stringify(options)})}/>:recipe.id.startsWith('magus-mtp-shared-')?<><p>{mtpLabel(recipe.id.slice('magus-mtp-shared-'.length))}</p><MtpInputHint action={recipe.id.slice('magus-mtp-shared-'.length)}/></>:(dftb||choice.magus_lammps||choice.magus_kim||recipe.id.startsWith('magus-fit-')||recipe.id.startsWith('magus-dataset-'))?null:choice.magus_programs?<label>{magusText('copy.322f17fa82d4')}<select value={String(params.mode)} onChange={e=>setParams({...params,mode:e.target.value})}><option value="scf">SCF</option><option value="relax">{t(choice.recipe_id.endsWith('abacus')?magusText('copy.33dcdfef8da9'):(choice.recipe_id.startsWith('magus-calculate-external-dp')||['gulp','mtp-noselect','castep','confine'].some(k=>choice.recipe_id.endsWith(k)))?magusText('copy.798c37b49099'):magusText('method.ionicRelax'))}</option></select></label>:['magus-calculate-tblite','magus-calculate-xtb'].includes(choice.recipe_id)?<label>{magusText('copy.322f17fa82d4')}<select aria-label={choice.recipe_id==='magus-calculate-xtb'?'xTB mode':'TBLite mode'} value={String(params.mode)} onChange={e=>setParams({...params,mode:e.target.value})}><option value="scf">SCF</option><option value="relax">{magusText('method.ionicRelax')}</option></select></label>:isPa(choice.recipe_id)?<ParallelSearchOptions queued params={params} change={setParams} cpus={cpus}/>:queuedSearch(choice.recipe_id)?<QueueLimits params={params} change={setParams} queue={choice.queue}/>:['magus-generate-workers','magus-generate-workers-pool','magus-generate-layer-pool','magus-generate-molecular-pool'].includes(choice.recipe_id)?<GenerateOptions queued cpus={cpus} params={params} change={setParams}/>:choice.recipe_id==='magus-test'?<SuiteSelector value={String(params.totest??'*')} change={v=>setParams({totest:v})}/>:choice.recipe_id==='magus-tool-analyze'?<AnalysisOptions params={params} change={p=>{setParams(p);setInputs(analysisFiles(p.generations,inputs,true));}}/>:['magus-mutate','magus-tool-inputslab'].includes(recipe.id)?<MagusStructureOptions kind={recipe.id==='magus-mutate'?'mutate':'tool'} params={params} change={setParams}/>:Object.entries(params).map(([k,v])=><label key={k}>{k}<input type={typeof v==='number'?'number':typeof v==='boolean'?'checkbox':'text'} checked={typeof v==='boolean'?v:undefined} value={typeof v==='boolean'?undefined:v} onChange={e=>setParams({...params,[k]:typeof v==='number'?Number(e.currentTarget.value):typeof v==='boolean'?e.currentTarget.checked:e.currentTarget.value})}/></label>)}
   <p className="muted">{l('以下资源用于工作台提交的主作业，不是 MAGUS 计算器子作业的队列或核数。','These resources are for the parent job submitted by Workbench, not for MAGUS calculator child jobs.')}</p>
    <div className="resource-tool-grid"><label>CPU<input required type="number" min={1} value={cpus} onChange={e=>setCpus(Number(e.currentTarget.value))}/></label><label>{magusText('copy.7d8f8c37ec78')} · MiB<input required type="number" min={1} value={memory} onChange={e=>setMemory(Number(e.currentTarget.value))}/></label><label>{magusText('copy.09b33b7eb09e')}<input type="number" min={1} max={choice.max_seconds??undefined} placeholder={magusText('copy.f330c970f29b')} value={seconds} onChange={e=>setSeconds(e.currentTarget.value===''?'':Number(e.currentTarget.value))}/></label></div>
   {formError&&<Notice compact severity="error" data-testid="magus-job-form-error">{formError}</Notice>}
    <button className="button primary" type="submit" data-testid="magus-science-draft">{magusText('ssh.review')}</button>
  </fieldset>
 </form>;
}
