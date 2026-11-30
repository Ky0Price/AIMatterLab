import type {MagusKimBinding} from '../../../contracts/dto/resource-tools';
import KimResults,{KimSearchResults} from './MagusKim';

type Asset={name:string;run_id:string;project_id:string;sha256:string};
type Run={id:string;project_id:string;engine:string;status:string;command?:string[];resources:{gpus:number};snapshots:{name:string;sha256:string}[];bound_invocation?:{owner?:{kind?:string;activation_id?:string};version?:{activation_id?:string;tool_executable?:string;magus_kim?:MagusKimBinding}}};
export const kimBatch='simulation/kim-batch.json';
const sha=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function same(a:MagusKimBinding,b:MagusKimBinding){
 return !!a&&!!b&&(['model','driver'] as const).every(k=>a[k]?.id===b[k]?.id&&a[k]?.path===b[k]?.path&&sha(a[k]?.sha256)&&a[k].sha256===b[k]?.sha256)&&sha(a.implementation_sha256)&&(['implementation_sha256','api_version','api_path','ase','kimpy'] as const).every(k=>!!a[k]&&a[k]===b[k]);
}
export default function CollectedKim({run,files,preview}:{run:Run;files:Asset[];preview:{name:string;sha256:string;text?:string}|null}){
 const owned=(n:string)=>files.find(a=>a.name==='simulation/'+n&&a.run_id===run.id&&a.project_id===run.project_id)?.sha256;
 const b=run.bound_invocation,v=b?.version,owner=b?.owner,rt=v?.magus_kim;
 if(!rt||run.status!=='succeeded'||run.resources.gpus!==0||owner?.kind!=='magus-job'||!owner.activation_id||owner.activation_id!==v?.activation_id||!preview?.text||preview.name!==kimBatch||owned('kim-batch.json')!==preview.sha256||!sha(owned('magus-receipt.json')))return null;
 try{
  const x=JSON.parse(preview.text),fn=x.function,search=fn==='search',g=x.geometry,q=x.result,traj=search?'final-generation.traj':'out.traj',report=search?'kim-search.json':'kim-results.json';
  if(!['calculate','search'].includes(fn)||run.engine!==`private.magus-${fn}-kim`||!v?.tool_executable?.endsWith('/magus_kim_queue.py')||JSON.stringify(run.command?.slice(1))!==JSON.stringify([v.tool_executable,fn,g])||!(search?['fixed','variable']:['scf','fixed','variable']).includes(g))return null;
  if(!same(x.binding,rt)||!same(q.runtime,rt)||!['kim','KIM'].includes(x.calculator)||q.calculator!==x.calculator||!(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).test(x.stage)||Boolean(q.variable_cell)!==(g==='variable')||q.mode!==(search?'kim-search':g==='scf'?'scf':'relax'))return null;
  if(!Array.isArray(x.model_loads)||x.model_loads.length!==2||!x.model_loads.every((id:string)=>id===rt.model.id))return null;
  const inputs=Object.fromEntries(run.snapshots.map(s=>[s.name,s.sha256]));if(run.snapshots.length!==(search?1:2)||Object.keys(x.inputs).length!==run.snapshots.length||!run.snapshots.every(s=>sha(s.sha256)&&s.sha256===x.inputs[s.name])||!sha(q.config_sha256)||q.config_sha256!==inputs['config.yaml']||(!search&&(!sha(q.input_sha256)||q.input_sha256!==inputs['structures.traj'])))return null;
  const bindings=[[traj,x.trajectory_sha256],[report,x.report_sha256],['kim-binding.json',x.binding_sha256],['kim-native.zip',x.archive_sha256],[search?'kim-search-loaded.json':'kim-loaded.json',x.loaded_sha256],['magus-frames.jsonl',x.view_sha256]];
  if(x.trajectory!==traj||x.report!==report||!bindings.every(([n,h])=>sha(h)&&owned(n)===h)||x.trajectory_sha256!==(search?q.final_sha256:q.output_sha256)||!Number.isSafeInteger(x.frames)||x.frames<1||x.frames>1000||(!search&&q.frames?.length!==x.frames))return null;
  if(search){if(!Array.isArray(q.generations)||q.generations.at(-1)?.population?.length!==x.frames||!Array.isArray(q.best)||!q.generations.every((d:any)=>Array.isArray(d.candidates)&&Array.isArray(d.events)&&Array.isArray(d.population)&&Array.isArray(d.good)&&Array.isArray(d.keep)&&Array.isArray(d.best)&&d.candidates.every((c:any)=>Array.isArray(c.parents))))return null;return <KimSearchResults report={q}/>;}
  return Array.isArray(q.supported)?<KimResults report={q}/>:null;
 }catch{return null;}
}
