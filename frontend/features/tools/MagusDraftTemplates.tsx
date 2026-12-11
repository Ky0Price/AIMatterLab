import {magusText,magusOperationLabel,magusOperations,magusTemplateSelectionKey} from '../../ui/magus-text';
import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import Field from '../../ui/Field';
import AimlabSourcesPanel from './AimlabSourcesPanel';
import Notice from '../../ui/Notice';
import {useRef,useState} from 'react';
import {ArrowRight} from 'lucide-react';
import {engines} from '../../ui/presentation/engines';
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
import MagusAuthoring,{type MagusAuthorProps} from './MagusAuthoring';
import {isMagusAuthoringOperation} from './magus-authoring.mjs';


type Calculator = 'nep-noselect'|'vasp'|'ml-nep'|'train-nep'|'qe'|'qe-relax'|'qe-training'|'qe-training-relax'|'tblite'|'xtb'|'binary-emt'|'mattersim-noselect'|'mattersim-relax'|'kim'|'chgnet'|'chgnet-relax'|'lammps'|'lammps-eam'|'ternary-summary'|'quip'|'gap'|'ani'|'pressure'|'dftb';
type TemplatePreset = {id:string;value:Calculator;label:()=>string};
const presets:Record<'calculate'|'search',TemplatePreset[]>={
 calculate: [
  {id:'dftb',value:'dftb',label:()=>`DFTB+ · H/C · SCC`},
  {id:'pressure',value:'pressure',label:()=>`EMT / LJ · ${magusText('copy.f3fe78c28b60')}`},
  {id:'ani',value:'ani',label:()=>`ANI-1ccx · ${magusText('copy.bda36b8df6e6')}`},
  {id:'gap',value:'gap',label:()=>`QUIP · GAP distance_2b · ${magusText('method.fixedSinglePoint')}`},
  {id:'quip',value:'quip',label:()=>`QUIP · Stillinger–Weber · ${magusText('method.fixedSinglePoint')}`},
  {id:'lammps-eam',value:'lammps-eam',label:()=>`LAMMPS · EAM/alloy · ${magusText('method.fixedSinglePoint')}`},
  {id:'lammps',value:'lammps',label:()=>`LAMMPS · lj/cut · ${magusText('method.fixedSinglePoint')}`},
  {id:'chgnet',value:'chgnet',label:()=>`CHGNet · ${magusText('method.fixedSinglePoint')}`},
  {id:'chgnet-relax',value:'chgnet-relax',label:()=>`CHGNet · ${magusText('method.fixedRelax')}`},
  {id:'kim',value:'kim',label:()=>`OpenKIM · ${magusText('copy.2c75a9ea057b')}`},
  {id:'mattersim-relax',value:'mattersim-relax',label:()=>`MatterSim · ${magusText('method.fixedRelax')} · GPU`},
  {id:'mattersim',value:'mattersim-noselect',label:()=>`MatterSim · ${magusText('method.fixedSinglePoint')} · GPU`},
  {id:'xtb',value:'xtb',label:()=>`xTB · ${magusText('copy.40b8945b1db7')}`},
  {id:'tblite',value:'tblite',label:()=>`TBLite · ${magusText('copy.720188ed2a20')}`},
  {id:'qe-relax',value:'qe-relax',label:()=>`Quantum ESPRESSO · ${magusText('method.ionicRelax')}`},
  {id:'qe-scf',value:'qe',label:()=>`Quantum ESPRESSO · SCF`},
 ],
 search: [
  {id:'kim-search',value:'kim',label:()=>`OpenKIM · ${magusText('copy.57f90667d2d3')}`},
  {id:'binary-emt',value:'binary-emt',label:()=>`EMT · ${magusText('copy.0d5c926cb833')}`},
  {id:'tblite-search',value:'tblite',label:()=>`TBLite · ${magusText('copy.57f90667d2d3')}`},
  {id:'qe-search',value:'qe-relax',label:()=>`Quantum ESPRESSO · ${magusText('copy.57f90667d2d3')}`},
  {id:'ml-search',value:'ml-nep',label:()=>`${magusText('preset.mlSearch')}`},
  {id:'qe-training-relax',value:'qe-training-relax',label:()=>`${magusText('preset.qeRelaxTrain')}`},
  {id:'qe-training',value:'qe-training',label:()=>`${magusText('preset.qeTrain')}`},
  {id:'train-search',value:'train-nep',label:()=>`${magusText('preset.nepTrain')}`},
 ],
};

