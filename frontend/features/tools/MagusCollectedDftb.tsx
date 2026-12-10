import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusDftb} from '../../../contracts/dto/runs';
import type {MagusDftbBinding} from '../../../contracts/dto/resource-tools';
import {DftbResults} from './MagusDftb';

type Asset={name:string;run_id:string;project_id:string;sha256:string};
type Run={id:string;project_id:string;engine:string;status:string;resources:{gpus:number};command?:string[];snapshots:{name:string;sha256:string}[];bound_invocation?:{owner?:{kind:string;activation_id?:string};version?:{activation_id?:string;tool_executable?:string;magus_programs?:{dftb?:{path:string;sha256:string}};magus_dftb?:MagusDftbBinding}}};
export const dftbBatch='simulation/dftb-batch.json';
const sha=(h:unknown)=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
const positive=(v:number)=>Number.isSafeInteger(v)&&v>0;
export function CollectedDftb({run,files,preview}:{run:Run;files:Asset[];preview:{name:string;sha256:string;text?:string}|null}){
 const owned=(n:string)=>files.find(a=>a.name==='simulation/'+n&&a.run_id===run.id&&a.project_id===run.project_id)?.sha256;
 const b=run.bound_invocation,v=b?.version,rt=v?.magus_dftb,exe=v?.magus_programs?.dftb;
 if(!rt||!exe||!preview?.text||preview.name!==dftbBatch||!sha(preview.sha256)||preview.sha256!==owned('dftb-batch.json')||!sha(owned('magus-receipt.json'))||run.status!=='succeeded'||run.engine!=='private.magus-calculate-dftb'||run.resources.gpus!==0||b?.owner?.kind!=='magus-job'||!b.owner.activation_id||b.owner.activation_id!==v?.activation_id)return null;
 try{
  const q=JSON.parse(preview.text),s=q.elements,base=`inputFold/${q.stage}/`;
  if(!['C','H','HC'].includes(s)||q.calculator!=='dftb'||q.mode!=='scf'||typeof q.stage!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(q.stage)||!v?.tool_executable?.endsWith('/magus_dftb_queue.py')||JSON.stringify(run.command?.slice(1))!==JSON.stringify([v.tool_executable,'queue',s]))return null;
  if(q.version!==rt.release||q.program!==exe.path||q.program!==rt.program||q.program_sha256!==exe.sha256||q.program_sha256!==rt.program_sha256||!sha(rt.program_sha256)||!sha(rt.ase_driver_sha256)||!sha(rt.libraries_sha256)||!Object.entries(rt).every(([k,val])=>q.runtime[k]===val))return null;
  const pairs=[...s].flatMap(a=>[...s].map(b=>base+a+'-'+b+'.skf'));const names=['config.yaml','structures.traj',base+'dftb.yaml',...pairs];
  if(q.template!==base+'dftb.yaml'||q.template_sha256!==q.inputs[q.template]||run.snapshots.length!==names.length||Object.keys(q.inputs).length!==names.length||Object.keys(q.sk_files).length!==pairs.length||!pairs.every(n=>q.sk_files[n]===q.inputs[n])||!names.every(n=>sha(q.inputs[n])&&run.snapshots.some(a=>a.name===n&&a.sha256===q.inputs[n])))return null;
  if(![['dftb-binding.json',q.runtime_sha256],['dftb-native.zip',q.archive_sha256],['out.traj',q.output_sha256],['magus-frames.jsonl',q.viewer_sha256]].every(([n,h])=>sha(h)&&owned(n)===h))return null;
  if(!Array.isArray(q.kpts)||q.kpts.length!==3||!q.kpts.every((k:number)=>positive(k)&&k<=16)||!Number.isFinite(q.pressure_GPa)||!Number.isFinite(q.scc_tol)||q.scc_tol<=0||!positive(q.max_scc_iterations)||!Array.isArray(q.frames)||!q.frames.length||q.frames.length>128||!Array.isArray(q.calls_per_frame)||q.calls_per_frame.length!==q.frames.length||!q.calls_per_frame.every(positive))return null;
  if(!q.frames.every((f:MagusDftb['frames'][number],i:number)=>f.frame===i&&typeof f.formula==='string'&&[f.energy_eV,f.max_force_eV_A,f.scc_error].every(Number.isFinite)&&f.max_force_eV_A>=0&&positive(f.iterations)&&f.iterations<=q.max_scc_iterations&&Math.abs(f.scc_error)<=q.scc_tol*1.00001&&Array.isArray(f.charges_e)&&f.charges_e.length>0&&f.charges_e.length<=256&&f.charges_e.every(Number.isFinite)&&(f.sampled_gap_eV===null||Number.isFinite(f.sampled_gap_eV))))return null;
  if(!Array.isArray(q.reported_sk_files)||q.reported_sk_files.length!==q.frames.length||!q.reported_sk_files.every((row:unknown)=>row===null||Array.isArray(row)&&row.every(n=>pairs.includes(n))))return null;
  return <><DftbResults report={q}/><Disclosure summary={<> {magusText('copy.09762f3e6e5e')}</>}>{q.reported_sk_files.map((row:string[]|null,i:number)=><p key={i}>{i+1} · {row?.length?row.map(n=>n.slice(base.length)).join(', '):'—'}</p>)}</Disclosure><Disclosure summary={<> {magusText('copy.f898200ebb6a')}</>}>{q.calls_per_frame.map((n:number,i:number)=><span key={i}>{i+1}: {n}　</span>)}</Disclosure></>;
 }catch{return null;}
}
