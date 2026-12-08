import {readFileSync} from 'node:fs';

export function reviseShell(graph) {
  const lines = readFileSync(new URL('../../frontend/app/App.tsx',import.meta.url),'utf8').split(/\r?\n/);
  const at = text => {
    const i = lines.findIndex(line => line.includes(text));
    if (i<0) throw Error('Missing shell control: '+text);
    return 'frontend/app/App.tsx:'+(i+1);
  };
  const state = id => graph.states.find(s=>s.id===id);
  const setupAccount=state('setup.account'),modelEdit=state('app.modelEdit');
  setupAccount.see='当前服务商的配置及错误。账号已配置、没有未保存修改且没有待处理操作时，底部的「完成」在深浅主题切换时保持可读。';
  modelEdit.can='编辑服务和模型，保存配置或单独测试模型。弹窗内完成配置后，可用底部的「完成」退出。';
  const shell=state('app.shell'),home=state('app.home'),commands=state('app.commands'),tools=state('app.tools');
  const toggle=at('data-testid="toggle-navigation"'),dock=at('data-testid="toggle-bottom-panel"');
  shell.see = '标题栏、当前工作区、主导航、助手与底部面板。宽窗可用固定在标题栏的同一按钮收放导航。';
  shell.src=toggle;
  Object.assign(shell.variants[0],{see:shell.see,src:toggle});
  for (const node of [shell,commands]) {
    node.edges = node.edges.filter(e=>!(e.button==='工作区' && e.to==='work.task'));
    const homeEntry = node.edges.find(e=>e.button==='工作区');
    for (const c of homeEntry.cases) Object.assign(c,{when:'对应导航或命令入口可用。',gain:'打开首页，可在「继续工作」区访问已保留的流程。',src:at(node===shell?'className="primary-navigation"':'{sections.filter(')});
  }
  home.edges = home.edges.filter(e=>!['查看全部','历史会话'].includes(e.button));
  for(const e of home.edges.filter(e=>e.button.startsWith('最近'))) for(const c of e.cases){
    c.when=e.button==='最近会话行'?'这条会话未在当前可见侧栏列出。':'当前底部队列未显示此作业，且记录来源可读取。';
    c.src=at(e.button==='最近会话行'?'const listedInSidebar=':'const listedInQueue=');
  }
  shell.edges=shell.edges.filter(e=>e.button!=='展开导航 / 收起导航');
  const wide='app.shell.wide',rail='app.shell.rail',compact='app.shell.compact';
  for(const [id,label,see,can] of [
    [wide,'宽窗 · 导航已展开','宽侧栏显示导航目的地和会话，标题栏左侧为收起按钮。','收起导航后可在原位置再次展开。'],
    [rail,'宽窗 · 导航已收起','窄图标栏显示目的地，标题栏原处为展开按钮。','展开导航、打开历史会话、连接计算资源或直接前往页面。'],
    [compact,'窄窗 · 图标导航','窗口宽度不足 1180 像素，图标栏中提供历史会话和通用算力连接入口。','连接计算资源、打开历史会话或在工作区与对话间切换。']
  ]) shell.variants.push({id,label,see,can,src:toggle});
  function edge(owner,from,toOwner,to,button,kind,when,gain,src) {
    let e=owner.edges.find(e=>e.to===toOwner&&e.kind===kind&&e.button===button);
    if(!e)owner.edges.push(e={to:toOwner,button,kind,cases:[]});
    e.cases.push({fromVariant:from,toVariant:to,when,gain,src});
  }
  const homeStart = at('className="home-section home-preparation"');
  Object.assign(home,{
    see:'工作区首页显示新对话、新建计算、最近记录，以及「计算准备」区的「连接集群」和「添加 SSH 集群」。',
    can:'在「计算准备」选择已保存的 SSH 集群，或直接打开添加 SSH 集群表单。还能打开会话和当前可用的提交前置设置。',
    src:homeStart,
    mergeReason:'入口使用同一个工作区首页；资源状态只决定附加操作是否适用，模板和统计是独立折叠区。'
  });
  Object.assign(home.variants[0],{see:home.see,can:home.can,src:homeStart});
  const chooser=state('ops.chooser'),sshOnly='ops.chooser.sshOnly',sshEntry=at('data-testid="home-connect-ssh"');
  chooser.variants.push({id:sshOnly,label:'只显示 SSH 集群',see:'保存的 SSH 档案、导入与手动填写入口。',
    can:'选择原保存档案登录或查看，或者配置新连接。',src:sshEntry});
  chooser.mergeReason='通用列表与仅 SSH 的列表复用同一选择器、档案读取和回执；过滤不会选择或登录任何档案。';
  for(const e of chooser.edges){
    if(e.to==='ops.chooser.wslEditor'||e.to==='ops.wsl')continue;
    for(const c of [...e.cases].filter(c=>c.fromVariant==='ops.chooser')){
      e.cases.push({...c,fromVariant:sshOnly,toVariant:c.toVariant==='ops.chooser'?sshOnly:c.toVariant});
    }
  }
  const connectEntry=at("aria-haspopup=\"dialog\" onClick={openComputeResources} loading={connecting}");
  const shellConnect=shell.edges.find(e=>e.button==='连接计算资源'&&e.to===chooser.id);
  if(!shellConnect)throw Error('Missing shell compute connection entry');
  const railConnect=at('data-testid="rail-connect-compute"');
  const sidebarConnect=at("'aria-label':t('连接计算资源'),onClick:openComputeResources");
  const noPageEntry='当前可见页面未提供通用算力连接入口';
  const openWithoutConnecting='打开通用计算资源选择器并读取保存的档案。选择资源之前不会启动登录、保存档案或提交作业。';
  shellConnect.cases=[
    {fromVariant:wide,toVariant:chooser.id,when:'宽侧栏已展开，'+noPageEntry+'。',gain:openWithoutConnecting,src:sidebarConnect},
    ...[rail,compact].map(fromVariant=>({fromVariant,toVariant:chooser.id,
      when:(fromVariant===rail?'宽窗导航已收起，':'窄窗显示图标栏，')+noPageEntry+'。',
      gain:openWithoutConnecting,src:railConnect})),
  ];
  edge(home,'app.home','chat.select.new','chat.select.new','新对话','nav','首页可见。','开始准备普通对话，收到选择回执后可编辑草稿。',at('data-testid="new-conversation" aria-keyshortcuts'));
  edge(home,'app.home',chooser.id,sshOnly,'连接集群','nav','工作区首页可见，入口位于「计算准备」区。','打开仅显示 SSH 的已保存连接列表。选中原档案才按对应方式登录或查看连接。',sshEntry);
  edge(home,'app.home','ops.chooser.sshEditor','ops.chooser.sshEditor','添加 SSH 集群','nav','工作区首页可见，入口位于「计算准备」区；连接默认值读取成功。','从首页直接打开新 SSH 档案表单，等待填写连接名称、SSH 主机、用户名和登录方式。保存或登录由表单内操作决定。',at('data-testid="home-configure-ssh"'));
  edge(home,'app.home','app.account','app.account','账号与 API','nav','首页可见。','打开当前服务商的账号和 API 配置。',at('data-testid="open-accounts" aria-haspopup'));
  edge(home,'app.home','ops.environments','ops.environments','计算环境','nav','作业服务在线。','打开已登记的科学环境及配置入口。',at('data-testid="home-environments"'));
  edge(home,'app.home','ops.chooser.service','ops.chooser.service','SSH 作业服务设置','nav','已核对所选 SSH 连接的身份，且与当前流程目标相容。','打开此连接原档案的作业服务设置。',at('data-testid="home-ssh-service"'));
  edge(home,'app.home','ops.cluster.queues','ops.cluster.queues','队列设置','nav','当前流程已有原服务的集群部署目标。','带原集群标识打开队列分区。',at('data-testid="home-queue-settings"'));
  for (const e of home.edges.filter(e=>e.button==='连接计算资源'))for (const c of e.cases)Object.assign(c,{
    when:'工作区首页可见，作业服务未连通，且当前没有已核对在线的 SSH 连接或托管资源摘要。',
    gain:'打开通用计算资源选择器，可选择 SSH 或本地 WSL。',
    src:connectEntry,
  });
  const providerSource='frontend/features/conversations/Agent.tsx';
  const providerLines=readFileSync(new URL('../../'+providerSource,import.meta.url),'utf8').split(/\r?\n/);
  const providerAt=needle=>providerSource+':'+(providerLines.findIndex(line=>line.includes(needle))+1);
  const provider=state('chat.provider.disconnected');
  for(const e of provider.edges.filter(e=>e.button==='需要账号登录'))for(const c of e.cases){
    if(e.to==='app.account')Object.assign(c,{
      when:'用户显式连接当前服务商，收到同一服务商的登录回执，或账号读取确认未配置。',
      gain:'直接打开原服务商的账号与 API 配置。',
      src:providerAt("if(showLogin&&'loginRequired' in connection")
    });
    else Object.assign(c,{
      when:'后台尝试缺少认证，或显式连接失败但未确认原账号缺少凭据。',
      gain:'保留原对话和草稿，显示真实配置或连接反馈。',
      src:providerAt('if(showLogin&&authError)')
    });
  }
  const decision=state('chat.decision.input');
  const decisionCard=providerAt('data-testid="agent-question-request"');
  decision.src=decisionCard;
  decision.see='当前请求的原因、命令或可见参数，以及待提交回执的状态；超出工作区边界的高危操作审批会以红色警示卡展示目标路径、触发原因与影响范围。';
  decision.can='按请求类型编辑允许修改的参数，明确接受（高危操作显示「确认执行高危操作」）、拒绝或选定实际可用的权限范围。';
  Object.assign(decision.variants[0],{
    src:decisionCard,
    see:'原因、命令、参数，或高危操作的目标路径、触发原因与影响范围；根据请求类型显示按钮',
    can:'提交明确决定、编辑允许修改的参数或确认/拒绝高危操作',
  });
  const terminalSource='frontend/features/conversations/TerminalWorkspaceApproval.tsx';
  const terminalLines=readFileSync(new URL('../../'+terminalSource,import.meta.url),'utf8').split(/\r?\n/);
  const terminalAt=needle=>terminalSource+':'+(terminalLines.findIndex(line=>line.includes(needle))+1);
  const workspaceApproval=state('chat.workspaceApproval.input');
  const workspaceApprovalCard=terminalAt('data-testid="terminal-workspace-approval"');
  workspaceApproval.src=workspaceApprovalCard;
  workspaceApproval.see='具体资源、远端总工作区、执行目录、涉及路径和命令，以及提交进度或错误；越界或破坏性命令以红色高危审批卡展示目标路径、触发原因与影响范围。';
  workspaceApproval.can='在请求有效且属于当前会话和终端时明确确认（高危操作显示「确认执行高危操作」）或拒绝。回执失败时可在有效期内重试。';
  Object.assign(workspaceApproval.variants[0],{
    src:workspaceApprovalCard,
    see:'原因、资源、远端总工作区、执行目录、涉及路径和实际命令，高危时附加目标路径、触发原因与影响范围',
    can:'确认执行所列操作（高危时为确认执行高危操作）或拒绝',
  });
  for(const [from,to,label,visible] of [[wide,rail,'收起导航','图标栏'],[rail,wide,'展开导航','宽侧栏']]) {
    edge(shell,from,shell.id,to,label,'action','窗口宽度至少 1180 像素，工作台可交互。','同一标题栏按钮切换为反向动作并保留焦点，显示'+visible+'。',toggle);
    edge(shell,'app.shell',shell.id,from,'按窗口宽度和导航偏好显示','auto','窗口宽度至少 1180 像素，当前偏好为'+(from===wide?'展开。':'收起。'),'显示'+(from===wide?'宽侧栏。':'图标栏。'),toggle);
  }
  edge(shell,'app.shell',shell.id,compact,'按窗口宽度和导航偏好显示','auto','窗口宽度低于 1180 像素。','仅显示图标栏。',toggle);
  edge(shell,compact,'chat.history.list','chat.history.list','历史会话 / Ctrl+B','nav','工作台可见，当前无前景弹窗。','打开历史会话；关闭后可继续使用原入口。',at('function toggleSidebar()'));
  edge(shell,'app.shell','app.queue','app.queue','展开底部面板','nav','工作区可见，队列是上次选中的底部分区。','在同一横条上展开队列，保留折叠开关。',dock);
  const closeQueue=state('app.queue').edges.find(e=>e.button==='收起');
  if(closeQueue){closeQueue.button='收起底部面板';for(const c of closeQueue.cases)Object.assign(c,{src:dock,gain:'保留底部面板的开关和上次选中分区。'});}
  const layout=state('app.layout');
  edge(layout,'app.layout','app.shell','app.shell','Escape','close','布局菜单已展开。','菜单收起，焦点回到「布局」。',at('className="workspace-layout-menu"'));
  const management=at("data-testid={'tool-directory-'+group.id}");
  edge(tools,'app.tools',tools.id,'app.tools','算力与管理','nav','正在查看工具目录。','展开或收起管理入口。',management);
  for(const e of tools.edges)for(const c of e.cases){
    if(e.button.startsWith('已置顶 · '))Object.assign(c,{when:'此工具已置顶，在常用区显示。',src:at('visibleTools.map(')});
    else if(e.to==='app.tool.detail')Object.assign(c,{when:'此工具未置顶，在原分组显示；可折叠分组须已展开。',src:at('visibleTools.map(')});
  }
  graph.semantics.composition[0].source=toggle;
  graph.semantics.composition[0].rule='宽窗标题栏开关原地切换宽侧栏与图标栏；窄窗的历史按钮或 Ctrl+B 打开会话列表。工作区的页面和底部面板是并列区域。';
  const dockTab=at('aria-controls="workspace-queue"'),queueRow=at('<div id="workspace-queue"'),sourceButton=at('onClick={()=>void openEditorFile()}');
  const currentSource={
    1480:dockTab,1259:at('data-testid="expand-assistant"'),1290:at('function openHistory()'),1360:at('data-testid="expand-assistant"'),
    1392:connectEntry,1378:at('{openRunRecord&&'),1370:at('{(clusterSourceReady||clusterRecordRetained)&&'),
    1311:at('aria-expanded={searchHistoryBody}'),1302:toggle,982:at('conversationChanged(null);setAgentIntent(undefined);setPlanningMode(false);')
  };
  for(const s of graph.states){
    for(const entry of [s,...s.variants,...s.edges.flatMap(e=>e.cases)]){
      const line=entry.src.match(/^e4c2190@frontend\/app\/App\.tsx:(\d+)$/)?.[1];
      if(line&&currentSource[line])entry.src=currentSource[line];
    }
  }
  for(const e of [...shell.edges,...state('app.queue').edges]){
    if(e.button==='打开源码')for(const c of e.cases)Object.assign(c,{src:sourceButton,when:'底部工作区已展开，可打开本地源码。'});
    if(e.button.startsWith('作业行'))for(const c of e.cases)c.src=queueRow;
    if(e.button==='本地终端')for(const c of e.cases)c.src=at('className="dock-new-terminal"');
    if(e.button==='切换 Agent 面板'){
      if(e.to==='chat.panel.hidden'){e.button='收起助手';for(const c of e.cases)Object.assign(c,{src:at('onCollapse='),when:'助手可见并提供收起入口。'});}
      else {e.button='展开助手';for(const c of e.cases)Object.assign(c,{src:at('data-testid="expand-assistant"'),when:'助手已收起，宽窗工作区工具栏显示恢复入口。'});}
    }
  }
  const sidebar=state('chat.sidebar');
  sidebar.edges=sidebar.edges.filter(e=>e.button!=='搜索聊天正文');
  edge(sidebar,'chat.sidebar','chat.history.list','chat.history.list','历史会话','nav','宽侧栏已展开。','打开历史会话弹窗，支持正文搜索的会话可在弹窗中继续搜索。',at('className="conversation-history-search-open"'));
  for(const area of graph.semantics.composition) if(area.source?.endsWith('@frontend/app/App.tsx:1480'))area.source=dockTab;
  const native=state('app.window');
  const windowSources=readFileSync(new URL('../../desktop/main.mjs',import.meta.url),'utf8').split(/\r?\n/);
  const nativeAt=action=>{
    const i=windowSources.findIndex(line=>line.includes("if(action==='"+action+"')"));
    if(i<0)throw Error('Missing desktop window action '+action);
    return 'desktop/main.mjs:'+(i+1);
  };
  native.label='原生窗口状态';
  native.see='窗口可以最大化、最小化或关闭。最小化和关闭后没有可见的应用内容区。';
  native.can='最大化的窗口可还原，最小化的窗口可由系统恢复；关闭结束当前窗口。';
  native.src=nativeAt('maximize');
  Object.assign(native.variants[0],{label:'窗口最大化或还原',see:'同一工作台随原生窗口尺寸重排。',can:'点击标题栏最大化或还原，继续操作当前页。',src:native.src});
  native.variants.push({id:'app.window.minimized',label:'窗口已最小化',see:'Windows 任务栏保留应用入口。工作台内容区不可见。',can:'从任务栏恢复原有窗口。',src:nativeAt('minimize')});
  native.variants.push({id:'app.window.closed',label:'窗口已关闭',see:'当前窗口的渲染器已退出。',can:'再次启动应用会进入新的工作台会话。',src:nativeAt('close')});
  for(const e of shell.edges.filter(e=>e.to==='app.window')){
    const id=e.button==='最小化'?'minimized':e.button==='关闭'?'closed':'';
    for(const c of e.cases){
      c.toVariant=id?'app.window.'+id:'app.window';
      c.src=nativeAt(id==='minimized'?'minimize':id==='closed'?'close':'maximize');
      c.gain=native.variants.find(v=>v.id===c.toVariant).see;
    }
  }
  native.edges=[];
  edge(native,'app.window.minimized','app.shell','app.shell','从任务栏恢复','nav','原窗口仍在运行。','恢复原窗口并显示上次的工作台状态。',nativeAt('minimize'));
  edge(native,'app.window','app.shell','app.shell','最大化或还原','nav','窗口可见且已最大化。','恢复原窗口尺寸，当前页面不变。',nativeAt('maximize'));
}
