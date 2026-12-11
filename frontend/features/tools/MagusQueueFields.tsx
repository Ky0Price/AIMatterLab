import type {Document} from 'yaml';
import Field from '../../ui/Field';
import Disclosure from '../../ui/Disclosure';
import Notice from '../../ui/Notice';
import {l,type Change} from './MagusAuthoringForm';
import {fieldValue} from './magus-authoring.mjs';

const display=(value:unknown)=>typeof value==='string'||typeof value==='number'?String(value):'';
export type QueueScope='MainCalculator'|'MLCalculator'|'generator';
type Props={doc:Document;scope:QueueScope;patch:(c:Change)=>void;index?:number;setStage?:(key:string,index:number,value:unknown)=>void};
export function queueContent(doc:Document,scope:QueueScope,key:string,alias?:string,index?:number){
 const primary=[scope,key], alternate=alias?[scope,alias]:undefined;
 const snake=alternate?fieldValue(doc,alternate):undefined;
 const camel=fieldValue(doc,primary);
 const target=snake!==undefined?alternate!:primary;
 const raw=target===primary?camel:snake;
 return {target,value:target===primary&&index!==undefined&&Array.isArray(raw)?raw[index]:raw};
}
export default function MagusQueueFields({doc,scope,patch,index,setStage}:Props){
 const generator=scope==='generator';
 const fields={mode:l('执行方式','Execution mode'),queueName:l('子作业队列／分区','Child-job queue or partition'),numCore:l('每个子作业的 CPU 核数','CPU cores per child job'),numParallel:l('子作业并发数','Concurrent child jobs'),preProcessing:l('子作业环境初始化','Child-job environment setup'),waitTime:l('查询等待时间 / 秒','Polling wait / seconds'),killTime:l('子作业时限 / 秒','Child-job time limit / seconds'),mem_per_cpu:l('每核内存（Slurm）','Memory per CPU (Slurm)'),memory:l('每个子作业内存（Slurm）','Memory per child job (Slurm)'),wait_params:l('调度器等待参数（Slurm）','Scheduler wait options (Slurm)')};
 const aliases:Record<string,string>={queueName:'queue_name',numCore:'num_core',numParallel:'num_parallel',preProcessing:'pre_processing',waitTime:'wait_time',killTime:'kill_time'};
 const staged=new Set(['mode','queueName','numCore','preProcessing','waitTime']);
 const get=(key:string)=>queueContent(doc,scope,key,aliases[key],staged.has(key)?index:undefined);
 const set=(key:string,value:unknown)=>{const {target}=get(key);if(index!==undefined&&staged.has(key)&&target[1]===key&&setStage)setStage(key,index,value);else patch([[target,value]]);};
 const mode=get('mode').value??(scope==='generator'?'serial':undefined);
 function input(key:keyof typeof fields,type:'number'|'text'='text'){
  const {target,value}=get(key);
  const raw=display(value);
  return <Field label={`${fields[key]} (${target[1]})`}>{props=><input {...props} type={type} min={type==='number'?1:undefined} defaultValue={raw} key={raw} onBlur={e=>{const text=e.currentTarget.value.trim();if(text===raw)return;const v=type==='number'&&text!==''?e.currentTarget.valueAsNumber:text||undefined;if(typeof v==='number'&&(!Number.isSafeInteger(v)||v<1))return;set(key,v);}}/>}</Field>;
 }
 const preprocessing=get('preProcessing');
 return <Disclosure summary={generator?l('搜索随机生成：执行方式与队列','Random generation: mode and queue'):l('计算器执行方式与子作业资源','Calculator execution and child-job resources')} data-testid={generator?'magus-generator-queue':'magus-calculator-queue'}>
  <Field label={`${fields.mode} (mode)`} description={l('串行在 MAGUS 主进程中运行；队列并行由 MAGUS 外投子作业。','Serial runs inside the MAGUS driver. Parallel submits child jobs to the scheduler.')}>{p=><select {...p} value={String(mode??'')} onChange={e=>set('mode',e.currentTarget.value||undefined)}>
   {!generator&&<option value="">{l('接口默认','Plugin default')}</option>}
   <option value="serial">{l('串行（serial）','Serial')}</option><option value="parallel">{l('队列并行（parallel）','Parallel (scheduler)')}</option>
   {mode!==undefined&&mode!=='serial'&&mode!=='parallel'&&<option value={String(mode)} disabled>{String(mode)} · YAML</option>}
  </select>}</Field>
  {mode==='serial'?<Notice compact>{l('串行计算使用主作业申请的资源和已加载环境。已填写的子作业设置保留，但串行阶段通常不使用。','Serial work uses the driver allocation and environment. Saved child-job settings are kept but are generally not used by serial stages.')}</Notice>:<>
   <div className="magus-author-grid">{input('queueName')}{input('numCore','number')}{input('numParallel','number')}{input('waitTime','number')}</div>
   <Field label={`${fields.preProcessing} (${preprocessing.target[1]})`} description={l('写入 MAGUS 生成的子作业脚本，可填写环境初始化或集群要求的 GPU 指令。不会改动主作业的环境。','Written to MAGUS child job scripts. Use it for environment setup or cluster-specific GPU directives; it does not change the driver environment.')}>{p=><textarea {...p} rows={4} defaultValue={display(preprocessing.value)} key={display(preprocessing.value)} onBlur={e=>{if(e.currentTarget.value!==display(preprocessing.value))set('preProcessing',e.currentTarget.value);}}/>}</Field>
   <Disclosure summary={l('子作业高级资源设置','Advanced child-job settings')}>
    {index!==undefined&&<p className="muted">{l('并发数、内存、时限和等待参数是本计算器各阶段共享的字段，不能写成逐阶段列表。','Concurrency, memory, time limit and wait options are shared by all stages of this calculator, not per-stage lists.')}</p>}
    {!generator&&<p className="muted">{l('当前 MAGUS 的 Slurm 默认脚本不会启用内存指令。需要实际申请内存时，按集群要求在 preProcessing 的开头写入调度指令，并核对生成的脚本。','The current MAGUS Slurm script does not enable its default memory directive. To request memory, follow your cluster instructions in preProcessing and check the generated script.')}</p>}
    <div className="magus-author-grid">{input('killTime','number')}{!generator&&<>{input('memory')}{input('mem_per_cpu')}{input('wait_params')}</>}</div>
   </Disclosure>
  </>}
  <p className="muted">{l('这里编辑原生 YAML，不申请资源或执行脚本。可用模式以该接口和已登记的运行方式为准；工作台单分配原生作业不允许自行外投子作业。','These fields edit native YAML without allocating resources or executing scripts. Available modes depend on the plugin and registered execution route; the single-allocation Workbench route cannot submit nested jobs.')}</p>
 </Disclosure>;
}
