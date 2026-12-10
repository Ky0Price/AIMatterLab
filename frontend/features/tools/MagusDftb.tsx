import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusDftb} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';
type Inputs=Record<string,string>;
export function DftbInputs({inputs,disabled,change,native=false}:{inputs:Inputs;disabled:boolean;change:(i:Inputs)=>void;native?:boolean}){
 if(native)return null;
 const template=Object.keys(inputs).find(n=>n.endsWith('/dftb.yaml'));if(!template)return null;const base=template.slice(0,-9);const c=base+'C-C.skf',h=base+'H-H.skf';
 return <label>{magusText('copy.4e4fdeab5e7a')}<select aria-label="DFTB elements" disabled={disabled} value={c in inputs&&h in inputs?'HC':c in inputs?'C':'H'} onChange={e=>{const symbols=[...e.currentTarget.value],next=Object.fromEntries(Object.entries(inputs).filter(([n])=>!n.endsWith('.skf')));for(const x of symbols)for(const y of symbols){const n=`${base}${x}-${y}.skf`;next[n]=inputs[n]??'';}change(next);}}><option value="HC">H + C</option><option value="C">C</option><option value="H">H</option></select></label>;
}
export function DftbResults({report:q}:{report:MagusDftb}){
 return <section data-testid="dftb-results"><h4>DFTB+ {q.version} · SCC</h4><p>k: {q.kpts.join(' × ')} · SCC ≤ {q.scc_tol.toExponential()} · P = {q.pressure_GPa} GPa</p><div style={{overflowX:'auto'}}><table style={{textAlign:'left',borderSpacing:'9px 3px'}}><thead><tr>{[magusText('copy.b9d33622822b'),magusText('copy.543f71de8497'),'E (eV)','Fmax (eV/Å)',magusText('copy.8ee7effba1ec'),magusText('copy.11ae50144739'),magusText('copy.70875ab03ee4')].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.formula}</td><td>{f.energy_eV.toFixed(7)}</td><td>{f.max_force_eV_A.toFixed(6)}</td><td>{f.iterations}</td><td>{f.scc_error.toExponential(2)}</td><td>{f.sampled_gap_eV?.toFixed(5)??'—'}</td></tr>)}</tbody></table></div><p>{magusText('copy.4248c70d2652')}</p><Disclosure summary={<> {magusText('copy.3f9c8e1772d7')}</>}>{q.frames.map(f=><p key={f.frame}>{f.frame+1} · {f.charges_e.map(x=>x.toFixed(6)).join(', ')} e</p>)}{Object.entries(q.sk_files).map(([name,digest])=><p key={name}>{name} · <code>{digest}</code></p>)}</Disclosure></section>;
}
