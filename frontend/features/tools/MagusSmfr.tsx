import {t} from '../../ui/i18n';
import type {MagusSmfr} from '../../../contracts/dto/runs';

export function SmfrOption({active,disabled,change,native=false}:{active:boolean;disabled:boolean;change:(on:boolean)=>void;native?:boolean}){
 if(native)return null;
 return <fieldset disabled={disabled} data-testid="magus-smfr-option"><legend>SMFR · search -smfr</legend><label><input type="checkbox" checked={active} onChange={e=>change(e.target.checked)}/>{t('空间群挖掘与片段重组')}</label>{active&&<p>{t('绑定元素组成池，在配置中填写 spg_miner 或 frag_gen。需要支持 pymatgen 的计算环境。')}</p>}</fieldset>;
}
export function SmfrResults({report}:{report:MagusSmfr}){
 const rows=report?.generations;if(report?.mode!=='bulk-smfr'||!Array.isArray(rows)||!rows.length||rows.length>100||rows.some((r,i)=>!r||r.generation!==i+1||![r.random_frames,r.mined_groups,r.pooled_fragments,r.fragment_frames].every(v=>Number.isSafeInteger(v)&&v>=0)||r.fragment_frames>r.random_frames))return null;
 return <section className="magus-smfr-results" data-testid="magus-smfr-results"><h4>SMFR · {t('空间群挖掘与片段重组')}</h4><table><thead><tr>{['代数','获正权重的空间群','代末多原子片段','使用片段的候选 / 随机候选'].map(v=><th key={v}>{t(v)}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.generation}><td>{r.generation}</td><td>{r.mined_groups}</td><td>{r.pooled_fragments}</td><td>{r.fragment_frames} / {r.random_frames}</td></tr>)}</tbody></table></section>;
}
