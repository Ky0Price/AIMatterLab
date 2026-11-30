import type {MagusMolecularGeometry} from '../../../contracts/dto/runs';

type Asset={name:string;sha256:string;run_id:string;project_id:string};
const blocks=['blocks/block-1.xyz','blocks/block-2.xyz'];
const counts=(x:unknown):x is number[]=>Array.isArray(x)&&x.length===2&&x.every(n=>Number.isSafeInteger(n)&&n>=0);
export function collectedMolecularGeometry(run:any,assets:Asset[],text:string):MagusMolecularGeometry|null{
 try{
  const receipt=JSON.parse(text),v=receipt.output_validation,q=v?.molecular_geometry,cmd=run.command,runtime=receipt.magus_molecular,expected=run.bound_invocation?.version?.magus_molecular;
  if(run.status!=='succeeded'||run.engine!=='private.magus-generate-molecular-pool'||cmd?.length!==6||cmd[2]!=='generate-molecular-pool'||receipt.source_commit!=='eff10ec6c1edf641b57fc320883f01ae21b51e5c'||receipt.native_exit_code!==0||receipt.status!=='passed'||receipt.function!=='generate'||v?.path!=='gen.traj'||v.status!=='passed')return null;
  const n=Number(cmd[3]),workers=Number(cmd[4]),chunk=Number(cmd[5]),args=['generate','-i','config.yaml','-n',cmd[3],'-j',cmd[4],...(workers>1&&chunk?['--chunk-size',cmd[5]]:[]),'--formula-pool','formula-pool.txt'];
  if(JSON.stringify(receipt.argv)!==JSON.stringify(args)||!['sha256','ase','gensym','networkx','scipy','spglib'].every(k=>expected?.[k]&&runtime?.[k]===expected[k])||q?.generator!=='MoleculeSPGGenerator'||q.mode!=='bulk-molecular-generate'||q.pool!=='formula-pool.txt')return null;
  const owned=(name:string)=>assets.find(a=>a.name==='simulation/'+name&&a.run_id===run.id&&a.project_id===run.project_id)?.sha256;
  const inputs=['config.yaml',q.pool,...blocks];
  for(const name of [...inputs,'gen.traj','log.txt','molecular-runtime.json','molecular-geometry.json','generation-workers.json','magus-frames.jsonl'])if(!owned(name)||owned(name)!==v.artifacts?.[name]?.sha256)return null;
  for(const name of [...inputs,'gen.traj','log.txt'])if(q.files?.[name]?.sha256!==owned(name))return null;
  if(run.snapshots?.length!==inputs.length||!inputs.every(name=>run.snapshots.find((s:Asset)=>s.name===name)?.sha256===owned(name)))return null;
  if(q.blocks?.length!==blocks.length||!blocks.every(name=>q.blocks.find((b:Asset)=>b.name===name)?.sha256===owned(name))||!q.requested_groups?.length||q.pair_tolerance_A!==.003)return null;
  if(!Number.isSafeInteger(n)||n<1||q.frames?.length!==n||v.frames!==n||receipt.generation?.written!==n||receipt.generation.workers!==workers||receipt.generation.pool_sha256!==owned(q.pool))return null;
  const variable=q.formula_type==='var',frequency=new Map<string,number>();
  if(variable&&(!Number.isSafeInteger(q.pool_size)||q.pool_size<1||!q.formula_matrix?.length||!q.formula_matrix.every(counts)))return null;
  for(const [i,f] of q.frames.entries()){
   if(f.frame!==i||typeof f.formula!=='string'||(f.expected_counts!==null&&!counts(f.expected_counts)))return null;
   if(f.verified===true){if(!counts(f.counts)||!counts(f.expected_counts)||String(f.counts)!==String(f.expected_counts)||!Number.isFinite(f.max_pair_error_A)||f.max_pair_error_A<0||f.max_pair_error_A>q.pair_tolerance_A)return null;const k=String(f.counts);frequency.set(k,1+(frequency.get(k)||0));}
   else if(f.verified!==false||f.counts!==null||!f.reason)return null;
   if(variable){if(!Number.isSafeInteger(f.compatible_unit_vectors)||f.compatible_unit_vectors<1||f.compatible_unit_vectors>f.compatible_pool_rows||f.compatible_pool_rows>q.pool_size)return null;
    if(f.compatible_unit_vectors===1){if(!Array.isArray(f.unit_counts)||f.unit_counts.length!==q.formula_matrix.length||!f.unit_counts.every((n:number)=>Number.isSafeInteger(n)&&n>=0))return null;
     if(f.expected_counts&&!f.expected_counts.every((c:number,j:number)=>c===f.unit_counts.reduce((s:number,x:number,k:number)=>s+x*q.formula_matrix[k][j],0)))return null;
    }else if(f.unit_counts!==null)return null;
   }
  }
  if(variable){for(const row of q.observed_compositions){const k=String(row.counts);if(!counts(row.counts)||frequency.get(k)!==row.frames)return null;frequency.delete(k);}if(frequency.size)return null;}
  return q;
 }catch{return null;}
}
