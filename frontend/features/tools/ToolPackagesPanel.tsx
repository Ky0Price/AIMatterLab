import Disclosure from '../../ui/Disclosure';
import {useEffect} from 'react';
import {EmptyState, ErrorState, LoadingState} from '../../ui/States';
import {useToast} from '../../ui/Toast';
import Button from '../../ui/Button';
import Notice from '../../ui/Notice';
import type {AgentProvider} from '../../../contracts/dto/agent';
import type {ToolPackageInspection,ToolPort,ToolParameter} from '../../../contracts/dto/tools';
import type {SkillAttachment} from "../conversations/agent-types";
import {t} from "../../ui/i18n";
import Tooltip from '../../ui/Tooltip';
import toolSources from '../../../installation/tool-sources.json';
import {referenceConfigurationSupported,useToolPackages} from './useToolPackages';
import './tool-packages.css';

const short=(value:string)=>value.slice(0,12);
const supportedProviders:AgentProvider[]=['codex','kimi','qwen','deepseek','compatible'];
const testReason=(test:{status:string;reason?:string|null})=>test.reason||(['failed','cancelled'].includes(test.status)?t('服务未返回具体原因，请检查对应原任务。'):'');
function fields(title:string,values:(ToolPort|ToolParameter)[]){
 const row=(value:ToolPort|ToolParameter)=><li key={value.id}><strong>{value.id}</strong> · {value.type}{'format' in value?' · '+value.format:''} · {t(value.required?'必需':'可选')}<p>{value.description}</p>{!value.required&&<p>{t('默认值')}: <code>{JSON.stringify(value.default)}</code> · {value.default_behavior} · {t('来源')}: {value.default_source}</p>}<small>{t('展示优先级')} {value.display.priority} · {value.display.reason}</small></li>;
 const ordered=[...values].sort((a,b)=>b.display.priority-a.display.priority),primary=ordered.filter(value=>!value.display.advanced),advanced=ordered.filter(value=>value.display.advanced);
 return <div><h5>{t(title)}</h5>{primary.length?<ul>{primary.map(row)}</ul>:<p className="muted">{t('无')}</p>}{advanced.length>0&&<Disclosure summary={<>{t('高级参数与资源')} · {advanced.length}</>}><ul>{advanced.map(row)}</ul></Disclosure>}</div>;
}
function declaration(value:ToolPackageInspection){const manifest=value.manifest;return <Disclosure className="tool-package-declaration" summary={<>{t('声明、参数与测试覆盖')}</>}><p>{t('源码提交')}: <code>{value.source_commit}</code></p><p>{t('包版本')}: <code>{value.package_version}</code></p><p>{t('环境')}: {manifest.environment.hardware} · {manifest.environment.parallelism.supported.join(', ')} · threads {manifest.environment.parallelism.threads} / processes {manifest.environment.parallelism.processes} / GPUs {manifest.environment.parallelism.gpus}</p><p>{manifest.environment.requirements.join(' · ')}</p><p>{t('手册')}: {manifest.manual} · {t('交付技能')}: {value.delivery_skill.name} · {manifest.guidance.delivery}</p>{manifest.functions.map(feature=><Disclosure key={feature.id} summary={<>{feature.name} · {feature.id}</>}><p>{feature.description}</p><p>{feature.engine||t('未声明执行引擎')} · {feature.entrypoint}</p>{fields('输入',feature.inputs)}{fields('输出',feature.outputs)}{fields('参数',feature.parameters)}<p>{t('对应测试')}: {feature.tests.join(', ')}</p></Disclosure>)}<h4>{t('测试用例与通过标准')}</h4><p>{manifest.tests.introduction}</p>{manifest.tests.cases.map(test=><Disclosure key={test.id} summary={<>{test.id} · {test.function_id}</>}><p>{test.instructions} · {test.entrypoint}</p><p>{t('随包资源')}: {test.resources.join(', ')||t('无')}</p><ul>{test.expected_outputs.map(output=><li key={output.path}>{output.path} · {output.format} · {output.description}</li>)}</ul><ul>{test.pass_criteria.map(criterion=><li key={criterion}>{criterion}</li>)}</ul></Disclosure>)}</Disclosure>;}

