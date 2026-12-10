import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusBinaryHull} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

type CollectedAsset={name:string;sha256:string;run_id:string;project_id:string};
export function collectedBinaryHull(run:any,assets:CollectedAsset[],text:string):MagusBinaryHull|null{
 try{
  const receipt=JSON.parse(text),out=receipt.output_validation,q=out?.binary_hull,expected=run.bound_invocation?.version?.magus_binary_hull,actual=receipt.magus_binary_hull;
  if(run.engine!=='private.magus-search-binary-emt'||run.status!=='succeeded'||run.command?.[2]!=='search-binary-emt'||receipt.status!=='passed'||receipt.function!=='search'||receipt.native_exit_code!==0||out?.status!=='passed'||q?.mode!=='binary-emt-hull'||receipt.source_commit!=='eff10ec6c1edf641b57fc320883f01ae21b51e5c')return null;
  if(JSON.stringify(receipt.argv)!==JSON.stringify(['search','-i','config.yaml','--formula-pool','formula-pool.txt'])||!expected||!['ase','scipy','numpy','sha256'].every(k=>expected[k]&&actual?.[k]===expected[k]))return null;
  const snapshot=(name:string)=>run.snapshots?.find((s:{name:string})=>s.name===name)?.sha256;
  if(q.template!=='inputFold/EMT/emt.yaml'||!q.pool_sha256||q.pool_sha256!==snapshot('formula-pool.txt')||!q.config_sha256||q.config_sha256!==snapshot('config.yaml')||!q.template_sha256||q.template_sha256!==snapshot(q.template))return null;
  const same=(name:string)=>assets.some(a=>a.name==='simulation/'+name&&a.run_id===run.id&&a.project_id===run.project_id&&!!a.sha256&&a.sha256===out.artifacts?.[name]?.sha256);
  const n=q.generations?.length;if(!Number.isSafeInteger(n)||!n||out.path!==`results/gen${n}.traj`||!['final-generation.traj','binary-runtime.json','binary-hull.json','binary-hull-files.zip'].every(same)||q.files?.[out.path]!==out.artifacts['final-generation.traj'].sha256)return null;
  if(!Array.isArray(q.symbols)||q.symbols.length!==2||!Array.isArray(q.vertices)||!q.vertices.length||!q.vertices.every((p:number[])=>p?.length===2&&p.every(Number.isFinite))||!Array.isArray(q.pooled)||!q.pooled.length||!q.pooled.every((p:any)=>typeof p?.id==='string'&&[p.fraction,p.enthalpy,p.pooled_ehull,p.max_force].every(Number.isFinite)&&(q.sampled_both_endmembers?Number.isFinite(p.formation_enthalpy):p.formation_enthalpy===null)))return null;
  if(!q.generations.every((g:any,i:number)=>g?.generation===i+1&&Array.isArray(g.best)&&Array.isArray(g.good)&&g.good.every((p:any)=>typeof p?.id==='string'&&Number.isFinite(p.native_ehull)&&Number.isFinite(p.max_force))))return null;
  return q;
 }catch{return null;}
}

export default function BinaryHullResults({report:r}:{report:MagusBinaryHull}){
 if(r.mode!=='binary-emt-hull'||r.symbols?.length!==2||!r.pooled?.length||!r.vertices?.length||!r.generations?.length)return null;
 const data=r.pooled,x=(fraction:number)=>60+fraction*480;
 let lo=Infinity,hi=-Infinity;for(const p of data){lo=Math.min(lo,p.enthalpy);hi=Math.max(hi,p.enthalpy);}
 const y=(h:number)=>150-125*(h-lo)/(hi-lo||1),pooled=new Map(data.map(p=>[p.id,p]));
 return <section data-testid="binary-hull-results"><h4>{r.symbols.join('–')} · {magusText('copy.0d5c926cb833')}</h4>
  <p>{magusText('copy.f0af9a6e2f3c')} · P = {r.pressure_GPa} GPa · {magusText('copy.9f7b922ff048')} {data.length}</p>
  <svg role="img" aria-label={magusText('copy.aaa806191810')} viewBox="0 0 585 200" style={{width:'100%',maxWidth:590}}>
   <path d="M60 20 V155 H540" fill="none" stroke="currentColor" opacity=".55"/>
   <g fill="currentColor" fontSize="11"><text x="60" y="13">H (eV/atom)</text><text x="10" y="30">{hi.toFixed(3)}</text><text x="10" y="153">{lo.toFixed(3)}</text><text x="60" y="171">0</text><text x="296" y="171">0.5</text><text x="536" y="171">1</text><text x="300" y="192" textAnchor="middle">{r.symbols[1]} · {magusText('copy.89da6080220d')}</text></g>
   <polyline fill="none" stroke="currentColor" strokeWidth="2" points={r.vertices.map(([f,h])=>`${x(f)},${y(h)}`).join(' ')}/>
   {data.map(p=><circle key={p.id} cx={x(p.fraction)} cy={y(p.enthalpy)} r="3.5" fill="#a98aff"><title>{p.id} · {p.formula} · {p.enthalpy.toFixed(6)} eV/atom</title></circle>)}
  </svg>
  <p>{t(r.sampled_both_endmembers?magusText('copy.498db91b18a8'):magusText('copy.36f3ca615d3a'))}</p>
  <p>{magusText('copy.ab2ca6135b5e')}</p>
  {r.generations.map(g=><Disclosure key={g.generation} summary={<> {magusText('copy.1134b29b83de')} {g.generation} · {magusText('copy.7b3fa5f186fd')} {g.best.join(', ')}</>}><p>{magusText('copy.e3734880968f')} · {g.returned} / {g.proposed}　Fmax &lt; {r.eps_eV_A} eV/Å</p>
   {g.artificial_reference_calls>0&&<p>{magusText('copy.b93b96bac8ca')} × {g.artificial_reference_calls}</p>}
   <div style={{overflowX:'auto'}}><table style={{borderSpacing:'12px 4px',textAlign:'left'}}><caption>{magusText('copy.ffcfea1dc5d5')}</caption><thead><tr>{[magusText('copy.9eacb07d1f60'),magusText('copy.543f71de8497'),magusText('copy.e1479a0c35f9'),magusText('copy.22355a62fe8c'),...(r.sampled_both_endmembers?[magusText('copy.f75b962a2ed2')]:[]),magusText('copy.2cbaefefda8b')].map(k=><th key={k}>{t(k)}</th>)}</tr></thead>
    <tbody>{g.good.map(p=>{const all=pooled.get(p.id);return <tr key={p.id}><td>{p.id}</td><td>{p.formula}</td><td>{p.native_ehull.toFixed(6)}</td><td>{all?.pooled_ehull.toFixed(6)??'—'}</td>{r.sampled_both_endmembers&&<td>{all?.formation_enthalpy?.toFixed(6)??'—'}</td>}<td>{t(p.max_force<r.eps_eV_A?magusText('copy.385242a10c4e'):magusText('copy.c71b72d10ea1'))}</td></tr>;})}</tbody></table></div></Disclosure>)}
 </section>;
}
