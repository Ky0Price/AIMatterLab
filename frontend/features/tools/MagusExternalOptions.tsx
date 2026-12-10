import {magusText} from '../../ui/magus-text';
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
 return <fieldset disabled={disabled}><legend>{magusText('method.external')}</legend>
 <select aria-label={magusText('method.external')} value={backend} onChange={e=>select(e.target.value)}><option value="">{magusText('method.asConfigured')}</option>{contract.serial_calculate.map(key=><option key={key} value={key}>{key==='mtp-noselect'?'MTP · mtp-noselect':key==='gaussian'?'Gaussian':key.toUpperCase()}</option>)}<option value="mtp-shared">MTP · share-trainset</option>{['dp-otf','mace'].map(k=><option key={'fit-'+k} value={'fit-'+k}>{k==='mace'?'MACE':'DeePMD'} · {magusText('method.train')}</option>)}{['mace','mattersim','dp-otf'].map(k=><option key={k} value={'dataset-'+k}>{k==='dp-otf'?'dp-otf · '+magusText('copy.6a69558de155'):(k==='mace'?'MACE':'MatterSim')+' · '+magusText('copy.b93e1cf86fcb')}</option>)}</select>
 {(fit||['dp','dp-noselect'].includes(backend))&&<><p>{fit?`${magusText('method.train')} · fit.yaml · ${fit==='dp-otf'?'labels.traj / steps':'train.xyz + valid.xyz / epochs'}`:<>{magusText('copy.777e0ddf10dd')} · model.yaml · relaxLattice</>}</p><label>{magusText('copy.2ba569c9b4c8')}<select value={String(draft.parameters?.model_device||'cpu')} onChange={e=>change({parameters:{...draft.parameters,model_device:e.target.value}})}><option value="cpu">CPU</option><option value="cuda">GPU · CUDA</option></select></label></>}
  {backend==='confine'&&<p>{magusText('copy.a2791aa0f025')} · structureType: confined_1d / confined_2d · LJ_D, LJ_A, LJ_W</p>}
  {fit?null:dataset?<><p>{t(dataset==='dp-otf'?magusText('copy.d1e5c523b0d4'):magusText('copy.cc406ab3e4ea'))} · dataset.yaml + labels.traj{dataset==='dp-otf'&&<> · type_map / stress_unit</>}</p><label><input type="checkbox" checked={previous} onChange={e=>chooseData(dataset,e.target.checked)}/>{t(dataset==='dp-otf'?magusText('copy.1788ac538721'):magusText('copy.77b433544ddc'))}</label></>:backend==='mtp-shared'?<label>{magusText('copy.322f17fa82d4')}<select value={String(shared)} onChange={e=>selectMtp(e.target.value)}>{mtpActions.map(a=><option key={a} value={a}>{mtpLabel(a)}</option>)}</select></label>:backend&&<label>{magusText('copy.322f17fa82d4')}<select value={String(draft.parameters?.mode||'scf')} onChange={e=>change({parameters:{...draft.parameters,mode:e.target.value}})}><option value="scf">SCF</option><option value="relax">{t(backend==='abacus'?magusText('copy.33dcdfef8da9'):(['gulp','mtp-noselect','castep','confine','dp','dp-noselect'].includes(backend))?magusText('copy.798c37b49099'):magusText('method.ionicRelax'))}</option></select></label>}<MtpInputHint action={shared}/></fieldset>;
}
