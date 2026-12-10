import {magusText,magusOperationLabel} from '../../ui/magus-text';
type Params=Record<string,unknown>;type Inputs=Record<string,string>;
const searchOptions={use_ml:'validate.ml',use_parallel:'validate.parallel',restart:'validate.restart',use_smfr:'validate.smfr'};
const numericOptions:Record<string,string>={number:'editor.structureCount',num_workers:'validate.workers',chunk_size:'validate.chunks',pressure:'validate.pressure'};
export default function MagusValidateOptions({params,inputs,disabled,change,fixedPorts=false,manifestInputs=false}:{params:Params;inputs:Inputs;disabled:boolean;fixedPorts?:boolean;manifestInputs?:boolean;change:(p:Params,i:Inputs)=>void}){
 const target=String(params.target??'search');
 function option(key:string,value:unknown){const p={...params};if(value===undefined)delete p[key];else p[key]=value;change(p,inputs);}
 function select(next:string){const i={...inputs};if(next==='calculate'){i['structures.traj']??='';delete i['formula-pool.txt'];}else{delete i['structures.traj'];if(next==='generate')for(const n of Object.keys(i))if(n.startsWith('inputFold/'))delete i[n];}change({target:next},i);}
 return <fieldset disabled={disabled}><legend>{magusText('validate.title')}</legend><label>{magusText('validate.target')}<select disabled={fixedPorts} value={target} onChange={e=>select(e.currentTarget.value)}>{['generate','calculate','search'].map(s=><option key={s} value={s}>{magusOperationLabel(s)}</option>)}</select></label>
 {target==='search'&&Object.entries(searchOptions).map(([k,label])=><label key={k}><input type="checkbox" checked={params[k]===true} onChange={e=>option(k,e.currentTarget.checked||undefined)}/>{magusText(label)}</label>)}
 {target==='calculate'&&<label>{magusText('editor.calculateMode')}<select value={String(params.mode??'')} onChange={e=>option('mode',e.currentTarget.value||undefined)}><option value="">{magusText('validate.useConfig')}</option><option value="scf">{magusText('validate.scf')}</option><option value="relax">{magusText('copy.798c37b49099')}</option></select></label>}
 {(target==='generate'?['number','num_workers','chunk_size']:target==='calculate'?['pressure']:[]).map(k=><label key={k}>{magusText(numericOptions[k])}<input type="number" step="1" min={k==='pressure'?undefined:1} value={typeof params[k]==='number'?String(params[k]):''} onChange={e=>option(k,e.currentTarget.value===''?undefined:e.currentTarget.valueAsNumber)}/></label>)}
 {target!=='search'&&<label>{magusText('validate.output')}<input value={String(params.output_file??'')} onChange={e=>option('output_file',e.currentTarget.value||undefined)}/></label>}
 {target!=='calculate'&&!manifestInputs&&<label><input type="checkbox" disabled={fixedPorts} checked={'formula-pool.txt' in inputs} onChange={e=>{const next={...inputs};if(e.currentTarget.checked)next['formula-pool.txt']??='';else delete next['formula-pool.txt'];change(params,next);}}/>{magusText('validate.formulaPool')}</label>}</fieldset>;
}
