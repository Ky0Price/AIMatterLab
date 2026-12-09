import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import {EmptyState, ErrorState} from '../../ui/States';
import {useToast} from '../../ui/Toast';
import {useEffect,useRef,useState} from 'react';
import {BookOpen,RefreshCw,Save,ChevronRight} from 'lucide-react';
import {invoke} from '../../api/studio';
import {type AgentProvider,type ScientificSkillCatalog,type ScientificSkillFunction} from '../../../contracts/dto/agent';
import {type Settings} from '../../../contracts/dto/settings';
import {type SkillAttachment} from '../conversations/agent-types';
import {t} from "../../ui/i18n";
import Tooltip from "../../ui/Tooltip";
import ToolPackagesPanel from "./ToolPackagesPanel";
import AimlabSourcesPanel from './AimlabSourcesPanel';
import './skills.css';
const providers:AgentProvider[]=['codex','kimi','qwen','deepseek','compatible'];
const sources=[['pygas','pyGAS'],['gpumd','GPUMD'],['pydyn','PyDyn'],['hotpp','HotPP'],['torchnep','TorchNEP']] as const;
const names:Record<string,string>={'md.pydyn':'PyDyn 分子动力学','md.gpumd':'GPUMD 分子动力学','sampling.pydyn':'PyDyn 增强采样','sampling.gpumd':'GPU-Sampling 增强采样','neb.gpumd':'GPU-Sampling NEB 路径','pygas.cv':'组合 pyGAS CV','pygas.bias':'配置 pyGAS Bias','pygas.compile':'构建与验证 Bias','pygas.monitor':'采样监视与诊断','pygas.opes':'OPES 采样','pygas.contract':'检查引擎采样契约','analysis.trajectory':'轨迹与 CV 分析','analysis.wtmetad':'WTMetaD 重加权','analysis.opes':'OPES 重加权','training.nep':'NEP 训练与测试','training.hotpp':'HotPP 训练与测试','training.torchnep':'TorchNEP 接入参考','learning.nepmaker':'NEP 主动学习规划','learning.activemiao':'HotPP 主动学习规划','external.dft':'外部 DFT 复算请求','neb.pydyn':'PyDyn NEB 接入参考','structure.ase':'ASE 结构准备与检查','structure.materials-project':'Materials Project 结构查询','assets.inspect-register':'数据检查与登记','assets.collect-transfer':'产物收集与交接','assets.processing-request':'数据处理请求','viewer.structure-trajectory':'结构与轨迹预览','environment.probe':'计算环境探测','cluster.connection-setup':'集群连接与环境配置','compute.queue':'队列、日志与状态','cluster.lsf-slurm-deployment':'LSF / Slurm 提交准备','installation.readiness':'安装与就绪检查','workspace.bundle-handoff':'工作区输入与结果交接','environment.gpu-sampling-compatibility':'GPU-Sampling 兼容性检查','workflow.orchestrate':'任务编排与参数依据','pygas.custom-cv':'自定义 CV 定义与审阅'};
function group(route:ScientificSkillFunction){return route.phase==='analysis'||route.id.startsWith('analysis.')?'分析与结果':route.id.startsWith('md.')||route.id.startsWith('sampling.')||route.id.startsWith('neb.')?'模拟与路径':route.id.startsWith('pygas.')?'CV 与 Bias':route.id.startsWith('training.')||route.id.startsWith('learning.')?'力场与主动学习':route.id.startsWith('structure.')||route.id.startsWith('assets.')||route.id.startsWith('viewer.')?'结构与数据':'环境、集群与编排';}
const split=(value:string)=>value.split('\n').map(v=>v.trim()).filter(Boolean);
function boundedCatalog(value:unknown):ScientificSkillCatalog{
 const catalog=value as ScientificSkillCatalog;
 const text=(v:unknown,max=512)=>typeof v==='string'&&v.length>0&&v.length<=max;
 const texts=(v:unknown)=>Array.isArray(v)&&v.length<=32&&v.every(item=>text(item));
 if(!catalog||catalog.schema_version!==1||!Array.isArray(catalog.functions)||catalog.functions.length>256||catalog.functions.some(route=>!route||!text(route.id,128)||!text(route.phase,128)||!text(route.status)||!texts(route.engines)||!texts(route.tools)||!texts(route.sources)||!['allowed','permission_required'].includes(route.permission)||!['registered','unregistered'].includes(route.source_status)||(route.title!==undefined&&!text(route.title))))throw Error(t('功能目录格式无效，未使用此响应'));
 return catalog;
}
function boundedLocal(value:unknown):any[]{if(!Array.isArray(value)||value.length>2048||value.some(item=>!item||typeof item.name!=='string'||item.name.length>512||typeof item.path!=='string'||!item.path||item.path.length>32768))throw Error(t('本地技能目录格式无效，未使用此响应'));return value;}

