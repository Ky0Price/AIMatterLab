import Disclosure from '../../ui/Disclosure';
import {useState} from 'react';
import type {MagusFitness,MagusFitnessCounts,MagusSearchOperators,MagusXrdSample} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

const keys={Enthalpy:'enthalpy',Ehull:'ehull',XRD:'XRD'} as const;
const choices=Object.keys(keys) as (keyof typeof keys)[];
const positive=(n:number)=>Number.isFinite(n)&&n>0;
const count=(n:number)=>Number.isSafeInteger(n)&&n>=0;
function peaks(angles:number[],intensities:number[]){return Array.isArray(angles)&&Array.isArray(intensities)&&angles.length>0&&angles.length<=2048&&angles.length===intensities.length&&angles.every(v=>positive(v)&&v<180)&&intensities.every(v=>Number.isFinite(v)&&v>=0)&&intensities.some(positive);}
function numbers(raw:string){return raw.trim()?raw.trim().split(/[,，\s]+/).filter(Boolean).map(Number):[];}

export function FitnessConfig({pool}:{pool:boolean}){
 const [selected,setOrder]=useState<MagusFitness['objectives']>(['Enthalpy','XRD']);
 const allowed=choices.filter(k=>k!=='Ehull'||pool),order=selected.filter(k=>allowed.includes(k));
 const [wave,setWave]=useState('1.5406'),[tol,setTol]=useState('2'),[angles,setAngles]=useState('38.5, 44.7, 65.1'),[heights,setHeights]=useState('100, 47, 22');
 const xrd=order.includes('XRD'),a=numbers(angles),h=numbers(heights),ok=order.length>0&&(!xrd||positive(Number(wave))&&positive(Number(tol))&&peaks(a,h));
 return <Disclosure data-testid="magus-search-fitness-config" summary={<> {t('原生搜索目标')}</>}><p>{t('将下方 YAML 加入项目配置。示例峰表请替换为本次目标数据。')}</p>
 {allowed.map(k=><label key={k}><input type="checkbox" checked={order.includes(k)} onChange={()=>setOrder(order.includes(k)?order.filter(n=>n!==k):[...order,k])}/>{k}</label>)}
 {xrd&&<><label>{t('波长（Å）')}<input value={wave} onChange={e=>setWave(e.target.value)}/></label><label>{t('匹配容差系数')}<input value={tol} onChange={e=>setTol(e.target.value)}/></label><label>{t('峰位 2θ（度）')}<textarea value={angles} onChange={e=>setAngles(e.target.value)}/></label><label>{t('相对峰强')}<textarea value={heights} onChange={e=>setHeights(e.target.value)}/></label></>}
 {ok?<pre>{`Fitness: [${order.join(', ')}]${xrd?`\nwaveLength: ${Number(wave)}\nmatchTol: ${Number(tol)}\ntargetXrd:\n  - [${a.join(', ')}]\n  - [${h.join(', ')}]`:''}`}</pre>:<p>{t('请选择目标；使用 XRD 时须提供波长、正的容差系数和一一对应的峰位、强度。')}</p>}
 </Disclosure>;
}

export function validFitness(spec:MagusFitness|undefined,c:MagusFitnessCounts|undefined,rows:MagusSearchOperators['generations'],sample?:MagusXrdSample){
 if(!spec&&!c)return sample===undefined&&rows.every(g=>g?.fitness_ranges===undefined); // Older runs did not record objective scores.
 if(!spec||!c||!Array.isArray(spec.objectives)||!spec.objectives.length||!spec.objectives.every(k=>choices.includes(k))||new Set(spec.objectives).size!==spec.objectives.length)return false;
 const x=spec.xrd,hasX=spec.objectives.includes('XRD');
 if(hasX?(!x||!positive(x.wavelength_A)||!positive(x.match_tol)||!peaks(x.angles_deg,x.intensities)||!Array.isArray(x.range_deg)||x.range_deg.length!==2||x.range_deg[0]!==Math.max(0,Math.min(...x.angles_deg)-2)||x.range_deg[1]!==Math.min(180,Math.max(...x.angles_deg)+2)):x!==null)return false;
 if(hasX?(!sample||sample.member!=='first-xrd.json'||typeof sample.identity!=='string'||!sample.identity||!(/^[a-f0-9]{64}$/).test(sample.sha256)||!count(sample.peak_count)||!sample.peak_count||!Number.isFinite(sample.loss)||sample.loss<0):sample!==undefined)return false;
 if(![c.population_calls,c.frame_visits,c.diffraction_matches].every(count)||!c.population_calls||c.diffraction_matches!==(hasX?c.frame_visits:0))return false;
 return rows.every(g=>{const r=g?.fitness_ranges;return !!r&&Object.keys(r).length===spec.objectives.length&&spec.objectives.every(n=>{const v=r[keys[n]];return Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)&&v[0]<=v[1]&&(n!=='XRD'||v[1]<=0);});});
}

export function FitnessResults({report:q}:{report:MagusSearchOperators}){
 const s=q.controls.fitness,c=q.fitness_counts;if(!s||!c)return null;
 return <Disclosure data-testid="magus-search-fitness" summary={<> {t('逐代适应度')}</>}>
 <p>{t('种群评分次数')}：{c.population_calls} · {t('参与评分的结构次数（含重复）')}：{c.frame_visits}{s.xrd&&<> · {t('衍射图样匹配次数')}：{c.diffraction_matches}</>}</p>
 {s.xrd&&<p>λ = {s.xrd.wavelength_A} Å · 2θ = {s.xrd.range_deg.join('–')}° · {t('目标峰数')}：{s.xrd.angles_deg.length} · matchTol = {s.xrd.match_tol}</p>}
 {q.xrd_sample&&<p>{t('首次参与匹配的结构')}：{q.xrd_sample.identity} · {t('理论峰数')}：{q.xrd_sample.peak_count} · {t('峰匹配损失')}：{q.xrd_sample.loss.toPrecision(6)} · <code>{q.xrd_sample.member}</code></p>}
 <p>{t('下表为当代去重后保留结构的分数范围。各项目标分别比较，不计算加权总分。')}</p><table><thead><tr><th>{t('代')}</th>{s.objectives.map(k=><th key={k}>{k}{k==='XRD'?'':' (eV/atom)'}</th>)}</tr></thead><tbody>{q.generations.map(g=><tr key={g.generation}><td>{g.generation}</td>{s.objectives.map(k=><td key={k}>{g.fitness_ranges![keys[k]].map(v=>v.toPrecision(6)).join(' … ')}</td>)}</tr>)}</tbody></table>
 {s.xrd&&<small>{t('XRD 分数是峰匹配损失的负值；越接近零，目标峰表匹配得越好。')}</small>}</Disclosure>;
}
