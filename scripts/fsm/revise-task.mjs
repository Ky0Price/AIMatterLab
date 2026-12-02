// Reconcile the dated inventory with the controls in this source checkout.
export function reviseTask(graph) {
  const files = {
    agent: 'frontend/features/conversations/Agent.tsx',
    history: 'frontend/features/conversations/ConversationHistory.tsx',
    directory: 'frontend/features/conversations/ConversationTurnDirectory.tsx',
    outline: 'frontend/features/conversations/ConversationOutline.tsx',
    selection: 'frontend/features/conversations/MessageSelectionMenu.tsx',
    model: 'frontend/features/conversations/ComposerModelMenu.tsx',
    approval: 'frontend/features/conversations/ComposerApproval.tsx',
    jobs: 'frontend/features/runs/JobsPage.tsx',
    run: 'frontend/features/runs/RunDetail.tsx',
    task: 'frontend/features/workflows/AgentTaskPage.tsx',
    deploy: 'frontend/features/workflows/DeploymentPanel.tsx',
    mp: 'frontend/features/assets/MaterialsProject.tsx',
  };
  const src = (file, line) => files[file] + ':' + line;
  const obsolete = new Set(['chat.history.bookmarks', 'chat.message.bookmarking',
    'chat.message.branchPreview', 'chat.message.branching', 'chat.options.model']);
  const state = id => graph.states.find(item => item.variants.some(variant => variant.id === id));
  function dropCases(test) {
    for (const owner of graph.states) {
      for (const edge of owner.edges) edge.cases = edge.cases.filter(c => !test(c, edge));
      owner.edges = owner.edges.filter(edge => edge.cases.length);
    }
  }
  dropCases((c, e) => obsolete.has(c.fromVariant) || obsolete.has(c.toVariant)
    || (c.fromVariant === 'chat.message.actions' && e.button !== '预览附件')
    || c.fromVariant === 'chat.provider.defaults' || (c.fromVariant === 'work.run_files' && e.button === '曲线')
    || (c.fromVariant === 'app.runs' && e.button === '运行中 / 排队中 / 待核对')
    || (c.fromVariant === 'work.run_file_preview' && e.button === '帧序号 / 结构预览'));
  for (const owner of graph.states) owner.variants = owner.variants.filter(v => !obsolete.has(v.id));
  graph.states = graph.states.filter(owner => owner.variants.length);
  for (const id of obsolete) delete graph.variantToState[id];
  let order = Math.max(...graph.states.flatMap(owner => owner.variants.map(v => v.order))) + 1;
  function variant(ownerId, id, label, see, can, source) {
    let owner = state(ownerId);
    const details = {id,label,see,can,src:source};
    if (!owner) {
      owner = {...details, mergeReason:'', variants:[], edges:[]};
      graph.states.push(owner);
    }
    if (!owner.variants.some(v => v.id === id)) owner.variants.push({...details,order:order++});
    graph.variantToState[id] = owner.id;
  }
  function revise(id, details) {
    const owner = state(id);
    Object.assign(owner.variants.find(v => v.id === id), details);
    if (owner.id === id) Object.assign(owner, details);
  }
  function link(from, to, kind, button, when, gain, source) {
    const owner = state(from), target = state(to).id;
    let edge = owner.edges.find(e => e.to === target && e.kind === kind && e.button === button);
    if (!edge) {edge = {to:target,kind,button,cases:[]};owner.edges.push(edge);}
    if (edge.cases.some(c => c.fromVariant === from && c.toVariant === to && c.when === when)) return;
    edge.cases.push({fromVariant:from,toVariant:to,when,gain,src:source,order:owner.edges.indexOf(edge)});
  }
  function rename(owner, oldLabel, button, source) {
    for (const edge of state(owner).edges.filter(e => e.button === oldLabel)) {
      edge.button=button;
      for (const c of edge.cases) c.src=source;
    }
  }
  const draft='chat.composer.draft', model='chat.composer.model', effort='chat.composer.effort',
    permission='chat.composer.approval', workspace='chat.composer.workspace',
    latest='chat.history.latest', scrolled='chat.history.scrolled', directory='chat.history.directory',
    message='chat.message.actions', selected='chat.message.selected';
  revise('chat.options.open', {see:'服务商、账号、会话审批记录、上下文、回车行为及工具状态。',can:'按连接状态调整设置、查阅会话审批、导入会话或收起选项。'});
  revise(latest,{see:'当前会话的正文、回合目录、来源及历史分页入口。',can:'查找正文、定位回合、加载历史或返回最新记录。',src:src('history',38)});
  revise(message,{label:'消息正文和附件',see:'当前会话可读的消息与附件。',can:'划选可见正文或预览附件。',src:src('selection',63)});
  state(message).mergeReason='消息正文与选区浮层共享同一段会话内容。';
  variant(message, selected, '已划选会话文字', '选区附近出现「添加到会话」。', '追加带引用符号的选区到草稿，或关闭。', src('selection',180));
  variant(latest, directory,'浏览回合目录','纵向回合标记、当前位置和键盘焦点。','移动焦点、跳转到所选回合。',src('directory',119));
  variant(model,model,'模型选择菜单','输入框底部模型按钮打开当前可用模型列表。','选择无强度模型或展开模型的推理等级。',src('model',249));
  variant(model,effort,'模型推理等级菜单','宽窗口并列显示等级；空间不足时用带返回入口的等级菜单。','选择等级或返回模型列表。',src('model',284));
  variant(permission,permission,'选择工作台操作审批','工具栏弹出手动审批、自动审批和完全权限选项。','选择模式、进一步选择 SSH 工作区或退出。',src('approval',96));
  variant(permission,workspace,'选择完全权限的 SSH 工作区','可核对的托管工作区、选择框和保存按钮。','选择已核对的 SSH 工作区、取消或保存。',src('approval',110));
  for (const from of [draft,'chat.composer.planning','chat.provider.defaults','chat.attach.mismatch']) {
    link(from,model,'nav','对话模型','工具栏有可选模型且当前允许更改','打开可用模型列表；草稿保留。',src('agent',1398));
  }
  link(model,effort,'nav','展开推理等级','所指模型有可用等级','显示等级并标明当前选择。',src('model',271));
  link(model,draft,'input','选择模型','所选模型可用且无等级列表','关闭菜单，按选中模型继续编辑。',src('model',216));
  link(model,draft,'close','Escape','模型菜单已展开','关闭并回到模型按钮。',src('model',222));
  link(effort,model,'close','返回模型列表','等级菜单已展开；按 Escape、左方向键或窄窗返回按钮','回到原模型行。',src('model',222));
  link(effort,draft,'input','选择推理等级','选中的等级属于可用模型','采用模型和等级并关闭菜单。',src('model',216));
  for (const from of [draft,'chat.composer.planning']) link(from,permission,'nav','操作审批','当前有可用的工作台设置','打开审批模式，保留草稿。',src('approval',92));
  for (const mode of ['手动审批','自动审批']) link(permission,draft,'input',mode,'选项可用并已保存，或重新选择当前项','显示已选模式，回到输入区。',src('approval',75));
  link(permission,workspace,'nav','完全权限','用户选择完全权限模式','显示工作区选择区域，等待确认。',src('approval',75));
  link(workspace,workspace,'input','选择工作区','下拉列表内有可核对的工作区','保留选择并启用保存。',src('approval',112));
  link(workspace,draft,'action','保存','所选工作区可核对，设置保存成功或已经是当前设置','关闭菜单并显示完全权限。',src('approval',125));
  link(workspace,permission,'close','取消','工作区表单打开','返回模式列表。',src('approval',124));
  link(workspace,'ops.resources','nav','计算资源','当前没有可用的托管 SSH 工作区，资源状态已读取','打开资源管理。',src('approval',122));
  link(workspace,workspace,'action','重试','资源读取待核对','重新读取资源状态。',src('approval',121));
  for (const from of [workspace,permission]) link(from,draft,'close','Escape','审批选择器打开','关闭选择器并恢复发起按钮焦点。',src('approval',85));
  link('chat.provider.defaults','chat.provider.connected','auto','已采用可用模型与推理等级','模型切换被确认且本机默认值提示已解除','恢复当前会话的发送操作。',src('agent',707));
  link(message,selected,'input','划选消息文字','可见的选区在当前消息正文中','在选区附近显示追加入口。',src('selection',63));
  link(selected,draft,'action','添加到会话','选区、会话和草稿仍匹配','将选中段落作为引用追加，焦点移至草稿。',src('agent',403));
  link(selected,message,'close','Escape','选区浮层已打开','隐藏浮层，草稿保持现状。',src('selection',98));
  link(latest,directory,'nav','聚焦对话目录','目录包含可读回合','方向键移动到不同回合标记。',src('directory',94));
  link(directory,directory,'input','方向键 / Home / End','焦点在回合标记上','移动标记焦点；正文保持阅读位置。',src('directory',94));
  link(directory,scrolled,'nav','定位当前页回合','用户激活目录条目且消息已加载','滚到当前页内的该轮正文。',src('outline',80));
  link(directory,'chat.history.locating','nav','定位未加载的回合','用户激活未加载的回合','读取目标页并定位。',src('outline',91));
  link('chat.history.navError','chat.history.paging','action','重试读取最新记录','之前返回最新记录失败、会话匹配','沿原会话再次读取最新页。',src('agent',1304));
  for (const from of ['chat.history.find','chat.history.searchResults','chat.history.searchError','chat.history.searching']) {
    link(from,latest,'close','Escape','当前打开会话内查找，且不处于输入法组合','关闭查找并将焦点还给查找按钮。',src('history',44));
  }
  rename(draft,'选空白示例／引用到草稿','选择空白示例',src('agent',1269));
  rename(draft,'选示例／引用或外部建议','已有草稿时选择示例或加入外部建议',src('agent',1318));
  for(const e of state(draft).edges.filter(e=>e.button==='选择空白示例')) for(const c of e.cases)c.when='空草稿且显示示例提示';
  for (const edge of state(latest).edges.filter(e=>e.button==='回到最新记录')) for(const c of edge.cases)c.src=src('agent',1304);
  for (const [oldLabel,newLabel,line] of [['按流程图执行','执行整张流程图',198],['本地人工复核 · 不发送模型','人工核对输入（不发给模型）',233],['复核','让 Agent 复核',231],['配置部署','配置当前任务运行',246],['执行','执行当前任务',249]]) rename('work.task',oldLabel,newLabel,src('task',line));
  rename('work.local_receipt','配置部署','配置当前任务运行',src('task',246));
  rename('work.deploy','保存部署','仅保存运行设置',src('deploy',174));
  rename('work.deploy','准备提交草稿','准备输入快照',src('deploy',189));
  const save=state('work.deploy').edges.find(e=>e.button==='仅保存运行设置');
  if(save) for(const c of save.cases)c.when='更多运行操作已展开，目标有效且没有待处理操作';
  rename('work.assets','检查并登记','登记资产','frontend/features/assets/AssetInspector.tsx:49');
  rename('work.asset_search','搜索结构 / 重新搜索','搜索结构',src('mp',55));
  const preview='work.run_file_preview', filesState='work.run_files', curve='work.run_curve';
  rename('work.run','结果 / 收集产物','结果',src('run',269));
  rename(filesState,'收集产物 / 重新读取产物列表','刷新产物列表',src('run',292));
  rename(filesState,'重新读取产物列表 / 收集产物','重试读取列表 / 刷新产物列表',src('run',292));
  revise(curve,{can:'使用固定的「文件」入口回到当前文件，或选择已有的结构和评估视图。',src:src('run',313)});
  rename(curve,'返回产物 / 文件','文件',src('run',290));
  rename(curve,'返回产物','文件',src('run',290));
  for(const e of state(curve).edges.filter(e=>e.button==='文件')) for(const c of e.cases)c.toVariant=preview;
  link(preview,'work.run_structure','action','结构预览','当前文件可做结构检查且读取成功；仍停留在发起视图','展示请求帧。',src('run',186));
  link(preview,preview,'input','帧序号','可预览的轨迹文件已选中','为下一次预览选择帧序号。',src('run',304));
  link('work.run_logs','work.run_logs','input','方向键 / Home / End','焦点在运行详情页签','移动页签焦点；日志保持选中，直到按 Enter 或空格。',src('run',269));
  link(preview,'work.run_logs','nav','日志','用户选择日志页签','切回日志，保留当前文件选择。',src('run',269));
  link('work.run_logs',preview,'nav','结果','先前产物仍有当前已读文件','显示结果和当前文件。',src('run',269));
  link(preview,'work.run_evaluation','nav','评估','当前运行已读取评估报告','显示缓存的评估结果。',src('run',290));
  link('work.run_logs','work.run_logs','auto','评估读取完成','请求后用户已切回日志且仍是同一运行与服务','保留日志；评估报告可在结果中查看。',src('run',237));
  const filter='app.runs.status', planning='app.runs.planning';
  variant('app.runs',filter,'运行记录 · 已选状态筛选','状态卡片已选中，列表及计数应用全部筛选。','再次点击同一卡片可仅清除此状态，其他筛选不变。',src('jobs',48));
  variant('app.runs',planning,'规划中的计算流程','规划列表展开，焦点在标题。','可收起或打开对应的流程会话。',src('jobs',49));
  for(const button of ['运行中','排队中','待核对']) {
    link('app.runs',filter,'input',button,'状态卡片尚未选中','选中该状态，保留搜索和其他筛选。',src('jobs',48));
    link(filter,'app.runs','input',button,'再次激活已选中的状态卡片','仅清除状态筛选。',src('jobs',48));
    link(filter,filter,'input',button,'选择另一状态卡片','切换状态，保留其余条件。',src('jobs',48));
  }
  dropCases((c,e)=>c.fromVariant==='app.runs'&&['正在规划','规划中的计算流程卡片'].includes(e.button));
  link('app.runs',planning,'nav','正在规划','规划计数卡可见','展开规划列表，将焦点移到其标题。',src('jobs',38));
  link(planning,'app.runs','close','规划中的计算流程','规划标题已展开','收起列表并保留焦点。',src('jobs',49));
  link(planning,'chat.select.existing','nav','规划中的计算流程卡片','所选任务有关联会话','选择对应会话。',src('jobs',49));
  link('app.runs','app.runs','input','作业服务','已登记的可选服务非空','选择要读取记录的服务。',src('jobs',40));
  // Match manually reviewed owners when a control moved across Git diff hunks.
  const removedSidebarSearch=(c,e)=>c.fromVariant==='chat.sidebar'&&e.button==='搜索聊天正文';
  dropCases(removedSidebarSearch);
  link('chat.sidebar','chat.history.list','nav','历史会话','侧栏显示时','打开历史会话，可以进一步切换到正文搜索。','frontend/app/App.tsx:1458');
  const listError='work.run_files_attention', empty='work.run_files_empty', stale='work.run_files_stale', collecting='work.run_collecting';
  variant(filesState,empty,'产物目录已读、暂无文件','显示当前结果目录为空。','在同一位置刷新产物列表。',src('run',300));
  variant(filesState,stale,'产物列表待重新核对','显示旧的结果与运行或连接已变化提示。','连接可用时手动刷新。',src('run',299));
  revise(listError,{label:'产物列表读取失败',see:'错误信息、技术详情与旧列表的保留说明。',can:'在原刷新按钮处重试读取。',src:src('run',297)});
  const oldResultActions=new Set(['结果目录当前为空','已读列表的服务或运行状态变化','当前列表为空或读失败','重试读取列表 / 刷新产物列表']);
  dropCases((c,e)=>state(c.fromVariant)?.id===filesState&&oldResultActions.has(e.button));
  link(collecting,empty,'auto','当前列表为空','成功读取原作业目录且没有文件','显示空列表。',src('run',300));
  link(collecting,listError,'auto','列表读取失败','当前读取失败且仍是原服务和作业','保留上一次的列表，原刷新按钮变为重试。',src('run',160));
  link(filesState,stale,'auto','已读列表的服务或运行状态变化','在原作业切换连接或非终态状态发生变化','显示原列表和重新核对提示。',src('run',299));
  link(empty,collecting,'action','刷新产物列表','已连接且原目录上一次为空','重新读取目录。',src('run',292));
  link(stale,collecting,'action','刷新产物列表','原运行和服务可读','重新核对目录。',src('run',292));
  link(listError,collecting,'action','重试读取列表','上次读取该目录失败，原连接可用','同一次用户激活发起一次查询。',src('run',292));
  link('work.run_logs',collecting,'nav','结果','进入结果页，当前列表尚未读取或已失效且服务已连接','切换页签并开始读取。',src('run',269));
  link('work.run_file_error','work.run_file_loading','action','重新读取文件','上次文件读取失败且仍是当前可读连接','保留所选文件并重新读取。',src('run',307));
  rename(filesState,'重新读取文件 / 改选文件','文件条目',src('run',303));
  link(preview,'work.run_file_loading','action','文件条目','选择另一个可读文件','重置帧号与旧预览，读取新文件。',src('run',164));
  revise('chat.provider.defaults',{can:'在输入框底部选择可用模型和强度，确认采用后解除提示。',src:src('agent',1310)});
  const dirLoading='chat.history.directoryLoading',dirError='chat.history.directoryError';
  variant(latest,dirLoading,'读取回合目录','目录请求进行中；已有的消息仍可阅读。','等待读取或继续阅读当前消息。',src('directory',18));
  variant(latest,dirError,'回合目录未读完整','重试图标和已经可用的回合。','重试目录，仍可定位已显示的消息。',src('directory',125));
  link(latest,dirLoading,'auto','载入回合目录','会话有历史标识','按同一会话逐页读取回合标题。',src('directory',28));
  link(dirLoading,directory,'auto','回合目录读取完成','当前请求有效，返回末页','显示可键盘浏览的目录标记。',src('directory',37));
  link(dirLoading,dirError,'auto','回合目录读取失败','原会话的一个目录请求失败','显示重试入口并保留已有条目。',src('directory',44));
  link(dirError,dirLoading,'action','重试读取对话目录','目录显示错误','重新读取当前会话的目录。',src('directory',126));
  const legacyFile = {
    'AgentTaskPage.tsx':{224:245,139:158,219:240},
    'RoadmapExecutionPanel.tsx':{140:147,145:147},
    'DeploymentPanel.tsx':{152:163,161:190},
    'JobsPage.tsx':{40:40},
    'RunDetail.tsx':{240:269,232:237,255:292,256:297,262:303,260:300,259:299,151:159},
    'AssetInspector.tsx':{53:50,57:54,51:52},
    'MaterialsProject.tsx':{64:64,63:64,67:66},
    'useConversationSelection.ts':{56:56},
    'Agent.tsx':{445:430,1269:1302,454:443,719:944,1351:1388,1353:1393},
    'Composer.tsx':{57:61,70:73},
    'App.tsx':{1378:1533,1370:1350,1259:1513,1302:1417,982:1071},
  };
  function repair(record,label) {
    const m=/^e4c2190@(.+\/([^/]+)):(\d+)$/.exec(record.src);
    if(!m)return;
    const [,path,name,oldLine]=m;
    const n=label==='队列设置'?137:label==='同步记录 / 重试读取记录'?46:
      record.id==='work.mp_importing'?68:record.id==='work.run_evaluation'?312:
      label==='本地运行条目'&&record.toVariant==='work.run'?1532:legacyFile[name]?.[oldLine];
    if(n)record.src=path+':'+n;
  }
  for(const s of graph.states.filter(s=>/^(work\.|chat\.|app\.runs$)/.test(s.id))){
    repair(s);for(const v of s.variants)repair(v);
    for(const e of s.edges)for(const c of e.cases)repair(c,e.button);
  }

  revise('chat.select.existing',{see:'选择回执返回前保留原会话。若工作区正在恢复作业服务，可同时看到服务的读取提示。',can:'等待原选择回执；随后根据会话来源恢复正文。',src:'frontend/features/conversations/useConversationSelection.ts:60'});
  revise('chat.attention.locating',{see:'菜单收起后继续显示当前会话；目标会话或对应问题、审批、消息可用后，焦点移到目标。定位期间没有独立提示。',src:'frontend/app/App.tsx:338'});
  dropCases((c,e)=>c.fromVariant==='chat.attention.locating'&&c.toVariant==='chat.history.scrolled'&&e.button==='问题／审批锚点出现');
  for(const [to,condition] of [['chat.question.input','用户问题'],['chat.decision.input','助手决定或审批'],['chat.workspaceApproval.input','终端工作区审批']])
    link('chat.attention.locating',to,'auto','问题／审批锚点出现',condition+'对应的请求已渲染','焦点移至目标请求，继续等待用户处理。','frontend/features/conversations/ConversationTurnActivity.tsx:53');
  revise('chat.menu.open',{can:'在侧栏或历史会话弹窗内选择菜单项。Escape 先关闭当前菜单，焦点回到会话行的菜单按钮。'});
  for (const [from,button] of [['chat.menu.open','逃逸键、切焦点、外部点击／滚动'],['chat.menu.groups','逃逸键或菜单外']]) {
    const sidebarCase=state(from).edges.find(e=>e.to==='chat.sidebar'&&e.button===button).cases.find(c=>c.fromVariant===from);
    sidebarCase.when='菜单由侧栏会话行打开';
    link(from,'chat.history.list','close',button,'菜单由历史会话弹窗中的会话行打开','收起菜单并保留历史会话弹窗。按 Escape 时焦点回到原会话行的菜单按钮。',sidebarCase.src);
  }
  const cvDraft=state('work.cv_formula').variants.find(v=>v.id==='work.cv_formula');
  revise('work.cv_formula',{can:cvDraft.can+'。编辑后保留当前任务的未保存草稿；后台状态刷新等待保存或放弃修改。'});
  const enqueue=state('chat.turn.running').edges.find(e=>e.to==='chat.queue.admitting'&&e.button==='排队／回车快捷键');
  for(const condition of enqueue.cases) condition.gain+=' 引导成功通知显示期间，排队按钮仍可用指针直接点击。';
  revise('chat.menu.archivePending',{see:'请求发出后菜单关闭，原会话仍在列表。归档回执抵达后才移动条目，失败显示全局错误。',src:'frontend/app/App.tsx:363'});
  link('chat.menu.archivePending','chat.sidebar','auto','归档成功','从侧栏归档会话，保存成功','侧栏收起原条目，其余会话保持可选。','frontend/app/App.tsx:365');
  revise('chat.provider.switch',{see:'服务商选择回执返回前保留原下拉值与草稿；成功后显示新服务商的连接入口。',src:src('agent',702)});

}

