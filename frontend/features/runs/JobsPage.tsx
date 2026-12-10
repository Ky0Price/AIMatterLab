import Button from '../../ui/Button';
import Notice from '../../ui/Notice';
import Disclosure from '../../ui/Disclosure';
import {scrollInWorkspace} from '../../ui/scrollInPane';
import {EmptyState,ErrorState,LoadingState} from '../../ui/States';
import ManagedScheduleRecords from './ManagedScheduleRecords';
import type {ManagedSnapshot} from '../../../contracts/dto/managed-compute';
import {useMemo,useState} from 'react';
import {Activity,ArrowUpRight,MessageSquare,RefreshCw,Search,Server} from 'lucide-react';
import {StatusBadge,statusLabel} from "../../ui/StatusBadge";
import {getLanguage,languageText,t} from "../../ui/i18n";
import {createJobConversationLookup,filterJobs,unifiedJobs,type ClusterJob,type Job} from "../../app/workspace-shell.mjs";
import {type Conversation} from '../../../contracts/dto/agent';
import {type Run} from '../../../contracts/dto/runs';
import type {HostedRunService} from './selected-service-records.mjs';
import './jobs-experience.css';
import RunOrigin from './RunOrigin';
import {analyzeRoadmap,validateRoadmap} from '../../../contracts/workflows/roadmap.mjs';
export type RecordObservation={at:number|null;stale:boolean;loaded:boolean;paused?:boolean;workerEpoch?:number;sourceId?:string;sourceChanged?:boolean};
function planningLabel(task:any){
 const text=(zh:string,en:string)=>languageText(getLanguage()==='en',zh,en);
 if(task.roadmap&&!task.parameters?.engine&&Array.isArray(task.roadmap.steps)&&task.roadmap.steps.length>1){
  const graph=text('计算流程图','Calculation workflow graph');
  try{
   const plan=validateRoadmap(task.roadmap),findings=analyzeRoadmap(plan,task.parameters).findings;
   const missing=[...new Set(findings.filter(item=>['input_needed','ambiguous_file','no_source','confirm','no_outputs'].includes(item.code)).map(item=>item.resource??item.code))].length;
   return `${graph} · ${plan.steps.length} ${text('个调用','invocations')} · ${missing?`${missing} ${text('处待补充或确认','to complete or confirm')}`:text('草稿','Draft')}`;
  }catch{return `${graph} · ${text('图待核对','Graph needs review')}`;}
 }
 return `${task.parameters?.engine||t('待选择引擎')} · ${t(task.review?.status==='ready'?'待部署':'待完善')}`;
}
function time(value:number|undefined|null){return typeof value==='number'&&Number.isFinite(value)&&value>0?new Date(value*1000).toLocaleString():t('尚无记录');}
export default function JobsPage({managed,managedPending=false,managedScheduleRefreshFailed=false,focusSchedule,local,cluster,observations,tasks,conversations,worker,busy,canRefresh=worker,canOpen,servicePhase,serviceSourceChanged,recordDiagnostic,serviceSelection,readOnly=false,onRefresh,onOpen,onConversation}:{managed?:ManagedSnapshot;managedPending?:boolean;managedScheduleRefreshFailed?:boolean;focusSchedule?:{sourceId:string;scheduleId:string;nonce:string}|null;local:Run[];cluster:ClusterJob[];observations:{local:RecordObservation;cluster:RecordObservation};tasks:any[];conversations:Conversation[];worker:boolean;busy:boolean;canRefresh?:boolean;canOpen?:(location:Job['location'])=>boolean;servicePhase?:'checking'|'ready'|'unavailable';serviceSourceChanged?:boolean;recordDiagnostic?:string;serviceSelection?:{services:HostedRunService[];connectionId:string;onSelect:(connectionId:string)=>void;onUse?:()=>void};readOnly?:boolean;onRefresh:()=>void;onOpen:(job:Job)=>void;onConversation:(conversation:Conversation)=>void}){
 const [location,setLocation]=useState('all'),[status,setStatus]=useState('all'),[period,setPeriod]=useState('all'),[query,setQuery]=useState(''),[planningExpanded,setPlanningExpanded]=useState<boolean|null>(null);
 const observedJobs=useMemo(()=>unifiedJobs(local,cluster),[local,cluster]);
 const planning=useMemo(()=>tasks.filter(task=>!task.execution?.runId&&!task.execution?.artifactId),[tasks]);
 const conversationByTaskId=useMemo(()=>{
  const byTask=new Map<string,Conversation>();
  for(const conversation of conversations)if(conversation.taskId&&!byTask.has(conversation.taskId))byTask.set(conversation.taskId,conversation);
  return byTask;
 },[conversations]);
 const runConversations=managedPending?undefined:managed?.runConversations;
 const {sourceId:localSource,sourceChanged:localSourceChanged}=observations.local;
 const {sourceId:clusterSource,sourceChanged:clusterSourceChanged}=observations.cluster;
 const findJobConversation=useMemo(()=>{
  const sources=[...localSourceChanged?[]:[localSource],...clusterSourceChanged?[]:[clusterSource]];
  return createJobConversationLookup(tasks,conversations,runConversations,sources);
 },[tasks,conversations,runConversations,localSource,clusterSource,localSourceChanged,clusterSourceChanged]);
 const statusCounts=useMemo(()=>{
  const counts={running:0,queued:0,unknown:0};
  for(const {run} of observedJobs)if(run.status==='running'||run.status==='queued'||run.status==='unknown')counts[run.status]++;
  return counts;
 },[observedJobs]);
 const since=period==='all'?0:Date.now()/1000-Number(period)*86400;
 const jobs=filterJobs(observedJobs,{location,status,since,query});
 const activeFilters=[location!=='all'&&t(location==='local'?'本地':'集群'),status!=='all'&&(status==='active'?t('运行中、排队与待核对'):statusLabel(status)),period!=='all'&&t(period==='1'?'最近一天':period==='7'?'最近七天':'最近三十天'),query.trim()&&t('搜索任务')+'：'+query.trim()].filter(Boolean);
 const sources=location==='all'?(['local','cluster'] as const):[location as 'local'|'cluster'],missingSource=sources.some(source=>!observations[source].loaded||observations[source].sourceChanged);
 const sourcesRead=[observations.local,observations.cluster];
 const countsKnown=sourcesRead.every(observed=>observed.loaded&&!observed.sourceChanged);
 const showSourceWarning=!countsKnown||sourcesRead.some(observed=>observed.stale);
 const readFailed=servicePhase==='unavailable'||sources.some(source=>!observations[source].loaded&&observations[source].stale);
 const emptySlot={'data-testid':'jobs-empty','data-guide-target':'run-empty',tabIndex:-1};
 function clearFilters(){setLocation('all');setStatus('all');setPeriod('all');setQuery('');}
 function showPlanning(button:HTMLButtonElement){
  setPlanningExpanded(true);
  const panel=button.closest('.jobs-page')?.querySelector<HTMLDetailsElement>('#planning-overview');
  if(!panel)return;
  panel.hidden=false;panel.open=true;
  const summary=panel.querySelector('summary');
  if(summary){scrollInWorkspace(summary,{block:'start'});summary.focus({preventScroll:true});}
 }
 const clear=<Button onClick={clearFilters}>{t('清除筛选，查看全部记录')}</Button>;
 const sync=<Button onClick={onRefresh}>{t('重试读取记录')}</Button>;
 return <div className="page jobs-page" data-testid="jobs-page"><div className="page-heading"><h1>{t('运行记录')}</h1><div className="jobs-service-actions">
  {!!serviceSelection?.services.length&&<label><span>{t('作业服务')}</span><select value={serviceSelection.connectionId} onChange={event=>serviceSelection.onSelect(event.target.value)}>
   <option value="">{t('当前作业服务')}</option>
   {serviceSelection.services.map(service=><option key={service.connectionId} value={service.connectionId}>{service.name}</option>)}
  </select></label>}
  <Button tooltip={t('读取的是作业服务已保存的记录；同步时间不代表调度器或计算节点已核验。')} disabled={!canRefresh} disabledReason={t('作业服务未连接')} onClick={onRefresh}><RefreshCw size={15} aria-hidden="true"/>{t('同步记录')}</Button></div></div>
  {recordDiagnostic&&<Notice compact severity="warning" data-testid="jobs-source-diagnostic">{recordDiagnostic}</Notice>}
  {servicePhase==='checking'?!!jobs.length&&<LoadingState label={t('正在核对当前作业服务并读取记录…')}/>:servicePhase==='unavailable'?!!jobs.length&&<Notice compact severity="warning">{t('当前作业服务尚未核对或不可用；可同步记录重新检查。')}</Notice>:readOnly&&worker?<Notice compact action={serviceSelection?.onUse&&<Button disabled={busy} onClick={serviceSelection.onUse}>{t('用于当前流程')}</Button>}>{t('运行记录可查看；提交、续算等操作需匹配原服务与权限。')}</Notice>:!worker&&<Notice compact>{t('作业服务未连接；请先恢复原服务，再打开运行记录。')}</Notice>}
  <div className="jobs-overview" data-testid="jobs-overview">{[{label:'正在规划',value:planning.length,filter:'planning'},{label:'运行中',value:statusCounts.running,filter:'running'},{label:'排队中',value:statusCounts.queued,filter:'queued'},{label:'待核对',value:statusCounts.unknown,filter:'unknown'}].map(card=><button key={card.filter} data-control={card.filter==='planning'?'row':'choice'} data-testid={'jobs-overview-'+card.filter} aria-controls={card.filter==='planning'?'planning-overview':'jobs-records'} aria-pressed={card.filter==='planning'?undefined:status===card.filter} onClick={event=>card.filter==='planning'?showPlanning(event.currentTarget):setStatus(current=>current===card.filter?'all':card.filter)}><span>{t(card.label)}</span><strong>{card.filter==='planning'?card.value:countsKnown?card.value:'—'}</strong></button>)}</div>
  <Disclosure className="jobs-planning" id="planning-overview" hidden={!planning.length&&!planningExpanded} open={planningExpanded??(planning.length>0&&planning.length<=6)} onToggle={event=>setPlanningExpanded(event.currentTarget.open)} summary={<>{t('规划中的计算流程')} · {planning.length}</>}><div className="planning-cards">{planning.map(task=>{const conversation=conversationByTaskId.get(task.id);return <button key={task.id} data-control="row" disabled={busy||!conversation} onClick={()=>conversation&&onConversation(conversation)}><strong>{task.name}</strong><small>{planningLabel(task)}</small></button>;})}</div>{!planning.length&&<p className="muted">{t('尚无规划中的计算流程')}</p>}</Disclosure>
  <Disclosure className="jobs-sources" key={showSourceWarning?'attention':'current'} open={showSourceWarning} summary={<>{t('记录来源与读取时间')}</>}><div className="job-observations">{(['local','cluster'] as const).map(source=>{const observed=observations[source];return <div key={source} data-testid={'job-observation-'+source} className={observed.stale?'stale':''}><Server size={15}/><strong>{t(source==='local'?'本地':'集群')}</strong><span>{t(observed.sourceChanged?'其他作业服务的上次记录':observed.paused?'自动同步已暂停 · 点击同步记录重试':observed.stale?servicePhase==='ready'?'记录读取失败 · 保留上次记录':'连接中断 · 状态待核对':observed.loaded?'已读取记录':'尚未读取记录')}</span><small>{t('记录读取时间')} · {time(observed.at)}</small></div>;})}</div></Disclosure>
  <div className="jobs-filters">
   <label className="jobs-search"><span><Search size={14}/>{t('搜索任务')}</span><input data-guide-target="run-search" aria-label={t('搜索任务')} value={query} onChange={event=>setQuery(event.target.value)} placeholder={t('名称、引擎或队列作业号')}/></label>
   <label>{t('计算位置')}<select aria-label={t('计算位置筛选')} value={location} onChange={event=>setLocation(event.target.value)}>
    <option value="all">{t('全部位置')}</option><option value="local">{t('本地')}</option><option value="cluster">{t('集群')}</option>
   </select></label>
   <label>{t('状态')}<select aria-label={t('任务状态筛选')} value={status} onChange={event=>setStatus(event.target.value)}>
    <option value="all">{t('全部状态')}</option><option value="active">{t('运行中、排队与待核对')}</option>
    {['draft','validating','ready','queued','running','succeeded','failed','cancelled','unknown','tracking_interrupted'].map(value=><option value={value} key={value}>{statusLabel(value)}</option>)}
   </select></label>
  </div>
  <Disclosure className="jobs-more-filters" summary={<>{t('时间筛选')}</>}><div className="jobs-filters">
   <label>{t('创建时间')}<select aria-label={t('任务时间筛选')} value={period} onChange={event=>setPeriod(event.target.value)}>
    <option value="all">{t('全部时间')}</option><option value="1">{t('最近一天')}</option><option value="7">{t('最近七天')}</option><option value="30">{t('最近三十天')}</option>
   </select></label>
  </div></Disclosure>
  <div className="jobs-filter-summary" data-testid="jobs-filter-summary"><div role="status"><strong>{t('显示记录')} · {jobs.length} / {observedJobs.length}</strong><span>{activeFilters.length?activeFilters.join(' · '):t('未设置筛选')}</span></div>{!!activeFilters.length&&(!!jobs.length||servicePhase==='checking'||readFailed)&&<Button onClick={clearFilters}>{t('清除筛选')}</Button>}</div>
  {managedPending&&<Notice compact  >{t('托管资源状态待核对，显示上次记录。')}</Notice>}
  {managedScheduleRefreshFailed&&<Notice severity="warning" compact data-testid="managed-schedules-refresh-warning">{t('暂时无法刷新托管计划，保留上次读取的计划。')}</Notice>}
  {managed&&<ManagedScheduleRecords focus={focusSchedule} notices={managed.notices||[]} sources={managed.sources} resources={managed.resources}/>}
  <div className="jobs-list" id="jobs-records">{jobs.map(job=>{
   const run=job.run,observed=observations[job.location];
   const enabled=worker&&!observed.sourceChanged&&(canOpen?.(job.location)??true);
   const conversation=!observed.sourceChanged&&findJobConversation(job,observed.sourceId);
   const staleLabel=observed.sourceChanged?'其他作业服务的上次记录':['queued','running','unknown'].includes(run.status)?'上次记录 · 请核对原作业':'上次记录';
   return <article className="job-record" key={job.key} data-job-key={job.key}>
    <button data-control="row" className="job-record-open" data-guide-target="run-record" disabled={!enabled} onClick={()=>{if(enabled)onOpen(job);}}>
     <Activity size={18}/><span><strong>{run.name}</strong><small>{run.engine} · {t(job.location==='local'?'本地':'集群')}{job.location==='cluster'&&job.run.job_id?' · '+job.run.job_id:''}</small></span>
     <StatusBadge status={run.status}/><ArrowUpRight size={15}/>
    </button>
    <div className="job-record-meta">{observed.stale&&<strong className="job-stale">{t(staleLabel)}</strong>}
     <RunOrigin run={run}/>
     <span>{t('创建时间')} · {time(run.created_at)}</span>
     {conversation?<button className="text-button" disabled={busy} onClick={()=>onConversation(conversation)}><MessageSquare size={14}/>{t('返回会话')} · {conversation.name}</button>:<span>{t('未关联会话')}</span>}
    </div>
   </article>;
  })}{!jobs.length&&(servicePhase==='checking'
    ? <LoadingState {...emptySlot} label={t('正在核对当前作业服务并读取记录…')}/>
    : readFailed
      ? <ErrorState {...emptySlot} title="记录尚未读取完整"
        retained={t(observedJobs.length?'记录读取失败 · 保留上次记录':serviceSourceChanged?
          '当前作业服务尚未核对或不可用；可同步记录重新检查。':'所选来源尚未读取成功，可同步原记录后再查看。')}
        action={canRefresh?sync:undefined}/>
      : <EmptyState {...emptySlot} title={missingSource?'记录尚未读取完整':activeFilters.length?'没有匹配的运行记录':'尚无运行记录'}
        body={missingSource?'所选来源尚未读取成功，可同步原记录后再查看。':activeFilters.length?'可清除筛选，查看全部已读取记录。':'准备计算流程后，可在此查看保存的运行记录。'}
        action={activeFilters.length?clear:missingSource&&canRefresh?sync:undefined}/>)}</div>
 </div>;
}
