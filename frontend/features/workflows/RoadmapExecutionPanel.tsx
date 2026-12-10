import Disclosure from '../../ui/Disclosure';
import Notice from '../../ui/Notice';
import {EmptyState, ErrorState} from '../../ui/States';
import Button from '../../ui/Button';
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {TypedInvoke} from '../../../contracts/dto/ipc';
import type {RoadmapExecution,RoadmapHistoryFocus,RoadmapHistoryOrigin,RoadmapHistoryRun,RoadmapMissingTools,RoadmapNodeReceipt,RoadmapPreview} from '../../../contracts/dto/roadmap-execution';
import type {ToolWorkflowFocus} from './useToolWorkflowNavigation';
import RunTrackingNotice from '../runs/RunTrackingNotice';
import {invoke} from '../../api/studio';
import {deploymentApi} from '../../api/deployment-client';
import {getLanguage,languageText,t} from '../../ui/i18n';

import {evidenceReason,stepEvidence,type ToolEvidence} from './roadmap-tool-evidence';
const request:TypedInvoke=invoke;
const historyText=(zh:string,en:string)=>languageText(getLanguage()==='en',zh,en);
const stateNames:Record<string,string>={pending:'等待输入',running:'运行中',queued:'排队中',submitted:'已提交',succeeded:'已成功退出',passed:'通过',failed:'失败',unknown:'待核对',blocked:'受阻',needs_review:'待人工验收',unavailable:'尚无产物',cancelled:'已取消',tracking_interrupted:'追踪已中断'};
const stateText=(key:string)=>t(stateNames[key]||key);
const portStatus={observed:'已观察文件',missing:'文件缺失',invalid:'解析或完整性检查失败'};
const consumptionStatus={passed:'消费证明通过',failed:'消费证明检查失败',unobserved:'未记录消费证明'};

type Props={onEvidence?:(steps:Record<string,ToolEvidence>)=>void;taskId:string;revision:string;connected:boolean;disabled:boolean;configured:boolean;onRun?:(run:RoadmapHistoryRun)=>void;focusKey?:string;historyFocus?:ToolWorkflowFocus;historyScope?:string;viewActive?:boolean;onConfigure?:()=>void;configureDisabled?:boolean;
 nodes:{id:string;label:string}[];environments:{id:string;name:string}[];defaultEnvironment?:string;projectId?:string;cluster?:boolean;toolSetupRevision?:string;onMissingTool?:(tool:string)=>void;onMissingToolQuestion?:(tool?:string)=>void};
