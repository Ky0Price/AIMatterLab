import {readSource} from './portable-canvas.mjs';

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
  const fileLines = new Map();
  function anchor(file, marker) {
    if (!fileLines.has(file)) fileLines.set(file, readSource(file).split('\n'));
    const line = fileLines.get(file).findIndex(row => row.includes(marker));
    if (line < 0) throw Error('Missing source for ' + marker + ' in ' + file);
    return file + ':' + (line + 1);
  }
  const agent = marker => anchor(files.agent, marker);
  const app = marker => anchor('frontend/app/App.tsx', marker);
  const runReview = marker => anchor('frontend/features/runs/RunReview.tsx', marker);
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
  const organize=app("await invoke<Conversation>('conversation.organize'");
  revise('chat.menu.organizePending',{src:organize});
  for(const edge of state('chat.menu.organizePending').edges){
    if(edge.button==='整理回执成功'||edge.button==='整理失败'){
      const source=edge.button==='整理失败'?app("operationFailed(targetGroupId===undefined?'conversation.pin'"):organize;
      for(const condition of edge.cases)condition.src=source;
    }
  }
  link('work.roadmap_exec','work.deploy','nav','设置计算资源','已展开整图执行，当前任务缺少适用的计算资源设置，且可离开当前编辑。','进入同一任务的运行设置，可选择原计算位置与环境。',anchor('frontend/features/workflows/RoadmapExecutionPanel.tsx','data-testid="roadmap-configure-resource"'));
  link('work.deploy','work.roadmap_exec','action','保存并返回流程图','从整图执行面板进入，目标配置可保存且已收到同一任务的保存回执。','回到原图、展开执行区，等待核对执行快照。',anchor(files.deploy,'data-testid="roadmap-save-return"'));
  for(const [from,button] of [['work.task','重新连接 / 连接并关联此草稿'],['work.deploy_context','恢复此流程的连接']]) {
    dropCases((c,e)=>c.fromVariant===from&&c.toVariant==='ops.resources'&&e.button===button);
    link(from,'ops.wsl','nav',button,'此流程原计算绑定为本机 WSL，已断开原作业服务。','打开同一任务的作业服务连接向导，保持原发行版和工作目录。',app('async function connectWorker('));
    link(from,'ops.chooser','nav',button,'此流程绑定的 SSH 未在现有终端打开。','打开计算连接选择器，仍须核对原 SSH 来源。',app('async function connectWorker('));
    link(from,'term.main','nav',button,'此流程的原 SSH 终端已存在。','复用原终端核对登录，避免重复开启认证。',app('async function connectWorker('));
  }
  link('work.task','work.task','action','重新连接 / 连接并关联此草稿','旧草稿符合关联条件，当前原作业服务已核验，可以是本地 WSL 或托管 SSH。','只关联同一任务的原项目、输入根和环境；证明失败时保留草稿。',app('async function connectAndBindDraft('));
  link('work.run','work.run','action','核对原记录','本地提交仍待核对，当前是同一原记录和可连接的原服务。','只读原作业。仅确认仍未提交时恢复人工提交入口，须重新确认。',anchor(files.run,'function checkOriginalSubmission()'));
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
  variant(permission,permission,'选择当前会话操作审批','工具栏弹出手动审批、自动审批和完全权限选项。','选择模式、进一步选择 SSH 工作区或退出。',src('approval',96));
  variant(permission,workspace,'选择完全权限的 SSH 工作区','可核对的托管工作区、选择框和保存按钮。','选择已核对的 SSH 工作区、取消或保存。',src('approval',110));
  for (const from of [draft,'chat.composer.planning','chat.provider.defaults','chat.attach.mismatch']) {
    link(from,model,'nav','对话模型','工具栏有可选模型且当前允许更改','打开可用模型列表；草稿保留。',src('agent',1398));
  }
  link(model,effort,'nav','展开推理等级','所指模型有可用等级','显示等级并标明当前选择。',src('model',271));
  link(model,draft,'input','选择模型','所选模型可用且无等级列表','关闭菜单，按选中模型继续编辑。',src('model',216));
  link(model,draft,'close','Escape','模型菜单已展开','关闭并回到模型按钮。',src('model',222));
  link(effort,model,'close','返回模型列表','等级菜单已展开；按 Escape、左方向键或窄窗返回按钮','回到原模型行。',src('model',222));
  link(effort,draft,'input','选择推理等级','选中的等级属于可用模型','采用模型和等级并关闭菜单。',src('model',216));
  for (const from of [draft,'chat.composer.planning']) link(from,permission,'nav','操作审批','已核对当前会话的审批设置或新会话的默认设置','打开审批模式，保留草稿。',src('approval',92));
  for (const mode of ['手动审批','自动审批']) link(permission,draft,'input',mode,'选项可用，已保存本会话设置或暂存到本条新会话草稿','显示已选模式，回到输入区。',src('approval',75));
  link(permission,workspace,'nav','完全权限','用户选择完全权限模式','显示工作区选择区域，等待确认。',src('approval',75));
  link(workspace,workspace,'input','选择工作区','下拉列表内有可核对的工作区','保留选择并启用保存。',src('approval',112));
  link(workspace,draft,'action','保存','所选工作区可核对，已保存本会话设置或暂存到本条新会话草稿','关闭菜单并显示本会话的权限，其他会话沿用各自设置。',src('approval',125));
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
    link(from,latest,'close','Escape','当前打开会话内查找，且不处于输入法组合','关闭查找并将焦点还给查找按钮。',anchor(files.history,"event.key==='Escape'"));
    if(from!=='chat.history.find')link(from,'chat.history.searching','auto','查找范围变更','项目或会话归属变化且保留原关键词。',
      '立即显示新范围的查询状态。只有本次查询的结果或失败可见。',anchor(files.history,'const current=observation?.request===request'));
  }
  for (const id of ['chat.provider.disconnected',draft]) {
    const chatState=state(id);
    chatState.edges=chatState.edges.filter(edge=>edge.to!=='ops.chooser'||
      !['连接计算资源／连接作业服务','连接作业服务','连接计算资源'].includes(edge.button));
  }

  const toolActivity='chat.message.tools',originalRun='打开原作业';
  const openOriginal=app("await openJob(record,'chat')");
  const originalObserved=agent('updateObservedSubmission(activity,receipt)');
  const originalConfirmed='原作业标识、服务来源和当前会话权限均已核对。';
  revise(toolActivity,{see:'工具回执区分查询未开始、命令尚未发送和派发结果待核对。清单查询失败时可查看原配置回执。恢复普通会话后仍能查看原提交记录。',
    can:'展开详情或按原来源核对作业。已完成的历史结果保留；本地作业由原作业服务确认，集群作业号由调度器回执确认。',
    src:anchor('frontend/features/conversations/ConversationMessages.tsx','function ToolGroup(')});
  link(latest,toolActivity,'auto','显示原会话的作业提交','当前会话已核对原服务、作业归属及可见的提交记录。',
    '显示原尝试和实际回执，提供原作业读入口。',agent('items:page.recoveredSubmissions'));
  link(toolActivity,'work.run','nav',originalRun,originalConfirmed+' 当前为本地作业，且是运行详情或当前范围仅可读取。',
    '依据原作业服务回执更新提交卡，打开原本地作业详情。',openOriginal);
  link(toolActivity,'work.review','nav',originalRun,originalConfirmed+' 当前为可写的本地草稿或已就绪记录，且未绑定工具组。',
    '打开原本地作业的「审阅计算参数」。',runReview('data-testid="task-review"'));
  link(toolActivity,toolActivity,'nav',originalRun,'原记录、原会话归属、当前项目许可或所属计算服务未能核对。',
    '保留原尝试和当前会话，显示报错编号和原因。可恢复原服务许可后重试读取。',agent("markOperationError('chat.open-original-run'"));
  link(toolActivity,toolActivity,'nav',originalRun,'原服务已返回回执，当前作业详情索引尚不可用。',
    '工具卡保留刚取得的回执，显示详情读取的报错编号。刷新原作业记录后可再打开。',app("onRecordError(error,'chat.open-original-run')"));
  link(toolActivity,toolActivity,'auto','更新原提交回执','原服务已确认本地作业的提交，或集群回执含已核对的调度作业号。',
    '工具卡显示已提交，保留相应的来源。',originalObserved);

  rename(draft,'选空白示例／引用到草稿','选择空白示例',src('agent',1269));
  rename(draft,'选示例／引用或外部建议','已有草稿时选择示例或加入外部建议',src('agent',1318));
  for(const e of state(draft).edges.filter(e=>e.button==='选择空白示例')) for(const c of e.cases)c.when='空草稿且显示示例提示';
  for (const edge of state(latest).edges.filter(e=>e.button==='回到最新记录')) for(const c of edge.cases)c.src=src('agent',1304);
  rename('work.task','流程图节点 / 查看流程图','展开计算流程图',anchor('frontend/features/workflows/WorkflowRoadmap.tsx','data-testid="roadmap-mini"'));
  const parameterForm='frontend/ui/ParameterFields.tsx';
  revise('work.task',{
    see:'流程图、关键参数与缺项、工作区、版本化阶段提示、AI/人工复核及作业记录。展开步骤可见参数、按用途列出的文件、执行输入清单和参考文件。',
    can:'打开步骤、定位缺项、按原字段预览或编辑输入、核对清单与完整路径、查看手动修改的原始说明、复核、部署或打开记录。',
    src:anchor(files.task,'const fileView=workflowFileView'),
  });
  revise('work.task_inputs_needed',{
    see:'当前缺项、待确认事项、搜索和关键参数。旧草稿的未分组训练字段可在文件参数、训练参数或优化器与损失中找到。',
    can:'从缺项定位到实际字段，或展开对应步骤核对文件用途和参数，再补齐输入。',
    src:anchor(files.task,'function locateMissing('),
  });
  const formAnchors={
    '点击关键参数 / 定位缺项 / 模块缺项':anchor(files.task,'function locateField('),
    '定位缺项 / 点关键参数':anchor(files.task,'function locateField('),
    '展开步骤 / 编辑参数':anchor(parameterForm,'export function GroupedParameterFields'),
    '修改参数':anchor(files.task,'function patch('),
    '编辑参数':anchor(files.task,'function patch('),
    '预览文件':anchor(parameterForm,'预览实际文件'),
  };
  for(const edge of state('work.task').edges){
    if(Object.hasOwn(formAnchors,edge.button))for(const condition of edge.cases)condition.src=formAnchors[edge.button];
    if(['修改参数','编辑参数'].includes(edge.button))for(const condition of edge.cases){
      condition.gain+=' 整体替换参数对象时覆盖之前对子字段的修改，随后编辑的子字段按输入顺序保存。';
    }
  }
  revise('work.task_saving',{can:'可继续编辑当前流程、查看部署设置或等待保存回执。重新打开草稿时恢复待保存的改动，较早的回执只确认当时发出的字段版本。',src:anchor('frontend/features/workflows/draft-outbox.mjs','async flush(save)')});
  link('work.task','work.task','action','完整路径','展开的步骤有文件条目。','查看该文件的完整路径。执行清单中已经注明用途的条目只读，可到对应字段修改。',anchor(parameterForm,"summary={t('完整路径')}"));
  link('work.task','work.task','action','已手动修改','当前字段有手动编辑记录，且已展开其步骤。','查看原字段标识和原始说明，保留可读标签及当前值。',anchor(parameterForm,"summary={t('已手动修改')}"));
  for (const [oldLabel,newLabel,line] of [['按流程图执行','执行整张流程图',198],['本地人工复核 · 不发送模型','人工核对输入（不发给模型）',233],['复核','让 Agent 复核',231],['配置部署','配置当前任务运行',246],['执行','执行当前任务',249]]) rename('work.task',oldLabel,newLabel,src('task',line));
  rename('work.local_receipt','配置部署','配置当前任务运行',src('task',246));
  rename('work.deploy','保存部署','仅保存运行设置',src('deploy',174));
  rename('work.deploy','准备提交草稿','准备输入快照',src('deploy',189));
  const save=state('work.deploy').edges.find(e=>e.button==='仅保存运行设置');
  if(save) for(const c of save.cases)c.when='更多运行操作已展开，目标有效且没有待处理操作';
  const consumerStatus='frontend/features/workflows/useConsumerTargetStatus.ts';
  link('work.deploy','work.deploy','auto','消费目标复核状态变化',
    '切换消费任务、归属、版本、引擎或连接，或人工确认成功后同一页面完成刷新。',
    '首帧按当前范围显示待核对提示。晚到的旧回执不改变提示。',anchor(consumerStatus,'return scope.enabled && confirmed === scope'));
  link('work.deploy','work.deploy','auto','消费目标复核状态变化',
    '当前范围仍有效，作业服务返回相同任务和修订的已确认状态。',
    '收起当前范围的待核对提示。人工核对仍为可选，运行时单独核对实际输入和环境。',anchor(files.deploy,'data-testid="deployment-target-advisory"'));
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
  const localRun=state('work.run').variants.find(variant=>variant.id==='work.run');
  const taskRun=state('work.task').variants.find(variant=>variant.id==='work.task');
  revise('work.run',{see:localRun.see+'。可核实为旧 AOTI 回执时，概览说明独立有限差分未记录；在验证详情中仍可阅读标注的历史回执原文。'});
  revise('work.task',{see:taskRun.see+'。本地作业摘要在可核实的旧 AOTI 回执上说明独立有限差分未记录。'});
  const localValidationScope=anchor(files.run,'const legacyAotiReceipt=');
  for(const owner of graph.states)for(const edge of owner.edges.filter(edge=>edge.button==='概览')){
    for(const entry of edge.cases.filter(entry=>entry.toVariant==='work.run')){
      entry.gain+='。呈现实际验证范围，并按旧 AOTI 回执区分摘要与历史原文。';
      entry.otherSources=[...entry.otherSources??[],localValidationScope];
    }
  }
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
  for (const edge of state('app.runs').edges.filter(edge => edge.button === '返回会话')) {
    for (const entry of edge.cases.filter(entry => entry.fromVariant === 'app.runs')) {
      entry.when='原作业服务已匹配，且同项目、同作业和类型存在唯一有效的普通会话归属，或已有受源约束的任务图产物关联';
      entry.gain='打开已核对的原会话。来源、项目、类型或授权不匹配时显示未关联会话。';
      entry.src=src('jobs',86);
    }
  }
  for (const id of ['ops.clusterRun','work.run','work.review']) {
    const detail=state(id).variants.find(variant=>variant.id===id);
    revise(id,{see:detail.see+' 已匹配原作业来源且会话归属唯一时，可从标题区返回原会话。'});
    link(id,'chat.select.existing','nav','返回会话','原作业来源已读取且仍匹配，当前详情已核对到唯一可访问的关联会话。',
      '点击标题区「返回会话 · 会话名」，选择对应的原会话。',app('data-testid="detail-origin-conversation"'));
  }
  const sidebar=state('chat.sidebar').variants.find(variant=>variant.id==='chat.sidebar');
  revise('chat.sidebar',{
    see:sidebar.see+' 作业徽章随原服务状态刷新。同一作业在兼容服务上核对到较新状态后更新徽章，历史消息保留。已核实的同一工作区显示一个资源徽记。同名工作区用目录区分。旧会话有原作业、目录回执或已确认的资源使用记录时显示原工作区。目录待核对时显示连接档案，徽记提示保留档案身份。',
    src:anchor('frontend/features/conversations/ConversationRow.tsx','<ConversationResourceStatus activity='),
  });
  // Match manually reviewed owners when a control moved across Git diff hunks.
  const removedSidebarSearch=(c,e)=>c.fromVariant==='chat.sidebar'&&e.button==='搜索聊天正文';
  dropCases(removedSidebarSearch);
  link('chat.sidebar','chat.history.list','nav','历史会话','侧栏显示时','打开历史会话，可以进一步切换到正文搜索。','frontend/app/App.tsx:1458');
  const historyGroups=app("summary={t('会话分组')}");
  const history=state('chat.history.list').variants.find(item=>item.id==='chat.history.list');
  revise('chat.history.list',{can:history.can+'。窄窗可在历史会话中新建会话分组，或展开会话分组后在原组中新建普通对话。'});
  const groupDialog=app('onClose={closeChatGroup}');
  revise('chat.group.create',{src:groupDialog});
  revise('chat.group.creating',{src:app('async function createChatGroup()')});
  for(const edge of state('chat.group.create').edges)for(const item of edge.cases){
    item.src=edge.button==='创建失败'?app("operationFailed('conversation.group-create'"):
      edge.button==='创建回执成功'?app('startGroupConversation(group.id,chatGroupFromHistory)'):groupDialog;
    if(edge.button==='关闭'&&item.toVariant==='chat.sidebar')item.when='从侧栏打开，且未在保存';
  }
  link('chat.history.list','chat.group.create','nav','新建会话分组','历史会话弹窗可操作','在历史会话上方打开分组名称窗口。',app('onClick={()=>openChatGroup(true)}'));
  link('chat.group.create','chat.history.list','close','关闭','从历史会话打开，且未在保存','返回原历史会话，保留搜索，焦点回到原按钮。',app('function closeChatGroup()'));
  link('chat.history.list','chat.history.list','input','会话分组','历史会话内存在已保存的分组','展开或收起可选组，不创建或移动会话。',historyGroups);
  link('chat.history.list','chat.select.new','nav','在分组中新建对话','历史会话中已展开分组并激活原组的按钮','关闭历史会话并在所选组中新建普通对话；保留原计算授权。',app('onClick={()=>startGroupConversation(group.id,true)}'));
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
  link('chat.history.latest','chat.history.latest','auto','历史分页回执未前进',
    '继续向前读取时，收到相同或本次浏览中已经使用过的游标。',
    '保留当前历史顺序与原分页位置，显示加载失败，允许沿原位置重试。',agent('consumedHistoryCursors.current.has(next.before)'));
  const reviewUncertain='work.review_uncertain',readOriginalReview=runReview('onClick={()=>void readOriginal(pendingRun.id,setPendingRun)}');
  revise(reviewUncertain,{see:'执行反馈尚未确认，显示原修订及内嵌运行详情。',can:'用「核对原记录」刷新同一修订及其当前状态。',src:readOriginalReview});
  dropCases((entry,edge)=>entry.fromVariant===reviewUncertain&&edge.button==='核对原记录'&&entry.toVariant==='work.run');
  link(reviewUncertain,reviewUncertain,'action','核对原记录','仍可访问原作业服务。',
    '按同一修订读取状态，刷新当前可见的运行详情。',readOriginalReview);
  revise('work.deploy_receipt',{src:anchor(files.deploy,'<DeploymentDiagnostics records=')});
  revise('chat.provider.failed',{see:'服务商连接没有完成，可显示认证入口或连接错误。',can:'按提示连接账号或重试服务商连接。',src:agent('const authError=authenticationError(error)')});
  for (const edge of state('work.roadmap_snapshot').edges.filter(e=>e.button==='确认并执行整张图')) {
    for (const entry of edge.cases) {
      entry.when='快照仍属于当前流程，目标已配置且在线，没有在途操作，并返回当前执行回执。';
      if(entry.toVariant==='work.roadmap_receipt')entry.gain='显示本次执行回执并保留其它记录。刷新读取当前记录，忽略确认之前发出的迟到响应。';
    }
  }
  const roadmapPanel='frontend/features/workflows/RoadmapExecutionPanel.tsx';
  link('work.roadmap_exec','work.roadmap_exec','auto','读取当前集群队列目录',
    '展开集群整图执行面板，目标集群已连接。读取期间编辑同一任务的参数，队列目录仍属于原项目和集群。',
    '读取成功后显示获准的可用队列。失败时显示原因，收起并重新展开执行面板可重新读取。切换项目或集群后只显示新范围的结果。',
    anchor(roadmapPanel,'if(!queueScope)return'));
  link('work.roadmap_snapshot','work.roadmap_exec','auto','快照核对范围变化',
    '任务、草稿、目标或服务连接变化，即使随后回到相同目标。',
    '隐藏旧快照及确认入口，忽略迟到的预览回执。重新核对当前范围后才能确认。',anchor(roadmapPanel,'const value=preview?.scope===scope'));
  link('app.updates','app.updates','auto','更新回执晚到',
    '主进程已报告更新的序号，或已有更新的操作请求，较早的传输回复随后失败。',
    '保持已经观察的更新状态；仅当前范围的失败可以改变状态。',anchor('frontend/features/settings/SoftwareUpdate.tsx','if (attempt!==latestAction.current'));
  link('chat.attach.reading','chat.composer.draft','auto','本地 PDF 初始化失败',
    'PDF 读取进程已启动，但本地解析器初始化或读取失败。',
    '结束本次读取，释放原读取进程，原草稿保留并显示失败原因。',anchor('frontend/features/conversations/read-pdf-text.ts','port.terminate();'));
  link('work.run_logs','work.run_logs','auto','等待观察时连接变化',
    '读取已安排但尚未派发，原连接或页面在等待期间失效。',
    '跳过原读取并保留上次观察，需要时在新连接上重新读取。',anchor('frontend/api/observed-read.mjs','current()?this.read():undefined'));
  const clusterMessage = marker => anchor('frontend/features/conversations/ChatMessage.tsx', marker);
  for (const edge of state(toolActivity).edges.filter(e=>e.button==='打开集群连接')) {
    for (const entry of edge.cases)Object.assign(entry,{gain:'打开集群连接配置，继续核对需人工处理的连接。',src:clusterMessage('data-testid="agent-open-cluster"')});
  }
  const messageState=state(toolActivity),updateLabel='核对作业服务更新';
  for(const edge of messageState.edges.filter(e=>e.button===updateLabel))edge.cases=edge.cases.filter(entry=>entry.fromVariant!==toolActivity);
  messageState.edges=messageState.edges.filter(edge=>edge.cases.length);
  const reviewUpdate=app('async function reviewOriginalWorkerUpdate(');
  link(toolActivity,'ops.chooser.service','nav',updateLabel,'工具回执要求更新，原流程绑定 SSH，或当前普通对话使用已核对的 SSH 连接。',
    '打开原档案版本的服务设置。只有档案版本时由用户明确选择连接。',reviewUpdate);
  link(toolActivity,'term.ssh.runtimeDiff','nav',updateLabel,'工具回执要求更新，原 SSH 流程的作业来源与已核对的托管服务代次匹配，构建版本不同。',
    '打开该连接的托管服务版本详情，核对后可明确更新。',reviewUpdate);
  link(toolActivity,'ops.wsl','nav',updateLabel,'工具回执要求更新，原流程使用本地 WSL。',
    '打开原服务的只读计划，由用户核对发行版、目录及端口后确认。',reviewUpdate);
  const conversationPicker = marker => anchor('frontend/features/conversations/useConversationSelection.ts', marker);
  const answerError = agent('if(current())onError(markOperationError(operation,e));}finally');
  const queueError = agent('catch(error){queueError(error,operation,existingMessage);');
  const cv = marker => anchor('frontend/features/custom-cv/CustomCvTaskController.tsx', marker);
  const refreshRoadmapHistory=anchor(roadmapPanel,'onClick={refreshHistory}');
  const moved = new Map([
    [files.deploy+':93',anchor(files.deploy,'function reportError(')],
    [files.run+':193',anchor(files.run,'onClick={()=>void createResume()}')],
    ['frontend/features/workflows/RoadmapExecutionPanel.tsx:89',anchor(roadmapPanel,'const value=preview?.scope===scope')],
    ['frontend/features/workflows/RoadmapExecutionPanel.tsx:139',anchor('frontend/features/workflows/RoadmapExecutionPanel.tsx','data-testid="roadmap-confirm"')],
    [roadmapPanel+':140',refreshRoadmapHistory],
    [roadmapPanel+':145',refreshRoadmapHistory],
    ['frontend/features/runs/RunReview.tsx:122',runReview("if(current()&&connectedRef.current)try{const observed=")],
    ['frontend/features/runs/RunReview.tsx:125',runReview('let submitted:Run;')],
    ['frontend/features/runs/RunReview.tsx:128',runReview("if(!working&&!['draft','ready'].includes(run.status))")],
    ['frontend/features/runs/RunReview.tsx:129',runReview("revision={...revised,status:'unknown'}")],
    ['frontend/features/custom-cv/CustomCvTaskController.tsx:33',cv('useEffect(()=>{polls.current={key:scope,count:0};')],
    ['frontend/features/custom-cv/CustomCvTaskController.tsx:34',cv("void load('customCv.status');")],
    ['frontend/features/conversations/useConversationSelection.ts:67',conversationPicker("onSelectionError(restoring?error:markOperationError('conversation.select'")],
    ['frontend/features/conversations/useConversationSelection.ts:82',conversationPicker("markOperationError('conversation.new-restore'")],
    [files.agent+':188',agent("operationErrorMessage('chat.attachment-import',error)")],
    [files.agent+':264',agent('stopSend(operation);')],
    [files.agent+':290',agent("const operation='chat.history-reload';")],
    [files.agent+':628',agent('if(p.willRetry===true)')],
    [files.agent+':675',agent('const authError=authenticationError(error)')],
    [files.agent+':958',answerError],
    [files.agent+':1006',agent('function queueError(')],
    [files.agent+':1060',agent("queueError(error,'chat.queue-enqueue')")],
    [files.agent+':1087',agent("operationErrorMessage(item?'chat.queue-steer-item'")],
    [files.agent+':1098',queueError],
    [files.agent+':1237',agent("loadHistoryPage('older',undefined,'chat.history-older')")],
    ['frontend/app/App.tsx:990',app("operationFailed('conversation.delete',error)")],
    ['frontend/features/conversations/ConversationApprovals.tsx:33',anchor('frontend/features/conversations/ConversationApprovals.tsx',"setRows(await request('conversation.revokeApproval'")],
  ]);
  const legacyFile = {
    'AgentTaskPage.tsx':{224:245,139:158,219:240},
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
    if(path===files.agent&&oldLine==='778'){
      record.src=label==='既有会话连接不可恢复'?agent("r?.studioRecovery?.status==='required'"):agent("else setHistoryLoad({provider:selectedProvider,threadId:id,projectId:selectedProject,status:'failed'");
      return;
    }
    if(moved.has(path+':'+oldLine)){record.src=moved.get(path+':'+oldLine);return;}
    const n=label==='队列设置'?137:label==='同步记录 / 重试读取记录'?46:
      record.id==='work.mp_importing'?68:record.id==='work.run_evaluation'?312:
      label==='本地运行条目'&&record.toVariant==='work.run'?1532:legacyFile[name]?.[oldLine];
    if(n)record.src=path+':'+n;
  }
  for(const s of graph.states.filter(s=>/^(work\.|chat\.|app\.runs$)/.test(s.id))){
    repair(s);for(const v of s.variants)repair(v);
    for(const e of s.edges)for(const c of e.cases)repair(c,e.button);
  }

  revise(draft,{src:anchor('frontend/features/conversations/Composer.tsx','<textarea ref={inputRef}')});
  revise('chat.question.input',{see:'输入框正上方显示待选问题。聊天记录中同时提示需要用户选择。',can:'在选择卡内选择选项或填写回答。输入框保留普通消息草稿。',src:agent('data-testid="agent-question-reminder"')});
  revise('chat.question.pending',{see:'选择卡正在提交回答，聊天中显示请求状态。',can:'等待这次回答的回执。仍可编辑消息草稿。',src:agent('data-testid="agent-question-reminder"')});
  revise('chat.select.existing',{see:'选择回执返回前保留原会话。若工作区正在恢复作业服务，可同时看到服务的读取提示。',can:'等待原选择回执；随后根据会话来源恢复正文。',src:'frontend/features/conversations/useConversationSelection.ts:60'});
  revise('chat.attention.locating',{see:'菜单收起后继续显示当前会话；目标会话或对应问题、审批、消息可用后，焦点移到目标。定位期间没有独立提示。',src:'frontend/app/App.tsx:338'});
  dropCases((c,e)=>c.fromVariant==='chat.attention.locating'&&c.toVariant==='chat.history.scrolled'&&e.button==='问题／审批锚点出现');
  for(const [to,condition] of [['chat.question.input','用户问题'],['chat.decision.input','助手决定或审批'],['chat.workspaceApproval.input','终端工作区审批']])
    link('chat.attention.locating',to,'auto','问题／审批锚点出现',condition+'对应的请求已渲染','焦点移至目标请求，继续等待用户处理。','frontend/features/conversations/ConversationTurnActivity.tsx:53');
  revise('chat.menu.open',{can:'在侧栏或历史会话弹窗内选择菜单项。Escape 先关闭当前菜单，焦点回到会话行的菜单按钮。'});
  revise('chat.delete.pending',{
    see:'确认窗锁定；会话行及归档、恢复归档和再次删除操作等待现有删除回执。',
    src:app('deletionControls.setPending(deleting)'),
  });
  const unarchiveRow=anchor('frontend/features/conversations/ConversationRow.tsx',"t('恢复归档会话')");
  for(const edge of state('chat.history.list').edges.filter(e=>e.button==='恢复归档会话')){
    for(const entry of edge.cases.filter(c=>c.fromVariant==='chat.history.archived'))entry.src=unarchiveRow;
  }
  for (const edge of state('chat.menu.open').edges.filter(e=>e.button==='重命名')) {
    for (const entry of edge.cases) Object.assign(entry,{
      when:'已打开所选会话行的「会话菜单」，该行可操作。',
      gain:'打开「重命名会话」窗口，在「会话简称」输入新名称，再点「保存名称」。',
      src:anchor('frontend/features/conversations/ConversationMenu.tsx','onClick={()=>act(onRename)}'),
    });
  }
  for (const [from,button] of [['chat.menu.open','逃逸键、切焦点、外部点击／滚动'],['chat.menu.groups','逃逸键或菜单外']]) {
    const sidebarCase=state(from).edges.find(e=>e.to==='chat.sidebar'&&e.button===button).cases.find(c=>c.fromVariant===from);
    sidebarCase.when='菜单由侧栏会话行打开';
    link(from,'chat.history.list','close',button,'菜单由历史会话弹窗中的会话行打开','收起菜单并保留历史会话弹窗。按 Escape 时焦点回到原会话行的菜单按钮。',sidebarCase.src);
  }
  const cvDraft=state('work.cv_formula').variants.find(v=>v.id==='work.cv_formula');
  revise('work.cv_formula',{can:cvDraft.can+'。编辑后保留当前任务的未保存草稿；后台状态刷新等待保存或放弃修改。'});
  const workspaceProject=marker=>anchor('frontend/features/workflows/WorkspacePanel.tsx',marker);
  variant('work.workspace','work.workspace.projectMissing','作业服务已连接，草稿项目缺失',
   '当前服务成功返回项目清单，但其中没有草稿引用的项目。来源可核对时显示原连接提示。',
   '在原草稿选择当前服务上的恢复目标。',workspaceProject('data-testid="workspace-project-status"'));
  variant('work.workspace','work.workspace.projectConfirm','确认恢复草稿关联',
   '展示所选项目和恢复操作说明。','确认或取消。',workspaceProject('data-testid="workspace-project-confirm"'));
  link('work.workspace','work.workspace.projectMissing','auto','当前服务缺少草稿项目','当前服务的项目清单成功返回，原项目 ID 缺失',
   '保持服务连接和原草稿，显示可用恢复目标。',workspaceProject('data-testid="workspace-project-status"'));
  link('work.workspace.projectMissing','work.workspace.projectConfirm','action','恢复草稿关联','已选择当前服务上的项目',
   '进入确认，原关联保留。',workspaceProject("t('恢复草稿关联')"));
  link('work.workspace.projectConfirm','work.workspace.projectMissing','close','取消','确认尚未提交',
   '结束确认并保留原关联。',workspaceProject("setConfirmTarget(false)}>{t('取消')"));
  link('work.workspace.projectConfirm','work.workspace','action','确认恢复','当前服务、草稿、目标项目和输入仍可核对',
   '保存同一草稿的项目关联并重新读取，恢复操作不提交作业。',workspaceProject("t('确认恢复')"));
  link('work.workspace.projectConfirm','work.workspace.projectMissing','auto','恢复未完成','输入不可读、关联变化或服务查询失败',
   '保留原关联并报告当前问题。',workspaceProject('unreadable.map(file'));
  const enqueue=state('chat.turn.running').edges.find(e=>e.to==='chat.queue.admitting'&&e.button==='排队／回车快捷键');
  for(const condition of enqueue.cases) condition.gain+=' 引导成功通知显示期间，排队按钮仍可用指针直接点击。';
  revise('chat.menu.archivePending',{see:'请求发出后菜单关闭，原会话仍在列表。归档回执抵达后才移动条目，失败显示全局错误。',src:'frontend/app/App.tsx:363'});
  link('chat.menu.archivePending','chat.sidebar','auto','归档成功','从侧栏归档会话，保存成功','侧栏收起原条目，其余会话保持可选。','frontend/app/App.tsx:365');
  revise('chat.provider.switch',{see:'服务商选择回执返回前保留原下拉值与草稿；成功后显示新服务商的连接入口。',src:src('agent',702)});

}
