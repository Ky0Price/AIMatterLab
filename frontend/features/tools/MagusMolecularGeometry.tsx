import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusMolecularGeometry} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

export default function MolecularGeometry({report:q}:{report:MagusMolecularGeometry}){
 if(q.mode!=='bulk-molecular-generate'||!q.blocks?.length||!q.frames?.length)return null;
 return <section data-testid="magus-molecular-geometry"><h4>{magusText('copy.7ca675a5041a')}</h4><p>{magusText('copy.bc84f7ca7339')} · {q.blocks.map(b=>b.formula).join(' / ')}　{magusText('copy.b08991312aca')} · {q.requested_groups.join(', ')}</p><p>{magusText('copy.b774bef9aa12')} {magusText('copy.4249c8e935d2')} · {q.pair_tolerance_A} Å</p>
 {q.formula_type==='var'&&<div data-testid="molecular-pool-summary"><h5>{magusText('copy.533a2ec7a3b9')}</h5><p>formula: <code>{JSON.stringify(q.formula_matrix)}</code> · {magusText('copy.466d50fe76f0')} {q.pool_size}</p><p>{magusText('copy.38f80d3a5a77')}：{q.observed_compositions?.map(v=>`(${v.counts.join(', ')}) × ${v.frames}`).join('；')||'—'}</p><small>{magusText('copy.4f87cb393152')}</small></div>}
  <div style={{overflow:'auto',maxHeight:'24rem'}}><table style={{borderSpacing:'12px 4px',textAlign:'left'}}><thead><tr>{[magusText('copy.b9d33622822b'),magusText('copy.543f71de8497'),magusText('copy.fde93fbaeba8'),magusText('copy.3472ebf576ba'),magusText('copy.0dbfb879e97a'),magusText('copy.b69d8595bf06')].map(k=><th key={k}>{t(k)}</th>)}{q.formula_type==='var'&&<th>{magusText('copy.6702d993a683')}</th>}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.formula}</td><td>{f.verified&&f.counts?f.counts.join(', '):`${magusText('copy.c098e854e60b')} (${f.reason})`} / {f.expected_counts?.join(', ')??'—'}</td><td>{f.max_pair_error_A?.toExponential(2)??'—'}</td><td>{f.closest_distinct_block_A?.toFixed(4)??'—'}</td><td>{f.spacegroup?`${f.spacegroup} · ${f.symbol}`:'—'}</td>{q.formula_type==='var'&&<td>{f.unit_counts?f.unit_counts.join(', '):`${magusText('copy.5a7bf671e64a')} (${f.compatible_unit_vectors})`}</td>}</tr>)}</tbody></table></div>
 <Disclosure summary={<> {magusText('copy.e0a2539dbbe8')}</>}><dl>{q.blocks.map(b=><div key={b.name}><dt>{b.name} · {b.formula}</dt><dd><code>{b.sha256}</code></dd></div>)}</dl></Disclosure></section>;
}
