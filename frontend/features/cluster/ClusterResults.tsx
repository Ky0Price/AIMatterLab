import {magusText} from '../../ui/magus-text';
import Button from '../../ui/Button';
import Notice from '../../ui/Notice';
import Disclosure from '../../ui/Disclosure';
import {useEffect,useRef,useState} from 'react';
import {Download,FileText} from 'lucide-react';import {api} from '../../api/worker';import {t} from "../../ui/i18n";
import MolecularGeometry from '../tools/MagusMolecularGeometry';
import {collectedMolecularGeometry} from '../tools/collectedMolecularGeometry';
import LayerGeometry,{collectedLayer} from '../tools/MagusLayerGeometry';
import BinaryHullResults,{collectedBinaryHull} from '../tools/MagusBinaryHull';
import AniResults,{collectedAni} from '../tools/MagusAni';
import XtbResults,{collectedXtb} from '../tools/MagusXtb';
import TbliteResults,{TbliteSearchResults,collectedTblite} from '../tools/MagusTblite';
import QeSearchResults from '../tools/MagusQeSearch';
import QeTrainingResults from '../tools/MagusQeTraining';
import {QeScfResults} from '../tools/MagusQeScf';
import {SmfrResults} from '../tools/MagusSmfr';
import {isPa,ParallelSearchResults} from '../tools/MagusParallelSearch';
import {TernaryResults,collectedPhase} from '../tools/MagusTernary';
import GenerationRecord from '../tools/MagusGenerationRecord';
import MagusFrameViewer from './MagusFrameViewer';
import {SelfTestResults,collectedSelfTest} from '../tools/MagusSelfTest';
import {GenerationStatistics,collectedAnalysis} from '../tools/MagusAnalysis';
import MagusSymmetry,{collectedSymmetry} from '../tools/MagusSymmetry';
import {CollectedDftb,dftbBatch} from '../tools/MagusCollectedDftb';
import LammpsResults,{collectedLammps,lammpsReport} from '../tools/MagusLammps';
import CollectedFixedModel,{fixedReport} from '../tools/MagusCollectedFixedModel';
import CollectedKim,{kimBatch} from '../tools/MagusCollectedKim';
import StagePotentials,{collectedPotentials} from '../tools/MagusStagePotentials';
import SearchOperatorResults,{collectedOperators} from '../tools/MagusSearchOperators';
import CompositionResults,{collectedComposition} from '../tools/MagusStageComposition';
import ExternalResults,{externalReport,collectedExternal} from '../tools/MagusExternalResults';
import {CollectedDataset,datasetReport} from '../tools/MagusDatasetUpdate';
import SharedMtpResults,{collectedSharedMtp,isMtpRecipe} from '../tools/MagusSharedMtp';
import {LoadingState} from '../../ui/States';
import {EvidenceSelection,evidencePreSelection,type EvidenceLineRange} from '../conversations/EvidenceSelection';
import type {ClusterRun,ManagedRunReader} from '../../../contracts/dto/runs';
import './cluster.css';
type ResultFile={id:string;name:string;size:number;sha256:string};
type Collection={files:ResultFile[];manifest:{transfer_status:string};magus_training?:any;magus_training_error?:string};
type Preview={name:string;text:string;artifact_id?:string;sha256:string;size?:number};
export type ResultAccess=(action:'collect'|'result',name?:string,frame?:number)=>Promise<any>;
export default function ClusterResults({access,run,sourceId,connected=true,workerGeneration=0,readOnly=false,readRun,onError}:{access?:ResultAccess;run:any;sourceId?:string;connected?:boolean;workerGeneration?:number;readOnly?:boolean;readRun?:ManagedRunReader;onError:(e:unknown)=>void}){
 const [evidenceRange,setEvidenceRange]=useState<EvidenceLineRange|null>(null);
 const [busy,setBusy]=useState(false),[freshCollection,setCollection]=useState<Collection|null>(null),[preview,setPreview]=useState<Preview|null>(null),[previewing,setPreviewing]=useState('');
 const [trajectory,setTrajectory]=useState<{name:string;sha256:string}|null>(null);
 const [registered,setRegistered]=useState<ResultFile[]>([]),[listError,setListError]=useState(''),[retry,setRetry]=useState(0);
 const terminal=['succeeded','failed','cancelled'].includes(run.status);
 const scope=JSON.stringify([sourceId,workerGeneration,run.id,run.project_id,run.cluster_id,connected,readOnly]);
 const owner=useRef({scope,sequence:0,collecting:false,previewing:'',mounted:true});
 if(owner.current.scope!==scope)owner.current={scope,sequence:0,collecting:false,previewing:'',mounted:owner.current.mounted};
 const target=owner.current,current=()=>target.mounted&&target===owner.current;
 const [displayScope,setDisplayScope]=useState(scope),showing=displayScope===scope;
 const mayCollect=connected&&!readOnly&&terminal,writable=useRef(mayCollect);writable.current=mayCollect;
 const expectedSourceId=sourceId&&/^[a-f0-9]{64}$/.test(sourceId)?sourceId:undefined;
 const canRead=connected&&!!expectedSourceId&&!!run.project_id&&!!run.cluster_id;
 const selected={kind:'cluster' as const,runId:run.id,projectId:run.project_id,clusterId:run.cluster_id};
 const collectionIds=JSON.stringify(run.collection_ids||[]);
 const identity={run_id:run.id,project_id:run.project_id,cluster_id:run.cluster_id};
 useEffect(()=>{
  setDisplayScope(scope);setBusy(false);setCollection(null);setRegistered([]);setListError('');setPreview(null);setPreviewing('');setEvidenceRange(null);setTrajectory(null);
 },[scope]);
 useEffect(()=>{owner.current.mounted=true;return()=>{owner.current.mounted=false;};},[]);
 useEffect(()=>{
  if(!canRead||!terminal||collectionIds==='[]')return;
  let active=true;
  setListError('');
  type RegisteredFiles=typeof identity & {files:ResultFile[]};
  const request=readRun?readRun<RegisteredFiles>({...selected,operation:'registeredFiles'}):
   api<RegisteredFiles>('POST','/api/cluster/result',{...identity,list:true},undefined,expectedSourceId);
  void request.then(record=>{
   if(!active||!current())return;
   if(record.run_id!==run.id||record.project_id!==run.project_id||record.cluster_id!==run.cluster_id||!Array.isArray(record.files))throw Error(t('作业服务返回的记录与所选作业不一致。'));
   setRegistered(record.files.map(file=>({...file,run_id:run.id,project_id:run.project_id})));
  }).catch(error=>{if(active&&current())setListError(String(error.message||error));});
  return()=>{active=false;};
 },[scope,terminal,collectionIds,retry]);
 async function collect(){
  if(!writable.current||!current()||target.collecting)return;
  target.collecting=true;setBusy(true);
  try{const result=access?await access('collect'):await api<Collection>('POST','/api/cluster/collect',{run_id:run.id},undefined,expectedSourceId);if(current())setCollection(result);}
  catch(error){if(current())onError(error);}
  finally{target.collecting=false;if(current())setBusy(false);}
 }
 async function inspectFile(file:ResultFile){
  if(!connected||!current()||target.previewing===file.name)return;
  const sequence=++target.sequence,latest=()=>current()&&target.sequence===sequence;
  target.previewing=file.name;setPreview(null);setEvidenceRange(null);setPreviewing(file.name);
  try{
   const value=access?await access('result',file.name):readRun?await readRun<Preview>({...selected,operation:'registeredFile',name:file.name}):await api<Preview>('POST','/api/cluster/result',{...identity,name:file.name},undefined,expectedSourceId);
   if(!latest())return;
   if(value.name!==file.name||expectedSourceId&&(value.artifact_id!==file.id||value.sha256!==file.sha256||value.size!==file.size))throw Error(t('作业服务返回的记录与所选作业不一致。'));
   setPreview(value);
  }catch(error){if(latest())onError(error);}
  finally{if(latest()){target.previewing='';setPreviewing('');}}
 }
 const files: any[]=showing?Array.from(new Map([...registered,...(freshCollection?.files||[])].map(file=>[file.id,file])).values()):[];
 const collection:any=showing?(freshCollection?{...freshCollection,files}:files.length?{files}:null):null;
 async function inspect(name:string){const file=files.find(file=>file.name===name);if(file)await inspectFile(file);}
 function open(f:{name:string;sha256:string}){
  if(!connected)return;
  setTrajectory(null);
  if(!readRun&&(/^simulation\/(?:final-generation|out|gen|offspring|Ref\/layerslices)\.traj$/.test(f.name)||f.name==='simulation/slab.vasp')&&files.some((v:{name:string})=>v.name==='simulation/magus-frames.jsonl')){
   target.sequence++;target.previewing='';setPreviewing('');setPreview(null);setEvidenceRange(null);setTrajectory(f);
  }else void inspect(f.name);
 }
 const final=collection?.files.find((f:{name:string})=>['simulation/final-generation.traj','simulation/gen.traj','simulation/out.traj','simulation/offspring.traj','simulation/Ref/layerslices.traj','simulation/slab.vasp'].includes(f.name));
 const frameAction=final?.name==='simulation/out.traj'?'查看计算结构':final?.name==='simulation/gen.traj'?'查看生成结构':final?.name==='simulation/slab.vasp'?'查看合并后的板层':final?.name==='simulation/offspring.traj'?'查看子代结构':final?.name==='simulation/Ref/layerslices.traj'?'查看各层结构':'查看末代结构';
 const symmetryName='simulation/substrate-symmetry.json',symmetryLog='simulation/substrate-native.log';
 const reportAsset=collection?.files.find((f:{name:string})=>f.name===symmetryName);
 const symmetry=run.engine==='private.magus-tool-mine-substrate'&&preview?.name===symmetryName&&preview.sha256===reportAsset?.sha256?collectedSymmetry(preview.text,run.snapshots?.find((v:{name:string})=>v.name==='Ref/layerslices.traj')?.sha256,collection?.files.find((v:{name:string})=>v.name===symmetryLog)?.sha256):null;
 const analysisName='simulation/generation-statistics.json';const analysisAsset=run.engine==='private.magus-tool-analyze'&&collection?.files.find((f:{name:string})=>f.name===analysisName);
 const analysis=analysisAsset&&preview?.name===analysisName&&preview.sha256===analysisAsset.sha256?collectedAnalysis(preview.text,run.snapshots,collection.files):null;
 const selftestName='simulation/selftest-results.json',testAsset=run.engine==='private.magus-test'&&collection?.files.find((f:{name:string})=>f.name===selftestName);
 const selftest=testAsset&&preview?.name===selftestName&&preview.sha256===testAsset.sha256?collectedSelfTest(preview.text,collection.files.find((f:{name:string})=>f.name==='simulation/MagusTestReport.html')?.sha256,run.command?.[3]):null;
 const state=run.bound_invocation?.owner?.restart,receiptName='simulation/magus-receipt.json',restartAsset=state&&collection?.files.find((f:{name:string})=>f.name===receiptName);
 let restart=null;
 if(run.status==='succeeded'&&restartAsset&&preview?.name===receiptName&&preview.sha256===restartAsset.sha256){try{
  const r=JSON.parse(preview.text),v=r.output_validation,p=v?.restart;
  if(r.status==='passed'&&r.native_exit_code===0&&r.function==='search'&&r.argv?.includes('--restart')&&p?.parent_run===state.parent_run&&p.from_generation===state.generation&&p.parent_log_sha256===state.files['log.txt']&&p.checkpoint_files===Object.keys(state.files).length&&Number.isSafeInteger(p.last_generation)&&p.last_generation>=p.from_generation&&v.path===`results/gen${p.last_generation}.traj`&&final?.sha256&&v.artifacts?.['final-generation.traj']?.sha256===final.sha256)restart=p;
 }catch{/* Keep the raw report available if a collected receipt cannot be interpreted. */}}
 const processReport='simulation/generation-workers.json',processAsset=['private.magus-generate-workers','private.magus-generate-workers-pool','private.magus-generate-layer-pool','private.magus-generate-molecular-pool'].includes(run.engine)&&collection?.files.find((f:{name:string})=>f.name===processReport),poolName=run.engine?.endsWith('-pool')?'formula-pool.txt':'formula_pool',pool=processAsset&&collection.files.find((f:{name:string})=>f.name==='simulation/'+poolName);
 const paName='simulation/parallel-search.json',paAsset=run.engine&&isPa(run.engine)&&collection?.files.find((f:{name:string})=>f.name===paName);let pa=null;
 if(paAsset&&final&&preview?.name===paName&&preview.sha256===paAsset.sha256){try{const r=JSON.parse(preview.text);if(r.final_sha256===final.sha256&&r.config_sha256===run.snapshots.find((v:{name:string})=>v.name==='config.yaml')?.sha256)pa=r;}catch{/* Raw report remains available. */}}
 const smfrName='simulation/smfr-results.json',smfrAsset=['private.magus-search-smfr','private.magus-search-smfr-nep'].includes(run.engine)&&collection?.files.find((f:{name:string})=>f.name===smfrName);let smfr=null;
 if(smfrAsset&&final&&preview?.name===receiptName&&preview.sha256===collection.files.find((f:{name:string})=>f.name===receiptName)?.sha256){try{const receipt=JSON.parse(preview.text),v=receipt.output_validation,r=v?.smfr,snap=(name:string)=>run.snapshots.find((f:{name:string})=>f.name===name)?.sha256;if(receipt.status==='passed'&&receipt.native_exit_code===0&&receipt.argv?.includes('--use-smfr')&&r?.mode==='bulk-smfr'&&v.artifacts?.['final-generation.traj']?.sha256===final.sha256&&v.artifacts?.['smfr-results.json']?.sha256===smfrAsset.sha256&&r.config_sha256===snap('config.yaml')&&r.formula_pool_sha256===snap('formula-pool.txt'))smfr=r;}catch{/* The original collected report remains readable. */}}
 const moleculeAsset=run.engine==='private.magus-generate-molecular-pool'&&collection?.files.find((a:{name:string;run_id:string;project_id:string})=>a.name===receiptName&&a.run_id===run.id&&a.project_id===run.project_id);
 const geometry=moleculeAsset&&preview?.name===receiptName&&preview.sha256===moleculeAsset.sha256?collectedMolecularGeometry(run,collection.files,preview.text):null;
 const layerAsset=run.engine==='private.magus-generate-layer-pool'&&collection?.files.find((a:{name:string;run_id:string;project_id:string})=>a.name===receiptName&&a.run_id===run.id&&a.project_id===run.project_id);
 const layer=layerAsset&&preview?.name===receiptName&&preview.sha256===layerAsset.sha256?collectedLayer(run,collection.files,preview.text):null;
 const binaryAsset=run.engine==='private.magus-search-binary-emt'&&collection?.files.find((a:{name:string;run_id:string;project_id:string})=>a.name===receiptName&&a.run_id===run.id&&a.project_id===run.project_id);
 const binary=binaryAsset&&preview?.name===receiptName&&preview.sha256===binaryAsset.sha256?collectedBinaryHull(run,collection.files,preview.text):null;
 const aniAsset=run.engine==='private.magus-calculate-ani'&&collection?.files.find((f:{name:string;run_id:string;project_id:string})=>f.name===receiptName&&f.run_id===run.id&&f.project_id===run.project_id);
 const ani=aniAsset&&preview?.name===receiptName&&preview.sha256===aniAsset.sha256?collectedAni(run,collection.files,preview.text):null;
 const xtAsset=run.engine==='private.magus-calculate-xtb'&&collection?.files.find((a:{name:string;run_id:string;project_id:string})=>a.name===receiptName&&a.run_id===run.id&&a.project_id===run.project_id);
 const molecular=xtAsset&&preview?.name===receiptName&&preview.sha256===xtAsset.sha256?collectedXtb(run,collection.files,preview.text):null;
 const tbSearch=run.engine==='private.magus-search-tblite';
 const tbAsset=(tbSearch||run.engine==='private.magus-calculate-tblite')&&collection?.files.find((f:{name:string})=>f.name===receiptName);
 const tbReady=tbAsset&&preview?.name===receiptName&&preview.sha256===tbAsset.sha256;
 const tblite=tbReady&&!tbSearch?collectedTblite(run,collection.files,preview.text):null;
 const tbGenerations=tbReady&&tbSearch?collectedTblite(run,collection.files,preview.text,true):null;
 const qeRelax=run.engine==='private.magus-calculate-qe-relax',qeMode=qeRelax?'relax':'scf',qeName=`simulation/qe-${qeMode}.json`,qeAsset=(qeRelax||run.engine==='private.magus-calculate-qe')&&collection?.files.find((f:{name:string})=>f.name===qeName);let qe=null;
 if(qeAsset&&preview?.name===qeName&&preview.sha256===qeAsset.sha256){try{const r=JSON.parse(preview.text),snap=(n:string)=>run.snapshots.find((f:{name:string})=>f.name===n)?.sha256,version=run.bound_invocation?.version,pw=run.cluster?.environment?.executables?.pw;if(r.mode==='qe-'+qeMode&&pw&&version?.resolved_files?.[pw]===r.program&&version?.files?.[pw]===r.program_sha256&&r.trajectory_sha256===collection.files.find((f:{name:string})=>f.name==='simulation/out.traj')?.sha256&&r.input_trajectory_sha256===snap('structures.traj')&&r.template_sha256===snap(`inputFold/${r.stage}/pw.${qeMode}`)&&r.potentials?.length&&r.potentials.every((p:{name:string;sha256:string})=>snap(`inputFold/${r.stage}/${p.name}`)===p.sha256))qe=r;}catch{/* Keep original files accessible. */}}
 const searchName='simulation/qe-search.json',searchAsset=run.engine==='private.magus-search-qe'&&collection?.files.find((f:{name:string})=>f.name===searchName);let qeSearch=null;
 if(searchAsset&&final&&preview?.name===searchName&&preview.sha256===searchAsset.sha256){try{const r=JSON.parse(preview.text),snap=(n:string)=>run.snapshots.find((f:{name:string})=>f.name===n)?.sha256,v=run.bound_invocation?.version,pw=v?.magus_qe;if(r.mode==='qe-search'&&pw?.path===r.program&&pw.sha256===r.program_sha256&&r.final_sha256===final.sha256&&r.config_sha256===snap('config.yaml')&&r.template_sha256===snap(`inputFold/${r.stage}/pw.relax`)&&r.potentials?.length&&r.potentials.every((p:{name:string;sha256:string})=>snap(`inputFold/${r.stage}/${p.name}`)===p.sha256))qeSearch=r;}catch{/* Keep raw results accessible. */}}
 const ionicTraining=run.engine==='private.magus-search-qe-relax-train-nep';
 const jointName='simulation/qe-training.json',jointAsset=(ionicTraining||run.engine==='private.magus-search-qe-train-nep')&&collection?.magus_training&&collection.files.find((f:{name:string})=>f.name===jointName);let qeTraining=null;
 if(jointAsset&&preview?.name===jointName&&preview.sha256===jointAsset.sha256){try{const r=JSON.parse(preview.text),s=collection.magus_training,v=run.bound_invocation?.version;const matches=ionicTraining?r.reference_correction==='DFTRelax'&&['scf','relax'].every(m=>r.template_hashes?.[m]&&r.template_hashes[m]===run.snapshots.find((f:{name:string})=>f.name==='inputFold/QE/pw.'+m)?.sha256):!r.reference_correction;if(matches&&r.mode==='qe-training'&&r.program_sha256===v?.magus_qe?.sha256&&r.trainer_sha256===s.trainer_sha256&&r.model_sha256===s.model_sha256&&r.seed_sha256===s.initial_dataset?.sha256&&r.rounds?.length===s.rounds&&r.rounds.at(-1)?.dataset_frames===s.labeled_frames)qeTraining=r;}catch{/* Downloaded originals remain available. */}}
 const stageName='simulation/calculator-stages.json',stageAsset=['private.magus-calculate-stages','private.magus-search-stages','private.magus-search-stages-pool'].includes(run.engine)&&run.snapshots?.some((s:{name:string})=>s.name.endsWith('/quip.yaml'))&&collection?.files.find((f:{name:string;run_id:string;project_id:string})=>f.name===stageName&&f.run_id===run.id&&f.project_id===run.project_id);
 const stagePotentials=stageAsset&&preview?.name===stageName&&preview.sha256===stageAsset.sha256?collectedPotentials(preview.text,run,collection.files):null;
 const operatorName='simulation/stage-operators.json';
 const operatorAsset=['private.magus-search-stages','private.magus-search-stages-pool'].includes(run.engine)&&collection?.files.find((f:{name:string;project_id:string;run_id:string})=>f.name===operatorName&&f.run_id===run.id&&f.project_id===run.project_id);
 const operators=operatorAsset&&preview?.name===operatorName&&preview.sha256===operatorAsset.sha256?collectedOperators(preview.text,run,collection.files):null;
 const compositionName='simulation/stage-composition.json';
 const compositionAsset=run.engine==='private.magus-search-stages-pool'&&collection?.files.find((f:{name:string;project_id:string;run_id:string})=>f.name===compositionName&&f.run_id===run.id&&f.project_id===run.project_id);
 const composition=compositionAsset&&preview?.name===compositionName&&preview.sha256===compositionAsset.sha256?collectedComposition(preview.text,run,collection.files):null;
 const externalName='simulation/'+externalReport;
 const externalAsset=run.engine?.startsWith('private.magus-calculate-external-')&&collection?.files.find((f:{name:string;project_id:string;run_id:string})=>f.name===externalName&&f.run_id===run.id&&f.project_id===run.project_id);
 const externalBatch=externalAsset&&preview?.name===externalName&&preview.sha256===externalAsset.sha256?collectedExternal(preview.text,run,collection.files):null;
 const phaseName='simulation/phase-summary.json',phaseAsset=run.engine==='private.magus-summary-phase'&&collection?.files.find((f:{name:string;run_id:string;project_id:string})=>f.name===phaseName&&f.run_id===run.id&&f.project_id===run.project_id);
 const phase=phaseAsset&&preview?.name===phaseName&&preview.sha256===phaseAsset.sha256?collectedPhase(preview.text,run,collection.files):null;
 const datasetAsset=run.bound_invocation?.version?.magus_dataset&&collection?.files.find((f:{name:string;run_id:string;project_id:string})=>f.name===datasetReport&&f.run_id===run.id&&f.project_id===run.project_id);
 const dftbAsset=run.bound_invocation?.version?.magus_dftb&&collection?.files.find((f:{name:string;run_id:string;project_id:string})=>f.name===dftbBatch&&f.run_id===run.id&&f.project_id===run.project_id);
 const kimAsset=run.bound_invocation?.version?.magus_kim&&collection?.files.find((f:{name:string;run_id:string;project_id:string})=>f.name===kimBatch&&f.run_id===run.id&&f.project_id===run.project_id);
 const lammpsAsset=run.bound_invocation?.version?.magus_lammps&&collection?.files.find((f:{name:string;run_id:string;project_id:string})=>f.name===lammpsReport&&f.run_id===run.id&&f.project_id===run.project_id);
 const lammps=lammpsAsset?collectedLammps(run,collection.files,preview):null;
 const fixedName=fixedReport(run);
 const mtpName='simulation/mtp-shared.json',mtpAsset=isMtpRecipe(run.engine)&&collection?.files.find((f:{name:string;run_id:string;project_id:string})=>f.name===mtpName&&f.run_id===run.id&&f.project_id===run.project_id);
 const sharedMtp=mtpAsset&&preview?.name===mtpName&&preview.sha256===mtpAsset.sha256?collectedSharedMtp(preview.text,run,collection.files):null;
 const hasFrames=!!final&&collection.files.some((f:{name:string})=>f.name==='simulation/magus-frames.jsonl');
 const fileList=collection&&<div className="cluster-result-list">{collection.files.map((f:any)=><button className="cluster-run-row" key={f.id} disabled={!connected||previewing===f.name} onClick={()=>open(f)}>
  <FileText size={15} aria-hidden="true"/><span><strong>{f.name}</strong><small>{f.size.toLocaleString()} B · SHA256 {f.sha256}</small></span>
 </button>)}</div>;
 return <section className="card cluster-results" data-testid="cluster-results">
  <div className="cluster-result-heading">
   <h3>{t('结果回收与资产')}</h3>
   <Button variant={mayCollect?'primary':'secondary'} data-testid="collect-cluster-results" disabled={!mayCollect||busy} disabledReason={readOnly?t('回收会登记资产，请先恢复原服务的操作权限。'):undefined} onClick={()=>void collect()}><Download size={16}/>{t(busy?'回收中…':'回收结果')}</Button>
  </div>
  <p>{t('按当前作业目录回收产物，校验 SHA256 后登记本机资产。重复回收不会重复提交计算。')}</p>
  <LoadingState busy={busy} label={t('正在回收并校验结果…')}/>
  <LoadingState busy={!!previewing} label={t('正在读取结果预览…')} phase={previewing}/>
  {showing&&listError&&<Notice severity="warning" action={<Button onClick={()=>setRetry(value=>value+1)}>{t('重试')}</Button>}>{t('未能读取已登记的结果文件。')} {listError}</Notice>}
  {showing&&collection&&<>
   <Notice compact data-testid="collection-status">{t(freshCollection?'回收完成':'已登记的结果文件')} · {collection.files.length} {t('个文件')}{freshCollection&&' · '+freshCollection.manifest.transfer_status}</Notice>
   {collection.magus_training_error&&<Notice compact severity="error">{magusText('result.trainingError')} · {collection.magus_training_error}</Notice>}
   {collection.magus_training&&<section className="magus-trained-model" data-testid="magus-queue-trained-model"><h4>{magusText('copy.3f447e12ec0a')}</h4><p>{magusText('copy.6bcdd2343a5b')} · {collection.magus_training.rounds}　{magusText('copy.2c277e7d52a0')} · {collection.magus_training.labeled_frames}</p><p>{collection.magus_training.model}<br/>SHA-256 · <code>{collection.magus_training.model_sha256}</code></p>
    <p>{magusText('copy.350d403a1f62')} · <code>{collection.magus_training.path}</code></p>
    {!!collection.magus_training.timeline?.length&&<Disclosure data-testid="magus-training-timeline" summary={<> {magusText('copy.cdfcf2ed62f7')}</>}><small>{magusText('copy.a5a1bef326d9')}</small><ul>{collection.magus_training.timeline.map((r:{iteration:number;stage:string;number:number;added_frames:number;total_frames:number;model_sha256:string})=><li key={r.iteration}>{r.stage==='mlpool'?`mlpool${r.number}`:`gen${r.number}`} · +{r.added_frames} / {r.total_frames} · <code>{r.model_sha256}</code></li>)}</ul></Disclosure>}
     <Disclosure summary={<> {magusText('copy.5f74b3c9c1d9')}</>}><p>CUDA_VISIBLE_DEVICES · {collection.magus_training.scheduler_gpu}<br/>GPUMD nep · SHA-256 · <code>{collection.magus_training.trainer_sha256}</code></p></Disclosure>
    <button className="button" disabled={!connected} onClick={()=>void inspect('simulation/'+collection.magus_training.model)}>{magusText('copy.cede741fa9d0')}</button></section>}
   {datasetAsset&&<><button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(datasetReport)}>{t(run.engine.startsWith('private.magus-dataset-dp-otf')?'DeePMD 数据导出':'训练数据划分')}</button><CollectedDataset run={run} files={collection.files} preview={preview}/></>}
    {dftbAsset&&<><button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(dftbBatch)}>DFTB+ · SCC</button><CollectedDftb run={run} files={collection.files} preview={preview}/></>}
    {kimAsset&&<><button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(kimBatch)}>OpenKIM · {t(run.engine==='private.magus-search-kim'?'结构搜索':'固定势计算')}</button><CollectedKim run={run} files={collection.files} preview={preview}/></>}
    {lammpsAsset&&<button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(lammpsReport)}>LAMMPS · {magusText('method.fixedSinglePoint')}</button>}{lammps&&<LammpsResults report={lammps}/>}
    {phaseAsset&&<button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(phaseName)}>{magusText('copy.69026bfc4e43')}</button>}{phase&&<TernaryResults report={phase}/>}
    {stageAsset&&<button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(stageName)}>{magusText('copy.e0d0190fcbcb')}</button>}{stagePotentials&&<StagePotentials rows={stagePotentials}/>}
    {operatorAsset&&<button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(operatorName)}>{magusText('copy.10450b197ef0')}</button>}{operators&&<SearchOperatorResults report={operators}/>}
    {compositionAsset&&<button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(compositionName)}>{magusText('copy.34f80aa0d6a7')}</button>}{composition&&<CompositionResults report={composition}/>}
   {externalAsset&&<button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(externalName)}>{run.engine.slice('private.magus-calculate-external-'.length)} · {magusText('copy.d24203e72454')}</button>}{externalBatch&&<ExternalResults report={externalBatch}/>}
    {fixedName&&collection.files.some((f:{name:string})=>f.name===fixedName)&&<><button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(fixedName)}>{run.bound_invocation.version.magus_fixed_model.calculator} · {magusText('copy.bed82867c1a0')}</button><CollectedFixedModel run={run} files={collection.files} preview={preview}/></>}
    {mtpAsset&&<button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(mtpName)}>MTP · share-trainset</button>}{sharedMtp&&<SharedMtpResults report={sharedMtp}/>}
    {moleculeAsset&&<button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(receiptName)}>{magusText('copy.3d52258f83d0')}</button>}{geometry&&<MolecularGeometry report={geometry}/>}
   {layerAsset&&<button className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(receiptName)}>{magusText('copy.2264b2aecedb')}</button>}{layer&&<LayerGeometry report={layer}/>}
   {binaryAsset&&<button className="button" type="button" disabled={!connected||!!previewing} onClick={()=>void inspect(receiptName)}>{magusText('copy.e05ecf945340')}</button>}{binary&&<BinaryHullResults report={binary}/>}
   {aniAsset&&<button className="button" type="button" disabled={!connected||!!previewing} onClick={()=>void inspect(receiptName)}>{magusText('copy.007f7f4e8e21')}</button>}{ani&&<AniResults report={ani}/>}
   {xtAsset&&<button className="button" type="button" disabled={!connected||!!previewing} onClick={()=>void inspect(receiptName)}>{magusText('copy.d7ee136683b4')}</button>}{molecular&&<XtbResults report={molecular}/>}
   {tbAsset&&<button className="button" type="button" disabled={!connected||!!previewing} onClick={()=>void inspect(receiptName)}>{t(tbSearch?'查看 TBLite 搜索候选':'查看紧束缚计算结果')}</button>}{tblite&&<TbliteResults report={tblite}/>}{tbGenerations&&<TbliteSearchResults report={tbGenerations}/>}
    {jointAsset&&<button className="button" type="button" disabled={!connected||!!previewing} onClick={()=>void inspect(jointName)}>{magusText('copy.d77f34ead70a')}</button>}{qeTraining&&<QeTrainingResults report={qeTraining}/>}
    {searchAsset&&<button className="button" type="button" disabled={!connected||!!previewing} onClick={()=>void inspect(searchName)}>{magusText('copy.644d5915a589')}</button>}{qeSearch&&<QeSearchResults report={qeSearch}/>}
    {qeAsset&&<button className="button" type="button" disabled={!connected||!!previewing} onClick={()=>void inspect(qeName)}>{t(qeRelax?'查看离子弛豫结果':'查看电子自洽结果')}</button>}{qe&&<QeScfResults report={qe}/>}
    {smfrAsset&&<button className="button" type="button" disabled={!connected||!!previewing} onClick={()=>void inspect(receiptName)}>{magusText('copy.721774402172')}</button>}{smfr&&<SmfrResults report={smfr}/>}
    {paAsset&&<button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(paName)}>{magusText('copy.a977d35d66ee')}</button>}{pa&&<ParallelSearchResults report={pa}/>}
    {processAsset&&<button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(processReport)}>{magusText('copy.02a00a90e51b')}</button>}
   {processAsset&&pool&&final&&preview?.name===processReport&&preview.sha256===processAsset.sha256&&<GenerationRecord runId={run.id} text={preview.text} trajectory={final.sha256} pool={pool.sha256} expected={{number:6,workers:2,...run.parameters}}/>}
   {restartAsset&&<button type="button" className="button" disabled={!connected||!!previewing} onClick={()=>void inspect(receiptName)}>{magusText('copy.7b54c8b61bee')}</button>}
   {restart&&<section data-testid="magus-queue-restart-result"><h4>{magusText('copy.e1d2a067abc3')}</h4><p>{magusText('restart.generation')}：{restart.from_generation} · {magusText('copy.26d0c7232aa1')}：{restart.last_generation}</p><small>{magusText('restart.parent')} · {restart.parent_run}</small></section>}
   {reportAsset&&run.engine==='private.magus-tool-mine-substrate'&&<button type="button" className="button primary" disabled={!connected||!!previewing} onClick={()=>void inspect(symmetryName)}>{magusText('copy.ad733b7c3334')}</button>}
   {testAsset&&<button type="button" className="button primary" disabled={!connected||!!previewing} onClick={()=>void inspect(selftestName)}>{magusText('copy.da7026fd1520')}</button>}
   {selftest&&<SelfTestResults report={selftest}/>}
   {analysisAsset&&<button type="button" className="button primary" disabled={!connected||!!previewing} onClick={()=>void inspect(analysisName)}>{magusText('copy.629d7a6361e1')}</button>}
   {analysis&&<GenerationStatistics key={run.id} report={analysis} readPlot={connected?()=>access?access('result','simulation/generation-statistics.svg'):readRun?readRun({...selected,operation:'registeredFile',name:'simulation/generation-statistics.svg'}):api('POST','/api/cluster/result',{...identity,name:'simulation/generation-statistics.svg'},undefined,expectedSourceId):undefined}/>}
   {symmetry&&<MagusSymmetry report={symmetry}/>}
   {hasFrames?<><button type="button" className="button primary" disabled={!connected} onClick={()=>open(final)}>{t(frameAction)}</button><Disclosure summary={<> {magusText('copy.179756cfd133')}</>}>{fileList}</Disclosure></>:fileList}
  </>}
  {showing&&trajectory&&!readRun&&<MagusFrameViewer key={JSON.stringify([run.id,workerGeneration,trajectory.name,trajectory.sha256])} runId={run.id} read={(name,index)=>access?access('result',name,index):api('POST','/api/cluster/result',{...identity,name,frame:index},undefined,expectedSourceId)} connected={connected} name={trajectory.name} sha256={trajectory.sha256}/>}
  {showing&&preview&&<Disclosure open summary={preview.name}><pre className="console" onMouseUp={e=>setEvidenceRange(evidencePreSelection(e.currentTarget))}>{preview.text||t('二进制或大文件，请核对文件哈希与来源。')}</pre>{preview.text&&!access&&!readRun&&<EvidenceSelection source={{kind:'artifact',runId:run.id,name:preview.name,target:'cluster'}} text={preview.text} range={evidenceRange}/>}</Disclosure>}
 </section>;
}
