import {magusText} from '../../ui/magus-text';
import type {MagusLayerGeometry} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

type Asset={name:string;sha256:string;run_id:string;project_id:string};
export function collectedLayer(run:any,assets:Asset[],text:string):MagusLayerGeometry|null{
 try{
  const receipt=JSON.parse(text),v=receipt.output_validation,q=v?.layer_geometry,rt=receipt.magus_layer,expected=run.bound_invocation?.version?.magus_layer,cmd=run.command;
  if(run.status!=='succeeded'||run.engine!=='private.magus-generate-layer-pool'||cmd?.length!==6||cmd[2]!=='generate-layer-pool'||receipt.status!=='passed'||receipt.native_exit_code!==0||receipt.source_commit!=='eff10ec6c1edf641b57fc320883f01ae21b51e5c'||receipt.function!=='generate'||v?.status!=='passed'||v.path!=='gen.traj')return null;
  const n=Number(cmd[3]),workers=Number(cmd[4]),chunk=Number(cmd[5]),args=['generate','-i','config.yaml','-n',cmd[3],'-j',cmd[4],...(workers>1&&chunk>0?['--chunk-size',cmd[5]]:[]),'--formula-pool','formula-pool.txt'];
  if(JSON.stringify(args)!==JSON.stringify(receipt.argv)||!expected||!['ase','gensym','spglib','sha256'].every(k=>expected[k]&&expected[k]===rt?.[k])||q?.spglib!==rt.spglib||q.generator!=='LayerSPGGenerator'||q.mode!=='atomic-layer-generate'||q.pool!=='formula-pool.txt')return null;
  const files=v.artifacts,owned=(name:string)=>assets.find(a=>a.name==='simulation/'+name&&a.run_id===run.id&&a.project_id===run.project_id)?.sha256;
  for(const name of ['config.yaml','formula-pool.txt','gen.traj','log.txt','layer-geometry.json','layer-runtime.json','generation-workers.json','magus-frames.jsonl']){const h=owned(name);if(!h||h!==files?.[name]?.sha256)return null;}
  for(const name of ['config.yaml','formula-pool.txt','gen.traj','log.txt'])if(q.files?.[name]?.sha256!==owned(name))return null;
  for(const name of ['config.yaml','formula-pool.txt'])if(run.snapshots?.find((s:{name:string})=>s.name===name)?.sha256!==owned(name))return null;
  if(receipt.generation?.workers!==workers||receipt.generation.written!==n||receipt.generation.pool_sha256!==owned(q.pool)||!Number.isSafeInteger(n)||n<1||n>1000||q.frames?.length!==n||v.frames!==n||!['plane','layer'].includes(q.group_family)||!Array.isArray(q.group_numbers)||!q.group_numbers.length)return null;
  if(!q.frames.every((f:any,i:number)=>f.frame===i&&typeof f.formula==='string'&&[f.area_A2,f.height_A,f.thickness_A,f.gap_A].every(Number.isFinite)&&Math.abs(f.height_A-f.thickness_A-f.gap_A)<1e-6))return null;
  return q;
 }catch{return null;}
}

export default function LayerGeometry({report:q}:{report:MagusLayerGeometry}){
 if(q.mode!=='atomic-layer-generate'||!['plane','layer'].includes(q.group_family)||!q.frames?.length||!q.frames.every(f=>[f.area_A2,f.height_A,f.thickness_A,f.gap_A].every(Number.isFinite)))return null;
 return <section data-testid="magus-layer-geometry"><h4>{magusText('copy.73aee27d575c')}</h4><p>{t(q.group_family==='plane'?magusText('copy.7364ddf8d14a'):magusText('copy.e2284edf8c2e'))} · {q.group_numbers.join(', ')}　{magusText('copy.a13de9d14b05')} · {q.cell_height_setting_A} Å</p>
 <p>{magusText('copy.5877a55ced48')} spglib {q.spglib} · {magusText('copy.4249c8e935d2')} {q.symprec_A} Å</p>
 <div style={{overflow:'auto',maxHeight:'24rem'}}><table style={{borderSpacing:'12px 4px',textAlign:'left'}}><thead><tr>{[magusText('copy.b9d33622822b'),magusText('copy.543f71de8497'),magusText('copy.2cb152326505'),magusText('copy.c10181ba3c19'),magusText('copy.b7feb8997c9c'),magusText('copy.d77c0200ebdb')].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.formula}</td><td>{f.area_A2.toFixed(4)}</td><td>{f.thickness_A.toFixed(4)}</td><td>{f.gap_A.toFixed(4)}</td><td>{f.detected_layer_group?`${f.detected_layer_group} · ${f.symbol}`:magusText('copy.52e83fa75e7e')}</td></tr>)}</tbody></table></div></section>;
}
