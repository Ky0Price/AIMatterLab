import contract from '../../../contracts/tools/magus-external-programs.json';
import {MtpInputHint,mtpActions,mtpLabel,trainingOnly} from './MagusSharedMtp';
import {t} from '../../ui/i18n';

type Draft={parameters?:Record<string,unknown>;inputs?:Record<string,string>;input_manifest?:string};
export function datasetInputs(previous:boolean,old:Record<string,string>={},plugin=''){
 const files=['dataset.yaml','labels.traj',...(previous?(plugin==='dp-otf'?['previous/data.traj']:['train','valid','test'].map(k=>'previous/all_'+k+'.xyz')):[])];return Object.fromEntries(files.map(n=>[n,old[n]||'']));
}
export function fitInputs(plugin:string,old:Record<string,string>={}){
 const names=['fit.yaml',...(plugin==='dp-otf'?['labels.traj']:['train.xyz','valid.xyz'])];return Object.fromEntries(names.map(n=>[n,old[n]||'']));
}
export function mtpDraftInputs(action:string,previous:Record<string,string>={}){
 const files=['config.yaml','shared-train.cfg','inputFold/Robust/pot.mtp','inputFold/Accurate/pot.mtp',...(trainingOnly(action)?[]:['structures.traj'])];
 return Object.fromEntries(files.map(n=>[n,previous[n]||'']));
}
export default function MagusExternalOptions({draft,disabled,change}:{draft:Draft;disabled:boolean;change:(patch:Draft)=>void}){
 if(draft.parameters?.native_plugin)return null;
 const shared=draft.parameters?.mtp_shared;
 const dataset=String(draft.parameters?.dataset_plugin||''),previous=draft.parameters?.dataset_previous===true;
 const fit=String(draft.parameters?.fit_plugin||'');
 const backend=fit?'fit-'+fit:dataset?'dataset-'+dataset:shared?'mtp-shared':String(draft.parameters?.external_backend||'');
 function chooseData(plugin:string,append:boolean){change({parameters:{dataset_plugin:plugin,dataset_previous:append},inputs:draft.input_manifest===undefined?datasetInputs(append,draft.inputs,plugin):{}});}
 function selectMtp(action:string){
  change({parameters:{mtp_shared:action},inputs:draft.input_manifest!==undefined?{}:mtpDraftInputs(action,draft.inputs)});
 }
 function select(next:string){
  const inputs:Record<string,string>={'config.yaml':draft.inputs?.['config.yaml']||'','structures.traj':draft.inputs?.['structures.traj']||''};
  if(next.startsWith('fit-')){const plugin=next.slice(4);change({parameters:{fit_plugin:plugin,model_device:'cpu'},inputs:draft.input_manifest===undefined?fitInputs(plugin,draft.inputs):{}});return;}
  if(next.startsWith('dataset-')){chooseData(next.slice(8),previous);return;}
  if(next==='mtp-shared'){selectMtp('predict');return;}
  for(const key of Object.values((contract.calculator_files as Record<string,Record<string,string>>)[next]||{}))inputs[key]=draft.inputs?.[key]||'';
  if(!next)inputs['inputFold/EMT/emt.yaml']='';
  change({parameters:next?{external_backend:next,mode:'scf'}:{mode:'scf'},inputs});
 }
 return <fieldset disabled={disabled}><legend>{t('按环境绑定外部计算器')}</legend>
 <select aria-label={t('按环境绑定外部计算器')} value={backend} onChange={e=>select(e.target.value)}><option value="">{t('按原有计算器配置')}</option>{contract.serial_calculate.map(key=><option key={key} value={key}>{key==='mtp-noselect'?'MTP · mtp-noselect':key==='gaussian'?'Gaussian':key.toUpperCase()}</option>)}<option value="mtp-shared">MTP · share-trainset</option>{['dp-otf','mace'].map(k=><option key={'fit-'+k} value={'fit-'+k}>{k==='mace'?'MACE':'DeePMD'} · {t('从标签训练新势')}</option>)}{['mace','mattersim','dp-otf'].map(k=><option key={k} value={'dataset-'+k}>{k==='dp-otf'?'dp-otf · '+t('DeePMD 数据导出'):(k==='mace'?'MACE':'MatterSim')+' · '+t('训练数据划分')}</option>)}</select>
 {(fit||['dp','dp-noselect'].includes(backend))&&<><p>{fit?`${t('从标签训练新势')} · fit.yaml · ${fit==='dp-otf'?'labels.traj / steps':'train.xyz + valid.xyz / epochs'}`:<>{t('按资源登记的模型编号和 SHA-256 选择冻结图。')} · model.yaml · relaxLattice</>}</p><label>{t('计算设备')}<select value={String(draft.parameters?.model_device||'cpu')} onChange={e=>change({parameters:{...draft.parameters,model_device:e.target.value}})}><option value="cpu">CPU</option><option value="cuda">GPU · CUDA</option></select></label></>}
  {backend==='confine'&&<p>{t('使用有受限势补丁的 VASP；PAW 留在计算资源。')} · structureType: confined_1d / confined_2d · LJ_D, LJ_A, LJ_W</p>}
  {fit?null:dataset?<><p>{t(dataset==='dp-otf'?'按元素组成导出 DeePMD 数据，不划分训练集或拟合势。':'训练数据划分，不加载势或启动拟合。')} · dataset.yaml + labels.traj{dataset==='dp-otf'&&<> · type_map / stress_unit</>}</p><label><input type="checkbox" checked={previous} onChange={e=>chooseData(dataset,e.target.checked)}/>{t(dataset==='dp-otf'?'追加到已有标注轨迹':'追加到上次导出的三个累计数据集')}</label></>:backend==='mtp-shared'?<label>{t('计算模式')}<select value={String(shared)} onChange={e=>selectMtp(e.target.value)}>{mtpActions.map(a=><option key={a} value={a}>{mtpLabel(a)}</option>)}</select></label>:backend&&<label>{t('计算模式')}<select value={String(draft.parameters?.mode||'scf')} onChange={e=>change({parameters:{...draft.parameters,mode:e.target.value}})}><option value="scf">SCF</option><option value="relax">{t(backend==='abacus'?'变胞弛豫':(['gulp','mtp-noselect','castep','confine','dp','dp-noselect'].includes(backend))?'结构弛豫':'固定晶胞离子弛豫')}</option></select></label>}<MtpInputHint action={shared}/></fieldset>;
}
