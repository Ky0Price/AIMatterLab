import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import {OptimizationTable,validOptimization} from './MagusOptimization';
import type {MagusMatterSim} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

export function magusCpu(run:{engine?:string;input_manifest?:string;parameters?:Record<string,unknown>;inputs?:Record<string,string>}){
 // The Worker determines the device from the expanded manifest and rechecks the project grant.
 if(run.engine==='magus.calculate'&&run.input_manifest!==undefined&&!run.parameters?.external_backend&&!run.parameters?.stage_chain&&!run.parameters?.mtp_shared&&!run.parameters?.dataset_plugin&&!run.parameters?.fit_plugin&&!run.parameters?.native_plugin&&!run.parameters?.chgnet_device)return false;
 if(run.parameters?.native_plugin)return run.parameters.model_device!=='cuda';
 return !!run.engine?.startsWith('magus.')&&!run.parameters?.train_nep&&!(run.engine==='magus.calculate'&&(run.parameters?.chgnet_device==='cuda'||run.parameters?.model_device==='cuda'))&&!(run.engine==='magus.calculate'&&Object.keys(run.inputs||{}).some(k=>k.endsWith('/mattersim_setting.yaml')&&Object.hasOwn(run.inputs||{},k.slice(0,k.lastIndexOf('/')+1)+'msim_pot.pth')));
}
export default function MatterSimResults({report:q}:{report:MagusMatterSim}){
 if(q.calculator!=='mattersim-noselect'||!['scf','relax'].includes(q.mode)||!q.frames?.length||!q.frames.every(f=>f.stress_eV_A3?.length===6&&[f.energy_eV,f.enthalpy_eV_atom,f.max_force_eV_A,...f.stress_eV_A3].every(Number.isFinite)))return null;
 if(q.mode==='relax'&&(typeof q.variable_cell!=='boolean'||!validOptimization(q.frames)))return null;
 const tableStyle={borderSpacing:'12px 4px',textAlign:'left' as const};
 return <section data-testid="mattersim-results"><h4>MatterSim {q.runtime.version} · {t(q.mode==='scf'?magusText('method.fixedSinglePoint'):q.variable_cell?magusText('copy.33dcdfef8da9'):magusText('copy.a70fc2b8bb33'))}</h4>
  <p>GPU {q.gpu_id} · {q.gpu_name} · PyTorch {q.runtime.torch}</p>
  <p>{magusText('copy.bed82867c1a0')} · {q.architecture} · {magusText('copy.78e5e297333b')} {q.learned_tensors}<br/>SHA-256 · <code>{q.model_sha256}</code></p>
  <p>P = {q.pressure_GPa} GPa · H = (E + PV) / N</p>
  <table style={tableStyle}><thead><tr>{[magusText('copy.b9d33622822b'),magusText('copy.543f71de8497'),magusText('copy.687f54767e14'),magusText('copy.34b1a333aca5'),magusText('copy.a2c3ff3df6c3')].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.formula}</td><td>{f.energy_eV.toFixed(6)}</td><td>{f.enthalpy_eV_atom.toFixed(6)}</td><td>{f.max_force_eV_A.toFixed(6)}</td></tr>)}</tbody></table>
  {q.mode==='relax'&&<OptimizationTable variable={q.variable_cell} rows={q.frames} testId="mattersim-optimization"/>}
  <Disclosure summary={<> {magusText('copy.8ef51b23de28')} · eV/Å³</>}><table style={tableStyle}><thead><tr><th>{magusText('copy.b9d33622822b')}</th>{['xx','yy','zz','yz','xz','xy'].map(k=><th key={k}>{k}</th>)}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td>{f.stress_eV_A3.map((v,i)=><td key={i}>{v.toFixed(6)}</td>)}</tr>)}</tbody></table></Disclosure>
 </section>;
}
