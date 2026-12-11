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
  const pygasComposer=marker=>source('features/pygas/PygasComposer.tsx',marker);
  const pygasSettings=marker=>source('features/pygas/PygasSettings.tsx',marker);
  const nodeTitle=pygasComposer('className="pg-node-toggle"');
  const graphSupplied=pygasComposer('if(param.graph_supplied)');
  const clearOverride=pygasComposer('<output>{JSON.stringify(value)}</output><Button');
  const parameterView=variant('work.pygas_node');
  const parameterDetails={
    see:parameterView.see+'。继承工作流结构的参数会显示来源，历史覆盖值显示在该参数旁。',
    can:parameterView.can+'。可以清除历史覆盖值，让节点沿用工作流结构。',
    src:source('features/pygas/PygasComposer.tsx','function parameter(node:')
  };
  Object.assign(parameterView,parameterDetails);
  Object.assign(owner.get('work.pygas_node'),parameterDetails);
  const nodeLocation=owner.get('work.pygas').edges.find(e=>e.kind==='nav'&&e.button==='点击节点 / 定位缺项'&&e.to===owner.get('work.pygas_node').id);
  const openNode=nodeLocation.cases.find(c=>c.fromVariant==='work.pygas'&&c.toVariant==='work.pygas_node'&&c.when==='已有节点或缺参提示');
  Object.assign(openNode,{when:'点击现有节点标题打开详情。',gain:'展开该节点的参数与连接，不自动定位缺项。',src:nodeTitle});
  add('work.pygas','work.pygas_node','点击节点 / 定位缺项','nav',
    '激活节点的「定位缺项」按钮，原节点和缺项字段仍可定位。',
    '展开节点及首个缺项所在分区，仅在工作区内滚动；有可操作控件时聚焦该控件，否则定位字段（不保证焦点转移）。不改图、不保存、不执行。',
    pygasComposer('onClick={()=>focusMissing(node)}'),[pygasComposer('function focusMissing(')]);
  add('work.pygas','work.pygas_node','点击节点 / 定位缺项','nav',
    '激活节点的「定位缺项」按钮，原节点仍可定位，但首个缺项没有对应字段（如 GroupVector 不支持组合图的提示）。',
    '选中并展开节点以查看提示，不触发缺项定位滚动，也不另行转移焦点。不改图、不保存或执行。',
    pygasComposer('onClick={()=>focusMissing(node)}'),[pygasComposer('if(!target'),source('features/pygas/pygas-composer-state.ts',"missing.push('graph_support')")]);
  add('work.pygas','work.pygas_node','点击节点 / 定位缺项','nav',
    '已核对的 pyGAS 目录声明 EnvSim 的 atoms_path 由图提供，用户打开该节点。',
    '节点只读显示结构来自工作流设置。已有的参数覆盖会显示原值，没有覆盖时隐藏清除按钮。',graphSupplied,[nodeTitle]);
  const settingsOwner=owner.get('work.pygas_settings');
  const globalLocation=settingsOwner.edges.find(e=>e.kind==='action'&&e.button==='定位全局缺项'&&e.to===settingsOwner.id);
  for(const entry of globalLocation.cases.filter(c=>c.fromVariant==='work.pygas_settings'&&c.toVariant==='work.pygas_settings'))Object.assign(entry,{
    gain:'按需展开分区，仅在工作区内容内定位首个全局缺项。焦点到控件、只读输出或字段本身；不保存或执行。',
    src:pygasSettings('onClick={focusMissing}'),otherSources:[pygasSettings('function focusMissing(')],
  });
  add('work.pygas_node','work.pygas_node','显式使用该数据默认值 / 清除覆盖值','action',
    '节点继承工作流结构，旧草稿仍含 atoms_path 覆盖值，且当前没有保存操作。',
    '点击「清除覆盖值」后移除这个节点的旧值，继续使用工作流选定的结构。其余草稿保留，等待用户保存。',clearOverride,
    [source('features/pygas/PygasComposer.tsx','function unset(')]);
  add('term.ssh.listing','term.ssh.issue','原连接回执或终端缺失','auto','Windows ConPTY 运行时的缓存路径超过本机支持范围。','显示 ConPTY 缓存路径过长提示并保留原 SSH 档案。',source('features/compute/ssh-connection-types.ts','terminal_runtime_path_too_long:'));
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
  const setupCompute={see:'远程集群、暂不连接、SSH 登录观测及集群实操续作入口。',can:'选择配置 SSH 或稍后继续；已有课节可按原目标恢复。',src:guide('className="setup-routes"')};
  Object.assign(owner.get('setup.compute'),setupCompute);
  Object.assign(variant('setup.compute'),setupCompute);
  rename('setup.compute','本机 WSL／远程集群／暂不连接','远程集群／暂不连接',setupCompute.src);
  rename('setup.compute','选择 WSL 发行版／配置 SSH 连接','配置 SSH 连接',guide('function openConnection('));
  for (const e of owner.get('setup.compute').edges) for (const c of e.cases) {
    if(e.button==='远程集群／暂不连接')Object.assign(c,{when:'算力步骤可见，当前未保存进度。',gain:'改变此步所选路线；不启动连接。'});
    if(e.button==='配置 SSH 连接') Object.assign(c,{
      when:'用户选择远程集群，SSH 配置入口可用，当前引导及 Agent 均不忙。',
      gain:'打开 SSH 连接选择器。查看设置不会自动登录，暂不连接也能继续引导。',
      otherSources:[guide('connectNext?openConnection()')],
    });
    if(e.button==='继续／稍后配置') Object.assign(c,{
      src:guide('setup-text setup-defer'),when:'用户选择暂不连接，或已访问／登录原 SSH 后继续，或明确按「稍后配置」。',
      gain:'保存进入开始页的引导进度，不启用本地服务或替用户选择 SSH。',
    });
  }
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
  const practice=guide('data-testid="setup-terminal-practice"');
  for (const e of ready.edges.filter(e=>e.button==='用对话练习终端操作')) for (const c of e.cases) Object.assign(c,{
    src:practice,
    ...(e.to==='ops.chooser'?{when:'还没有已保存的 SSH 指导目标，且 Agent 不忙。',gain:'打开 SSH 连接选择器；尚不开始练习，也不启动本地终端。'}:{}),
  });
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
  for (const from of ['ops.chooser','ops.chooser.sshOnly'].filter(id=>owner.has(id))) {
    add(from,from,'打开／刷新连接列表／重试','action','已有读取或保存回执，本次刷新连接列表失败。','保留已确认的 SSH 档案和版本，提示重试读取列表。',connections('data-testid="compute-profile-refresh-warning"'));
  }
  rename('ops.chooser','添加 SSH 集群','手动填写 SSH',connections('data-testid="compute-choice-ssh"'));
  drop('ops.chooser','导入已有连接');
  graph.states=graph.states.filter(state=>state.id!=='ops.chooser.import');
  delete graph.variantToState['ops.chooser.import'];
  const cluster=marker=>source('features/cluster/ClusterPage.tsx',marker);
  drop('ops.cluster','导入本机已有连接');
  drop('ops.cluster','导入完成');
  rename('ops.cluster','读取失败／导入取消','读取失败',cluster('}catch(e){if(current())onError(e);}'));
  for(const item of owner.get('ops.cluster').edges.find(edge=>edge.button==='读取失败').cases) Object.assign(item,{when:'当前档案读取失败。',gain:'保留当前表单并显示读取异常。'});
  owner.get('ops.cluster').can=owner.get('ops.cluster').can.replace('选择、导入、编辑','选择、新增、编辑');
  variant('ops.cluster').can=variant('ops.cluster').can.replace('选择/导入/新增连接','选择/新增连接');
  variant('ops.cluster.profileLoading').see='正在读取连接配置。';
  add('ops.chooser','ops.chooser','较早的连接列表返回','auto','已有 SSH 保存回执，随后收到保存前发出的连接列表。','保留已确认的新档案版本，下一次主动刷新仍可使用。',connections('A list read started before this save'));
  for (const e of owner.get('app.home').edges.filter(e=>e.button==='连接计算资源'&&e.to==='ops.chooser')) {
    for (const c of e.cases) c.gain='打开已保存 SSH 连接的选择器，等待用户选择原连接或填写新连接。';
  }
  const connectSaved=connections('onClick={()=>void connect(profile)}');
  const savedChoice=source('features/compute/ssh-connection-types.ts','function savedSshChoice(');
  const chooser=owner.get('ops.chooser');
  const readSaved=connections('async function connect('), saveSsh=connections('async function save(');
  Object.assign(variant('ops.chooser.connecting'),{see:'正在核对保存的 SSH 档案及版本。',can:'等待原档案读取回执；不打开其他连接。',src:readSaved});
  const sshConnect=chooser.edges.find(e=>e.button==='连接／恢复 SSH 连接／查看连接');
  sshConnect.button='交互式登录／密钥自动登录／继续原连接／核对原连接／恢复 SSH 连接';
  for(const item of sshConnect.cases)Object.assign(item,{when:'列表显示保存的 SSH 档案，且对应登录或恢复入口可用。',gain:'重读选中档案的 ID 与版本，再按该档案的认证方式打开或复用原登录。',src:connectSaved,otherSources:[savedChoice,readSaved]});
  const serviceLogin=source('features/compute/IndependentSshServiceSettings.tsx','data-testid="ssh-service-login"');
  drop('ops.chooser.service','打开登录终端');
  for (const from of ['ops.chooser.service','ops.chooser.serviceReading']) {
    add(from,'term.main','打开登录终端','nav',
      '作业服务设置的登录入口可用；原 SSH 档案及版本重读成功，当前连接操作仍可进行。',
      '按该档案版本打开底部；先核对可复用的登录，不改用相似档案。',serviceLogin,[readSaved]);
    add(from,'ops.chooser.service','打开登录终端','action',
      '从作业服务设置点开登录，但原档案未能核对或读取时变为忙碌。',
      '保留当前设置和诊断，不用其它档案登录。',serviceLogin,[readSaved]);
  }
  for(const e of chooser.edges.filter(e=>e.button==='SSH 档案就绪'))for(const c of e.cases) {
    Object.assign(c,{src:readSaved,otherSources:[source('app/App.tsx',"connectionMode:options?.plain?'plain':'managed'")]});
  }
  for(const e of chooser.edges.filter(e=>e.button==='档案读取拒绝')) for (const c of e.cases) Object.assign(c,{
    when:'原 SSH 档案已删除、版本变化，或读取期间连接操作变为忙碌。',gain:'保留选择器，提示刷新并重新核对原档案；不会改用另一档案。',src:readSaved,
  });
  const chooserListError=connections('!listing&&listError?<ErrorState');
  const chooserRefresh=connections('className="icon-button compute-resource-refresh"');
  Object.assign(variant('ops.chooser.loading'),{src:connections('!listing&&loading?<LoadingState')});
  Object.assign(variant('ops.chooser.error'),{src:chooserListError});
  for(const e of chooser.edges.filter(e=>e.button==='打开／刷新连接列表／重试'))for(const c of e.cases.filter(row=>row.toVariant==='ops.chooser.loading')) {
    Object.assign(c,{src:chooserRefresh,when:'连接列表页可见，刷新按钮可用。',gain:'重读保存的 SSH 档案和默认配置。'});
  }
  add('ops.chooser.error','ops.chooser.loading','打开／刷新连接列表／重试','action','连接列表读取失败且没有已有列表；重试按钮可用。',
    '重读 SSH 档案，不创建连接。',chooserListError,[chooserRefresh]);
  add('ops.chooser','ops.chooser.loading','读取保存连接','auto','连接选择器首次打开，列表尚未载入。',
    '读取已保存的 SSH 档案；打开选择器本身不登录。',connections('async function load(explicit=false,afterSave=false)'));
  const sshList=connections('data-testid="compute-resource-manager"');
  Object.assign(chooser,{
    see:'连接选择器显示保存的 SSH 档案与作业服务摘要，以及列表读取中或读取失败的提示。',
    mergeReason:'列表、刷新和连接前核对共用同一选择器；选中档案后才进入原 SSH 登录或服务设置。',src:sshList,
  });
  Object.assign(variant('ops.chooser'),{
    see:'保存的 SSH 档案、服务登记概要、按连接状态显示的登录或恢复入口和当前连接标记。',
    can:'手动填写 SSH；可编辑、登录、核对作业服务或删除未在用的档案。',src:sshList,
  });
  for (const e of chooser.edges.filter(e=>e.button==='手动填写 SSH')) for (const c of e.cases) c.when='SSH 连接列表已就绪，当前不忙。';
  const clients=connections('className="ssh-client-choice"'), editor=connections('data-testid="compute-profile-editor"');
  const linuxClient=connections('data-testid="compute-profile-use-linux-client"'),windowsClient=connections('data-testid="compute-profile-use-windows-client"');
  for (const state of [owner.get('ops.chooser.sshEditor'),variant('ops.chooser.sshEditor')]) state.src=editor;
  const advancedConnection=connections("summary={t('高级连接设置：客户端、密钥、端口与路由')}");
  for (const e of owner.get('ops.chooser.sshEditor').edges) for (const c of e.cases) {
    if (e.button==='编辑 SSH 字段／登录方式') c.src=connections('data-testid="compute-profile-host"');
    if (e.button==='登录客户端设置') Object.assign(c,{src:clients,gain:'可填写客户端或明确选择 Windows／WSL Linux OpenSSH；此选项只改变远端 SSH 登录所用客户端。'});
    if (e.button==='明确选用 WSL/Linux 客户端') Object.assign(c,{src:linuxClient,
      when:'登录客户端设置已展开；当前草稿未选 Linux 客户端，且未忙。',
      gain:'在 SSH 草稿中填入 /usr/bin/ssh，并探测 SSH 客户端所属的 WSL 发行版；不连接本地作业服务。'});
    if (e.button==='使用 Windows OpenSSH') Object.assign(c,{src:windowsClient,
      when:'登录客户端设置已展开；探测到的默认 Windows 客户端不同于草稿中的客户端，且未忙。',
      gain:'只将草稿切换到 Windows OpenSSH；保留密钥引用、不迁移凭据。'});
    if (e.button==='高级连接设置：客户端、密钥、端口与路由') Object.assign(c,{src:advancedConnection,
      gain:'展开远端 SSH 端口、密钥与路由字段；它们不配置本机作业服务。'});
    if (e.button==='重新检测') Object.assign(c,{src:connections('onClick={()=>void inventory()}'),
      when:'已展开登录客户端设置并选用 WSL/Linux 客户端；发行版探测失败或无结果，入口可用。',
      gain:'重读 SSH 客户端的发行版；仍可手动填写，不启动本地服务。'});
    if (e.button==='保存连接'||e.button==='保存并登录'){
      c.src=e.button==='保存连接'?connections('type="submit"'):connections('data-testid="compute-save-login"');
      c.otherSources=[saveSsh];
    }
  }
  const saving=owner.get('ops.chooser.saving');
  for(const state of [saving,variant('ops.chooser.saving')])state.src=saveSsh;
  for(const e of saving.edges.filter(e=>['保存成功','保存并登录成功','SSH 保存失败'].includes(e.button)))for(const c of e.cases)c.src=saveSsh;
  const removeConfirm=connections('testId="compute-profile-delete-confirm"');
  Object.assign(owner.get('ops.chooser.remove'),{src:removeConfirm});
  Object.assign(variant('ops.chooser.remove'),{src:removeConfirm});
  for(const e of owner.get('ops.chooser.remove').edges.filter(e=>e.button==='删除保存的连接'))for(const c of e.cases) {
    Object.assign(c,{src:removeConfirm,otherSources:[connections('async function remove()')]});
  }
  for (const e of owner.get('ops.chooser.discard').edges.filter(e=>e.to==='ops.chooser.sshEditor')) {
    for (const c of e.cases) c.gain='保留原 SSH 档案草稿，回到编辑表单。';
  }
  const resources = marker => source('features/compute/ComputeResourceConsole.tsx',marker);
  const consoleView=resources('data-testid="compute-resource-console"');
  const soloTerminals=resources('className="compute-console-standalone"');
  const consoleDetail=resources('function ResourceDetail(');
  const consoleRefresh=resources('const refreshStatus=');
  const consoleStale=resources('<Notice severity="warning" data-testid="compute-console-read-error"');
  const consoleReadError=resources("<ErrorState title={'无法读取计算资源状态。'");
  for (const [id,src] of [['ops.resources',consoleView],['ops.resources.refresh',consoleRefresh],['ops.resources.stale',consoleStale],
    ['ops.resources.readError',consoleReadError],['ops.resources.detail',consoleDetail],['ops.resources.pending',resources('{feedback && <Notice>')],
    ['ops.resources.confirm',resources("testId:'compute-console-confirm'")]]) {
    variant(id).src=src;
    if(owner.get(id).id===id)owner.get(id).src=src;
  }
  drop('ops.resources','断开服务连接');
  drop('ops.resources.detail','断开服务连接');
  drop('ops.resources.detail','连接现有服务');
  rename('ops.resources.confirm','断开主连接／断开服务连接／释放通道','断开主连接／释放通道',resources('await confirm({...options'));
  Object.assign(variant('ops.resources'),{see:'SSH 资源清单、最近核对时间、独立 SSH 终端和选中项；无保存连接时显示空态。',src:resources('data-testid="compute-resource-console"')});
  for (const e of owner.get('ops.resources').edges.filter(e=>e.button==='选择资源行')) {
    for (const c of e.cases) if(c.fromVariant==='ops.resources.stale') c.gain='按上次观测选择原资源查看，实时状态仍待核对。';
  }
  const openTerminal=source('app/App.tsx','function openConsoleTerminal('),connectConsole=source('app/App.tsx','function connectConsoleSsh(');
  const detail=owner.get('ops.resources.detail');
  const sshAction=detail.edges.find(e=>e.button==='连接 SSH／恢复 SSH 连接');
  const openSshAction=resources('onClick={onConnectSsh}');
  sshAction.button='连接 SSH';
  for(const c of sshAction.cases)Object.assign(c,{src:openSshAction,otherSources:[connectConsole],
    when:'当前版本的 SSH 档案尚无主连接 ID，亦未显示主连接在线或准备中。',
    gain:'按该档案版本展开底部，核对可恢复连接；只有确认为没有可恢复连接才开始新的登录。',
  });
  // The recovery button carries the existing view-ssh operation ID, unlike
  // the read-only panel entry that already specifies an exact master.
  add('ops.resources.detail','term.main','恢复 SSH 连接','nav','SSH 档案为当前版本、已有主连接 ID，且控制台观测该连接已失联。',
    '按该档案版本请求恢复；先核对可复用连接，明确无可用连接时才开始登录。',openSshAction,[connectConsole]);
  for (const id of ['ops.resources','ops.resources.detail']) for (const e of owner.get(id).edges) {
    if (e.button==='打开原终端') {
      for (const c of e.cases) Object.assign(c,{
        src:resources('onClick={()=>onOpen(terminal)}'),otherSources:id==='ops.resources'?[soloTerminals,openTerminal]:[openTerminal],
        when:'独立 SSH 会话的观测状态为在线、由用户操作，且该行的按钮可用。',
        gain:'在底部核对原共享会话 ID 及保存的档案版本；目标失效时不自动另开。',
      });
      if(id==='ops.resources.detail'){
        // The detail's terminal rows belong to a master connection. The plain
        // terminal diagnostic is emitted only by the standalone terminal route.
        for(const c of e.cases)Object.assign(c,{when:'原主连接下的 SSH 会话已核对在线并由用户操作。',gain:'展开底部，按主连接、档案版本及精确会话 ID 核对原 Shell；不另开。'});
      }
    }
    if (e.button==='查看 SSH 连接／打开认证终端') for (const c of e.cases) Object.assign(c,{
      src:resources('onClick={()=>onOpenTerminal()}'),otherSources:[openTerminal],
      when:'已有原 SSH 主连接，控制台观察为在线或准备中。',
      gain:'按原 SSH 连接与档案版本打开底部终端；不会改选相似档案。',
    });
  }
  rename('ops.resources','重试','重试读取状态',consoleRefresh);
  for (const [id,controls] of [
    ['ops.resources',{'刷新状态':consoleRefresh,'选择资源行':resources('data-resource-key={row.key}'),'添加或配置连接':resources('onClick={onConnections}')}],
    ['ops.resources.detail',{'刷新状态':consoleRefresh,'断开主连接':resources('onClick={openDisconnect}'),'释放':resources('onClick={()=>release(channel)}'),
      '准备作业服务':resources("void run('compute.console-prepare-service'"),'用于当前流程':resources('data-testid="compute-console-use-workflow"')}],
    ['ops.resources.pending',{'刷新状态':consoleRefresh}],
  ]) for(const e of owner.get(id).edges.filter(e=>Object.hasOwn(controls,e.button))) for(const c of e.cases)c.src=controls[e.button];
  Object.assign(variant('ops.resources.readError'),{see:'无法读取计算资源状态。手动刷新失败时显示该操作的报错编号。'});
  Object.assign(variant('ops.resources.stale'),{see:'保留上次观测；实时状态不可用。手动刷新失败时显示该操作的报错编号。'});
  for (const state of graph.states.filter(s => s.id.startsWith('ops.cluster'))) {
    const step = source('features/cluster/ClusterPage.tsx','data-testid={\'cluster-ready-\'+key}');
    for (const [old,label] of [['SSH 连接／SSH 认证','SSH 连接'],['环境探测／调度器探测','环境探测'],['队列与环境／队列策略','队列与环境']]) rename(state.id,old,label,step);
    drop(state.id,'科学环境');
  }
  Object.assign(variant('ops.cluster'),{see:'当前集群、三个可点击的分区步骤，各自的状态与核对时间；私有连接字段默认遮罩。'});
  const recoverCompute=source('app/App.tsx','async function connectWorker(');
  const clusterConnect=source('features/cluster/ClusterPage.tsx','data-guide-target="cluster-connect-worker"');
  for (const [to,when,gain] of [
    ['ops.chooser','没有流程或流程尚未绑定，且没有可复用的活动 SSH。','打开 SSH 连接选择器；不自动登录或替换历史来源。'],
    ['ops.chooser.service','流程已绑定原 SSH 档案，但当前没有匹配且可复用的活动 SSH。','打开原档案版本的作业服务设置，等待核对原连接。'],
    ['term.main','当前已有与流程原绑定一致的活动 SSH，或没有绑定的流程而已有活动 SSH。','显示现有 SSH 终端，不开启新认证或提交作业。'],
  ]) add('ops.cluster',to,'连接计算资源','nav','集群配置尚未连接作业服务；'+when,gain,clusterConnect,[recoverCompute]);
  add('ops.cluster','ops.cluster','连接计算资源','action',
    '连接入口可见，但原流程使用已退役的本地服务，或没有可核对的原来源。',
    '在当前页提示原来源不可接入，不改绑、另开连接或重提作业。',clusterConnect,[source('app/App.tsx','function showOriginalSourceUnavailable(')]);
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
  for (const id of [human,agent]) {
    rename(id,'关闭终端／断开连接','关闭当前 SSH 终端',shared);
    for(const e of owner.get(id).edges.filter(e=>e.button==='关闭当前 SSH 终端'))for(const c of e.cases) {
      c.when='已选原 SSH 终端仍有效，关闭按钮可用，且不是服务通道故障的「结束此 SSH 会话」。';
    }
  }
  const plainMode=source('features/terminal/SharedTerminalPanel.tsx','const plainSsh=');
  const ownerControl=source('features/terminal/SharedTerminalPanel.tsx','data-testid="shared-terminal-handoff"');
  const ownerRequest=source('features/terminal/SharedTerminalPanel.tsx',"invokeTyped('sharedTerminal.owner'");
  const sharedHuman = owner.get(human);
  Object.assign(sharedHuman,{label:'SSH 终端由用户操作',see:'当前 SSH 终端输出、会话和操作权。',can:'可用时输入或关闭终端；满足交接条件时可交给 Agent。',src:plainMode});
  Object.assign(variant(human),{label:'支持服务交接的 SSH 终端由用户操作',see:sharedHuman.see,can:sharedHuman.can,src:plainMode});
  addVariant(human,plain,'普通 SSH 终端由用户操作','普通 SSH 终端、运行中的会话和人工操作权。','输入、关闭、分离或在登录后明确交给 Agent。',plainMode);
  addVariant(agent,plainAgent,'普通 SSH 终端由 Agent 操作','共享当前会话的终端操作权。','显式收回控制或关闭会话。',ownerControl);
  addVariant(handoffPending,plainPending,'普通 SSH 终端交接待回执','等待当前终端的操作权确认。','同一请求完成后根据原终端回执更新。',ownerRequest);
  const plainActions = new Set(['终端键盘输入','关闭当前 SSH 终端','会话操作','终端结束或失效']);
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
  for (const item of handoff.cases) Object.assign(item,{when:'当前 SSH 通道支持服务交接，且'+item.when,src:ownerControl});
  add(plain,plainPending,'登录完成，交给 Agent','action','用户明确确认已登录；当前终端存活、未过期、不忙，当前对话允许共享。','等待已排队的人工输入完成，再向同一会话按当前操作权版本发起终端交接。',ownerControl);
  add(plainPending,plainAgent,'交给 Agent','auto','原对话、资源和终端一致，终端操作权版本得到确认。','仅向该对话授予交接后的终端访问；服务设置和作业权限仍独立。',ownerRequest);
  add(plainAgent,plainPending,'我来操作','action','原终端存活、未过期并且没有交接请求在途。','请求撤销 Agent 的终端读写并收回同一终端。',ownerControl);
  add(plainPending,plain,'交回用户','auto','原终端回执确认新操作权版本归用户。','恢复人工输入，沿用同一 SSH 会话。',ownerRequest);
  add(plainPending,'term.shared.unavailable','交接失败或通道待核对','auto','选中范围变化、权限被拒绝或原终端的操作权回执待核对。','保留已核对的原终端状态，显示可用恢复说明。',ownerRequest);
  for(const e of owner.get(agent).edges.filter(e=>e.button.startsWith('关闭当前 SSH')||e.button==='终端结束或状态未知')){
    for(const c of [...e.cases].filter(c=>c.fromVariant===agent))add(plainAgent,c.toVariant,e.button,e.kind,c.when,c.gain,c.src);
  }
  rename('term.ssh.shell','关闭 SSH 连接','断开主连接',source('features/terminal/SshConnectionPanel.tsx','data-testid="ssh-connection-close"'));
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
  for(const edge of owner.get('term.workspace.confirming').edges.filter(e=>e.button==='目录确认后交接'))
    for(const entry of edge.cases)entry.src=workspace("operation.stage='handoff';setPending(operation.stage)");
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
  const recoveryEntry=source('features/compute/SshServiceWorkspaceRecovery.tsx','data-testid="ssh-service-review-workspace"');
  const discoveryView=source('features/compute/ResourceWorkspaceReview.tsx','data-testid="ssh-service-workspace-discovery"');
  const discoveryRead=source('features/compute/ResourceWorkspaceReview.tsx','await previewResourceWorkspace(');
  const inspectDiscovery=anchor('backend/worker/studio_worker/workspace/service_discovery.py','def discover(');
  const recoveryReview='term.workspace.serviceReview',recoveryUnknown='term.workspace.serviceUnknown',recoveryAmbiguous='term.workspace.serviceAmbiguous';
  addVariant('term.workspace.review',recoveryReview,'原工作区与作业服务核对','当前账号、远端工作区与本次发现的服务状态。','修改或重读原目录。若需确认工作区，需明确点击。',discoveryView);
  addVariant('term.workspace.review',recoveryUnknown,'原服务身份待核对','目录或服务身份暂时无法核对，显示远端回传的可用原因。','核对账号、路径和访问权限后，重读同一来源。',discoveryView);
  addVariant('term.workspace.review',recoveryAmbiguous,'此工作区的旧服务归属待核对','选定的物理目录有待核实的旧登记。','核对原工作区路径后再读，保留现有登录和作业。',discoveryView);
  for(const from of ['ops.resources.detail','ops.chooser.service']){
    add(from,'term.workspace.previewing','核对原工作区与作业服务','nav','当前入口已有已核验的原 SSH 登录，可审阅原工作区及服务。',
      '打开置顶的只读核对窗口，仅向该连接、档案和版本读取工作区。已有接管回执时可按需查看旧记录。',recoveryEntry,[discoveryRead]);
  }
  add('term.ssh.issue','term.workspace.previewing','核对原工作区与作业服务','nav','SSH 登录有效，托管服务发现、工作区确认或登记身份仍待核对。',
    '在原连接打开只读核对窗口，查看原登记服务。确认前保留现有工作区选择。',sshPanel('workspaceRecoveryCode(serviceIssue)&&connection&&<button'),[discoveryRead]);
  for(const [to,when,gain] of [
    [recoveryReview,'探测明确报告原服务在线、已离线或目录中没有原服务。','显示实际发现结果、原账号与工作区。'],
    [recoveryUnknown,'原工作区探测未能核对服务目录、访问条件或身份。','显示核对原因并允许重读；保留现有服务登记与作业。'],
    [recoveryAmbiguous,'已认证连接在选定目录发现归属有待核实的旧服务。','显示歧义和恢复操作，等待核对原来源。']
  ]){
    add('term.workspace.previewing',to,'读取原工作区与服务返回','auto',when,gain,discoveryView,[discoveryRead,inspectDiscovery]);
    add(to,'term.workspace.previewing','重新核对','action','原连接仍有效且没有在途核对，用户明确请求重读。',
      '按当前输入的工作区在同一 SSH 登录执行只读核对。',discoveryRead);
    for(const [destination,origin] of [['ops.resources.detail','计算资源控制台'],['ops.chooser.service','独立作业服务设置'],['term.ssh.issue','托管 SSH 的作业服务错误卡']])
      add(to,destination,'返回作业服务','close','用户从'+origin+'进入核对并明确返回。','关闭核对窗口并保留原连接。',recoveryEntry);
  }
  const migrationWait='term.workspace.migrationPending',otherNode='term.workspace.serviceOwnerNode';
  const inventory='term.workspace.migrationInventory',offer='term.workspace.migrationOffer',takeover='term.workspace.migrating';
  const yellow='term.workspace.migrationWarning',red='term.workspace.migrationDanger',migrationComplete='term.workspace.migrationComplete';
  const activationPending='term.workspace.migrationActivationPending';
  const migrationRead=workspace('await resourceWorkspaces.reviewMigration('),migrationStart=workspace('data-testid="workspace-migration-start"');
  const migrationExecute=workspace('await resourceWorkspaces.migrate('),migrationError=workspace('function migrationFailureMessage(');
  const confirmation=workspace('title={t(\'再次确认接管并退役旧服务\')}');
  const competing=workspace('competing_service_bindings:'),ownerNode=workspace('owner_host_unavailable:');
  addVariant('term.workspace.review',migrationWait,'旧作业服务迁移待核对',
    '同一物理工作区有多份旧服务登记，来源写权、目标或任务清单仍待核对。',
    '保留原连接和工作区记录，重新核对各旧服务及其任务。',competing);
  addVariant('term.workspace.review',inventory,'正在核对旧服务的写权与任务清单',
    '已经核对原工作区，正在以同一连接只读核实各旧服务、接管目标和全部托管任务。',
    '等待接管的只读预览。',migrationRead);
  addVariant('term.workspace.review',offer,'已核对原服务与接管目标',
    '显示准确的旧服务来源、接管目标目录、未完成任务与预计失去追踪的数量，明细按当前查看权限显示。',
    '重新核对、返回原连接，或明确选择「接管并退役旧服务」。',migrationStart);
  addVariant('term.workspace.review',yellow,'旧服务接管黄色确认',
    '有未完成任务，未发现确定的追踪损失。列出可查看的受影响任务。',
    '取消返回预览，或再次确认强制接管并退役。',confirmation);
  addVariant('term.workspace.review',red,'旧服务接管红色确认',
    '已核实全部或部分任务会失去追踪。显示确定损失的范围与可查看的受影响任务。',
    '取消返回预览，或接受本次列出的损失后再次确认。',confirmation);
  addVariant('term.workspace.confirming',takeover,'正在接管并退役旧服务',
    '等待原工作区的单次接管回执。每份旧服务交接写权前，新服务不可派发。',
    '等待接管回执。',migrationExecute);
  addVariant('term.workspace.review',migrationComplete,'旧服务已退役，目标服务已启动并核对',
    '当前工作区收到匹配的接管回执，目标作业服务已启动并核对。',
    '返回原连接；若还在首次托管交接，可明确继续交接。',workspace('data-testid="workspace-migration-complete"'));
  addVariant('term.workspace.review',activationPending,'旧服务已退役，目标服务等待接入',
    '当前工作区收到退役完成回执，原记录已保留，目标服务仍需在原连接重试。',
    '沿原连接已有入口重试目标作业服务；首次托管仍可单独确认继续交接。',workspace('function migrationActivationMessage('));
  addVariant('term.workspace.review',otherNode,'原作业服务位于另一登录节点',
    '共享工作区登记的原服务位于另一登录节点，显示该节点。',
    '可返回 SSH 连接并在原节点重新核对。',ownerNode);
  for(const [id,when,outcome,src] of [
    [inventory,'同一工作区有多份已定位的旧服务登记，可在此 SSH 登录读取迁移清单。','先读取原服务写权、接管目标和全量任务清单，预览保留旧服务。',migrationRead],
    [otherNode,'工作区已有服务归属，当前登录节点不能核实原服务进程或监听端口。','保留原服务登记，并给出需核对的登录节点。',ownerNode],
  ]){
    add('term.workspace.previewing',id,'读取原工作区与服务返回','auto',when,outcome,src,[discoveryRead,inspectDiscovery]);
  }
  for(const id of [migrationWait,offer,otherNode]){
    add(id,'term.workspace.previewing','重新核对','action','原连接有效且没有请求在途。','重新只读核对同一工作区及旧服务来源。',discoveryRead);
    for(const [destination,origin] of [['ops.resources.detail','计算资源控制台'],['ops.chooser.service','独立作业服务设置'],['term.ssh.issue','托管 SSH 的作业服务错误卡']])
      add(id,destination,'返回作业服务','close','用户从'+origin+'进入核对并明确返回。','带回原 SSH 登录及上次已保存的状态。',recoveryEntry);
  }
  add('term.workspace.confirming',migrationWait,'旧服务迁移仍待核对','auto',
    '确认回执报告仍有旧服务归属或写权未核实。','保留待迁移状态及发现的旧服务，暂缓启用新写权。',workspace("if(next.status!=='confirmed')"));
  add(inventory,offer,'核对旧服务清单完成','auto','工作区、旧服务与目标均可核对，返回一次性批准。',
    '显示接管入口和准确任务范围。',migrationRead,[migrationStart]);
  add(inventory,migrationWait,'旧服务清单或写权待核对','auto','任一旧服务写权、目标身份或任务清单读回不足以确认。',
    '继续只读展示已有登记、历史记录和重新核对入口。',migrationError,[migrationRead]);
  add(inventory,migrationWait,'旧服务清单或写权待核对','auto','原项目授权、正式计算环境或队列配置互相冲突，或有配置无法核实。',
    '显示对应需核对的配置类型，保持只读和重新核对入口。',workspace('const migrationBlockedMessages='),[migrationRead]);
  for(const [destination,when,outcome] of [
    [takeover,'确知所有任务已结束，且无确定的追踪损失。','一次点击请求接管，使用当前预览的一次性批准。'],
    [yellow,'有未完成任务且没有确定的追踪损失。','保持原服务，展示黄色二次确认。'],
    [red,'本次接管会确定失去部分或全部任务追踪。','保持原服务，展示红色二次确认。'],
  ]) add(offer,destination,'接管并退役旧服务','action',when+' 原连接和当前预览仍匹配。',outcome,migrationStart,[confirmation,migrationExecute]);
  for(const from of [yellow,red]){
    add(from,takeover,'强制接管并退役','action','用户再次批准当前预览，显示的工作区与接管目标仍一致。',
      '请求核验一次性批准后接管，旧写权失效前禁止新服务派发。',confirmation,[migrationExecute]);
    add(from,offer,'取消','close','用户取消当前黄红二次确认。','保留预览及原服务，撤去确认窗口。',confirmation);
  }
  add(takeover,'term.workspace.previewing','迁移批准已失效','auto','服务端发现原工作区、旧服务或任务清单已变化。',
    '自动重读原工作区与接管风险，等待用户重新选择。',workspace('if(refresh&&isCurrent())'));
  add(takeover,migrationWait,'接管结果待核对','auto','无法确认接管结果，或任一旧服务写权仍待核实。',
    '保留原记录并允许只读重查。再次修改须取得新预览。',migrationError,[migrationExecute]);
  add(takeover,migrationComplete,'完成旧服务接管并核对目标服务','auto','收到与原工作区、账号和接管目标匹配的确认回执，报告目标服务已启动。',
    '显示旧服务退役和目标服务已核对。',workspace('setPreview(next);setMigrated(next)'));
  add(takeover,activationPending,'旧服务已退役，目标服务仍需核对','auto','收到匹配的退役确认，目标服务启动仍待核对。',
    '保留接管结果和原记录，沿同一 SSH 连接的现有作业服务入口重试。',workspace('function migrationActivationMessage('));
  for(const completed of [migrationComplete,activationPending]){
    add(completed,'term.workspace.publishing','继续交接','action','当前来自首次 SSH 交接，用户明确继续。',
      '沿原工作区确认回执继续会话的托管授权。',confirm);
    for(const [destination,origin] of [['ops.resources.detail','计算资源控制台'],['ops.chooser.service','独立作业服务设置'],['term.ssh.issue','托管 SSH 的作业服务错误卡'],['term.ssh.hosted','托管 SSH 的更换工作区']])
      add(completed,destination,'返回作业服务','close','本次来自'+origin+'，已收到匹配的工作区及接管结果。',
        completed===activationPending?'返回原连接，从现有作业服务入口重试已登记的目标。':'返回原连接和已核对的目标作业服务。',workspace("onConfirmed(migrated,'migration')"));
  }
  const migrationHistory='term.workspace.migrationHistory';
  const historySource=source('features/compute/WorkspaceMigrationHistory.tsx','await resourceWorkspaces.migrationHistory(');
  addVariant('term.workspace.review',migrationHistory,'旧服务接管记录',
    '显示当前工作区中有权查看的旧计划和流程的原服务、原记录标识、最后状态以及追踪情况。',
    '按需展开读取，继续读取或重试，不派发、撤销或更改任何旧记录。',historySource);
  for(const entry of ['term.workspace.review',recoveryReview,migrationComplete,activationPending])add(entry,migrationHistory,'旧服务接管记录','action',
    '当前工作区回执确认曾接管旧服务，用户首次展开。','向同一原连接只读读取第一页已授权的旧流程和计划记录。',historySource,[workspace('matchedPreview.retiredSourceCount')]);
  add(migrationHistory,migrationHistory,'继续读取接管记录','action','当前工作区和原连接仍匹配，当前页还有后续记录。',
    '按下一可见行偏移读取并追加同一工作区记录。',historySource);
  add(migrationHistory,migrationHistory,'重试读取接管记录','action','读取失败且当前工作区仍匹配。',
    '保留已显示的记录，重新读取当前页。',historySource);
  const serviceSettings=variant('ops.chooser.service'),stopControl=sshSettings('data-testid="ssh-service-stop"');
  const stopGuard=sshSettings('function serviceStopAction(');
  const serviceControls={
    '刷新作业服务设置':sshSettings("aria-label={t('刷新作业服务设置')}"),
    '已登录的连接':sshSettings('data-testid="ssh-service-connection"'),
    '首次设置并登记服务':sshSettings('data-testid="ssh-service-setup"'),
    '连接已登记服务':sshSettings('data-testid="ssh-service-reuse"'),
    '检查作业服务':sshSettings('data-testid="ssh-service-check"'),
    '更新作业服务':sshSettings('data-testid="ssh-service-update"'),
  };
  for(const e of owner.get(serviceSettings.id).edges.filter(e=>Object.hasOwn(serviceControls,e.button))) {
    for(const c of e.cases)c.src=serviceControls[e.button];
  }
  serviceSettings.can+='。有活动通道、可取消的接入尝试或待核对的通道时，才显示对应的断开操作。';
  const closeServiceEdge=owner.get(serviceSettings.id).edges.find(edge=>edge.button==='只停止作业服务');
  if(!closeServiceEdge)throw Error('Missing independent SSH service stop transition');
  closeServiceEdge.button='断开作业服务通道';
  for(const condition of closeServiceEdge.cases)Object.assign(condition,{
    when:'原连接的作业服务通道仍活动，当前无交叠操作，用户明确断开此通道。',
    gain:'再次核对原连接与原接入尝试后关闭通道，保留 SSH 登录。成功提示只确认通道断开。',
    src:stopControl,otherSources:[stopGuard],
  });
  add(serviceSettings.id,'ops.chooser.servicePending','取消作业服务接入','action',
    '原连接的作业服务仍在接入，接入尝试标识可核对。',
    '再次核对同一尝试并取消接入，保留 SSH 登录。若接入期间状态改变，返回设置等待核对。',stopControl,[stopGuard]);
  add(serviceSettings.id,'ops.chooser.servicePending','核对并关闭服务通道','action',
    '原连接的作业服务结果不确定，或失败后仍有活动通道证据。',
    '只核对和关闭原接入通道；回执丢失继续显示待核对，不自动重试。',stopControl,[stopGuard]);
  const discoveryFailure='ops.chooser.serviceDiscoveryFailed';
  const startupFailure='ops.chooser.serviceStartupFailed',startupNotice=sshSettings("t('作业服务启动失败。')");
  addVariant(serviceSettings.id,startupFailure,'作业服务启动失败',
    '原 SSH 登录保留，已确认启动失败，显示返回的失败原因。',
    '核对失败阶段；没有活动服务通道时可以明确重试。',startupNotice);
  add('ops.chooser.servicePending',startupFailure,'收到启动失败回执','auto',
    '原尝试返回启动失败，而非结果待核对。',
    '显示启动失败及可用原因，保留原 SSH 登录。',startupNotice);
  add('ops.chooser.serviceReading',startupFailure,'读到启动失败','auto',
    '刷新原连接时读到了已确认的失败。',
    '恢复同一条失败提示，不发送启动请求。',startupNotice);
  addVariant(serviceSettings.id,discoveryFailure,'未启动作业服务',
    '工作区发现失败且作业服务通道未启动；SSH 已认证，原服务身份仍待核对。',
    '在原登录只读核对工作区与作业服务。此时不显示断开或停止操作。',stopGuard);
  add('ops.chooser.serviceReading',discoveryFailure,'读取返回','auto',
    '原登录的服务状态读取到发现失败，且没有活动服务通道。',
    '保留失败原因和原登录，提供只读核对；没有可关闭的服务。',stopGuard,[recoveryEntry]);
  add(discoveryFailure,'term.workspace.previewing','核对原工作区与作业服务','nav',
    '登录已认证且存在未启动的服务发现失败，用户选择核对原工作区。',
    '直接对原连接、档案和版本读取工作区，不结束连接或登记服务。',recoveryEntry,[discoveryRead]);
  const index='app.runs',checking='app.runs.sourceChecking',offline='app.runs.sourceUnavailable',
    stale='app.runs.sourceStale',changed='app.runs.sourceChanged',newer='app.runs.workerNewer';
  addVariant(index,checking,'正在同步所选服务','作业服务选择仍指向所选连接。首次读显示加载状态。已有同一来源的列表可以保留。','等待原核验回执，或明确选择不同服务。',readIndex);
  addVariant(index,offline,'所选作业服务暂不可用','仍显示原服务名及同来源上次读到的记录和时间；操作提示使用已知的连接或服务状态。','若提示核对配置，在原 SSH 连接核对作业服务，再同步记录。',jobs('const enabled=worker'));
  addVariant(index,stale,'服务已核对，列表读取异常','保留同来源的上次列表并标出读取失败。','同步列表，或通过原来源核验打开一条记录。',jobs('const staleLabel='));
  addVariant(index,changed,'原作业来源已变化','返回运行列表，清除原来源的旧详情、列表和观测时间。','核对当前选中的服务，成功读取后才可继续打开记录。',invalidate);
  addVariant(index,newer,'远端服务版本较新','兼容的远端服务继续提供已核验的作业记录；版本提示提供检查本地桌面更新。','查看记录或检查本地桌面更新。更新远端服务的按钮在此状态不显示。',versionCheck);
  drop(index,'同步记录 / 重试读取记录');
  drop(index,'作业服务');
  drop(index,'服务读取/自动同步返回');
  add(index,index,'同步记录 / 重试读取记录','action','原作业索引已返回，但托管计划的独立刷新失败。','展示已读取的原作业记录，在托管计划区域保留上次结果并提示刷新。',jobs('data-testid="managed-schedules-refresh-warning"'));
  for (const from of [index,offline,stale,changed,newer]) {
    add(from,checking,'同步记录 / 重试读取记录','action','没有重复的同步请求；已选服务即使待核对或暂不可用仍可手动读取。','使用原连接、档案和版本核对来源；同一连接的已在途请求复用。',jobs('const sync=<Button'),[readIndex]);
    add(from,checking,'作业服务','input','显式选择可用的另一来源或前台来源。','清除旧详情；发起对新选来源的核对，阻止上一次的读取回写。',jobs('serviceSelection.onSelect(event.target.value)'),[changeSource]);
  }
  add(checking,index,'原服务返回记录','auto','确认原连接、来源和服务代次，读取结果仍属于当前选择。','更新同一来源的列表及观测时间。',readIndex,[records('read(target,before.sourceId)'),sourceFence]);
  add(checking,offline,'原服务不可用','auto','当前读取尚未核实同一服务。','保留原来源上次的结果；按实际托管状态提示等待、核对原连接或配置。证据不足时给出通用提示，操作编号可回查。',app('function markRecordServiceUnavailable('),[jobs('data-testid="jobs-source-diagnostic"'),records('function recordDiagnosticMessage(')]);
  add(checking,stale,'部分记录读取失败','auto','同一服务可核对，单个列表读取异常。','保留该来源上次读取的列表并标记过期，其他成功列表正常更新。',app('sourceChanged:old[key].loaded'));
  add(checking,changed,'原工作区或来源变化','auto','收到明确不同或缺失的连接身份，或确认的 SSH 工作区已变。','清空旧记录和详情，等待重新核对。',invalidate,[records('function matchesSelectedRecordService'),detailFence]);
  add(checking,checking,'收到了旧请求的回执','auto','原请求之后，选中连接、档案版本或读序号已改变。','忽略旧响应；不以同号作业替换新选来源记录。',app('if(!current()||!result)return;'),[detailFence]);
  add(checking,newer,'兼容的较新服务返回记录','auto','相同来源与服务代次，回执明确记录远端发布版本较新。','正常更新列表，提供检查本地桌面更新。',app("recordService.release?.order==='remote_newer'"));
  const updateRecords=app('function openCurrentServiceUpdate(');
  add(index,'term.ssh.runtimeDiff','更新作业服务…','nav','当前记录由已核对的托管 SSH 服务代次返回，且与随包构建不同，远端没有被判定较新。',
    '在原登录连接打开服务版本详情。查看差异后可明确更新该服务。',updateRecords,[sshPanel('data-testid="ssh-service-version-difference"')]);
  add(index,'ops.chooser.service','更新作业服务…','nav','当前记录由独立 SSH 连接返回，原连接和已保存档案版本仍匹配，且两端构建不同。',
    '在原档案和登录连接的服务设置核对更新。打开该设置保留服务和已有作业。',updateRecords,[source('features/compute/ComputeConnectionChooser.tsx','function openService(')]);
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
  const versionUnconfirmed=sshPanel('data-testid="ssh-service-version-unconfirmed"');
  const readService=sshPanel('async function refreshService(');
  const serviceReview=sshPanel('const reviewServiceSettings=');
  addVariant('term.ssh.hosted','term.ssh.versionUnconfirmed','作业服务实现版本尚未核对',
    '原 SSH 作业服务可用，但没有可用于更新的版本对照。',
    '重读原服务状态，或直接进入本连接的作业服务设置。',versionUnconfirmed);
  add('term.ssh.serviceObserve','term.ssh.versionUnconfirmed','原作业服务状态回执','auto',
    '已验证托管的原连接，服务可用，版本比较仍缺失或未确认。',
    '保留可用服务，显示版本待核对与恢复入口。',readService,[versionUnconfirmed]);
  add('term.ssh.versionUnconfirmed','term.ssh.serviceObserve','重读服务状态','action',
    '原连接保留，当前没有进行中操作。',
    '重读绑定原 SSH 档案版本与主连接的状态，不发送更新。',versionUnconfirmed,[readService]);
  add('term.ssh.versionUnconfirmed','ops.chooser.loading','核对作业服务','nav',
    '版本尚未核对且当前已托管的原连接可以打开设置。',
    '打开原档案和主连接绑定的作业服务设置，等待设置读取。',serviceReview);
  add('term.ssh.issue','term.ssh.serviceObserve','重读服务状态','action',
    '当前原托管通道的服务状态未确认，或已连接但尚未准备就绪。',
    '只读查询原连接的作业服务状态；不会另开登录或开始更新。',sshPanel('data-testid="ssh-service-status-retry"'),[readService]);
  add('term.ssh.issue','ops.chooser.loading','核对作业服务','nav',
    '当前原托管通道尚不可用，或更新返回待核对的安全错误；已认证 SSH 主连接保留。',
    '进入同一 SSH 主连接的作业服务设置，保留原待核对状态。',serviceReview);
  add('term.ssh.issue','term.ssh.desktopCheck','检查本地桌面更新','action',
    '原服务更新回执表明远端协议需要新版桌面，或远端发布版本较新。',
    '只查询本地桌面发布状态，原 SSH 作业服务与记录保留。',sshPanel('data-testid="ssh-check-desktop-update"'));
  const pinnedMissing=sshSettings('data-testid="ssh-service-original-unavailable"');
  addVariant('ops.chooser.service','ops.chooser.serviceOriginalUnavailable','找不到指定的原 SSH 连接',
    '指定 SSH 主连接已不在该档案版本的可用登录列表，设置不代选其它连接。',
    '刷新原连接列表，或人工选择已登录连接。',pinnedMissing);
  add('ops.chooser.serviceReading','ops.chooser.serviceOriginalUnavailable','读取返回','auto',
    '从指定入口打开作业服务设置，但精确 SSH 主连接不在该档案的当前登录列表。',
    '提示核对原终端，保留其它已登录连接供用户明确选择，不开始维护。',sshSettings('const preferred=preferredConnection.current'),[pinnedMissing]);
  add('ops.chooser.serviceReading','ops.chooser.service','读取返回','auto',
    '原流程仅保存匹配档案版本，没有已核对的 SSH 主连接。',
    '保留连接选择为空，即使当前有唯一候选连接也等待用户明确选择。',sshSettings('const initialPreference='));
  add('ops.chooser.serviceOriginalUnavailable','ops.chooser.serviceReading','刷新作业服务设置','action',
    '原连接暂不可选，用户明确刷新。',
    '重读档案与原主连接，原连接恢复前保持无选择。',sshSettings("aria-label={t('刷新作业服务设置')}"));
  add('ops.chooser.serviceOriginalUnavailable','ops.chooser.serviceReading','选择已登录的连接','input',
    '用户在同档案版本中明确选择一条现有连接。',
    '读取所选连接的服务状态，不自动提交维护操作。',sshSettings('async function selectConnection('));
  const settingsReadFailure=sshSettings("setNotice(manual?operationErrorMessage('compute.ssh-service-refresh'");
  const settingsSelection=sshSettings('async function selectConnection(');
  const settingsActionFailure=sshSettings('setNotice(resultFailed?operationErrorMessage(operation');
  const settingsActionException=sshSettings("setNotice(operationErrorMessage(settled?'compute.ssh-service-refresh'");
  Object.assign(variant('ops.chooser.service'),{src:sshSettings('data-testid="ssh-service-settings"')});
  Object.assign(variant('ops.chooser.serviceReading'),{src:sshSettings('async function refresh(')});
  Object.assign(variant('ops.chooser.servicePending'),{src:sshSettings('async function operate(')});
  add('ops.chooser.serviceReading','ops.chooser.service','读取作业服务设置失败','auto',
    '明确刷新、选中已有登录，或服务操作完成后再次读取时，没有获得原连接的完整设置回执。',
    '显示原有检查提示和可查询的操作编号。可以刷新同一连接的作业服务设置。',settingsReadFailure,[settingsSelection,settingsActionException]);
  add('ops.chooser.service','ops.chooser.service','作业服务状态回执','auto',
    '后台读取或明确刷新返回错连接、不支持的状态格式或较旧的服务修订。',
    '保留最近已核对的原服务状态。明确刷新失败时保留原操作编号。',sshSettings('function acceptServiceObservation('),[settingsReadFailure]);
  for(const edge of owner.get('ops.chooser.servicePending').edges.filter(edge=>edge.button==='服务操作待核对')){
    for(const c of edge.cases)c.otherSources=[...(c.otherSources||[]),settingsActionFailure,settingsActionException];
  }
  const workspaceFailure=workspace('setFailure({stage,input,message:stage===');
  for(const id of ['term.workspace.previewing','term.workspace.confirming','term.workspace.publishing']){
    for(const edge of owner.get(id).edges.filter(edge=>['目录预览失败','确认失败或结果待核对','确认失败，原目录仍可复查','发布失败，目录已确认','发布前置状态待核对'].includes(edge.button))){
      for(const c of edge.cases)c.otherSources=[...(c.otherSources||[]),workspaceFailure];
    }
  }

  const settings = marker => source('features/settings/SettingsPage.tsx',marker);
  const save = settings('async function save()'), settingsState = owner.get('app.settings');
  drop('app.settings','本地 WSL');
  const connectionSettings={see:'计算资源管理、会话终端空闲时长和可展开的已有集群设置。',can:'管理计算资源、编辑终端空闲时长，或在高级设置进入 SSH 手动配置。',src:settings('data-testid="settings-connect-resources"')};
  Object.assign(variant('app.settings.connections'),connectionSettings);
  const advancedSsh=settings("summary={t('已有集群与高级设置')}");
  const advancedSettings='app.settings.connections.advanced';
  addVariant('app.settings',advancedSettings,'已有集群与高级设置','计算连接分类内显示已有集群配置入口。','打开 SSH 手动配置，或收起，继续编辑终端空闲时长。',advancedSsh);
  add('app.settings.connections',advancedSettings,'已有集群与高级设置','nav','计算连接分类可见，摘要尚未展开。','展开已有集群设置入口，不连接作业服务。',advancedSsh);
  add(advancedSettings,'app.settings.connections','已有集群与高级设置','close','当前区块已展开。','收起已有集群设置；保留其他设置草稿。',advancedSsh);
  for (const e of settingsState.edges) for (const c of e.cases) {
    if(e.kind==='nav'&&c.toVariant==='app.settings.connections')c.gain=connectionSettings.see;
    if(e.button==='管理计算资源')Object.assign(c,{src:connectionSettings.src,when:'计算连接分类可见且没有保存操作在途。'});
    if(e.button==='SSH 手动配置')Object.assign(c,{fromVariant:advancedSettings,src:settings('data-testid="settings-connect-ssh"'),when:'计算连接分类的「已有集群与高级设置」已展开，且没有设置保存操作在途。'});
  }
  const sections = settingsState.variants.filter(v => v.id !== 'app.settings').map(v => v.id);
  const errors = [
    ['idle','终端空闲时长需要更正','connections','审批工作区检查通过，终端空闲时长超出范围。','切到计算连接，聚焦终端空闲时长并显示有效范围。',settings('id="settings-terminal-idle" testId=')],
    ['approval','审批工作区需要选择','agent','完全权限缺少 SSH 工作区。','切到 Agent 设置，聚焦所需工作区选择框。',source('features/settings/DeveloperComputeOptions.tsx','data-testid="developer-compute-workspace"')]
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
  const developer='app.settings.developer',confirmReset='app.settings.resetConfirm',resetting='app.settings.resetting',resetFailed='app.settings.resetFailed';
  const developerTab=settings("'settings-developer'"),resetButton=settings('data-testid="reset-interface-preferences"');
  const confirmButton=settings('data-testid="confirm-reset-interface-preferences"'),cancelButton=settings('data-testid="cancel-reset-interface-preferences"');
  const failure=settings('data-testid="reset-preferences-feedback"');
  const originalSections=settingsState.variants.map(v=>v.id);
  addVariant('app.settings',developer,'开发者选项','显示重置界面偏好和新手引导的操作。','在本工作区查看重置范围。',developerTab);
  addVariant('app.settings',confirmReset,'确认重置当前工作区','设置页列出将恢复的界面偏好与将保留的账号、连接和作业。','确认重置或取消。',confirmButton);
  addVariant('app.settings',resetting,'正在重置偏好和引导','当前工作区正在保存默认界面偏好和欢迎页进度。','等待本次保存结果。',confirmButton);
  addVariant('app.settings',resetFailed,'未收到重置成功回执','设置页显示失败原因和操作编号。','核对错误后重试，或留在设置中。',failure);
  for(const from of [...originalSections,confirmReset,resetFailed])add(from,developer,'开发者选项','nav','工作台设置已打开，当前没有在途重置请求。','查看重置界面偏好和新手引导的入口。',developerTab);
  for(const from of [developer,confirmReset,resetFailed]){
    for(const e of navigation){
      const to=e.cases.find(c=>c.fromVariant==='app.settings').toVariant;
      if(to.startsWith('app.settings.'))add(from,to,e.button,'nav','当前没有在途重置，用户选择其他设置分类。','显示所选分类，收起重置确认。',developerTab);
    }
  }
  for(const c of saveEdge.cases.filter(c=>c.fromVariant==='app.settings.appearance')){
    add(developer,c.toVariant==='app.settings.appearance'?developer:c.toVariant,'保存设置','action','工作台另有未保存的常规设置。'+c.when,c.gain,save);
  }
  add(developer,'app.return','取消 / 关闭','close','工作台设置可关闭。','关闭当前设置面板。',settings('onClick={onClose}'));
  add(developer,confirmReset,'重置界面偏好和新手引导','action','用户在当前工作区的开发者选项中选择重置。',
    '设置页先显示范围和确认按钮，仍可取消。',resetButton);
  for(const from of [confirmReset,resetFailed]){
    add(from,developer,'取消','close','当前没有在途请求。','收起确认，保留设置草稿。',cancelButton);
    add(from,resetting,'确认重置','action','用户确认所列范围，当前没有在途重置请求。','提交当前工作区的偏好与引导重置。',confirmButton);
  }
  add(resetting,resetFailed,'重置失败','auto','保存失败或未收到成功回执。','原设置页显示可复制的报错编号，可再次确认重置。',failure);
  add(resetting,'setup.welcome','重置成功','auto','已收到保存成功回执。','当前窗口关闭设置，放弃设置草稿，应用默认界面偏好并打开欢迎页。原有账号、连接、授权和作业保留。',source('app/App.tsx','function acceptPreferenceReset('),[guide("page==='welcome'&&"),anchor('desktop/platform/setup-guide.mjs','resetPreferences(request,')]);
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
  const clusterRun = marker => source('features/cluster/ClusterRunPage.tsx', marker);
  const clusterDetails=owner.get('ops.clusterRun');
  const validationView='计算节点检查与科学验证按回执分别显示，有限差分有明确结果时单独显示。旧回执只有节点检查成败时，科学验证显示未记录。旧预检中单列的科学状态保留为历史原文。独立科学回执须对应当前作业、引擎、检查范围和检查项。节点检查的失败原因仍可读。';
  const clusterSummary='显示原作业状态、队列目标快照、参数、脚本、验证和日志；读取与写入权限分别核对。已匹配唯一会话时，可从标题区返回原会话。'+validationView;
  const clusterActions='可核对原作业和日志；可写的独立未提交草稿可直接编辑。已有未保存修改时先保存新修订或放弃，再显式确认提交；只读状态不写入。';
  const clusterControl=clusterRun('data-testid="cluster-review"');
  const clusterReview={see:clusterSummary,can:clusterActions,src:clusterControl};
  Object.assign(variant('ops.clusterRun'),clusterReview);
  Object.assign(clusterDetails,clusterReview);
  variant('ops.clusterRun.loading').src=clusterRun("label={t('读取任务中…')}");
  const clusterEditor='ops.clusterRun.editor',clusterPending='ops.clusterRun.pending';
  const pendingView={src:clusterRun('label={operationLabel?.text'),see:'原作业正保存修订、提交或取消；显示本次操作状态。',can:'等待同源回执。更换来源或范围后，旧回执不能更新当前界面。'};
  Object.assign(variant(clusterPending),pendingView);
  if(owner.get(clusterPending).id===clusterPending)Object.assign(owner.get(clusterPending),pendingView);
  const editableGuard=clusterRun('function editableNow('),stageField=clusterRun('function stage(change:');
  const reviseAuthority=source('features/cluster/cluster-run-review.ts','const canReviseIndependent=');
  const saveRevision=clusterRun("t('保存修订并预览脚本')"),discardRevision=clusterRun("t('放弃未保存修订')");
  const saveReadback=clusterRun('const checked=await readClusterRun(reply.id');
  const switchRevision=clusterRun('setRevision({origin,id:next.id})');
  const draftDescription={label:'集群作业有未保存修订',see:'直接修改独立作业的运行参数，或在原生控件暂存一个操作数；现有提交脚本仍是原脚本。未保存时提交不可用。',
    can:'继续编辑允许的字段、放弃未保存修订，或保存新修订并预览新脚本。原生操作数必须先暂存或清除输入缓冲。',src:saveRevision};
  Object.assign(variant(clusterEditor),draftDescription);
  Object.assign(owner.get(clusterEditor),draftDescription);
  drop('ops.clusterRun','修改参数并创建新快照');
  drop(clusterEditor,'编辑运行参数 JSON');
  drop(clusterEditor,'取消勾选修改参数并创建新快照');
  const canEdit='原独立草稿尚未提交且未被替换，页面可见，原服务已匹配且可写；没有确认框、在途操作或未确认的提交。';
  const stageOnly='暂存更改，不修改原快照；有字段修改或操作数缓冲时禁止提交。冻结流程、已安装来源绑定、托管子作业和只读记录不能修订。';
  const operandSave=anchor('frontend/ui/ScientificParameterEditor.tsx','data-testid="native-operand-save"');
  for(const from of ['ops.clusterRun',clusterEditor]){
    add(from,clusterEditor,'编辑作业名称','input',canEdit+' 未锁定在模块操作数编辑中。',stageOnly,
      clusterRun("aria-label={t('作业名称')}"),[stageField,editableGuard,reviseAuthority]);
    add(from,clusterEditor,'编辑科学参数 / 时长与资源 / 文件路径','input',canEdit+' 字段可写，且未锁定在模块操作数编辑中。',
      stageOnly+' 快照固定的队列与账号不能改；已有原生操作数修订时不能同时改文件路径。',stageField,
      [editableGuard,clusterRun('const editableResource=')]);
    add(from,clusterEditor,'输入原生操作数','input',canEdit+' 该操作数与已核对的可写原输入绑定，未暂存另一操作数。',
      '只保留输入缓冲，尚未暂存到修订；有缓冲时不能保存修订或提交。',clusterRun('buffered.current='),[operandSave]);
    add(from,clusterEditor,'保存此操作数','action',canEdit+' 有有效的输入缓冲，原快照、适配器与操作数均已核对。',
      '只把一处操作数暂存到本次修订；保存修订或放弃后才能修改另一项。',operandSave,
      [clusterRun('async function stageOperand('),clusterRun('onClick={()=>void stageModuleConfig()}')]);
    add(from,from,'读取原输入','action','该条输入有原快照，原服务可读取，且本条未在读取。',
      '展示原文件身份；只有核对成功的文本可展开查看完整原文。只读查看不会修改快照。',
      clusterRun('onClick={()=>void loadSnapshot(asset)}'),[clusterRun('async function loadSnapshot(')]);
  }
  add(clusterEditor,'ops.clusterRun','放弃未保存修订','close','当前有修改或操作数缓冲，原编辑范围仍有效。',
    '清除本页未保存的值与操作数缓冲，保留原快照及脚本，不发送修订或提交。',discardRevision);
  drop(clusterEditor,'保存修订并预览脚本');
  add(clusterEditor,clusterPending,'保存修订并预览脚本','action',
    '草稿有当前实际修改；原身份、修订与可写权限仍匹配，且没有未暂存的操作数缓冲。原生修改还需原服务支持。',
    '仅向原服务保存新修订，再回读并核对新作业和输入；不提交。',saveRevision,[editableGuard,saveReadback]);
  drop(clusterPending,'修订产生新快照');
  add(clusterPending,'ops.clusterRun','修订产生新快照','auto',
    '原服务返回匹配的独立新修订；回读证实新身份及参数，原生修改也核对新输入的字节和来源。原界面与可写权限仍有效。',
    '打开未提交的新修订及其脚本。原作业保留；是否提交由另外的明确操作决定。',
    saveReadback,[switchRevision,clusterRun('data-testid="cluster-native-readback"')]);
  add(clusterPending,'ops.clusterRun','修订不再属于当前编辑范围','auto','请求在途时换了来源、授权、原作业版本或页面，回执已不属于当前编辑。',
    '不接纳迟到回执或自动打开新作业；不把未核对的修订显示为已保存。',clusterRun("if(!live())throw Error('cluster_source_changed')"),[switchRevision]);
  const reviseFailure=clusterRun('else reportActionError(error,edgeId)');
  add(clusterPending,clusterEditor,'修订未核对','auto','修订请求或读取失败，或新身份、参数或输入不匹配；原编辑范围仍有效，且并非明确不支持该原生修改。',
    '保留原记录和当前草稿，显示修订报错编号或原连接提示；不声称新修订已保存，也不自动重发。',
    reviseFailure,[clusterRun("status:'readback_mismatch'")]);
  const unsupportedRevision=clusterRun("if(revising&&String(error).includes('cluster_native_revision_unsupported'))");
  for(const [to,when] of [[clusterEditor,'仍有其他未保存字段。'],['ops.clusterRun','不再有改动或缓冲。']])
    add(clusterPending,to,'原生修订不受支持','auto','原服务明确拒绝该原生修改能力，仍处在相同编辑范围。'+when,
      '说明能力不匹配，清除本次原生操作数及其暂存镜像，不降级为普通字段写入。',unsupportedRevision);
  const validationReceipt=clusterRun("t('科学验证')");
  for(const edge of clusterDetails.edges.filter(edge=>['原记录读取成功','状态和日志读取'].includes(edge.button))){
    for(const entry of edge.cases.filter(entry=>entry.toVariant==='ops.clusterRun')){
      entry.gain=entry.gain.replace(/[。\s]+$/u,'')+'。按原作业回执更新计算节点检查、科学验证和已记录的有限差分状态。';
      entry.otherSources=[...entry.otherSources??[],validationReceipt];
    }
  }
  const unconfirmed='ops.clusterRun.submissionUnconfirmed';
  const unconfirmedNotice=clusterRun('data-testid="cluster-submission-unconfirmed"');
  const submissionGuard=clusterRun('const canContinue=()=>current()');
  const acceptsReceipt=clusterRun('const attempt=unconfirmedSubmissions.get(forScope)');
  const inspectStatus=clusterRun('const verifyJobAndLogs=');
  const rejectedBeforeSend=clusterRun('if(attempt&&executionNotStarted(error))');
  addVariant('ops.clusterRun',unconfirmed,'原集群作业提交尚未确认',
    '保留原详情和日志；原提交的回执未确认，即使最近保留记录仍显示 draft 或 ready，提交按钮也不可用。',
    '用原来源核对作业与日志；没有 Job ID 时显示编号尚未确认。',unconfirmedNotice);
  add('ops.clusterRun.pending',unconfirmed,'提交回执不确定','auto',
    '已向原服务请求提交，回执中断、不可用或不属于当前作业，且未得到明确未发出的回执。',
    '保留原作业；停用原作业的再次提交，继续原状态观察并允许显式核对。',unconfirmedNotice,[rejectedBeforeSend]);
  add('ops.clusterRun.pending','ops.clusterRun','确认本次提交未发出','auto',
    '原服务明确返回提交在派发前被拒绝。',
    '保留原草稿和错误或认证入口，用户处理原条件后可重新审阅并显式确认。',rejectedBeforeSend);
  add(unconfirmed,unconfirmed,'仍只观察到待提交记录','auto',
    '后台再次读取或列表回退仍显示 draft 或 ready，未见提交凭据。',
    '保留提交尚未确认提示和提交按钮停用；后台状态更新不替代显式核对。',acceptsReceipt);
  add(unconfirmed,'ops.clusterRun','观察到原作业的提交证据','auto',
    '原作业新观测返回提交尝试、作业编号、已提交状态或终态。',
    '更新原作业状态，按原作业继续监控。已尝试的作业不可再次提交。',acceptsReceipt);
  add(unconfirmed,'ops.clusterRun.inspect','核对作业与日志','action',
    '原来源已连接，未在执行其他读取或写入。',
    '在原服务核对同一作业 ID；有编号时按原作业读取日志。',inspectStatus);
  add('ops.clusterRun.inspect','ops.clusterRun','核实原草稿仍未提交','auto',
    '显式核对原作业的实际状态（不是后台列表观察），同源同作业返回 draft 或 ready，且没有提交尝试或编号。',
    '解除本次未知回执的停用，保持原输入；如仍允许提交，须再次作出人工确认，不自动重提。',acceptsReceipt,[inspectStatus]);
  add('ops.clusterRun.inspect',unconfirmed,'无法核实原作业提交','auto',
    '存在未确认提交；原状态读取失败或回执无法确认作业状态。',
    '保留先前的详情及提交停用，允许在原来源再次核对。',unconfirmedNotice);
  for(const entry of owner.get('ops.clusterRun').edges.find(e=>e.button==='审阅完成，提交到集群').cases){
    Object.assign(entry,{src:clusterRun("t('审阅完成，提交到集群')"),otherSources:[submissionGuard],
      when:'原作业仍为 draft 或 ready、未被替换，不由冻结整图或托管父作业管理；原来源可写，无未确认提交、提交凭据、草稿修改或操作数缓冲。'});
  }
  for(const entry of owner.get('ops.clusterRun.submitConfirm').edges.find(e=>e.button==='提交作业').cases){
    Object.assign(entry,{src:clusterRun("testId:'confirm-cluster-run-submit'"),otherSources:[submissionGuard],
      when:'在对话框选择「提交作业」；之后再次核对同源、页面可见、可写、版本不变、无草稿和输入缓冲，且没有未确认提交。'});
  }
  for(const edge of owner.get(clusterPending).edges.filter(e=>e.button==='错误或不匹配')){
    for(const entry of edge.cases)Object.assign(entry,{src:reviseFailure,when:'取消时收到失败或不匹配的回执；或本次提交尚未发出，同源前置核对失败。',
      gain:'保留当前原记录并报告失败；不会切换服务或自动重发。'});
  }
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
    ['frontend/features/compute/ResourceWorkspaceReview.tsx:66',workspace('data-testid="resource-workspace-resolved"')],
    ['frontend/features/compute/ResourceWorkspaceReview.tsx:58',workspace("operation.stage='handoff';setPending(operation.stage)")],
    ['frontend/features/compute/ComputeConnectionChooser.tsx:48',connections('async function load(explicit=false,afterSave=false)')],
    ['frontend/app/App.tsx:594',source('app/App.tsx',"operationFailed('environment.save-json',error)")],
    ['frontend/app/App.tsx:933',source('app/App.tsx',"connectionMode:options?.plain?'plain':'managed'")],
    ['frontend/features/cluster/ClusterRunPage.tsx:198',source('features/cluster/ClusterRunPage.tsx',"await perform(submitting?'run.cluster-submit'")],
    ['frontend/features/cluster/ClusterResults.tsx:24',collect],
    ['frontend/features/cluster/ClusterResults.tsx:31',results('onClick={()=>open(f)}')],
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
      if (old==='frontend/app/App.tsx:1480'&&edge.button!=='终端') item.src=source('app/App.tsx','data-testid="toggle-bottom-panel"');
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
  // Previously exposed compute projects no longer select the scope of new work.
  const retired=new Set(['app.projects','app.projNew','app.projEdit','ops.resources.project','app.settings.permissions','ops.cluster.grantPending','ops.cluster.queuePolicy','ops.cluster.queuePaid','ops.cluster.queueApprove']);
  graph.states=graph.states.filter(state=>!retired.has(state.id));
  for(const state of graph.states){
    state.variants=state.variants.filter(v=>!retired.has(v.id));
    for(const e of state.edges)e.cases=e.cases.filter(c=>!retired.has(c.fromVariant)&&!retired.has(c.toVariant));
    state.edges=state.edges.filter(e=>e.cases.length&&!retired.has(e.to)&&!['设置项目授权','核对原流程的项目授权','创建检查项目'].includes(e.button));
  }
  for(const [id,see,can] of [
    ['ops.cluster.queues','登记的队列、环境、启用状态、实际资源上限及可选的站点时限。','编辑队列登记，选择环境和引擎，起草队列测试。'],
    ['work.deploy','会话的计算资源、目录、输入来源、时限、GPU、队列和复核建议。','编辑部署、准备输入快照、运行或恢复原连接。'],
    ['work.editor',variant('work.editor').see,'打开和编辑输入，写入当前工作区或另存到 Windows。'],
    ['work.asset_search',variant('work.asset_search').see,'搜索实际结构，导入当前会话的工作区。']
  ]){Object.assign(variant(id),{see,can});Object.assign(owner.get(id),{see,can});}
  for(const state of graph.states)for(const edge of state.edges)for(const c of edge.cases){
    if(c.fromVariant==='ops.cluster.saving'&&edge.button==='保存完成')c.gain='读取新版本并刷新当前分区。';
    if(c.fromVariant==='ops.cluster.queueTarget'&&edge.button==='队列／使用类型／启用')c.gain='修改已登记队列目标的草稿。';
  }
  const jobFilters=source('features/runs/JobsPage.tsx','className="jobs-filters"');
  rename('app.runs','搜索任务 / 位置 / 状态 / 时间 / 项目','搜索任务 / 位置 / 状态 / 时间',jobFilters);
  for(const edge of owner.get('app.runs').edges.filter(e=>e.button==='搜索任务 / 位置 / 状态 / 时间')){
    for(const c of edge.cases)Object.assign(c,{when:'运行记录页面已打开。',gain:'按文本、计算位置、状态及创建时间筛选已读取的作业记录。',src:jobFilters});
  }
  for(const from of ['work.assets','work.editor']){
    add(from,from,'使用会话工作区','action','当前会话已连接作业服务，需要准备文件工作区。','读取或创建本会话用于资料与文件的工作区。',source('app/App.tsx','async function openFileWorkspace()'));
    add(from,'chat.composer.draft','打开会话','nav','尚无当前会话。','打开普通对话输入框。',source('app/App.tsx','data-testid="use-conversation-workspace"'));
  }
  for(const edge of owner.get('ops.cluster.skill').edges.filter(edge=>edge.button==='查看注册的 SKILL.md')){
    for(const c of edge.cases)Object.assign(c,{when:'已选定集群档案和原版本，有当前会话或原绑定。',gain:'读取该版本的真实提交指南。切换会话或档案后丢弃迟到回执。',src:source('features/cluster/ClusterPage.tsx','async function readClusterSkill()')});
  }
  add('work.roadmap_node','app.rt.custom','登记临时后处理工具','nav','当前会话的流程步骤可使用后处理脚本，已选择集群及其作业服务。','打开原集群的临时工具配置，读取本会话可用的环境和队列。',source('app/App.tsx','function openMissingResourceTool('));
  add('app.rt.receipt','work.roadmap_node','将已测试工具关联到此步骤','action','原会话已收到当前集群对应工具的激活及测试通过回执。','核对原流程步骤的草稿快照、集群和服务，关联已测试的工具。',source('app/App.tsx','async function bindTemporaryTool('));
  const clusterFiles=source('features/cluster/ClusterFiles.tsx',"'conversation.clusterFiles.browse'");
  for(const id of ['ops.cluster.files','ops.cluster.filesPreview']){
    for(const edge of owner.get(id).edges.filter(edge=>edge.button==='浏览 / 预览'||edge.button==='上一级目录'||edge.button==='下载文件')){
      for(const c of edge.cases)Object.assign(c,{when:'当前会话、已保存的原集群档案版本和目录范围已核对；下载使用实际预览的文件摘要。',src:edge.button==='下载文件'?source('features/cluster/ClusterFiles.tsx',"'conversation.clusterFiles.download'"):clusterFiles});
    }
  }
  add('ops.cluster.queues','ops.cluster.queues','编辑站点时限规则','input','正在编辑已登记的队列目标。','记录站点是否要求时限和可选的默认秒数、最长时限。站点规定未知可留空。改变草稿不提交作业。',source('features/cluster/ClusterQueueSettings.tsx','queue-requires-walltime-'));
  const queueTest=source('features/cluster/ClusterQueueSettings.tsx','function boundedTest(');
  for(const state of graph.states){
    for(const edge of state.edges){
      for(const c of edge.cases){
        if(edge.button==='新建队列测试任务')Object.assign(c,{when:'已保存原队列目标并选定引擎，当前无在途操作。',gain:'在原会话填入受限测试的草稿，由用户发送。',src:queueTest});
        if(edge.button==='让 Agent 准备集群任务')Object.assign(c,{when:'有选定的实际集群配置。',gain:'在普通会话中准备集群任务的输入与脚本。',src:source('features/cluster/ClusterPage.tsx',"'让 Agent 准备集群任务'")});
      }
    }
  }
  add('work.deploy','work.deploy','填写本次付费说明（可选）','input','已明确选择本次付费队列。','根据当前会话的付费声明和已知计价信息估算费用，未另设时限时按站点规定提交。',source('features/workflows/DeploymentPanel.tsx',"'本次付费说明（可选）'"));
  for(const route of ['fresh','custom','existing']){
    add('app.rt.'+route,'app.rt.'+route,'填写本次付费说明（可选）','input','已明确选择资源工具测试的付费队列。','可补充本次费用说明。测试使用所选队列的计价信息与本次会话的授权。',tool('data-testid="resource-tool-paid-conditions"'));
  }
  const list=tool("const result=await request('tools.resource.list'");
  for(const id of ['app.resourceTool','app.rt.fresh','app.rt.existing','app.rt.custom']){
    Object.assign(variant(id),{see:'已安装工具列出名称、版本及最小测试的环境和队列。选中该集群的会话可调用工具，并用自己的输入运行；私有配置仍在原会话查看。',src:list});
  }
  add('app.pkgTarget','chat.composer.draft','打开会话','nav','尚无会话，工具包准备配置。','打开普通对话，可建立本次配置的会话。',source('features/tools/ToolPackagesPanel.tsx',"'打开会话'"));
  const pkgTarget=owner.get('app.pkgTarget');
  Object.assign(pkgTarget,{see:'当前会话和所选版本化环境的配置目标。',can:'选择计算环境并生成配置计划。',src:source('features/tools/ToolPackagesPanel.tsx','data-testid="tool-configuration-target"')});
  Object.assign(variant('app.pkgTarget'),{see:pkgTarget.see,can:pkgTarget.can,src:pkgTarget.src});
  for(const e of pkgTarget.edges.filter(e=>e.button==='生成配置计划'))for(const c of e.cases)Object.assign(c,{when:'当前会话存在且已选择登记的计算环境。',src:pkgTarget.src});
  for(const e of owner.get('app.rt.manual').edges.filter(e=>e.button==='核对配置与最小测试'))for(const c of e.cases)Object.assign(c,{when:'当前会话已选定计算环境与测试队列，配置字段完整。',src:tool('data-testid="resource-tool-plan"')});

}