export default function MagusDraftTemplates({scope,resource,onAgent}:{scope:string;resource?:MagusAuthorProps['resource'];onAgent?:MagusAuthorProps['onAgent']}){
 const tool=tools.find(row=>row.id==='magus')!;
 const [extraOperation,setExtraOperation]=useState('');
 const selectionKey=magusTemplateSelectionKey(scope);
 const legacy=useSessionDraft<any>(JSON.stringify(['magus-input-template',scope]))?.value;
 const selected=useSessionDraft<string>(selectionKey)?.value??(legacy?.parameters?.ternary_hull?'ternary-summary':legacy?.engine);
 const extraOptions=(indices:number[])=>indices.map(index=><option key={tool.engines[index]} value={tool.engines[index]}>{magusOperationLabel(tool.engines[index].slice(6))}</option>);
 function choose(operation:string){
  writeSessionDraft(selectionKey,operation);
 }
 return <section className="magus-templates" aria-label={magusText('copy.2720a9486153')}>
  <h2 className="magus-operation-heading">{magusText('overview.independent')}</h2>
  <div className="tool-task-links magus-main-actions" data-testid="magus-draft-actions">
   {magusOperations.map(operation=><button type="button" data-control="row" key={operation} aria-label={magusText('overview.action',{operation:magusOperationLabel(operation)})} aria-pressed={selected==='magus.'+operation}
    onClick={()=>choose('magus.'+operation)} data-testid={'magus-template-magus.'+operation}>
    <span><strong>{magusOperationLabel(operation)}</strong><small>{magusText('overview.'+operation)}</small></span>
    <ArrowRight size={16} aria-hidden="true"/>
   </button>)}
  </div>
  {selected&&(()=>{const op=selected.slice(6);const legacyEditor=<MagusTemplateEditor key={selected} scope={scope} selection={selected} legacy={legacy}/>;
    return isMagusAuthoringOperation(op)?<><MagusAuthoring key={JSON.stringify([scope,op])} scope={scope} operation={op} resource={resource} onAgent={onAgent}/><Disclosure variant="section" summary={magusText('author.legacy')} data-testid="magus-legacy-templates">{legacyEditor}</Disclosure></>:legacyEditor;
   })()}
<Disclosure data-testid="magus-extra-templates" summary={magusText('editor.additional')}>
     <div className="magus-template-picker">
      <Field label={magusText('editor.operation')}>
       {props=><select {...props} data-testid="magus-extra-operation" value={extraOperation} onChange={e=>setExtraOperation(e.currentTarget.value)}>
        <option value="">{magusText('editor.chooseOperation')}</option>
        <optgroup label={magusText('editor.extraAnalysis')}>
         {extraOptions([7,10,11])}
         <option value="ternary-summary">{magusText('copy.69026bfc4e43')}</option>
        </optgroup>
        <optgroup label={magusText('editor.extraChecks')}>{extraOptions([3,4,5,6,8])}</optgroup>
        <optgroup label={magusText('editor.extraMaintenance')}>{extraOptions([9,12,13])}</optgroup>
       </select>}
      </Field>
      <Button disabled={!extraOperation} data-testid="magus-prepare-extra" onClick={()=>choose(extraOperation)}>{magusText('editor.prepare')}</Button>
     </div>
     <AimlabSourcesPanel/>
    </Disclosure>
 </section>;
}

