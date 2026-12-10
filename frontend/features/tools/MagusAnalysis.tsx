import {magusText} from '../../ui/magus-text';
import Notice from '../../ui/Notice';
import {useEffect,useRef,useState} from 'react';
import {t} from '../../ui/i18n';
import type {MagusGenerationReport} from '../../../contracts/dto/runs';

type Params=Record<string,string|number|boolean>;
export function analysisFiles(generations:unknown,prior:Record<string,string>={},ports=false){
 const count=Number(generations);if(!Number.isInteger(count)||count<1||count>127)throw Error('Invalid MAGUS generation count');
 return Object.fromEntries(['good',...Array.from({length:count},(_,i)=>`raw${i+1}`)].map(port=>{const name=ports?port:`results/${port}.traj`;return [name,prior[name]||''];}));
}
export function AnalysisOptions({params,change,disabled}:{params:Params;change:(p:Params)=>void;disabled?:boolean}){
 return <fieldset disabled={disabled}><legend>{magusText('copy.469cb82ef9c8')}</legend><label>{magusText('copy.10ce5f233815')}<input type="number" required min={1} max={127} value={Number(params.generations)||''} onChange={e=>{const n=e.currentTarget.valueAsNumber;if(Number.isInteger(n)&&n>=1&&n<=127)change({...params,generations:n});}}/></label>
 <label><input type="checkbox" checked={params.excel===true} onChange={e=>change({...params,excel:e.currentTarget.checked})}/>{magusText('copy.d0d2f2803a2e')}</label>
 <label><input type="checkbox" checked={params.plot===true} onChange={e=>change({...params,plot:e.currentTarget.checked,labels:e.currentTarget.checked?String(params.labels||''):''})}/>{magusText('copy.471d431769ba')}</label>
 {params.plot&&<label>{magusText('copy.662c79af7c4d')}<input value={String(params.labels||'')} onChange={e=>change({...params,labels:e.currentTarget.value})}/></label>}</fieldset>;
}
type PlotFile={text?:string;name:string;size:number;offset?:number};
type PlotRead=()=>Promise<PlotFile>;
export async function readLocalPlot(page:(offset:number)=>Promise<PlotFile>){
 const name='generation-statistics.svg';let offset=0,size:number|undefined;const chunks:string[]=[];
 do{const next=await page(offset);if(next.name!==name||typeof next.text!=='string'||!Number.isSafeInteger(next.size)||next.size<=0||next.size>2*1024*1024||(size!==undefined&&next.size!==size)||!Number.isSafeInteger(next.offset)||Number(next.offset)<=offset||Number(next.offset)>next.size)throw Error(magusText('copy.583b3343fabe'));size=next.size;offset=next.offset!;chunks.push(next.text);}while(offset<size);
 return {text:chunks.join(''),name,size};
}
function NativePlot({digest,size,read}:{digest:string;size:number;read:PlotRead}){
 const [image,setImage]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),epoch=useRef(0);
 useEffect(()=>()=>{epoch.current++;},[]);
 async function show(){const seq=++epoch.current;setBusy(true);setError('');try{const v=await read();if(seq!==epoch.current)return;const text=v.text;
  if(typeof text!=='string'||v.size!==size||size>2*1024*1024)throw Error(magusText('copy.583b3343fabe'));const bytes=new TextEncoder().encode(text);
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');if(bytes.length!==size||hash!==digest)throw Error(magusText('copy.56436464e6dd'));
  if(seq===epoch.current)setImage('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(text));
 }catch(e){if(seq===epoch.current)setError(e instanceof Error?e.message:String(e));}finally{if(seq===epoch.current)setBusy(false);}}
 return <div>{image?<img data-testid="magus-native-generation-plot" alt={magusText('copy.ed9ec47ef08b')} src={image} style={{maxWidth:'100%',height:'auto'}}/>:<button className="button" type="button" disabled={busy} onClick={()=>void show()}>{magusText('copy.3fa9d9fe5e5c')}</button>}{error&&<Notice compact severity="error">{error}</Notice>}</div>;
}
export function GenerationStatistics({report:r,readPlot}:{report:MagusGenerationReport;readPlot?:PlotRead}){
 const plot=r.outputs['generation-statistics.svg'];return <section data-testid="magus-generation-report"><h4>{magusText('copy.469cb82ef9c8')}</h4><table><caption>{magusText('copy.c65268b6032f')} (eV/atom)</caption><thead><tr>{[magusText('copy.1134b29b83de'),magusText('copy.e641c2cede67'),magusText('copy.87d0fada6661'),magusText('copy.6de457ca4e85'),magusText('copy.c3b5e33b5959')].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{r.rows.map(row=><tr key={row.generation}><td>{row.generation}</td><td>{row.frames}</td><td>{row.mean}</td><td>{row.min}</td><td>{row.max}</td></tr>)}</tbody></table>
 <p>{magusText('copy.dde3a1c39697')} · {r.best.energy} eV<br/>{r.best.formula} · {r.best.origin} · {r.best.space_group} · good.traj [{r.best.frame_index+1} / {r.inputs.good.frames}]</p>{plot&&readPlot&&<NativePlot key={plot.sha256} digest={plot.sha256} size={plot.size} read={readPlot}/>}</section>;
}
export function collectedAnalysis(text:unknown,snapshots:{name:string;sha256:string}[],files:{name:string;sha256:string}[]):MagusGenerationReport|null{
 if(typeof text!=='string'||text.length>512*1024)return null;
 try{const r=JSON.parse(text) as MagusGenerationReport,rows=r.rows,inputs=r.inputs,outs=r.outputs;if(r.mode!=='analyze'||!Array.isArray(rows)||!rows.length||rows.length>127||snapshots.length!==rows.length+1||Object.keys(inputs).length!==snapshots.length)return null;
 const good=inputs.good;for(const [port,item] of Object.entries(inputs))if(item.name!==`results/${port}.traj`||!Number.isInteger(item.frames)||item.frames<1||!snapshots.some(s=>s.name===item.name&&s.sha256===item.sha256))return null;
 if(!rows.every((v,i)=>v.generation===i+1&&v.frames===inputs[`raw${i+1}`]?.frames&&[v.mean,v.min,v.max].every(Number.isFinite))||!Number.isFinite(r.best.energy)||!Number.isInteger(r.best.frame_index)||r.best.frame_index<0||r.best.frame_index>=good.frames||![r.best.origin,r.best.formula,r.best.space_group].every(v=>typeof v==='string'))return null;
 if(!outs['generation-native.txt']||!Object.entries(outs).every(([name,v])=>files.some(f=>f.name==='simulation/'+name&&f.sha256===v.sha256)))return null;return r;
 }catch{return null;}
}
