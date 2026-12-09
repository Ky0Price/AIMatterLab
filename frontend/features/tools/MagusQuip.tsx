import Disclosure from '../../ui/Disclosure';
import type {MagusQuip} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

export default function QuipResults({report:q}:{report:MagusQuip}){
 if(q.mode!=='scf'||!q.frames?.length)return null;
 const style={borderSpacing:'10px 3px',textAlign:'left' as const};
 return <section data-testid="quip-results"><h4>QUIP · {q.model_family==='gap-distance-2b'?'GAP distance_2b':'Stillinger–Weber'}</h4>{q.model_family==='gap-distance-2b'&&<p data-testid="radial-gap-kernel">{t('已拟合的稀疏距离点')} · {q.sparse_count} ({q.sparse_range_A?.map(v=>v.toFixed(3)).join('–')} Å)　θ = {q.theta_A} Å　{t('截断过渡宽度')} = {q.transition_width_A} Å</p>}<p>{q.label} · quippy-ase {q.runtime.quippy_ase} · r<sub>c,max</sub> = {q.cutoff_A} Å · P = {q.pressure_GPa} GPa</p><p>{t('势表声明的元素')} · {q.declared_elements.join(' / ')}　{t('本批结构的元素')} · {q.active_elements.join(' / ')}</p><table style={style}><thead><tr>{['帧','化学式','E (eV)','H (eV/atom)','Fmax (eV/Å)'].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.formula}</td><td>{f.energy_eV.toFixed(8)}</td><td>{f.enthalpy_eV_atom.toFixed(8)}</td><td>{f.max_force_eV_A.toFixed(7)}</td></tr>)}</tbody></table>
 <Disclosure summary={<> {t('逐原子势能分解')}</>}><p>{t('按输入原子顺序列出 QUIP 的位点势能（eV），其和为总势能。')}</p><table style={style}><thead><tr>{['帧','输入原子编号','元素','E (eV)'].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{q.frames.flatMap(f=>f.site_eV.map((e,i)=><tr key={`${f.frame}-${i}`}><td>{f.frame+1}</td><td>{i+1}</td><td>{f.symbols[i]}</td><td>{e.toFixed(8)}</td></tr>))}</tbody></table></Disclosure>
 <Disclosure summary={<> {t('应力分量')} (eV/Å³)</>}><table style={style}><thead><tr>{['帧','xx','yy','zz','yz','xz','xy'].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td>{f.stress_eV_A3.map((s,i)=><td key={i}>{s.toFixed(7)}</td>)}</tr>)}</tbody></table></Disclosure><p>{q.model_family==='gap-distance-2b'?'GAP':'SW'} XML · SHA-256 · <code>{q.model_sha256}</code><br/>QUIP · SHA-256 · <code>{q.runtime.implementation_sha256}</code></p></section>;
}
