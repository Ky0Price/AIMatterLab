import {readSource} from './portable-canvas.mjs';

export function reviseShell(graph) {
  const files = new Map();
  function anchor(file, marker) {
    if (!files.has(file)) files.set(file, readSource(file).split('\n'));
    const i = files.get(file).findIndex(line => line.includes(marker));
    if (i < 0) throw Error('Missing shell source for ' + marker + ' in ' + file);
    return file + ':' + (i + 1);
  }
  const at = marker => anchor('frontend/app/App.tsx', marker);
  const settingsAt = marker => anchor('frontend/features/settings/SettingsPage.tsx', marker);
  const agent = marker => anchor('frontend/features/conversations/Agent.tsx', marker);
  const state = id => graph.states.find(s => s.id === id);
  const ownerOf = variant => graph.states.find(s => s.variants.some(v => v.id === variant));
  const shell = state('app.shell'), home = state('app.home'), commands = state('app.commands');
  const wide = 'app.shell.wide', rail = 'app.shell.rail', compact = 'app.shell.compact';
  const layout = state('app.layout'), sidebar = state('chat.sidebar'), settings = state('app.settings');
  function link(owner, fromVariant, to, toVariant, button, kind, when, gain, src) {
    let edge = owner.edges.find(e => e.to === to && e.kind === kind && e.button === button);
    if (!edge) owner.edges.push(edge = {to, button, kind, cases: []});
    edge.cases.push({fromVariant, toVariant, when, gain, src});
  }
  function revise(owner, details, id = owner.id) {
    Object.assign(owner.variants.find(v => v.id === id), details);
    if (owner.id === id) Object.assign(owner, details);
  }
  const drop = (owner, ...buttons) => {owner.edges = owner.edges.filter(e => !buttons.includes(e.button));};
  function retire(...ids) {
    const retired = new Set(ids);
    for (const s of graph.states) if (retired.has(s.id)) {
      for (const v of s.variants) delete graph.variantToState[v.id];
    } else s.edges = s.edges.filter(e => !retired.has(e.to));
    graph.states = graph.states.filter(s => !retired.has(s.id));
    graph.starts = graph.starts.filter(id => !retired.has(id));
  }
  const toggle = at('data-testid="toggle-navigation"'), dock = at('data-testid="toggle-bottom-panel"');
  const layoutMode = at('const sidebarExpanded=');
  revise(shell, {
    see: '标题栏、当前工作区、全局导航和资源状态；宽侧栏与图标栏互斥。',
    can: '切换当前页或窗格、开始普通对话、搜索会话、选择 SSH 连接、打开设置。', src: layoutMode,
    mergeReason: '宽侧栏、收起的图标栏及窄窗图标栏继承同一组主操作；窗口宽度和导航偏好决定展示方式。',
  });
  for (const [id, label, see] of [
    [wide, '宽窗 · 导航已展开', '宽侧栏显示主目的地、会话列表和连接状态，标题栏可收起导航。'],
    [rail, '宽窗 · 导航已收起', '仅显示主控件的图标；标题栏原处可展开导航。'],
    [compact, '窄窗 · 图标导航', '宽度小于 1180 像素，只显示图标栏；宽侧栏开关不显示。'],
  ]) shell.variants.push({id, label, see, can: shell.can, src: layoutMode});
  const navigation = graph.semantics.composition.find(area => area.region === '全局导航');
  Object.assign(navigation, {source: layoutMode,
    rule: '宽侧栏与图标栏互斥，主目的地、新对话、搜索会话及连接计算资源在各页沿用同一导航；宽窗用标题栏开关或 Ctrl+B 改变侧栏显示。工具和资源卡片位于工作区首页；搜索与命令从设置或 Ctrl+K 打开。',
  });
  revise(state('setup.account'), {see:'当前服务商的配置及错误。账号已配置、没有未保存修改且没有待处理操作时，底部的「完成」在深浅主题切换时保持可读。'});
  revise(state('app.modelEdit'), {can:'编辑服务和模型，保存配置或单独测试模型。弹窗内完成配置后，可用底部的「完成」退出。'});
  drop(shell, '展开导航 / 收起导航', '搜索与命令', '历史会话', '新建计算', '工具与资源', '选择计算项目');
  shell.edges = shell.edges.filter(e => !(e.button === '工作区' && e.to === 'work.task'));
  drop(sidebar, '搜索会话', '搜索聊天正文', '新对话／Ctrl+N', '新建计算', '收起导航');
  revise(sidebar, {src: at('data-testid="conversation-sidebar"'),
    see: '宽侧栏列出置顶、分组及未分组会话；行上显示当前会话、注意力和原作业状态。',
    can: '选择会话、打开行菜单或管理分组；按会话名称或所属项目查找时使用上方的「搜索会话」。',
  });
  revise(sidebar, {src: at('onToggle={event=>observeChatGroup(group.id')}, 'chat.group.folded');
  const row = marker => anchor('frontend/features/conversations/ConversationRow.tsx', marker);
  const sidebarControls = {
    '选择会话': "open(conversation){if(modal==='conversation-search')",
    '会话菜单': '<ConversationMenu conversation={conversation} groups={groups}',
    '新建会话分组': 'onClick={()=>openChatGroup()}',
    '下一条待处理／会话注意力徽标': '<NextConversationAttention onSelect=',
    '分组菜单': '<ConversationMenu group={group}',
    '组内新对话／新建未分组会话': 'e.preventDefault();startGroupConversation(group.id);',
    '组标题': 'onToggle={event=>observeChatGroup(group.id',
    '选择／新建会话': 'async function confirmReplace(',
    '会话资源或注意力状态更新': 'activityByConversation.get(c.id)',
  };
  for (const e of sidebar.edges) if (sidebarControls[e.button]) for (const c of e.cases) {
    c.src = e.button === '会话菜单' ? row(sidebarControls[e.button]) : at(sidebarControls[e.button]);
    if (e.button === '下一条待处理／会话注意力徽标') {
      c.when = '宽侧栏有待处理入口，目标会话仍存在，没有阻挡的弹窗或删除操作。';
      c.otherSources = [row('<ConversationAttentionBadges activity={attention}')];
    } else if (e.button === '组内新对话／新建未分组会话') {
      c.otherSources = [at('onClick={()=>startGroupConversation(null)}')];
    }
  }
  for (const [variant, when, gain] of [
    [wide, '宽度至少 1180 像素，导航偏好为可见。', '显示宽侧栏；当前工作页不变。'],
    [rail, '宽度至少 1180 像素，导航偏好为收起。', '显示图标栏，仍可在标题栏展开。'],
    [compact, '宽度小于 1180 像素，不改变已保存的宽窗偏好。', '显示图标栏。'],
  ]) {
    link(shell, shell.id, shell.id, variant, '按窗口宽度和导航偏好显示', 'auto', when, gain, layoutMode);
    for (const from of [wide, rail, compact]) if (from !== variant && (from === compact || variant === compact)) {
      link(shell, from, shell.id, variant, '窗口宽度变化', 'auto', '窗口跨越 1180 像素。' + when, gain, layoutMode);
    }
  }
  for (const [from, to, button] of [[wide, rail, '收起导航'], [rail, wide, '展开导航']]) {
    link(shell, from, shell.id, to, button, 'action', '窗口宽度至少 1180 像素，工作台可交互。',
      '在原位置切换为反向动作，保留当前工作页及会话。', toggle);
  }

  const railDestinations = at('className="rail-destinations"'), wideDestinations = at('className="primary-navigation"');
  const destinationControl = at("data-testid={'navigate-'+id}");
  const activeDestination = anchor('frontend/app/workspace-navigation.mjs', 'function primaryDestination(');
  for (const variant of [wide, rail, compact]) link(shell, variant, shell.id, variant, '标记当前主目的地', 'auto',
    '页面发生变化；当前主目的地未由个人控件覆盖。',
    '运行列表与本地、集群详情标为「运行记录」，资源总览标为「计算资源」，其他工作页标为「工作区」。', activeDestination);
  const destinationGain = {'app.home': '打开带内联工具和资源的工作区首页。', 'app.runs': '打开运行记录。', 'ops.resources': '打开计算资源总览。'};
  for (const e of shell.edges.filter(e => Object.hasOwn(destinationGain, e.to) && e.kind === 'nav')) {
    e.cases = [wide, rail, compact].map(fromVariant => ({fromVariant, toVariant: e.to,
      when: '未用个人配置覆盖当前入口，且可离开当前页面。', gain: destinationGain[e.to],
      src: destinationControl, otherSources: [fromVariant === wide ? wideDestinations : railDestinations]}));
  }
  const modal = anchor('frontend/ui/Dialogs.tsx', 'function Modal(');
  revise(state('app.return'), {src: modal});
  const closeSettings = at('onClose={closeSettings}><SettingsPage');
  const settingsSource = settingsAt('className="settings-layout"');
  revise(settings, {src: settingsSource,
    see: '设置分类及当前分类的字段、保存与取消，以及「搜索与命令」入口。',
    can: '切换分类、修改设置或打开搜索与命令。还可通过相关分类打开资源、项目、技能或更新。',
    mergeReason: '设置分类共用一个弹窗和保存流程；当前分类决定可用字段。',
  });
  for (const c of settings.edges.find(e => e.button === '关闭 / Esc').cases) c.src = closeSettings;
  const categoryControl = settingsAt("setResetError('');setCategory(id)");
  const categoryIds = new Set(settings.variants.map(v => v.id));
  for (const e of settings.edges) for (const c of e.cases) {
    if (e.kind === 'nav' && e.to === settings.id && categoryIds.has(c.toVariant)) c.src = categoryControl;
    else if (e.button === '打开时的默认分类') c.src = settingsAt('useState<string>(initialCategory)');
    else if (e.button === '取消 / 关闭') c.src = settingsAt('onClick={onClose}');
    else if (e.button === '使用推荐值') c.src = settingsAt('data-testid="recommended-minimum-font"');
    else if (e.button === '打开科学资源与技能') c.src = settingsAt('onClick={onOpenSkills}');
    else if (e.button === '选择目录') c.src = settingsAt("invoke<string|null>('file.choose'");
  }
  const settingsCommand = settingsAt('data-testid="settings-search-commands"');
  const settingsShortcut = at("top?.querySelector('.settings-layout')");
  const commandLauncher = at('function openCommandPalette()');
  const openSettingsCommand = '关闭设置，撤销未保存的常规设置预览；打开命令面板，清空其查询并聚焦搜索框。';
  for (const v of settings.variants) {
    link(settings, v.id, commands.id, commands.id, '搜索与命令', 'nav',
      '设置分类导航可见，且不在保存设置或采集工作台图像。', openSettingsCommand, settingsCommand);
    link(settings, v.id, commands.id, commands.id, 'Ctrl+K', 'nav',
      '设置是最上层弹窗，且不在保存设置或采集工作台图像。', openSettingsCommand, settingsShortcut);
  }
  for (const e of settings.edges.filter(e => e.to === commands.id)) for (const c of e.cases) c.otherSources = [commandLauncher];
  const conversationSearch = 'chat.history.list';
  const searchButton = at('data-testid="open-conversation-search"');
  const newButton = at('data-testid="new-conversation" aria-label=');
  const plug = at('className="compute-navigation-plug"');
  const findSaved = '打开会话搜索，可按会话名称或所属项目查找；支持正文搜索时可切换到当前项目的消息搜索。';
  const freshChat = '请求普通对话草稿；生成计算流程默认关闭。';
  const confirmEditor = at('async function confirmReplace(');
  const confirmLeave = '先显示离开确认；取消则保留原源码和会话。';
  link(shell, wide, sidebar.id, sidebar.id, '显示会话侧栏', 'auto', '宽侧栏已展开。',
    '在当前页面旁显示置顶、分组与未分组的会话。', sidebar.src);
  link(shell, wide, shell.id, wide, '调整会话列表宽度', 'input',
    '宽侧栏展开，分隔条可操作。', '调整并保存侧栏宽度；不切换会话或工作页。', at('pane="conversation" label='));
  drop(shell, '新对话', '连接计算资源', '设置');
  for (const variant of [wide, rail, compact]) {
    link(shell, variant, 'chat.select.new', 'chat.select.new', '新对话', 'nav',
      '当前导航可交互，编辑器无未保存源码或已确认离开。', freshChat, newButton);
    link(shell, variant, 'chat.select.editor', 'chat.select.editor', '新对话', 'nav',
      '当前编辑器有未保存源码，且没有离开确认在途。', confirmLeave, confirmEditor);
    link(shell, variant, conversationSearch, conversationSearch, '搜索会话', 'nav',
      '当前导航可交互，与所选工作页无关。', findSaved, searchButton);
    link(shell, variant, 'ops.chooser', 'ops.chooser', '连接计算资源', 'nav',
      '当前导航可交互；点「计算资源」旁的插头，不必进入资源页。', '打开保存的 SSH 连接列表；不会自动登录。', plug);
    link(shell, variant, settings.id, settings.id, '设置', 'nav',
      '当前导航中的设置入口可用。', '打开工作台设置。', at(`customOverrides.has('builtin.${variant === wide ? 'sidebar' : 'rail'}.settings')`));
  }
  drop(home, '新对话');
  const newShortcut = at('conversation:()=>{if(!paletteBlocked)');
  link(shell, shell.id, 'chat.select.new', 'chat.select.new', 'Ctrl+N', 'nav',
    '快捷键不受输入控件、在途操作或前景浮层阻挡，且无需确认未保存源码或已经确认离开。', freshChat, newShortcut);
  link(shell, shell.id, 'chat.select.editor', 'chat.select.editor', 'Ctrl+N', 'nav',
    '快捷键可用，当前编辑器有未保存源码且没有离开确认在途。', confirmLeave, confirmEditor);
  link(shell, shell.id, settings.id, settings.id, 'Ctrl+,', 'nav',
    '快捷键不受输入控件、引导或前景浮层阻挡。', '打开工作台设置。', at('settings:openSettings'));
  link(shell, shell.id, 'app.keys', 'app.keys', 'Ctrl+/', 'nav',
    '快捷键不受输入控件、引导或前景浮层阻挡。', '打开键盘快捷键列表。', at("help:()=>setModal('shortcuts')"));
  const sidebarShortcut = at('function toggleSidebar()');
  const keyboardSidebar = at("id==='sidebar'&&windowWidth<1180");
  for (const [from, to] of [[wide, rail], [rail, wide]]) link(shell, from, shell.id, to, 'Ctrl+B', 'nav',
    '宽窗且快捷键可用。', '切换导航宽窄，工作页和会话保持。', sidebarShortcut);
  link(shell, compact, conversationSearch, conversationSearch, 'Ctrl+B', 'nav', '窄窗且快捷键可用。', findSaved, sidebarShortcut);
  // The workbench search is an App-level dialog. The embedded conversation
  // history toolbar keeps its separate, current-conversation scope.
  drop(state('chat.panel'), '历史会话');
  const list = state(conversationSearch), archived = 'chat.history.archived';
  const body = state('chat.history.body');
  const listInput = at('data-testid="conversation-search-input" aria-label=');
  const listResults = at('data-testid="conversation-search-results"');
  const matchConversation = anchor('frontend/app/workspace-shell.mjs', 'function conversationMatches(');
  const listClose = at('onClose={closeConversationSearch}');
  const bodyToggle = at('setSearchHistoryBody(previous=>!previous)');
  const bodyView = at('<ConversationHistorySearch scope={{projectId:');
  const bodySearch = marker => anchor('frontend/features/conversations/ConversationHistory.tsx', marker);
  const closeSearch = '关闭会话搜索，保留原页面、会话及名称查询；原控件仍在时还原焦点。';
  const closeSearchShortcut = '窄窗且最上层是会话搜索弹窗，焦点未在会拦截此快捷键的编辑控件上。';
  const searchRow = at("if(modal==='conversation-search')closeConversationSearch();void chooseConversation(conversation);");
  const archiveAction = row('actions.current.archive(conversation);');
  const searchRowMenu = row('<ConversationMenu conversation={conversation} groups={groups}');
  revise(list, {label: '搜索会话', src: listInput,
    see: '会话名称或所属项目匹配的结果、可展开的归档列表，以及无匹配反馈。',
    can: '打开原会话、操作会话菜单、管理分组或按条件切换到正文搜索。'});
  revise(list, {src: listResults, see: '列表包含匹配的归档会话。',
    can: '打开或恢复所选归档会话，继续编辑关键词，或收起归档。'}, archived);
  drop(list, '搜索历史会话', '关闭历史会话', '新对话', '搜索聊天正文', '选择／新建会话');
  for (const from of [list.id, archived]) {
    link(list, from, list.id, from, '搜索会话', 'input', from === archived ? '输入改变，仍有匹配的归档会话。' : '输入改变。',
      '按会话名称或所属项目即时筛选，忽略首尾空白和大小写；不改变侧栏会话列表。', listInput);
    link(list, from, body.id, body.id, '搜索聊天正文', 'nav', '聊天正文搜索可用。',
      '切到当前计算项目的正文搜索；没有项目时限于未绑定项目的会话。', bodyToggle);
    link(list, from, 'app.return', 'app.return', '关闭 / Esc', 'close', '最上层为会话搜索，且没有行菜单占用 Escape。', closeSearch, listClose);
    link(list, from, 'app.return', 'app.return', 'Ctrl+B', 'close', closeSearchShortcut, closeSearch, keyboardSidebar);
    link(list, from, 'chat.select.editor', 'chat.select.editor', from === archived ? '选择归档会话' : '选择会话', 'nav',
      '结果行未禁用，编辑器有未保存源码且没有离开确认在途。', '先关闭会话搜索。' + confirmLeave, confirmEditor);
  }
  link(list, archived, list.id, list.id, '搜索会话', 'input', '输入改变，已无匹配的归档会话。', '更新结果并隐藏空的归档区。', listInput);
  for (const e of list.edges) for (const c of e.cases) {
    if (e.button === '搜索会话' && e.kind === 'input') c.otherSources = [matchConversation, listResults];
    if (e.button === '已归档会话') c.src = listResults;
    if (e.button === '恢复归档会话') c.src = archiveAction;
    if (e.button === '会话菜单') Object.assign(c, {src: searchRowMenu, gain: '打开原会话行的菜单；搜索弹窗保持。'});
    if (e.to === 'chat.select.existing') Object.assign(c, {src: searchRow,
      when: '结果行未禁用，编辑器无未保存源码或已确认离开。', gain: '关闭会话搜索，发起原会话选择。'});
  }
  const attentionBadge = row('<ConversationAttentionBadges activity={attention}');
  for (const from of [list.id, archived]) link(list, from, 'chat.attention.locating', 'chat.attention.locating', '会话注意力徽标', 'action',
    '原结果显示待处理徽标，目标会话仍存在且未删除中。', '关闭会话搜索；核对并定位原待处理事件，必要时先选择所指会话。', attentionBadge);
  const selectionConfirmation = state('chat.select.editor');
  drop(selectionConfirmation, '取消');
  link(selectionConfirmation, selectionConfirmation.id, 'app.return', 'app.return', '取消', 'close',
    '用户取消离开确认。', '保留原会话与未保存源码，不切换已选工作页。', confirmEditor);
  revise(body, {src: bodyView, see: '从会话搜索进入时仅查询当前项目的消息；会话内查找限于当前会话。显示正在搜索、命中片段、无结果或错误。',
    can: '编辑查询、重试或选择消息定位；工作台弹窗可切回按名称和项目查找。'});
  const bodyAnchors = {
    '输入查询': 'setQuery(event.target.value)', '编辑查询': 'setQuery(event.target.value)', '清空查询': 'if(!request.query.trim())return;',
    '查询回执成功': '.then(value=>{if(active)setObservation({request,value});})', '查询回执失败': '.catch(()=>{if(active)setObservation({request,value:null});})',
    '重试': 'onClick={()=>setAttempt(n=>n+1)}', '打开命中片段': 'onClick={()=>onOpen(anchor)}',
  };
  for (const e of body.edges) if (bodyAnchors[e.button]) for (const c of e.cases) c.src = bodySearch(bodyAnchors[e.button]);
  drop(body, '关闭历史会话', '搜索会话');
  for (const from of [body.id, 'chat.history.searching', 'chat.history.searchResults', 'chat.history.searchError']) {
    link(body, from, list.id, list.id, '搜索会话', 'close', '当前正文搜索属于工作台会话搜索弹窗。',
      '回到会话名称与项目筛选，保留上一轮名称查询；不选择会话。', bodyToggle);
    link(body, from, 'app.return', 'app.return', '关闭 / Esc', 'close', '最上层为工作台会话搜索弹窗中的正文模式。', closeSearch, listClose);
    link(body, from, 'app.return', 'app.return', 'Ctrl+B', 'close', closeSearchShortcut, closeSearch, keyboardSidebar);
  }
  drop(home, '连接计算资源');

  // Tool and resource cards are now sections of the same workspace home.
  // Keep tool detail IDs and use the original destination variants for the cards.
  const directory = state('app.tools'), directorySource = at('data-testid="tools-directory"');
  const management = at("data-testid={'tool-directory-'+group.id}");
  const resourcesOpen = 'app.home.resourcesOpen';
  retire(directory.id);
  revise(home, {
    see: '工作区首页显示「计算准备」、最近会话和运行、内联的常用工具、计算与建模、数据与分析和可展开的「算力与管理」。有保留的流程时还显示「继续工作」。',
    can: '打开连接或项目准备入口、最近记录、原流程和工具详情；展开「算力与管理」可打开管理页面。',
    src: at('className="home-page"'), mergeReason: '工具和资源目录直接显示于首页；算力与管理、任务模板与记录统计各自独立展开。',
  });
  home.variants.push({id: resourcesOpen, label: '首页 · 算力与管理已展开',
    see: '同一页显示管理入口及未置顶的队列与任务监视工具。',
    can: '打开管理页面或工具详情，或者收起本区；其他首页区块不变。', src: management});
  link(home, home.id, home.id, resourcesOpen, '算力与管理', 'nav', '首页可见，该区已收起。', '展开管理入口，不切换页面。', management);
  link(home, resourcesOpen, home.id, home.id, '算力与管理', 'close', '该区已展开。', '收起管理入口，不改变其他区块。', management);
  for (const e of directory.edges) for (const c of e.cases) {
    const tool = e.to === 'app.tool.detail', pinned = e.button.startsWith('已置顶 · ');
    const needsManagement = !tool || !pinned && c.toVariant === 'app.tool.queue';
    for (const from of needsManagement ? [resourcesOpen] : [home.id, resourcesOpen]) {
      link(home, from, e.to, c.toVariant, e.button, e.kind,
        pinned ? '该工具已置顶，卡片显示在「常用工具」。' : needsManagement ?
          (tool ? '「算力与管理」已展开，该工具未置顶。' : '「算力与管理」已展开，所选管理入口可见。') :
          '该工具未置顶，卡片显示在原分组。',
        c.gain, at(tool ? "data-testid={'open-tool-'+id}" : '{group.pages.map('));
    }
  }
  graph.semantics.composition.splice(graph.semantics.composition.findIndex(area => area.region === '助手'), 0, {
    region: '工作区页面', states: [home.id, resourcesOpen, 'app.homeStart', 'app.homeStats'],
    activeWhen: '工作区窗格可见且当前页为工作区首页。', source: directorySource,
    rule: '工具和资源卡片与最近记录共享首页；展开分组只改变本区内容，选择具体卡片才切到对应页面。',
  });
  const homeLanding = anchor('frontend/app/workspace-navigation.mjs', 'function workspaceSection(');
  for (const c of shell.edges.find(e => e.button === '工作台初始工作页').cases) {
    Object.assign(c, {src: homeLanding, when: '没有已保存页面，或原偏好指向已内联的工具目录。', gain: '显示工作区首页，包括内联工具和资源。'});
  }
  const preparationEntries = [
    ['连接集群', 'ops.chooser', '连接入口可用。', '打开已保存的 SSH 档案列表；选择具体档案后才登录。', 'home-connect-ssh'],
    ['添加 SSH 集群', 'ops.chooser.sshEditor', '连接配置和默认值已读取。', '打开新的 SSH 档案表单，等待填写及明确保存。', 'home-configure-ssh'],
    ['账号与 API', 'app.account', '首页可见。', '打开当前服务商的账号和 API 配置。', 'open-accounts'],
    ['计算环境', 'ops.environments', '作业服务在线。', '打开已登记的科学环境及配置入口。', 'home-environments'],
    ['SSH 作业服务设置', 'ops.chooser.loading', '所选 SSH 连接已认证，档案版本与当前流程目标相容。', '读取原连接和档案的作业服务设置，不开启新连接。', 'home-ssh-service'],
    ['队列设置', 'ops.cluster.queues', '当前流程已有同一服务的集群部署目标。', '带原集群标识打开集群队列设置。', 'home-queue-settings'],
  ];
  for (const [button, to, when, gain, testId] of preparationEntries) link(home, home.id, ownerOf(to).id, to, button, 'nav',
    '首页「计算准备」可见。' + when, gain, at('data-testid="' + testId + '"'));
  const resumed = at("aria-label={t('打开当前计算流程')");
  for (const c of home.edges.find(e => e.button === '打开当前计算流程').cases) c.src = resumed;
  // The sidebar still offers pinned shortcuts on other pages, not on home
  // where the cards already appear in the inline directory.
  const pinnedSidebar = at('data-testid="sidebar-pinned-tools"');
  for (const e of shell.edges.filter(e => e.button.startsWith('常用工具 · '))) for (const c of e.cases) {
    Object.assign(c, {fromVariant: wide, src: pinnedSidebar, when: '宽侧栏展开，当前未显示首页，该工具已置顶。'});
  }
  drop(home, '新建计算', '历史会话', '查看全部', '查看工具关系', '高级：原生计算草稿', '按任务开始', '记录统计与高级入口');
  const start = at("summary={t('按任务开始')}"), stats = at("summary={t('运行统计')}");
  revise(home, {see: '任务模板与已保存的计划。', can: '选择模板或打开保存的计划。', src: start}, 'app.homeStart');
  revise(home, {label: '首页 · 运行统计', see: '已读取记录的运行中、排队、成功和未知数量；未经核对时保留提示。',
    can: '查看统计或收起区块；不会修改原作业。', src: stats}, 'app.homeStats');
  for (const [id, button, src] of [['app.homeStart','按任务开始',start], ['app.homeStats','运行统计',stats]]) {
    link(home, home.id, home.id, id, button, 'nav', '此区已收起。', '在首页展开此区，不切换页面。', src);
    link(home, id, home.id, home.id, button, 'close', '此区已展开。', '收起此区，其他首页区域不变。', src);
  }
  for (const c of home.edges.find(e => e.button === '已保存计划行').cases) c.src = at('className="saved-plans"');

  // Engine-specific draft preparation survives; global creation does not.
  const raw = state('app.raw'), rawDirty = 'app.rawDirty', rawStale = 'app.rawStale';
  for (const owner of graph.states) if (!['app.raw','app.tool.detail','work.training'].includes(owner.id)) {
    owner.edges = owner.edges.filter(edge=>edge.to!==raw.id);
  }
  const toolPage = marker => anchor('frontend/features/workflows/Workflows.tsx', marker);
  const toolDetails = state('app.tool.detail');
  const toolActions = '固定工具、打开关联任务或已接入的功能；有已接入引擎的工具可准备该引擎的高级草稿，不会提交作业。';
  Object.assign(toolDetails, {can: toolActions, src: toolPage('className="page tool-page"')});
  for (const variant of toolDetails.variants) variant.can = variant.id === 'app.tool.hamiltonian'
    ? '打开 HotHam 的数据集生成、模型训练、独立评估、哈密顿量重构或能带与 DOS 草稿；打开本身不准备快照。' : toolActions;
  const draftReady = '作业服务已连接、会话和页面仍匹配，且无选择操作在途。';
  const opensDraft = '仅打开已选引擎的高级草稿；会话项目及请求标识保持不变。';
  for (const edge of toolDetails.edges) for (const c of edge.cases) {
    if (edge.button === '固定到常用工具') c.src = toolPage('data-testid="pin-tool"');
    else if (edge.button === '打开已接入功能') c.src = toolPage('onClick={()=>onNavigate(tool.page)}');
    else if (edge.to === 'work.workflow') c.src = toolPage('className="tool-task-links"');
    else if (edge.to === raw.id) Object.assign(c, {
      src: toolPage(c.fromVariant === 'app.tool.hamiltonian' ? "id==='hamiltonian'?<div" : 'className="tool-direct"'),
      when: (c.fromVariant === 'app.tool.hamiltonian' ? '当前 HotHam 动作可用。' : '已展开高级引擎列表且所选引擎可用。') + draftReady,
      gain: opensDraft, otherSources: [at('function openToolDraft(')],
    });
  }
  for (const tool of ['md','training','pygas']) {
    const id = 'app.tool.' + tool;
    link(toolDetails, id, toolDetails.id, id, '直接准备引擎输入（高级）', 'input', '此工具有已接入的引擎。',
      '展开或收起具体引擎按钮；只展开不会准备草稿。', toolPage('className="tool-direct"'));
  }
  const training = state('work.training');
  training.edges = training.edges.filter(e=>e.to!==raw.id);
  const trainingEngine = at('onClick={()=>openToolDraft(engine)}');
  for (const [button, engines] of [['训练','NEP 或 HotPP 训练'], ['独立测试','NEP 或 HotPP 评估'], ['导出','HotPP 导出']]) {
    link(training, training.id, raw.id, raw.id, button, 'nav', engines + '入口可用。' + draftReady, opensDraft, trainingEngine);
  }
  revise(training, {src: at('className="page training-page"'), see: '已有训练运行、对话提示和 NEP / HotPP 的引擎草稿按钮。',
    can: '打开已有记录，或选具体引擎准备训练、独立测试和适用的导出；准备草稿不提交作业。'});
  const draftModal = at('data-testid="tool-native-draft"'), draftJson = at('value={runJson}'), applyJson = at('function applyRunJson(');
  const draftConfirm = at('data-testid="confirm-native-draft"'), draftCurrent = at('function nativeDraftIsCurrent(');
  revise(raw, {src:draftModal, see:'选定且锁定的引擎、名称、环境、GPU、时长及 JSON 输入。',
    can:'编辑允许的字段；没有未应用的修改时可明确确认，生成仅供核对的输入快照与草稿。'});
  revise(raw, {src:draftJson, see:'JSON 有未应用的更改；不合法或改变原引擎、项目、请求标识时显示错误。',
    can:'修正或应用 JSON；不会因编辑或应用而发送准备请求。'}, rawDirty);
  raw.variants.push({id:rawStale,label:'高级草稿 · 原范围变化',src:draftCurrent,
    see:'原会话、作业服务或页面已变化，准备按钮不可用。',can:'关闭并从具体引擎入口重新打开，不跨会话转移旧草稿。'});
  for (const edge of raw.edges) for (const c of edge.cases) {
    if(edge.button==='编辑完整任务描述') Object.assign(c,{src:draftJson,when:'草稿可编辑且没有请求在途。',gain:'保留输入更改，等待应用；禁用创建快照。'});
    else if(edge.button==='应用 JSON') Object.assign(c,{src:applyJson,when:c.toVariant===raw.id?'JSON 是对象，且引擎、会话项目和请求标识不变。':'JSON 无效或更改了固定的引擎、会话项目或请求标识。'});
    else if(edge.button==='创建输入快照与草稿') Object.assign(c,{src:draftConfirm,when:'用户明确确认；JSON 已应用，原会话、页面和作业服务仍匹配，且没有重复请求在途。',gain:'只准备授权输入的快照与草稿；成功后打开同一记录供审阅，不验证或提交计算。'});
    else if(edge.button==='关闭 / Esc') c.src=at('onClose={closeToolDraft}');
  }
  link(raw, raw.id, raw.id, raw.id, '创建输入快照与草稿', 'action', '原范围仍匹配，但准备请求返回失败。',
    '保留模态和原草稿输入，显示同一操作编号；不重提作业。', at('async function prepareNativeDraft('));
  for (const from of [raw.id, rawDirty]) link(raw, from, raw.id, rawStale, '原范围变化', 'auto',
    '原会话、页面或作业服务范围失效。', '停用准备，不将迟到回执应用到不同会话。', draftCurrent);
  link(raw, rawStale, 'app.return', 'app.return', '关闭 / Esc', 'close', '无请求在途。', '关闭模态；可从引擎入口重新打开。', at('onClose={closeToolDraft}'));
  for (const c of training.edges.find(e => e.to === 'work.run').cases) c.src = at('<RunTable items={trainingRuns}');
  for (const c of training.edges.find(e => e.to === 'work.review').cases) c.src = at('<RunTable items={trainingRuns}');

  drop(home, '最近会话行');
  const recentChat = at('const listedInSidebar=');
  link(home, home.id, 'chat.select.existing', 'chat.select.existing', '最近会话行', 'nav',
    '该会话是首页最近四条非归档会话之一，未与「继续工作」或可见侧栏重复，此行可用且不需确认未保存源码或已确认离开。',
    '请求打开该已保存会话。', recentChat);
  link(home, home.id, 'chat.select.editor', 'chat.select.editor', '最近会话行', 'nav',
    '最近会话行可操作，且编辑器有未保存源码并无在途确认。', confirmLeave, confirmEditor);
  link(home, home.id, home.id, home.id, '最近会话与侧栏去重', 'auto',
    '同一会话已在当前可见的侧栏中提供可操作行。', '首页只保留该会话的文字摘要，使用侧栏行打开。', recentChat);

  // The dock is an independent visibility region, not a page or a job list.
  // Terminal internals and their operation mappings are maintained by the resource model.
  const bottom = graph.semantics.composition.find(area => area.region === '底部');
  const dockPreference = anchor('frontend/app/workspace-shell.mjs', "return read('studio.terminalExpanded')==='true'");
  Object.assign(bottom, {
    states: ['term.hidden', 'term.main'], source: dock,
    activeWhen: '由终端展开偏好和工作区窗格可见性决定。',
    rule: '未保存终端展开偏好时默认折叠；旧队列的展开偏好和高度不打开终端。收放只改变显示，不开启、移交或结束连接。作业从「运行记录」或其他记录入口查看。',
  });
  graph.semantics.regions = graph.semantics.regions.map(region => region === '底部终端或队列' ? '底部终端' : region);
  retire('app.queue');
  drop(shell, '打开源码', '终端');
  drop(commands, '切换底部面板');
  link(shell, shell.id, 'term.main', 'term.main', '恢复终端展开偏好', 'auto',
    '保存的终端展开偏好为开启，且工作区窗格可见。', '显示终端并读取原会话列表，不发起新登录。', dockPreference);
  link(shell, shell.id, 'term.main', 'term.main', 'Ctrl+J', 'nav',
    '快捷键可用，当前只显示对话窗格。', '切到工作区窗格并展开终端，仍留在原工作区页面。', at('function toggleBottomPanel()'));
  const commandShortcuts = at('shortcutActions[id]();}}');
  const dockCommand = '切换底部终端面板';
  for (const [to, kind, when, gain] of [
    ['term.main', 'nav', '命令匹配且可用；终端收起或当前只显示对话窗格。', '关闭命令面板并展开终端；必要时切到工作区窗格。'],
    ['term.hidden', 'close', '命令匹配且可用；工作区窗格和终端均显示。', '关闭命令面板并收起终端；现有连接保持。'],
  ]) link(commands, commands.id, to, to, dockCommand, kind, when, gain, commandShortcuts);

  // Opening a file moved to the command palette; the editor and its save
  // actions remain available after the native chooser returns a file.
  const editor = state('work.editor');
  const editorSource = at('className="editor-workspace"');
  revise(editor, {src: editorSource, can: '编辑已打开的文件、写入授权项目输入或另存到 Windows；可从「搜索与命令」另选文件。'});
  drop(editor, '打开源码');
  link(commands, commands.id, editor.id, editor.id, '打开源码', 'action',
    '命令与查询匹配且可用；系统选择器返回有效文件，未保存内容已获确认或无需替换。',
    '关闭命令面板，并把选中的本机文件读入源码编辑器；取消或读取失败时不替换编辑内容。', at("closePalette();void openEditorFile();"));
  const editorControls = {
    '文件路径 / 源码': at('aria-label={tr(\'文件路径\')}'),
    '保存到项目输入': at("operationFailed('editor.save-project-input'"),
    '另存到 Windows': at("operationFailed('editor.save-windows'"),
    '离开 / 替换内容': at('async function confirmReplace('),
    '显示证据选取': at('editor.id&&!editorDirty&&<EvidenceSelection'),
  };
  for (const e of editor.edges) if (editorControls[e.button]) for (const c of e.cases) c.src = editorControls[e.button];

  // Recent activity, run records and command results read the same original
  // record, but keep each visible entry and the reporting operation it uses.
  const recentRun = at('data-job-key={job.key}');
  const jobs = anchor('frontend/features/runs/JobsPage.tsx', 'onOpen(job)');
  const commandRecords = at("openJob(job,'commands')");
  const localReview = '来源可读取，收到同一记录；为可编辑的独立草稿或就绪记录。';
  const localDetail = '来源可读取，收到同一记录；为只读、绑定流程或不是草稿及就绪状态。';
  const clusterRecord = '该行的原集群来源可读取，来源仍与当前选择一致。';
  for (const [owner, local, cluster, src, visible] of [
    [state('app.runs'), '本地运行条目', '集群运行条目', jobs, ''],
    [commands, '匹配的本地运行', '匹配的集群运行', commandRecords, '作业名称匹配并位列前八条可见结果，命令可用。'],
  ]) {
    drop(owner, local, cluster);
    link(owner, owner.id, 'work.run', 'work.run', local, 'nav', visible + localDetail, '打开原本地运行详情。', src);
    link(owner, owner.id, 'work.review', 'work.review', local, 'nav', visible + localReview, '打开原记录的「审阅计算参数」。', src);
    link(owner, owner.id, 'ops.clusterRun', 'ops.clusterRun.loading', cluster, 'nav', visible + clusterRecord, '打开该条目，读取原集群运行记录。', src);
  }
  drop(home, '最近本地作业行', '最近本地草稿行', '最近集群作业行');
  const recentVisible = '记录位列首页最近五条。';
  link(home, home.id, 'work.run', 'work.run', '最近本地作业行', 'nav', recentVisible + localDetail, '打开原本地运行详情。', recentRun);
  link(home, home.id, 'work.review', 'work.review', '最近本地草稿行', 'nav', recentVisible + localReview, '打开原记录的「审阅计算参数」。', recentRun);
  link(home, home.id, 'ops.clusterRun', 'ops.clusterRun.loading', '最近集群作业行', 'nav', recentVisible + clusterRecord, '打开该条目，读取原集群运行记录。', recentRun);

  const commandDialog = at('data-testid="workspace-command-search" aria-label=');
  const commandPages = at('{sections.filter('), commandTools = at('{tools.filter(tool=>matchesCommand(');
  const commandChats = at("key={'conversation:'+conversation.id} disabled={paletteBlocked}");
  const conversationCommand = marker => anchor('frontend/features/conversations/ConversationCommands.tsx', marker);
  const keyboard = state('app.keys'), keysDialog = at('data-testid="workspace-shortcuts"');
  revise(keyboard, {src: keysDialog});
  for (const e of keyboard.edges) for (const c of e.cases) c.src = modal;
  revise(commands, {
    see: '匹配的页面、工具、会话、运行记录和命令；同一弹窗可从设置或 Ctrl+K 打开。',
    can: '按关键词选择结果，打开源码、查看快捷键或保存当前工作台图像。', src: commandDialog,
  });
  commands.edges = commands.edges.filter(e => !(e.button === '工作区' && e.to === 'work.task') &&
    !(e.button === '匹配的会话' && e.to === 'chat.panel'));
  drop(commands, '新建计算任务', '显示会话列表', '切换会话侧栏', '打开设置', '新对话');
  link(commands, commands.id, 'chat.select.new', 'chat.select.new', '新对话', 'nav',
    '匹配新对话命令，当前没有阻挡操作，且不需确认未保存源码或已确认离开。', '关闭命令面板。' + freshChat, conversationCommand('owner.onDismiss()'));
  link(commands, commands.id, conversationSearch, conversationSearch, '搜索会话', 'nav',
    '匹配会话搜索命令且当前允许操作。', '关闭命令面板。' + findSaved, conversationCommand('owner.onDismiss()'));
  for (const e of commands.edges) for (const c of e.cases) {
    if (e.button === '键盘快捷键') c.src = commandShortcuts;
    else if (e.button === '连接计算资源…') Object.assign(c, {
      src: at('computeConnectionCommandMatches(paletteSearch)&&'), when: '连接命令与查询匹配，当前没有阻挡操作。', gain: '关闭命令面板并打开保存的 SSH 连接列表；不会自动登录。',
    });
    else if (e.button === '关闭 / Esc') c.src = at("title={t('搜索与命令')} onClose={closePalette}");
    else if (e.button === '搜索输入') c.src = commandDialog;
    else if (e.button === '保存当前工作台图像…') c.src = anchor('frontend/features/diagnostics/WorkbenchImageCommand.tsx', 'data-testid="save-workbench-image"');
    else if (e.button === '匹配的会话') Object.assign(c, {src: commandChats,
      when: '会话名称或所属项目匹配、记录在前八条结果中、命令可用；未保存的源码须先确认离开。',
      gain: '关闭命令面板，发起对原会话的选择请求。', otherSources: [matchConversation],
    });
    else if (e.button === '选择／新建会话') Object.assign(c, {src: confirmEditor,
      when: '命令可操作，编辑器有未保存源码且没有离开确认在途。', gain: '先关闭命令面板。' + confirmLeave,
    });
    else if (['app.home','app.packages','app.relations','app.runs','work.bias','work.training','work.assets','ops.resources',
      'ops.environments','work.deploy_index','ops.cluster','app.skills','app.tool.detail'].includes(e.to)) {
      Object.assign(c, {src: e.to === 'app.tool.detail' ? commandTools : commandPages,
        when: '该页面或工具匹配搜索，当前没有阻挡操作；若有未保存源码，须先确认离开。'});
      if (e.to === home.id) c.gain = '关闭命令面板，打开带工具和资源区的工作区首页。';
    }
  }
  for (const [from, to] of [[wide, rail], [rail, wide]]) link(commands, commands.id, shell.id, to,
    '切换会话侧栏', 'nav', from === wide ? '匹配命令，宽侧栏已展开。' : '匹配命令，宽窗导航已收起。',
    '关闭命令面板，切换侧栏宽窄；当前工作页不变。', commandShortcuts);
  link(commands, commands.id, conversationSearch, conversationSearch, '切换会话侧栏', 'nav',
    '匹配命令，当前宽度小于 1180 像素。', '关闭命令面板。' + findSaved, commandShortcuts);
  link(commands, commands.id, settings.id, settings.id, '设置', 'nav', '匹配设置命令并允许操作。', '打开工作台设置。', commandShortcuts);
  link(shell, shell.id, commands.id, commands.id, 'Ctrl+K', 'nav', '快捷键可用，未被引导或其他模态阻挡。', '直接打开搜索与命令。', at('search:()=>{if(command)'));
  link(commands, commands.id, 'app.return', 'app.return', 'Ctrl+K', 'close',
    '命令面板当前打开并允许快捷键。', '关闭命令面板；不执行任何结果。', at('search:()=>{if(command)'));

  const openLayout = at('className="workspace-layout-menu"');
  const shellControls = {
    '选择计算项目': ['data-testid="open-project-selector"', '当前工作台工具栏可见。'],
    '软件更新': ['<div className="brand">', '通过标题栏的版本控件。'],
    '新手引导': ['data-testid="open-setup-guide"', '已读取引导信息且没有冲突弹窗。'],
    '布局': ['className="workspace-layout-menu"', '工作区工具栏可交互。'],
    '刷新': ["refreshSelectedRecords(true):refresh(true,true)", '当前记录来源允许读取，且没有刷新在途。'],
    '对话': ['data-testid="show-agent"', '当前工具栏显示窗格切换。'],
    '动态页面对象缺失': ['{entityMissing&&', '目标页面对应的对象还未读取或不存在。'],
  };
  for (const e of shell.edges) if (shellControls[e.button]) for (const c of e.cases) {
    const [marker, when] = shellControls[e.button];
    Object.assign(c, {src: at(marker), when});
  }
  const theme = shell.edges.find(e => e.button === '切换主题');
  for (const c of theme.cases) Object.assign(c, {fromVariant: wide, toVariant: wide,
    when: '宽侧栏已展开，主题按钮可操作。', src: at("operationFailed('workbench.switch-theme'")});
  drop(shell, '账号与 API');
  for (const variant of [wide, rail, compact]) link(shell, variant, 'app.account', 'app.account', '账号与 API', 'nav',
    '当前未显示首页，导航中的账号入口可用。', '打开当前服务商的账号与 API 配置。', variant === wide ?
      at('className="icon-button sidebar-accounts"') : at("data-testid={sidebarExpanded?undefined:'open-accounts'}"));
  const update = anchor('frontend/features/settings/SoftwareUpdate.tsx', 'className="update-trigger"');
  for (const variant of [wide, rail, compact]) {
    link(shell, variant, 'app.updates', 'app.updateBusy', '检查更新', 'nav',
      '导航上的更新入口显示「检查更新」，且当前阶段允许检查。', '打开软件更新并检查发布清单。', update);
    link(shell, variant, 'app.updates', 'app.updateBusy', '更新', 'nav',
      '导航上的更新入口显示「更新」，已有可处理的更新且未启用自动更新。', '打开软件更新，并请求下载或安装当前更新。', update);
  }
  const imageDialog = at("title={t('工作台图像已保存')}");
  const image = state('app.image');
  revise(image, {src: imageDialog});
  for (const e of image.edges) for (const c of e.cases) c.src = imageDialog;
  revise(state('app.missing'), {src: at('{entityMissing&&')});
  for (const c of state('app.missing').edges.find(e => e.button === '返回工作台').cases) c.src = at('{entityMissing&&');
  drop(shell, '工作区 / 并排显示');
  link(shell, shell.id, shell.id, shell.id, '工作区', 'action', '工具栏显示窗格切换。',
    '切到当前工作区窗格，不改变已选页面。', at('data-testid="show-workspace"'));
  link(shell, shell.id, shell.id, shell.id, '并排显示', 'action', '当前宽度允许并排且工具栏显示此选项。',
    '并排显示当前工作区和对话，保留两侧原内容。', at('data-testid="show-split-panels"'));
  revise(layout, {src: openLayout});
  for (const [label, testId] of [['对话优先', 'priority-chat'], ['流程优先', 'priority-workflow']]) {
    for (const c of layout.edges.find(e => e.button === label).cases) c.src = at('data-testid="' + testId + '"');
  }
  link(layout, layout.id, shell.id, shell.id, 'Escape', 'close', '布局菜单已展开。', '菜单收起，焦点回到「布局」。', openLayout);

  const expand = at('data-testid="expand-assistant"');
  revise(state('chat.panel.hidden'), {src: expand});
  for (const e of shell.edges.filter(e => e.button === '切换 Agent 面板')) {
    const hidden = e.to === 'chat.panel.hidden';
    e.button = hidden ? '收起助手' : '展开助手';
    for (const c of e.cases) Object.assign(c, hidden ? {
      src: agent('onClick={onCollapse}'), when: '助手可见并提供收起入口。',
    } : {src: expand, when: '助手已收起，工作区工具栏显示恢复入口。'});
  }
  graph.semantics.composition.find(area => area.region === '助手').source = at('className="workspace-panels"');

  revise(state('chat.decision.input'), {
    src:agent('data-testid="agent-question-request"'),
    see:'当前请求的原因、命令或可见参数，以及待提交回执。超出工作区边界的高危操作以红色警示展示目标路径、触发原因与影响范围。',
    can:'按请求类型编辑允许修改的参数，选择实际可用的权限范围，或明确接受、拒绝请求；高危操作须明确确认。',
  });
  revise(state('chat.workspaceApproval.input'), {
    src:anchor('frontend/features/conversations/TerminalWorkspaceApproval.tsx','data-testid="terminal-workspace-approval"'),
    see:'资源、远端总工作区、执行目录、涉及路径和命令，以及提交进度或错误。越界或破坏性命令以红色警示展示目标路径、触发原因与影响范围。',
    can:'请求有效且属于当前会话和终端时，可明确确认或拒绝；回执失败时可在有效期内重试。',
  });

  const provider = state('chat.provider.disconnected');
  for (const e of provider.edges.filter(e => e.button === '需要账号登录')) for (const c of e.cases) {
    if (e.to === 'app.account') Object.assign(c, {
      when: '用户显式连接当前服务商，收到同一服务商的登录回执，或账号读取确认未配置。',
      gain: '直接打开原服务商的账号与 API 配置。',
      src: agent("if(showLogin&&'loginRequired' in connection")
    });
    else Object.assign(c, {
      when: '后台尝试缺少认证，或显式连接失败但未确认原账号缺少凭据。',
      gain: '保留原对话和草稿，显示真实配置或连接反馈。',
      src: agent('if(showLogin&&authError)')
    });
  }

  const native = state('app.window');
  const nativeAt = action => anchor('desktop/main.mjs', "if(action==='" + action + "')");
  revise(native, {label: '原生窗口状态', see: '窗口可以最大化、最小化或关闭。最小化和关闭后没有可见的应用内容区。',
    can: '最大化的窗口可还原，最小化的窗口可由系统恢复；关闭结束当前窗口。', src: nativeAt('maximize')});
  Object.assign(native.variants[0], {label: '窗口最大化或还原', see: '同一工作台随原生窗口尺寸重排。', can: '点击标题栏最大化或还原，继续操作当前页。'});
  native.variants.push({id: 'app.window.minimized', label: '窗口已最小化', see: 'Windows 任务栏保留应用入口。工作台内容区不可见。', can: '从任务栏恢复原有窗口。', src: nativeAt('minimize')});
  native.variants.push({id: 'app.window.closed', label: '窗口已关闭', see: '当前窗口的渲染器已退出。', can: '再次启动应用会进入新的工作台会话。', src: nativeAt('close')});
  for (const e of shell.edges.filter(e => e.to === native.id)) {
    const id = e.button === '最小化' ? 'minimized' : e.button === '关闭' ? 'closed' : '';
    const variant = native.variants.find(v => v.id === (id ? native.id + '.' + id : native.id));
    for (const c of e.cases) Object.assign(c, {toVariant: variant.id, src: variant.src, gain: variant.see});
  }
  native.edges = [];
  link(native, 'app.window.minimized', shell.id, shell.id, '从任务栏恢复', 'nav', '原窗口仍在运行。', '恢复原窗口并显示上次的工作台状态。', nativeAt('minimize'));
  link(native, native.id, shell.id, shell.id, '最大化或还原', 'nav', '窗口可见且已最大化。', '恢复原窗口尺寸，当前页面不变。', nativeAt('maximize'));
}
