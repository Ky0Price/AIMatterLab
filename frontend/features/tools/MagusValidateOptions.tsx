import {t} from '../../ui/i18n';
type Params=Record<string,unknown>;type Inputs=Record<string,string>;
export default function MagusValidateOptions({params,inputs,disabled,change,fixedPorts=false,manifestInputs=false}:{params:Params;inputs:Inputs;disabled:boolean;fixedPorts?:boolean;manifestInputs?:boolean;change:(p:Params,i:Inputs)=>void}){
 const target=String(params.target??'search');
 function option(key:string,value:unknown){const p={...params};if(value===undefined)delete p[key];else p[key]=value;change(p,inputs);}
 function select(next:string){const i={...inputs};if(next==='calculate'){i['structures.traj']??='';delete i['formula-pool.txt'];}else{delete i['structures.traj'];if(next==='generate')for(const n of Object.keys(i))if(n.startsWith('inputFold/'))delete i[n];}change({target:next},i);}
 return <fieldset disabled={disabled}><legend>{t('原生输入预检')}</legend><label>target<select disabled={fixedPorts} value={target} onChange={e=>select(e.currentTarget.value)}>{['generate','calculate','search'].map(s=><option key={s}>{s}</option>)}</select></label>
 {target==='search'&&['use_ml','use_parallel','restart','use_smfr'].map(k=><label key={k}><input type="checkbox" checked={params[k]===true} onChange={e=>option(k,e.currentTarget.checked||undefined)}/>{'--'+k.replaceAll('_','-')}</label>)}
 {target==='calculate'&&<label>--mode<select value={String(params.mode??'')} onChange={e=>option('mode',e.currentTarget.value||undefined)}><option value="">—</option><option>scf</option><option>relax</option></select></label>}
 {(target==='generate'?['number','num_workers','chunk_size']:target==='calculate'?['pressure']:[]).map(k=><label key={k}>{'--'+k.replaceAll('_','-')}<input type="number" step="1" min={k==='pressure'?undefined:1} value={typeof params[k]==='number'?String(params[k]):''} onChange={e=>option(k,e.currentTarget.value===''?undefined:e.currentTarget.valueAsNumber)}/></label>)}
 {target!=='search'&&<label>--output-file<input value={String(params.output_file??'')} onChange={e=>option('output_file',e.currentTarget.value||undefined)}/></label>}
 {target!=='calculate'&&!manifestInputs&&<label><input type="checkbox" disabled={fixedPorts} checked={'formula-pool.txt' in inputs} onChange={e=>{const next={...inputs};if(e.currentTarget.checked)next['formula-pool.txt']??='';else delete next['formula-pool.txt'];change(params,next);}}/>--formula-pool</label>}</fieldset>;
}