// Remove the retired *local compute* UI after composing all baseline revisions.
// WSL/Linux SSH clients and read-only views of historical records are not part
// of this removal. Use IDs, not a keyword test of all WSL labels or receipts.
export function pruneRetiredLocalCompute(graph) {
  const retired=id=>/^ops\.wsl(?:\.|$)/.test(id)||id==='ops.chooser.wslEditor'||id==='app.settings.error.port';
  graph.states=graph.states.filter(state=>!retired(state.id));
  graph.starts=graph.starts.filter(id=>!retired(id));
  for (const state of graph.states) {
    state.variants=state.variants.filter(variant=>!retired(variant.id));
    state.edges=state.edges.filter(edge=>!retired(edge.to)).flatMap(edge=>{
      edge.cases=edge.cases.filter(c=>!retired(c.fromVariant)&&!retired(c.toVariant));
      return edge.cases.length?[edge]:[];
    });
  }
  for (const id of Object.keys(graph.variantToState)) if(retired(id)||retired(graph.variantToState[id])) delete graph.variantToState[id];
  // This former dual-purpose action still reads an available original record.
  // Drop the local reconnect branch, not the retained record sync.
  const run=graph.states.find(state=>state.id==='work.run');
  for (const edge of run.edges.filter(e=>e.button==='同步记录 / 连接 WSL')) {
    edge.button='同步记录';
    for (const c of edge.cases) Object.assign(c,{src:source('app/App.tsx','data-testid="run-record-unavailable"'),
      when:'该记录尚待核对，且有选定的记录服务或当前已连接的原作业服务。',
      gain:'重新读取记录并核对能否查看原作业；不启动本地服务、不提交或改绑作业。'});
  }
  const queue=graph.states.find(state=>state.id==='app.tool.detail').variants.find(variant=>variant.id==='app.tool.queue');
  Object.assign(queue,{see:'队列与任务监视工具仍提供「运行记录」入口；工具目录的旧本机队列说明不代表可以连接本地 WSL。',
    can:'打开现有作业记录或固定此工具入口；不启动本地 WSL 作业服务。',src:source('features/workflows/workflow-catalog.mjs',"id:'queue'")});
}
