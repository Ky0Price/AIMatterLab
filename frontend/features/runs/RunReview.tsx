import LoadingFeedback from '../../ui/LoadingFeedback';
import Tooltip from "../../ui/Tooltip";
import {useEffect,useRef,useState} from 'react';
import {Play,FileCode2,ShieldCheck} from 'lucide-react';
import {api} from '../../api/worker';
import {type Run} from '../../../contracts/dto/runs';
import {type Environment} from '../../../contracts/dto/compute';
import {CodeEditor} from "../../ui/widgets";
import {useConfirm} from '../../ui/ConfirmDialog';
import {UNDO_TOAST_DURATION,useToast} from '../../ui/Toast';
import Notice from '../../ui/Notice';
import Disclosure from '../../ui/Disclosure';
import ActionBar from '../../ui/ActionBar';
import {observedRunRevision} from '../../../contracts/compute/run-operation-receipt.mjs';
import Button from '../../ui/Button';
import RunDetail from './RunDetail';
import {magusCpu} from '../tools/MagusMatterSim';
import {flattenParameters,setParameter} from "../../../contracts/workflows/task-fields.mjs";

import {ParameterFields} from "../../ui/ParameterFields";
import {t} from "../../ui/i18n";
import {RunReviewDraft,reviewDraftIdentity,reviewDraftKey,reviewValues,type DraftRemoval,type ReviewValues} from './run-review-draft.mjs';

const draftRestored='studio:run-review-draft-restored';

