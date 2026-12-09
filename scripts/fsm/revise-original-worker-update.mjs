import {readSource} from './portable-canvas.mjs';

const app='frontend/app/App.tsx';
const clusters='frontend/features/cluster/ClusterPage.tsx';
const connection='frontend/features/cluster/SshConnectionGuide.tsx';
const deployment='frontend/features/workflows/DeploymentPanel.tsx';
const taskPage='frontend/features/workflows/AgentTaskPage.tsx';

function anchor(file,marker) {
  const line=readSource(file).split('\n').findIndex(row=>row.includes(marker));
  if(line<0)throw Error(`Missing worker recovery source ${file} ${marker}`);
  return `${file}:${line+1}`;
}

export function reviseOriginalWorkerUpdate(graph) {
  const owners=new Map(graph.states.flatMap(owner=>owner.variants.map(variant=>[variant.id,owner])));
  const review=anchor(app,'async function reviewOriginalWorkerUpdate(');
  const hostedReview=anchor(app,'function reviewHostedRecordService(');
  const updateLabel='按原来源更新作业服务';
  function add(from,to,kind,button,when,gain,source,otherSources=[]) {
    const owner=owners.get(from),target=owners.get(to).id;
    let edge=owner.edges.find(row=>row.kind===kind&&row.button===button&&row.to===target);
    if(!edge)owner.edges.push(edge={kind,button,to:target,cases:[]});
    edge.cases.push({fromVariant:from,toVariant:to,when,gain,src:source,otherSources});
  }
  const originalReview=anchor(connection,'onWorkerUpdate||onReviewResources');
  const retiredSource=anchor('frontend/features/compute/desktop-task-source.ts','local_compute_retired');
  for(const [label,reason] of [['恢复此流程的连接','需要原作业服务'],[updateLabel,'需核对或更新原服务构建']]) {
    add('ops.auth.error','ops.chooser.service','nav',label,
      '私有向导显示'+reason+'；作业归属当前流程，已保存原 SSH 档案，且关闭私有向导取得确认。',
      '打开原档案版本的作业服务设置。已核对的原主连接可直接定位，缺少证明时等待选择。',originalReview,[review]);
    add('ops.auth.error','term.ssh.runtimeDiff','nav',label,
      '私有向导显示'+reason+'；原流程与已核对托管 SSH 记录来源及代次一致，且托管服务使用不同构建。',
      '关闭私有向导后打开原托管终端的版本审阅；不自动更新。',originalReview,[review,hostedReview]);
  }
  add('ops.auth.error','ops.resources','nav','核对计算资源',
    '独立历史作业没有可证明的流程来源，私有核对提示需要恢复原连接或更新服务。',
    '先关闭私有核对，再打开计算资源控制台供人工查看。此动作没有连接或更新服务。',originalReview,[anchor(app,'onReviewResources={sshGuide.standalone?openComputeConsole')]);

  const clusterReview=anchor(clusters,'onReviewWorkerUpdate().catch(onError)');
  const queueReview=anchor(clusters,'className="cluster-queues-section"');
  for(const [from,source] of [['ops.cluster',clusterReview],['ops.cluster.queues',queueReview]]){
    add(from,'ops.chooser.service','nav',updateLabel,
      '原服务的健康回执和实际运行时均未证明支持所用高级集群档案。已知原流程 SSH 档案版本，或已核对当前 SSH 资源。',
      '打开对应档案的作业服务设置。仅后续明确确认才更新。',source,[review]);
    add(from,'term.ssh.runtimeDiff','nav',updateLabel,
      '此流程原来源与已核对的托管 SSH 记录来源及代次一致，托管构建不同。',
      '打开原托管终端的构建对照，不改变当前作业状态。',source,[review,hostedReview]);
  }

  const deploy=owners.get('work.deploy');
  for(const edge of deploy.edges)if(edge.button===updateLabel){
    edge.cases=edge.cases.filter(row=>row.fromVariant!=='work.deploy'||row.toVariant!=='work.deploy_context');
  }
  deploy.edges=deploy.edges.filter(edge=>edge.cases.length);
  const deploymentReview=anchor(deployment,"connectionAction==='update'&&onReviewWorkerUpdate");
  for(const [from,id,label,src] of [
    ['work.task','work.task.sourceUnavailable','原计算来源不可接入',anchor(taskPage,'data-testid="workflow-offline"')],
    ['work.deploy_context','work.deploy_context.sourceUnavailable','部署原计算来源不可接入',anchor(deployment,'data-testid="deployment-context-state"')],
  ]){
    const owner=owners.get(from);
    owner.variants.push({id,label,src,see:'原本地 WSL 作业服务已退役，或旧草稿缺少经核对的来源。已保存的内容与原记录仍保留。',
      can:'查看保存内容，沿正常入口核对可读取的原记录；不提供重新连接、关联或更新已退役来源的动作。'});
    owners.set(id,owner);graph.variantToState[id]=owner.id;
    add(from,id,'auto','原计算来源不可接入','现有流程绑定已退役的本地服务，或旧草稿缺少可证明的原来源。',
      '显示该来源的说明。不启动本地服务，不把流程改绑到另一连接，不重提作业。',src,[retiredSource]);
  }
  add('work.deploy','ops.chooser.service','nav',updateLabel,
    '当前流程的原 SSH 作业服务版本需要核对，且没有正在提交的操作。',
    '打开原 SSH 档案版本的作业服务设置，等待核对主连接及人工确认。',deploymentReview,[review]);
  add('work.deploy','term.ssh.runtimeDiff','nav',updateLabel,
    '当前流程绑定与已核对托管 SSH 记录来源及代次一致，作业服务构建不同。',
    '打开原托管终端的作业服务版本对照，等待明确更新。',deploymentReview,[review,hostedReview]);
  const clusterRun=owners.get('ops.clusterRun');
  const openOriginal=anchor('frontend/features/cluster/ClusterRunPage.tsx','onOpenConnections({runId:activeId})');
  const routeOriginal=anchor(app,'function openOriginalConnection(');
  clusterRun.edges=clusterRun.edges.filter(e=>!['恢复原作业服务','原作业需要私有认证','核对原作业连接'].includes(e.button));
  const localRun=owners.get('work.run');
  for(const edge of localRun.edges.filter(e=>e.button==='恢复原作业服务'))edge.cases=edge.cases.filter(c=>c.fromVariant!=='work.run');
  localRun.edges=localRun.edges.filter(e=>e.cases.length);
  const restore=anchor(app,'function restoreOriginalRun(');
  const chooseOriginalLogin=anchor(app,"configureTerminalSsh({profileId,profileVersion,section:'service',requireConnectionChoice:true})");
  const clusterRecovery=anchor(app,"restore?<button className=\"button\" onClick={restore}>{tr('恢复原作业服务')}");
  const localRecovery=anchor(app,"action={restore&&<Button onClick={restore}>{tr('恢复原作业服务')}");
  for(const [from,recovery] of [['ops.clusterRun.loading',clusterRecovery],['ops.clusterRun.stale',clusterRecovery],['work.run.originalUnavailable',localRecovery]]){
    add(from,'ops.chooser.service','nav','恢复原作业服务',
      '当前显示原记录未核对提示，仍拥有原任务，且可核对作业所属的原 SSH 档案和版本。',
      '打开保存的原档案版本，要求明确核对连接；不把任何当前登录直接当成原服务，不自动登录、改绑、提交或取消。',
      recovery,[restore,chooseOriginalLogin]);
  }
  const restoredRecord=anchor(app,'void openWorkflowRun(pinned.originalId,pinned.location,retainedTask)');
  for(const [from,to,recovery,when] of [
    ['work.run.originalUnavailable','work.run',localRecovery,'本地记录是只读、已执行或绑定流程的作业。'],
    ['work.run.originalUnavailable','work.review',localRecovery,'本地记录仍是可写、未提交且无启动凭据的独立草稿。'],
    ['ops.clusterRun.loading','ops.clusterRun',clusterRecovery,'核对到集群作业。'],
  ])add(from,to,'auto','原索引核对到此作业',
    '原服务已可读，原归属及同项目、同类型、同作业的实际记录已核对，且不是接管记录。'+when,
    '显示该原记录；不查其他服务，不启动作业。',restoredRecord,[recovery]);
  for(const from of ['ops.clusterRun','ops.clusterRun.loading','ops.clusterRun.stale']){
    add(from,'ops.auth.loading','nav','核对原作业连接',
      '非托管记录入口；原作业需要核对，且不存在已退役或来源不可证明的流程绑定。',
      '在私有向导核对原作业的保存连接快照，不重提作业。',openOriginal,[routeOriginal]);
    add(from,'term.main','nav','核对原作业连接',
      '托管历史记录显示核对入口，原记录来源与服务代次仍匹配。',
      '展开原主连接，按原身份核对；版本可确认时显示该连接的服务版本，不另开登录。',openOriginal,[hostedReview]);
  }
  function variant(ownerId,id,label,see,can,src){
    const owner=owners.get(ownerId);
    owner.variants.push({id,label,see,can,src});
    owners.set(id,owner);
  }
  const upgradeReview='frontend/features/compute/useServiceUpdateReview.tsx';
  const verify=anchor(upgradeReview,'review=verifyReview(await read())');
  const approve=anchor(upgradeReview,'request.resolve(approved&&latest.current===request.scope)');
  const switchService=anchor(upgradeReview,'await update(review.approvalId)');
  const warning=anchor(upgradeReview,'项任务未完成，升级可能导致任务追踪失效');
  const danger=anchor(upgradeReview,'此次升级会导致所有任务追踪失效');
  const truncated=anchor(upgradeReview,'这里仅列出部分可查看任务');
  const retry=anchor(upgradeReview,'if(retryableUpdateReview(code))setRetryScope(scope)');
  for(const entry of [
    {base:'term.ssh.runtimeDiff',owner:'term.ssh.hosted',prefix:'term.ssh',pending:'term.ssh.servicePreparing',
      source:anchor('frontend/features/terminal/SshConnectionPanel.tsx','data-testid="ssh-managed-service-update"'),
      ipc:anchor('frontend/features/terminal/SshConnectionPanel.tsx',"'compute.managed.reviewServiceUpdate'"),
      buttons:['更新此连接的作业服务','切换到本地随包的服务构建']},
    {base:'ops.chooser.service',owner:'ops.chooser.service',prefix:'ops.chooser',pending:'ops.chooser.servicePending',
      source:anchor('frontend/features/compute/IndependentSshServiceSettings.tsx','data-testid="ssh-service-update"'),
      ipc:anchor('frontend/features/compute/IndependentSshServiceSettings.tsx',"'compute.sshService.reviewUpdate'"),
      buttons:['更新作业服务']},
  ]){
    const checking=entry.prefix+'.updateChecking',yellow=entry.prefix+'.updateWarning',red=entry.prefix+'.updateDanger',failed=entry.prefix+'.updateCheckFailed';
    variant(entry.owner,checking,'正在核对托管任务','核对原 SSH 服务的全部托管任务、未完成数量及追踪风险。','等待服务清单回执。',verify);
    variant(entry.owner,yellow,'升级黄色确认','按完整清单显示未完成任务数量。可查看任务列表被截断时明确提示。','取消并继续使用原服务，或明确选择强制升级。',warning);
    variant(entry.owner,red,'升级红色确认','显示确定失去追踪的全部任务或部分数量。可查看任务列表被截断时明确提示。','取消并继续使用原服务，或接受列出的追踪损失后强制升级。',danger);
    variant(entry.owner,failed,'未能核对托管任务','读取失败或原清单已经失效，原服务仍负责托管。','在同一连接重新核对托管任务。',retry);
    const owner=owners.get(entry.owner);
    owner.edges=owner.edges.filter(edge=>!entry.buttons.includes(edge.button));
    for(const button of entry.buttons)add(entry.base,checking,'action',button,
      '已确认原 SSH 登录和作业服务维护目标，当前没有在途更新请求。','先向原服务读取完整任务清单，保留原服务。',entry.source,[entry.ipc]);
    add(checking,entry.pending,'auto','所有任务已结束且无已知追踪损失',
      '清单核对成功，未完成数及确定失效数均为零，原目标仍一致。','使用同一次核对的批准标识请求切换，无须再次点击。',switchService,[verify]);
    add(checking,yellow,'auto','有未完成任务','完整清单报告未完成任务，且暂无确定的追踪损失。',
      '显示黄色警示及实际数量，继续保留原服务。',warning,[verify,truncated]);
    add(checking,red,'auto','已确认存在追踪损失','完整清单明确指出部分或全部任务无法继续追踪。',
      '显示红色警示、确定的后果和可查看的受影响任务，继续保留原服务。',danger,[verify,truncated]);
    add(checking,failed,'auto','未能核对托管任务','清单读取失败或收据不能覆盖本次核对。','提示重新核对，保留原服务。',retry);
    add(failed,checking,'action','重新核对托管任务','仍在同一可维护的原服务，用户明确重新核对。','读取新的服务清单和本次升级风险。',entry.source,[verify]);
    for(const risk of [yellow,red]){
      add(risk,entry.pending,'action','强制升级','用户再次明确确认同一服务和本次显示的风险。','提交本次批准标识并由服务端重核影响。',approve,[switchService,entry.source]);
      add(risk,entry.base,'close','取消','用户关闭确认弹窗，或选择取消。','返回原作业服务界面，原服务继续托管。',approve);
    }
    add(entry.pending,checking,'auto','任务清单或升级风险变化','服务端拒绝快照过期的批准，当前原连接仍有效。','读取当前全量清单，按新的风险等级继续。',anchor(upgradeReview,'if(staleReview(code)&&active()'));
    for(const from of [checking,yellow,red])add(from,entry.base,'auto','原升级目标变化','原 SSH 连接、档案版本、服务身份或维护界面已经变化。',
      '丢弃原核对与迟到回执；在当前入口查看对应服务。',approve,[verify,entry.ipc]);
  }

  const retained=anchor('frontend/features/runs/RunTrackingNotice.tsx',"testId='run-tracking-interrupted'");
  const jobs=anchor('frontend/features/runs/JobsPage.tsx',"'tracking_interrupted'].map");
  add('app.runs','app.runs.status','input','追踪已中断','从任务状态筛选选择追踪已中断。',
    '显示工作区内当前可读的追踪中断作业记录。',jobs);
  for(const [base,id,type,src] of [
    ['work.run','work.run_tracking_interrupted','本地',anchor('frontend/features/runs/RunDetail.tsx','<RunTrackingNotice run=')],
    ['ops.clusterRun','ops.clusterRun.trackingInterrupted','集群',anchor('frontend/features/cluster/ClusterRunPage.tsx','<RunTrackingNotice run=')],
  ]){
    variant(base,id,type+'作业追踪已中断','显示最后记录的状态及原服务、原作业或进程标识。','可查看保留的记录、日志和已登记产物，当前记录不提供取消、重新提交或续算。',retained);
    add('app.runs',id,'nav',type+'运行条目','所选服务的作业记录显示追踪中断。',
      '打开同一来源的历史详情并显示原作业标识。',anchor(app,'async function openJob('),[src,retained]);
    add(base,id,'auto','收到追踪中断记录','当前原服务的回执明确记录追踪已中断。','保留可供核对的原始记录和最后观测。',src,[retained]);
  }
  add('ops.clusterRun.trackingInterrupted','ops.clusterRun.trackingInterrupted','action','读取原作业与日志',
    '所选原作业数据可读取，且当前没有在途读取。','读取保存的作业状态及可访问的日志，保持自动追踪关闭。',
    anchor('frontend/features/cluster/ClusterRunPage.tsx',"'读取原作业与日志'"),
    [anchor('frontend/features/cluster/ClusterRunPage.tsx','const hasNoAutomaticObservation=')]);
  for(const [base,id,label,file,testId,actions] of [
    ['work.schedules','work.schedules.trackingInterrupted','定时计划追踪已中断','frontend/features/runs/ManagedScheduleRecords.tsx','schedule-tracking-interrupted','可展开历史回执，暂停手动巡检和终止。'],
    ['work.roadmap_receipt','work.roadmap_receipt.trackingInterrupted','流程图追踪已中断','frontend/features/workflows/RoadmapExecutionPanel.tsx','roadmap-tracking-interrupted','可查看冻结快照及保留的步骤回执。'],
  ]){
    const src=anchor(file,testId);
    variant(base,id,label,'显示原记录标识、最后保存的状态与可取得的原回执。',actions,src);
    add(base,id,'auto','收到追踪中断记录','作业服务已保存该记录的追踪中断状态。','保留原记录和可用的历史操作回执。',src,[retained]);
  }

  const softwareUpdate='frontend/features/settings/SoftwareUpdate.tsx';
  const compatibility=anchor(softwareUpdate,'data-testid="update-worker-compatibility"');
  const updateRun=anchor(softwareUpdate,"act('updates.run')}><Download");
  add('app.shell','app.updates','nav','核对更新影响','可用版本或已校验安装包存在本机桌面版本尚未跨过的已签名破坏性变更。',
    '先打开软件更新窗口，等用户读取影响并明确选择下载或重启安装。',anchor(softwareUpdate,'if(available&&!state.desktopCompatibility?.length)'),[compatibility]);
  for(const base of ['app.updates','app.settings.updates']){
    const id=base+'.workerCompatibility';
    variant(base,id,'更新影响','仅列出已安装版本到最新候选之间实际跨过的已签名破坏性变更，离线缓存按相同范围复核。','可用和已校验阶段可明确请求下载安装，下载与校验阶段继续显示说明。',compatibility);
    add(base,id,'auto','收到本次更新影响','候选版本可用、下载中、校验中或准备安装，且存在本机尚未跨过的破坏性变更。',
      '列出本次影响；已跨过的变更不再弹出。',compatibility);
    add(id,id,'action','下载并重启安装','候选版本可下载，兼容说明已在当前页面显示，用户明确点击。','开始下载安装流程。',updateRun,[compatibility]);
    add(id,base,'action','重启更新','候选安装包已就绪，兼容说明已在当前页面显示，用户明确点击。','请求退出并安装该候选版本。',updateRun,[compatibility]);
  }
}
