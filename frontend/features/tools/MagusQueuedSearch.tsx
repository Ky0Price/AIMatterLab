import {magusText} from '../../ui/magus-text';
import Notice from '../../ui/Notice';
import type {ClusterRun} from '../../../contracts/dto/runs';

export const queuedSearch=(id:string)=>['magus-search-queue','magus-search-queue-ml-nep','magus-search-queue-train-nep'].includes(id.replace(/^private\./,''));
type Values=Record<string,string|number|boolean>;
export function QueueLimits({params,change,queue}:{params:Values;change:(p:Values)=>void;queue:string}){
 const fanout=Number(params.fanout??2);
 return <fieldset><legend>{magusText('copy.c0aea224a6b5')}</legend><label>{magusText('copy.560513d35872')}<input required type="number" min={1} max={8} value={fanout||''} onChange={e=>change({...params,fanout:Number(e.target.value)})}/></label>
  <label>{magusText('copy.9b54f1efceaa')}<input required type="number" min={fanout||1} max={128} value={Number(params.max_children??4)||''} onChange={e=>change({...params,max_children:Number(e.target.value)})}/></label>
  <small>{magusText('copy.a936f9ecf457')}</small><pre>{`generator: {mode: parallel, queueName: ${JSON.stringify(queue)}, numCore: 1, numParallel: ${fanout}}`}</pre></fieldset>;
}
export function QueueChildren({run}:{run:ClusterRun}){
 return <section data-testid="magus-search-child-review"><h4>{magusText('copy.c0aea224a6b5')}</h4><p>{magusText('copy.560513d35872')}：{Number(run.parameters?.fanout??2)} · {magusText('copy.9b54f1efceaa')}：{Number(run.parameters?.max_children??4)}</p><p>{magusText('copy.a94deb9a9455')}：1 CPU · {run.resources.memory_mb} MiB · {run.max_seconds} s · {run.resources.queue}</p>
  {run.engine==='private.magus-search-queue-train-nep'&&<p>{magusText('copy.b63746d2984f')}</p>}
  {run.generation_issue&&<Notice compact>{run.generation_issue}</Notice>}{!!run.generation_children?.length&&<ul>{run.generation_children.map(c=><li key={c.run_id}><code>{c.chunk}</code> · Job ID {c.job_id||magusText('copy.f273df0cc2a6')} · {c.status}{c.delivered?' · '+magusText('copy.e97e6608e88c'):''}</li>)}</ul>}</section>;
}