export function taskModule(engine:string){
 if(engine.startsWith('magus.'))return 'MAGUS · CPU';
 if(engine.startsWith('hotham.'))return t('机器学习哈密顿量');
 if(engine.endsWith('.sampling'))return t('增强采样');
 if(engine.startsWith('nep.'))return t('NEP');
 if(engine.startsWith('hotpp.'))return t('HotPP');
 if(engine==='pygas.build'||engine==='bias.validate')return t('Bias 开发');
 if(engine.startsWith('pygas.'))return t('结果分析');
 return t('分子动力学');
}
export default function RunReview({run,conversationLink,draftScope,legacyDraftScopes=[],connected=true,viewActive=true,environments,onRefresh,onError,onReplace,onOpenWorkflow,theme}:{conversationLink?:(id:string)=>React.ReactNode;run:Run;draftScope:string;legacyDraftScopes?:string[];connected?:boolean;viewActive?:boolean;environments:Environment[];onRefresh:()=>void|Promise<void>;onError:(e:unknown)=>void;onReplace:(r:Run)=>void;onOpenWorkflow?:(runId:string)=>void;theme:string}){
 const confirm=useConfirm(),toast=useToast(),askingPath=useRef(false),activeView=useRef(viewActive);activeView.current=viewActive;
 const draftRef=useRef<RunReviewDraft|null>(null),[,redraw]=useState(0),identity=reviewDraftIdentity(draftScope,run),baseline=JSON.stringify(reviewValues(run));
 if(!draftRef.current||draftRef.current.identity!==identity||draftRef.current.fingerprint!==baseline||draftRef.current.inputHashes!==JSON.stringify(run.inputs))draftRef.current=new RunReviewDraft(draftScope,run,()=>window.localStorage,legacyDraftScopes);
 const draft=draftRef.current,{name,environment,gpu,seconds,inputs,parameters,edits}=draft.values;
 function patch(changes:Partial<ReviewValues>){draft.stage(changes);redraw(value=>value+1);}
 const [selected,setSelected]=useState(''),[source,setSource]=useState(''),[editable,setEditable]=useState(false),[inputInfo,setInputInfo]=useState<any>(null),[working,setWorking]=useState(false);
 const [opening,setOpening]=useState<{identity:string;sequence:number}|null>(null);
 const [step,setStep]=useState(''),[pendingRun,setPendingRun]=useState<Run|null>(null);
 const keyRef=useRef({sig:'',key:''}),openSeq=useRef(0),executing=useRef<object|null>(null),mounted=useRef(true),connectedRef=useRef(connected);connectedRef.current=connected;
 const expectedSourceId=/^\["worker-source","([a-f0-9]{64})"\]$/.exec(draftScope)?.[1];
 const sourceEpoch=useRef(0);
 const runRequest=<T,>(name:string,data:unknown)=>api<T>('POST','/api/run/'+name,data,undefined,expectedSourceId);
 function currentSource(epoch:number){return mounted.current&&draftRef.current===draft&&
  (!expectedSourceId||sourceEpoch.current===epoch&&connectedRef.current);}
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>window.studio?.onEvent(event=>{if(event.method==='studio/workerConnected')sourceEpoch.current++;}),[]);
 const workflowBound=run.studio_workflow_binding!==undefined,workflowBoundRef=useRef(workflowBound);workflowBoundRef.current=workflowBound;
 useEffect(()=>{
  openSeq.current++;executing.current=null;setWorking(false);setPendingRun(null);setStep('');keyRef.current={sig:'',key:''};
  setSelected('');setSource('');setEditable(false);setInputInfo(null);
  return()=>{openSeq.current++;};
 },[identity,baseline]);
 useEffect(()=>{const beforeUnload=(event:BeforeUnloadEvent)=>{if(draft.error&&(draft.dirty||draft.conflict)){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',beforeUnload);return()=>window.removeEventListener('beforeunload',beforeUnload);},[draft]);
 useEffect(()=>{
  const restore=(event:Event)=>{
   const restored=event as CustomEvent<string[]>;
   if(!restored.detail.includes(draft.key)&&!legacyDraftScopes.some(scope=>restored.detail.includes(reviewDraftKey(scope,run))))return;
   if(draftRef.current!==draft||draft.dirty||draft.conflict||executing.current)return;
   draftRef.current=new RunReviewDraft(draftScope,run,()=>window.localStorage,legacyDraftScopes);
   resetInput();redraw(value=>value+1);
  };
  window.addEventListener(draftRestored,restore);
  return()=>window.removeEventListener(draftRestored,restore);
 },[draft]);
 function resetInput(){openSeq.current++;setSelected('');setSource('');setEditable(false);setInputInfo(null);}
 function offerUndo(removal:DraftRemoval,message:string){
  toast.show({message,duration:UNDO_TOAST_DURATION,onDismiss:removal.release,action:{label:t('撤销'),onClick:()=>{
   const {restored,skipped,memoryOnly}=removal.restore();
   if(restored.length)window.dispatchEvent(new CustomEvent(draftRestored,{detail:restored}));
   if(skipped||memoryOnly){
    toast.show({message:t(skipped?(restored.length?'已恢复部分草稿。':'此草稿未能恢复。'):'草稿已恢复到当前会话，本地保存仍不可用。'),severity:'info'});
   }else toast.show({message:t('已恢复本地草稿')});
  }}});
 }
 function discardDraft(){
  if(!activeView.current||executing.current||askingPath.current||draftRef.current!==draft)return;
  const removal=draft.discardWithUndo();
  if(removal){resetInput();if(removal.count)offerUndo(removal,t('已丢弃本地草稿'));}
  redraw(value=>value+1);
 }
 function clearOtherDrafts(){
  if(!activeView.current||executing.current||askingPath.current||draftRef.current!==draft||!draft.error||draft.conflict)return;
  const removal=draft.clearOtherDraftsWithUndo();
  if(!removal){redraw(value=>value+1);return;}
  patch({});
  if(removal.count)offerUndo(removal,t('已清理其他本地审阅草稿'));
 }
 async function changeSource(file:string,path:string){
  if(!activeView.current||executing.current||askingPath.current||draftRef.current!==draft||draft.conflict)return;
  const values=draft.values;
  if(path===values.inputs[file])return;
  if(file in values.edits){
   askingPath.current=true;
   try{
    if(!await confirm({title:t('更换来源路径'),target:file,consequence:t('该文件的本地编辑将被丢弃。'),confirmLabel:t('更换来源路径')}))return;
   }finally{askingPath.current=false;}
   if(!mounted.current||!activeView.current||workflowBoundRef.current||executing.current||draftRef.current!==draft||draft.values!==values)return;
  }
  const next={...values.edits};delete next[file];
  patch({inputs:{...values.inputs,[file]:path},edits:next});
  if(selected===file)resetInput();
 }
 async function open(name:string){
  const seq=++openSeq.current,epoch=sourceEpoch.current;
  if(!currentSource(epoch))return;
  setOpening({identity,sequence:seq});
  setSelected(name);setEditable(false);setSource('');setInputInfo(null);
  try{const value=await runRequest<any>('input',{run_id:run.id,name});if(seq!==openSeq.current||!currentSource(epoch))return;setInputInfo(value);setEditable(value.editable);setSource(edits[name]??value.text??'');}
  catch(e){if(seq!==openSeq.current||!currentSource(epoch))return;setInputInfo({reason:e instanceof Error?e.message:String(e)});onError(e);}finally{if(mounted.current&&seq===openSeq.current)setOpening(null);}
 }
 async function execute(){
  const epoch=sourceEpoch.current;
  if(workflowBoundRef.current||executing.current||askingPath.current||draft.conflict||!currentSource(epoch)||!connectedRef.current||!activeView.current)return;
  const transaction={};executing.current=transaction;setWorking(true);
  const current=()=>currentSource(epoch)&&executing.current===transaction&&!workflowBoundRef.current;
  let revision:Run|null=null;
  try{
   const parsed=JSON.parse(parameters);
   const sig=JSON.stringify([run.id,name,environment,gpu,seconds,inputs,parsed,edits]);
   if(keyRef.current.sig!==sig)keyRef.current={sig,key:crypto.randomUUID()};
   setStep(t('保存审阅后的输入'));
   const revised=await runRequest<Run>('revise',{run_id:run.id,...observedRunRevision(run.action_revision),spec:{name,environment_id:environment,gpu,max_seconds:seconds,inputs,parameters:parsed,idempotency_key:keyRef.current.key},edits});
   revision=revised;if(!current()||revised.studio_workflow_binding!==undefined)return;if(!connectedRef.current||!activeView.current){setPendingRun(revised);return;}
   setStep(t('正在核对输入并提交…'));
   let submitted:Run;
   try{submitted=await runRequest<Run>('submit',{run_id:revised.id,...observedRunRevision(revised.action_revision)});if(submitted.id!==revised.id)throw Error(t('提交响应与当前输入版本不匹配，请核对原作业。'));}
   catch(e){
    revision={...revised,status:'unknown'};if(current())setPendingRun(revision);
    if(current()&&connectedRef.current)try{const observed=await runRequest<Run>('status',{run_id:revised.id});if(observed.id===revised.id&&current()){revision=observed;setPendingRun(observed);}}catch{}
    throw e;
   }
   if(current()){draft.discard();if(activeView.current)onReplace(submitted);else setPendingRun(submitted);await onRefresh();}
  }catch(e){if(current()){if(revision)setPendingRun(revision);onError(e);await onRefresh();}}
  finally{if(executing.current===transaction){executing.current=null;if(mounted.current&&draftRef.current===draft){setWorking(false);setStep('');}}}
 }
 async function readOriginal(id:string,receive:(record:Run)=>void|Promise<void>){
  const epoch=sourceEpoch.current;
  if(!currentSource(epoch))return;
  try{
   const record=await runRequest<Run>('status',{run_id:id});
   if(currentSource(epoch)&&record.id===id)await receive(record);
  }catch(error){if(currentSource(epoch))onError(error);}
 }
 const openOriginal=(id:string)=>void readOriginal(id,record=>{if(activeView.current)onReplace(record);});
 if(workflowBound||run.magus_restart)return <RunDetail conversationLink={conversationLink} sourceScope={draftScope} connected={connected} viewActive={viewActive} run={run} onRefresh={onRefresh} onError={onError} onOpenWorkflow={onOpenWorkflow} onOpenRun={openOriginal}/>;
 if(pendingRun)return <><Notice severity="warning" action={<Button disabled={!connected} onClick={()=>void readOriginal(pendingRun.id,setPendingRun)}>{t('核对原记录')}</Button>}>{t('执行反馈中断；保留原修订任务，核对状态后再操作。')}</Notice><RunDetail conversationLink={conversationLink} sourceScope={draftScope} connected={connected} viewActive={viewActive} run={pendingRun} onRefresh={()=>readOriginal(pendingRun.id,async record=>{setPendingRun(record);await onRefresh();})} onError={onError} onOpenWorkflow={onOpenWorkflow} onOpenRun={openOriginal}/></>;
 if(!working&&!['draft','ready'].includes(run.status))return <RunDetail conversationLink={conversationLink} sourceScope={draftScope} connected={connected} viewActive={viewActive} run={run} onRefresh={onRefresh} onError={onError} onOpenWorkflow={onOpenWorkflow} onOpenRun={openOriginal}/>;
 return <div className="task-review page" data-testid="task-review">
  {conversationLink?.(run.id)}
  <div className="page-heading"><div><h1>{t('审阅计算参数')}</h1><p>{t(taskModule(run.engine))} · <code>{run.engine}</code></p></div><span className="tag">{t('待你审阅')}</span></div>
  <LoadingFeedback busy={working||opening?.identity===identity&&opening.sequence===openSeq.current} label={working?step||t('处理中…'):t('读取输入中…')}/>
  {(draft.dirty||draft.conflict||draft.error)&&<Notice severity={draft.conflict||draft.error?'warning':'info'} data-testid="run-review-draft" action={<>
   <button className="button" data-control="danger" disabled={working} data-testid="discard-run-review-draft" onClick={discardDraft}>{t('丢弃本地草稿')}</button>
   {draft.error&&!draft.conflict&&<><button className="button" disabled={working} onClick={()=>patch({})}>{t('重试保存草稿')}</button><button className="button" data-control="danger" disabled={working} onClick={clearOtherDrafts}>{t('清理其他本地审阅草稿')}</button></>}
  </>}>
   {t(draft.conflict?'原始记录已变化或本地草稿无法读取；旧草稿保留，未自动套用。':draft.error?'本地持久化失败；修改仅保留在当前界面会话，关闭界面前请重试保存。':'本地编辑草稿已保留，尚未提交；切换页面后可继续编辑。')}
   {draft.conflict&&draft.saved&&<Disclosure summary={t('查看原草稿')}><pre>{JSON.stringify(draft.saved.values,null,2)}</pre></Disclosure>}
  </Notice>}
  <section className="card"><h3><Tooltip content={t('任务草稿已准备。检查输入后，点击执行才会开始验证与计算。')}>{t('任务与资源')}</Tooltip></h3>
   <div className="form-row"><label>{t('计算名称')}<input disabled={working||draft.conflict} value={name} onChange={e=>patch({name:e.target.value})}/></label><label>{t('计算环境')}<select disabled={working||draft.conflict} value={environment} onChange={e=>patch({environment:e.target.value})}>{environments.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label></div>
   <div className="form-row">{magusCpu({...run,inputs,parameters:JSON.parse(parameters)})?<label>{t('计算设备')}<input readOnly value="CPU"/></label>:<label>GPU<input disabled={working||draft.conflict} type="number" min={0} value={gpu} onChange={e=>patch({gpu:Number(e.target.value)})}/></label>}<label>{t('时长上限 · s')}<input disabled={working||draft.conflict} type="number" min={1} value={seconds} onChange={e=>patch({seconds:Number(e.target.value)})}/></label></div>
   <h4>{t('科学参数')} {run.continuation_metadata?.parameter_scope==='inherited_unverified'&&<Tooltip content={t('这些值继承自父作业，需按当前实际输入复核；checkpoint 速度尚未检查。参数仍可编辑。')}><span className="tag">{t('继承值')}</span></Tooltip>}</h4><ParameterFields fields={flattenParameters(JSON.parse(parameters))} parameters={JSON.parse(parameters)} disabled={working||draft.conflict} onError={onError} onChange={(key,value)=>patch({parameters:JSON.stringify(setParameter(JSON.parse(parameters),key,value))})}/>
  </section>
  <section className="card"><h3><FileCode2 size={15}/><Tooltip content={t('默认使用草稿的不可变快照。可替换来源路径，或打开文本文件直接修改。')}>{t('实际输入文件')}</Tooltip></h3>
   {Object.entries(inputs).map(([file,path])=><div className="review-input" key={file}><button className="button" data-control="choice" aria-pressed={selected===file} disabled={working||path!==run.directory+'/simulation/'+file} onClick={()=>void open(file)}>{file}{file in edits?' *':''}</button><input disabled={working||draft.conflict} value={path} aria-label={file} onChange={e=>void changeSource(file,e.target.value)}/></div>)}
   {selected&&<div className="review-source"><div className="toolbar"><span>{selected}</span><small className="mono">{inputInfo?.sha256?.slice(0,16)}</small></div>
    {editable?<CodeEditor value={source} readOnly={working||draft.conflict} onChange={value=>{if(!working&&!draft.conflict){setSource(value);patch({edits:{...edits,[selected]:value}});}}} language={/\.py$/.test(selected)?'python':/\.ya?ml$/.test(selected)?'yaml':'plaintext'} theme={theme}/>:<p className="muted">{inputInfo?.reason||t('读取输入中…')}</p>}
   </div>}
  </section>
  <ActionBar className="review-execute" status={<><ShieldCheck size={17}/><span>{t('修改会生成新的输入快照；提交时检查实际输入和目标环境。')}</span></>}><Button variant="primary" data-testid="execute-reviewed" disabled={working||draft.conflict||!connected||!environment||!(seconds>=1)||!(gpu>=0)} onClick={()=>void execute()}><Play size={15}/>{working?step:t('确认并执行')}</Button></ActionBar>
  {run.validation.status==='failed'&&<Notice severity="error"><pre className="report">{run.validation.message}</pre></Notice>}
 </div>;
}
