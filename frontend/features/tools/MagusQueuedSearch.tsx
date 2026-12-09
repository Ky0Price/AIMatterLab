import Notice from '../../ui/Notice';
import {t} from '../../ui/i18n';
import type {ClusterRun} from '../../../contracts/dto/runs';

export const queuedSearch=(id:string)=>['magus-search-queue','magus-search-queue-ml-nep','magus-search-queue-train-nep'].includes(id.replace(/^private\./,''));
type Values=Record<string,string|number|boolean>;
export function QueueLimits({params,change,queue}:{params:Values;change:(p:Values)=>void;queue:string}){
 const fanout=Number(params.fanout??2);
 return <fieldset><legend>{t('搜索生成子作业')}</legend><label>{t('最多并行子作业')}<input required type="number" min={1} max={8} value={fanout||''} onChange={e=>change({...params,fanout:Number(e.target.value)})}/></label>
  <label>{t('整次搜索的子作业上限')}<input required type="number" min={fanout||1} max={128} value={Number(params.max_children??4)||''} onChange={e=>change({...params,max_children:Number(e.target.value)})}/></label>
  <small>{t('每个生成子作业独立申请 1 CPU，内存和时间上限沿用父作业。配置文件的 generator 应为：')}</small><pre>{`generator: {mode: parallel, queueName: ${JSON.stringify(queue)}, numCore: 1, numParallel: ${fanout}}`}</pre></fieldset>;
}
export function QueueChildren({run}:{run:ClusterRun}){
 return <section data-testid="magus-search-child-review"><h4>{t('搜索生成子作业')}</h4><p>{t('最多并行子作业')}：{Number(run.parameters?.fanout??2)} · {t('整次搜索的子作业上限')}：{Number(run.parameters?.max_children??4)}</p><p>{t('每个子作业')}：1 CPU · {run.resources.memory_mb} MiB · {run.max_seconds} s · {run.resources.queue}</p>
  {run.engine==='private.magus-search-queue-train-nep'&&<p>{t('初始训练池（mlpool）由 CPU 子作业生成。参考计算、NEP 训练及 ML 弛豫在父作业的 GPU 分配中运行。')}</p>}
  {run.generation_issue&&<Notice compact>{run.generation_issue}</Notice>}{!!run.generation_children?.length&&<ul>{run.generation_children.map(c=><li key={c.run_id}><code>{c.chunk}</code> · Job ID {c.job_id||t('等待核对')} · {c.status}{c.delivered?' · '+t('轨迹已返回父搜索'):''}</li>)}</ul>}</section>;
}
