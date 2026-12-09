import Disclosure from '../../ui/Disclosure';
import type {MagusMolecularGeometry} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

export default function MolecularGeometry({report:q}:{report:MagusMolecularGeometry}){
 if(q.mode!=='bulk-molecular-generate'||!q.blocks?.length||!q.frames?.length)return null;
 return <section data-testid="magus-molecular-geometry"><h4>{t('分子晶体几何')}</h4><p>{t('构件顺序')} · {q.blocks.map(b=>b.formula).join(' / ')}　{t('生成用空间群')} · {q.requested_groups.join(', ')}</p><p>{t('按周期近邻识别独立分子，再与输入构件的原子间距比较。')} {t('容差')} · {q.pair_tolerance_A} Å</p>
 {q.formula_type==='var'&&<div data-testid="molecular-pool-summary"><h5>{t('变组成分子晶体')}</h5><p>formula: <code>{JSON.stringify(q.formula_matrix)}</code> · {t('组成池行数')} {q.pool_size}</p><p>{t('已识别的分子数与帧数')}：{q.observed_compositions?.map(v=>`(${v.counts.join(', ')}) × ${v.frames}`).join('；')||'—'}</p><small>{t('公式单元计数由产物和组成池匹配得到，不是抽样日志。')}</small></div>}
  <div style={{overflow:'auto',maxHeight:'24rem'}}><table style={{borderSpacing:'12px 4px',textAlign:'left'}}><thead><tr>{['帧','化学式','识别数 / 预期数','最大内部间距差 (Å)','不同分子最近原子距 (Å)','检测到的空间群'].map(k=><th key={k}>{t(k)}</th>)}{q.formula_type==='var'&&<th>{t('相容的公式单元计数')}</th>}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.formula}</td><td>{f.verified&&f.counts?f.counts.join(', '):`${t('未确认')} (${f.reason})`} / {f.expected_counts?.join(', ')??'—'}</td><td>{f.max_pair_error_A?.toExponential(2)??'—'}</td><td>{f.closest_distinct_block_A?.toFixed(4)??'—'}</td><td>{f.spacegroup?`${f.spacegroup} · ${f.symbol}`:'—'}</td>{q.formula_type==='var'&&<td>{f.unit_counts?f.unit_counts.join(', '):`${t('不唯一')} (${f.compatible_unit_vectors})`}</td>}</tr>)}</tbody></table></div>
 <Disclosure summary={<> {t('输入构件')}</>}><dl>{q.blocks.map(b=><div key={b.name}><dt>{b.name} · {b.formula}</dt><dd><code>{b.sha256}</code></dd></div>)}</dl></Disclosure></section>;
}
