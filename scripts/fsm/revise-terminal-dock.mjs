import {readSource} from './portable-canvas.mjs';

const app='frontend/app/App.tsx';
const shared='frontend/features/terminal/SharedTerminalPanel.tsx';
const ssh='frontend/features/terminal/SshConnectionPanel.tsx';
const tabs='frontend/features/terminal/TerminalTabs.tsx';

function anchor(file,marker) {
  const line=readSource(file).split('\n').findIndex(row=>row.includes(marker));
  if (line<0) throw Error(`Missing terminal dock source ${file} ${marker}`);
  return `${file}:${line+1}`;
}

export function reviseTerminalDock(graph) {
  const owners=new Map(graph.states.flatMap(state=>state.variants.map(variant=>[variant.id,state])));
  const variant=id=>owners.get(id).variants.find(row=>row.id===id);
  function addVariant(parent,id,label,see,can,src) {
    const state=owners.get(parent);
    state.variants.push({id,label,see,can,src});
    owners.set(id,state);
    graph.variantToState[id]=state.id;
  }
  const dock=anchor(app,'data-testid="toggle-bottom-panel"');
  const toggle=anchor(app,'function toggleBottomPanel()');
  const defaultCollapsed=anchor('frontend/app/workspace-shell.mjs',"return read('studio.terminalExpanded')==='true'");
  const tabList=anchor(tabs,'data-testid="terminal-session-tabs"');
  const selectTab=anchor(tabs,'onSelect(tab.key);');
  const orderTabs=anchor(shared,'const ordered=orderTerminalKeys(');
  function add(from,to,kind,button,when,gain,src,otherSources=[]) {
    const state=owners.get(from),target=owners.get(to).id;
    let edge=state.edges.find(row=>row.kind===kind&&row.button===button&&row.to===target);
    if (!edge) state.edges.push(edge={kind,button,to:target,cases:[]});
    edge.cases.push({fromVariant:from,toVariant:to,when,gain,src,...(otherSources.length?{otherSources}:{})});
  }
  function revise(id,details) {
    if (owners.get(id).id===id) Object.assign(owners.get(id),details);
    Object.assign(variant(id),details);
  }
  const hidden='term.hidden',main='term.main';
  revise(hidden,{label:'底部终端已收起',see:'工作区可见时底部仅显示「终端」展开开关；首次使用默认收起。',can:'用底部开关或 Ctrl+J 展开终端。',src:dock});
  owners.get(hidden).edges=owners.get(hidden).edges.filter(edge=>!['终端','本地终端','打开配置档对应 SSH 终端'].includes(edge.button));
  revise(main,{label:'底部终端 · 已展开',see:'已选终端的内容或当前空态；可见的 SSH 或共享会话用内容下方的标签区分。',
    can:'切换可用标签、收起终端，或在无会话且目录已核对时打开计算资源选择器。',src:anchor(app,'id="workspace-terminal"')});
  const dockRegion=graph.semantics.composition.find(area=>area.region==='底部');
  dockRegion.rule+=' 已展开时根据实际会话呈现底部标签；切换视图不等于授权，需附加共享终端时另核对资源回执。';
  add(hidden,main,'nav','终端／Ctrl+J','工作区可见，终端已收起；用快捷键时未被引导或模态拦截。','展开终端，显示先前的会话或空态；展开本身不新建登录。',dock,[toggle]);
  add('app.shell',hidden,'auto','终端默认收起','没有已保存的终端展开偏好；旧队列偏好不适用。','工作区可见时仅显示底部开关，不附加任何会话。',defaultCollapsed);
  for (const state of graph.states.filter(state=>state.id.startsWith('term.'))) {
    state.edges=state.edges.filter(edge=>edge.button!=='收起底部／运行队列');
  }

  // The tabs never pick an arbitrary replacement for a missing original target.
  // The shared terminal and the managed-SSH panel bind the tabs separately.
  const empty='term.shared.empty';
  const sshList='term.ssh.listing';
  const menu='term.ssh.more';
  const shell='term.ssh.shell';
  const choose='term.ssh.choose';
  const issue='term.ssh.issue';
  const exact='term.ssh.exactPending';
  const chooseTab='选择底部终端标签';
  const selectShared=anchor(shared,'function selectSession(key:string');
  const renderTabs=anchor(shared,'<TerminalTabs tabs={available}');
  const switchTab=anchor(shared,'const onSelect=(key:string)=>');
  const selectManaged=anchor(ssh,'function selectTab(key:string)');
  const sharedSelection=[selectTab,[switchTab,selectShared]];
  const sshSelection=[selectTab,[switchTab,selectManaged]];
  const closeSharedSource=anchor(shared,"await invoke<{closed:boolean;sessionId?:string}>('sharedTerminal.close'");

  const sharedState=owners.get(empty), listing=owners.get(sshList), sshShell=owners.get(shell);
  const emptySource=anchor(shared,'data-testid="terminal-empty"');
  const emptyRefresh=anchor(shared,'data-testid="terminal-refresh-list"');
  const emptyConnect=anchor(shared,'data-testid="terminal-connect-resources"');
  const initialList=anchor(shared,'connectionsPending&&!sessions.length&&!managedTerminalCount');
  for (const [state,buttons] of [
    [sharedState,['打开本地交互终端','选择已有会话','打开本地交互终端／刷新会话列表']],
    [listing,['更多','刷新']],
    [sshShell,['已打开的终端','我的终端／Agent 终端标签','选择已打开的连接']],
  ]) state.edges=state.edges.filter(edge=>!buttons.includes(edge.button));
  for (const edge of sharedState.edges.filter(e=>e.button==='保留原会话，另开新连接／另开新终端')) {
    edge.button='保留原会话，另开新连接';
    for (const c of edge.cases) Object.assign(c,{src:anchor(shared,'data-testid="shared-terminal-recovery-new"'),
      when:'原普通 SSH 请求结果未确认；用户明确选择另开，且目前可操作。',gain:'保留原会话，使用显式另开凭据；等待原请求范围内的新回执。'});
  }
  revise(empty,{label:'共享终端与恢复',see:'尚未选择终端；已读到的会话以底部标签列出。',
    can:'选择可用标签；两份目录已读且没有会话时可打开计算资源选择器。',src:emptySource});
  const opening='term.shared.opening',recovery='term.shared.recovery',unavailable='term.shared.unavailable',sharedMenu='term.shared.menu';
  const sharedOpen=anchor(shared,'async function open(value:OpenTarget');
  const sharedClose=anchor(shared,'data-testid="shared-terminal-disconnect"');
  const sharedMenuSource=anchor(shared,'className="shared-terminal-menu"');
  const handoff=anchor(shared,'data-testid="shared-terminal-handoff"');
  const ownership=anchor(shared,'async function ownership()');
  for(const [id,src] of [['term.shared.human',handoff],['term.shared.human.plainSsh',handoff],['term.shared.agent',handoff],['term.shared.ownership',ownership],
    ['term.shared.serviceObserved',anchor(shared,'data-testid="ssh-service-status"')],['term.shared.serviceChecking',anchor(shared,'async function checkService()')]]) revise(id,{src});
  revise(opening,{see:'正在打开指定 SSH 终端，等待原请求回执。',can:'等待；不会用别的会话替代。',src:sharedOpen});
  const recoveryNotice=anchor(shared,'data-testid="shared-terminal-recovery"');
  revise(recovery,{see:'普通 SSH 打开结果待核对，仍保留原会话。',can:'刷新列表核对原会话，或明确另开一条连接。',src:recoveryNotice});
  for(const e of sharedState.edges) for(const c of e.cases.filter(c=>c.fromVariant===opening)) {
    if(e.button==='原会话需核对') Object.assign(c,{src:recoveryNotice,otherSources:[sharedOpen],
      when:'当前非精确打开请求返回需恢复或不可用，显示原请求的恢复动作。',gain:'保留原会话；只有用户明确选择才会另开连接。'});
    if(['会话可用并附加','已附加 Agent 会话','终端返回结束／过期／未知'].includes(e.button))c.src=sharedOpen;
  }
  revise(unavailable,{see:'原终端已结束、过期或状态未知；不开放输入。',can:'查看仍可读的输出，使用底部标签切换，或按界面提示关闭原终端。',src:anchor(shared,'className="shared-terminal-caption"')});
  revise(sharedMenu,{see:'活动共享 SSH 终端的操作菜单。',can:'刷新列表；通道未被作业服务占用时可分离视图。',src:sharedMenuSource});
  for(const state of [sharedState,owners.get('term.shared.human')]) for(const edge of state.edges.filter(e=>e.button==='会话操作')) {
    edge.cases=edge.cases.filter(c=>c.fromVariant!==empty);
    for(const c of edge.cases) c.src=sharedMenuSource;
  }
  for(const edge of sharedState.edges.filter(e=>e.button==='分离视图')) for(const c of edge.cases) Object.assign(c,{
    src:anchor(shared,'onClick={detach}'),when:'已展开会话操作，原会话不忙且没有保留的服务通道。',gain:'分离原视图，不结束会话，其标签仍可用。',
  });
  const human='term.shared.human',plainHuman='term.shared.human.plainSsh',agent='term.shared.agent',plainAgent='term.shared.agent.plainSsh';
  revise(human,{label:'共享 SSH 终端由用户操作',see:'当前共享终端的输出、会话标识和登录方式。',
    can:'当前人工输入权仍有效时输入；按可用动作切换标签、交接、关闭或分离原视图。'});
  const serviceObserved='term.shared.serviceObserved';
  const activeShared=[human,plainHuman,agent,plainAgent,unavailable,serviceObserved];
  for(const [id,controls] of [[human,{'终端键盘输入':anchor(shared,'const input=view.onData(')}],
    [agent,{'我来操作':handoff}],[serviceObserved,{'结束此 SSH 会话':sharedClose,'重新核对状态':anchor(shared,'data-testid="ssh-service-refresh"')}]]) {
    for(const e of owners.get(id).edges.filter(e=>Object.hasOwn(controls,e.button))) for(const c of e.cases)c.src=controls[e.button];
  }
  for(const from of [agent,plainAgent,unavailable,serviceObserved]) add(from,sharedMenu,'nav','会话操作',
    '当前共享 SSH 视图有活动终端。','展开刷新及适用的分离操作。',sharedMenuSource);
  sharedState.edges=sharedState.edges.filter(e=>!(e.kind==='close'&&e.button==='会话操作'));
  for(const to of activeShared) add(sharedMenu,to,'close','会话操作','收起菜单，原会话仍在显示。','只收起菜单，保持当前选择。',sharedMenuSource);
  for(const edge of sharedState.edges.filter(e=>e.button==='结束此 SSH 会话／关闭终端')){
    edge.button='关闭当前 SSH 终端';
    for(const c of edge.cases) Object.assign(c,{src:sharedClose,when:'显示已结束、过期或未确认的 SSH 终端，关闭按钮可用；不是服务通道故障的「结束此 SSH 会话」。'});
  }
  const emptyStale='term.shared.listStale';
  addVariant(empty,emptyStale,'终端列表待核对','没有选中共享终端，最近的共享会话或 SSH 连接目录读取失败。仍可见上次保留的标签。',
    '用「刷新会话列表」重读；有可选标签时可核对原会话。',emptyRefresh);
  add(empty,'ops.chooser','nav','连接计算资源','底部没有可见会话、读取错误或操作在途，已显示连接入口。','打开保存的 SSH 连接列表；新建档案本身不登录。',emptyConnect);
  const refreshList=anchor(shared,'async function refreshSessions()');
  const listPending='term.shared.listPending';
  addVariant(empty,listPending,'正在读取会话列表','共享终端及 SSH 连接目录还在读取；已有会话与输出保留。','等待回执；不会重启登录。',initialList);
  add(main,listPending,'auto','读取终端目录','显示底部面板，尚无已选会话，首次目录读取还未完成。',
    '在没有已读会话时显示加载。未核对目录前不显示连接入口。',initialList);
  sharedState.edges=sharedState.edges.filter(edge=>edge.button!=='刷新会话列表');
  for (const [from,src,when] of [
    [emptyStale,emptyRefresh,'没有选中的共享终端且目录读取失败。'],
    [sharedMenu,anchor(shared,'disabled={busy} onClick={()=>void refreshSessions()}'),'活动共享 SSH 视图的「会话操作」已展开，没有终端操作在途。'],
    [recovery,anchor(shared,'data-testid="shared-terminal-recovery-refresh"'),'原普通 SSH 打开结果待核对，且无操作在途。'],
  ]) add(from,listPending,'action','刷新会话列表',when,'重读目录，不自动重新登录。',src,[refreshList]);
  const attaching='term.shared.attaching',attachFailure='term.shared.attachFailure',sharedExact='term.shared.exactPending';
  const listShared=anchor(shared,'async function list()');
  const listFailure=anchor(shared,'setListIssue(true);throw error');
  const connectionsFailure=anchor(shared,'if(current())setConnectionsStale(true)');
  addVariant(empty,attaching,'正在附加所选共享 SSH 终端','正在核对原会话，尚未确认选中的目标。','等待同一会话及作用域的回执。',selectShared);
  addVariant(empty,attachFailure,'原共享 SSH 终端未能附加','还未确认所选目标。共享视图有可用的原内容时仍保留。',
    '按当前显示刷新会话列表或重新选可用标签；不会自动另开。',anchor(shared,'if(!target){setNotice('));
  add(attachFailure,listPending,'action','刷新会话列表','没有活动终端，且读目录失败提示旁显示刷新按钮。','重新读取共享和托管终端的原目录。',emptyRefresh,[refreshList]);
  add(attachFailure,'ops.chooser','nav','连接计算资源','没有活动终端，当前列表已核对且无可选标签，连接入口可见。',
    '打开 SSH 选择器；仅用户明确选择才可能发起新的登录。',emptyConnect);
  const sharedExactRead=anchor(shared,'const original=sessions.find(item=>item.sessionId===sessionId');
  addVariant(empty,sharedExact,'正在核对指定的原共享 SSH 终端','外部入口指定了原会话，正在按会话和档案核对。','等待核对；不会另开连接或改选其他终端。',sharedExactRead);
  const sharedViews=[empty,emptyStale,attachFailure,recovery,sharedMenu,...activeShared];
  const sshViews=[sshList,choose,'term.ssh.auth','term.ssh.authChecking','term.ssh.continue','term.ssh.authenticated',shell,menu,issue,'term.ssh.issueDetail','term.ssh.hosted'];
  const sharedClosing='term.shared.ending';
  const moveAfterClose=anchor(shared,'const adjacent=nextTerminalKey(');
  revise(sharedClosing,{label:'正在关闭当前终端',see:'原终端的关闭请求已发出，界面等待该会话的回执。',can:'等待关闭结果；不自动重发或关闭另一终端。',src:anchor(shared,'async function end()')});
  const ending=owners.get(sharedClosing);
  const selectRemaining=anchor(shared,'const showRemainingManaged=');
  ending.edges=ending.edges.filter(e=>e.button!=='结束失败');
  for(const to of activeShared) add(sharedClosing,to,'auto','结束失败',
    '关闭请求失败或回执不匹配，且原终端仍在显示。',
    '保留原会话与已确认的状态；不选择相邻项，显示原关闭操作的报错编号。',closeSharedSource,[sharedClose]);
  for (const e of ending.edges.filter(e=>e.button==='结束成功')) for (const c of e.cases) Object.assign(c,{
    src:moveAfterClose,otherSources:[selectRemaining],when:'原终端关闭已确认且原视图仍显示；重读没有其他共享终端，也没有可用的托管标签。',
    gain:'只移除已关闭的会话，显示共享终端空态。',
  });
  add(sharedClosing,main,'auto','显示其余 SSH 终端','原共享终端关闭已确认且原视图仍显示；重读没有其他共享终端，但还有可用托管标签。',
    '选择第一个可用的托管标签；不新建登录。',selectRemaining,[anchor(shared,'else if(tabbed)onNoSharedSession?.()')]);
  const nextAfterClose='显示关闭后的相邻标签';
  add(sharedClosing,attaching,'auto',nextAfterClose,'已收到原终端的关闭回执，原范围未变且重读后仍有共享终端。',
    '优先选择原共享会话目录中后一个、否则前一个仍存在的会话；若该项已不在新目录，则用新目录首项。核对成功才附加。',moveAfterClose,
    [anchor(shared,"await attachSession(next,current,'terminal.attach')")]);
  add(sharedClosing,emptyStale,'auto','已关闭但会话列表待核对','原终端关闭已确认，之后的会话列表读取失败。',
    '不再显示已关闭的终端；保留其余上次已读标签，待用户刷新。',anchor(shared,'const remaining=await list();'),[listFailure]);
  add('term.ssh.shellClosing',shell,'auto','Shell 已关闭','匹配原 Shell 的关闭回执，当前连接上还有邻近的可见 Shell。',
    '移除已关闭标签，切到同一连接的相邻 Shell，不新建终端或改变操作权。',anchor(ssh,'const next=nextTerminalKey('));
  const didCloseShell=anchor(ssh,"setShellId(next||'')");
  for (const e of sshShell.edges.filter(e=>e.button==='Shell 已关闭')) for (const c of e.cases.filter(row=>row.toVariant==='term.ssh.authenticated')) Object.assign(c,{
    when:'原 Shell 关闭已确认，同一连接既无剩余可见 Shell，也无保留的登录输出。',gain:'移除原标签，显示该 SSH 基础连接。',src:didCloseShell,
  });
  for (const e of sshShell.edges.filter(e=>e.button==='Shell 关闭结果未知')) for (const c of e.cases) Object.assign(c,{
    when:'关闭原 Shell 的请求未得到匹配的关闭确认，原连接和请求仍是当前视图。',gain:'保留原 Shell 标签及已核对的内容，不自动另开或改选。',src:anchor(ssh,'async function closeShell()'),
  });
  const selectionViews=[...sharedViews,...sshViews];
  for (const from of selectionViews) {
    add(from,attaching,'action',chooseTab,'所选 SSH 标签可用，且目标共享会话需要重新核对或附加。',
      '按标签中的原会话 ID 核对访问；可运行的已登记终端还须核对资源回执。',...sharedSelection);
  }
  const accepted=anchor(shared,'async function attachSession(');
  for (const [to,when] of [[plainHuman,'普通 SSH 会话当前可由用户输入。'],[plainAgent,'普通 SSH 会话由 Agent 持有。'],
    [human,'仍为支持服务交接的人工会话，通道没有被占用。'],[agent,'仍为支持服务交接的 Agent 会话。'],
    [serviceObserved,'所选共享终端的通道有原服务占用，不能作为人工输入终端。'],[unavailable,'会话已退出、未知或过期，只显示仍可读取的状态，不执行资源绑定。']]) {
    add(attaching,to,'auto','附加原终端成功','读到目标会话，当前选择和作用域仍匹配；所需的资源核对已通过。'+when,'显示所选原会话，不创建连接或改变操作权。',accepted);
  }
  const activate=anchor(shared,'async function activateResource(');
  add(attaching,attachFailure,'auto','附加原终端未确认','列表读取失败、目标缺失、服务通道拒绝切换或资源回执不匹配；原共享会话仍可显示。',
    '保留原共享终端及已确认的选择，提示核对；不把目标标为已附加。原先看的若是托管视图，其内容仍保留在原标签。',
    selectShared,[listFailure,activate]);
  add(attaching,attachFailure,'auto','原选择已不可用','目标未能附加，且没有原共享终端（例如重读已确认原会话缺失，且没有占用的服务通道）。',
    '不显示已失去的选择；仍可核对其它可见标签，不自动改选或另开。',anchor(shared,'else if(!selected&&!laneReserved('),[selectShared,activate]);
  add(main,sharedExact,'auto','核对指定共享终端','入口明确指定独立 SSH 会话的 ID 及档案（若有），且终端面板可见。',
    '只核对原终端，不运行新的登录；收起时不把到达的回执应用到新的视图。',sharedExactRead,[anchor(shared,"if(!visibleOwner.current){lastRequest.current='';return;}")]);
  const exactSharedView=anchor(shared,'const original=sessions.find(item=>item.sessionId===sessionId');
  const consoleSharedView=anchor(shared,"if(original?.owner==='human'&&original.alive===true&&!original.expired&&!original.awaitingConversation)");
  for(const [to,when] of [[plainHuman,'原会话存活、归用户、未过期，且终端通道可供输入。'],
    [serviceObserved,'原会话已核对为用户持有，但其通道仍有作业服务占用，不开放人工输入。']]) add(sharedExact,to,'auto','原共享终端已核对',
    '在底部目录核对到指定的原共享会话，并通过服务通道检查；'+when,
    '只显示原共享会话；没有可核对的人工输入权时保持只读，不切换流程来源。',exactSharedView,[sharedExactRead,consoleSharedView]);
  add(sharedExact,attachFailure,'auto','原共享终端不可用','没有匹配的原共享会话、读取或通道核对失败，或控制台指定的原终端已不是可用的人工会话。',
    '显示原终端需核对；不会以同名会话替代，也不另开登录。',anchor(shared,"const message=t('原终端当前不可用，请核对连接。')"),[sharedExactRead,listFailure,consoleSharedView]);
  add(empty,emptyStale,'auto','终端列表读取失败','没有显示共享终端，首次读取或后台重读目录失败。','显示刷新而非新建连接的入口；不清除已确认的目录。',emptyRefresh,[listFailure,connectionsFailure]);
  add(listPending,emptyStale,'auto','终端列表仍待核对','没有选中共享终端，重读共享会话或 SSH 连接失败。','保留已有标签；仍显示按原目录刷新的入口。',emptyRefresh,[listFailure,connectionsFailure]);
  add(listPending,empty,'auto','会话列表读取返回','成功读取共享会话与 SSH 连接目录，没有活动共享终端。',
    '显示本次读到的标签；确实没有会话时才提供连接入口。',listShared,[emptySource]);
  add(listPending,recovery,'auto','已读列表，原打开结果仍待核对','刷新目录后原打开操作仍有恢复提示。',
    '保留原请求的恢复选项。列表读取没有发起另开。',listShared,[recoveryNotice]);
  for (const to of activeShared) add(listPending,to,'auto','会话列表读取返回','仍显示原共享会话，该会话状态与最新有效观测一致。',
    '成功时更新原会话，失败保留已有观测；仅在读到原会话缺失且无通道占用时清除选择。',listShared,[listFailure]);

  const sshCatalogue=anchor(ssh,"'compute.sshConnection.list'");
  revise(sshList,{see:'按 SSH 档案和版本读取原连接；同档案有多个可用候选时，在底部列出可选标签。',
    can:'等待对应连接或 Shell 的回执；仅在有可用标签时选择原会话。',src:sshCatalogue});
  revise(choose,{label:'同一 SSH 档案有多个原连接',see:'在底部的连接标签中核对要恢复的原连接。',can:'明确选择一个可用原连接，不从「更多」选择。',src:renderTabs});
  revise(shell,{see:'当前 SSH Shell 的输出，底部列出可见的登录、基础连接与 Shell 标签。',
    can:'切换可用标签。仅在连接已认证、面板可见且所选 Shell 仍运行、未过期并具有当前人工输入权时输入。管理操作在上方工具条。',src:tabList});
  const more=anchor(ssh,"'data-testid':'ssh-more'");
  const sshPanel=anchor(ssh,'data-testid="ssh-connection-panel"');
  const diagnostic=anchor(ssh,'data-testid="ssh-diagnostics"');
  for(const [id,button,marker] of [
    ['term.ssh.hosted','准备作业服务','data-testid="ssh-service-prepare"'],
    [issue,'重试作业服务','data-testid="ssh-service-retry"'],
    [shell,'交由 AIMatterLab 管理','data-testid="ssh-publish-resource"'],
    [shell,'继续用户刚确认的首次交接','void publishConnection();'],
    ['term.ssh.hosted','打开已明确要求的总工作区核对',"request.reviewWorkspace==='change'"],
  ]) for(const e of owners.get(id).edges.filter(e=>e.button===button)) for(const c of e.cases)c.src=anchor(ssh,marker);
  revise(issue,{see:'连接、终端目录或作业服务待核对；只显示原请求和原身份的观测。',
    can:'刷新原视图，或按可用条件查看详情、重新登录、核对作业服务或打开普通 SSH 终端。',src:sshPanel});
  revise('term.ssh.issueDetail',{src:diagnostic});
  revise('term.ssh.hosted',{src:anchor(ssh,'data-testid="ssh-managed-status"')});
  for(const [id,needle] of [['term.ssh.servicePreparing','async function maintainService('],['term.ssh.serviceObserve','async function refreshService('],
    ['term.ssh.serviceChecking','async function refreshService('],['term.ssh.runtimeDiff','data-testid="ssh-service-version-difference"']]) revise(id,{src:anchor(ssh,needle)});
  const auth='term.ssh.auth',authenticated='term.ssh.authenticated';
  revise(auth,{src:anchor(ssh,'data-testid="ssh-connection-status"')});
  revise(authenticated,{see:'已认证的 SSH 连接，未选中 Shell。',can:'在显示入口时打开 Shell、刷新、配置连接或使用更多管理操作。',src:anchor(ssh,'{ready&&!selectedShell&&')});
  for(const [id,marker] of [['term.ssh.authChecking','data-testid="ssh-login-progress"'],['term.ssh.continue','data-testid="ssh-login-continue"'],
    ['term.ssh.shellOpening','async function openShell()'],['term.ssh.shellClosing','async function closeShell()']]) revise(id,{src:anchor(ssh,marker)});
  revise(menu,{see:'SSH 的「更多」操作；根据当前连接状态显示另开或关闭 Shell、更换工作区或断开主连接。',
    can:'执行显示的管理操作。连接设置是独立按钮；选择终端用底部标签。',src:more});
  for(const state of [owners.get(auth),sshShell,owners.get('term.ssh.hosted')]) for(const e of state.edges.filter(e=>e.button==='更多')) {
    for(const c of e.cases) Object.assign(c,{src:more,when:'当前 SSH 已认证或主连接可断开；工具条显示「更多」。',gain:'展开当前可用的管理动作，不在此选择终端。'});
  }
  for(const [button,kind,marker,when] of [
    ['打开终端','action','action={<Button data-testid="ssh-open-shell"','已认证，未显示 Shell 或所选登录输出，且没有终端操作或打开请求在途。'],
    ['另开终端','action','onClick={()=>menuAction(()=>void openShell())}','更多已展开；已认证，正在显示一个 Shell，且不忙、没有另一个 Shell 打开请求。'],
    ['关闭终端','action','data-testid="ssh-shell-close"','更多已展开；已认证，有选中的 Shell，且不忙、没有 Shell 打开请求。'],
    ['更换远端总工作区','action','data-testid="ssh-workspace-change"','更多已展开；连接已认证并托管，且不忙。'],
    ['断开主连接','nav','data-testid="ssh-connection-close"','更多已展开；存在未关闭的主连接，且当前没有操作或确认在途。'],
  ]) for(const e of sshShell.edges.filter(e=>e.button===button&&e.kind===kind)) for(const c of e.cases) {
    Object.assign(c,{src:anchor(ssh,marker),when});
  }
  const readingExact=anchor(ssh,'const expected=exactShell.current');
  const authOutput='term.ssh.authOutput', stale='term.ssh.catalogueStale';
  addVariant('term.ssh.auth',authOutput,'保留的 SSH 登录输出','显示原认证终端留下的输出；不代表当前仍可输入或需要重新认证。',
    '查看保留的输出，或使用底部标签切换到当前可用的 Shell。',anchor(ssh,'const canViewAuth='));
  addVariant(sshList,exact,'正在核对所选 SSH 终端','连接或 Shell 的原身份尚待核对。','等待原回执；不以其他终端代替。',readingExact);
  addVariant(issue,stale,'SSH 终端列表暂未刷新','当前查阅的目录读取失败；有旧的已确认内容时保留。','可点「刷新」重读原连接及终端列表；不重新登录。',anchor(ssh,"id:'ssh-inventory-observation'"));
  add('term.ssh.shellClosing',authOutput,'auto','Shell 已关闭','原 Shell 关闭已确认，没有剩余的可见 Shell，且该连接仍有保留的原认证输出。',
    '移除关闭的标签，显示同一连接保留的登录内容。',didCloseShell);
  for(const from of [authOutput,issue,stale]) add(from,menu,'nav','更多','原连接仍可断开，管理菜单可见。',
    '展开原 SSH 管理操作；不开始新的认证。',more);
  const managedViews=[...selectionViews,authOutput,stale];
  for(const [label,handler] of [['登录完成，交由 AIMatterLab 管理','async function confirmHandoff('],['继续原登录','async function continueLogin(']]) {
    for(const edge of owners.get(auth).edges.filter(e=>e.button===label)) for(const c of edge.cases)c.src=anchor(ssh,handler);
  }
  for (const from of managedViews) {
    add(from,exact,'nav',chooseTab,'已激活可用的 SSH 标签，其原连接或 Shell 尚未在当前视图核对。',
      '按标签标明的连接、档案版本及会话身份核对原视图，不开始新登录。',...sshSelection);
    for (const [to,label] of [[auth,'仍在认证的原登录'],[authOutput,'原登录留下的只读输出'],[authenticated,'已核对的 SSH 基础连接'],[shell,'同一主连接上已列出的 Shell']]) {
      add(from,to,'nav',chooseTab,'激活可用标签；目标视图仍匹配当前范围，已可显示'+label+'。',
        '显示目标内容和当前输入权限，不改变所有者、不建立新连接。',...sshSelection);
    }
  }
  for(const from of [authOutput,stale]) add(from,attaching,'action',chooseTab,'所选标签是可用的共享 SSH 会话，且需要通过附加检查。',
    '按原会话核对访问与所属资源，不新建登录。',...sharedSelection);
  add(main,exact,'auto','核对精确终端入口','外部入口指定原 SSH 主连接或该连接下的 Shell，或者关闭原视图后需核对相邻的托管标签。',
    '只读取匹配的原连接或原 Shell。',anchor(app,'function openConsoleTerminal('),[switchTab,readingExact]);
  add(sshList,exact,'auto','目录失败时只核对已有连接','打开已保存 SSH 前，底部的主连接目录读取失败，未观察到可复用连接。',
    '继续核对原目录和身份，不把读取失败当作没有连接而另开登录。',anchor(shared,'intent.exact||!connectionsStale&&!intent.connectionId&&!intent.sessionId?intent'),[sshCatalogue]);
  const resume=anchor(ssh,'function resumeConnection(');
  add(exact,auth,'auto','所选原连接仍在认证','同档案版本及连接 ID 匹配，原登录正在进行。','显示原认证终端，不发起新登录。',resume);
  add(exact,authOutput,'auto','显示保留的原登录输出','原连接仍有保留的认证输出，选择的是该登录标签且无活跃登录输入。',
    '只读显示同一连接的原登录输出。',anchor(ssh,'const canViewAuth='));
  const exactAccess=anchor(ssh,'requested.tabSession||original.owner');
  add(exact,shell,'auto','已核对所选 Shell','用底部标签激活，且在当前作用域核对到同一主连接下同一个 Shell。',
    '显示所选 Shell；Agent 持有、退出、过期或待核对不开放人工输入。',exactAccess,[readingExact]);
  add(exact,shell,'auto','已核对所选 Shell','从外部入口指定原 Shell，匹配身份及作用域；为仍在线、未过期、不在等待接管的人工会话。',
    '显示原终端；不改用同一连接的其他 Shell。',exactAccess,[readingExact]);
  add(exact,authenticated,'auto','已核对原 SSH 连接','原连接已认证；明确选择基础连接标签，或外部进入原连接时没有需要恢复的 Shell。',
    '显示基础连接，不以另一 Shell 替代。只有在出现打开终端操作时才可另开。',anchor(ssh,'requested.exact&&(requested.tabSession||requested.sessionId)'),[resume,anchor(ssh,'flow.restoreShell=!request.tabSession')]);
  add(exact,shell,'auto','恢复已核对的原 Shell','外部入口只核对已认证的原主连接，没有指定 Shell 或底部标签；同一连接有可恢复的原 Shell。',
    '仅恢复该连接下已知或唯一可恢复的 Shell，不运行新登录。',anchor(ssh,'const restored=!flow.restoreShell'));
  const missingConnection=anchor(ssh,'if(request.exact&&!existing)');
  add(exact,issue,'auto','原终端不可用','成功读取后，精确连接或会话不匹配或目标不再可附加。',
    '显示原目标核对提示。没有可用原终端时不把其他会话视为成功，也不自动重登。',readingExact,[missingConnection]);
  add(exact,exact,'auto','原 Shell 目录尚待确认','主连接的回执仍报告原会话，但会话目录尚未返回该记录。',
    '继续核对所指定的会话，不自动选择其他 Shell。',anchor(ssh,'const missingFromCatalogue='),[readingExact]);
  const staleInventory=anchor(ssh,'setInventoryError({id,scope');
  for(const from of [exact,sshList,authenticated,shell,authOutput,'term.ssh.hosted']) add(from,stale,'auto','终端列表暂未刷新',
    '读取 SSH 连接或 Shell 目录失败，仍属当前选择。','保留已有观测和原目标，等待重读同一连接。',staleInventory);
  const refreshSsh=anchor(ssh,'data-testid="ssh-login-refresh"');
  for(const from of [issue,'term.ssh.issueDetail',stale,exact]) add(from,exact,'action','刷新','精确目标待核对且刷新按钮可用。','重读原连接及会话；核对通过才恢复原目标，不重启认证。',refreshSsh,[readingExact]);
  add(choose,sshList,'action','刷新','同档案有多个候选但尚未选择，且刷新按钮可用。','重读原连接列表，不选择替代项。',refreshSsh,[sshCatalogue]);
  for(const from of [issue,'term.ssh.issueDetail',stale]) add(from,from,'action','刷新','未发起精确查询，刷新按钮可用。',
    '重读当前连接、终端及原认证的观测；不开始新的登录。',refreshSsh,[sshCatalogue]);
  for(const state of [owners.get(auth),sshShell]) for(const e of state.edges.filter(e=>e.button==='刷新')) for(const c of e.cases)c.src=refreshSsh;
  const retrySource=anchor(ssh,'data-testid="ssh-login-retry"');
  const retry=owners.get(issue).edges.find(e=>e.button==='刷新／重试／重新登录');
  retry.button='重试／重新登录';
  const retryWhen='非精确请求的登录打开失败或回执未知，或原连接要求核对、不支持或不可用，且按钮可用。';
  const retryGain='用户明确重试或重新登录所示档案；登录打开回执未知时使用原请求身份。缺失的精确目标不会自动重登。';
  for(const c of retry.cases)Object.assign(c,{src:retrySource,when:retryWhen,gain:retryGain});
  for(const from of ['term.ssh.issueDetail',stale]) add(from,sshList,'action',retry.button,retryWhen,retryGain,retrySource);
  const closeConfirm='term.ssh.closingConfirm',sshClosing='term.ssh.closing',sshClosed='term.ssh.closed';
  const closeOwner=owners.get(closeConfirm),closeRequest=anchor(ssh,'async function closeConnection()');
  const closeMaster=anchor(ssh,'onConnectionClosed?.(viewId,connectionId)');
  const adjacentMaster=anchor(shared,'const closeConnectionView=');
  const unconfirmedClose=anchor(ssh,"if(value.status!=='closed'||value.closed!==true)");
  const autoAttach=anchor(shared,'if(next)selectTab.current(next.key)');
  revise(closeConfirm,{see:'确认断开这条 SSH 主连接，按原连接回执显示等待或需要核对的状态。',
    can:'取消或明确断开原主连接；原连接上的 Shell 与服务通道受影响，已提交的远程作业继续运行。',src:anchor(ssh,"testId:'ssh-connection-close-confirm'")});
  revise(sshClosing,{src:closeRequest});
  revise(sshClosed,{see:'收到原主连接已关闭的状态；只有仍显示该连接的视图才会显示重新登录。',
    can:'按实际按钮明确重新登录；已从底部移除的视图不能点击。',src:retrySource});
  for(const e of closeOwner.edges) for(const c of e.cases) {
    if(e.button==='断开主连接')c.src=closeRequest;
    if(e.button==='原连接已确认关闭')Object.assign(c,{src:closeMaster,otherSources:[adjacentMaster],
      when:'原主连接回执明确确认已关闭。',gain:'移除该连接的登录及 Shell 标签；仅在原视图仍显示时选择其余标签。'});
    if(e.button==='连接关闭未确认')Object.assign(c,{src:unconfirmedClose,when:'关闭失败、回执身份不匹配或没有明确关闭确认。',
      gain:'提示核对原连接；没有关闭确认时不会执行关闭后的自动选择。'});
    if(e.button==='重新登录')Object.assign(c,{src:retrySource,when:'当前视图仍显示状态为关闭的连接，重新登录按钮可用；不适用于已从底部移除的视图。'});
  }
  add(sshClosed,attaching,'auto',nextAfterClose,'当前主连接关闭已确认，按相邻顺序选中共享 SSH 标签，且该终端需要核对或附加。',
    '只附加该共享会话；所需的资源回执通过后才标作当前选择。',adjacentMaster,[autoAttach,selectShared]);
  add(sshClosed,main,'auto','移除已断开的连接标签','当前主连接关闭已确认；候选是托管标签，或已有共享视图不需要重新附加。',
    '移除该连接的全部标签；显示可用的相邻标签，优先后方再前方。不自动建立新连接。',adjacentMaster,[closeMaster]);
  add(sshClosed,empty,'auto','关闭后没有可用标签','收到当前主连接的关闭确认，且没有其余可用标签或仍在显示的共享终端。',
    '回到共享终端空态。只有目录已核对且没有可见终端时才显示连接入口。',adjacentMaster,[emptySource]);
  add(main,main,'auto','移除非当前连接的已关闭标签','其他视图的主连接关闭已获回执或通过目录观察确认。',
    '只移除该连接的标签，不改变当前终端。',adjacentMaster,[closeMaster]);
  for(const from of [main,...managedViews,attaching,sharedExact,listPending,opening,sharedClosing,'term.shared.ownership','term.shared.ownership.plainSsh',
    'term.shared.serviceChecking','term.ssh.shellOpening','term.ssh.shellClosing',sshClosing]) {
    add(from,hidden,'close','终端／Ctrl+J','底部终端展开，工作区可见；快捷键需不受引导或模态阻挡。','收起面板，不结束连接；焦点在底部时回到开关。',dock,[toggle]);
  }
  add(main,main,'input','←／→／Home／End','键盘焦点在底部终端标签，存在可用的标签。','仅移动焦点并跳过不可用项；按 Enter 或空格才激活目标。',anchor(tabs,'function moveFocus('));
  add(main,main,'auto','终端目录更新','新的终端目录仍对应当前会话范围及服务商。',
    '按身份保留标签的已有顺序，新增项排在末尾；专属终端只在对应对话范围显示。仅显示标签不改变连接或操作权。',orderTabs,[renderTabs]);
  for (const edge of listing.edges) for (const c of edge.cases) {
    if (edge.button==='发现多个打开的连接') Object.assign(c,{src:renderTabs,
      otherSources:[anchor(ssh,'const connectionTabs=')],
      when:'非精确请求；同一 SSH 档案版本查到多个可选原连接，且未指定可恢复的原目标。',gain:'显示底部连接标签，等待用户选择，不自动挑选连接或另开认证。',
    });
    if (edge.button==='原连接回执或终端缺失'&&!c.when.includes('ConPTY')) Object.assign(c,{src:readingExact,
      otherSources:[anchor(ssh,'if(request.exact&&!existing)')],when:'精确原连接或会话未能核对，或已发出的打开操作未取得可用回执。',gain:'显示原终端不可用或待确认提示，不自动改选或重新登录。',
    });
  }
  const panel=anchor(app,'<SharedTerminalPanel activeResource=');
  for (const edge of owners.get(main).edges.filter(e=>e.button==='显示当前终端')) for (const c of edge.cases) {
    c.src=panel;
    if(c.toVariant===empty)Object.assign(c,{when:'当前共享视图没有活动会话；目录已返回，且没有目录读取失败提示。',gain:'有已读会话则显示标签，没有会话才提供连接入口。'});
    if(c.toVariant===sshList)Object.assign(c,{when:'新请求指定 SSH 档案，仍在核对可恢复的登录或等待显式打开回执。',gain:'按该档案及版本查看终端；一个目录读取失败不触发另开。'});
  }
  for(const [to,when] of [[plainAgent,'恢复的是 Agent 正在操作的普通 SSH 会话。'],[unavailable,'所选共享会话已退出、过期或状态未知。'],
    [serviceObserved,'共享视图仍有原作业服务通道。'],[auth,'所选原 SSH 登录正在认证。'],[authOutput,'所选标签仍有原登录的保留输出。'],
    [authenticated,'所选 SSH 基础连接已认证，未选 Shell。'],[shell,'已核对的当前选择指向原 Shell。'],
    ['term.ssh.hosted','所选原连接已有托管回执。'],[issue,'原连接的最近结果仍待核对。']]) {
    add(main,to,'auto','显示当前终端','展开后仍属当前范围；'+when,
      '按现有选择恢复显示；只有具备人工输入权的会话可输入，不回放已处理的打开请求。',renderTabs,[panel]);
  }
  const fallback=owners.get(issue).edges.find(e=>e.button==='打开普通 SSH 终端');
  for (const c of fallback.cases) Object.assign(c,{src:anchor(ssh,'data-testid="ssh-use-plain"'),otherSources:[anchor(shared,"operationId:'terminal.ssh-fallback-plain'")],
    when:'原 SSH 连接不支持托管，并且界面提供普通 SSH 入口。',gain:'按该档案显式打开普通 SSH 终端，不把它自动设为托管作业服务。'});
}
