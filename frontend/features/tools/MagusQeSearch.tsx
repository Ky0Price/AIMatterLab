import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusQeSearch} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

export default function QeSearchResults({report:r}:{report:MagusQeSearch}){
 if(r?.mode!=='qe-search'||!Array.isArray(r.generations)||!r.generations.length||!Array.isArray(r.best)||!r.generations.every((g,i)=>g?.generation===i+1&&['candidates','population','good','keep','events'].every(k=>Array.isArray(g[k as keyof typeof g]))&&g.candidates.every(c=>c&&typeof c.id==='string'&&Array.isArray(c.parents)&&(c.status==='not_returned'||(c.status==='converged'&&Number.isFinite(c.energy_eV)&&Number.isFinite(c.enthalpy_eV_atom))))))return null;
 return <section data-testid="qe-search-results"><h4>Quantum ESPRESSO · {magusText('copy.57f90667d2d3')}</h4><p>{magusText('copy.7c8f4f2c379c')} P = {r.pressure_GPa} GPa · {r.ecutwfc_Ry} Ry</p>
  {r.generations.map(g=><Disclosure key={g.generation} data-testid={'qe-search-generation-'+g.generation} summary={<> {magusText('copy.1134b29b83de')} {g.generation} · {magusText('copy.e3734880968f')} {g.candidates.filter(c=>c.status==='converged').length} / {g.candidates.length}</>}><table><thead><tr>{[magusText('copy.9eacb07d1f60'),magusText('copy.a488e93d69cc'),magusText('copy.8a03a5337a99'),magusText('copy.687f54767e14'),magusText('copy.34b1a333aca5')].map(v=><th key={v}>{t(v)}</th>)}</tr></thead><tbody>{g.candidates.map(c=><tr key={c.id}><td>{c.id}</td><td>{c.origin}</td><td>{c.parents.join(', ')||'—'}</td><td>{c.energy_eV?.toFixed(6)??magusText('copy.e129934bb702')}</td><td>{c.enthalpy_eV_atom?.toFixed(6)??'—'}</td></tr>)}</tbody></table><p>gen: {g.population.join(', ')}<br/>good: {g.good.join(', ')}<br/>keep: {g.keep.join(', ')}</p>{g.events.map((e,i)=><p key={i}>{e.stage}: {e.identity} · {e.reason}{e.representative&&` → ${e.representative}`}</p>)}</Disclosure>)}
  <p>{magusText('copy.bbfddeeeeb1f')} · {r.best.join(' → ')}</p></section>;
}
