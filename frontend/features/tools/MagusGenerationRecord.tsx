import {magusText} from '../../ui/magus-text';

// The file is passive JSON, bound to the selected run's collected pool and trajectory.
export default function GenerationRecord({text,trajectory,pool,expected,runId}:{text:string;trajectory:string;pool:string;expected:Record<string,unknown>;runId:string}){
 try{
  const r=JSON.parse(text),rows=r.chunks,workers=r.observed_worker_pids;
  if(r.run_id!==runId||r.trajectory_sha256!==trajectory||r.pool_sha256!==pool||r.workers!==expected.workers||r.requested!==expected.number||r.written!==r.requested||!Number.isSafeInteger(r.written)||r.written<1||r.written>1000||!Array.isArray(rows)||rows.length>r.written||!Array.isArray(workers)||workers.length>r.workers||!workers.every(v=>Number.isSafeInteger(v)&&v>0)||!Object.entries(r.composition_frames).every(([s,n])=>s.length<=128&&Number.isSafeInteger(n)&&Number(n)>0))return null;
  if(r.workers>1&&(!rows.length||!workers.length||new Set(workers).size!==workers.length||rows.some((c:{worker_pid:number})=>!workers.includes(c.worker_pid))))return null;
  return <section data-testid="magus-generation-workers"><h4>{magusText('copy.02a00a90e51b')}</h4><p>{magusText('copy.f6cad2cbc2fe')}：{workers.length||1} · {magusText('copy.71d27ebbfed7')}：{rows.length} · {magusText('copy.4e546dedfc51')}：{r.written}</p><p>{Object.entries(r.composition_frames).map(([s,n])=>`${s} × ${n}`).join(' · ')}</p><small>{r.pool} · SHA-256 · <code>{pool}</code></small></section>;
 }catch{return null;}
}
