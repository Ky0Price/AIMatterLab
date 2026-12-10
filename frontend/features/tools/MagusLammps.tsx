import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusLammps} from '../../../contracts/dto/runs';
import type {MagusLammpsBinding} from '../../../contracts/dto/resource-tools';
import {t} from '../../ui/i18n';

type Asset={name:string;run_id:string;project_id:string;sha256:string};
type Run={id:string;project_id:string;engine:string;status:string;resources:{gpus:number};command?:string[];snapshots:{name:string;sha256:string}[];bound_invocation?:{owner?:{kind:string;activation_id?:string};version?:{activation_id?:string;tool_executable?:string;magus_programs?:{lmp?:{path:string;sha256:string}};magus_lammps?:MagusLammpsBinding}}};
export const lammpsReport='simulation/lammps-batch.json';
export function collectedLammps(run:Run,assets:Asset[],preview:{name:string;sha256:string;text?:string}|null):MagusLammps|null{
 const asset=(n:string)=>assets.find(a=>a.run_id===run.id&&a.project_id===run.project_id&&a.name===n)?.sha256;
 const b=run.bound_invocation,v=b?.version,rt=v?.magus_lammps,exe=v?.magus_programs?.lmp;
 if(run.status!=='succeeded'||run.resources.gpus!==0||!rt||!exe||!v?.tool_executable||!b?.owner?.activation_id||b.owner.kind!=='magus-job'||b.owner.activation_id!==v.activation_id||!preview?.text||preview.name!==lammpsReport||asset(lammpsReport)!==preview.sha256)return null;
 const eam=rt.pair_style==='eam/alloy';
 if((!eam&&rt.pair_style!=='lj/cut')||run.engine!==`private.magus-calculate-lammps-${eam?'eam':'lj'}`||JSON.stringify(run.command?.slice(1))!==JSON.stringify([v.tool_executable,'queue',rt.pair_style]))return null;
 try{
  const q=JSON.parse(preview.text),snap=Object.fromEntries(run.snapshots.map(s=>[s.name,s.sha256]));
  if(q.calculator!=='lammps'||q.mode!=='scf'||q.units!=='metal'||q.pair_style!==rt.pair_style||q.version!==rt.version||q.program!==exe.path||q.program!==rt.program||q.program_sha256!==exe.sha256||q.program_sha256!==rt.program_sha256||q.libraries_sha256!==rt.libraries_sha256||!Number.isFinite(q.pressure_GPa)||!(Number.isFinite(q.cutoff_A)&&q.cutoff_A>0))return null;
  if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(q.stage)||run.snapshots.length!==(eam?4:3)||Object.keys(q.inputs).length!==run.snapshots.length||!run.snapshots.every(s=>s.sha256===q.inputs[s.name])||!q.input_sha256||q.input_sha256!==snap['structures.traj']||!q.config_sha256||q.config_sha256!==snap['config.yaml']||!q.template_sha256||q.template_sha256!==snap[`inputFold/${q.stage}/in.scf`])return null;
  if(eam){if(!q.potential?.sha256||q.potential.sha256!==snap[`inputFold/${q.stage}/potential.eam.alloy`]||q.potential.file!=='potential.eam.alloy'||!Array.isArray(q.type_elements)||!q.type_elements.length||!Array.isArray(q.potential.elements)||!q.type_elements.every((s:string)=>q.potential.elements.includes(s)))return null;}
  else if(![q.epsilon_eV,q.sigma_A].every(n=>Number.isFinite(n)&&n>0)||typeof q.shift!=='boolean')return null;
  if(q.archive?.name!=='lammps-native.zip'||!q.archive.sha256||q.archive.sha256!==asset('simulation/lammps-native.zip')||!q.binding_sha256||q.binding_sha256!==asset('simulation/lammps-binding.json')||!q.output_sha256||q.output_sha256!==asset('simulation/out.traj')||!asset('simulation/magus-receipt.json'))return null;
  if(!Array.isArray(q.frames)||q.frames.length<1||q.frames.length>1000||q.native_calls!==q.frames.length)return null;
  const validFrame=(f:MagusLammps['frames'][number],i:number)=>{const order=f.output_to_input;return f.frame===i&&typeof f.formula==='string'&&f.directory===`calcFold/${q.stage}/frame-${String(i).padStart(4,'0')}`&&[f.energy_eV,f.enthalpy_eV_atom,f.max_force_eV_A].every(Number.isFinite)&&f.max_force_eV_A>=0&&f.tensile_stress_GPa.length===6&&f.tensile_stress_GPa.every(Number.isFinite)&&Array.isArray(order)&&order.length>0&&order.length<=256&&new Set(order).size===order.length&&order.every(j=>Number.isSafeInteger(j)&&j>=0&&j<order.length)&&(!eam||(f.type_ids?.length===order.length&&f.type_ids.every(j=>Number.isInteger(j)&&j>=1&&j<=q.type_elements.length)))&&(!f.warnings||(Array.isArray(f.warnings)&&f.warnings.every(s=>typeof s==='string')));};
  return q.frames.every(validFrame)?q:null;
 }catch{return null;}
}

