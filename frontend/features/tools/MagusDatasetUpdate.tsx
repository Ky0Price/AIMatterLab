import type {MagusDatasetUpdate} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

export const datasetReport='simulation/dataset-update.json';
const parts=['train','valid','test'] as const;
const method={mace:'MACECalculator.updatedataset',mattersim:'MSIMCalculator.updatedataset','dp-otf':'OTFDPCalculator.updatedataset'};
const nonnegative=(n:number)=>Number.isSafeInteger(n)&&n>=0;
const sha=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export function DatasetResults({report:q}:{report:MagusDatasetUpdate}){
 if(q?.plugin==='dp-otf'){
  const c=q.counts,types=q.controls?.type_map,systems=Object.entries(q.systems||{});
  if(q.method!==method[q.plugin]||q.model_fits!==0||q.reference_calculations!==0||q.controls?.stress_unit!=='eV/A^3'||!Array.isArray(types)||!types.length||types.length>118||new Set(types).size!==types.length||!types.every(s=>/^[A-Z][a-z]?$/.test(s))||!q.composition_frames||!sha(q.composition_sources_sha256)||!c||![c.previous,c.new,c.total,c.systems].every(nonnegative)||!!c.previous!==q.previous||c.previous!==q.previous_frames||c.new!==q.new_frames||!c.new||c.total!==c.previous+c.new||c.total>1000||c.systems!==systems.length||systems.length>128||!systems.every(([_,g])=>g&&Array.isArray(g.counts)&&g.counts.length===types.length&&g.counts.every(nonnegative)&&g.atoms===g.counts.reduce((n,x)=>n+x,0)&&g.atoms>0&&g.atoms<=256&&nonnegative(g.frames)&&g.frames>0&&g.sets&&Object.values(g.sets).every(n=>nonnegative(n)&&n>0)&&g.frames===Object.values(g.sets).reduce((n,x)=>n+x,0)&&q.composition_frames[g.counts.join(',')]===g.frames)||systems.reduce((n,[_,g])=>n+g.frames,0)!==c.total)return null;
  return <section data-testid="deepmd-dataset"><h4>dp-otf · {t('DeePMD 数据导出')}</h4><p>type_map · {types.map((s,i)=>`${i} = ${s}`).join(' / ')}<br/>{t('原有 / 新增 / 总帧数')} · {c.previous} / {c.new} / {c.total} · virial = −Vσ (eV)</p><table><caption>{t('组成系统 / 原子数 / 帧数')}</caption><tbody>{systems.map(([name,g])=><tr key={name}><th scope="row">{name}</th><td>{g.atoms}</td><td>{g.frames}</td></tr>)}</tbody></table><p>{t('逐帧来源见数据集索引，帧号从 0 开始。')} <code>dataset-frames.json</code></p></section>;
 }
 if(!q||method[q.plugin]!==q.method||q.model_fits!==0||q.reference_calculations!==0||q.controls?.stress_unit!=='eV/A^3'||!['all','new','mix'].includes(q.controls.train_mode)||!Array.isArray(q.controls.split_ratios)||q.controls.split_ratios.length!==3||!q.controls.split_ratios.every(Number.isFinite)||!parts.every(k=>{const r=q.counts?.[k];return r&&[r.new,r.previous,r.cumulative,r.effective,r.repeated_source_rows].every(nonnegative)&&r.cumulative===r.new+r.previous&&r.repeated_source_rows<=r.effective;})||parts.reduce((n,k)=>n+q.counts[k].new,0)!==q.new_frames)return null;
 return <section data-testid="dataset-splits"><h4>{q.plugin==='mace'?'MACE':'MatterSim'} · {t('训练数据划分')}</h4><p>{q.method} · {q.controls.train_mode} · {q.controls.split_ratios.join(':')} · seed {q.controls.seed}{q.controls.train_mode==='mix'&&<> · mix_ratio {q.controls.mix_ratio}</>}</p><table><caption>{t('划分 / 原有 / 新增 / 累计 / 本次使用 / 重复行')}</caption><tbody>{parts.map(k=>{const r=q.counts[k];return <tr key={k}><th scope="row">{k}</th>{[r.previous,r.new,r.cumulative,r.effective,r.repeated_source_rows].map((n,i)=><td key={i}>{n}</td>)}</tr>;})}</tbody></table><p>{t('逐帧来源见数据集索引，帧号从 0 开始。')} <code>dataset-frames.json</code></p></section>;
}

type Run={engine:string;status:string;id:string;project_id:string;resources:{gpus:number};command?:string[];snapshots:{name:string;sha256:string}[];bound_invocation?:{owner?:{kind:string;activation_id?:string};version?:{activation_id?:string;tool_executable?:string;magus_dataset?:Record<string,string>}}};
export function CollectedDataset({run,files,preview}:{run:Run;files:{name:string;run_id:string;project_id:string;sha256:string}[];preview:{name:string;sha256:string;text?:string}|null}){
 const owned=(n:string)=>files.find(f=>f.name==='simulation/'+n&&f.project_id===run.project_id&&f.run_id===run.id)?.sha256;
 const b=run.bound_invocation,v=b?.version,rt=v?.magus_dataset;
 if(!rt||!preview?.text||!sha(preview.sha256)||preview.name!==datasetReport||preview.sha256!==owned('dataset-update.json')||!sha(owned('magus-receipt.json'))||run.status!=='succeeded'||run.resources.gpus!==0||b?.owner?.kind!=='magus-job'||!b.owner.activation_id||b.owner.activation_id!==v?.activation_id)return null;
 try{const q:MagusDatasetUpdate=JSON.parse(preview.text);if(!Object.hasOwn(method,q.plugin)||typeof q.previous!=='boolean'||run.engine!=='private.magus-dataset-'+q.plugin+(q.previous?'-append':'')||!v?.tool_executable?.endsWith('/magus_dataset_driver.py')||JSON.stringify(run.command?.slice(1))!==JSON.stringify([v.tool_executable,'queue',q.plugin,q.previous?'append':'fresh']))return null;
 const dp=q.plugin==='dp-otf';const names=['labels.traj','dataset.yaml',...(q.previous?(dp?['previous/data.traj']:parts.map(k=>'previous/all_'+k+'.xyz')):[])];const out=['dataset-frames.json',...(dp?['data.traj','deepmd-npy.zip']:['','all_','new_'].flatMap(p=>parts.map(k=>p+k+'.xyz')))];
 if(names.length!==run.snapshots.length||Object.keys(q.inputs).length!==names.length||!names.every(n=>sha(q.inputs[n])&&run.snapshots.some(s=>s.name===n&&s.sha256===q.inputs[n]))||Object.keys(q.outputs).length!==out.length||!out.every(n=>sha(q.outputs[n]?.sha256)&&owned(n)===q.outputs[n].sha256)||Object.keys(rt).length!==Object.keys(q.runtime).length||!Object.entries(rt).every(([k,v])=>q.runtime[k]===v))return null;
 return <DatasetResults report={q}/>;}catch{return null;}
}
