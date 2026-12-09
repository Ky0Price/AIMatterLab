import Field from '../../ui/Field';
import Button from '../../ui/Button';
import Notice from '../../ui/Notice';
import Disclosure from '../../ui/Disclosure';
import {useEffect,useState} from 'react';
import QueueChoices from "../compute/QueueChoices";
import {api} from '../../api/worker';
import {type Environment,type ClusterQueueTarget,type ClusterQueueProfile,type ClusterSchedulerObservation} from '../../../contracts/dto/compute';
import {getLanguage,t} from "../../ui/i18n";
import './cluster.css';

export function queueTestPrompt(profileId:string,target:ClusterQueueTarget){
 const limits={cpus:1,gpus:Math.min(1,target.limits.gpus),memory_mb:Math.min(4096,target.limits.memory_mb),max_seconds:Math.min(60,target.limits.max_seconds??60)};
 return '在本会话准备队列环境的有界测试草稿。cluster_id='+profileId+'，queue_target_id='+target.id+'，engine候选='+target.engines.join(',')+'，资源上限='+JSON.stringify(limits)+'。列出适用输入和调用方法，仅起草，不提交。不得自动提交、安装、改变队列或付费授权；登录节点探测不是计算节点 GPU 验证。';
}
export default function ClusterQueueSettings({profile,worker,busy,profileDirty,visible,canCancelOptIn=false,environmentText,probe,onTargets,onValidity,onError,onQueueTest}:{profile:ClusterQueueProfile;worker:boolean;busy:boolean;profileDirty:boolean;visible:boolean;canCancelOptIn?:boolean;environmentText:string|null;probe?:ClusterSchedulerObservation|null;onTargets:(targets:ClusterQueueTarget[]|undefined)=>void;onValidity:(valid:boolean)=>void;onError:(error:unknown)=>void;onQueueTest?:(text:string)=>void|Promise<void>}){
 const [notice,setNotice]=useState(''),[environments,setEnvironments]=useState<Environment[]>([]),[engines,setEngines]=useState<string[]>([]),[jsonDrafts,setJsonDrafts]=useState<Record<string,string>>({}),[invalid,setInvalid]=useState<Record<string,boolean>>({});
 useEffect(()=>{if(!visible||!worker)return;let current=true;void Promise.all([api<Environment[]>('GET','/api/environments'),api<string[]>('GET','/api/engines')]).then(([values,routes])=>{if(current){setEnvironments(values);setEngines(routes.filter(engine=>!engine.startsWith('magus.')));}}).catch(error=>{if(current)onError(error);});return()=>{current=false;};},[visible,worker,profile.id,profile.version]);
 const targets=profile.queue_targets||[],disabled=busy||!worker;
 const validWalltime=(target:ClusterQueueTarget)=>target.default_seconds===undefined||Number.isSafeInteger(target.default_seconds)&&target.default_seconds>0&&(target.limits.max_seconds==null||target.default_seconds<=target.limits.max_seconds);
 const valid=!Object.values(invalid).some(Boolean)&&targets.every(target=>target.id.trim()&&target.queue.trim()&&target.engines.length&&validWalltime(target)&&Object.entries(target.limits).every(([key,value])=>key==='max_seconds'&&value==null||Number.isInteger(value)&&value>=(key==='gpus'?0:1)));
 useEffect(()=>{onValidity(!!valid);},[valid]);
 function update(id:string,changes:Partial<ClusterQueueTarget>){onTargets(targets.map(target=>{if(target.id!==id)return target;const next={...target,...changes};if(next.account==='')delete next.account;if(next.default_seconds===undefined)delete next.default_seconds;return next;}));}
 function add(queue=''){
  if(disabled)return;
  try{const environment=environmentText===null?null:JSON.parse(environmentText);if(!environment?.executables)throw Error(t('请先填写有效环境。'));
   let n=targets.length+1;while(targets.some(target=>target.id==='queue-'+n))n++;
   onTargets([...targets,{id:'queue-'+n,queue,usage_class:'unknown',enabled:true,engines:[],environment:structuredClone(environment),activation:profile.activation||'',limits:{cpus:profile.limits.cpus||1,gpus:profile.limits.gpus||0,memory_mb:profile.limits.memory_mb||1024,...profile.limits.max_seconds!=null?{max_seconds:profile.limits.max_seconds}:{}}}]);setNotice('');
  }catch(error){setNotice(String(error));}
 }
 function editEnvironment(id:string,text:string){setJsonDrafts(old=>({...old,[id]:text}));try{const environment=JSON.parse(text);if(!environment?.executables)throw Error();update(id,{environment});setInvalid(old=>({...old,[id]:false}));}catch{setInvalid(old=>({...old,[id]:true}));}}
 function boundedTest(target:ClusterQueueTarget){
  if(!onQueueTest||!profile.id||profileDirty||!target.enabled||!target.engines.length)return;
  void Promise.resolve(onQueueTest(queueTestPrompt(profile.id,target))).catch(onError);
 }
 return <section className="card cluster-queue-settings" data-testid="cluster-queue-settings">
  <div className="queue-settings-heading"><h3>{t('队列与环境')}</h3><Button  data-testid="queue-add" disabled={disabled} onClick={()=>add()}>{t('添加队列目标')}</Button></div>
  {!disabled&&<QueueChoices queues={probe?.queues} value="" language={getLanguage()} onChange={queue=>add(queue)}/>}
  {profile.queue_targets===undefined?<p>{t('沿用单队列 Skill')}</p>:canCancelOptIn&&<button className="text-button" disabled={disabled} onClick={()=>{onTargets(undefined);setJsonDrafts({});setInvalid({});setNotice('');}}>{t('取消新队列配置')}</button>}
  {profile.queue_targets!==undefined&&!targets.length&&<Notice compact >{t('尚无队列目标，新任务不可提交。')}</Notice>}
  {targets.map((target,index)=>{const testAllowed=!!onQueueTest&&!!profile.id&&!profileDirty&&target.enabled&&target.engines.length>0;return <Disclosure variant="section" key={index} className="queue-target-disclosure" open={targets.length===1} summary={<>{target.queue||t('队列 / 分区')}<span>{target.id} · {t(target.usage_class==='owned'?'自有':target.usage_class==='paid'?'付费':'未知')}</span></>}><fieldset className="queue-target" aria-label={target.id} disabled={disabled}>
   <div className="form-row"><label>{t('目标标识')}<input aria-label={t('目标标识')+' '+index} value={target.id} readOnly/></label><label>{t('队列 / 分区')}<input aria-label={t('队列 / 分区')+' '+index} value={target.queue} onChange={event=>update(target.id,{queue:event.target.value})}/></label><label>{t('使用类型')}<select aria-label={t('使用类型')+' '+index} value={target.usage_class} onChange={event=>update(target.id,{usage_class:event.target.value as ClusterQueueTarget['usage_class']})}><option value="unknown">{t('未知')}</option><option value="owned">{t('自有')}</option><option value="paid">{t('付费')}</option></select></label><label className="check-label"><input type="checkbox" checked={target.enabled} onChange={event=>update(target.id,{enabled:event.target.checked})}/>{t('启用')}</label></div>
   <label>{t('环境')}<select aria-label={t('环境')+' '+index} value="" onChange={event=>{const environment=environments.find(value=>value.id===event.target.value);if(environment){update(target.id,{environment:{executables:structuredClone(environment.executables),repositories:structuredClone(environment.repositories||{}),variables:structuredClone(environment.variables||{})}});setJsonDrafts(old=>{const next={...old};delete next[target.id];return next;});setInvalid(old=>({...old,[target.id]:false}));}}}><option value="">{target.environment.executables.python||t('沿用连接环境')}</option>{environments.map(value=><option key={value.id} value={value.id}>{value.name}</option>)}</select></label>
   <div className="form-row">{(['cpus','gpus','memory_mb'] as const).map(key=><label key={key}>{key}<input aria-label={key+' '+index} type="number" min={key==='gpus'?0:1} value={target.limits[key]} onChange={event=>update(target.id,{limits:{...target.limits,[key]:Number(event.target.value)}})}/></label>)}
    <label>{t('站点最长时限（秒，可选）')}<input aria-label={'max_seconds '+index} type="number" min={1} value={target.limits.max_seconds??''} onChange={event=>{
     const limits={...target.limits};if(event.target.value==='')delete limits.max_seconds;else limits.max_seconds=Number(event.target.value);
     update(target.id,{limits});
    }}/></label></div>
   <label className="check-label"><input type="checkbox" data-testid={'queue-requires-walltime-'+index} checked={target.requires_walltime===true} onChange={event=>update(target.id,{requires_walltime:event.target.checked})}/>{t('站点要求提交时指定时限')}</label>
   {(target.requires_walltime||target.default_seconds!==undefined)&&<Field label={t('站点默认时限（秒，可选）')} error={!validWalltime(target)&&t('站点默认时限须为正整数，且不得超过队列时长上限。')}>
    {control=><input {...control} data-testid={'queue-default-seconds-'+index} type="number" min={1} max={target.limits.max_seconds??undefined} value={target.default_seconds??''} placeholder={target.limits.max_seconds==null?undefined:String(target.limits.max_seconds)} onChange={event=>update(target.id,{default_seconds:event.target.value===''?undefined:Number(event.target.value)})}/>}
   </Field>}
   <label>{t('引擎路由')}<select multiple size={3} aria-label={t('引擎路由')+' '+index} value={target.engines} onChange={event=>update(target.id,{engines:Array.from(event.target.selectedOptions,option=>option.value)})}>{[...new Set([...engines,...target.engines])].map(engine=><option key={engine} value={engine}>{engine}</option>)}</select></label>{!target.engines.length&&<small role="status">{t('请选择引擎路由')}</small>}<Disclosure variant="section" forceOpen={!!invalid[target.id]} summary={t('高级环境配置')}>
    <label>{t('Modules / 虚拟环境初始化 · Bash')}<textarea value={target.activation} onChange={event=>update(target.id,{activation:event.target.value})}/></label>
    <Field label={t('显式科学环境 · JSON')} error={invalid[target.id]&&<span role="alert">{t('请先填写有效环境。')}</span>}>
     {control=><textarea {...control} aria-invalid={!!invalid[target.id]} value={jsonDrafts[target.id]??JSON.stringify(target.environment,null,2)} onChange={event=>editEnvironment(target.id,event.target.value)}/>}
    </Field>
    <label>{t('调度器账户')}<input data-testid={'queue-account-'+index} value={target.account||''} onChange={event=>update(target.id,{account:event.target.value})}/></label></Disclosure>
   <div className="button-row"><Button  data-testid={'queue-test-'+index} disabled={!testAllowed||disabled} onClick={()=>boundedTest(target)}>{t('新建队列测试任务')}</Button><button className="text-button" data-testid={'queue-remove-'+index} onClick={()=>{onTargets(targets.filter((_,i)=>i!==index));setJsonDrafts(old=>{const next={...old};delete next[target.id];return next;});setInvalid(old=>{const next={...old};delete next[target.id];return next;});}}>{t('移除草稿目标')}</button></div>
  </fieldset></Disclosure>;})}
  {notice&&<Notice compact >{notice}</Notice>}
 </section>;
}
