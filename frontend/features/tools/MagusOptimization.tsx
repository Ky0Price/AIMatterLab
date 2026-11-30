import type {ModelRelaxFrame} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

export function validOptimization(rows:ModelRelaxFrame[]){return Array.isArray(rows)&&rows.length>0&&rows.every((f,i)=>f.frame===i&&typeof f.converged==='boolean'&&Number.isInteger(f.steps)&&Number.isInteger(f.max_steps)&&f.steps>=0&&f.steps<=f.max_steps&&(f.converged||f.steps===f.max_steps)&&f.converged===(f.optimizer_fmax<f.force_threshold_eV_A)&&f.initial_volume_A3>0&&f.final_volume_A3>0&&[f.optimizer_fmax,f.force_threshold_eV_A,f.initial_volume_A3,f.final_volume_A3,f.max_stress_residual_GPa].every(Number.isFinite));}
export function OptimizationTable({variable,rows,testId}:{variable:boolean;rows:ModelRelaxFrame[];testId:string}){
 return <div data-testid={testId}><p>{t(variable?'判停同时计入原子和晶胞的广义力。':'晶胞固定；应力残差不参与判停。')} · {t('力阈值')} {rows[0].force_threshold_eV_A} eV/Å</p>
 <div style={{overflowX:'auto'}}><table style={{borderSpacing:'12px 4px',textAlign:'left'}}><thead><tr>{['帧','步数 / 上限','优化器判据','判停用最大力 (eV/Å)','体积变化 (%)','最大应力残差 (GPa)'].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{rows.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.steps} / {f.max_steps}</td><td>{t(f.converged?'已满足判据':'达到步数上限，未收敛')}</td><td>{f.optimizer_fmax.toFixed(6)}</td><td>{(100*(f.final_volume_A3/f.initial_volume_A3-1)).toFixed(3)}</td><td>{f.max_stress_residual_GPa.toFixed(4)}</td></tr>)}</tbody></table></div></div>;
}
