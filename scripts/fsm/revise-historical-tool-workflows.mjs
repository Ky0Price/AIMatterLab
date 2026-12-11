import {readSource} from './portable-canvas.mjs';

const panel='frontend/features/workflows/ToolWorkflowsPanel.tsx';
const history='frontend/features/workflows/useToolWorkflows.ts';
const navigation='frontend/features/workflows/useToolWorkflowNavigation.ts';
const taskPage='frontend/features/workflows/AgentTaskPage.tsx';
const workspacePanel='frontend/features/workflows/WorkspacePanel.tsx';
const runDetail='frontend/features/runs/RunDetail.tsx';
const clusterDetail='frontend/features/cluster/ClusterRunPage.tsx';
const roadmapPanel='frontend/features/workflows/RoadmapExecutionPanel.tsx';
const app='frontend/app/App.tsx';

function anchor(file,marker) {
  const line=readSource(file).split('\n').findIndex(row=>row.includes(marker));
  if(line<0)throw Error(`Missing historical tool workflow source ${file} ${marker}`);
  return `${file}:${line+1}`;
}

// Software specification §125 retires the engineering authoring and submission
// branch. Keep the archived baseline and the historical record's canvas IDs;
// only the current graph's reachable historical read path survives.
export function reviseHistoricalToolWorkflows(graph) {
  const entry='work.group',steps='work.group_steps',receipt='work.group_review';
  const failed=entry+'.readFailed',retained=steps+'.readFailed',tracking=steps+'.trackingInterrupted';
  const historical=new Set([entry,steps,receipt]);
  const owners=new Map(graph.states.flatMap(state=>state.variants.map(variant=>[variant.id,state])));
  for(const state of graph.states) {
    for(const edge of state.edges)edge.cases=edge.cases.filter(c=>![c.fromVariant,c.toVariant].some(id=>historical.has(owners.get(id)?.id)));
    state.edges=state.edges.filter(edge=>edge.cases.length);
    if(historical.has(state.id))state.variants=state.variants.filter(v=>v.id===state.id);
  }
  function describe(id,details) {
    const owner=owners.get(id);
    Object.assign(owner.variants.find(v=>v.id===id),details);
    if(owner.id===id)Object.assign(owner,details);
  }
  function variant(parent,id,label,see,can,src) {
    const owner=owners.get(parent);
    owner.variants.push({id,label,see,can,src});
    owners.set(id,owner);
  }
  function link(from,to,kind,button,when,gain,src,otherSources=[]) {
    const owner=owners.get(from),target=owners.get(to).id;
    let edge=owner.edges.find(e=>e.to===target&&e.kind===kind&&e.button===button);
    if(!edge)owner.edges.push(edge={to:target,kind,button,cases:[]});
    edge.cases.push({fromVariant:from,toVariant:to,when,gain,src,otherSources});
  }

  describe('work.workspace',{
    see:'当前工作区、导入记录、待导入输入和项目路径。普通草稿不展示旧工程流程卡。',
    src:anchor(workspacePanel,'data-testid="workspace-choice"'),
  });
  const header=anchor(panel,"'历史工具组流程'");
  const mount=anchor(taskPage,'const originalFocus=viewActive&&toolWorkflowFocus?.task_id===task.id');
  const disclosure=anchor(taskPage,'data-testid="workflow-workspace-entry"');
  const execution=anchor(panel,'data-testid="tool-workflow-execution"');
  const error=anchor(panel,'data-testid="tool-workflow-error"');
  const retry=anchor(panel,"t('重试')");
  const refresh=anchor(panel,"t('核对原流程状态')");
  const review=anchor(panel,'data-testid="tool-step-review"');
  const findings=anchor(panel,"'tool-step-findings-'");
  const interrupted=anchor(panel,'tool-workflow-tracking-interrupted');
  const open=anchor(runDetail,'data-testid="open-tool-workflow-step"');
  const originalLocation=anchor('backend/main/workspace/tool-workflows.mjs','async locateRun(value)');
  const locate=anchor(navigation,'const location=await');
  const acknowledge=anchor(navigation,'setFocused({selection:selected,focus:');
  const locateFailure=anchor(app,"markOperationError('run.open-owning-workflow'");
  const visibleRun=anchor(app,'function openVisibleWorkflow(');
  const embeddedRun=anchor(taskPage,"historyOpened&&!('kind' in run)");
  const read=anchor(history,'toolWorkflows.read(');
  const status=anchor(history,'toolWorkflows.status(');
  const frozen=anchor(history,'toolGroups.read(');
  describe(entry,{label:'历史工具组流程',see:'从既有作业详情显式定位后显示的只读区，正在读取指定原执行，或原记录暂不可读取。',
    can:'等待原记录；出现错误时只重试读取该记录。',src:header});
  describe(steps,{label:'历史工具组流程状态',see:'原执行身份、计算环境、冻结组及版本、每步状态、原作业标识、留存回执和检查提示。',
    can:'只读核对原流程状态，查看历史回执及检查提示；不创建或执行步骤。',src:execution});
  describe(receipt,{label:'本步骤实际执行回执',see:'保存的原作业标识、冻结组、环境与安装身份、工作目录、实际命令、输入指纹和输出判据。',
    can:'展开或收起原回执与环境、授权和安装身份；没有再次执行或确认提交入口。',src:review});
  variant(entry,failed,'暂时无法核对工具组流程','明确显示原记录读取失败；不显示其他执行作为替代。','可重试读取同一原记录。',error);
  variant(steps,retained,'原流程核对未完成','错误旁仍显示已确认的原执行与可读回执；原状态或冻结组读取失败时暂停轮询。','用「核对原流程状态」重读同一原执行及尚未读到的冻结组。',error);
  variant(steps,tracking,'工具组流程追踪已中断','显示原执行标识、最后保存状态和可取得的回执。','只读核对原流程与原作业回执，不继续自动跟踪。',interrupted);

  const back='返回所属工具组步骤';
  const localEntries=['work.run','work.run_tracking_interrupted','work.task_run_observation'];
  const lookupGuard=from=>(from==='work.task_run_observation'?'原任务的非草稿本地作业内嵌详情已展开。':'')+'当前可见的详情已取得原来源及执行绑定，记录不是迁移归档。';
  const cannotLocate='请求仍属于当前页面；原服务、作业身份、冻结步骤或原会话未能核对。';
  for(const from of localEntries) {
    const guard=lookupGuard(from)+' 该记录绑定历史工具组。';
    const sources=from==='work.task_run_observation'?[embeddedRun,visibleRun]:[visibleRun];
    link(from,entry,'nav',back,guard+' 主进程已核对原工具组绑定，且原会话已确认。',
      '展开「工作区与工具组」，只读取指定原执行；不准备、提交或改绑。',open,[...sources,locate,originalLocation,acknowledge,mount,header]);
    link(from,failed,'nav',back,guard+' 原工具组和会话已定位；进入后初次读取指定原执行失败。',
      '在同一只读历史区显示读取失败；原上下文没有重新确认时只显示通用提示。',open,[...sources,locate,acknowledge,error]);
    link(from,from,'nav',back,guard+' '+cannotLocate,
      '显示通用报错和操作编号，不查询替代服务，不另建记录。',open,[...sources,locate,locateFailure]);
  }

  const roadmap='work.roadmap_receipt',trackingRoadmap=roadmap+'.trackingInterrupted',historyRun=roadmap+'.originalRun',
    historyUnavailable=roadmap+'.originalRunUnavailable',roadmapBack='返回计算流程';
  // The control label is the record's actual Job ID (or run ID), not button text "作业 ID".
  const jobLabel='作业 ID';
  const openJob=anchor(roadmapPanel,'onClick={()=>onRun(runId,origin)}');
  const dispatchOpenJob=anchor(roadmapPanel,'onRun?.({taskId,executionId:row.id');
  const acceptJob=anchor(app,"'task.roadmap.run',request");
  const originalRunRead=anchor('backend/main/workspace/roadmap-execution.mjs','async run(value)');
  const fenceLateOpen=anchor(app,"sectionRef.current==='agent-task:'+request.taskId&&openSeq.current===ticket");
  const openJobFailure=anchor(app,"markOperationError('run.open-original-roadmap-job'");
  const showOriginalJob=anchor(app,'data-testid="original-roadmap-run"');
  const returnFromJob=anchor(app,"sectionRef.current==='roadmap-history-run')void openToolWorkflow");
  const focusOriginal=anchor(roadmapPanel,'focused.current=focusIdentity;node.scrollIntoView');
  const denyOriginalJob=anchor(app,"body={t('请返回原会话，在执行记录中重新核对。')}");
  const loadHistory=anchor(roadmapPanel,"request('task.roadmap.list',{taskId,history:true})");
  const loadFocusedHistory=anchor(roadmapPanel,"request('task.roadmap.list',{taskId,history:true,focus})");
  const refreshHistory=anchor(roadmapPanel,'onClick={refreshHistory}');
  const exactFocus=anchor(roadmapPanel,'row.history_origin?.sourceId===exactFocus.source_id');
  const focusNotice=anchor(roadmapPanel,'exactFocus&&history&&!focusedRow');
  const frozenSnapshot=anchor(roadmapPanel,"t('查看已冻结快照')");
  const portReceipt=anchor(roadmapPanel,"data-testid={'roadmap-output-'+id+'-'+port}");
  const readSnapshot=anchor(roadmapPanel,"request('task.roadmap.snapshot'");
  const clusterOpen=anchor(clusterDetail,'data-testid="open-tool-workflow-step"');
  describe(roadmap,{see:'执行记录按原服务和冻结快照显示各节点、作业号、产物和实际观测；不能读取的来源只显示通用提示。',
    can:'刷新或重试读取回执，可查看已冻结快照与原作业摘要；无前台作业服务时仍可读取获准的托管原历史。',
    src:anchor(roadmapPanel,"aria-label={t('执行记录')}")});
  variant(roadmap,historyRun,'原作业回执（只读）','显示已核对的原作业名称、类型对应的状态、标识及目录，不是普通作业详情或编辑器。',
    '可用「返回计算流程」回到冻结执行的原节点，不验证、编辑或提交作业。',showOriginalJob);
  variant(roadmap,historyUnavailable,'无法核对原作业记录。','摘要的原会话或来源范围失效，不显示旧详情。',
    '从原会话的执行记录重新核对；当前提示不提供回跳按钮。',denyOriginalJob);
  // A rendered job_id/run_id is only a button when its receipt also carries an original service.
  const roadmapState=owners.get(roadmap);
  roadmapState.edges=roadmapState.edges.filter(edge=>![jobLabel,'刷新回执 / 重试','查看已冻结快照'].includes(edge.button)&&
    !(edge.kind==='nav'&&['work.run','work.review','ops.clusterRun'].includes(edge.to)));
  for(const from of [roadmap,trackingRoadmap]) {
    const listedJob='当前执行记录的节点显示可点的作业编号，带原服务来源，且仍在可见的原会话。';
    link(from,historyRun,'nav',jobLabel,listedJob+' 原索引、服务代次、冻结快照、节点与作业身份均核对一致。',
      '点击节点所示的作业编号（未记录调度号时为运行 ID），打开该作业的只读摘要。',openJob,[dispatchOpenJob,acceptJob,originalRunRead,showOriginalJob]);
    link(from,from,'nav',jobLabel,listedJob+' 原授权、来源或作业身份未通过核对，请求仍是当前请求。',
      '不打开摘要；留在执行记录，显示通用提示和操作编号，不改查当前服务。',openJob,[dispatchOpenJob,openJobFailure]);
    link(from,from,'action','查看已冻结快照','展开原有回执中的快照；按任务、原服务（及保存的代次）、执行 ID 和快照摘要核对。',
      '仅展示这次执行的冻结输入。读取失败或范围变化时不显示未经核对的快照。',frozenSnapshot,[readSnapshot]);
    // The disclosure title is the actual port, resource and observed status.
    link(from,from,'input','输出端口回执','节点有已登记的逐端口观察，展开「端口 → 产物 · 状态」。',
      '只查看该产物的观察状态、可用路径、格式、大小和哈希，或读取失败说明；不修改产物或重提。',portReceipt);
    link(from,roadmap,'action','刷新回执','执行区可见且没有在途回执读取；收到获准的原回执。',
      '只读核对该会话的原回执；只显示仍获准的记录，不重新连接、提交或重提。',refreshHistory,[loadHistory]);
    link(from,'work.roadmap_exec','action','刷新回执','原回执读取失败或当前范围不再授权，未读到原记录。',
      '隐藏未经核对的回执和私有错误，显示通用提示及「重试读取回执」。',refreshHistory,[loadHistory]);
  }
  for(const from of ['work.roadmap_exec',roadmap,trackingRoadmap])link(from,roadmap,'action','重试读取回执',
    '执行区可见，先前有部分或全部原回执无法读取；本次读到相同范围的原回执。',
    '只显示仍获准的回执，不连接其他服务，不提交或重提。',refreshHistory,[loadHistory]);
  for(const from of [roadmap,trackingRoadmap])link(from,from,'auto','忽略迟到的原作业读取',
    '原作业读取在途时会话或授权范围变化，或打开另一条记录。',
    '旧回应不能打开摘要或覆盖当前界面，失败也不在新范围提示。',fenceLateOpen,[acceptJob]);
  const locateGuard='原会话、来源（含已记录代次）、执行 ID、快照、节点和运行 ID 均匹配。';
  for(const [from,control] of [...localEntries.map(id=>[id,open]),
    ['ops.clusterRun',clusterOpen],['ops.clusterRun.trackingInterrupted',clusterOpen],[historyRun,returnFromJob]]) {
    const guard=lookupGuard(from)+' 该记录绑定原整图执行。';
    const sources=from===historyRun?[]:from==='work.task_run_observation'?[embeddedRun,visibleRun]:[visibleRun];
    link(from,roadmap,'nav',roadmapBack,guard+' '+locateGuard,
      '打开所属会话的执行记录；只请求匹配该身份的原执行，读到时聚焦原节点，不用同名节点或其他来源替代。',control,
      [...sources,locate,originalLocation,acknowledge,loadFocusedHistory,exactFocus,focusOriginal]);
    link(from,from,'nav',roadmapBack,guard+' '+cannotLocate,
      '不打开其他记录或流程，显示通用报错及操作编号。',control,[...sources,locate,locateFailure]);
  }
  link(roadmap,roadmap,'auto','未核对到原步骤','回到原会话后重读的回执中，没有完全匹配的原服务、代次、快照、节点和作业。',
    '显示原步骤待核对；不选同名节点，不展示未获准的旧详情。',focusNotice,[exactFocus,loadFocusedHistory]);
  link(historyRun,historyUnavailable,'auto','原作业范围变化','只读摘要打开后，会话或作业服务、授权代次变化。',
    '立即隐藏旧摘要及其返回按钮，提示回原会话重新核对。',denyOriginalJob,[anchor(app,"section==='roadmap-history-run'&&")]);
  link(entry,steps,'auto','读到原流程快照','精确定位仍有效；原执行、工作区、流程及冻结组身份已核对，追踪未中断。',
    '显示原执行状态、冻结组和步骤记录。',read,[execution,frozen]);
  link(entry,failed,'auto','未能核对原流程','指定执行的原上下文或快照不可读，或原记录身份未核对。',
    '上下文未重新确认时只显示通用恢复提示，隐藏旧详情及私有错误。',error,[read]);
  link(failed,entry,'action','重试','同一原记录仍被定位，且已恢复连接、没有读取在途。',
    '重新读取指定的原执行及其冻结组。',retry,[read,frozen]);
  link(failed,steps,'action','重试','成功读取同一原执行及其冻结组。','恢复显示原执行和原回执。',retry,[read,frozen]);
  link(failed,retained,'action','重试','成功读取同一原执行，但冻结组尚不可读。',
    '仍显示原执行、冻结组标识和原回执；通过只读核对重试冻结组。',retry,[read,frozen,error]);
  const observationFailure='单项读取失败或回执版本较旧，且读取后再次确认了同一原服务和会话。';
  const identityFailure='原工作区、归属、执行快照或指定步骤不再匹配，或末次上下文读取也失败。';
  for(const from of [steps,retained,tracking]) {
    link(from,steps,'action','核对原流程状态','原连接可用，用户显式核对；收到匹配原执行且追踪未中断的回执。',
      '只刷新原执行和原作业观测，不提交、切换或重提。',refresh,[status]);
    link(from,tracking,'action','核对原流程状态','收到原执行追踪已中断的回执。',
      '显示追踪中断及保留的状态和回执。',refresh,[status,interrupted]);
    link(from,retained,'action','核对原流程状态',observationFailure,
      '显示原读取错误，保留已核对的原记录。',refresh,[error,status]);
    link(from,failed,'action','核对原流程状态',identityFailure,
      '不再展示无法核对身份的执行快照，只显示错误。',refresh,[error,status]);
  }
  for(const from of [entry,failed,steps,retained,tracking,receipt])link(from,'work.task','close','工作区与工具组',
    '从原作业打开了历史工具组，用户收起外层入口。','离开本次只读定位，停止读取和轮询；再次从原作业定位才打开该历史记录。',disclosure,[mount]);
  link(steps,steps,'auto','自动状态读取','仍显示进行中的原作业，原连接可用且没有暂停；收到匹配的原状态。',
    '更新原记录的已知状态。不推进其他步骤。',status);
  link(steps,retained,'auto','自动状态读取','仍显示进行中的原作业；自动读取失败但末次上下文核对成功。',
    '保留原执行与回执，停止继续轮询，等待人工核对。',status,[error]);
  link(steps,failed,'auto','自动状态读取',identityFailure,
    '清除无法核对身份的执行快照，停止自动读取。',status,[error]);
  link(entry,retained,'auto','冻结组读取失败','执行快照可读，但未能读到匹配的冻结组。',
    '保留原执行及已知冻结组标识，显示真实读取错误，等待人工核对。',frozen,[error]);
  link(steps,tracking,'auto','收到追踪中断记录','原执行的保存记录表明追踪已中断。',
    '保留原执行标识和最后的状态，不再自动读取。',interrupted,[status]);
  link(failed,tracking,'action','重试','读到指定原执行，记录表明追踪已中断。',
    '显示原状态与回执，不启动自动追踪。',retry,[read,interrupted]);
  link(entry,tracking,'auto','读到原流程快照','读取的是指定的原执行，其追踪已中断。',
    '显示原状态与回执，而不启动自动追踪。',read,[interrupted]);
  for(const from of [steps,tracking,retained]) {
    link(from,receipt,'input','本步骤实际执行回执','该原步骤有已保存的实际执行回执，用户展开回执。',
      '显示原工作目录、命令参数、输入和输出判据。',review);
    link(from,from,'input','流程检查提示','原步骤保存了检查提示。','展开或收起保存的提示，不改写判断结果。',findings);
  }
  link(receipt,steps,'close','本步骤实际执行回执','回执折叠。','仍显示原执行状态和步骤摘要。',review);
  link(receipt,receipt,'input','环境、授权与安装身份','保存的步骤回执已展开。','展开或收起原身份与哈希。',review);
}
