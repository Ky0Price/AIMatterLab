import Notice from '../../ui/Notice';
import {useRef,useState} from 'react';
import {engines} from '../../ui/presentation/engines';
import {t,tr} from '../../ui/i18n';
import {useSessionDraft,writeSessionDraft} from '../../ui/session-drafts';
import {tools} from '../workflows/workflow-catalog.mjs';
import {SmfrOption} from './MagusSmfr';
import {ParallelSearchOptions} from './MagusParallelSearch';
import {TernaryOptions} from './MagusTernary';
import {KimOptions} from './MagusKim';
import {GenerateInputs,GenerateOptions} from './MagusGenerateOptions';
import MagusDraftInputs from './MagusDraftInputs';
import MagusProjectManifest from './MagusProjectManifest';
import MagusNativeOptions,{nativeInputs} from './MagusNativeOptions';
import MagusExternalOptions,{datasetInputs,fitInputs,mtpDraftInputs} from './MagusExternalOptions';
import {StageEditor,defaultChain,stageFiles} from './MagusStageChain';
import {UpdateOptions} from './MagusUpdate';
import {SuiteSelector} from './MagusSelfTest';
import {analysisFiles} from './MagusAnalysis';
import {DftbInputs} from './MagusDftb';
import {PressureOptions} from './MagusPressure';
import MagusValidateOptions from './MagusValidateOptions';
import MagusStructureOptions from './MagusStructureOptions';

