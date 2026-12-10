import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusAni} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

type Asset={name:string;run_id:string;project_id:string;sha256:string};
export function collectedAni(run:any,files:Asset[],text:string):MagusAni|null{
 try{
  const receipt=JSON.parse(text),v=receipt.output_validation,q=v?.ani,expected=run.bound_invocation?.version?.magus_ani,actual=receipt.magus_ani;
  if(run.status!=='succeeded'||run.engine!=='private.magus-calculate-ani'||run.command?.[2]!=='calculate-ani'||receipt.source_commit!=='eff10ec6c1edf641b57fc320883f01ae21b51e5c'||receipt.function!=='calculate'||receipt.status!=='passed'||receipt.native_exit_code!==0||v.status!=='passed'||q?.mode!=='scf'||q.calculator!=='ani'||q.stage!=='ANI'||q.device!=='cpu')return null;
  for(const k of ['model','torchani','torch','ase','resource_sha256','implementation_sha256','file_count'])if(!expected?.[k]||expected[k]!==actual?.[k]||actual[k]!==q.runtime?.[k])return null;
  if(q.runtime.model!=='ANI-1ccx'||q.learned_tensors!==256||q.parameter_count!==2613280||q.runtime.file_count!==291)return null;
  for(const [n,k] of [['config.yaml','config_sha256'],['structures.traj','input_sha256'],['inputFold/ANI/ani.yaml','template_sha256']])if(!q[k]||q[k]!==run.snapshots?.find((f:{name:string})=>f.name===n)?.sha256)return null;
  for(const n of ['out.traj','ani-results.json','ani-loaded.json','ani-batch.zip','magus-frames.jsonl']){const f=files.find(a=>a.name==='simulation/'+n&&a.run_id===run.id&&a.project_id===run.project_id);if(!f?.sha256||v.artifacts?.[n]?.sha256!==f.sha256)return null;}
  if(q.output_sha256!==v.artifacts['out.traj'].sha256||!Array.isArray(q.frames)||!q.frames.length||q.frames.length!==v.frames||!q.frames.every((f:MagusAni['frames'][number],i:number)=>{const m=f.member_energies_eV;if(f.frame!==i||!Array.isArray(m)||m.length!==8||!m.every(Number.isFinite)||![f.energy_eV,f.max_force_eV_A,f.sample_sd_eV].every(Number.isFinite))return false;const mean=m.reduce((a,b)=>a+b,0)/8,sd=Math.sqrt(m.reduce((a,b)=>a+(b-mean)**2,0)/7);return Math.abs(mean-f.energy_eV)<2e-5&&Math.abs(sd-f.sample_sd_eV)<1e-8;}))return null;
  return q;
 }catch{return null;}
}

export default function AniResults({report:q}:{report:MagusAni}){
 if(!q.frames?.length||!q.frames.every(f=>f.member_energies_eV.length===8))return null;
 const style={borderSpacing:'12px 3px',textAlign:'left' as const};
 return <section data-testid="ani-results"><h4>ANI-1ccx · {magusText('copy.bda36b8df6e6')}</h4><p>TorchANI {q.runtime.torchani} · CPU · H, C, N, O</p><table style={style}><thead><tr>{[magusText('copy.b9d33622822b'),magusText('copy.543f71de8497'),'E (eV)','Fmax (eV/Å)','s(E) (eV)'].map(v=><th key={v}>{t(v)}</th>)}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.formula}</td><td>{f.energy_eV.toFixed(7)}</td><td>{f.max_force_eV_A.toFixed(6)}</td><td>{f.sample_sd_eV.toFixed(6)}</td></tr>)}</tbody></table><p>{magusText('copy.193510e85272')}</p><Disclosure summary={<> {magusText('copy.393a31ef02fb')} (eV)</>}><table style={style}><thead><tr><th>{magusText('copy.b9d33622822b')}</th>{Array.from({length:8},(_,i)=><th key={i}>#{i+1}</th>)}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td>{f.member_energies_eV.map((e,i)=><td key={i}>{e.toFixed(7)}</td>)}</tr>)}</tbody></table></Disclosure><p>{q.learned_tensors} tensors · {q.parameter_count} parameters · SHA-256 <code>{q.runtime.resource_sha256}</code></p></section>;
}
