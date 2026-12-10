import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusStagePotential} from '../../../contracts/dto/runs';
import contract from '../../../contracts/tools/magus-stage-chain.json';

type Stage={stage:string;profile:string;calculator:string};
type Asset={name:string;sha256:string;run_id:string;project_id:string};
type Run={status:string;engine:string;id:string;project_id:string;command:string[];snapshots:{name:string;sha256:string}[]};
const profiles:Record<string,{calculator:string;inputs:Record<string,string[]>}>=contract.profiles;
const sha=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function valid(p:MagusStagePotential){
 const spec=profiles[p?.profile];
 return !!spec&&spec.calculator==='quip'&&p.calculator==='quip'&&p.args_str===(p.profile==='quip-sw'?'IP SW':'IP GAP')&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(p.stage)&&p.model===`inputFold/${p.stage}/${spec.inputs.model[0]}`&&p.settings===`inputFold/${p.stage}/${spec.inputs.settings[0]}`&&sha(p.model_sha256)&&sha(p.settings_sha256)&&Number.isFinite(p.cutoff_A)&&p.cutoff_A>0&&p.loads===2&&Number.isSafeInteger(p.calls)&&p.calls>=0;
}
export function collectedPotentials(text:string,run:Run,files:Asset[]):MagusStagePotential[]|null{
 try{
  if(run.status!=='succeeded'||!['private.magus-calculate-stages','private.magus-search-stages','private.magus-search-stages-pool'].includes(run.engine))return null;
  const q=JSON.parse(text),rows:MagusStagePotential[]=q.stage_potentials,stages:Stage[]=q.plan.stages,search=run.engine!=='private.magus-calculate-stages',fn=search?'search':'calculate',pool=run.engine.endsWith('-pool'),mode=q.plan.mode;
  if(q.plan.function!==fn||q.plan.connector!=='naive'||Boolean(q.plan.stage_pool)!==pool||!['scf','relax'].includes(mode)||search&&mode!=='relax'||!Array.isArray(stages)||stages.length<2||stages.length>contract.max_stages||stages.some(s=>s.calculator!==profiles[s.profile]?.calculator))return null;
  const chain=stages.map(s=>`${s.stage}:${s.profile}`).join(',');
  if(JSON.stringify(run.command.slice(2))!==JSON.stringify(['queue',fn,mode,chain,...(pool?['pool']:[])]))return null;
  const owned=files.find(f=>f.project_id===run.project_id&&f.run_id===run.id&&f.name==='simulation/'+(search?'final-generation.traj':'out.traj'));
  if(!owned||!sha(q.output_sha256)||q.output_sha256!==owned.sha256||Object.keys(q.inputs).length!==run.snapshots.length||!run.snapshots.every(s=>q.inputs[s.name]===s.sha256))return null;
  const selected=stages.filter(s=>s.calculator==='quip'),order=(mode==='scf'?stages.slice(-1):stages),calls:{stage:string;calculator:string;model_sha256?:string}[]=q.executed;
  if(!Array.isArray(calls)||!calls.length||calls.length%order.length||(!search&&calls.length!==order.length)||!calls.every((c,i)=>c.stage===order[i%order.length].stage&&c.calculator===order[i%order.length].calculator))return null;
  if(!Array.isArray(rows)||!rows.length||rows.length!==selected.length||!rows.every((r,i)=>valid(r)&&r.stage===selected[i].stage&&r.profile===selected[i].profile&&r.model_sha256===q.inputs[r.model]&&r.settings_sha256===q.inputs[r.settings]&&JSON.stringify(q.model_loads[r.stage])===JSON.stringify([r.model_sha256,r.model_sha256])&&r.calls===calls.filter(c=>c.stage===r.stage).length&&calls.every(c=>c.stage!==r.stage||c.model_sha256===r.model_sha256)))return null;
  return rows;
 }catch{return null;}
}
export default function StagePotentials({rows}:{rows:MagusStagePotential[]}){
 if(!Array.isArray(rows)||!rows.length||!rows.every(valid))return null;
 return <section data-testid="magus-stage-potentials"><h4>{magusText('copy.e0d0190fcbcb')}</h4>{rows.map(p=><Disclosure key={p.stage} summary={<> {p.stage} · {p.args_str} · {magusText('copy.4e95d0ccfda4')} {p.calls}</>}><p><code>{p.model}</code><br/>SHA-256 · <code>{p.model_sha256}</code><br/>{magusText('copy.b1d13be90bfa')} {p.loads} · cutoff {p.cutoff_A} Å</p></Disclosure>)}</section>;
}