// Authoring only. This component never accesses the filesystem, a worker or a scheduler.
export default function MagusDraftTemplates({scope}:{scope:string}){
 const tool=tools.find(row=>row.id==='magus')!;
 const [calculator,setCalculator]=useState<'emt'|'vasp'|'nep-noselect'>('emt');
 const key=JSON.stringify(['magus-input-template',scope]);
 const saved=useSessionDraft<any>(key);const runDraft=saved?.value;
 const [raw,setRaw]=useState<string|null>(null),[error,setError]=useState('');const runDirty=raw!==null;
 function setRunDraft(value:any){writeSessionDraft(key,value);setRaw(null);setError('');}
 function makeRun(engine:string){
  const magusFiles:Record<string,Record<string,string>>={'magus.generate':{'config.yaml':''},'magus.calculate':{'config.yaml':'','structures.traj':'','inputFold/EMT/emt.yaml':''},'magus.search':{'config.yaml':'','inputFold/EMT/emt.yaml':''},'magus.validate':{'config.yaml':''},'magus.doctor':{},'magus.explain-error':{'log.txt':''},'magus.prepare':{},'magus.summary':{'structures.traj':''},'magus.checkpack':{},'magus.clean':{},'magus.mutate':{'config.yaml':'','structures.traj':''},'magus.tool':{'Ref/inputslab.vasp':''}};
  const inputs=engine in magusFiles?magusFiles[engine]:{};
  return {name:engines.find(e=>e[0]===engine)?.[1],engine,gpu:0,max_seconds:3600,inputs,parameters:engine==='magus.update'?{force:true,user:false}:engine==='magus.test'?{totest:'formula_pool'}:engine==='magus.validate'?{target:'generate'}:engine==='magus.mutate'?{operators:'rattle',number:2}:engine==='magus.tool'?{mode:'inputslab',slices:'0,0.5,1'}:{}};
 }
 function onPrepare(engine:string,calculator?:'nep-noselect'|'vasp'|'ml-nep'|'train-nep'|'qe'|'qe-relax'|'qe-training'|'qe-training-relax'|'tblite'|'xtb'|'binary-emt'|'mattersim-noselect'|'mattersim-relax'|'kim'|'chgnet'|'chgnet-relax'|'lammps'|'lammps-eam'|'ternary-summary'|'quip'|'gap'|'ani'|'pressure'|'dftb'){
  setRaw(null);setError('');
  const draft=makeRun(engine);
  if(calculator==='dftb'){setRunDraft({...draft,parameters:{mode:'scf'},inputs:{'config.yaml':'','structures.traj':'',...Object.fromEntries(['dftb.yaml','C-C.skf','H-H.skf','H-C.skf','C-H.skf'].map(n=>['inputFold/TB/'+n,'']))}});return;}
  if(calculator==='pressure'){setRunDraft({...draft,parameters:{mode:'scf',pressure_report:true}});return;}
  if(calculator==='ani'){setRunDraft({...draft,inputs:{'config.yaml':'','structures.traj':'','inputFold/ANI/ani.yaml':''},parameters:{mode:'scf'}});return;}
  if(calculator==='quip'||calculator==='gap'){setRunDraft({...draft,inputs:{'config.yaml':'','structures.traj':'','inputFold/QP/quip.yaml':'',[calculator==='gap'?'inputFold/QP/gap.xml':'inputFold/QP/potential.xml']:''},parameters:{mode:'scf'}});return;}
  if(calculator==='ternary-summary'){setRunDraft({...draft,inputs:{'structures.traj':''},parameters:{ternary_hull:true,var:true,boundary:['Cu','Ag','Au'],show_number:20,save:true}});return;}
  if(calculator==='lammps'||calculator==='lammps-eam'){setRunDraft({...draft,inputs:{'config.yaml':'','structures.traj':'','inputFold/LM/in.scf':'',...(calculator==='lammps-eam'?{'inputFold/LM/potential.eam.alloy':''}:{})},parameters:{mode:'scf'}});return;}
  if(calculator==='chgnet'||calculator==='chgnet-relax'){setRunDraft({...draft,inputs:{'config.yaml':'','structures.traj':''},parameters:{mode:calculator==='chgnet-relax'?'relax':'scf',chgnet_device:'cpu'}});return;}
  if(calculator==='kim'){setRunDraft(engine==='magus.search'?{...draft,inputs:{'config.yaml':''},parameters:{kim_model:''}}:{...draft,inputs:{'config.yaml':'','structures.traj':''},parameters:{mode:'scf',kim_model:''}});return;}
  if(calculator==='mattersim-noselect'||calculator==='mattersim-relax'){draft.inputs={'config.yaml':'','structures.traj':'','inputFold/MS/mattersim_setting.yaml':'','inputFold/MS/msim_pot.pth':''};}
  else if(calculator==='binary-emt'){draft.inputs={...draft.inputs,'formula-pool.txt':''};}
  else if(calculator&&['magus.search','magus.calculate'].includes(engine)){
   const inputs:Record<string,string>={...draft.inputs};delete inputs['inputFold/EMT/emt.yaml'];if(calculator==='qe'||calculator==='qe-relax'||calculator==='qe-training'||calculator==='qe-training-relax'){if(calculator==='qe-training-relax')inputs['inputFold/QE/pw.relax']='';inputs[calculator!=='qe-relax'?'inputFold/QE/pw.scf':'inputFold/QE/pw.relax']='';inputs['inputFold/QE/species.UPF']='';}else inputs[calculator==='xtb'?'inputFold/XTB/xtb.yaml':calculator==='tblite'?'inputFold/TB/tblite.yaml':calculator==='vasp'?'inputFold/VASP/INCAR':'inputFold/NEP/nep.txt']='';draft.inputs=inputs;
  }
  setRunDraft(calculator==='mattersim-noselect'||calculator==='mattersim-relax'?{...draft,gpu:0,parameters:{mode:calculator==='mattersim-relax'?'relax':'scf'}}:calculator==='binary-emt'?{...draft,parameters:{binary_hull:true}}:(calculator==='tblite'||calculator==='xtb')&&engine==='magus.calculate'?{...draft,parameters:{mode:'scf'}}:calculator==='qe'||calculator==='qe-relax'?{...draft,parameters:engine==='magus.search'?{}:{mode:calculator==='qe'?'scf':'relax'}}:calculator==='train-nep'||calculator==='qe-training'||calculator==='qe-training-relax'?{...draft,gpu:0,inputs:{...draft.inputs,'inputFold/ML/train.xyz':''},parameters:{use_ml:true,train_nep:true}}:calculator==='ml-nep'?{...draft,inputs:{...draft.inputs,'inputFold/ML/nep.txt':''},parameters:{use_ml:true}}:draft);
 }
 const originalMagusInputs=useRef<Record<string,string>>({});
 const beforeStageChain=useRef<{key:string;inputs:Record<string,string>;parameters:Record<string,unknown>;gpu:number}|null>(null);
 function selectStageChain(chain:string|undefined,mode='relax',pool=Boolean(runDraft.parameters?.stage_pool),seedNames?:string[]){
  const calculate=runDraft.engine==='magus.calculate';const old=runDraft.input_manifest===undefined?runDraft.inputs:originalMagusInputs.current;
  const key=JSON.stringify([runDraft.engine,runDraft.name]);
  if(chain!==undefined&&!runDraft.parameters?.stage_chain)beforeStageChain.current={key,inputs:{...old},parameters:{...runDraft.parameters},gpu:runDraft.gpu};
  const saved=beforeStageChain.current?.key===key?beforeStageChain.current:null;
  const inputs=chain===undefined?(saved?.inputs??makeRun(runDraft.engine).inputs):stageFiles(chain,calculate,old||{},!calculate&&pool,seedNames);
  if(runDraft.input_manifest!==undefined)originalMagusInputs.current=inputs;
  setRunDraft({...runDraft,gpu:chain===undefined?(saved?.gpu??0):0,parameters:chain===undefined?(saved?.parameters??{}):{stage_chain:chain,...(calculate?{mode}:pool?{stage_pool:true}:{})},inputs:runDraft.input_manifest===undefined?inputs:{}});
 }
 function setProjectInputManifest(value:string|undefined){
  const next={...runDraft};
  if(value===undefined){delete next.input_manifest;next.inputs=next.parameters?.native_plugin?nativeInputs(next.engine==='magus.calculate',originalMagusInputs.current):next.engine==='magus.calculate'&&next.parameters?.fit_plugin?fitInputs(String(next.parameters.fit_plugin),originalMagusInputs.current):next.engine==='magus.calculate'&&next.parameters?.dataset_plugin?datasetInputs(next.parameters.dataset_previous===true,originalMagusInputs.current,String(next.parameters.dataset_plugin)):next.engine==='magus.calculate'&&typeof next.parameters?.mtp_shared==='string'?mtpDraftInputs(next.parameters.mtp_shared,originalMagusInputs.current):originalMagusInputs.current;}
  else {if(next.input_manifest===undefined)originalMagusInputs.current={...next.inputs};next.input_manifest=value;next.inputs={};}
  setRunDraft(next);
 }

 function exportDraft(){const url=URL.createObjectURL(new Blob([JSON.stringify(runDraft,null,2)+'\n'],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download=runDraft.engine+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <section aria-label="MAGUS 输入模板">
   <h2>{t('MAGUS 输入模板')}</h2>
   <label>{t('计算与搜索的输入模板')}<select data-testid="magus-calculator" value={calculator} onChange={e=>setCalculator(e.currentTarget.value as typeof calculator)}><option value="emt">EMT</option><option value="nep-noselect">{t('已有 NEP 势（nep-noselect）')}</option><option value="vasp">VASP · DFT</option></select></label>
   {calculator==='vasp'&&<p>{t('选择已获许可的 VASP 环境。作业使用自己的 INCAR；执行程序与 PAW 势库在计算资源中配置。')}</p>}
   {calculator==='nep-noselect'&&<p>{t('选择与势文件元素匹配的结构。在配置中指定 calculator: nep-noselect、jobPrefix: NEP、mode: serial，并在草稿中绑定势文件。')}</p>}
   <div className="button-row" data-testid="magus-draft-actions">{tool.engines.map((engine,index)=><button type="button" className="button" key={engine} onClick={()=>onPrepare(engine,calculator!=='emt'&&['magus.search','magus.calculate'].includes(engine)?calculator:undefined)} data-testid={'magus-template-'+engine} aria-label={t(tool.capabilities[index])+' · '+engine}>{t(tool.capabilities[index])}</button>)}</div>
   <button className="button" data-testid="magus-dftb" onClick={()=>onPrepare('magus.calculate','dftb')}>DFTB+ · H/C · SCC</button>
   <button className="button" data-testid="magus-pressure" onClick={()=>onPrepare('magus.calculate','pressure')}>EMT / LJ · {t('外压与单点焓')}</button>
   <button className="button" data-testid="magus-ani" onClick={()=>onPrepare('magus.calculate','ani')}>ANI-1ccx · {t('分子单点计算')}</button>
   <button className="button" data-testid="magus-gap" onClick={()=>onPrepare('magus.calculate','gap')}>QUIP · GAP distance_2b · {t('固定势单点计算')}</button>
   <button className="button" data-testid="magus-quip" onClick={()=>onPrepare('magus.calculate','quip')}>QUIP · Stillinger–Weber · {t('固定势单点计算')}</button>
   <button className="button" data-testid="magus-ternary" onClick={()=>onPrepare('magus.summary','ternary-summary')}>{t('焓凸包与结构导出（2–4 个端元）')}</button>
   <button className="button" data-testid="magus-lammps-eam" onClick={()=>onPrepare('magus.calculate','lammps-eam')}>LAMMPS · EAM/alloy · {t('固定势单点计算')}</button>
   <button className="button" data-testid="magus-lammps" onClick={()=>onPrepare('magus.calculate','lammps')}>LAMMPS · lj/cut · {t('固定势单点计算')}</button>
   <button className="button" data-testid="magus-chgnet" onClick={()=>onPrepare('magus.calculate','chgnet')}>CHGNet · {t('固定势单点计算')}</button>
    <button className="button" data-testid="magus-chgnet-relax" onClick={()=>onPrepare('magus.calculate','chgnet-relax')}>CHGNet · {t('固定势结构弛豫')}</button>
    <button className="button" data-testid="magus-kim-search" onClick={()=>onPrepare('magus.search','kim')}>OpenKIM · {t('结构搜索')}</button>
    <button className="button" data-testid="magus-kim" onClick={()=>onPrepare('magus.calculate','kim')}>OpenKIM · {t('已安装的势模型')}</button>
    <button className="button" data-testid="magus-mattersim-relax" onClick={()=>onPrepare('magus.calculate','mattersim-relax')}>MatterSim · {t('固定势结构弛豫')} · GPU</button>
    <button className="button" data-testid="magus-mattersim" onClick={()=>onPrepare('magus.calculate','mattersim-noselect')}>MatterSim · {t('固定势单点计算')} · GPU</button>
    <button className="button" data-testid="magus-binary-emt" onClick={()=>onPrepare('magus.search','binary-emt')}>EMT · {t('二元变组成搜索')}</button>
    <button className="button" data-testid="magus-xtb" onClick={()=>onPrepare('magus.calculate','xtb')}>xTB · {t('分子计算')}</button>
    <button className="button" data-testid="magus-tblite" onClick={()=>onPrepare('magus.calculate','tblite')}>TBLite · {t('紧束缚计算')}</button>
   <button className="button" data-testid="magus-tblite-search" onClick={()=>onPrepare('magus.search','tblite')}>TBLite · {t('结构搜索')}</button>
    <button className="button" data-testid="magus-qe-search" onClick={()=>onPrepare('magus.search','qe-relax')}>Quantum ESPRESSO · {t('结构搜索')}</button>
   <button className="button" data-testid="magus-qe-relax" onClick={()=>onPrepare('magus.calculate','qe-relax')}>Quantum ESPRESSO · {t('固定晶胞离子弛豫')}</button>
   <button className="button" data-testid="magus-qe-scf" onClick={()=>onPrepare('magus.calculate','qe')}>Quantum ESPRESSO · SCF</button>
   <button className="button" data-testid="magus-ml-search" onClick={()=>onPrepare('magus.search','ml-nep')}>{t('ML 搜索 · 使用已有势（search -m）')}</button>
   <button className="button" data-testid="magus-qe-training-relax" onClick={()=>onPrepare('magus.search','qe-training-relax')}>{t('ML 搜索 · QE 弛豫末态与 GPU 训练')}</button>
   <button className="button" data-testid="magus-qe-training" onClick={()=>onPrepare('magus.search','qe-training')}>{t('ML 搜索 · QE 标注与 GPU 训练')}</button>
   <button className="button" data-testid="magus-train-search" onClick={()=>onPrepare('magus.search','train-nep')}>{t('ML 搜索 · 在 GPU 上训练新 NEP 势')}</button>

 {runDraft&&<section className="card" data-testid="magus-template-editor"><h3>{runDraft.name} · {runDraft.engine}</h3>
 <p>{t('这是输入模板，不会创建或提交作业。可导出 JSON；实际执行时请在选定的 SSH 资源中核对环境、队列和输入。')}</p>
{runDraft.engine==='magus.validate'&&<MagusValidateOptions params={runDraft.parameters||{}} inputs={runDraft.inputs||{}} disabled={runDirty} manifestInputs={runDraft.input_manifest!==undefined} change={(parameters,inputs)=>setRunDraft({...runDraft,parameters,inputs:runDraft.input_manifest===undefined?inputs:{}})}/>} {['magus.calculate','magus.search'].includes(runDraft.engine)&&<fieldset disabled={runDirty}><MagusNativeOptions calculate={runDraft.engine==='magus.calculate'} params={runDraft.parameters||{}} inputs={runDraft.inputs||{}} manifest={runDraft.input_manifest!==undefined} change={(parameters,inputs)=>setRunDraft({...runDraft,parameters,inputs,gpu:parameters.model_device==='cuda'?runDraft.gpu:0})}/><div hidden={!!runDraft.parameters?.native_plugin}><label><input type="checkbox" checked={!!runDraft.parameters?.stage_chain} onChange={e=>selectStageChain(e.target.checked?defaultChain:undefined)}/>{t('原生多阶段计算')} · naive</label>{runDraft.parameters?.stage_chain&&<StageEditor seeds={Object.keys(runDraft.inputs||{}).filter(k=>k.startsWith('Seeds/'))} manifest={runDraft.input_manifest!==undefined} setSeeds={s=>selectStageChain(runDraft.parameters.stage_chain,'relax',!!runDraft.parameters.stage_pool,s)} pool={!!runDraft.parameters.stage_pool} togglePool={pool=>selectStageChain(runDraft.parameters.stage_chain,'relax',pool)} chain={runDraft.parameters.stage_chain} mode={String(runDraft.parameters.mode??'relax')} calculate={runDraft.engine==='magus.calculate'} onChange={selectStageChain}/>}</div></fieldset>} {runDraft.engine==='magus.calculate'&&!runDraft.parameters?.stage_chain&&<MagusExternalOptions draft={{...runDraft,inputs:runDraft.input_manifest===undefined?runDraft.inputs:originalMagusInputs.current}} disabled={runDirty} change={patch=>{if(patch.inputs&&runDraft.input_manifest!==undefined)originalMagusInputs.current=patch.inputs;setRunDraft({...runDraft,...patch,...(runDraft.input_manifest===undefined?{}:{inputs:{}}),gpu:0});}}/>} {runDraft.input_manifest===undefined&&!runDraft.parameters?.native_plugin&&!runDraft.parameters?.external_backend&&!runDraft.parameters?.mtp_shared&&!runDraft.parameters?.stage_chain&&<>{runDraft.engine==='magus.calculate'&&<DftbInputs native={!!runDraft.parameters?.native_plugin} inputs={runDraft.inputs||{}} disabled={runDirty} change={inputs=>setRunDraft({...runDraft,inputs})}/>} {runDraft.engine==='magus.calculate'&&runDraft.parameters?.pressure_report&&<PressureOptions params={runDraft.parameters} inputs={runDraft.inputs} disabled={runDirty} change={(inputs,parameters)=>setRunDraft({...runDraft,inputs,parameters})}/>} {runDraft.engine==='magus.summary'&&(runDraft.parameters?.ternary_hull||runDraft.parameters?.phase_hull)&&<TernaryOptions manifest={runDraft.input_manifest!==undefined} params={runDraft.parameters} inputs={runDraft.inputs} bind={inputs=>setRunDraft({...runDraft,inputs})} disabled={runDirty} change={parameters=>setRunDraft({...runDraft,parameters})}/>}{runDraft.engine==='magus.calculate'&&runDraft.parameters?.chgnet_device&&runDraft.parameters.mode==='relax'&&<p>CHGNet · MainCalculator · <code>relaxLattice: false</code> ({t('定胞弛豫')}) / <code>relaxLattice: true</code> ({t('变胞弛豫')})</p>}{runDraft.engine==='magus.calculate'&&runDraft.parameters?.chgnet_device&&<label>CHGNet · {tr('计算设备')}<select aria-label="CHGNet device" disabled={runDirty} value={runDraft.parameters.chgnet_device} onChange={e=>{const device=e.currentTarget.value;setRunDraft({...runDraft,gpu:device==='cuda'?(0):0,parameters:{...runDraft.parameters,chgnet_device:device}});}}><option value="cpu">CPU</option><option value="cuda" >CUDA</option></select></label>}{['magus.search','magus.calculate'].includes(runDraft.engine)&&Object.hasOwn(runDraft.parameters||{},'kim_model')&&<KimOptions search={runDraft.engine==='magus.search'} params={runDraft.parameters} disabled={runDirty} change={parameters=>setRunDraft({...runDraft,parameters})}/>}{runDraft.engine==='magus.search'&&!runDraft.parameters?.native_plugin&&!Object.hasOwn(runDraft.parameters||{},'kim_model')&&!runDraft.parameters?.use_ml&&!Object.hasOwn(runDraft.inputs||{},'inputFold/VASP/INCAR')&&!Object.keys(runDraft.inputs||{}).some(n=>n.endsWith('/pw.relax'))&&<><SmfrOption native={!!runDraft.parameters?.native_plugin} active={!!runDraft.parameters?.use_smfr} disabled={runDirty||!!runDraft.parameters?.use_parallel} change={on=>{const parameters={...runDraft.parameters},inputs={...runDraft.inputs};if(on){parameters.use_smfr=true;inputs['formula-pool.txt']??='';}else{delete parameters.use_smfr;if(!inputs['formula-pool.txt'])delete inputs['formula-pool.txt'];}setRunDraft({...runDraft,parameters,inputs});}}/><ParallelSearchOptions params={runDraft.parameters||{}} disabled={runDirty||!!runDraft.parameters?.use_smfr} change={parameters=>setRunDraft({...runDraft,parameters})}/></>} {runDraft.engine==='magus.generate'&&<><GenerateOptions params={runDraft.parameters||{}} disabled={runDirty} seed={Object.hasOwn(runDraft.inputs||{},'seed.vasp')} change={parameters=>setRunDraft({...runDraft,parameters})}/><GenerateInputs inputs={runDraft.inputs||{}} disabled={runDirty} change={inputs=>{const parameters={...runDraft.parameters};if('seed.vasp' in inputs)delete parameters.chunk_size;setRunDraft({...runDraft,inputs,parameters});}}/></>}{runDraft.engine==='magus.update'&&<UpdateOptions params={runDraft.parameters||{}} disabled={runDirty} change={parameters=>setRunDraft({...runDraft,parameters})}/>} {runDraft.engine==='magus.test'&&<SuiteSelector value={String(runDraft.parameters?.totest??'*')} disabled={runDirty} change={totest=>setRunDraft({...runDraft,parameters:{totest}})}/>} {['magus.mutate','magus.tool'].includes(runDraft.engine)&&<MagusStructureOptions kind={runDraft.engine==='magus.mutate'?'mutate':'tool'} selectTool={mode=>setRunDraft({...runDraft,inputs:mode==='analyze'?analysisFiles(1):mode==='getslab'?{'input.yaml':'','Ref/layerslices.traj':'','Ref/refslab.traj':''}:mode==='mine-substrate'?{'Ref/layerslices.traj':''}:{'Ref/inputslab.vasp':''},parameters:mode==='analyze'?{mode,generations:1,plot:false,excel:false,labels:''}:mode==='inputslab'?{mode,slices:'0,0.5,1'}:{mode}})} params={runDraft.parameters||{}} disabled={runDirty} change={parameters=>setRunDraft({...runDraft,parameters,...(parameters.mode==='analyze'?{inputs:analysisFiles(parameters.generations,runDraft.inputs)}:{})})}/>}</>} {runDraft.engine?.startsWith('magus.')&&(Object.keys(runDraft.inputs||{}).length>0||runDraft.input_manifest!==undefined)&&<MagusProjectManifest disabled={runDirty} value={runDraft.input_manifest} change={setProjectInputManifest}/>}{runDraft.engine?.startsWith('magus.')&&runDraft.input_manifest===undefined&&runDraft.inputs&&<MagusDraftInputs inputs={runDraft.inputs} assets={[]} disabled={runDirty} change={(name,path)=>setRunDraft({...runDraft,inputs:{...runDraft.inputs,[name]:path}})}/>}
 <label>JSON<textarea className="json-input" value={raw??JSON.stringify(runDraft,null,2)} onChange={e=>setRaw(e.currentTarget.value)}/></label>
 {runDirty&&<button className="button" onClick={()=>{try{const value=JSON.parse(raw!);if(value?.engine!==runDraft.engine||!value.inputs||typeof value.inputs!=='object'||Array.isArray(value.inputs)||!Object.values(value.inputs).every(x=>typeof x==='string')||!value.parameters||typeof value.parameters!=='object'||Array.isArray(value.parameters))throw Error('请保留引擎、输入和参数对象');setRunDraft(value);}catch(e){setError(String(e));}}}>{t('应用 JSON')}</button>}
 {error&&<Notice compact severity="error">{error}</Notice>}<button type="button" className="button" disabled={runDirty} onClick={exportDraft}>{t('导出输入模板 JSON')}</button></section>}
 </section>;
}
