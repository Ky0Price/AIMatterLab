import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import {t} from '../../ui/i18n';
import type {MagusQeReport} from '../../../contracts/dto/runs';

export function QeScfResults({report:r}:{report:MagusQeReport}){
 const relax=r?.mode==='qe-relax';
 if((!relax&&r?.mode!=='qe-scf')||!Array.isArray(r.frames)||!r.frames.length||r.frames.length>1000||!Array.isArray(r.potentials)||!r.potentials.every(p=>p&&typeof p.element==='string'&&/^[a-f0-9]{64}$/.test(p.sha256))||!r.frames.every((f,i)=>f&&f.frame===i&&Number.isSafeInteger(f.iterations)&&f.iterations>0&&Number.isFinite(f.energy_eV)&&Number.isFinite(f.max_force_eV_A)&&f.stress_QE_eV_A3?.length===6&&f.stress_QE_eV_A3.every(Number.isFinite)))return null;
 if(relax&&!r.frames.every(f=>Number.isSafeInteger(f.bfgs_steps)&&Number.isFinite(f.max_displacement_A)&&Array.isArray(f.history)&&f.history.length>0&&f.history.length===f.ionic_evaluations&&f.history.every(v=>Number.isFinite(v.energy_eV)&&Number.isFinite(v.max_force_eV_A)&&Number.isSafeInteger(v.scf_iterations)&&v.scf_iterations>0)))return null;
 const heads=[magusText('copy.b9d33622822b'),...(relax?['BFGS',magusText('copy.3b5cbd03c4e7')]:[magusText('copy.6e46ea3377f3')]),magusText('copy.687f54767e14'),magusText('copy.a2c3ff3df6c3')];
 return <section className="magus-smfr-results" data-testid={`${r.mode}-results`}>
   <h4>Quantum ESPRESSO · PWscf {r.frames[0].pwscf}</h4><p>{t(relax?magusText('copy.3783174431c7'):magusText('copy.d1903a5a4df9'))} · {r.ecutwfc_Ry} Ry</p>
   <table><thead><tr>{heads.map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{r.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td>{relax&&<td>{f.bfgs_steps}</td>}<td>{f.iterations}</td><td>{f.energy_eV.toFixed(8)}</td><td>{f.max_force_eV_A.toFixed(6)}</td></tr>)}</tbody></table>
   {relax&&<Disclosure data-testid="qe-ionic-history" summary={<> {magusText('copy.4501e0d6d4fc')}</>}>{r.frames.map(f=><div key={f.frame}><p>{magusText('copy.b9d33622822b')} {f.frame+1} · {magusText('copy.8e2d5ef89d0b')} {f.max_displacement_A!.toFixed(6)} Å</p><ol>{f.history!.map((v,i)=><li key={i}>SCF × {v.scf_iterations} · {v.energy_eV.toFixed(8)} eV · {v.max_force_eV_A.toFixed(6)} eV/Å</li>)}</ol></div>)}</Disclosure>}
   <Disclosure summary={<> {magusText('copy.a9384d885d76')}</>}><p>{magusText('copy.27afd3781f1d')} (eV/Å³)</p>{r.frames.map(f=><p key={f.frame}>{f.frame+1} · {f.stress_QE_eV_A3.map(v=>v.toFixed(7)).join(', ')}</p>)}<p>pw.x · SHA-256 <code>{r.program_sha256}</code></p>{r.potentials.map(p=><p key={p.element}>{p.element} · {p.name} · <code>{p.sha256}</code></p>)}</Disclosure>
 </section>;
}
