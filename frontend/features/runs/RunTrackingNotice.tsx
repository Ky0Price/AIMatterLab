import type {Run,RunTrackingEvidence} from '../../../contracts/dto/runs';
import Notice from '../../ui/Notice';
import {statusLabel} from '../../ui/StatusBadge';
import {t} from '../../ui/i18n';

type RecordedTask=RunTrackingEvidence & {id:string;status:string;job_id?:string|null;identity?:Run['identity']};

export default function RunTrackingNotice({run,recordLabel='原作业标识',testId='run-tracking-interrupted'}:{run:RecordedTask;recordLabel?:string;testId?:string}){
 if(run.status!=='tracking_interrupted')return null;
 const tracking=run.tracking,observedAt=run.observed_at;
 const jobId=run.job_id,process=run.identity;
 return <Notice severity="warning" compact data-testid={testId}>
  <p>{t('追踪已中断。可用原记录核对状态。')}</p>
  <ul>
   <li>{t(recordLabel)} · <code>{run.migration_origin?.run_id??run.id}</code></li>
   {jobId&&<li>{t('调度器作业号')} · <code>{jobId}</code></li>}
   {process&&<li>{t('原进程身份')} · <code>PID {process.pid}</code> · {t('进程启动标记')} <code>{process.start}</code> · {t('主机启动标识')} <code>{process.boot}</code></li>}
   {tracking?.sourceRuntimeId&&<li>{t('原服务构建')} · <code>{tracking.sourceRuntimeId}</code></li>}
   {tracking?.lastStatus&&<li>{t('最后记录状态')} · {statusLabel(tracking.lastStatus)}</li>}
   {typeof observedAt==='number'&&Number.isFinite(observedAt)&&observedAt>0&&<li>{t('最近观测')} · {new Date(observedAt*1000).toLocaleString()}</li>}
  </ul>
 </Notice>;
}
