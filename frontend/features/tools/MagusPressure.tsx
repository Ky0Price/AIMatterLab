import {magusText} from '../../ui/magus-text';
import type {MagusPressure} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

type Paths=Record<string,string>;
type Params=Record<string,unknown>;
export function PressureOptions({params,inputs,disabled,change}:{params:Params;inputs:Paths;disabled:boolean;change:(i:Paths,p:Params)=>void}){
 const model=Object.keys(inputs).some(n=>n.endsWith('/lj.yaml'))?'lj':'emt';
 return <fieldset disabled={disabled}><legend>{magusText('copy.f3fe78c28b60')}</legend><label>{magusText('copy.dd4ea2ecd47e')}<select aria-label="Pressure calculator" value={model} onChange={e=>{const next=e.currentTarget.value;change({'config.yaml':inputs['config.yaml']??'','structures.traj':inputs['structures.traj']??'',[`inputFold/${next.toUpperCase()}/${next}.yaml`]:''},params);}}><option value="emt">EMT</option><option value="lj">Lennard–Jones</option></select></label><label>{magusText('pressure.option')}<input type="number" step="1" value={typeof params.pressure==='number'?params.pressure:''} onChange={e=>{const p={...params};if(e.currentTarget.value==='')delete p.pressure;else p.pressure=e.currentTarget.valueAsNumber;change(inputs,p);}}/></label><p>{magusText('copy.6c6c01a3bd07')}</p></fieldset>;
}
const names:Record<string,string>={default:'默认值',config:'顶层配置',cli:'命令行',stage:'计算器阶段',emt_template:'EMT 模板'};
export function PressureResults({report:q}:{report:MagusPressure}){
 if(q.mode!=='pressure-scf'||!q.frames?.length)return null;
 return <section data-testid="pressure-results"><h4>{q.calculator.toUpperCase()} · {magusText('copy.f3fe78c28b60')}</h4><p>{magusText('copy.a3fd97329088')} · <strong>{q.observed.pressure_GPa} GPa</strong> ({t(names[q.source])})</p><p>{q.chain.map(x=>`${t(names[x.source])}: ${x.pressure_GPa} GPa`).join(' → ')}</p><div style={{overflowX:'auto'}}><table style={{borderSpacing:'10px 3px',textAlign:'left'}}><thead><tr>{[magusText('copy.b9d33622822b'),magusText('copy.543f71de8497'),'N','V (Å³)','E (eV)','PV (eV)','H/N (eV/atom)','Pint (GPa)'].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.formula}</td><td>{f.natoms}</td><td>{f.volume_A3.toFixed(4)}</td><td>{f.energy_eV.toFixed(7)}</td><td>{f.pv_eV.toFixed(7)}</td><td>{f.enthalpy_eV_atom.toFixed(7)}</td><td>{f.internal_pressure_GPa.toFixed(5)}</td></tr>)}</tbody></table></div><p>{magusText('copy.e183f71c2abf')}</p></section>;
}
