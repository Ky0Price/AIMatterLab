import Disclosure from '../../ui/Disclosure';
import type {MagusQeSearch} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

export default function QeSearchResults({report:r}:{report:MagusQeSearch}){
 if(r?.mode!=='qe-search'||!Array.isArray(r.generations)||!r.generations.length||!Array.isArray(r.best)||!r.generations.every((g,i)=>g?.generation===i+1&&['candidates','population','good','keep','events'].every(k=>Array.isArray(g[k as keyof typeof g]))&&g.candidates.every(c=>c&&typeof c.id==='string'&&Array.isArray(c.parents)&&(c.status==='not_returned'||(c.status==='converged'&&Number.isFinite(c.energy_eV)&&Number.isFinite(c.enthalpy_eV_atom))))))return null;
 return <section data-testid="qe-search-results"><h4>Quantum ESPRESSO · {t('结构搜索')}</h4><p>{t('候选晶胞固定，离子由 QE 弛豫。')} P = {r.pressure_GPa} GPa · {r.ecutwfc_Ry} Ry</p>
  {r.generations.map(g=><Disclosure key={g.generation} data-testid={'qe-search-generation-'+g.generation} summary={<> {t('代数')} {g.generation} · {t('返回 / 候选')} {g.candidates.filter(c=>c.status==='converged').length} / {g.candidates.length}</>}><table><thead><tr>{['候选编号','来源','亲本','总能量 (eV)','焓 (eV/atom)'].map(v=><th key={v}>{t(v)}</th>)}</tr></thead><tbody>{g.candidates.map(c=><tr key={c.id}><td>{c.id}</td><td>{c.origin}</td><td>{c.parents.join(', ')||'—'}</td><td>{c.energy_eV?.toFixed(6)??t('未返回')}</td><td>{c.enthalpy_eV_atom?.toFixed(6)??'—'}</td></tr>)}</tbody></table><p>gen: {g.population.join(', ')}<br/>good: {g.good.join(', ')}<br/>keep: {g.keep.join(', ')}</p>{g.events.map((e,i)=><p key={i}>{e.stage}: {e.identity} · {e.reason}{e.representative&&` → ${e.representative}`}</p>)}</Disclosure>)}
  <p>{t('历代最佳记录')} · {r.best.join(' → ')}</p></section>;
}