function Snapshot({review}:{review:RoadmapPreview}){
 const {snapshot}=review;
 return <div aria-label={t('执行快照')}><p>{snapshot.original_request}</p>
  <p>{t('计算资源')} {snapshot.target.cluster_id||snapshot.target.environment_id} · {snapshot.target.max_seconds} s</p>
  {snapshot.workspace?.choice==='session'&&<p>{t('工作目录')} · <code dir="ltr">{snapshot.workspace.root}</code></p>}
  {snapshot.steps.map(node=><Disclosure key={node.id} summary={<>{node.label} · {node.tool} · {node.version.version.slice(0,12)}</>}>
   <p>{t('工具版本')} · {node.version.version}</p>{node.registered_function&&<p>{node.registered_function.function_id} · {node.registered_function.package_version}</p>}
   {node.entry&&<p>{t(node.entry.kind==='native_adapter'?'原生执行适配':'已在资源上验证的工具入口')}{node.entry.kind==='resource_tool'&&<> · {node.entry.activation_id}</>}</p>}
   {!!node.depends_on?.length&&<p>{t('先决步骤')} · {node.depends_on.map(id=>snapshot.steps.find(step=>step.id===id)?.label||id).join('、')}</p>}
   {!!node.components?.length&&<p>{t('同次执行内调用')} · {node.components.map(component=>(component.label||component.id)+' ('+component.role+')').join('、')}</p>}
   <p>{t('计算环境')} · {node.environment.id} · {node.environment_sha256}</p>
   {node.target?.local_resources&&<p>CPU · {node.target.local_resources.cpus} · {t('内存 · MiB')} · {node.target.local_resources.memory_mb}</p>}
   {node.target?.resources&&<p>{t('队列 / 分区')} · {node.target.resources.queue||node.target.resources.queue_target_id||t('调度器默认队列')}
    {node.target.resources.cpus!==undefined&&<> · {node.target.resources.cpus} CPU</>}{node.target.resources.gpus!==undefined&&<> · {node.target.resources.gpus} GPU</>}
    {node.target.resources.memory_mb!==undefined&&<> · {node.target.resources.memory_mb} MiB</>}{node.target.resources.qos&&<> · QoS {node.target.resources.qos}</>}{node.target.resources.account&&<> · {t('计费账号')} {node.target.resources.account}</>}</p>}
   <pre>{JSON.stringify(node.argv)}{'\n'}{JSON.stringify(node.parameters,null,2)}</pre>
   {node.native_controls&&<pre aria-label="run.in">{node.native_controls.join('\n')}</pre>}
   {Object.entries(node.inputs).map(([port,input])=><p key={port}>{port} ← {input.producer?input.producer.step_id+'.'+input.producer.port:snapshot.initial[input.resource]?.path} · {input.name}</p>)}
   {Object.entries(node.outputs).map(([port,output])=><p key={port}>{port} → {output.resource} · {output.name}</p>)}</Disclosure>)}
  {Object.values(snapshot.initial).map(input=><p key={input.resource}>{input.resource} · {input.path} · {input.sha256}</p>)}
  {snapshot.goals.map(goal=><div key={goal.id}><strong>{goal.label}</strong>{goal.requirements?.map((line,i)=><p key={i}>{line} · {goal.checks?.filter(c=>c.requirement===line).map(c=>c.fact+' '+c.op+' '+c.value).join(' / ')||t('待人工验收')}</p>)}</div>)}
  {snapshot.project_policy_sha256&&<p>{t('确认时的项目策略摘要')} · <code>{snapshot.project_policy_sha256}</code></p>}
  <p>SHA-256 · {review.snapshot_sha256}</p>
 </div>;
}
function FrozenSnapshot({taskId,row,scope,reload}:{taskId:string;row:RoadmapExecution;scope:symbol;reload:number}){
 const {id,snapshot_sha256,history_origin}=row;
 const [open,setOpen]=useState(false),[read,setRead]=useState<{scope:symbol;reload:number;review?:RoadmapPreview;error?:boolean}>();
 const shown=read?.scope===scope&&read.reload===reload?read:undefined;
 useEffect(()=>{
  if(!open||!history_origin)return;
  let current=true;
  const {sourceId,generation}=history_origin;
  request('task.roadmap.snapshot',{taskId,executionId:id,snapshotSha256:snapshot_sha256,sourceId,...(generation?{generation}:{})}).then(value=>{
   if(!current)return;
   if(value?.snapshot?.task_id===taskId&&value.snapshot_sha256===snapshot_sha256)setRead({scope,reload,review:value});
   else setRead({scope,reload,error:true});
  },()=>{if(current)setRead({scope,reload,error:true});});
  return ()=>{current=false;};
 },[open,taskId,id,snapshot_sha256,history_origin?.sourceId,history_origin?.generation,scope,reload]);
 return <Disclosure onToggle={e=>{setOpen(e.currentTarget.open);if(!e.currentTarget.open)setRead(undefined);}} summary={<>{t('查看已冻结快照')}</>}>
  {open&&(!history_origin||shown?.error)&&<Notice compact severity="error">{historyText('无法核对原执行快照。','Could not verify the original frozen snapshot.')}</Notice>}{open&&shown?.review&&<Snapshot review={shown.review}/>}</Disclosure>;
}
function StepReceipt({id,node,onRun,origin,focused,focusRef}:{id:string;node:RoadmapNodeReceipt;onRun:(id:string,origin:RoadmapHistoryOrigin)=>void;origin?:RoadmapHistoryOrigin;focused:boolean;focusRef?:React.Ref<HTMLDivElement>}){
 const runId=node.run_id;
 const outputs=Object.entries(node.outputs||{});
 return <div className="roadmap-step-receipt" data-testid={'roadmap-step-receipt-'+id} data-focused={focused} tabIndex={-1} ref={focusRef}>
  <div className="roadmap-receipt-heading"><strong>{id}</strong><span>{stateText(node.status)}</span>
   {runId&&(origin?<button className="text-button" onClick={()=>onRun(runId,origin)}>{node.job_id||runId}</button>:<span>{node.job_id||runId}</span>)}
  </div>
  {node.run_status&&<p>{t('实际作业状态')} · {stateText(node.run_status)}
   {typeof node.exit?.exit_code==='number'&&<> · {t('退出码')} {node.exit.exit_code}</>}</p>}
  {node.directory&&<Disclosure summary={t('工作目录')}><code>{node.directory}</code></Disclosure>}
  {node.validation?.status==='failed'&&node.validation.message&&<p>{t('验证发现')} · {node.validation.message}</p>}
  {!node.outputs&&node.reason&&<p>{node.reason}</p>}
  {!node.outputs&&node.run_status==='succeeded'&&<p>{t('未记录逐端口观察')}</p>}
  {outputs.map(([port,output])=><Disclosure className="roadmap-port-receipt" key={port} data-testid={'roadmap-output-'+id+'-'+port}
   summary={<>{port} → {output.resource} · {t(portStatus[output.status])}</>}>
   {output.error&&<p>{output.error}</p>}
   {output.sha256&&<><p><code dir="ltr">{output.path}</code></p><p>{output.format} · {output.size} B · <code>{output.sha256}</code></p></>}
  </Disclosure>)}
  {node.consumption&&<p data-testid={'roadmap-consumption-'+id}>{t(consumptionStatus[node.consumption.status])}
   {node.consumption.error&&<> · {node.consumption.error}</>}</p>}
  {node.consumed?.map(item=><p key={item.port}>{t('实际读取')} · {item.producer&&<>{item.producer.run_id} · {item.producer.step_id}.{item.producer.port} → </>}
   {id}.{item.port} · {item.bytes_read} B · <code>{item.sha256}</code></p>)}
 </div>;
}
export default function RoadmapExecutionPanel({taskId,onEvidence,revision,connected,disabled,configured,onRun,focusKey,historyFocus,historyScope:originalScope,viewActive=true,onConfigure,configureDisabled,nodes,environments,defaultEnvironment,projectId,cluster=false,toolSetupRevision,onMissingTool,onMissingToolQuestion}:Props){
 const [open,setOpen]=useState(false),[observed,setObserved]=useState<{scope:symbol;rows:RoadmapExecution[];unavailable:boolean}>();
 const [sourceRevision,setSourceRevision]=useState(0);
 const exactFocus=historyFocus?.task_id===taskId?historyFocus:undefined;
 const focusIdentity=JSON.stringify(historyFocus??null);
 const historyScope=useMemo(()=>Symbol(),[taskId,originalScope,viewActive,sourceRevision,connected,focusIdentity]);
 const history=observed?.scope===historyScope?observed.rows:null;
 const historyError=observed?.scope===historyScope&&observed.unavailable;
 const [environmentOpen,setEnvironmentOpen]=useState(false);
 // A job return opens receipts, not the foreground deployment setup.
 const queueRequested=!historyFocus||!!exactFocus&&environmentOpen;
 const queueScope=useMemo(()=>open&&viewActive&&cluster&&connected&&defaultEnvironment&&queueRequested
  ? {taskId,clusterId:defaultEnvironment} : null,[open,viewActive,cluster,connected,taskId,defaultEnvironment,originalScope,sourceRevision,queueRequested]);
 const [queueRead,setQueueRead]=useState<{scope:NonNullable<typeof queueScope>;options:{id:string;name:string}[];error?:string}|null>(null);
 const queue=queueRead?.scope===queueScope?queueRead:null;
 const [preview,setPreview]=useState<{scope:symbol;value:RoadmapPreview|RoadmapMissingTools}|null>(null);
 const [busyAction,setBusyAction]=useState<'preview'|'confirm'|null>(null),busy=busyAction!==null;
 const [failure,setFailure]=useState<{scope:symbol;message:string}|null>(null);
 const [reload,setReload]=useState(0),[pendingScope,setPendingScope]=useState<symbol>();
 const inspectionScope=useMemo(()=>Symbol(),[historyScope,reload]);
 const [confirmed,setConfirmed]=useState<{scope:symbol;id:string;status:RoadmapExecution['status']}>();
 const summary=confirmed?.scope===historyScope&&!historyError?confirmed:undefined;
 const historyPending=pendingScope===historyScope;
 const [selected,setSelected]=useState<Record<string,string>>({});
 const overrides=Object.fromEntries(Object.entries(selected).filter(([key,id])=>id&&nodes.some(node=>node.id===key)));
 const scopeKey=JSON.stringify([taskId,revision,connected,configured,cluster,projectId,defaultEnvironment,overrides,toolSetupRevision,originalScope,viewActive]);
 const scope=useMemo(()=>Symbol(),[scopeKey]),owner=useRef(scope);
 const value=preview?.scope===scope?preview.value:null;
 const review=value&&'snapshot' in value?value:null;
 const missing=value&&'missing_tools' in value?value.missing_tools:[];
 const error=failure?.scope===scope?failure.message:'';
 const evidencePreview=useRef<{scope:symbol;result:RoadmapPreview}|null>(null);
 const historyOwner=useRef(historyScope),historyRead=useRef(0);historyOwner.current=historyScope;
 const observePreview=evidencePreview.current?.scope===scope;
 const live=useRef(true),operation=useRef(false),root=useRef<HTMLDetailsElement>(null),focusNode=useRef<HTMLDivElement>(null),focused=useRef<string|undefined>(undefined);
 function matchesFocus(row:RoadmapExecution){
  return exactFocus&&row.task_id===taskId&&row.id===exactFocus.execution_id&&row.snapshot_sha256===exactFocus.snapshot_sha256&&row.status!=='unknown'&&
   row.history_origin?.sourceId===exactFocus.source_id&&row.history_origin?.generation===exactFocus.source_generation&&row.nodes?.[exactFocus.step_id]?.run_id===exactFocus.run_id;
 }
 const focusedRow=history?.find(matchesFocus);
 useLayoutEffect(()=>{
  if(originalScope!==undefined)return;
  const off=window.studio?.onEvent?.(event=>{
   if(!['studio/workerConnected','studio/computeResourceChanged','studio/managedActivity','studio/conversationApprovalChanged','studio/resourceWorkspaceChanged','studio/sshServiceChanged','studio/sshConnectionChanged'].includes(event.method))return;
   historyRead.current++;setSourceRevision(value=>value+1);
  });
  return off;
 },[originalScope]);
 useLayoutEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 useLayoutEffect(()=>{owner.current=scope;},[scope]);
 useEffect(()=>{evidencePreview.current=null;onEvidence?.({});},[scope]);
 useEffect(()=>{
  const remembered=evidencePreview.current;
  if(remembered?.scope===scope)onEvidence?.(stepEvidence(remembered.result,history||[]));
 },[history,scope]);
 useEffect(()=>{
  if(!queueScope)return;
  const {taskId,clusterId}=queueScope;
  let disposed=false;
  void deploymentApi.read(taskId).then(context=>{
   if(disposed||context.taskId!==taskId)return;
   const profile=context.clusters.find(item=>item.id===clusterId),targets=profile?.queue_targets;
   if(!Array.isArray(targets))return;
   const options=targets.filter(item=>item?.enabled&&['owned','paid'].includes(item.usage_class)&&typeof item.queue==='string')
    .map(item=>({id:item.id,name:item.usage_class==='paid'?item.queue+' · '+t('付费'):item.queue}));
   setQueueRead({scope:queueScope,options});
  },error=>{if(!disposed)setQueueRead({scope:queueScope,options:[],error:String(error?.message||error)});});
  return()=>{disposed=true;};
 },[queueScope]);
 useEffect(()=>{
  if(!focusKey)return;
  setOpen(true);
  const frame=requestAnimationFrame(()=>root.current?.querySelector('summary')?.focus());
  return ()=>cancelAnimationFrame(frame);
 },[focusKey]);
 useEffect(()=>{if(exactFocus?.nonce)setOpen(true);},[exactFocus?.nonce]);
 useLayoutEffect(()=>{
  if(!open||!exactFocus||!focusedRow||focused.current===focusIdentity)return;
  const frame=requestAnimationFrame(()=>{
   const node=focusNode.current;
   if(!node||historyOwner.current!==historyScope)return;
   focused.current=focusIdentity;node.scrollIntoView?.({block:'nearest'});node.focus({preventScroll:true});
  });
  return ()=>cancelAnimationFrame(frame);
 },[open,historyScope,exactFocus?.nonce,focusedRow?.id]);
 function refreshHistory(){
  // Invalidate the pending list before React starts the replacement effect.
  historyRead.current++;
  setReload(value=>value+1);
 }
 useEffect(()=>{
  if(!viewActive||!open&&!observePreview||historyFocus&&!exactFocus){setPendingScope(undefined);setObserved(undefined);setConfirmed(undefined);return;}
  const focus:RoadmapHistoryFocus|undefined=exactFocus?{taskId:exactFocus.task_id,executionId:exactFocus.execution_id,
   snapshotSha256:exactFocus.snapshot_sha256,stepId:exactFocus.step_id,runId:exactFocus.run_id,
   origin:{sourceId:exactFocus.source_id,...(exactFocus.source_generation!==undefined?{generation:exactFocus.source_generation}:{})}}:undefined;
  let disposed=false,timer:ReturnType<typeof setTimeout>|undefined;
  async function read(){
   if(disposed||historyOwner.current!==historyScope)return;
   const generation=++historyRead.current;
   const current=()=>!disposed&&live.current&&historyOwner.current===historyScope&&historyRead.current===generation;
   setPendingScope(historyScope);
   try{
    const receipt=await (focus
     ? request('task.roadmap.list',{taskId,history:true,focus})
     : request('task.roadmap.list',{taskId,history:true}));
    if(!current())return;
    const rows=focus
     ? (receipt.rows.length===1&&!receipt.unavailable&&matchesFocus(receipt.rows[0])?receipt.rows:[])
     : receipt.rows.filter(row=>row.task_id===taskId);
    const unavailable=receipt.unavailable||!!focus&&!rows.length;
    setObserved({scope:historyScope,rows,unavailable});
    setConfirmed(previous=>previous?.scope===historyScope&&(unavailable||rows.some(row=>row.id===previous.id))?undefined:previous);
    if(rows.some(row=>row.status==='running'||row.status==='unknown'))timer=setTimeout(()=>{if(current())void read();},3000);
   }catch{if(current()){setConfirmed(undefined);setObserved({scope:historyScope,rows:[],unavailable:true});}}
   finally{if(current())setPendingScope(undefined);}
  }
  void read();return()=>{disposed=true;if(timer)clearTimeout(timer);};
 },[historyScope,taskId,viewActive,open,observePreview,reload]);
 async function act(submit:boolean){
  if(operation.current||owner.current!==scope||disabled||!connected||!configured)return;
  if(submit&&!review)return;
  const current=()=>live.current&&owner.current===scope;
  operation.current=true;setBusyAction(submit?'confirm':'preview');setFailure(null);
  try{
   if(!submit){evidencePreview.current=null;onEvidence?.({});}
   if(submit&&review){
    const row=await request('task.roadmap.confirm',{taskId,snapshotSha256:review.snapshot_sha256,environments:overrides,...review.retry_receipt?{retryReceipt:review.retry_receipt}:{}});
    if(current()&&row){if(historyOwner.current===historyScope)setConfirmed({scope:historyScope,id:row.id,status:row.status});refreshHistory();setPreview(null);}
   }else{
    const value=await request('task.roadmap.preview',{taskId,environments:overrides});if(current()){
     if('snapshot' in value)evidencePreview.current={scope,result:value};
     onEvidence?.(stepEvidence(value,history||[]));
     setPreview({scope,value});
     onMissingToolQuestion?.('missing_tools' in value?value.missing_tools.find(item=>item.reason==='tool_not_configured')?.tool:undefined);
    }
   }
  }catch(e){if(current()){setPreview(null);setFailure({scope,message:String((e as Error)?.message||e)});refreshHistory();}}
  finally{operation.current=false;if(live.current)setBusyAction(null);}
 }
 return <Disclosure className="card roadmap-execution" ref={root} open={open} onToggle={e=>setOpen(e.currentTarget.open)} data-testid="roadmap-execution" summary={<>{t('执行整张流程图')}</>}>
  {!configured&&<div className="button-row"><p>{historyText('新执行需要保存计算资源；读取原回执不需要重新配置。','Save a compute target for a new execution. Reading original receipts does not require reconfiguration.')}</p>
   {onConfigure&&<Button data-testid="roadmap-configure-resource" disabled={configureDisabled} onClick={onConfigure}>{t('设置计算资源')}</Button>}
  </div>}
  {configured&&<Disclosure onToggle={event=>setEnvironmentOpen(event.currentTarget.open)} summary={<>{t(cluster?'各步骤的队列与环境':'各步骤的计算环境')}</>}>{nodes.map(node=><label key={node.id}>{node.label} <select disabled={busy||disabled} value={selected[node.id]||''} onChange={event=>setSelected({...selected,[node.id]:event.target.value})}>
   <option value="">{t(cluster?'部署队列':'部署环境')} · {defaultEnvironment}</option>{(cluster?queue?.options||[]:environments).map(env=><option key={env.id} value={env.id}>{env.name} · {env.id}</option>)}</select></label>)}</Disclosure>}
  {queue?.error&&<Notice compact severity="error">{queue.error}</Notice>}
  <div className="button-row"><Button variant={review?'secondary':'primary'} data-testid="roadmap-preview" data-guide-target="roadmap-preview" loading={busyAction==='preview'} disabled={busy||disabled||!connected||!configured} onClick={()=>void act(false)}>{t(busyAction==='preview'?'正在核对执行快照…':'核对执行快照')}</Button>
   {review&&<Button variant="primary" data-testid="roadmap-confirm" data-guide-target="roadmap-confirm" loading={busyAction==='confirm'} disabled={busy||disabled||!connected||!configured} onClick={()=>void act(true)}>{t(busyAction==='confirm'?'正在提交整张流程图…':review.retry_receipt?'重新检查并提交原草稿':'确认并执行整张图')}</Button>}</div>
  {error&&<Notice compact severity="error" >{error}</Notice>}
  {missing.length>0&&<Notice severity="warning" className="roadmap-missing-tools" data-testid="roadmap-missing-tools"><strong>{t('流程缺少工具')}</strong><ul>{missing.map(item=><li key={item.step_id}>{nodes.find(node=>node.id===item.step_id)?.label||item.step_id} · {item.tool}<p>{t(evidenceReason(item.reason))}</p>{onMissingTool&&item.reason==='tool_not_configured'&&<Button  type="button" disabled={busy} data-testid="roadmap-missing-tool-setup" onClick={()=>onMissingTool(item.tool)}>{t('让 Agent 配置')}</Button>}</li>)}</ul><button className="text-button" type="button" onClick={()=>{setPreview(null);onMissingToolQuestion?.();}}>{t('稍后')}</button></Notice>}
  {review&&<Snapshot review={review}/>}
  {open&&<section aria-label={t('执行记录')}>
  <div className="roadmap-receipt-heading"><h3>{t('执行记录')}</h3>
   <Button size="sm" loading={historyPending} disabled={!viewActive} onClick={refreshHistory}>{t(historyPending?'正在读取执行回执…':historyError?'重试读取回执':'刷新回执')}</Button>
  </div>
  {summary&&<p data-testid="roadmap-confirmation-summary">{historyText('原服务已确认执行；正在核对回执。','The original service acknowledged the execution. Checking its receipt.')} · {stateText(summary.status)}</p>}
  {historyError&&<ErrorState title={historyText('暂时无法读取原作业服务的部分或全部执行回执','Some or all original execution receipts could not be verified')} showRepair={false}/>}
  {exactFocus&&history&&!focusedRow&&<Notice compact>{historyText('未核对到这次执行的原步骤；不会改用同名步骤。','The original step for this execution was not verified. A step with the same name will not be substituted.')}</Notice>}
  {history?.map(row=><section className="roadmap-receipt" key={JSON.stringify([row.id,row.history_origin?.sourceId,row.history_origin?.generation,row.snapshot_sha256])} aria-label={t('执行回执')} data-execution-id={row.id} data-focused={row===focusedRow} data-guide-target="roadmap-results"><h4>{stateText(row.status)} · {row.id.slice(0,12)}</h4>
   <RunTrackingNotice run={row} recordLabel="原执行标识" testId="roadmap-tracking-interrupted"/>
   {row.directory&&<Disclosure summary={<>{t('本次运行目录')}</>}><code>{row.directory}</code></Disclosure>}
   <FrozenSnapshot taskId={taskId} row={row} scope={inspectionScope} reload={reload}/>
   {row.project_policy_sha256&&<Disclosure summary={t('确认时的项目策略摘要')}><code>{row.project_policy_sha256}</code></Disclosure>}
   {Object.entries(row.nodes).map(([id,node])=>{const selected=row===focusedRow&&id===exactFocus?.step_id;return <StepReceipt key={id} id={id} node={node} onRun={(runId,origin)=>{if(live.current&&viewActive&&historyOwner.current===historyScope)onRun?.({taskId,executionId:row.id,snapshotSha256:row.snapshot_sha256,stepId:id,runId,origin});}} origin={onRun?row.history_origin:undefined} focused={selected} focusRef={selected?focusNode:undefined}/>;})}
   {row.goals.map(goal=><Disclosure key={goal.resource} summary={<>{goal.label} · {stateText(goal.status)}</>}>{goal.artifact&&<p>{goal.artifact.path} · {goal.artifact.sha256}</p>}
    {goal.checks.map((check,i)=><p key={i}>{check.requirement} · {stateText(check.status)} {check.observed!==undefined&&JSON.stringify(check.observed)}</p>)}</Disclosure>)}
  </section>)}
  {history?.length===0&&!historyError&&<EmptyState data-guide-target="roadmap-empty" title={t('暂无执行回执')} body={t('这张流程图暂无执行回执。')}/>}
  </section>}
 </Disclosure>;
}
