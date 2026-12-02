import {readFileSync} from 'node:fs';

// Source receipts point at the control or handler that owns the transition.
function anchor(path, needle) {
  const lines = readFileSync(new URL('../../' + path, import.meta.url), 'utf8').split(/\r?\n/);
  const line = lines.findIndex(value => value.includes(needle));
  if (line < 0) throw new Error('Missing source for ' + needle + ' in ' + path);
  return path + ':' + (line + 1);
}
const source=(file,needle)=>anchor('frontend/'+file,needle);

export function reviseResources(graph) {
  const owner = new Map(graph.states.flatMap(state => state.variants.map(variant => [variant.id, state])));
  const variant = id => owner.get(id).variants.find(value => value.id === id);
  function addVariant(parent, id, label, see, can, src) {
    const state = owner.get(parent);
    state.variants.push({id, label, see, can, src});
    owner.set(id, state);
    graph.variantToState[id] = state.id;
  }
  function add(fromVariant, toVariant, button, kind, when, gain, src, otherSources) {
    const state = owner.get(fromVariant), to = owner.get(toVariant).id;
    let edge = state.edges.find(edge => edge.kind === kind && edge.button === button && edge.to === to);
    if (!edge) state.edges.push(edge = {kind, button, to, cases: []});
    edge.cases.push({fromVariant, toVariant, when, gain, src, ...(otherSources?.length?{otherSources}:{})});
  }
  const graphSupplied=source('features/pygas/PygasComposer.tsx','if(param.graph_supplied)');
  const clearOverride=source('features/pygas/PygasComposer.tsx','<output>{JSON.stringify(value)}</output><Button');
  const parameterView=variant('work.pygas_node');
  const parameterDetails={
    see:parameterView.see+'。继承工作流结构的参数会显示来源，历史覆盖值显示在该参数旁。',
    can:parameterView.can+'。可以清除历史覆盖值，让节点沿用工作流结构。',
    src:source('features/pygas/PygasComposer.tsx','function parameter(node:')
  };
  Object.assign(parameterView,parameterDetails);
  Object.assign(owner.get('work.pygas_node'),parameterDetails);
  add('work.pygas','work.pygas_node','点击节点 / 定位缺项','nav',
    '已核对的 pyGAS 目录声明 EnvSim 的 atoms_path 由图提供，用户打开该节点。',
    '节点显示结构来自工作流设置。已有的参数覆盖会显示原值，没有覆盖时隐藏清除按钮。',graphSupplied);
  add('work.pygas_node','work.pygas_node','显式使用该数据默认值 / 清除覆盖值','action',
    '节点继承工作流结构，旧草稿仍含 atoms_path 覆盖值，且当前没有保存操作。',
    '点击「清除覆盖值」后移除这个节点的旧值，继续使用工作流选定的结构。其余草稿保留，等待用户保存。',clearOverride,
    [source('features/pygas/PygasComposer.tsx','function unset(')]);
  add('term.ssh.listing','term.ssh.issue','原连接回执或终端缺失','auto','Windows ConPTY 运行时的缓存路径超过本机支持范围。','显示 ConPTY 缓存路径过长提示并保留原 SSH 档案。',source('features/compute/ssh-connection-types.ts','terminal_runtime_path_too_long:'));
  const applyJson=source('features/compute/ProjectAuthorizationForm.tsx','onClick={applyJson}');
  add('app.projNew','app.projNew','应用 JSON','action','高级 JSON 授权缺少绝对输入目录','点击后显示缺失输入目录的字段错误，保留可编辑的授权草稿。',applyJson);
  add('app.projNew','app.projNew','应用 JSON','action','高级 JSON 授权有效','将 JSON 中的名称和授权范围同步到表单。用户仍可核对并决定是否保存。',applyJson);
  Object.assign(variant('ops.auth.error'),{see:'认证或本机登录终端启动失败时，连接行显示原因、详情和可用的重试入口。',can:'展开详情核对失败发生在本机终端启动还是 SSH 登录，再针对原连接重试。',src:source('features/compute/ssh-connection-types.ts','terminal_start_failed:')});
  function drop(stateId, label) {
    const state = owner.get(stateId);
    state.edges = state.edges.filter(edge => edge.button !== label);
  }
  function rename(stateId, oldLabel, newLabel, src) {
    for (const edge of owner.get(stateId).edges.filter(e => e.button === oldLabel)) {
      edge.button = newLabel;
      for (const item of edge.cases) item.src = src;
    }
  }

  const guide = marker => source('features/onboarding/SetupAssistant.tsx', marker);
  const ready = owner.get('setup.ready'), links = guide('data-testid="setup-first-resource-tool"');
  ready.variants = ready.variants.filter(v => v.id !== 'setup.ready.tools');
  delete graph.variantToState['setup.ready.tools'];
  for (const state of graph.states) {
    for (const edge of state.edges) edge.cases = edge.cases.filter(c => c.fromVariant !== 'setup.ready.tools' && c.toVariant !== 'setup.ready.tools');
    state.edges = state.edges.filter(edge => edge.cases.length);
  }
  Object.assign(variant('setup.ready'), {see:'模型、账号和计算服务状态，铜示例、资源工具配置、环境登记、终端练习及计算环境验证入口。', src:links});
  for (const state of ['setup.ready','setup.ready.checks']) {
    add(state,'setup.lesson.tools','配置科学工具','nav','已有保存的 SSH 资源目标。','打开对应资源的配置窗口。接入路线由窗口内的三个选择卡决定。',links);
    add(state,'ops.resources','配置科学工具','nav','还没有可用的 SSH 资源目标。','进入资源管理页并保留返回引导的入口。',links);
    add(state,'ops.environments','登记已有环境','nav','可离开当前工作页。','打开已有环境的登记入口和可返回的课节。',guide("onVisit('environments')"));
    add(state,'app.packages','获取工具与安装说明','nav','可离开当前工作页。','打开工具包及版本说明。',guide("onVisit('extensions')"));
  }
  const tour = guide('className="setup-tour-start"');
  const resume=guide('data-testid="setup-resume-cluster"');
  const savedLesson=owner.get('setup.cluster.resume');
  Object.assign(variant('setup.cluster.resume'),{label:'算力步骤 · 可继续集群实操',see:'已选 SSH 且存在当前档案与版本的课节记录，显示继续集群实操及保存的资源名称。',can:'恢复原目标对应的登录、服务、工具配置或练习课节。',src:resume});
  Object.assign(savedLesson,{label:'算力步骤中可恢复的集群课节',see:variant('setup.cluster.resume').see,can:variant('setup.cluster.resume').can,src:resume});
  drop('setup.compute','继续集群实操');
  add('setup.compute','setup.cluster.resume','发现可恢复的集群课节','auto','当前选择 SSH，且已保存档案身份、版本与步骤。','同一页显示继续集群实操。',resume);
  savedLesson.edges=[];
  for(const [step,id] of [['ssh-login','ops.chooser'],['ssh-service','ops.chooser.service'],['resource-tools','setup.lesson.tools'],['ssh-terminal-practice','setup.lesson.terminal'],['tour-goal','setup.lesson.goal']])
    add('setup.cluster.resume',id,'继续集群实操','nav','原记录的步骤为 '+step+'。','定位到记录中的资源和练习步骤。',source('app/App.tsx',"case 'resume-cluster'"));
  for (const edge of owner.get('setup.tour.assets').edges) {
    if (edge.button === '收起示例') for (const c of edge.cases) Object.assign(c,{src:tour,gain:'同一位置的开关收起示例；键盘焦点保留在触发按钮。'});
  }
  const tabSrc = guide('role="tab"');
  for (const v of owner.get('setup.tour.assets').variants) {
    add(v.id,v.id,'方向键 / Home / End','input','示例页签已有焦点。','移动页签焦点，当前面板保持；按 Enter 或空格才选择。',tabSrc);
    v.src = tabSrc;
  }

  const connections = marker => source('features/compute/ComputeConnectionChooser.tsx',marker);
  rename('ops.chooser','添加 SSH 集群','手动填写 SSH',connections('data-testid="compute-choice-ssh"'));
  rename('ops.chooser','导入已有连接','导入已有 SSH',connections('data-testid="compute-import-ssh"'));
  const connectSaved=connections("'saved-ssh':'saved-wsl'");
  const sshConnect=owner.get('ops.chooser').edges.find(e=>e.button==='连接／恢复 SSH 连接／查看连接');
  for(const item of sshConnect.cases)Object.assign(item,{when:'列表显示保存的 SSH 档案，且对应连接按钮可用。',src:connectSaved});
  add('ops.chooser','ops.wsl.loading','连接本地 WSL','action','列表显示保存的 WSL 档案，且该行的「连接」按钮可用。','按该行的档案 ID 和版本读取连接。收到匹配回执后进入 WSL 连接向导；读取失败时留在选择器并显示原因。',connectSaved);
  const imports = owner.get('ops.chooser').edges.find(e => e.button === '导入已有 SSH');
  for (const c of imports.cases) Object.assign(c,{when:'普通连接选择器或 SSH 引导中，连接列表已就绪。',gain:'只读查询本机已有 SSH 来源，随后选择一项填入表单。'});
  const resources = marker => source('features/compute/ComputeResourceConsole.tsx',marker);
  rename('ops.resources','重试','重试读取状态',resources('const refreshStatus='));
  Object.assign(variant('ops.resources.readError'),{see:'无法读取计算资源状态。手动刷新失败时显示该操作的报错编号。'});
  Object.assign(variant('ops.resources.stale'),{see:'保留上次观测；实时状态不可用。手动刷新失败时显示该操作的报错编号。'});
  for (const state of graph.states.filter(s => s.id.startsWith('ops.cluster'))) {
    const step = source('features/cluster/ClusterPage.tsx','data-testid={\'cluster-ready-\'+key}');
    for (const [old,label] of [['SSH 连接／SSH 认证','SSH 连接'],['环境探测／调度器探测','环境探测'],['队列与环境／队列策略','队列与环境']]) rename(state.id,old,label,step);
    drop(state.id,'科学环境');
  }
  Object.assign(variant('ops.cluster'),{see:'当前集群、三个可点击的分区步骤，各自的状态与核对时间；私有连接字段默认遮罩。'});
  add('ops.cluster.environment','ops.cluster.envForm','定位科学环境','nav','当前已打开环境探测分区。','焦点移动到同一页的科学环境编辑区。',source('features/cluster/ClusterPage.tsx','scienceEditor.current?.focus()'));
  const collect=source('features/cluster/ClusterResults.tsx','data-testid="collect-cluster-results"');
  Object.assign(variant('ops.clusterRun.results'),{see:'当前作业的结果回收区和回收按钮。有回执后列出文件数、传输状态、大小与散列，允许再次核对原作业。',src:collect});
  const confirmSource=anchor('desktop/platform/dialogs/tool-install-dialog.mjs','Install and test this tool?'),nativeConfirm=owner.get('app.pkgConfirm');
  Object.assign(nativeConfirm,{see:'系统询问是否安装并测试这个工具，列出包、项目、环境、安装位置及测试数量；默认按钮为取消。',src:confirmSource});
  Object.assign(variant('app.pkgConfirm'),{see:nativeConfirm.see,src:confirmSource});
  rename('app.pkgConfirm','确认','安装并测试',confirmSource);
  const shared = source('features/terminal/SharedTerminalPanel.tsx','data-testid="shared-terminal-disconnect"');
  const human='term.shared.human',agent='term.shared.agent',handoffPending='term.shared.ownership';
  const plain='term.shared.human.plainSsh',plainAgent='term.shared.agent.plainSsh',plainPending='term.shared.ownership.plainSsh';
  for (const id of [human,agent]) rename(id,'关闭终端／断开连接','关闭当前 SSH 终端／结束此 SSH 会话／关闭终端',shared);
  const plainMode=source('features/terminal/SharedTerminalPanel.tsx','const plainSsh=');
  const ownerControl=source('features/terminal/SharedTerminalPanel.tsx','data-testid="shared-terminal-handoff"');
  const ownerRequest=source('features/terminal/SharedTerminalPanel.tsx',"invokeTyped('sharedTerminal.owner'");
  const sharedHuman = owner.get(human);
  Object.assign(sharedHuman,{label:'共享终端由用户操作',see:'当前终端输出、会话和操作权。',can:'输入、关闭或分离终端。具备共享权限的通道也可交接。',src:plainMode});
  Object.assign(variant(human),{label:'本地或可交接的共享终端由用户操作',see:'当前终端输出、会话和操作权。',src:plainMode});
  addVariant(human,plain,'普通 SSH 终端由用户操作','普通 SSH 终端、运行中的会话和人工操作权。','输入、关闭、分离或在登录后明确交给 Agent。',plainMode);
  addVariant(agent,plainAgent,'普通 SSH 终端由 Agent 操作','共享当前会话的终端操作权。','显式收回控制或关闭会话。',ownerControl);
  addVariant(handoffPending,plainPending,'普通 SSH 终端交接待回执','等待当前终端的操作权确认。','同一请求完成后根据原终端回执更新。',ownerRequest);
  const plainActions = new Set(['终端键盘输入','关闭当前 SSH 终端／结束此 SSH 会话／关闭终端','会话操作','终端结束或失效','收起底部／运行队列']);
  for (const edge of sharedHuman.edges.filter(e => plainActions.has(e.button))) {
    for (const item of edge.cases.filter(c => c.fromVariant===human)) {
      add(plain,item.toVariant===human?plain:item.toVariant,edge.button,edge.kind,item.when,item.gain,item.src);
    }
  }
  for (const [from,button] of [['term.shared.opening','会话可用并附加'],['term.main','显示当前终端']]) {
    const edge = owner.get(from).edges.find(e => e.button===button&&e.cases.some(c => c.fromVariant===from&&c.toVariant===human));
    const original = edge.cases.find(c => c.fromVariant===from&&c.toVariant===human);
    const when = original.when;
    original.when = '当前会话支持交接，且'+when;
    add(from,plain,button,edge.kind,'普通 SSH 模式，且'+when,'显示普通 SSH 终端，保留人工输入。',plainMode);
  }
  const handoff = sharedHuman.edges.find(e => e.button==='交给 Agent／登录完成，交给 Agent');
  for (const item of handoff.cases) Object.assign(item,{when:'当前显示为本地或已托管的共享终端，且'+item.when,src:ownerControl});
  add(plain,plainPending,'登录完成，交给 Agent','action','用户明确确认已登录；当前终端存活、未过期、不忙，当前对话允许共享。','等待已排队的人工输入完成，再向同一会话按当前操作权版本发起终端交接。',ownerControl);
  add(plainPending,plainAgent,'交给 Agent','auto','原对话、资源和终端一致，终端操作权版本得到确认。','仅向该对话授予交接后的终端访问；服务设置和作业权限仍独立。',ownerRequest);
  add(plainAgent,plainPending,'我来操作','action','原终端存活、未过期并且没有交接请求在途。','请求撤销 Agent 的终端读写并收回同一终端。',ownerControl);
  add(plainPending,plain,'交回用户','auto','原终端回执确认新操作权版本归用户。','恢复人工输入，沿用同一 SSH 会话。',ownerRequest);
  add(plainPending,'term.shared.unavailable','交接失败或通道待核对','auto','选中范围变化、权限被拒绝或原终端的操作权回执待核对。','保留已核对的原终端状态，显示可用恢复说明。',ownerRequest);
  for(const e of owner.get(agent).edges.filter(e=>e.button.startsWith('关闭当前 SSH')||e.button==='终端结束或状态未知')){
    for(const c of [...e.cases].filter(c=>c.fromVariant===agent))add(plainAgent,c.toVariant,e.button,e.kind,c.when,c.gain,c.src);
  }
  rename('term.ssh.shell','关闭 SSH 连接','断开主连接',source('features/terminal/SshConnectionPanel.tsx','data-testid="ssh-connection-close"'));
  drop('term.ssh.shell','已打开的终端');
  const selectedConnection=source('features/terminal/SshConnectionPanel.tsx','candidates.map((value,index)');
  add('term.ssh.more','term.ssh.authenticated','选择已打开的连接','nav','所选已认证原连接尚未附加可用的 Shell。','恢复该连接，可打开终端或交给工作台。',selectedConnection);
  add('term.ssh.more','term.ssh.shell','选择已打开的连接','nav','所选原连接和人工 Shell 均可恢复。','附加原 Shell，不创建新连接。',selectedConnection);
  add('term.ssh.more','term.ssh.auth','选择已打开的连接','nav','所选原连接仍在认证。','继续原登录终端的人工输入。',selectedConnection);
  rename('term.ssh.closingConfirm','关闭 SSH 连接','断开主连接',source('features/terminal/SshConnectionPanel.tsx',"confirmLabel:t('断开主连接')"));

  const workspace = marker => source('features/compute/ResourceWorkspaceReview.tsx',marker);
  const path = workspace('data-testid="resource-workspace-path"'), preview = workspace('const previewLabel='), confirm = workspace('const confirmLabel=');
  const review = owner.get('term.workspace.review');
  addVariant(review.id,'term.workspace.confirmError','原目录确认回执待核对','仍有与输入匹配的目录预览和确认令牌；提示复查原目录。','重试确认、修改路径或稍后交接。',confirm);
  for (const label of ['核对目录','核对目录／Enter','确认并交接／确认更换工作区','确认并交接','继续交接']) drop(review.id,label);
  for (const [id,label] of [['term.workspace.review','重新核对'],['term.workspace.conflict','核对目录'],['term.workspace.edit','核对目录'],['term.workspace.error','重试核对目录']]) {
    add(id,'term.workspace.previewing',label,'action','允许读取，原连接和目录输入仍有效。','点击的核对按钮显示等待状态；同一请求结束前禁止重复发送。',preview);
  }
  for (const [button,when] of [['确认并交接','首次交接，预览与当前路径匹配且有确认令牌。'],['确认更换工作区','正在更换工作区，当前预览可确认。']])
    add(review.id,'term.workspace.confirming',button,'action',when,'向原连接确认这份目录预览。',confirm);
  const pending = owner.get('term.workspace.confirming').edges.find(e => e.button === '确认失败或结果待核对');
  for (const c of pending.cases) Object.assign(c,{when:'目标、目录或原确认已不匹配。',gain:'重新核对当前路径。',src:workspace("includes(sshConnectionCode(error))")});
  add('term.workspace.confirming','term.workspace.confirmError','确认失败，原目录仍可复查','auto','超时等错误且原预览和确认令牌仍有效。','保留原目录，不显示重新核对按钮，主操作变为重试确认。',confirm);
  add('term.workspace.confirmError','term.workspace.confirming','重试确认','action','使用原目录、范围和确认令牌。','再次请求原确认并核对回执。',confirm);
  add('term.workspace.confirmError','term.workspace.edit','修改路径','input','不再使用原预览。','切回核对路径，清除原确认错误的显示。',path);
  add('term.workspace.confirmError','term.ssh.authenticated','稍后交接','close','当前没有在途请求。','撤去审核弹窗；保留已登录的原连接。',workspace("onClick={dismiss}"));
  Object.assign(variant('term.workspace.error'),{label:'路径预览失败或原预览失效',see:'对应阶段的错误原因；没有可用的当前目录确认。',can:'在原连接重试核对当前路径，或编辑路径。',src:preview});
  Object.assign(variant('term.workspace.confirming'),{src:confirm});
  Object.assign(variant('term.workspace.resume'),{see:'目录已确认；托管回执尚待核对，原位置显示继续交接。',src:confirm});

  const app=marker=>source('app/App.tsx',marker);
  const jobs=marker=>source('features/runs/JobsPage.tsx',marker);
  const sshPanel=marker=>source('features/terminal/SshConnectionPanel.tsx',marker);
  const sshSettings=marker=>source('features/compute/IndependentSshServiceSettings.tsx',marker);
  const records=marker=>source('features/runs/selected-service-records.mjs',marker);
  const readIndex=app('function refreshSelectedRecords('),changeSource=app('function chooseRecordService(');
  const invalidate=app('function clearChangedRecordSource('),detailFence=app('async function readManagedRunFor');
  const sourceFence=anchor('backend/main/compute/worker-service-version.mjs','async function requestFromOriginalSource');
  const versionCheck=app('data-testid="worker-check-desktop-update"');
  const index='app.runs',checking='app.runs.sourceChecking',offline='app.runs.sourceUnavailable',
    stale='app.runs.sourceStale',changed='app.runs.sourceChanged',newer='app.runs.workerNewer';
  addVariant(index,checking,'正在同步所选服务','作业服务选择仍指向所选连接。首次读显示加载状态。已有同一来源的列表可以保留。','等待原核验回执，或明确选择不同服务。',readIndex);
  addVariant(index,offline,'所选作业服务暂不可用','仍显示原服务名及此前已读的记录和观测时间；状态待核对。','同步记录以重读原连接，或明确切换服务。此前的记录行暂不可打开。',jobs('const enabled=worker'));
  addVariant(index,stale,'服务已核对，列表读取异常','保留同来源的上次列表并标出读取失败。','同步列表，或通过原来源核验打开一条记录。',jobs('const staleLabel='));
  addVariant(index,changed,'原作业来源已变化','返回运行列表，清除原来源的旧详情、列表和观测时间。','核对当前选中的服务，成功读取后才可继续打开记录。',invalidate);
  addVariant(index,newer,'远端服务版本较新','兼容的远端服务继续提供已核验的作业记录；版本提示提供检查本地桌面更新。','查看记录或检查本地桌面更新。更新远端服务的按钮在此状态不显示。',versionCheck);
  drop(index,'同步记录 / 重试读取记录');
  drop(index,'作业服务');
  drop(index,'服务读取/自动同步返回');
  for (const from of [index,offline,stale,changed,newer]) {
    add(from,checking,'同步记录 / 重试读取记录','action','没有重复的同步请求；已选服务即使待核对或暂不可用仍可手动读取。','使用原连接、档案和版本核对来源；同一连接的已在途请求复用。',jobs('const sync=<Button'),[readIndex]);
    add(from,checking,'作业服务','input','显式选择可用的另一来源或前台来源。','清除旧详情；发起对新选来源的核对，阻止上一次的读取回写。',jobs('serviceSelection.onSelect(event.target.value)'),[changeSource]);
  }
  add(checking,index,'原服务返回记录','auto','确认原连接、来源和服务代次，读取结果仍属于当前选择。','更新同一来源的列表及观测时间。',readIndex,[records('read(target,before.sourceId)'),sourceFence]);
  add(checking,offline,'原服务不可用','auto','轮询或手动同步尚未核实同一服务。','保留匹配原来源的上次结果，标记待核对；手动动作失败可用编号回查。',app('function markRecordServiceUnavailable('),[jobs('data-testid="jobs-source-diagnostic"')]);
  add(checking,stale,'部分记录读取失败','auto','同一服务可核对，单个列表读取异常。','保留该来源上次读取的列表并标记过期，其他成功列表正常更新。',app('sourceChanged:old[key].loaded'));
  add(checking,changed,'原工作区或来源变化','auto','收到明确不同或缺失的连接身份，或确认的 SSH 工作区已变。','清空旧记录和详情，等待重新核对。',invalidate,[records('function matchesSelectedRecordService'),detailFence]);
  add(checking,checking,'收到了旧请求的回执','auto','原请求之后，选中连接、档案版本或读序号已改变。','忽略旧响应；不以同号作业替换新选来源记录。',app('if(!current()||!result)return;'),[detailFence]);
  add(checking,newer,'兼容的较新服务返回记录','auto','相同来源与服务代次，回执明确记录远端发布版本较新。','正常更新列表，提供检查本地桌面更新。',app("recordService.release?.order==='remote_newer'"));
  add(newer,'app.updates','检查本地桌面更新','action','原记录仍可读且本地更新检查未在进行。','打开软件更新对话框并检查桌面发布清单。',versionCheck,[app("openUpdates();void updates.act('updates.check'")]);
  for (const edge of owner.get(index).edges.filter(e=>['本地运行条目','集群运行条目'].includes(e.button))) {
    for (const option of edge.cases) {
      option.when='所选运行来源可开；已核对来源身份、作业 ID 和仍有效的连接。';
      option.src=app('async function openJob(');
      option.otherSources=[detailFence,sourceFence];
    }
  }
  add('ops.clusterRun',changed,'SSH 工作区变化','auto','打开的详情读取回执确认原工作区已经改变。','清掉旧详情与观测，返回运行记录。',detailFence,[invalidate]);
  add('work.run',changed,'SSH 工作区变化','auto','打开的详情读取回执确认原工作区已经改变。','清掉旧详情与观测，返回运行记录。',detailFence,[invalidate]);
  for(const edge of owner.get('chat.message.tools').edges.filter(item=>item.button==='打开原作业')) {
    for(const entry of edge.cases)Object.assign(entry,{when:'当前会话的结构化回执指向原项目、作业及已经核对的服务来源；列表含该来源的原记录。',
      gain:'打开该来源中的原作业。不会从当前连接的另一来源按同号查找。',src:app('async function openChatOriginalRun('),otherSources:[detailFence,sourceFence]});
  }
  add('ops.clusterRun','ops.clusterRun','打开修订后的作业','nav','替代作业 ID 已由已核验原服务返回，仍可读取该来源。','使用同一来源及代次读取替代作业。',source('features/cluster/ClusterRunPage.tsx','打开修订后的作业'),[detailFence]);
  for(const [parent,from,to,button,handler,available] of [
    ['term.ssh.hosted','term.ssh.runtimeDiff','term.ssh.desktopCheck','ssh-check-desktop-update',sshPanel,'较新远端或不同的服务构建已核对。'],
    ['ops.chooser.service','ops.chooser.service','ops.chooser.serviceDesktopCheck','ssh-service-check-desktop',sshSettings,'原服务报告需更新桌面。'],
  ]) {
    const control=handler(`data-testid="${button}"`),request=handler('async function checkDesktopUpdate(');
    addVariant(parent,to,'本地桌面更新检查','检查中禁止重复点击；完成后在原窗口显示新版、当前、禁用或检查失败。','检查结束后可再次检查；原 SSH 连接和作业服务保留。',control);
    add(from,to,'检查本地桌面更新','action',available+' 当前没有在途检查。','请求本地更新状态，留在当前窗口。',control,[request]);
    add(to,to,'检查本地桌面更新','action','上次检查已结束。','在同一窗口再次检查发布清单。',control,[request]);
    add(to,to,'收到桌面更新检查回执','auto','当前窗口仍存活，已收到正常状态或失败。','显示实际检查结果，保留原连接。',request);
  }
  for(const edge of owner.get('term.ssh.hosted').edges.filter(item=>item.button==='更新此连接的作业服务')) {
    for(const entry of edge.cases)Object.assign(entry,{when:'确认随包发布版本较新，当前服务可维护，运行时身份已核实且无在途请求。',
      src:sshPanel('async function maintainService(')});
  }
  add('term.ssh.runtimeDiff','term.ssh.servicePreparing','切换到本地随包的服务构建','action',
    '构建确实不同，但没有更高的远端发布版本；当前服务可维护，运行时身份已核实。',
    '向原连接请求使用已校验的本地随包构建，按原服务条件检查是否可更新。',sshPanel('async function maintainService('));

  const settings = marker => source('features/settings/SettingsPage.tsx',marker);
  const save = settings('async function save()'), settingsState = owner.get('app.settings');
  const sections = settingsState.variants.filter(v => v.id !== 'app.settings').map(v => v.id);
  const errors = [
    ['port','端口需要更正','connections','作业服务端口无效。','展开两层高级设置，聚焦端口输入框。',settings('id="settings-worker-port" testId=')],
    ['idle','终端空闲时长需要更正','connections','端口和审批工作区有效，终端空闲时长超出范围。','切到计算连接，聚焦终端空闲时长并显示有效范围。',settings('id="settings-terminal-idle" testId=')],
    ['approval','审批工作区需要选择','agent','端口有效，完全权限缺少 SSH 工作区。','切到 Agent 设置，聚焦所需工作区选择框。',source('features/settings/DeveloperComputeOptions.tsx','data-testid="developer-compute-workspace"')]
  ];
  const saveEdge = settingsState.edges.find(e=>e.button==='保存设置');
  saveEdge.cases = saveEdge.cases.filter(c=>c.when==='保存成功');
  const navigation = settingsState.edges.filter(e=>e.kind==='nav' && e.cases.some(c=>c.fromVariant==='app.settings'));
  for (const [code,label,category,when,gain,src] of errors) {
    const id='app.settings.error.'+code;
    addVariant('app.settings',id,label,gain,'修正当前字段，切换设置分类或取消。',src);
    for (const from of [...sections,id]) add(from,id,'保存设置','action',when,gain,save);
    add(id,'app.settings.'+category,'修正字段','input','用户修改当前标红的输入。','清除该项的错误并保留其他草稿。',src);
    for (const e of navigation) {
      const to=e.cases.find(c=>c.fromVariant==='app.settings').toVariant;
      if (to!=='app.settings.'+category) add(id,to,e.button,'nav','选择另一设置分类。','切换分类，保留尚未保存的输入。',settings('data-control="navigation"'));
    }
    add(id,'app.return','取消 / 关闭','close','允许关闭时。','撤销尚未保存的预览并恢复调用处。',settings('onClick={onClose}'));
  }
  const providers = marker => source('features/settings/ModelProviders.tsx',marker);
  addVariant('app.modelEdit','app.modelEdit.dirty','服务商配置草稿已修改','输入包含未保存的变化，验证 API 连接暂不可用。','继续编辑、重新选择当前配置或保存。',providers('有未保存修改；保存后再验证连接。'));
  add('app.modelEdit','app.modelEdit.dirty','编辑服务商配置','input','当前编辑器可用。','新输入只保留在草稿。',providers('data-testid="provider-name"'));
  add('app.modelEdit.dirty','app.modelEdit.dirty','选择当前配置行','input','选择的服务商 ID 与当前草稿一致。','保留正在编辑的名称、模型选项以及未保存的密钥输入。',providers('function edit(profile:'));
  add('app.modelEdit.dirty','app.modelEdit','保存服务商配置','action','表单有效且保存已回执。','保留原配置对象，更新版本，清除瞬时密钥输入。',providers('async function save()'));

  const skills = marker => source('features/tools/SkillsWorkbench.tsx',marker);
  rename('app.skills','计算链条','工具关系图',source('app/App.tsx','className="skill-navigation"'));
  drop('app.skills','软件功能');drop('app.skills','刷新资源 / 清除搜索');drop('app.skills','重试');
  addVariant('app.skills','app.skills.searchEmpty','技能功能搜索无匹配','输入框保留查询，结果区域显示没有匹配的功能。','修改搜索或清除搜索。',skills('没有匹配的功能'));
  add('app.skills','app.skills.searchEmpty','查找任务或工具','input','查询没有匹配到当前目录中的功能。','显示空结果和清除搜索。',skills('aria-label={t(\'查找任务或工具\')}'));
  add('app.skills.searchEmpty','app.skills','清除搜索','action','查询非空。','恢复显示功能目录。',skills('没有匹配的功能'));
  for (const [id,label] of [['app.skills','刷新资源'],['app.skillError','重试读取资源']])
    add(id,'app.skills',label,'action','手动读取完成。','重读当前服务商的功能、技能和设置，并保留未保存的本地修改。',skills('data-testid="refresh-scientific-resources"'));
  const tool = marker => source('features/tools/ResourceToolSetup.tsx',marker);
  drop('app.resourceTool','其他接入方式');drop('app.resourceTool','扫描脚本 / 跳过这个脚本');
  const routeLabels = [['fresh','安装新工具'],['existing','我已有提交脚本'],['custom','接入其他软件']];
  for (const [route] of routeLabels) for (const [next,label] of routeLabels) {
    add('app.rt.'+route,'app.rt.'+next,label,'nav','当前没有待核对的操作。',route===next?'保留当前路线的草稿。':'切换新建配置的路线和对应表单。',tool('function switchRoute'));
  }
  for (const [route,label] of routeLabels) for (const v of owner.get('app.rt.receipt').variants)
    add(v.id,'app.rt.'+route,label,'nav','无在途操作，正在查看已有配置。','离开已选回执，开始该路线的新配置；保留已有工具记录。',tool('function switchRoute'));
  const scan = tool('data-testid="resource-tool-scan"');
  addVariant('app.resourceTool','app.rt.scanning','正在只读扫描脚本','扫描按钮显示等待状态，当前目录固定。','等待本次读操作返回。',scan);
  addVariant('app.resourceTool','app.rt.scanError','只读扫描失败','保留远端脚本目录，显示读取错误。','在同一目录重试扫描或修改路径。',scan);
  for (const id of ['app.rt.existing','app.rt.scanError']) add(id,'app.rt.scanning','扫描脚本','action','已填写目录且没有在途操作。','向当前保存的资源版本发起只读扫描。',scan);
  add('app.rt.scanning','app.rt.existing','扫描完成','auto','收到当前版本的发现结果。','显示脚本候选；若没有候选则显示空结果。',tool('async function discover('));
  add('app.rt.scanning','app.rt.scanError','扫描失败','auto','当前作用域的读操作失败。','保留目录及重试入口。',tool('async function act('));
  add('app.rt.existing','app.rt.existing','跳过这个脚本','input','已选候选脚本。','清除该候选，回到同一路线的未选表单。',tool('跳过这个脚本'));

  // Remap baseline receipts for rows replaced or split by the current controls.
  const results = marker => source('features/cluster/ClusterResults.tsx', marker);
  const migrated = new Map([
    ['frontend/features/tools/SkillsWorkbench.tsx:55',skills('data-testid="scientific-resources-error"')],
    ['frontend/features/compute/ComputeResourceConsole.tsx:88',resources('nextError={reference:')],
    ['frontend/features/compute/ComputeResourceConsole.tsx:142',resources("'compute_console_target_changed'")],
    ['frontend/features/compute/ComputeResourceConsole.tsx:160',resources('const refreshStatus=')],
    ['frontend/features/compute/ComputeResourceConsole.tsx:165',resources('<Notice severity="warning" data-testid="compute-console-read-error"')],
    ['frontend/features/compute/ComputeResourceConsole.tsx:166',resources('<ErrorState title={\'无法读取计算资源状态。\'+readReference}')],
    ['frontend/features/cluster/ClusterPage.tsx:310',source('features/cluster/ClusterPage.tsx','{moreSections.map')],
    ['frontend/features/onboarding/SetupAssistant.tsx:126',tour],
    ['frontend/features/onboarding/SetupAssistant.tsx:129',tabSrc],
    ['frontend/features/onboarding/SetupAssistant.tsx:131',guide('id="setup-tour-panel" role="tabpanel"')],
    ['frontend/features/terminal/SharedTerminalPanel.tsx:177',source('features/terminal/SharedTerminalPanel.tsx','const selected=compatible.find')],
    ['frontend/features/compute/ResourceWorkspaceReview.tsx:66',workspace('data-testid="resource-workspace-resolved"')],
    ['frontend/features/compute/ResourceWorkspaceReview.tsx:58',workspace("stage='handoff';setPending(stage)")],
    ['frontend/features/compute/ComputeConnectionChooser.tsx:114',connections("operationErrorMessage(loginAfter?'compute.profile-save-and-login'")],
    ['frontend/app/App.tsx:594',source('app/App.tsx',"operationFailed('environment.save-json',error)")],
    ['frontend/app/App.tsx:933',source('app/App.tsx',"connectionMode:options?.plain?'plain':'managed'")],
    ['frontend/features/cluster/ClusterRunPage.tsx:198',source('features/cluster/ClusterRunPage.tsx',"await perform(submitting?'run.cluster-submit'")],
    ['frontend/features/cluster/ClusterResults.tsx:24',collect],
    ['frontend/features/cluster/ClusterResults.tsx:31',results('onClick={()=>void inspect(f)}')],
    ['frontend/features/terminal/SharedTerminalPanel.tsx:223',source('features/terminal/SharedTerminalPanel.tsx',"const edgeId='terminal.attach'")],
  ]);
  const relevant=/^(ops|term|setup)\.|^app\.(settings|account|model|pkg|packages|rt|resourceTool|cli|updates|updateAccess|skills|skillSharing)/;
  for (const state of graph.states.filter(s=>relevant.test(s.id))) {
    for (const entry of [state,...state.variants]) {
      const old=entry.src.replace(/^e4c2190@/,'');
      if (entry.src.startsWith('e4c2190@') && migrated.has(old)) entry.src=migrated.get(old);
    }
    for (const edge of state.edges) for (const item of edge.cases) {
      if (!item.src.startsWith('e4c2190@')) continue;
      const old=item.src.slice('e4c2190@'.length);
      if (old==='frontend/features/compute/ComputeConnectionChooser.tsx:154')
        item.src=connections(edge.button==='保存并登录'?'data-testid="compute-save-login"':'type="submit" variant={draft.kind');
      else if (old==='frontend/app/App.tsx:1480') item.src=source('app/App.tsx',edge.button==='终端'?'aria-controls="workspace-terminal"':'data-testid="toggle-bottom-panel"');
      else if (old==='frontend/features/cluster/ClusterResults.tsx:18')
        item.src=results(edge.button==='回收成功'?'if(current())setCollection(result)':'catch(error){if(current())onError(error)');
      else if (old==='frontend/features/cluster/ClusterResults.tsx:20')
        item.src=results(edge.button==='读取完成'?'setPreview(value)':'catch(error){if(latest())onError(error)');
      else if (migrated.has(old)) item.src=migrated.get(old);
    }
  }
  for (const id of ['ops.clusterRun','ops.clusterRun.results']) {
    for (const edge of owner.get(id).edges.filter(row => row.button === '回收结果')) {
      for (const entry of edge.cases) entry.when='原作业处于终态，原服务已连接且有写入权限。';
    }
  }
}
