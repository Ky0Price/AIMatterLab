import Disclosure from '../../ui/Disclosure';
import {OptimizationTable,validOptimization} from './MagusOptimization';
import type {MagusChgnet} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

export default function ChgnetResults({report:q}:{report:MagusChgnet}){
 if(q.calculator!=='chgnet'||!['scf','relax'].includes(q.mode)||q.mode==='relax'&&(typeof q.variable_cell!=='boolean'||!validOptimization(q.frames))||!q.runtime?.sha256||!q.frames?.length||!q.frames.every(f=>f.stress_eV_A3?.length===6&&f.symbols?.length===f.moment_magnitudes_muB?.length&&f.symbols?.length>0&&f.moment_magnitudes_muB.every(x=>Number.isFinite(x)&&x>=0)&&[f.energy_eV,f.enthalpy_eV_atom,f.max_force_eV_A,...f.stress_eV_A3].every(Number.isFinite)))return null;
 const style={borderSpacing:'12px 4px',textAlign:'left' as const};return <section data-testid="chgnet-results"><h4>CHGNet · {t(q.mode==='scf'?'固定势单点计算':q.variable_cell?'变胞弛豫':'定胞弛豫')}</h4><p>MPtrj v{q.runtime.model_version} · CHGNet {q.runtime.version} · {q.device_name} · PyTorch {q.runtime.torch}</p><p>P = {q.pressure_GPa} GPa · H = (E + PV) / N</p>
 <table style={style}><thead><tr>{['帧','化学式','总能量 (eV)','焓 (eV/atom)','最大原子力 (eV/Å)'].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.formula}</td><td>{f.energy_eV.toFixed(6)}</td><td>{f.enthalpy_eV_atom.toFixed(6)}</td><td>{f.max_force_eV_A.toFixed(6)}</td></tr>)}</tbody></table>
 {q.mode==='relax'&&<OptimizationTable variable={q.variable_cell} rows={q.frames} testId="chgnet-optimization"/>}
  <Disclosure summary={<> {t('逐原子磁矩大小')} · μB</>}><p>{t('模型预测局域磁矩的绝对值，不给出自旋方向或净磁化。')}</p><table style={style}><thead><tr>{['帧','原子序号','元素','|μ| (μB)'].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{q.frames.flatMap(f=>f.symbols.map((s,i)=><tr key={`${f.frame}-${i}`}><td>{f.frame+1}</td><td>{i+1}</td><td>{s}</td><td>{f.moment_magnitudes_muB[i].toFixed(6)}</td></tr>))}</tbody></table></Disclosure>
 <Disclosure summary={<> {t('应力分量')} · eV/Å³</>}><table style={style}><thead><tr><th>{t('帧')}</th>{['xx','yy','zz','yz','xz','xy'].map(k=><th key={k}>{k}</th>)}</tr></thead><tbody>{q.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td>{f.stress_eV_A3.map((v,i)=><td key={i}>{v.toFixed(7)}</td>)}</tr>)}</tbody></table></Disclosure><Disclosure summary={<> {t('已载入模型')}</>}><p>{q.parameter_count} parameters · {q.state_tensors} tensors<br/>SHA-256 · <code>{q.runtime.sha256}</code></p></Disclosure></section>;
}
