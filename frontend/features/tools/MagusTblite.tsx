import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusTblite,MagusTbliteSearch} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

// Only display a queue receipt when it describes the selected job's transferred files and tested library.
type CollectedFile={name:string;sha256:string};
export function collectedTblite(run:any,files:CollectedFile[],text:string,search:true):MagusTbliteSearch|null;
export function collectedTblite(run:any,files:CollectedFile[],text:string):MagusTblite|null;
export function collectedTblite(run:any,files:CollectedFile[],text:string,search=false):MagusTblite|MagusTbliteSearch|null{
 try{
  const receipt=JSON.parse(text),out=receipt.output_validation,r=search?out?.tblite_search:out?.tblite,expected=run.bound_invocation?.version?.magus_tblite;
  const snap=(name:string)=>run.snapshots.find((s:{name:string})=>s.name===name)?.sha256;
  const same=(name:string)=>{const h=files.find(a=>a.name==='simulation/'+name)?.sha256;return !!h&&h===out.artifacts?.[name]?.sha256;};
  const fn=search?'search':'calculate';
  if(run.status!=='succeeded'||receipt.status!=='passed'||receipt.function!==fn||receipt.native_exit_code!==0||run.command?.[2]!==fn+'-tblite'||r?.stage!=='TB'||r?.calculator!=='tblite'||!expected?.sha256||expected.sha256!==receipt.magus_tblite?.sha256||expected.native_sha256!==r.runtime?.files?.native_extension?.sha256||expected.version!==r.runtime_version||!r.template_sha256||r.template_sha256!==snap('inputFold/TB/tblite.yaml'))return null;
  if(search){
   if(r.mode!=='tblite-search'||!r.config_sha256||r.config_sha256!==snap('config.yaml')||r.final_sha256!==out.artifacts?.['final-generation.traj']?.sha256||!['final-generation.traj','tblite-search-files.zip','tblite-search.json'].every(same))return null;
  }else if(r.mode!==run.command?.[3]||r.input_sha256!==snap('structures.traj')||r.trajectory_sha256!==out.artifacts?.['out.traj']?.sha256||!['out.traj','tblite-batch.zip','tblite-results.json'].every(same))return null;
  return r;
 }catch{return null;}
}

export function TbliteSearchResults({report:r}:{report:MagusTbliteSearch}){
 if(r.mode!=='tblite-search'||!Array.isArray(r.best)||!r.generations?.length||!r.generations.every((g,i)=>g?.generation===i+1&&Array.isArray(g.population)&&Array.isArray(g.good)&&Array.isArray(g.keep)&&Array.isArray(g.events)&&Array.isArray(g.candidates)&&g.candidates.every(c=>typeof c?.id==='string'&&Array.isArray(c.parents)&&Number.isFinite(c.enthalpy_eV_atom)&&Number.isFinite(c.max_force_eV_A)&&Number.isInteger(c.steps)&&typeof c.force_converged==='boolean')))return null;
 return <section data-testid="tblite-search-results"><h4>TBLite {r.runtime_version} · {r.method} · {magusText('copy.57f90667d2d3')}</h4><p>P = {r.pressure_GPa} GPa · Fmax &lt; {r.force_threshold_eV_A} eV/Å</p>
  {r.generations.map(g=><Disclosure key={g.generation} summary={<> {magusText('copy.1134b29b83de')} {g.generation} · {magusText('copy.385242a10c4e')} {g.candidates.filter(c=>c.force_converged).length} / {g.candidates.length}</>}>
   <table><thead><tr>{[magusText('copy.9eacb07d1f60'),magusText('copy.8a03a5337a99'),magusText('copy.34b1a333aca5'),magusText('copy.a2c3ff3df6c3'),magusText('copy.14093026f21b')].map(s=><th key={s}>{t(s)}</th>)}</tr></thead><tbody>{g.candidates.map(c=><tr key={c.id}><td>{c.id}</td><td>{c.parents.join(', ')||'—'}</td><td>{c.enthalpy_eV_atom.toFixed(6)}</td><td>{c.max_force_eV_A.toFixed(6)}</td><td>{c.steps} · {t(c.force_converged?magusText('copy.385242a10c4e'):magusText('copy.c71b72d10ea1'))}</td></tr>)}</tbody></table>
   <p>gen: {g.population.join(', ')}<br/>good: {g.good.join(', ')}<br/>keep: {g.keep.join(', ')}</p>{g.events.map((e,i)=><p key={i}>{e.stage}: {e.identity} · {e.reason}{e.representative&&` → ${e.representative}`}</p>)}</Disclosure>)}
  <p>{magusText('copy.bbfddeeeeb1f')} · {r.best.join(' → ')}</p></section>;
}

export default function TbliteResults({report:r}:{report:MagusTblite}){
 const ionic=r.mode==='relax';if((!ionic&&r.mode!=='scf')||!Array.isArray(r.frames)||!r.frames.length||!r.frames.every((f,i)=>f?.frame===i&&Number.isFinite(f.energy_eV)&&Number.isFinite(f.max_force_eV_A)&&(!ionic||typeof f.force_converged==='boolean'&&Number.isFinite(f.force_threshold_eV_A)&&Number.isSafeInteger(f.steps))))return null;
 return <section data-testid="tblite-results"><h4>TBLite {r.runtime_version} · {r.method} · {r.mode}</h4><table><thead><tr>{[magusText('copy.b9d33622822b'),magusText('copy.687f54767e14'),magusText('copy.a2c3ff3df6c3'),...(ionic?[magusText('copy.14093026f21b')]:[])].map(s=><th key={s}>{t(s)}</th>)}</tr></thead><tbody>{r.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.energy_eV.toFixed(8)}</td><td>{f.max_force_eV_A.toFixed(6)}</td>{ionic&&<td>{f.steps} · {t(f.force_converged?magusText('copy.385242a10c4e'):magusText('copy.c71b72d10ea1'))} ({f.force_threshold_eV_A} eV/Å)</td>}</tr>)}</tbody></table></section>;
}
