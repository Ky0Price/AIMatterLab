import Button from '../../ui/Button';
import Notice from '../../ui/Notice';
import Disclosure from '../../ui/Disclosure';
import {useEffect,useRef,useState} from 'react';
import {Download,FileText} from 'lucide-react';import {api} from '../../api/worker';import {t} from "../../ui/i18n";
import {LoadingState} from '../../ui/States';
import {EvidenceSelection,evidencePreSelection,type EvidenceLineRange} from '../conversations/EvidenceSelection';
import type {ClusterRun,ManagedRunReader} from '../../../contracts/dto/runs';
import './cluster.css';
type ResultFile={id:string;name:string;size:number;sha256:string};
type Collection={files:ResultFile[];manifest:{transfer_status:string}};
type Preview={name:string;text?:string;artifact_id?:string;sha256?:string;size?:number};
export default function ClusterResults({run,sourceId,connected=true,workerGeneration=0,readOnly=false,readRun,onError}:{run:ClusterRun;sourceId?:string;connected?:boolean;workerGeneration?:number;readOnly?:boolean;readRun?:ManagedRunReader;onError:(e:unknown)=>void}){
 const [evidenceRange,setEvidenceRange]=useState<EvidenceLineRange|null>(null);
 const [busy,setBusy]=useState(false),[collection,setCollection]=useState<Collection|null>(null),[preview,setPreview]=useState<Preview|null>(null),[previewing,setPreviewing]=useState('');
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
  setDisplayScope(scope);setBusy(false);setCollection(null);setRegistered([]);setListError('');setPreview(null);setPreviewing('');setEvidenceRange(null);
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
   setRegistered(record.files);
  }).catch(error=>{if(active&&current())setListError(String(error.message||error));});
  return()=>{active=false;};
 },[scope,terminal,collectionIds,retry]);
 async function collect(){
  if(!writable.current||!current()||target.collecting)return;
  target.collecting=true;setBusy(true);
  try{const result=await api<Collection>('POST','/api/cluster/collect',{run_id:run.id},undefined,expectedSourceId);if(current())setCollection(result);}
  catch(error){if(current())onError(error);}
  finally{target.collecting=false;if(current())setBusy(false);}
 }
 async function inspect(file:ResultFile){
  if(!connected||!current()||target.previewing===file.name)return;
  const sequence=++target.sequence,latest=()=>current()&&target.sequence===sequence;
  target.previewing=file.name;setPreview(null);setEvidenceRange(null);setPreviewing(file.name);
  try{
   const value=readRun?await readRun<Preview>({...selected,operation:'registeredFile',name:file.name}):await api<Preview>('POST','/api/cluster/result',{...identity,name:file.name},undefined,expectedSourceId);
   if(!latest())return;
   if(value.name!==file.name||expectedSourceId&&(value.artifact_id!==file.id||value.sha256!==file.sha256||value.size!==file.size))throw Error(t('作业服务返回的记录与所选作业不一致。'));
   setPreview(value);
  }catch(error){if(latest())onError(error);}
  finally{if(latest()){target.previewing='';setPreviewing('');}}
 }
 const files=showing?Array.from(new Map([...registered,...(collection?.files||[])].map(file=>[file.id,file])).values()):[];
 return <section className="card cluster-results" data-testid="cluster-results">
  <div className="cluster-result-heading">
   <h3>{t('结果回收与资产')}</h3>
   <Button variant={mayCollect?'primary':'secondary'} data-testid="collect-cluster-results" disabled={!mayCollect||busy} disabledReason={readOnly?t('回收会登记资产，请先恢复原服务的操作权限。'):undefined} onClick={()=>void collect()}><Download size={16}/>{t(busy?'回收中…':'回收结果')}</Button>
  </div>
  <p>{t('按当前作业目录回收产物，校验 SHA256 后登记本机资产。重复回收不会重复提交计算。')}</p>
  <LoadingState busy={busy} label={t('正在回收并校验结果…')}/>
  <LoadingState busy={!!previewing} label={t('正在读取结果预览…')} phase={previewing}/>
  {showing&&listError&&<Notice severity="warning" action={<Button onClick={()=>setRetry(value=>value+1)}>{t('重试')}</Button>}>{t('未能读取已登记的结果文件。')} {listError}</Notice>}
  {showing&&(collection||files.length>0)&&<>
   <Notice compact data-testid="collection-status">{t(collection?'回收完成':'已登记的结果文件')} · {files.length} {t('个文件')}{collection&&' · '+collection.manifest.transfer_status}</Notice>
   <div className="cluster-result-list">{files.map(f=><button data-control="row" className="cluster-run-row" key={f.id} disabled={!connected||previewing===f.name} onClick={()=>void inspect(f)}>
    <FileText size={15} aria-hidden="true"/><span><strong>{f.name}</strong><small>{f.size.toLocaleString()} B · SHA256 {f.sha256}</small></span>
   </button>)}</div>
  </>}
  {showing&&preview&&<Disclosure open summary={<>{preview.name}</>}><pre className="console" onMouseUp={e=>setEvidenceRange(evidencePreSelection(e.currentTarget))}>{preview.text||t('二进制或大文件，请核对文件哈希与来源。')}</pre>{preview.text&&(!readRun||!readOnly)&&<EvidenceSelection source={{kind:'artifact',runId:run.id,name:preview.name,target:'cluster'}} text={preview.text} range={evidenceRange}/>}</Disclosure>}
 </section>;
}
