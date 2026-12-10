import {magusText} from '../../ui/magus-text';
import {AnalysisOptions} from './MagusAnalysis';

const operators='cutandsplice replaceball soft perm lattice ripple slip rotate rattle formula chainslide chainorder guestperiod guestmodulation'.split(' ');
type Params=Record<string,string|number|boolean>;
export default function MagusStructureOptions({kind,params,change,disabled=false,selectTool}:{kind:'mutate'|'tool';params:Params;change:(p:Params)=>void;disabled?:boolean;selectTool?:(mode:string)=>void}){
 if(kind==='tool')return <>{selectTool&&<label>{magusText('copy.ec2c1e31d169')}<select disabled={disabled} value={String(params.mode??'inputslab')} onChange={e=>selectTool(e.currentTarget.value)}><option value="analyze">{magusText('copy.469cb82ef9c8')}</option><option value="inputslab">{magusText('copy.08a39eff56fe')}</option><option value="getslab">{magusText('copy.6d24b9b94959')}</option><option value="mine-substrate">{magusText('copy.a7b2b065fb80')}</option></select></label>}
  {params.mode==='analyze'?<AnalysisOptions params={params} change={change} disabled={disabled}/>:params.mode==='getslab'?<p>{magusText('copy.6fcfda34d472')}</p>:params.mode==='mine-substrate'?<p>{magusText('copy.98b149ffe135')}</p>:<label>{magusText('copy.e52634875487')}<input disabled={disabled} required value={String(params.slices??'')} onChange={e=>change({...params,slices:e.currentTarget.value})}/></label>}</>;
 const selected=String(params.operators??'').split(',').filter(Boolean);
 return <fieldset disabled={disabled} data-testid="magus-mutation-options"><legend>{magusText('copy.d71da9a99a1a')}</legend>
  <p>{magusText('copy.c472997e2759')}</p>
   <div className="resource-tool-grid">{operators.map(op=><label key={op}><input type="checkbox" value={op} checked={selected.includes(op)} onChange={e=>change({...params,operators:(e.currentTarget.checked?[...selected,op]:selected.filter(s=>s!==op)).join(',')})}/>{op}</label>)}</div>
  <label>{magusText('copy.c2b183de24ea')}<input type="number" min={1} max={1000} required value={Number(params.number)||''} onChange={e=>change({...params,number:Number(e.currentTarget.value)})}/></label>
 </fieldset>;
}