export default function LammpsResults({report:q}:{report:MagusLammps}){
 if(q.mode!=='scf'||q.units!=='metal'||!q.frames?.length)return null;
 return <section data-testid="lammps-results"><h4>LAMMPS · {q.version} · {q.pair_style??'lj/cut'}</h4>
  {q.pair_style==='eam/alloy'?<div data-testid="lammps-eam-model"><p>{magusText('copy.14013c9374c8')} · {q.potential.elements.join(' / ')}　r<sub>c</sub> = {q.cutoff_A} Å　P = {q.pressure_GPa} GPa</p><p>{magusText('copy.d737f8f5a2ac')} · {q.type_elements.map((s,i)=>`${i+1} = ${s}`).join('；')}<br/>{q.potential.file} · SHA-256 · <code>{q.potential.sha256}</code></p></div>:<p>ε = {q.epsilon_eV} eV　σ = {q.sigma_A} Å　r<sub>c</sub> = {q.cutoff_A} Å　shift: {q.shift?'yes':'no'}　P = {q.pressure_GPa} GPa</p>}
  {q.frames.some(f=>f.warnings?.length)&&<Disclosure summary={<> {magusText('copy.69a377b6cc5f')}</>}>{q.frames.filter(f=>f.warnings?.length).map(f=><p key={f.frame}>{magusText('copy.b9d33622822b')} {f.frame+1} · {f.warnings?.join('; ')}</p>)}</Disclosure>}

  <table><thead><tr>{[magusText('copy.b9d33622822b'),magusText('copy.543f71de8497'),'E (eV)','H (eV/atom)','Fmax (eV/Å)'].map(s=><th key={s}>{t(s)}</th>)}</tr></thead><tbody>{q.frames.map(r=><tr key={r.frame}><td>{r.frame+1}</td><td>{r.formula}</td><td>{r.energy_eV.toFixed(8)}</td><td>{r.enthalpy_eV_atom.toFixed(6)}</td><td>{r.max_force_eV_A.toFixed(7)}</td></tr>)}</tbody></table>
  <Disclosure summary={<> {magusText('copy.3bdfa1a47993')}</>}><p>{magusText('copy.00f404bbc707')}</p>
  <div style={{overflowX:'auto'}}><table><thead><tr>{[magusText('copy.b9d33622822b'),'xx','yy','zz','yz','xz','xy',magusText('copy.0b92fc23e954')].map(s=><th key={s}>{t(s)}</th>)}</tr></thead><tbody>{q.frames.map(r=><tr key={r.frame}><td>{r.frame+1}</td>{r.tensile_stress_GPa.map((v,i)=><td key={i}>{v.toFixed(6)}</td>)}<td>{r.output_to_input.map(i=>i+1).join(', ')}</td></tr>)}</tbody></table></div></Disclosure>
  <Disclosure summary={<> {magusText('copy.84a7cc180079')}</>}><p>LAMMPS SHA-256 · <code>{q.program_sha256}</code><br/>ELF SHA-256 · <code>{q.libraries_sha256}</code><br/>in.scf SHA-256 · <code>{q.template_sha256}</code></p></Disclosure></section>;
}
