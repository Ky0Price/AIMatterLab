import {t} from '../../ui/i18n';

type Params=Record<string,string|number|boolean>;
export const isPa=(engine:string)=>['magus-search-pa','magus-search-pa-nep'].includes(engine.replace(/^private\./,''));
export function ParallelSearchOptions({params,change,disabled=false,queued=false,cpus=2}:{params:Params;change:(v:Params)=>void;disabled?:boolean;queued?:boolean;cpus?:number}){
 const active=queued||params.use_parallel===true;
 function enable(on:boolean){const next={...params};if(on){next.use_parallel=true;next.num_para_generator=2;next.num_para_calc=2;}else{delete next.use_parallel;delete next.num_para_generator;delete next.num_para_calc;}change(next);}
 return <fieldset disabled={disabled} data-testid="magus-pa-options"><legend>PaMagus · search -p</legend>{!queued&&<label><input type="checkbox" checked={active} onChange={e=>enable(e.target.checked)}/>{t('并行生成和弛豫')}</label>}{active&&<><div className="form-row">{(['num_para_generator','num_para_calc'] as const).map((key,i)=><label key={key}>{t(i?'弛豫进程数':'生成进程数')}<input required type="number" min={1} max={cpus} value={Number(params[key])||''} onChange={e=>change({...params,[key]:Number(e.target.value)})}/></label>)}</div><small>{t('两个进程池依次运行，不另投子作业。配置中的进程数须与此处相同。')}</small><pre>{`num_para_generator: ${params.num_para_generator}\nnum_para_calc: ${params.num_para_calc}`}</pre></>}</fieldset>;
}
import type {MagusPaReport as ParallelSearchObservation} from '../../../contracts/dto/runs';
export function ParallelSearchResults({report}:{report:ParallelSearchObservation}){
 if(report?.mode!=='native-pamagus'||!Array.isArray(report.generations)||!report.generations.length||report.generations.length>100||report.generations.some((r,i)=>r.index!==i+1||![r.generation,r.relaxation].every(v=>Array.isArray(v?.pids)&&v.pids.length>0&&v.pids.every(n=>Number.isSafeInteger(n)&&n>0&&n!==report.parent_pid))))return null;
 return <section data-testid="magus-pa-results"><h4>PaMagus · {t('并行生成和弛豫')}</h4><table><thead><tr>{['代数','生成进程 PID','弛豫进程 PID','弛豫结构数','保留结构数'].map(s=><th key={s}>{t(s)}</th>)}</tr></thead><tbody>{report.generations.map(r=><tr key={r.index}><td>{r.index}</td><td>{r.generation.pids.join(', ')}</td><td>{r.relaxation.pids.join(', ')}</td><td>{r.relaxation.saved}</td><td>{r.selected}</td></tr>)}</tbody></table></section>;
}
