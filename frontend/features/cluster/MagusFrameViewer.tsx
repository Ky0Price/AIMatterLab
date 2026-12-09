import Notice from '../../ui/Notice';
import Disclosure from '../../ui/Disclosure';
import {useEffect,useRef,useState} from 'react';
import {api} from '../../api/worker';
import {t} from '../../ui/i18n';
import {Structure} from '../../ui/widgets';
import type {MagusClusterFrame} from '../../../contracts/dto/assets';

/** Mounted for one collected trajectory; no remote paths or executables come from the renderer. */
export default function MagusFrameViewer({runId,name,sha256,connected,read}:{runId:string;name:string;sha256:string;connected:boolean;read?:(name:string,frame:number)=>Promise<MagusClusterFrame>}){
 const [frame,setFrame]=useState<MagusClusterFrame['structure']|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [models,setModels]=useState<MagusClusterFrame['models']>([]);
 const request=useRef(0);
 async function load(index:number){
  if(!connected)return;
  const sequence=++request.current;setBusy(true);setError('');
  try{
   const value=read?await read(name,index):await api<MagusClusterFrame>('POST','/api/cluster/result',{run_id:runId,name,frame:index});
   if(sequence!==request.current)return;
   if(value.run!==runId||value.name!==name||value.sha256!==sha256||value.structure.frame!==index)throw Error(t('结构帧与所选作业或轨迹不符。'));
   setFrame(value.structure);setModels(value.models||[]);
  }catch(e){if(request.current===sequence)setError(e instanceof Error?e.message:String(e));}
  finally{if(request.current===sequence)setBusy(false);}
 }
 useEffect(()=>{setFrame(null);setBusy(false);setError('');if(connected)void load(0);return()=>{request.current++;};},[runId,name,sha256,connected]);
 return <section className="magus-frame-view" data-testid="magus-frame-viewer"><h4>{t('结构预览')} · {name}</h4>
  {busy&&<Notice compact>{t('正在读取结果预览…')}</Notice>}
  {error&&<Notice compact severity="error">{error}</Notice>}
  {!frame&&error&&<button type="button" className="button" disabled={busy||!connected} onClick={()=>void load(0)}>{t('重试')}</button>}
  {frame&&<><div className="button-row"><button className="button" type="button" disabled={!connected||busy||frame.frame===0} onClick={()=>void load(frame.frame-1)}>{t('上一帧')}</button>
   <strong data-testid="magus-frame-number">{frame.frame+1} / {frame.frames}</strong>
   <button className="button" type="button" disabled={!connected||busy||frame.frame+1>=frame.frames} onClick={()=>void load(frame.frame+1)}>{t('下一帧')}</button></div>
   <dl>{frame.energy_eV!==undefined&&<div><dt>{t('总能量')}</dt><dd>{frame.energy_eV} eV</dd></div>}{frame.max_force_eV_A!==undefined&&<div><dt>{t('最大原子力')}</dt><dd>{frame.max_force_eV_A} eV/Å</dd></div>}</dl>
   {frame.fixed_scaled_axes&&<Disclosure data-testid="magus-slab-constraints" summary={<> {t('原子约束')} · {frame.fixed_scaled_axes.filter(mask=>mask.some(Boolean)).length} / {frame.n_atoms}</>}><p>{t('固定的分数坐标方向（原子编号从 1 开始）')}</p>{frame.fixed_scaled_axes.map((mask,i)=>mask.some(Boolean)?<span key={i}>{i+1}: {['a','b','c'].filter((_,j)=>mask[j]).join('')}　</span>:null)}</Disclosure>}
   {models.length>0&&<Disclosure data-testid="magus-frame-models" summary={<> {t('本次计算使用的势文件')}</>}>{models.map(model=><p key={model.model}>{model.calculator} · {model.model}<br/>SHA-256 · <code>{model.sha256}</code></p>)}</Disclosure>}
   <Structure data={frame} viewKey={JSON.stringify([runId,name,sha256])}/></>}
 </section>;
}
