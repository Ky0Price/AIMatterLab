import {useEffect,useId,useRef,useState} from 'react';
import {Plus,Trash2,ChevronDown,KeyRound} from 'lucide-react';
import {invoke} from '../../api/studio';
import {API_PRESETS,REASONING_LEVELS} from '../../../contracts/agent/model-profiles.mjs';
import type {ApiModel,ModelProfile,ModelDiscovery,ReasoningLevel} from '../../../contracts/dto/model-profiles';
import {t} from '../../ui/i18n';
import './model-providers.css';
import {EmptyState,ErrorState,LoadingState} from '../../ui/States';
import Notice,{type NoticeSeverity} from '../../ui/Notice';
import Tooltip,{HelpTip} from '../../ui/Tooltip';
import {redactTranscriptText} from '../../../contracts/agent/transcript-sanitizer.mjs';
import type {AccountConfiguration} from '../conversations/provider-account.mjs';
import AccountDialogContent from './AccountDialogContent';
import {ConfirmDialog} from '../../ui/ConfirmDialog';
import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import {useToast} from '../../ui/Toast';
type ModelAction='discover'|'save'|'test'|'remove';
const actionLabels:Record<ModelAction,string>={discover:'正在获取可用模型',save:'正在保存服务商配置',test:'正在验证 API 连接',remove:'正在移除服务商'};
const blankModel=():ApiModel=>({id:'',input:['text']});
function initialProfile(provider:'qwen'|'compatible'):ModelProfile{const preset=provider==='qwen'?'token-cn':'custom',v=API_PRESETS[preset];return {schemaVersion:1,id:'provider-'+crypto.randomUUID().slice(0,8),provider,preset,name:v.name,baseUrl:v.baseUrl,api:v.api,models:[blankModel()],defaultModel:''};}
const hasCredential=(profile:ModelProfile)=>profile.credentialStored===true||profile.requiresApiKey===false;
export default function ModelProviders({provider,disabled=false,onConfigured=()=>{},onTested,onAccountState,onClose}:{
 provider:'qwen'|'compatible';disabled?:boolean;onConfigured?:()=>void;onTested?:(model:string)=>void;
 onAccountState?:(state:AccountConfiguration)=>void;onClose?:()=>void;
}){
 const [profiles,setProfiles]=useState<ModelProfile[]>([]),[draft,setDraft]=useState<ModelProfile|null>(null),[key,setKey]=useState(''),[pending,setPending]=useState<ModelAction|null>(null),[messageAction,setMessageAction]=useState<ModelAction|null>(null),[loading,setLoading]=useState(true),[message,setMessage]=useState<{text:string;severity:NoticeSeverity}|null>(null),[candidates,setCandidates]=useState<ApiModel[]|null>(null),[chosen,setChosen]=useState<string[]>([]),[query,setQuery]=useState(''),[confirmRemove,setConfirmRemove]=useState(false);
 const [readError,setReadError]=useState<string|null>(null),[readAttempt,setReadAttempt]=useState(0);
 const {show,dismiss}=useToast();
 const resultToast=useRef<number|null>(null);
 const epoch=useRef(0),revision=useRef(0),flight=useRef(false),mounted=useRef(true);
 const feedback=(text:string,severity:NoticeSeverity='info')=>setMessage({text:t(redactTranscriptText(text,[key])),severity});
 function clearFeedback(){
  setMessage(null);
  if(resultToast.current!==null)dismiss(resultToast.current);
  resultToast.current=null;
 }
 function success(text:string){
  resultToast.current=show({message:t(redactTranscriptText(text,[key])),testId:'model-provider-feedback'});
 }
 const mark=()=>{revision.current++;clearFeedback();setCandidates(null);};
 const isCurrent=(run:number)=>mounted.current&&run===epoch.current;
 useEffect(()=>{
  mounted.current=true;
  const run=++epoch.current;
  setLoading(true);setReadError(null);setDraft(null);setProfiles([]);setMessage(null);
  setCandidates(null);setKey('');flight.current=false;setPending(null);setMessageAction(null);revision.current=0;
  void invoke<ModelProfile[]>('models.profiles.list',{provider}).then(value=>{
   if(run===epoch.current){setProfiles(value);setDraft(value.length===1?structuredClone(value[0]):null);}
  }).catch(error=>{
   if(run===epoch.current)setReadError(redactTranscriptText(error instanceof Error?error.message:String(error)));
  }).finally(()=>{if(run===epoch.current)setLoading(false);});
  return()=>{mounted.current=false;epoch.current++;};
 },[provider,readAttempt]);
 function edit(profile:ModelProfile){if(flight.current||disabled||draft?.id===profile.id)return;mark();revision.current=0;setDraft(structuredClone(profile));setKey('');setConfirmRemove(false);}
 function patch(value:Partial<ModelProfile>){if(!draft||flight.current||disabled)return;mark();const endpointChanged=value.baseUrl!==undefined&&value.baseUrl!==draft.baseUrl||value.api!==undefined&&value.api!==draft.api||value.authMode!==undefined&&value.authMode!==draft.authMode;setDraft({...draft,...value,...endpointChanged?{sharePublicGuides:false}:{}});}
 function modelPatch(index:number,value:Partial<ApiModel>){if(!draft)return;const models=draft.models.map((model,at)=>at===index?{...model,...value}:model);patch({models});}
 async function perform(kind:ModelAction,action:()=>Promise<void>){
  if(flight.current||disabled)return;
  flight.current=true;setPending(kind);setMessageAction(kind);clearFeedback();
  const run=epoch.current;
  try{await action();}catch(error){if(isCurrent(run))feedback(error instanceof Error?error.message:String(error),'error');}
  finally{if(isCurrent(run)){flight.current=false;setPending(null);}}
 }
 function actionLabel(kind:ModelAction,idle:string){return pending===kind?<LoadingState inline label={t(actionLabels[kind])}/>:t(idle);}
 async function removeProfile(){
  if(!draft?.revision)return;
  const {id,revision:expectedRevision}=draft,run=epoch.current;
  await perform('remove',async()=>{
   await invoke('models.profiles.remove',{id,expectedRevision});
   if(!isCurrent(run))return;
   setProfiles(old=>old.filter(value=>value.id!==id));setDraft(null);onConfigured();
  });
  if(isCurrent(run))setConfirmRemove(false);
 }
 async function save(){if(!draft)return;const snapshot=structuredClone(draft),run=epoch.current;await perform('save',async()=>{const result=await invoke<ModelProfile>('models.profiles.save',{profile:snapshot,apiKey:key,expectedRevision:snapshot.revision});if(!isCurrent(run))return;setProfiles(values=>[...values.filter(v=>v.id!==result.id),result]);setDraft(result);setKey('');revision.current=0;success('配置已保存，密钥不会回显。');onConfigured();});}
 async function discover(){if(!draft)return;const snapshot=structuredClone(draft),submitted=revision.current,run=epoch.current;await perform('discover',async()=>{const result=await invoke<ModelDiscovery>('models.profiles.discover',{profile:snapshot,apiKey:key});if(!isCurrent(run)||submitted!==revision.current)return;setCandidates(result.models);setChosen(result.models.filter(v=>snapshot.models.some(m=>m.id===v.id)).map(v=>v.id));setQuery('');if(result.notice||result.models.length===0)feedback(result.notice||'接口未返回模型；仍可手动添加。','warning');else feedback('选择要加入的模型；已有模型的能力设置会保留。');});}
 async function test(){if(!draft||!draft.revision||revision.current>0)return;const snapshot=draft,run=epoch.current;await perform('test',async()=>{const result=await invoke<{model:string;status:string}>('models.profiles.test',{id:snapshot.id,model:snapshot.defaultModel||snapshot.models[0].id});if(!isCurrent(run))return;if(result.status!=='passed')throw Error('API 连接测试未完成。');success(t('测试调用成功')+' · '+result.model);onTested?.(result.model);});}
 function acceptCandidates(){if(!draft||!candidates)return;const old=draft.models.filter(v=>v.id),ids=new Set(old.map(v=>v.id));patch({models:[...old,...candidates.filter(v=>chosen.includes(v.id)&&!ids.has(v.id))]});setCandidates(null);}
 const locked=disabled||pending!==null,dirty=revision.current>0||!draft?.revision;
 const accountState=profiles.some(hasCredential)?'configured':loading||readError!==null?'unknown':'missing';
 useEffect(()=>{onAccountState?.(accountState);},[onAccountState,accountState]);
 const canFinish=accountState==='configured'&&(!draft||!dirty&&hasCredential(draft));
 const choosing=!!candidates?.length;
 const addProvider=<Button variant={draft||readError!==null||canFinish&&onClose?'secondary':'primary'} data-testid="add-api-provider" data-guide-target="add-api" disabled={locked}
  disabledReason={t(disabled?'等待当前回复完成':'正在处理…')} onClick={()=>edit(initialProfile(provider))}><Plus size={15} aria-hidden="true"/>{t('添加服务商')}</Button>;
 const fieldId=useId();
 return <AccountDialogContent onClose={onClose} configured={canFinish} edited={revision.current>0} pending={pending!==null} primaryAvailable={choosing}>
 <section className="model-providers" data-testid="model-providers">
  {loading?<LoadingState label={t('正在读取服务商配置…')}/>:<>
   {readError!==null&&!draft&&<ErrorState title={t('无法读取服务商配置。')} details={readError&&<pre>{readError}</pre>}
    action={<Button variant="primary" onClick={()=>setReadAttempt(n=>n+1)}>{t('重新读取')}</Button>}/>}
   {profiles.length>0&&<div className="model-provider-list">{profiles.map(profile=>
    <button type="button" data-control="row" className={'model-provider-row '+(draft?.id===profile.id?'selected':'')} key={profile.id} data-guide-target="api-profile" data-testid={'provider-row-'+profile.id} onClick={()=>edit(profile)} disabled={locked} aria-pressed={draft?.id===profile.id}>
     <KeyRound size={16} aria-hidden="true"/>
     <span><strong>{profile.name}</strong><small>{profile.models.length} {t('个模型')} · {profile.requiresApiKey===false&&!profile.credentialStored?t('本机服务无需密钥'):profile.credentialStored?t('已保存密钥'):t('未保存密钥')}</small></span>
     <ChevronDown size={16} aria-hidden="true"/>
    </button>)}</div>}
   {readError===null&&!profiles.length&&!draft?<EmptyState title={t('尚无服务商配置')} body={t('添加服务商，然后填写连接信息与模型。')} action={addProvider}/>:addProvider}
  </>}
  {draft&&<fieldset className="model-provider-editor" disabled={locked} data-testid="model-provider-editor"><legend>{t('服务商配置')}</legend>
   <div className="model-field-grid">
    <div className="model-field">
     <div className="model-field-label"><label htmlFor={fieldId+'-preset'}>{t('配置预设')}</label>{provider==='qwen'&&
      <HelpTip label={t('配置预设')} content={t('Token Plan、旧 Coding Plan 和按量 API 均使用 API Key；无需 OAuth 登录或 Qwen CLI。请选择与你订阅一致的地址。')}/>}</div>
     <select id={fieldId+'-preset'} data-testid="provider-preset" value={draft.preset} onChange={e=>{const preset=e.target.value,v=API_PRESETS[preset];patch({preset,name:v.name,baseUrl:v.baseUrl,api:v.api,authMode:'api-key',models:[blankModel()],defaultModel:''});setKey('');}}>{Object.entries(API_PRESETS).filter(([id])=>provider==='qwen'||id==='custom'||id==='token-cn').map(([id,v])=><option key={id} value={id}>{v.name}</option>)}</select>
    </div>
    <label>{t('服务商名称')}<input data-testid="provider-name" value={draft.name} onChange={e=>patch({name:e.target.value})}/></label>
    <label>Base URL<input data-testid="provider-base-url" data-guide-target="api-endpoint" value={draft.baseUrl} onChange={e=>patch({baseUrl:e.target.value})} placeholder="https://example.com/v1"/></label>
    <label>{t('API 协议')}<select data-testid="provider-protocol" value={draft.api} onChange={e=>{const api=e.target.value as ModelProfile['api'];patch({api,...api!=='openai-completions'?{models:draft.models.map(({thinkingFormat,supportsReasoningEffort,supportsDeveloperRole,requiresReasoningContentOnAssistantMessages,requiresThinkingAsText,...model})=>model)}:{}});}}><option value="openai-completions">OpenAI Chat Completions</option><option value="openai-responses">OpenAI Responses</option><option value="anthropic-messages">Anthropic Messages</option></select></label>
   </div>
   {provider==='compatible'&&<label>{t('认证方式')}<select data-testid="provider-auth-mode" value={draft.authMode||'api-key'} onChange={e=>{const authMode=e.target.value as ModelProfile['authMode'];patch({authMode,...authMode==='deepseek-account'?{baseUrl:'https://api.deepseek.com/anthropic',api:'anthropic-messages',models:draft.models.map(({thinkingFormat,supportsReasoningEffort,supportsDeveloperRole,requiresReasoningContentOnAssistantMessages,requiresThinkingAsText,...model})=>model)}:{}});setKey('');}}><option value="api-key">API Key</option><option value="deepseek-account">DeepSeek Account · DSH</option></select></label>}
    {draft.authMode==='deepseek-account'&&<Notice>{t('账户令牌与 API Key 不同，仅发送到官方 DeepSeek 地址；过期后需重新导入。')}</Notice>}
   <div className="model-field">
    <div className="model-field-label"><label htmlFor={fieldId+'-secret'}>{draft.authMode==='deepseek-account'?t('DeepSeek 账户令牌'):'API Key'}</label>
     <HelpTip label={draft.authMode==='deepseek-account'?t('DeepSeek 账户令牌'):'API Key'} content={t('为每个 API 服务分别配置地址、协议和模型。密钥由主进程加密保存。')}/></div>
    <input id={fieldId+'-secret'} aria-describedby={fieldId+'-secret-rules'} data-testid="provider-api-key" data-guide-target="api-key" type="password" autoComplete="new-password" value={key} onChange={e=>{mark();setKey(e.target.value);}} placeholder={draft.credentialStored?t('已保存；同一地址留空即可保留'):t('填写此服务商的密钥')}/>
    <small id={fieldId+'-secret-rules'}>{t('更换地址或协议时需要重新输入密钥。')}</small>
   </div>
   <div className="model-list-heading"><h3>{t('模型列表与能力')}</h3><Tooltip asChild content={t('模型发现不等于能力验证。')}><button className="button" data-testid="discover-api-models" type="button" onClick={()=>void discover()}>{actionLabel('discover','获取可用模型')}</button></Tooltip></div>
   {message&&messageAction==='discover'&&<Notice severity={message.severity} className="model-settings-message" data-testid="model-provider-feedback">{message.text}</Notice>}
   {candidates&&<div className="model-discovery-picker"><input aria-label={t('搜索发现的模型')} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t('搜索模型')}/><div className="model-discovery-candidates">{candidates.filter(v=>(v.name+' '+v.id).toLowerCase().includes(query.toLowerCase())).map(v=><label className="check-label" key={v.id}><input type="checkbox" checked={chosen.includes(v.id)} onChange={e=>setChosen(old=>e.target.checked?[...old,v.id]:old.filter(id=>id!==v.id))}/>{v.name||v.id}<small>{v.id}</small></label>)}</div><Button variant={choosing?'primary':'secondary'} data-testid="adopt-api-models" onClick={acceptCandidates}>{t('加入所选模型')}</Button><button className="button" type="button" onClick={()=>setCandidates(null)}>{t('取消')}</button></div>}
   {draft.models.map((model,index)=><div className="api-model-card" key={index} data-testid={'api-model-'+index}><div className="api-model-title"><strong>{model.name||model.id||t('新模型')}</strong><Button variant="icon" size="sm" aria-label={t('删除模型')+' '+(index+1)} disabled={locked||draft.models.length===1}
    disabledReason={t('至少保留一个模型。')} onClick={()=>patch({models:draft.models.filter((_,at)=>at!==index)})}><Trash2 size={14} aria-hidden="true"/></Button></div>
    <div className="model-field-grid"><label>{t('模型 ID')}<input data-testid={'api-model-id-'+index} data-guide-target="api-model" value={model.id} onChange={e=>modelPatch(index,{id:e.target.value})}/></label><label>{t('显示名称')}<input value={model.name||''} onChange={e=>modelPatch(index,{name:e.target.value})}/></label></div>
    <Disclosure summary={t('模型能力与推理等级')}><div className="model-field-grid"><label>{t('上下文窗口 · tokens')}<input type="number" min={1} value={model.contextWindow||''} onChange={e=>modelPatch(index,{contextWindow:e.target.value?Number(e.target.value):undefined})}/></label><label>{t('最大输出 · tokens')}<input type="number" min={1} value={model.maxTokens||''} onChange={e=>modelPatch(index,{maxTokens:e.target.value?Number(e.target.value):undefined})}/></label></div><label className="check-label"><input type="checkbox" aria-label={t('支持图片输入')} checked={model.input?.includes('image')===true} onChange={event=>modelPatch(index,{input:event.target.checked?['text','image']:['text']})}/>{t('支持图片输入')}</label>
     {draft.api==='openai-completions'&&<><label>{t('推理参数格式')}<select value={model.thinkingFormat||'openai'} onChange={e=>modelPatch(index,{thinkingFormat:e.target.value as ApiModel['thinkingFormat']})}><option value="openai">reasoning_effort / reasoning.effort</option><option value="qwen">Qwen · enable_thinking</option><option value="deepseek">DeepSeek · thinking</option></select></label><label>{t('发送推理等级参数')}<select value={model.supportsReasoningEffort===undefined?'auto':String(model.supportsReasoningEffort)} onChange={e=>modelPatch(index,{supportsReasoningEffort:e.target.value==='auto'?undefined:e.target.value==='true'})}><option value="auto">{t('DSH 默认')}</option><option value="true">{t('发送')}</option><option value="false">{t('不发送（仅切换思考开关）')}</option></select></label></>}<p className="muted">{t('只配置模型实际支持的等级；off 留空表示关闭思考时不发送等级参数。模型发现不等于能力验证。')}</p>
     <label className="check-label"><input type="checkbox" checked={!!model.reasoningEfforts} onChange={e=>modelPatch(index,{reasoningEfforts:e.target.checked?{off:null,low:'low',medium:'medium',high:'high'}:false})}/>{t('配置此模型的推理等级')}</label>
     {model.reasoningEfforts&&REASONING_LEVELS.map(level=>{const entries=model.reasoningEfforts as Partial<Record<ReasoningLevel,string|null>>,enabled=Object.hasOwn(entries,level);return <div className="reasoning-level-row" key={level}><label className="check-label"><input type="checkbox" checked={enabled} onChange={e=>{const next={...entries};if(e.target.checked)next[level as ReasoningLevel]=level==='off'?null:level;else delete next[level as ReasoningLevel];modelPatch(index,{reasoningEfforts:next});}}/>{level}</label>{enabled&&<input aria-label={level+' API '+t('参数值')} value={entries[level as ReasoningLevel]||''} placeholder={level==='off'?t('不发送'):level} onChange={e=>modelPatch(index,{reasoningEfforts:{...entries,[level]:e.target.value||null}})}/>}</div>;})}
    </Disclosure></div>)}
   <button type="button" className="button" data-testid="add-api-model" onClick={()=>patch({models:[...draft.models,blankModel()]})}><Plus size={14}/>{t('手动添加模型')}</button>
   <label>{t('默认模型')}<select data-testid="default-api-model" value={draft.defaultModel||draft.models[0]?.id||''} onChange={e=>patch({defaultModel:e.target.value})}>{draft.models.map((model,index)=><option key={index} value={model.id}>{model.name||model.id||t('新模型')}</option>)}</select></label>
   <label className="check-label"><input type="checkbox" data-testid="provider-public-guides" checked={draft.sharePublicGuides===true} onChange={e=>patch({sharePublicGuides:e.target.checked})}/>{t('允许向这个地址发送已授权的公开科学指导；不包含私有代码、凭据或 SSH 信息')}</label>
   <div className="provider-actions">
    <Button variant={!choosing&&!canFinish?'primary':'secondary'} data-testid="save-api-provider" onClick={()=>void save()}
     disabled={locked||!draft.models.some(v=>v.id)} disabledReason={t(locked?'正在处理…':'请填写至少一个模型 ID。')} aria-busy={pending==='save'}
     aria-label={t('保存服务商配置')}>{actionLabel('save','保存服务商配置')}</Button>
    <Button variant={!choosing&&canFinish&&!onClose?'primary':'secondary'} data-testid="test-api-provider" disabled={locked||dirty}
     disabledReason={t(locked?'正在处理…':'有未保存修改；保存后再验证连接。')} onClick={()=>void test()}>{actionLabel('test','验证 API 连接')}</Button>
    {draft.revision&&<button type="button" data-control="danger" className="button" onClick={()=>setConfirmRemove(true)}>{t('移除服务商')}</button>}
   </div>
   {dirty&&draft.revision&&<Notice severity="warning">{t('有未保存修改；保存后再验证连接。')}</Notice>}
   {confirmRemove&&<ConfirmDialog title={t('移除服务商')} target={draft.name} tone="danger" confirmLabel={t('确认移除')}
    consequence={t('移除本机配置和密钥；历史对话与计算记录保留，不会撤销平台密钥。')}
    pending={pending==='remove'} onCancel={()=>{if(!flight.current)setConfirmRemove(false);}} onConfirm={()=>void removeProfile()}/>}
  </fieldset>}
  {message&&messageAction!=='discover'&&<Notice severity={message.severity} className="model-settings-message" data-testid="model-provider-feedback">{message.text}</Notice>}
 </section></AccountDialogContent>;
}