export default function ToolPackagesPanel({provider,onSelect}:{provider:AgentProvider;onSelect:(value:SkillAttachment)=>void}){
 const state=useToolPackages({provider,onSelect}),{record,candidate,configuration,execution,context}=state,working=!!state.busy;
 const registeredCandidate=candidate&&state.packages.some(value=>value.package_id===candidate.inspection.package_id),samePackage=record&&candidate&&record.package_id===candidate.inspection.package_id;
 const canShare=context?.hasConversation&&!!context.owner_key&&context.provider===provider&&state.sharingProvider===context.provider;
 const toast=useToast();
 useEffect(()=>{if(state.notice)toast.show({message:t(state.notice),severity:state.notice.startsWith('已取消')?'info':'success'});},[state.notice,toast]);
 const canGrant=canShare&&(state.bound||context?.configuration_id===execution?.configuration_id&&context?.providers.includes(provider));
 const canUpdate=!!samePackage&&candidate.inspection.package_version!==record.package_version;
 const canRelocate=!!samePackage&&!canUpdate&&candidate.root!==record.package_root;
 const canRegister=!!candidate&&!registeredCandidate;
 const canConfigure=!!record&&referenceConfigurationSupported(record);
 const targeting=state.configuring&&(!configuration||!state.environmentId||!state.projectId);
 const stages=[
  [targeting,'plan'],
  [execution?.execution_skill,'bind'],
  [configuration?.status==='planned','execute'],
  [!execution&&configuration?.install?.status==='passed','activate'],
  [canRegister,'register'],[canUpdate,'update'],[canRelocate,'relocate'],
  [canConfigure&&!configuration,'configure'],[!record&&!candidate,'choose'],
 ] as const;
 const primary=stages.find(([available])=>available)?.[1];
 const variant=(action:typeof stages[number][1])=>primary===action?'primary':'secondary';
 function recover(){
  const source=state.configurationSource;
  if(configuration)state.status();
  else if(source)state.chooseConfiguration(source.configuration_id);
  else if(state.selected&&!record)state.selectPackage(state.selected,state.version||undefined);
  else void state.refresh();
 }
 return <section className="tool-packages-panel" data-testid="tool-packages-panel">
  <header className="skill-section-heading">
   <h2><Tooltip content={t('登记保存工具声明和源码快照。真实环境的安装与测试通过后，再生成该环境的执行技能。')}>{t('工具包与执行环境')}</Tooltip></h2>
   <div className="button-row"><Button variant={variant('choose')} disabled={working} onClick={state.choose} data-testid="tool-package-choose">{t('选择并检查工具包')}</Button><Button disabled={state.loading||working} onClick={()=>void state.refresh()}>{t('刷新工具包目录')}</Button></div>
  </header>
  <label>{t('已登记工具包')}<select aria-label={t('已登记工具包')} value={state.selected} onChange={event=>state.selectPackage(event.target.value)}><option value="">{t('选择工具包')}</option>{state.packages.map(value=><option key={value.package_id} value={value.package_id}>{value.name} · {value.package_id}</option>)}</select></label>
  <Disclosure className="tool-source-list" data-testid="tool-source-list" summaryProps={{"data-guide-target": "tool-sources"}} summary={<>{t('随版本收录的源码仓库')}</>}>
   <p>{t('复制命令拉取所列分支，再按仓库内的安装说明操作。分支版本可能与历史验收提交不同。')}</p>
   <ul>{toolSources.map(tool=><li key={tool.url}>
    <strong>{tool.name}</strong>
    <span>{t(tool.integration_status==='source_only'?'源码与指南':'有内置适配')} · <code title={tool.validated_commit}>{short(tool.validated_commit)}</code></span>
    {tool.local_candidate?<span>{t('使用已核验的本地检出；远端分支尚无此提交。')} <code>{tool.validated_commit}</code></span>:<code className="tool-source-command" dir="ltr">git clone --branch {tool.branch} {tool.url}</code>}
    <span>{t('安装说明')} · <code>{tool.guide}</code></span>
   </li>)}</ul>
  </Disclosure>
  {(state.busy||state.loading)&&<LoadingState label={state.busy?t(state.busy)+'…':t('正在读取工具包元数据…')}/>}
  {state.error&&<ErrorState data-testid="tool-package-error" title={t('暂时无法读取或更新工具包')} retained={t('本地修改仍保留。')} details={<pre>{state.error}</pre>} action={<Button disabled={working||state.loading} onClick={recover}>{t('刷新状态')}</Button>}/>}
  {state.notice&&<Notice compact announce={false} data-testid="tool-package-notice">{t(state.notice)}</Notice>}
  {!state.loading&&!working&&!state.error&&!record&&!candidate&&!state.packages.length&&<EmptyState title={t('没有已登记的工具包')} body={t('选择并检查工具包')}/>}
  {candidate&&<div className="tool-package-candidate" data-testid="tool-package-candidate"><h3>{t('检查结果')} · {candidate.inspection.manifest.name}</h3><p>{t('定义检查通过；安装与功能测试未运行。')}</p><p className="mono">{candidate.root}</p>{declaration(candidate.inspection)}<div className="button-row"><Button variant={variant('register')} disabled={working||!canRegister} onClick={()=>state.changePackage('register')}>{t('登记此工具包')}</Button>{samePackage&&<><Button variant={variant('update')} disabled={working||!canUpdate} onClick={()=>state.changePackage('update')}>{t('更新为此版本')}</Button><Button variant={variant('relocate')} disabled={working||!canRelocate} onClick={()=>state.changePackage('relocate')}>{t('仅更新包位置')}</Button></>}</div>{registeredCandidate&&!samePackage&&<p>{t('此工具已登记。先在上方选择同一工具，再检查新版本或新位置。')}</p>}</div>}
  {record&&<div data-testid="tool-package-record"><h3>{record.manifest.name}</h3><label>{t('已保存版本')}<select aria-label={t('已保存版本')} value={state.version} onChange={event=>state.selectPackage(record.package_id,event.target.value)}>{record.versions.map(value=><option key={value} value={value}>{short(value)}</option>)}</select></label><p>{t('登记状态')}: definition_checked · {t('安装')}: not_run · {t('定义记录中的测试')}: not_run</p><p className="mono">{record.package_root}</p><Disclosure summary={<>{t('不可变快照与历史位置')}</>}><p className="mono">{record.snapshot_root}</p>{record.package_roots.map(value=><p key={value} className="mono">{value}</p>)}</Disclosure>{declaration(record)}
   <h3>{t('配置真实执行环境')}</h3>{!canConfigure?<Notice compact announce={false}  data-testid="tool-package-unsupported">{t('当前配置器仅支持固定 CPU installation.check / worker 参考；此工具的配置尚不支持。工具定义仍可登记。')}</Notice>:<><p>{t('作业服务会核对固定参考源码。以下工程检查不代表科学验证。')}</p><Button variant={variant('configure')} disabled={working} onClick={state.startConfiguration} data-testid="tool-configuration-start">{t('配置此版本')}</Button></>}
   {state.configurations.length>0&&<label>{t('已登记配置')}<select aria-label={t('已登记配置')} value={configuration?.configuration_id||state.selectedConfigurationId} onChange={event=>state.chooseConfiguration(event.target.value)}><option value="">{t('选择后读取真实状态')}</option>{state.configurations.map(value=><option key={value.configuration_id} value={value.configuration_id}>{value.configuration_id} · {value.project_id} / {value.environment_id} · {value.worker_binding.distribution}:{value.worker_binding.port} · {value.worker_binding.root}</option>)}</select></label>}
   {state.configurationSource&&<Notice compact   data-testid="tool-configuration-source"><strong>{t('来源作业服务')}</strong><p>{state.configurationSource.worker_binding.distribution} · {state.configurationSource.worker_binding.root} · {state.configurationSource.worker_binding.port}</p><p>{t('此配置保留在原服务中；若读取失败，请在设置中恢复上述服务，再重读配置。')}</p>{!configuration&&<Button  disabled={working} onClick={()=>state.chooseConfiguration(state.configurationSource!.configuration_id)}>{t('重读所选配置')}</Button>}</Notice>}
   {state.configuring&&<div className="tool-package-target" data-testid="tool-configuration-target"><label>{t('已登记计算环境')}<select aria-label={t('工具配置环境')} value={state.environmentId} disabled={working} onChange={event=>state.targetEnvironment(event.target.value)}><option value="">{t('明确选择环境')}</option>{state.environments.map(value=><option key={value.id} value={value.id}>{value.name}</option>)}</select></label><label>{t('已授权的 CPU 检查项目')}<select aria-label={t('工具配置项目')} value={state.projectId} disabled={working||!state.environmentId} onChange={event=>state.targetProject(event.target.value)}><option value="">{t('明确选择项目')}</option>{state.projects.map(value=><option key={value.id} value={value.id}>{value.name}</option>)}</select></label>{state.environmentId&&!state.projects.length&&<EmptyState title={t('没有已授权的 CPU 检查项目')} body={t('没有适用于此环境的已授权 CPU 检查项目。可显式新建项目。')}/>}<Disclosure forceOpen={!!state.environmentId&&!state.projects.length} summary={<>{t('新建独立 CPU 检查项目')}</>}><label>{t('项目名称')}<input aria-label={t('CPU 检查项目名称')} value={state.projectName} disabled={working} onChange={event=>state.setProjectName(event.target.value)}/></label><p>{t('新项目仅授权所选环境的 installation.check：30 秒、1 个并发。')}</p><Button  disabled={working||!state.environmentId||!state.projectName.trim()} onClick={state.createProject}>{t('创建检查项目')}</Button></Disclosure><Button variant={variant('plan')} disabled={working||!state.environmentId||!state.projects.some(value=>value.id===state.projectId)} onClick={state.plan} data-testid="tool-configuration-plan">{t('生成配置计划')}</Button></div>}
   {configuration&&<div className="tool-package-configuration" data-testid="tool-configuration-result"><h4>{t('真实配置状态')}: {configuration.status}</h4><p>{configuration.configuration_id} · {t('修订')} {configuration.revision}</p><p>{configuration.target.project_id} / {configuration.target.environment_id}</p><p>{t('安装位置')}: <code>{configuration.installed_prefix}</code></p><p>{t('Python')}: <code>{configuration.python.path}</code></p><p>{t('安装')}: {configuration.install.status}</p>{configuration.reason&&<Notice compact severity="error" >{configuration.reason}</Notice>}<ul>{configuration.tests.map(test=><li key={test.id}><strong>{test.id}</strong> · {test.function_id} · {test.status}<p>{test.entrypoint} · {t('原任务')}: {test.run_id||t('尚未创建')}</p>{testReason(test)&&<p>{testReason(test)}</p>}</li>)}</ul>{configuration.status==='unknown'&&<Notice compact announce={false} >{t('状态未知。保留原任务，不自动重提；请核对原尝试。')}</Notice>}{state.pollPaused&&<p>{t('自动状态读取已暂停，可手动重读。')}</p>}<div className="button-row"><Button  disabled={working} onClick={state.status}>{t('重读真实状态')}</Button><Button variant={variant('execute')} data-testid="tool-configuration-execute" disabled={working||configuration.status!=='planned'} onClick={state.execute}>{t('复核并执行安装与测试')}</Button><Button variant={variant('activate')} data-testid="tool-configuration-activate" disabled={working||configuration.install?.status!=='passed'} onClick={state.activate}>{t('生成执行技能并封存前置指导')}</Button><Button  disabled={working} onClick={state.readExecution}>{t('查看执行技能与指导范围')}</Button></div></div>}
   {execution&&<div data-testid="tool-execution-skill"><h4>{t('执行技能')}: {execution.status}</h4>{execution.reason&&<Notice compact severity={execution.execution_skill?'info':'error'}>{execution.reason}</Notice>}{!!execution.check_findings?.length&&<Disclosure data-testid="tool-environment-findings" summary={<>{t('环境检查提示')} · {execution.check_findings.length}</>}><ul>{execution.check_findings.map((finding,index)=><li key={finding.code+':'+index}>{finding.message}</li>)}</ul></Disclosure>}{execution.execution_skill&&<Disclosure summary={<>{execution.execution_skill.id} · {short(execution.execution_skill.sha256)}</>}><pre>{execution.execution_skill.body}</pre></Disclosure>}<label>{t('明确授权的服务商')}<select aria-label={t('执行技能服务商')} value={state.sharingProvider} disabled={working} onChange={event=>state.setSharingProvider(event.target.value as AgentProvider|'')}><option value="">{t('请选择当前对话服务商')}</option>{supportedProviders.map(value=><option key={value} value={value}>{value}</option>)}</select></label><p>{t('已授权服务商')}: {context?.providers.join(', ')||t('尚未授权')}</p><p>{t('当前对话服务商')}: {context?.provider||provider} · {t(context?.hasConversation?'已存在对话':'尚无真实对话，请先建立对话')}</p><Button variant={variant('bind')} disabled={working||!canShare||!execution.execution_skill} onClick={state.bind} data-testid="tool-execution-bind">{t('授权当前对话并用于下条消息')}</Button>{state.bound&&<Notice compact announce={false}>{t('已绑定当前对话；实际引用仍由发送时的权限和环境检查决定。')}</Notice>}
    <Disclosure summary={<>{t('配置、修复或升级的指导授权')}</>}><p>{t(state.purpose==='repair'?'修复授权随当前委托保留，覆盖同一会话、项目、环境和所选资源内的重试及重启；可在共享设置撤销。':'配置与升级指导按所选资源限时授权。')}</p><label>{t('读取用途')}<select aria-label={t('前置指导读取用途')} disabled={working} value={state.purpose} onChange={event=>state.setPurpose(event.target.value as 'configure'|'repair'|'update')}><option value="configure">{t('配置')}</option><option value="repair">{t('修复')}</option><option value="update">{t('升级')}</option></select></label>{(execution.guidance_resources||[]).map(resource=><label className="tool-guidance-resource" key={resource.id}><input type="checkbox" disabled={working} checked={state.resourceIds.includes(resource.id)} onChange={event=>state.toggleResource(resource.id,event.target.checked)}/><span>{resource.role} · {resource.id}</span></label>)}{!execution.guidance_resources?.length&&<p>{t('点击“查看执行技能与指导范围”读取可授权的资源标识。')}</p>}<Button  disabled={working||!canGrant||!state.resourceIds.length} onClick={state.grant} data-testid="tool-guidance-grant">{t(state.purpose==='repair'?'授权本次委托的修复指导':'限时授权所选指导')}</Button></Disclosure>
   </div>}
  </div>}
 </section>;
}
