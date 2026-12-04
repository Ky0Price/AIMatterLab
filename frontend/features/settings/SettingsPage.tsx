import {SoftwareUpdate,useWorkspaceUpdate} from "./SoftwareUpdate";
import product from "../../../contracts/product.json";
import {MaterialsProjectSettings} from "../assets/MaterialsProject";
import DeveloperComputeOptions from './DeveloperComputeOptions';
import {configuredApprovalMode} from './approval-options';
import {useEffect,useRef,useState} from 'react';
import {PanelsTopLeft,Palette,Languages,Brain,Server,BookOpen,Save,RefreshCw,MousePointer2,FlaskConical} from 'lucide-react';
import {markOperationError,operationErrorMessage} from '../../api/operation-diagnostics';
import {invoke} from '../../api/studio';
import type {StudioResponse} from '../../../contracts/dto/ipc';
import {type Settings} from '../../../contracts/dto/settings';
import {t,setLanguage} from "../../ui/i18n";
import {HelpTip} from '../../ui/Tooltip';
import Button from '../../ui/Button';
import Notice from '../../ui/Notice';
import Disclosure from '../../ui/Disclosure';
import {useToast} from '../../ui/Toast';
import {recommendedMinimumFontSize} from './appearance-defaults';
import CustomFsmSettings from '../ui-customization/CustomFsmSettings';
import type {FrontendFsmClient} from '../ui-customization/useFrontendFsm';
import './settings-page.css';
import './typography-preview.css';
const categories=[['appearance','外观',Palette],['layout','工作区布局',PanelsTopLeft],['customization','自定义按钮',MousePointer2],['language','语言',Languages],['agent','Agent',Brain],['connections','计算连接',Server],['permissions','计算权限',Server],['science','科学资源与技能',BookOpen],['data','数据源',Server],['updates','软件更新',RefreshCw],['developer','开发者选项',FlaskConical]] as const;
const num=(value:string)=>value===''?undefined:Number(value);
// Keep the raw edit text until blur so clearing does not reinsert a display default.
function NumberSettingInput({value,min,max,onChange,testId,id,errorId,descriptionId}:{errorId?:string;value:number|undefined;min:number;max:number;onChange:(value:number|undefined)=>void;testId?:string;id?:string;descriptionId?:string}){
 const [draft,setDraft]=useState<string|null>(null);
 return <input id={id} aria-invalid={errorId?true:undefined} aria-describedby={[descriptionId,errorId].filter(Boolean).join(' ')||undefined} data-testid={testId} type="number" min={min} max={max} value={draft??value??''} onFocus={()=>setDraft(value===undefined?'':String(value))} onChange={event=>{setDraft(event.target.value);onChange(num(event.target.value));}} onBlur={()=>setDraft(null)}/>;
}
function validPort(value:number){return Number.isInteger(value)&&value>=1024&&value<=65535;}
function fit(value:number|undefined,min:number,max:number){return typeof value==='number'&&Number.isFinite(value)?Math.min(max,Math.max(min,value)):undefined;}
export default function SettingsPage({updates,settings,onPreferencesReset,layoutKey='agentLayout',initialCategory='appearance',frontendFsm,onAskFsmRepair,onChange,onClose,onSaved,onSavingChange,onError,onOpenSkills,onOpenComputeResources,onOpenLocalCompute,onOpenSshCompute,onOpenProjects}:{onPreferencesReset:(result:StudioResponse<'onboarding.resetPreferences'>)=>void;layoutKey?:'agentLayout'|'overviewAgentLayout';initialCategory?:'appearance'|'customization';frontendFsm?:FrontendFsmClient;onAskFsmRepair?:()=>void;updates?:ReturnType<typeof useWorkspaceUpdate>;onOpenComputeResources?:()=>void;onOpenLocalCompute?:()=>void;onOpenSshCompute?:()=>void;onOpenProjects?:()=>void;onOpenSkills?:()=>void;settings:Settings;onChange:(s:Settings)=>void;onClose:()=>void;onSaved?:(s:Settings)=>void;onSavingChange?:(saving:boolean)=>void;onError:(e:unknown)=>void}){
 const chatCentered=settings[layoutKey]==='center';
 const layoutLabel=t(layoutKey==='agentLayout'?'会话与计算流程':'工具、资源与运行记录');
 const [category,setCategory]=useState<string>(initialCategory),[saving,setSaving]=useState(false);
 const {show,dismiss}=useToast();
 const savedToast=useRef<number|null>(null);
 const [portDraft,setPortDraft]=useState<number|''|null>(null);
 const [confirmReset,setConfirmReset]=useState(false),[resetError,setResetError]=useState('');
 const returnResetFocus=useRef(false);
 const [invalid,setInvalid]=useState<{field:'port'|'idle'|'approval'}|null>(null);
 const content=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(!invalid)return;
  const field=content.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
  if(!field)return;
  for(let details=field.closest('details');details;details=details.parentElement?.closest('details')??null)details.open=true;
  field.focus();
 },[invalid]);
 const portInvalid=invalid?.field==='port';
 const approvalMode=configuredApprovalMode(settings);
 const savedSettings=useRef(settings);
 const port=portDraft===''?undefined:portDraft??settings.workerPort;
 const dirty=portDraft!==null||JSON.stringify(settings)!==JSON.stringify(savedSettings.current);
 const mounted=useRef(false),saveSequence=useRef(0),savingRef=useRef(false),revision=useRef(0),settingsRef=useRef(settings);settingsRef.current=settings;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;saveSequence.current++;};},[]);
 function patch(changes:Partial<Settings>){revision.current++;if(changes.language)setLanguage(changes.language);onChange({...settings,...changes});}
 function editPort(value:number|undefined){
  if(portInvalid)setInvalid(null);
  if(value!==undefined&&validPort(value)){setPortDraft(null);patch({workerPort:value});return;}
  setPortDraft(value??'');revision.current++;
 }
 async function resetPreferences(){
  if(!confirmReset||savingRef.current||!mounted.current)return;
  savingRef.current=true;onSavingChange?.(true);setSaving(true);setResetError('');
  try{
   const result=await invoke<StudioResponse<'onboarding.resetPreferences'>>('onboarding.resetPreferences');
   const saved=result?.settings,guide=result?.setupGuide;
   if(!saved||typeof saved.theme!=='string'||typeof saved.workerRoot!=='string'||typeof saved.distribution!=='string'||
      !Number.isInteger(saved.workerPort)||typeof saved.codexPath!=='string'||typeof saved.cwd!=='string'||!Array.isArray(saved.skillRoots)||
      guide?.page!=='welcome'||typeof guide.preferenceResetId!=='string'||!guide.preferenceResetId||
      typeof guide.directory!=='string'||!guide.directory||!['workspace','profile'].includes(guide.directoryKind))
    throw Error(t('未收到完整的重置结果，请重试。'));
   if(mounted.current)onPreferencesReset(result);
  }catch(error){
   if(mounted.current)setResetError(operationErrorMessage('settings.reset-preferences',error));
  }finally{
   savingRef.current=false;
   if(mounted.current){onSavingChange?.(false);setSaving(false);}
  }
 }
 async function save(){
  if(savingRef.current||!mounted.current)return;
  if(port===undefined||!validPort(port)){setInvalid({field:'port'});setCategory('connections');return;}
  if(approvalMode==='full'&&!settings.developerComputeWorkspaceId){setInvalid({field:'approval'});setCategory('agent');return;}
  if(settings.terminalIdleMinutes!==undefined&&(!Number.isInteger(settings.terminalIdleMinutes)||settings.terminalIdleMinutes<1||settings.terminalIdleMinutes>1440)){setInvalid({field:'idle'});setCategory('connections');return;}
  const next:Settings={...settings,fontSize:fit(settings.fontSize,12,24),editorFontSize:fit(settings.editorFontSize,10,28),terminalFontSize:fit(settings.terminalFontSize,10,24),minimumFontSize:fit(settings.minimumFontSize,11,18),chatFontSize:fit(settings.chatFontSize,12,28)};
  const sequence=++saveSequence.current,submittedRevision=revision.current,submittedSettings=settings;
  savingRef.current=true;onSavingChange?.(true);setSaving(true);
  try{
   const result=await invoke<Settings>('settings',next);
   if(!mounted.current||sequence!==saveSequence.current)return;
   savedSettings.current=result;onSaved?.(result);
   if(revision.current!==submittedRevision||settingsRef.current!==submittedSettings)return;
   onChange(result);
   if(savedToast.current!==null)dismiss(savedToast.current);
   savedToast.current=show({message:t('设置已保存'),testId:'settings-save-feedback'});
  }catch(e){
   if(mounted.current&&sequence===saveSequence.current)onError(markOperationError('settings.save',e));
  }finally{
   savingRef.current=false;
   if(mounted.current&&sequence===saveSequence.current){onSavingChange?.(false);setSaving(false);}
  }
 }
 return <div className="settings-layout">
  <nav className="settings-nav" aria-label={t('设置')}>{categories.filter(([id])=>id!=='customization'||!!frontendFsm).map(([id,label,Icon])=>
   <button key={id} data-control="navigation" className={category===id?'active':''} aria-current={category===id?'page':undefined} data-testid={id==='customization'?'settings-custom-buttons':id==='developer'?'settings-developer':undefined} disabled={confirmReset&&saving} onClick={()=>{setConfirmReset(false);setResetError('');setCategory(id);}}>
    <Icon size={17} aria-hidden="true"/><span>{t(label)}</span>
   </button>)}</nav>
  <div className="settings-content" ref={content}>
   <div className="settings-section">
    <div className="settings-heading"><h2>{t(categories.find(c=>c[0]===category)?.[1]||'设置')}</h2></div>
    {category==='developer'&&<>
     <p className="settings-note" id="reset-preferences-description">{t('恢复主题、语言、字体和工作台布局的默认值，并在当前窗口重新开始新手引导。已保存的账号、SSH 连接、项目权限和作业记录都会保留。')}</p>
     {confirmReset?<div className="settings-field" role="group" aria-label={t('确认重置界面偏好和新手引导')}>
      <strong>{t('确认重置界面偏好和新手引导？')}</strong>
      {dirty&&<p className="settings-note">{t('确认后将放弃本次在设置页中尚未保存的修改。')}</p>}
      <div className="button-row">
       <Button autoFocus data-testid="cancel-reset-interface-preferences" disabled={saving} onClick={()=>{returnResetFocus.current=true;setConfirmReset(false);setResetError('');}}>{t('取消')}</Button>
       <Button variant="danger" data-testid="confirm-reset-interface-preferences" loading={saving} onClick={()=>void resetPreferences()}>{t('确认重置')}</Button>
      </div>
     </div>:<div><Button ref={node=>{if(node&&returnResetFocus.current){returnResetFocus.current=false;node.focus();}}} data-testid="reset-interface-preferences" aria-describedby="reset-preferences-description" disabled={saving} onClick={()=>setConfirmReset(true)}>{t('重置界面偏好和新手引导')}</Button></div>}
     {resetError&&<Notice severity="error" compact data-testid="reset-preferences-feedback">{resetError}</Notice>}
    </>}
    {category==='updates'&&updates&&<SoftwareUpdate {...updates}/>}
    {frontendFsm&&<div hidden={category!=='customization'}><CustomFsmSettings client={frontendFsm} disabled={saving||category!=='customization'} onAskRepair={onAskFsmRepair}/></div>}
    {category==='appearance'&&<>
     <div className="settings-form-grid">
      <label>{t('主题')}<select value={settings.theme} onChange={e=>patch({theme:e.target.value})}><option value="dark">{t('深色石墨')}</option><option value="light">{t('浅色')}</option></select></label>
      <label>{t('界面字体')}<select value={settings.fontFamily||'system'} onChange={e=>patch({fontFamily:e.target.value})}><option value="system">{t('系统默认')}</option><option value="sans">Segoe UI / Microsoft YaHei</option><option value="serif">Georgia / SimSun</option></select></label>
      <label>{t('作业徽记动效')}<select aria-label={t('作业徽记动效')} value={settings.resourceBadgeMotion||'wave'} onChange={e=>patch({resourceBadgeMotion:e.target.value as Settings['resourceBadgeMotion']})}><option value="wave">{t('从左到右的波浪')}</option><option value="breathe">{t('呼吸式明暗')}</option></select></label>
     </div>
     <div className="font-preview">
      <div className="settings-type-preview" data-testid="typography-preview">
       <strong className="settings-type-title">{t('字体预览')}</strong>
       <div className="settings-type-body">{product.name} · α · CV · Å · 300 K</div>
       <div className="settings-type-meta muted">{t('字段说明')}</div>
       <div className="settings-type-caption muted">{t('时间与计数')}</div>
      </div>
     </div>
     <div className="settings-form-grid settings-font-grid">
      <label>{t('界面字号')}<NumberSettingInput min={12} max={24} value={settings.fontSize??18} onChange={value=>patch({fontSize:value})}/></label>
      <label>{t('代码字号')}<NumberSettingInput min={10} max={28} value={settings.editorFontSize??18} onChange={value=>patch({editorFontSize:value})}/></label>
      <label>{t('终端字号')}<NumberSettingInput min={10} max={24} value={settings.terminalFontSize??17} onChange={value=>patch({terminalFontSize:value})}/></label>
      <div className="settings-field">
       <div className="settings-field-label"><label htmlFor="settings-minimum-font">{t('最小文字字号')}</label><HelpTip label={t('最小文字字号')} content={t('对话、代码编辑器与终端使用各自的字号设置。')}/></div>
       <div className="minimum-font-settings">
        <NumberSettingInput id="settings-minimum-font" testId="minimum-font" descriptionId="settings-minimum-font-description" min={11} max={18} value={settings.minimumFontSize??recommendedMinimumFontSize} onChange={value=>patch({minimumFontSize:value})}/>
        <Button size="sm" data-testid="recommended-minimum-font" onClick={()=>patch({minimumFontSize:recommendedMinimumFontSize})}>{t('使用推荐值')}</Button>
       </div>
       <small id="settings-minimum-font-description">{t('下限越高，标题与说明的字号差越小。')}</small>
      </div>
      <label>{t('Agent 对话字号')}<NumberSettingInput min={12} max={28} value={settings.chatFontSize??settings.fontSize??18} onChange={value=>patch({chatFontSize:value})}/></label>
     </div>
     {dirty&&<p className="settings-note">{t('外观修改立即预览；取消将恢复上次保存的设置。')}</p>}
    </>}
    {category==='layout'&&<>
     <div className="settings-field">
      <div className="settings-field-label"><label htmlFor="settings-agent-layout">{layoutLabel}</label><HelpTip label={layoutLabel} content={t('布局切换保留当前对话和任务选项卡，保存后下次启动继续使用。')}/></div>
      <select id="settings-agent-layout" data-testid="agent-layout" value={chatCentered?'center':'right'} onChange={e=>patch({[layoutKey]:e.target.value as 'right'|'center'})}><option value="right">{t('工作区居中 · 对话在右侧')}</option><option value="center">{t('对话居中 · 工作区在右侧')}</option></select>
     </div>
     <div className={'layout-preview '+(chatCentered?'center':'')}><span>{t('工具')}</span><span>{t(chatCentered?'Agent 对话':'工作区')}</span><span>{t(chatCentered?'工作区':'Agent 对话')}</span></div>
    </>}
    {category==='language'&&<div className="settings-field">
     <div className="settings-field-label"><label htmlFor="settings-language">{t('界面语言')}</label><HelpTip label={t('界面语言')} content={t('界面语言立即切换。用户内容、科学文件与引擎日志保留原文。')}/></div>
     <select id="settings-language" value={settings.language||'zh-CN'} onChange={e=>patch({language:e.target.value as Settings['language']})}><option value="zh-CN">简体中文</option><option value="en">English</option></select>
    </div>}
    {category==='agent'&&<>
     <DeveloperComputeOptions mode={approvalMode} workspaceId={settings.developerComputeWorkspaceId} invalid={invalid?.field==='approval'} disabled={saving}
      onModeChange={agentApprovalMode=>{if(invalid?.field==='approval')setInvalid(null);patch({agentApprovalMode,developerComputeWorkspaceId:agentApprovalMode==='full'?settings.developerComputeWorkspaceId:null});}}
      onWorkspaceChange={developerComputeWorkspaceId=>{if(invalid?.field==='approval')setInvalid(null);patch({developerComputeWorkspaceId});}}/>
     <Notice>{t('普通聊天可在项目授权范围内提交你明确委托的独立作业。多步工作流可在参数面板审阅和执行。')}</Notice>
     <Disclosure className="settings-advanced" variant="detail" summary={t('服务商高级配置')}>
      <div className="settings-form-grid">
       <label>{t('Codex 可执行路径')}<input value={settings.codexPath} onChange={e=>patch({codexPath:e.target.value})}/></label>
       <label>{t('Kimi 可执行路径')}<input value={settings.kimiPath??'kimi'} onChange={e=>patch({kimiPath:e.target.value})}/></label>
       <label>{t('Qwen 可执行路径')}<input value={settings.qwenPath??'qwen'} onChange={e=>patch({qwenPath:e.target.value})}/></label>
       <label>{t('Agent 工作目录')}<input value={settings.cwd} onChange={e=>patch({cwd:e.target.value})}/></label>
      </div>
      <p className="settings-note">{t('Kimi 使用本地 CLI 和设备登录。当前 Qwen 使用「账号与 API」中的 API 配置。')}</p>
     </Disclosure>
    </>}
    {category==='permissions'&&<div className="settings-action-line">
     <p className="settings-note">{t('管理计算项目可用的资源与运行限额。')}</p>
     <button className="button" data-testid="settings-project-management" disabled={saving||!onOpenProjects} onClick={onOpenProjects}>{t('计算项目')}</button>
    </div>}
    {category==='connections'&&<>
     <button className="button" data-testid="settings-connect-resources" disabled={saving||!onOpenComputeResources} onClick={onOpenComputeResources}>{t('管理计算资源')}</button>
     <div className="settings-field"><label htmlFor="settings-terminal-idle">{t('会话终端空闲时长（分钟）')}</label>
      <NumberSettingInput id="settings-terminal-idle" testId="terminal-idle-minutes" min={1} max={1440} errorId={invalid?.field==='idle'?'settings-idle-error':undefined} value={settings.terminalIdleMinutes??60} onChange={value=>{if(invalid?.field==='idle')setInvalid(null);patch({terminalIdleMinutes:value});}}/>
      {invalid?.field==='idle'&&<span id="settings-idle-error" className="field-error" role="alert">{t('终端空闲时长须为 1 到 1440 分钟。')}</span>}
     </div>
     <Disclosure className="settings-advanced" variant="section" summary={t('默认本地服务与已有集群')} forceOpen={portInvalid}>
      <div className="button-row">
       <button className="button" data-testid="settings-connect-local" disabled={saving||!onOpenLocalCompute} onClick={onOpenLocalCompute}>{t('本地 WSL')}</button>
       <button className="button" data-testid="settings-connect-ssh" disabled={saving||!onOpenSshCompute} onClick={onOpenSshCompute}>{t('SSH 手动配置')}</button>
      </div>
      <label className="check-label"><input type="checkbox" checked={settings.autoDiscoverCompute!==false} onChange={e=>patch({autoDiscoverCompute:e.target.checked})}/>{t('连接时自动发现并登记已有本地环境')}</label>
      <p className="settings-note">{t('复用现有解释器与源码，记录 CUDA 观察结果；不安装软件、不更改项目授权或提交任务。')}</p>
      <label className="settings-field">{t('WSL 发行版')}<input value={settings.distribution} onChange={e=>patch({distribution:e.target.value})}/></label>
      <Disclosure className="settings-advanced" variant="detail" summary={t('作业服务高级配置')} forceOpen={portInvalid}>
       <div className="settings-form-grid">
        <label>{t('作业服务目录')}<input value={settings.workerRoot} onChange={e=>patch({workerRoot:e.target.value})}/></label>
        <div className="settings-field">
         <label htmlFor="settings-worker-port">{t('作业服务端口')}</label>
         <NumberSettingInput id="settings-worker-port" testId="worker-port" errorId={portInvalid?'settings-port-error':undefined} min={1024} max={65535} value={port} onChange={editPort}/>
         {portInvalid&&<span id="settings-port-error" className="field-error" role="alert">{t('作业服务端口须为 1024 到 65535 的整数。')}</span>}
        </div>
       </div>
       <p className="settings-note">{t('保存后重新连接 WSL 以应用设置。引擎路径在计算环境中登记。')}</p>
      </Disclosure>
     </Disclosure>
    </>}
    {category==='data'&&<MaterialsProjectSettings onError={onError}/>}
    {category==='science'&&<>
     <div className="settings-field">
      <label htmlFor="settings-user-cache">{t('本地用户缓存目录')}</label>
      <div className="input-with-button">
       <input id="settings-user-cache" data-testid="user-cache-directory" value={settings.userCacheDirectory??''} placeholder={t('使用默认目录')} onChange={e=>patch({userCacheDirectory:e.target.value})}/>
       <button className="button" disabled={saving} onClick={()=>void invoke<string|null>('file.choose',{directory:true}).then(dir=>{if(dir&&mounted.current)patch({userCacheDirectory:dir});}).catch(onError)}>{t('选择目录')}</button>
      </div>
     </div>
     <p className="settings-note">{t('Agent 在这里读写本地技能。更换目录会复制已有技能，保留原件。')}</p>
     <button className="button" onClick={onOpenSkills} disabled={saving||!onOpenSkills}>{t('打开科学资源与技能')}</button>
    </>}
   </div>
   {((category!=='customization'&&category!=='developer')||(dirty&&!confirmReset))&&<div className="settings-footer">
    <span>{dirty?t('未保存修改'):''}</span>
    <Button disabled={saving} disabledReason={t('正在处理…')} onClick={onClose}>{t('取消')}</Button>
    <Button variant={category==='updates'?'secondary':'primary'} loading={saving} disabledReason={t('正在处理…')} onClick={()=>void save()}><Save size={15} aria-hidden="true"/>{t('保存设置')}</Button>
   </div>}
  </div>
 </div>;
}
