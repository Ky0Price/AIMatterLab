import type {MagusXtb} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

type XtbAsset={name:string;run_id:string;project_id:string;sha256:string};
export function collectedXtb(run:any,files:XtbAsset[],text:string):MagusXtb|null{
 try{
  const receipt=JSON.parse(text),v=receipt.output_validation,r=v?.xtb,expected=run.bound_invocation?.version?.magus_xtb,actual=receipt.magus_xtb;
  const snapshot=(n:string)=>run.snapshots?.find((f:{name:string})=>f.name===n)?.sha256;
  const same=(n:string)=>{const f=files.find(a=>a.name==='simulation/'+n);return !!f?.sha256&&f.run_id===run.id&&f.project_id===run.project_id&&v.artifacts?.[n]?.sha256===f.sha256;};
  if(run.engine!=='private.magus-calculate-xtb'||run.status!=='succeeded'||run.command?.[2]!=='calculate-xtb'||receipt.function!=='calculate'||receipt.status!=='passed'||receipt.native_exit_code!==0||v.status!=='passed'||r?.calculator!=='xtb'||r.stage!=='XTB'||r.mode!==run.command?.[3]||r.stress_status!=='not_applicable_nonperiodic')return null;
  if(!expected||!['sha256','native_sha256','libxtb_sha256','version','api_version'].every(k=>!!expected[k]&&actual?.[k]===expected[k])||r.runtime_version!==expected.version||r.runtime?.files?.libxtb?.sha256!==expected.libxtb_sha256||r.runtime?.files?.native_extension?.sha256!==expected.native_sha256)return null;
  if(!r.config_sha256||r.config_sha256!==snapshot('config.yaml')||!r.template_sha256||r.template_sha256!==snapshot('inputFold/XTB/xtb.yaml')||!r.input_sha256||r.input_sha256!==snapshot('structures.traj')||!['out.traj','xtb-batch.zip','xtb-results.json'].every(same)||r.trajectory_sha256!==v.artifacts['out.traj'].sha256)return null;
  if(!Array.isArray(r.frames)||!r.frames.length||r.frames.length!==v.frames||!r.frames.every((f:{stress_eV_A3:unknown})=>f?.stress_eV_A3===null)||typeof r.options?.solvent!=='string')return null;
  return r;
 }catch{return null;}
}

export default function XtbResults({report:r}:{report:MagusXtb}){
 const ionic=r.mode==='relax';
 if(r.calculator!=='xtb'||(!ionic&&r.mode!=='scf')||!r.frames?.length||!r.frames.every((f,i)=>f.frame===i&&Number.isFinite(f.energy_eV)&&Number.isFinite(f.max_force_eV_A)&&Number.isInteger(f.charge_e)&&Number.isInteger(f.unpaired_electrons)&&(!ionic||typeof f.force_converged==='boolean'&&Number.isInteger(f.steps)&&Number.isFinite(f.force_threshold_eV_A))))return null;
 return <section data-testid="xtb-results"><h4>xtb-python {r.runtime_version} · {r.method} · {r.mode}</h4>
  <p>{t('溶剂')} · {r.options.solvent}　{t('非周期分子：应力不适用。')}</p>
  <table><thead><tr>{['帧','总电荷 (e)','未配对电子数','总能量 (eV)','最大原子力 (eV/Å)',...(ionic?['离子步 / 力判据']:[])].map(s=><th key={s}>{t(s)}</th>)}</tr></thead>
  <tbody>{r.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.charge_e}</td><td>{f.unpaired_electrons}</td><td>{f.energy_eV.toFixed(8)}</td><td>{f.max_force_eV_A.toFixed(6)}</td>{ionic&&<td>{f.steps} · {t(f.force_converged?'满足力判据':'未满足力判据')} ({f.force_threshold_eV_A} eV/Å)</td>}</tr>)}</tbody></table></section>;
}