export default function SkillsWorkbench({provider,conversationId,onOpenConversation,settings,onSaved,onSelect,selected,onError}:{provider:AgentProvider;conversationId?:string;onOpenConversation?:()=>void;settings:Settings;onSaved:(value:Settings)=>void;onSelect:(value:SkillAttachment)=>void;selected?:SkillAttachment;onError:(e:unknown)=>void}){
 const toast=useToast();
 const [catalog,setCatalog]=useState<ScientificSkillCatalog|null>(null),[local,setLocal]=useState<any[]>([]),[loading,setLoading]=useState(false),[errors,setErrors]=useState<string[]>([]),[query,setQuery]=useState('');
 const [sourceText,setSourceText]=useState((settings.sourceRoots||[]).join('\n')),[skillText,setSkillText]=useState((settings.skillRoots||[]).join('\n'));
 const [draft,setDraft]=useState(settings),[target,setTarget]=useState<AgentProvider>(provider),[dirty,setDirty]=useState(false),[saving,setSaving]=useState(false),[configure,setConfigure]=useState(false),[diagnostic,setDiagnostic]=useState<any>(null);
 const [refreshedAt,setRefreshedAt]=useState<number|null>(null);
 const [configLoaded,setConfigLoaded]=useState(false);const changesRef=useRef<Partial<Settings>>({});const dirtyRef=useRef(false);
 const request=useRef(0),activeRead=useRef(false),providerRef=useRef(provider);providerRef.current=provider;const mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;request.current++;};},[]);
 useEffect(()=>{if(!dirty){setDraft(settings);setSourceText((settings.sourceRoots||[]).join('\n'));setSkillText((settings.skillRoots||[]).join('\n'));}},[settings]);
 useEffect(()=>{setCatalog(null);setTarget(provider);setRefreshedAt(null);void refresh();},[provider]);
 async function refresh(manual=false){
  if(providerRef.current!==provider||manual&&activeRead.current)return;
  const seq=++request.current,owner=provider;activeRead.current=true;setLoading(true);setErrors([]);
  const results=await Promise.allSettled([invoke<ScientificSkillCatalog>('scientific.skills',{provider:owner}),invoke<any[]>('skills.catalog'),invoke<{settings:Settings}>('state')]);
  if(!mounted.current||seq!==request.current||providerRef.current!==owner)return;
  const next:string[]=[];
  if(results[0].status==='fulfilled'){try{setCatalog(boundedCatalog(results[0].value));}catch(error){next.push(String(error));}}
  else next.push(t('功能目录读取失败')+': '+String(results[0].reason));
  if(results[1].status==='fulfilled'){try{setLocal(boundedLocal(results[1].value));}catch(error){next.push(String(error));}}
  else next.push(t('本地技能读取失败')+': '+String(results[1].reason));
  if(results[2].status==='fulfilled'){
   setConfigLoaded(true);
   if(!dirtyRef.current){const value=results[2].value.settings;setDraft(value);setSourceText((value.sourceRoots||[]).join('\n'));setSkillText((value.skillRoots||[]).join('\n'));}
  }else next.push(t('资源设置读取失败')+': '+String(results[2].reason));
  activeRead.current=false;setErrors(next);setLoading(false);
  if(!next.length){setRefreshedAt(Date.now());if(manual)toast.show({message:t('已刷新')});}
 }
 function patch(value:Partial<Settings>){dirtyRef.current=true;changesRef.current={...changesRef.current,...value};setDraft(old=>({...old,...value}));setDirty(true);}
 function consent(source:string){return source==='pygas'?draft.pygasSkillProviders||[]:draft.scientificSkillProviders?.[source]||[];}
 function toggle(source:string,enabled:boolean){const values=enabled?[...new Set([...consent(source),target])]:consent(source).filter(p=>p!==target);if(source==='pygas')patch({pygasSkillProviders:values});else patch({scientificSkillProviders:{...draft.scientificSkillProviders,[source]:values}});}
 async function save(){if(!configLoaded)return;setSaving(true);try{await invoke<Settings>('settings',{...changesRef.current});const state=await invoke<{settings:Settings}>('state');const value=state.settings;if(!mounted.current)return;setDraft(value);setSourceText((value.sourceRoots||[]).join('\n'));setSkillText((value.skillRoots||[]).join('\n'));dirtyRef.current=false;changesRef.current={};setDirty(false);toast.show({message:t('设置已保存')});onSaved(value);await refresh();}catch(error){if(mounted.current)onError(error);}finally{if(mounted.current)setSaving(false);}}
 const routes=(catalog?.functions||[]).filter(route=>[names[route.id],route.title,route.id,route.phase,...route.engines,...route.sources].join(' ').toLowerCase().includes(query.toLowerCase()));
 const groups=[...new Set(routes.map(group))];
 return <div className="page skills-workbench" data-testid="skills-workbench">
  <div className="page-heading">
   <h1>{t('科学资源与技能')}</h1><Button data-testid="refresh-scientific-resources" loading={loading} onClick={()=>void refresh(true)}>{!loading&&<RefreshCw size={15}/>}
    {t(loading?'正在读取资源…':errors.length?'重试读取资源':'刷新资源')}</Button>
  </div>
  {errors.length>0&&<ErrorState data-testid="scientific-resources-error" title={t('暂时无法读取全部科学资源')} retained={t('本地修改仍保留。')} details={<ul>{errors.map((error,index)=><li key={index}>{error}</li>)}</ul>}/>}
  <div className="skill-catalog-meta">
   <div className="skill-automatic"><BookOpen size={15}/><Tooltip content={t('目录和共享许可不代表已载入；实际引用记录显示在对应对话中。')}>{t('当前 Agent 服务商')} · <strong>{provider==='deepseek'?'DeepSeek API':provider}</strong></Tooltip></div>
   <span className="muted" data-testid="resource-refresh-status">{refreshedAt!==null&&<>{t('已刷新')} · {new Date(refreshedAt).toLocaleTimeString()}</>}</span>
  </div>
  <section className="skill-functions">
   <div className="skill-section-heading">
    <h2><Tooltip content={t('描述目标即可。Agent 按当前任务选择对应指导，无需逐个勾选技能。')}>{t('按功能查看指导')}</Tooltip></h2>
    <input aria-label={t('查找任务或工具')} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t('例如：重加权、NEB、HotPP…')}/>
   </div>
   {!loading&&catalog&&!routes.length&&<EmptyState title={t('没有匹配的功能')} body={t(query?'例如：重加权、NEB、HotPP…':'任务指导暂不可用')} action={query&&<Button onClick={()=>setQuery('')}>{t('清除搜索')}</Button>}/>}
   {groups.map(name=>{
    const members=routes.filter(route=>group(route)===name);
    return <Disclosure className="skill-function-group" key={name} open={query?true:undefined} summary={<>{t(name)} <span className="skill-group-count">{members.length}</span></>}>
     {members.map(route=>{
      const name=t(names[route.id]||route.title||route.id),available=route.permission==='allowed'&&route.source_status!=='unregistered';
      const attached=selected&&'functionId' in selected&&selected.functionId===route.id;
      const source=route.sources.map(source=>source==='studio'?'AIMatterLab':source).join(' + ');
      const limitation=route.status.startsWith('planned')?'规划参考 · 执行器未接入':route.status.includes('source_guidance_only')?'源码指导 · 需检查工具能力':null;
      return <div className="skill-function" key={route.id}>
       <div className="skill-function-info"><strong>{name}</strong>
        <p className="skill-route-meta"><span>{source}</span><span className={available?'':'skill-permission'}>{t(route.permission==='permission_required'?'需设置共享许可':route.source_status==='unregistered'?'公开源码未登记':'可引用指导')}</span>{limitation&&<span>{t(limitation)}</span>}</p>
        <Disclosure summary={<>{t('范围与限制')}</>}>
         {(route.status.includes('missing_project_skill')||route.status.includes('missing_MD_skill'))&&<p>{t('AIMatterLab 指导 · 无上游专用技能')}</p>}
         <p>{route.id} · {route.phase} · {route.status}</p>{route.engines.length>0&&<p>{route.engines.join(', ')}</p>}
         <small>{t('指导可用性不代表该引擎或功能已经运行验证。')}</small>
        </Disclosure>
       </div>
       <Button  data-selected={attached||undefined} disabled={!available} onClick={()=>onSelect({attachmentId:crypto.randomUUID(),name,functionId:route.id})}>{t(attached?'已选择 · 下条消息':'用于下条消息')}<ChevronRight size={15}/></Button>
      </div>;
     })}
    </Disclosure>;
   })}
  </section>
  <ToolPackagesPanel provider={provider} onSelect={onSelect} key={conversationId||provider} onOpenConversation={onOpenConversation}/>
  <AimlabSourcesPanel/>
  <Disclosure className="card skill-config" open={configure} onToggle={e=>setConfigure(e.currentTarget.open)} summary={<>{t('管理资源与公开内容共享')}{dirty&&<span className="tag">{t('未保存')}</span>}</>}><p>{t('仅分享白名单公开文档；私有技能、凭据和 SSH 信息不在自动共享范围。')}</p><label>{t('共享给服务商')}<select aria-label={t('共享给服务商')} disabled={saving||!configLoaded} value={target} onChange={e=>setTarget(e.target.value as AgentProvider)}>{providers.map(p=><option key={p} value={p}>{p==='deepseek'?'DeepSeek API':p}</option>)}</select></label><div className="skill-sharing-options">{sources.map(([id,label])=><label key={id}><input type="checkbox" checked={consent(id).includes(target)} disabled={saving||!configLoaded} onChange={e=>toggle(id,e.target.checked)}/>{label}</label>)}</div><p className="muted">{t('此处只调整共享对象，不切换 Agent 服务商。更改在保存后生效。')}</p><Disclosure summary={<>{t('高级目录与源码配置')}</>}><h3>{t('自动附加的源码范围')}</h3><div className="source-scope-options">{sources.map(([id,label])=><label key={id}><input type="checkbox" aria-label={t('启用源码')+' · '+label} disabled={saving||!configLoaded} checked={draft.sourceIds===undefined||draft.sourceIds.includes(id)} onChange={e=>{const current=draft.sourceIds??sources.map(([key])=>key);patch({sourceIds:e.target.checked?[...new Set([...current,id])]:current.filter(key=>key!==id)});}}/>{label}</label>)}</div><p>{t('只自动附加勾选的源码摘要。保存后重连作业服务生效。已登记计算环境不受影响；已有 worker 源码目录仍由原登记管理。')}</p><label>{t('源码目录 · 每行一个')}<textarea aria-label={t('源码目录 · 每行一个')} rows={4} disabled={saving||!configLoaded} value={sourceText} onChange={e=>{setSourceText(e.target.value);patch({sourceRoots:split(e.target.value)});}}/></label><label>{t('额外技能根目录 · 每行一个')}<textarea aria-label={t('额外技能根目录 · 每行一个')} rows={4} disabled={saving||!configLoaded} value={skillText} onChange={e=>{setSkillText(e.target.value);patch({skillRoots:split(e.target.value)});}}/></label><Button  onClick={()=>void invoke('sources.diagnose').then(setDiagnostic).catch(onError)}>{t('检查工具链接')}</Button>{diagnostic&&<div className="skill-source-observations">{diagnostic.sources?.map((s:any)=><div key={s.id}><strong>{s.name} · {s.status}</strong><Disclosure summary={<>{t('来源与版本')}</>}><p className="mono">{s.root}</p><p>{s.commit||t('版本未知')} · {t(s.dirty?'存在本地修改':'源码未修改')}</p></Disclosure></div>)}<Disclosure summary={<>{t('工具覆盖')}</>}>{diagnostic.tools?.map((item:any)=><p key={item.id}>{item.id} · {t('源码')}: {item.source_status} · {t('适配器')}: {item.adapter_status} · runtime: {item.runtime_status}</p>)}</Disclosure><Disclosure summary={<>{t('已登记环境')}</>}>{diagnostic.worker?.environments?.map((environment:any)=><div key={environment.id}><strong>{environment.name}</strong>{Object.entries(environment.executables||{}).map(([name,value]:any)=><p key={name}>{name}: {value.status}</p>)}</div>)}</Disclosure><p>{t('仅文件可用性检查；不等于运行或科学验证。')}</p></div>}</Disclosure><div className="button-row"><Button variant="primary"  disabled={!dirty||saving||!configLoaded} data-testid="save-scientific-skills" onClick={()=>void save()}><Save size={15}/>{t(saving?'保存中…':'保存资源设置')}</Button></div></Disclosure>
  <Disclosure className="card skill-local" summary={<>{t('高级：手动附加本地技能')} · {local.length}</>}><p>{t('仅在下条消息显式引用所选技能。请确认目标服务商可以读取该内容。')}</p>{local.map(s=><div className="skill-function" key={s.path}><div><strong>{s.name}</strong><p>{s.shortDescription||s.description}</p><Disclosure summary={<>{t('来源路径')}</>}><p className="mono">{s.path}</p></Disclosure></div><Button  disabled={s.enabled===false} onClick={()=>onSelect({attachmentId:crypto.randomUUID(),name:s.name,path:s.path})}>{t('用于下条消息')}</Button></div>)}{!loading&&!errors.length&&!local.length&&<EmptyState title={t('未发现本地技能')} body={t('未发现本地技能。可在资源配置中添加额外技能目录。')} action={<Button onClick={()=>setConfigure(true)}>{t('管理资源与公开内容共享')}</Button>}/>}</Disclosure>
 </div>;
}
