import {readFileSync} from 'node:fs';

export function reviseShell(graph) {
  const lines = readFileSync(new URL('../../frontend/app/App.tsx',import.meta.url),'utf8').split(/\r?\n/);
  const at = text => {
    const i = lines.findIndex(line => line.includes(text));
    if (i<0) throw Error('Missing shell control: '+text);
    return 'frontend/app/App.tsx:'+(i+1);
  };
  const state = id => graph.states.find(s=>s.id===id);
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
    [rail,'宽窗 · 导航已收起','窄图标栏显示目的地，标题栏原处为展开按钮。','展开导航、打开历史会话或直接前往页面。'],
    [compact,'窄窗 · 图标导航','窗口宽度不足 1180 像素，图标栏中提供历史会话入口。','打开历史会话、在工作区与对话间切换。']
  ]) shell.variants.push({id,label,see,can,src:toggle});
  function edge(owner,from,toOwner,to,button,kind,when,gain,src) {
    let e=owner.edges.find(e=>e.to===toOwner&&e.kind===kind&&e.button===button);
    if(!e)owner.edges.push(e={to:toOwner,button,kind,cases:[]});
    e.cases.push({fromVariant:from,toVariant:to,when,gain,src});
  }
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
    1392:at('className="home-connect home-row"'),1378:at('{openRunRecord&&'),1370:at('{(clusterSourceReady||clusterRecordRetained)&&'),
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
