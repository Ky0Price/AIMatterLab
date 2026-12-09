import Notice from '../../ui/Notice';
import Button from '../../ui/Button';
import {EmptyState,ErrorState,LoadingState} from '../../ui/States';
import {useToast} from '../../ui/Toast';
import {useEffect,useState} from 'react';
import {api} from '../../api/worker';
import {invoke} from '../../api/studio';
import {t} from '../../ui/i18n';
import {useAssetRequest} from '../assets/useAssetRequest';
import type {ClusterFilePreview,ClusterDownloadReceipt} from '../../../contracts/dto/assets';
import './cluster.css';

type Selection={relative:string;rootIndex:number;load:boolean;sequence:number};
type Loaded={relative:string;rootIndex:number;projectId?:string;clusterId:string;entries:NonNullable<ClusterFilePreview['entries']>;text:string;file:boolean;sha256?:string;exists:boolean;previewBytes:number;size?:number;truncated:boolean};
export default function ClusterFiles({conversationId,onOpenConversation,profileVersion,projectId,clusterId,scope,roots,enabled}:{conversationId?:string;onOpenConversation?:()=>void;profileVersion?:number;projectId?:string;clusterId?:string;scope:string;roots:string[];enabled:boolean}){
 const toast=useToast();
 const [selection,setSelection]=useState<Selection>({relative:'',rootIndex:0,load:false,sequence:0});
 const identity=JSON.stringify([scope,conversationId,profileVersion,projectId,clusterId,roots,enabled,selection.rootIndex,selection.relative,selection.sequence]);
 const browse=useAssetRequest<Loaded>(identity),download=useAssetRequest<ClusterDownloadReceipt|null>(identity);
 const result=browse.value,busy=browse.pending||download.pending,available=enabled&&!!(projectId||conversationId&&profileVersion)&&!!clusterId&&selection.rootIndex<roots.length;
 function choose(relative:string,rootIndex=selection.rootIndex,load=false){setSelection(old=>({relative,rootIndex,load,sequence:old.sequence+1}));}
 useEffect(()=>{
  if(!selection.load||!available)return;
  const target={cluster_id:clusterId!,relative:selection.relative,root_index:selection.rootIndex};
  void browse.execute(async()=>{
   const data:ClusterFilePreview=!projectId&&conversationId
    ?await invoke('conversation.clusterFiles.browse',{...target,conversationId,profile_version:profileVersion!})
    :await api('POST','/api/cluster/browse',{...target,project_id:projectId});
   const file=typeof data.base64==='string';
   if(file&&!/^[a-f0-9]{64}$/.test(data.sha256||''))throw Error(t('文件预览缺少校验信息，请重新读取。'));
   const bytes=file?Uint8Array.from(atob(data.base64!),c=>c.charCodeAt(0)):new Uint8Array();
   const size=Number.isSafeInteger(data.size)&&data.size!>=0?data.size:undefined;
   return {relative:target.relative,rootIndex:target.root_index,projectId,clusterId:target.cluster_id,entries:data.entries||[],text:file?new TextDecoder().decode(bytes):'',file,sha256:data.sha256,exists:!!data.exists,previewBytes:bytes.length,size,truncated:data.truncated===true||size!==undefined&&bytes.length<size};
  });
 },[selection]);
 async function save(){
  if(!available||busy||!result?.file||!result.sha256)return;
  const target={cluster_id:result.clusterId,relative:result.relative,root_index:result.rootIndex,expected_sha256:result.sha256};
  await download.execute(()=>!result.projectId&&conversationId
   ?invoke<ClusterDownloadReceipt|null>('conversation.clusterFiles.download',{...target,conversationId,profile_version:profileVersion!})
   :invoke<ClusterDownloadReceipt|null>('cluster.download',{...target,project_id:result.projectId}),receipt=>{
    if(receipt)toast.show({message:t('文件已下载并通过 SHA256 核对')});
   });
 }
 const browseButton=<Button disabled={!available||busy} onClick={()=>choose(selection.relative,selection.rootIndex,true)}>{t(browse.pending?'正在读取文件…':'浏览 / 预览')}</Button>;
 return <section className="card cluster-files" data-testid="cluster-files"><div className="form-row"><label>{t('已授权读取根目录')}<select aria-label={t('已授权读取根目录')} value={selection.rootIndex} onChange={event=>choose('',Number(event.target.value))}>{roots.map((root,index)=><option key={index} value={index}>{root}</option>)}</select></label><label>{t('相对路径')}<input value={selection.relative} onChange={event=>choose(event.target.value)}/></label></div>
  {enabled&&!conversationId&&!projectId&&onOpenConversation&&<Button onClick={onOpenConversation}>{t('打开会话')}</Button>}
  {!enabled&&<Notice compact >{t('请连接作业服务并保存当前连接后浏览文件。')}</Notice>}
  {(!browse.error||selection.relative)&&<div className="button-row">{!browse.error&&browseButton}{selection.relative&&<Button disabled={!available||busy} onClick={()=>choose(selection.relative.split('/').filter(Boolean).slice(0,-1).join('/'),selection.rootIndex,true)}>{t('上一级目录')}</Button>}</div>}
  <LoadingState busy={busy} label={t(download.pending?'正在准备下载…':'正在读取文件…')}/>
  {browse.error&&<ErrorState title={browse.error} action={browseButton}/>}
  {download.error&&<Notice compact severity="error">{download.error}</Notice>}
  {(browse.stale||download.stale)&&<Notice compact  data-testid="cluster-files-stale">{t(download.stalePending?'文件来源已变化，旧状态已隐藏；已发送的下载仍可能完成，请核对所选保存位置。':download.staleSettled?'先前下载请求已结束，结果未用于当前文件，请核对所选保存位置。':'文件路径或连接已变化，旧预览已隐藏，请重新浏览。')}</Notice>}
  {result?.entries.map(file=><button data-control="row" className="cluster-run-row" key={file.name} disabled={!available||busy} onClick={()=>choose([result.relative,file.name].filter(Boolean).join('/'),result.rootIndex,true)}><span>{file.name}</span><small>{file.directory?'directory':file.size+' B'}</small></button>)}
  {result&&!result.exists&&<EmptyState title="目录尚不存在" body={<code>{roots[result.rootIndex]}{result.relative&&' / '+result.relative}</code>}/>}
  {result?.file&&<div className="cluster-file-preview">
   <div className="cluster-file-header">
    <div className="cluster-file-heading">
     <code>{roots[result.rootIndex]} / {result.relative}</code>
     <span role="status" data-testid="cluster-file-preview-size">{t(result.truncated?'部分预览：仅显示文件前部。下载可获取完整文件。':'文件预览')} · {result.previewBytes}{result.size!==undefined?' / '+result.size:''} B</span>
    </div>
    <Button  disabled={!available||busy} onClick={()=>void save()}>{t(download.pending?'正在准备下载…':'下载文件')}</Button>
   </div>
   <pre className="report">{result.text}</pre>
  </div>}
 </section>;
}
