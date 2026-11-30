import {useState} from 'react';
import type {MagusTernary} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

type FormProps={params:Record<string,unknown>;change:(p:Record<string,unknown>)=>void;disabled:boolean;inputs:Record<string,string>;bind:(v:Record<string,string>)=>void;queued?:boolean;manifest?:boolean};
export function TernaryOptions({params,change,disabled,inputs,bind,queued=false,manifest=false}:FormProps){
 const elements=Array.isArray(params.boundary)?params.boundary:['','',''];
 function boundary(values:string[]){
  const next:Record<string,unknown>={...params,boundary:values};
  if(!queued&&(params.phase_hull||values.length!==3||values.some(s=>s&&!/^[A-Z][a-z]?$/.test(s)))){delete next.ternary_hull;next.phase_hull=true;}
  change(next);
 }
 return <fieldset disabled={disabled}><legend>{t('焓凸包与结构导出（2–4 个端元）')}</legend><p>{t('输入须含每个端元的参考结构；各帧的每原子焓应使用相同计算方法、能量参照和压力。')}</p>
 <label>{t('端元数')}<select value={elements.length} onChange={e=>boundary(Array.from({length:Number(e.currentTarget.value)},(_,i)=>elements[i]??''))}>{[2,3,4].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
 <div className="form-row">{elements.map((s,i)=><label key={i}>{t('端元化学式')} {i+1}<input required maxLength={64} value={String(s)} onChange={e=>boundary(elements.map((v,k)=>k===i?e.currentTarget.value:v))}/></label>)}</div>
 <label>{t('显示结构数')}<input type="number" min={1} max={256} value={Number(params.show_number)||''} onChange={e=>change({...params,show_number:e.currentTarget.valueAsNumber||0})}/></label><label><input type="checkbox" checked={params.reverse===true} onChange={e=>change({...params,reverse:e.currentTarget.checked})}/>{t('逆序显示')}</label><label><input type="checkbox" checked={params.save===true} onChange={e=>change({...params,save:e.currentTarget.checked})}/>{t('导出所示结构的 POSCAR')}</label>{!manifest&&<button className="button" type="button" disabled={Object.keys(inputs).length>=16} onClick={()=>{let i=2;while(Object.hasOwn(inputs,`batch-${i}.traj`))i++;bind({...inputs,[`batch-${i}.traj`]:''});}}>{t('添加轨迹')}</button>}</fieldset>;
}

function valid(q:MagusTernary){
 const dim=q?.mode==='binary-summary'?2:q?.mode==='ternary-summary'?3:q?.mode==='quaternary-summary'?4:0;
 if(!dim||!Array.isArray(q.elements)||q.elements.length!==dim||!q.elements.every(s=>typeof s==='string'&&s.length>0&&s.length<=64))return false;
 const sizes=q.atoms_per_unit;
 if(sizes===undefined?dim===4||q.elements.some(s=>!/^[A-Z][a-z]?$/.test(s)):!Array.isArray(sizes)||sizes.length!==dim||sizes.some(n=>!Number.isInteger(n)||n<=0||n>256))return false;
 return Array.isArray(q.rows)&&q.rows.length>0&&q.rows.length<=256&&Number.isInteger(q.shown)&&q.shown>0&&q.shown<=q.rows.length&&q.rows.every((r,i)=>r&&r.rank===i+1&&typeof r.formula==='string'&&typeof r.source==='string'&&Number.isInteger(r.frame)&&r.frame>=0&&Array.isArray(r.counts)&&r.counts.length===dim&&r.counts.every(v=>Number.isInteger(v)&&v>=0&&v<=256)&&r.counts.some(v=>v>0)&&[r.enthalpy,r.formation,r.native_ehull,r.raw_ehull].every(Number.isFinite)&&typeof r.vertex==='boolean')&&Array.isArray(q.facets_by_rank)&&q.facets_by_rank.length>0&&q.facets_by_rank.every(f=>Array.isArray(f)&&f.length===dim&&new Set(f).size===dim&&f.every(k=>Number.isInteger(k)&&k>0&&k<=q.rows.length&&q.rows[k-1].vertex));
}

type Row=MagusTernary['rows'][number];
function fractions(counts:number[]){const total=counts.reduce((a,b)=>a+b,0);return counts.map(v=>v/total);}
function PhasePlot({q}:{q:MagusTernary}){
 const [view,setView]=useState(3),dim=q.elements.length,binary=dim===2,labels=[t('二元焓凸包'),t('三元焓凸包'),t('四端元焓凸包')];
 const corners=[[36,214],[266,214],[151,25]];if(dim===4)corners.splice(view,0,[138,147]);
 const hs=q.rows.map(r=>r.formation),lo=Math.min(0,...hs),hi=Math.max(0,...hs);
 const point=(r:Row)=>{
  if(binary)return [44+222*fractions(r.counts)[1],lo===hi?126:212-178*(r.formation-lo)/(hi-lo)];
  const w=fractions(r.counts.map((c,i)=>c*(q.atoms_per_unit?.[i]??1)));
  return [0,1].map(k=>w.reduce((sum,f,i)=>sum+f*corners[i][k],0));
 };
 const pts=q.rows.map(point),edges=new Set<number>(),lines:string[]=[];
 for(const face of q.facets_by_rank){for(let i=0;i<dim;i++)for(let j=0;j<i;j++){
  const a=Math.min(face[i],face[j])-1,b=Math.max(face[i],face[j])-1,key=a*256+b;
  if(!edges.has(key)){edges.add(key);lines.push(`M${pts[a]}L${pts[b]}`);}
 }}
 return <>{dim===4&&<label>{t('投影到图内的端元')}<select value={view} onChange={e=>setView(Number(e.currentTarget.value))}>{q.elements.map((s,i)=><option key={i} value={i}>{s}</option>)}</select></label>}
 <svg role="img" aria-label={labels[dim-2]} viewBox="0 0 310 260" width="310" style={{maxWidth:'100%'}}>{binary&&<g fill="currentColor" fontSize="10"><path d="M44 28 V212 H266" fill="none" stroke="currentColor"/><text x="3" y="14">ΔH (eV/atom)</text><text x="0" y={hi===lo?126:35}>{hi.toPrecision(3)}</text>{hi!==lo&&<text x="0" y="212">{lo.toPrecision(3)}</text>}<text x="44" y="230">0</text><text x="266" y="230">1</text><text x="155" y="248" textAnchor="middle">x({q.elements[1]}) · {t('化学式单元分数')}</text></g>}
 <path data-testid="phase-hull-edges" d={lines.join(' ')} fill="none" stroke="currentColor" opacity="0.65"/>{q.rows.map((r,i)=><circle key={r.rank} cx={pts[i][0]} cy={pts[i][1]} r={r.vertex?4:2.5} fill={r.vertex?'#48a88b':'#eaa352'}><title>{r.formula} · {r.source} [{r.frame+1}] · {r.counts.join(':')} · Ehull {r.raw_ehull.toFixed(6)} eV/atom</title></circle>)}{!binary&&corners.map(([x,y],i)=><text key={i} x={x} y={y+(y>180?20:-7)} fill="currentColor" textAnchor="middle">{q.elements[i]}</text>)}</svg>{dim===4&&<p>{t('线段为原生下凸包四面体的投影；图中交叉不表示两相共存。')}</p>}</>;
}

export function TernaryResults({report:q}:{report:MagusTernary}){
 if(!valid(q))return null;
 const labels=[t('二元焓凸包'),t('三元焓凸包'),t('四端元焓凸包')];
 return <section data-testid={q.mode==='ternary-summary'?'ternary-results':q.mode==='binary-summary'?'binary-phase-results':'quaternary-phase-results'}><h4>{q.elements.join('–')} · {labels[q.elements.length-2]}</h4><p>{t('凸包仅使用所选轨迹。MAGUS 将低于 1 meV/atom 的凸包上方焓显示为零；表中另列未截断值。')}</p>
 <PhasePlot q={q}/><p>{t('结构数')} {q.rows.length} · {t('显示结构数')} {q.shown} · {t('凸包顶点')} {q.rows.filter(r=>r.vertex).length}</p><div style={{overflowX:'auto'}}><table style={{borderSpacing:'10px 4px',textAlign:'left'}}><thead><tr>{['排名','来源 / 帧','化学式','端元单元数','H','ΔH (ref)','Ehull (MAGUS)','Ehull (LP)','POSCAR'].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{q.rows.slice(0,q.shown).map(r=><tr key={r.rank}><td>{r.rank}</td><td>{r.source} [{r.frame+1}]</td><td>{r.formula}</td><td>{r.counts.join(' : ')}</td><td>{r.enthalpy.toFixed(6)}</td><td>{r.formation.toFixed(6)}</td><td>{r.native_ehull.toFixed(6)}</td><td>{r.raw_ehull.toFixed(6)}</td><td>{r.export??'—'}</td></tr>)}</tbody></table></div><small>{t('焓以 eV/atom 计；ΔH 相对于所选端元各自的最低每原子焓。')}</small></section>;
}

type File={name:string;run_id:string;project_id:string;sha256:string;size:number};
type Run={id:string;project_id:string;engine:string;status:string;command:string[];snapshots:{name:string;sha256:string;size:number}[];bound_invocation?:{owner?:{kind?:string;activation_id?:string};version?:{activation_id?:string;tool_executable?:string;magus_phase?:Record<string,string|null>}}};
export function collectedPhase(text:string,run:Run,files:File[]):MagusTernary|null{
 try{
  const q=JSON.parse(text),bound=run.bound_invocation,rt=bound?.version?.magus_phase,owned=(n:string)=>files.find(f=>f.project_id===run.project_id&&f.run_id===run.id&&f.name==='simulation/'+n);
  if(run.status!=='succeeded'||run.engine!=='private.magus-summary-phase'||bound?.owner?.kind!=='magus-job'||!bound.owner.activation_id||bound.owner.activation_id!==bound.version?.activation_id||run.command.length!==4||run.command[1]!==bound.version?.tool_executable||run.command[2]!=='queue'||!rt||!valid(q)||!owned('phase-summary.json')||!owned('phase-runtime.json'))return null;
  const archive=owned('phase-diagram-files.zip');if(!archive||q.archive?.name!=='phase-diagram-files.zip'||q.archive.sha256!==archive.sha256||q.archive.size!==archive.size)return null;
  const p=JSON.parse(run.command[3]);if(Object.keys(q.options).length!==Object.keys(p).length||Object.keys(p).some(k=>JSON.stringify(q.options[k])!==JSON.stringify(p[k]))||JSON.stringify(q.elements)!==JSON.stringify(p.boundary)||q.shown!==Math.min(p.show_number??100,q.rows.length)||!Object.keys(rt).length||Object.keys(rt).some(k=>q.runtime?.[k]!==rt[k])||Object.keys(q.inputs).length!==run.snapshots.length||!run.snapshots.every(s=>q.inputs[s.name]?.sha256===s.sha256&&q.inputs[s.name]?.size===s.size))return null;
  if(!q.rows.every((r:Row)=>Object.hasOwn(q.inputs,r.source)&&r.export===(p.save&&r.rank<=q.shown?`export/POSCAR_${r.rank}.vasp`:null)))return null;
  return q;
 }catch{return null;}
}