function MagusTemplateEditor({scope,selection,legacy}:{scope:string;selection:string;legacy:any}){
 const engine=selection==='ternary-summary'?'magus.summary':selection;
 const key=JSON.stringify(['magus-input-template',scope,selection]);
 const saved=useSessionDraft<any>(key);
 const manifestPaths=useRef<Record<string,string>>({});
 const pathsKey=JSON.stringify(['magus-template-manifest-paths',scope,selection]);
 const paths=useSessionDraft<Record<string,string>>(pathsKey)?.value;
 manifestPaths.current=paths??{};
 const rawKey=JSON.stringify(['magus-input-template-json',scope,selection]);
 const raw=useSessionDraft<string|null>(rawKey)?.value??null;
 const [error,setError]=useState('');
 const runDirty=raw!==null;
 const setRaw=(text:string|null)=>writeSessionDraft(rawKey,text);
 function setRunDraft(value:any){writeSessionDraft(key,value);setRaw(null);setError('');}
 function makeRun(engine:string){
  const magusFiles:Record<string,Record<string,string>>={'magus.generate':{'config.yaml':''},'magus.calculate':{'config.yaml':'','structures.traj':'','inputFold/EMT/emt.yaml':''},'magus.search':{'config.yaml':'','inputFold/EMT/emt.yaml':''},'magus.validate':{'config.yaml':''},'magus.doctor':{},'magus.explain-error':{'log.txt':''},'magus.prepare':{},'magus.summary':{'structures.traj':''},'magus.checkpack':{},'magus.clean':{},'magus.mutate':{'config.yaml':'','structures.traj':''},'magus.tool':{'Ref/inputslab.vasp':''}};
  const inputs=engine in magusFiles?magusFiles[engine]:{};
  return {name:engines.find(e=>e[0]===engine)?.[1],engine,gpu:0,max_seconds:3600,inputs,parameters:engine==='magus.update'?{force:true,user:false}:engine==='magus.test'?{totest:'formula_pool'}:engine==='magus.validate'?{target:'generate'}:engine==='magus.mutate'?{operators:'rattle',number:2}:engine==='magus.tool'?{mode:'inputslab',slices:'0,0.5,1'}:{}};
 }
 function prepareDraft(engine:string,calculator?:Calculator){
  const draft=makeRun(engine);
  if(calculator==='dftb'){return ({...draft,parameters:{mode:'scf'},inputs:{'config.yaml':'','structures.traj':'',...Object.fromEntries(['dftb.yaml','C-C.skf','H-H.skf','H-C.skf','C-H.skf'].map(n=>['inputFold/TB/'+n,'']))}} );}
  if(calculator==='pressure'){return ({...draft,parameters:{mode:'scf',pressure_report:true}} );}
  if(calculator==='ani'){return ({...draft,inputs:{'config.yaml':'','structures.traj':'','inputFold/ANI/ani.yaml':''},parameters:{mode:'scf'}} );}
  if(calculator==='quip'||calculator==='gap'){return ({...draft,inputs:{'config.yaml':'','structures.traj':'','inputFold/QP/quip.yaml':'',[calculator==='gap'?'inputFold/QP/gap.xml':'inputFold/QP/potential.xml']:''},parameters:{mode:'scf'}} );}
  if(calculator==='ternary-summary'){return ({...draft,inputs:{'structures.traj':''},parameters:{ternary_hull:true,var:true,boundary:['Cu','Ag','Au'],show_number:20,save:true}} );}
  if(calculator==='lammps'||calculator==='lammps-eam'){return ({...draft,inputs:{'config.yaml':'','structures.traj':'','inputFold/LM/in.scf':'',...(calculator==='lammps-eam'?{'inputFold/LM/potential.eam.alloy':''}:{})},parameters:{mode:'scf'}} );}
  if(calculator==='chgnet'||calculator==='chgnet-relax'){return ({...draft,inputs:{'config.yaml':'','structures.traj':''},parameters:{mode:calculator==='chgnet-relax'?'relax':'scf',chgnet_device:'cpu'}} );}
  if(calculator==='kim'){return (engine==='magus.search'?{...draft,inputs:{'config.yaml':''},parameters:{kim_model:''}}:{...draft,inputs:{'config.yaml':'','structures.traj':''},parameters:{mode:'scf',kim_model:''}} );}
  if(calculator==='mattersim-noselect'||calculator==='mattersim-relax'){draft.inputs={'config.yaml':'','structures.traj':'','inputFold/MS/mattersim_setting.yaml':'','inputFold/MS/msim_pot.pth':''};}
  else if(calculator==='binary-emt'){draft.inputs={...draft.inputs,'formula-pool.txt':''};}
  else if(calculator&&['magus.search','magus.calculate'].includes(engine)){
   const inputs:Record<string,string>={...draft.inputs};delete inputs['inputFold/EMT/emt.yaml'];if(calculator==='qe'||calculator==='qe-relax'||calculator==='qe-training'||calculator==='qe-training-relax'){if(calculator==='qe-training-relax')inputs['inputFold/QE/pw.relax']='';inputs[calculator!=='qe-relax'?'inputFold/QE/pw.scf':'inputFold/QE/pw.relax']='';inputs['inputFold/QE/species.UPF']='';}else inputs[calculator==='xtb'?'inputFold/XTB/xtb.yaml':calculator==='tblite'?'inputFold/TB/tblite.yaml':calculator==='vasp'?'inputFold/VASP/INCAR':'inputFold/NEP/nep.txt']='';draft.inputs=inputs;
  }
  return (calculator==='mattersim-noselect'||calculator==='mattersim-relax'?{...draft,gpu:0,parameters:{mode:calculator==='mattersim-relax'?'relax':'scf'}}:calculator==='binary-emt'?{...draft,parameters:{binary_hull:true}}:(calculator==='tblite'||calculator==='xtb')&&engine==='magus.calculate'?{...draft,parameters:{mode:'scf'}}:calculator==='qe'||calculator==='qe-relax'?{...draft,parameters:engine==='magus.search'?{}:{mode:calculator==='qe'?'scf':'relax'}}:calculator==='train-nep'||calculator==='qe-training'||calculator==='qe-training-relax'?{...draft,gpu:0,inputs:{...draft.inputs,'inputFold/ML/train.xyz':''},parameters:{use_ml:true,train_nep:true}}:calculator==='ml-nep'?{...draft,inputs:{...draft.inputs,'inputFold/ML/nep.txt':''},parameters:{use_ml:true}}:draft);
 }
  const runDraft=saved?.value??(legacy?.engine===engine&&Boolean(legacy.parameters?.ternary_hull)===(selection==='ternary-summary')?legacy:prepareDraft(engine,selection==='ternary-summary'?'ternary-summary':undefined));
 const stageKey=JSON.stringify(['magus-template-before-stages',scope,selection]);
 const beforeStageChain=useSessionDraft<{inputs:Record<string,string>;parameters:Record<string,unknown>;gpu:number}>(stageKey)?.value;
 function selectStageChain(chain:string|undefined,mode='relax',pool=Boolean(runDraft.parameters?.stage_pool),seedNames?:string[]){
  const calculate=runDraft.engine==='magus.calculate';const old=runDraft.input_manifest===undefined?runDraft.inputs:manifestPaths.current;

   if(chain!==undefined&&!runDraft.parameters?.stage_chain)writeSessionDraft(stageKey,{inputs:{...old},parameters:{...runDraft.parameters},gpu:runDraft.gpu});
   const saved=beforeStageChain;
  const inputs=chain===undefined?(saved?.inputs??makeRun(runDraft.engine).inputs):stageFiles(chain,calculate,old||{},!calculate&&pool,seedNames);
  if(runDraft.input_manifest!==undefined)writeSessionDraft(pathsKey,inputs);
  setRunDraft({...runDraft,gpu:chain===undefined?(saved?.gpu??0):0,parameters:chain===undefined?(saved?.parameters??{}):{stage_chain:chain,...(calculate?{mode}:pool?{stage_pool:true}:{})},inputs:runDraft.input_manifest===undefined?inputs:{}});
 }
 function setProjectInputManifest(value:string|undefined){
  const next={...runDraft};
  if(value===undefined){delete next.input_manifest;next.inputs=next.parameters?.native_plugin?nativeInputs(next.engine==='magus.calculate',manifestPaths.current):next.engine==='magus.calculate'&&next.parameters?.fit_plugin?fitInputs(String(next.parameters.fit_plugin),manifestPaths.current):next.engine==='magus.calculate'&&next.parameters?.dataset_plugin?datasetInputs(next.parameters.dataset_previous===true,manifestPaths.current,String(next.parameters.dataset_plugin)):next.engine==='magus.calculate'&&typeof next.parameters?.mtp_shared==='string'?mtpDraftInputs(next.parameters.mtp_shared,manifestPaths.current):manifestPaths.current;}
  else {if(next.input_manifest===undefined)writeSessionDraft(pathsKey,{...next.inputs});next.input_manifest=value;next.inputs={};}
  setRunDraft(next);
 }

 function exportDraft(){const url=URL.createObjectURL(new Blob([JSON.stringify(runDraft,null,2)+'\n'],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download=runDraft.engine+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
   return <section className="card" data-testid="magus-template-editor"><h3>{magusOperationLabel(runDraft.engine.slice(6))}</h3>
 <p>{magusText('editor.offline')}</p>
 {(runDraft.engine==='magus.calculate'||runDraft.engine==='magus.search')&&<CalculatorPresets key={runDraft.engine} engine={runDraft.engine} apply={(engine,preset)=>setRunDraft(prepareDraft(engine,preset))}/>}
  {runDraft.engine==='magus.calculate'&&!runDraft.parameters?.native_plugin&&!runDraft.parameters?.stage_chain&&!runDraft.parameters?.external_backend&&!runDraft.parameters?.fit_plugin&&!runDraft.parameters?.dataset_plugin&&!runDraft.parameters?.mtp_shared&&!runDraft.parameters?.pressure_report&&
   ['inputFold/EMT/emt.yaml','inputFold/NEP/nep.txt','inputFold/VASP/INCAR'].some(name=>Object.hasOwn(runDraft.inputs,name))&&
   <Field label={magusText('editor.calculateMode')} description={magusText('editor.calculationNote')}>
    {props=><select {...props} disabled={runDirty} value={String(runDraft.parameters?.mode??'')} onChange={e=>{const parameters={...runDraft.parameters};if(e.currentTarget.value)parameters.mode=e.currentTarget.value;else delete parameters.mode;setRunDraft({...runDraft,parameters});}}>
     <option value="">{magusText('validate.useConfig')}</option><option value="scf">{magusText('validate.scf')}</option><option value="relax">{magusText('copy.798c37b49099')}</option>
    </select>}
   </Field>}
  {runDraft.engine?.startsWith('magus.')&&runDraft.input_manifest===undefined&&runDraft.inputs&&<MagusDraftInputs offline inputs={runDraft.inputs} assets={[]} disabled={runDirty} change={(name,path)=>setRunDraft({...runDraft,inputs:{...runDraft.inputs,[name]:path}})}/>}
  <Disclosure variant="section" summary={magusText('editor.advanced')} className="magus-editor-section" data-testid="magus-template-parameters">
 {runDraft.engine==='magus.validate'&&<MagusValidateOptions params={runDraft.parameters||{}} inputs={runDraft.inputs||{}} disabled={runDirty} manifestInputs={runDraft.input_manifest!==undefined} change={(parameters,inputs)=>setRunDraft({...runDraft,parameters,inputs:runDraft.input_manifest===undefined?inputs:{}})}/>} {['magus.calculate','magus.search'].includes(runDraft.engine)&&<fieldset disabled={runDirty}><MagusNativeOptions calculate={runDraft.engine==='magus.calculate'} params={runDraft.parameters||{}} inputs={runDraft.inputs||{}} manifest={runDraft.input_manifest!==undefined} change={(parameters,inputs)=>setRunDraft({...runDraft,parameters,inputs,gpu:parameters.model_device==='cuda'?runDraft.gpu:0})}/><div hidden={!!runDraft.parameters?.native_plugin}><label><input type="checkbox" checked={!!runDraft.parameters?.stage_chain} onChange={e=>selectStageChain(e.target.checked?defaultChain:undefined)}/>{magusText('stages.title')} · naive</label>{runDraft.parameters?.stage_chain&&<StageEditor seeds={Object.keys(runDraft.inputs||{}).filter(k=>k.startsWith('Seeds/'))} manifest={runDraft.input_manifest!==undefined} setSeeds={s=>selectStageChain(runDraft.parameters.stage_chain,'relax',!!runDraft.parameters.stage_pool,s)} pool={!!runDraft.parameters.stage_pool} togglePool={pool=>selectStageChain(runDraft.parameters.stage_chain,'relax',pool)} chain={runDraft.parameters.stage_chain} mode={String(runDraft.parameters.mode??'relax')} calculate={runDraft.engine==='magus.calculate'} onChange={selectStageChain}/>}</div></fieldset>} {runDraft.engine==='magus.calculate'&&!runDraft.parameters?.stage_chain&&<MagusExternalOptions draft={{...runDraft,inputs:runDraft.input_manifest===undefined?runDraft.inputs:manifestPaths.current}} disabled={runDirty} change={patch=>{if(patch.inputs&&runDraft.input_manifest!==undefined)writeSessionDraft(pathsKey,patch.inputs);setRunDraft({...runDraft,...patch,...(runDraft.input_manifest===undefined?{}:{inputs:{}}),gpu:0});}}/>} {runDraft.input_manifest===undefined&&!runDraft.parameters?.native_plugin&&!runDraft.parameters?.external_backend&&!runDraft.parameters?.mtp_shared&&!runDraft.parameters?.stage_chain&&<>{runDraft.engine==='magus.calculate'&&<DftbInputs native={!!runDraft.parameters?.native_plugin} inputs={runDraft.inputs||{}} disabled={runDirty} change={inputs=>setRunDraft({...runDraft,inputs})}/>} {runDraft.engine==='magus.calculate'&&runDraft.parameters?.pressure_report&&<PressureOptions params={runDraft.parameters} inputs={runDraft.inputs} disabled={runDirty} change={(inputs,parameters)=>setRunDraft({...runDraft,inputs,parameters})}/>} {runDraft.engine==='magus.summary'&&(runDraft.parameters?.ternary_hull||runDraft.parameters?.phase_hull)&&<TernaryOptions manifest={runDraft.input_manifest!==undefined} params={runDraft.parameters} inputs={runDraft.inputs} bind={inputs=>setRunDraft({...runDraft,inputs})} disabled={runDirty} change={parameters=>setRunDraft({...runDraft,parameters})}/>}{runDraft.engine==='magus.calculate'&&runDraft.parameters?.chgnet_device&&runDraft.parameters.mode==='relax'&&<p>CHGNet · MainCalculator · <code>relaxLattice: false</code> ({magusText('copy.a70fc2b8bb33')}) / <code>relaxLattice: true</code> ({magusText('copy.33dcdfef8da9')})</p>}{runDraft.engine==='magus.calculate'&&runDraft.parameters?.chgnet_device&&<label>CHGNet · {magusText('copy.2ba569c9b4c8')}<select aria-label="CHGNet device" disabled={runDirty} value={runDraft.parameters.chgnet_device} onChange={e=>{const device=e.currentTarget.value;setRunDraft({...runDraft,gpu:device==='cuda'?(0):0,parameters:{...runDraft.parameters,chgnet_device:device}});}}><option value="cpu">CPU</option><option value="cuda" >CUDA</option></select></label>}{['magus.search','magus.calculate'].includes(runDraft.engine)&&Object.hasOwn(runDraft.parameters||{},'kim_model')&&<KimOptions search={runDraft.engine==='magus.search'} params={runDraft.parameters} disabled={runDirty} change={parameters=>setRunDraft({...runDraft,parameters})}/>}{runDraft.engine==='magus.search'&&!runDraft.parameters?.native_plugin&&!Object.hasOwn(runDraft.parameters||{},'kim_model')&&!runDraft.parameters?.use_ml&&!Object.hasOwn(runDraft.inputs||{},'inputFold/VASP/INCAR')&&!Object.keys(runDraft.inputs||{}).some(n=>n.endsWith('/pw.relax'))&&<><SmfrOption native={!!runDraft.parameters?.native_plugin} active={!!runDraft.parameters?.use_smfr} disabled={runDirty||!!runDraft.parameters?.use_parallel} change={on=>{const parameters={...runDraft.parameters},inputs={...runDraft.inputs};if(on){parameters.use_smfr=true;inputs['formula-pool.txt']??='';}else{delete parameters.use_smfr;if(!inputs['formula-pool.txt'])delete inputs['formula-pool.txt'];}setRunDraft({...runDraft,parameters,inputs});}}/><ParallelSearchOptions params={runDraft.parameters||{}} disabled={runDirty||!!runDraft.parameters?.use_smfr} change={parameters=>setRunDraft({...runDraft,parameters})}/></>} {runDraft.engine==='magus.generate'&&<><GenerateOptions params={runDraft.parameters||{}} disabled={runDirty} seed={Object.hasOwn(runDraft.inputs||{},'seed.vasp')} change={parameters=>setRunDraft({...runDraft,parameters})}/><GenerateInputs inputs={runDraft.inputs||{}} disabled={runDirty} change={inputs=>{const parameters={...runDraft.parameters};if('seed.vasp' in inputs)delete parameters.chunk_size;setRunDraft({...runDraft,inputs,parameters});}}/></>}{runDraft.engine==='magus.update'&&<UpdateOptions params={runDraft.parameters||{}} disabled={runDirty} change={parameters=>setRunDraft({...runDraft,parameters})}/>} {runDraft.engine==='magus.test'&&<SuiteSelector value={String(runDraft.parameters?.totest??'*')} disabled={runDirty} change={totest=>setRunDraft({...runDraft,parameters:{totest}})}/>} {['magus.mutate','magus.tool'].includes(runDraft.engine)&&<MagusStructureOptions kind={runDraft.engine==='magus.mutate'?'mutate':'tool'} selectTool={mode=>setRunDraft({...runDraft,inputs:mode==='analyze'?analysisFiles(1):mode==='getslab'?{'input.yaml':'','Ref/layerslices.traj':'','Ref/refslab.traj':''}:mode==='mine-substrate'?{'Ref/layerslices.traj':''}:{'Ref/inputslab.vasp':''},parameters:mode==='analyze'?{mode,generations:1,plot:false,excel:false,labels:''}:mode==='inputslab'?{mode,slices:'0,0.5,1'}:{mode}})} params={runDraft.parameters||{}} disabled={runDirty} change={parameters=>setRunDraft({...runDraft,parameters,...(parameters.mode==='analyze'?{inputs:analysisFiles(parameters.generations,runDraft.inputs)}:{})})}/>}</>} {runDraft.engine?.startsWith('magus.')&&(Object.keys(runDraft.inputs||{}).length>0||runDraft.input_manifest!==undefined)&&<MagusProjectManifest disabled={runDirty} value={runDraft.input_manifest} change={setProjectInputManifest}/>}
 </Disclosure>
  <Disclosure className="magus-editor-section" data-testid="magus-template-json" summary={magusText('editor.json')}>
   <Field label="JSON">{props=><textarea {...props} className="json-input" value={raw??JSON.stringify(runDraft,null,2)} onChange={e=>setRaw(e.currentTarget.value)}/>}</Field>
  {runDirty&&<Button onClick={()=>{try{const value=JSON.parse(raw!);if(value?.engine!==runDraft.engine||!value.inputs||typeof value.inputs!=='object'||Array.isArray(value.inputs)||!Object.values(value.inputs).every(x=>typeof x==='string')||!value.parameters||typeof value.parameters!=='object'||Array.isArray(value.parameters))throw Error();setRunDraft(value);}catch{setError(magusText('editor.invalidJson'));}}}>{magusText('copy.35a2a76c2781')}</Button>}
 {error&&<Notice compact severity="error">{error}</Notice>}
  </Disclosure>
  <Button className="magus-template-export" variant="primary" disabled={runDirty} onClick={exportDraft}>{magusText('editor.export')}</Button></section>;
}

function CalculatorPresets({engine,apply}:{engine:'magus.calculate'|'magus.search';apply:(engine:string,calculator?:Calculator)=>void}){
 const [id,setId]=useState('');
 const options=presets[engine==='magus.calculate'?'calculate':'search'];
 const preset=options.find(row=>row.id===id);
 return <div className="magus-template-picker" data-testid="magus-calculator-presets">
  <Field label={magusText('preset.field')}>
   {props=><select {...props} data-testid="magus-calculator" value={id} onChange={e=>setId(e.currentTarget.value)}>
    <option value="">{magusText('preset.select')}</option>
    <optgroup label={magusText('copy.4563c57b5143')}>
     <option value="emt">{magusText('preset.emt')}</option>
     <option value="nep-noselect">{magusText('preset.nep')}</option>
     <option value="vasp">{magusText('preset.vasp')}</option>
    </optgroup>
    <optgroup label={magusText('preset.more')}>{options.map(row=><option key={row.id} value={row.id}>{row.label()}</option>)}</optgroup>
   </select>}
  </Field>
  <Button disabled={!id} data-testid="magus-load-preset" onClick={()=>{const value=preset?.value??(id==='vasp'||id==='nep-noselect'?id:undefined);apply(engine,value);}}>{magusText('preset.apply')}</Button>
     {id&&<p className="magus-preset-hint">{magusText('preset.replacement')}</p>}
{id==='vasp'&&<p className="magus-preset-hint">{magusText('preset.vaspHelp')}</p>}
  {id==='nep-noselect'&&<p className="magus-preset-hint">{magusText('preset.nepHelp')}</p>}
 </div>;
}
