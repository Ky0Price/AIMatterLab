import assert from 'node:assert/strict';
import {frontendModules,hash} from './portable-canvas.mjs';
import ts from 'typescript';

// Additional search terms for common questions whose wording differs from the UI.
const aliases = {
  'app.shell': ['主导航', '全局导航', 'workbench', 'navigation'],
  'app.home': ['开始使用', '首页', '工作区首页', '计算准备', '工具与资源', '工具目录', '科学工具', 'home', 'home page', 'workspace home', 'continue working', 'tool catalog', 'scientific tools'],
  'app.commands': ['查找页面', 'command palette', 'search and commands'],
  'app.settings': ['软件设置', '开发者选项', '重置界面偏好', '命令入口', '全局搜索', 'open command palette', '重新设置', '从头设置', 'appearance', 'preferences', 'theme', 'interface language', 'developer options', 'reset preferences', 'restart onboarding'],
  'app.customSettings': ['自定义前端','第三方连线','更改按钮位置','新增功能','customize buttons','custom frontend'],
  'app.customUpgrade': ['重新加载自定义设置','修复合并','merge custom frontend'],
  'app.account': ['大模型账号', '模型供应商', 'API 提供商', 'model provider', 'provider credentials', 'API key'],
  'app.updates': ['检查更新', '更新软件', '作业服务兼容性', '核对更新影响', '破坏性更新提示', 'desktop update', 'check for updates', 'worker compatibility'],
  'app.packages': ['安装第三方工具', 'third-party tools', 'install package'],
  'app.skills': ['内置技能', 'built-in skills', 'skill library'],
  'app.skillSharing': ['个人技能库', '技能可见范围', 'personal skills', 'skill scope'],
  'app.runs': ['作业列表', '运行历史', '查看所有作业', '无法核对所选作业服务的记录', 'run history', 'job list', 'return to chat'],
  'ops.resources': ['资源管理', '计算资源面板', 'resource management', 'compute resources'],
  'ops.resources.detail': ['恢复原作业服务', '核对原连接', 'recover job service', 'resource details'],
  'ops.resources.project': ['终端权限', '项目授权', 'project SSH access'],
  'ops.environments': ['可执行文件', '引擎环境', '计算环境', 'compute environments', 'engine environments'],
  'ops.environments.editor': ['登记 Python 环境', '登记科学环境', 'register environment', 'executable path'],
  'ops.chooser': ['连集群', '连接服务器', '算力连接', 'SSH 连接', 'remote server', 'connect compute resources'],
  'ops.chooser.service': ['配置远端作业服务', '核对原 SSH 主连接', '断开作业服务通道', '取消作业服务接入', '升级作业服务', '任务追踪', 'SSH job service', 'remote worker'],
  'ops.chooser.serviceDiscoveryFailed': ['未登记', '未启动作业服务', '发现失败没有可停止的服务', 'unregistered job service'],
  'ops.chooser.base': ['远端总工作区', 'SSH 基础目录', 'remote workspace root', 'SSH base directory'],
  'ops.chooser.scheduler': ['队列配置', '调度器设置', 'Slurm', 'LSF', 'scheduler settings'],
  'ops.auth': ['人机认证', 'SSH 登录', 'human authentication', 'SSH login'],
  'ops.cluster.queues': ['集群队列', 'cluster queues', 'Slurm partition'],
  'ops.cluster.monitor': ['集群作业状态', 'scheduler jobs', 'cluster job status'],
  'ops.clusterRun': ['原作业', '集群详情', '集群脚本', 'original job', 'cluster run details'],
  'ops.clusterRun.results': ['下载结果', '集群产物', 'retrieve results', 'download results'],
  'work.task': ['计算流程', '推荐输入', '一级参数', '二级参数', 'primary and secondary parameters', '复核输入', '打开工作流', '执行输入清单', '参考文件', '训练参数', '优化器与损失', 'workflow settings', 'review inputs', 'execution input manifest'],
  'work.workspace': ['project_missing','项目缺失','恢复草稿关联','原项目','draft project recovery','authoring_only','not_granted'],
  'work.roadmap': ['任务图', '计算依赖图', '调整流程图高度', '拖动流程图', '蓝色产物检查点', '中间产物续接', 'artifact checkpoint', 'resize diagram', 'workflow graph', 'workflow roadmap'],
  'work.roadmap_exec': ['整图提交', '执行整张流程图', 'run workflow graph', 'execute graph'],
  'work.roadmap_receipt': ['原执行记录', '只读原作业回执', '查看已冻结快照', 'original execution receipts', 'original job summary'],
  'work.group': ['历史工具组流程', '返回所属工具组步骤', 'historical tool-group workflow'],
  'work.deploy': ['提交计算', '配置算力', 'run settings', 'submit computation', 'prepare input snapshot'],
  'work.deploy_receipt': ['提交结果不确定', '待核对原作业', 'unknown submission', 'check original job'],
  'work.review': ['本地提交审阅', 'execute local job', 'review local inputs'],
  'work.schedules': ['周期调度', '定时任务', '作业计划', 'managed schedules', 'scheduled jobs'],
  'work.run_logs': ['查看日志', '日志文件', 'job logs', 'view logs'],
  'work.run_files': ['输出文件', '结果文件', 'artifact files', 'output files'],
  'work.run_resume': ['断点续算', 'checkpoint 续算', 'restart from checkpoint', 'resume job'],
  'work.assets': ['管理资产', '登记文件', 'asset library', 'register asset'],
  'work.asset_build': ['结构建模', 'build structure', 'ASE structure'],
  'work.asset_search': ['查晶体结构', '材料数据库', 'Materials Project', 'structure search'],
  'work.pygas': ['集体变量', '偏置组合', 'collective variable', 'pyGAS composer', 'bias graph'],
  'work.cv': ['私有集体变量', '自定义 CV', 'custom CV', 'private collective variable'],
  'work.cv_numeric': ['CV 数值检查', 'numerical check', 'CV validation'],
  'chat.sidebar': ['会话列表', '聊天列表', 'conversation sidebar', 'chat list'],
  'chat.history.list': ['搜索会话', '查找会话', 'search conversations', 'find an existing chat'],
  'chat.history.body': ['跨会话搜索', '搜索消息', 'search chats', 'search message contents'],
  'chat.history.latest': ['查找当前对话', '对话内搜索', 'conversation outline', 'find in conversation', 'older messages'],
  'chat.rename.edit': ['会话名称', '对话标题', 'conversation name', 'chat title'],
  'chat.options.open': ['Agent 选项', '助手选项', 'Agent settings', 'assistant options'],
  'chat.approvals.open': ['审批历史', '会话授权', 'conversation approvals', 'revoke approval'],
  'chat.composer.draft': ['聊天输入框', '生成计算流程', '整理讨论为流程', 'message composer', 'generate workflow'],
  'chat.composer.model': ['更换模型', '推理等级', 'choose model', 'switch model', 'reasoning effort'],
  'chat.composer.approval': ['权限模式', '自动审批', '高危操作审批', '工作区边界', 'approval mode', 'full access'],
  'chat.decision.input': ['高危操作审批', '确认执行高危操作', 'high-risk approval', 'confirm high-risk action'],
  'chat.workspaceApproval.input': ['高危操作审批', '确认执行高危操作', '终端高危审批', 'high-risk terminal approval'],
  'chat.queue.waiting': ['排队消息', '消息调序', 'message queue', 'queued prompts'],
  'chat.queue.steering': ['当前回复改方向', '引导回复', 'steer current reply'],
  'chat.message.tools': ['工具调用', '查看执行结果', 'tool calls', 'tool activity'],
  'setup.welcome': ['首次启动', '新手引导', 'first launch', 'onboarding', 'getting started'],
  'term.main': ['底部终端', '切换终端标签', '已打开的终端', 'terminal panel', 'switch terminal tab'],
  'term.ssh.auth': ['密码认证', 'SSH 签入', 'sign in to SSH', 'password authentication'],
  'term.ssh.issue': ['连接异常', '终端打不开', '服务器掉线', '作业服务身份待核对', '原作业服务登记', 'SSH troubleshooting', 'ConPTY'],
  'term.ssh.hosted': ['托管 SSH', '旧远端作业服务', 'SSH 作业服务升级', '远端作业服务版本不明', 'managed SSH', 'job service', 'remote worker update'],
  'term.workspace.review': ['确认远端工作目录', '远端总工作区', '旧作业服务迁移待核对', '接管并退役旧服务', '强制接管并退役', '旧服务接管记录', 'verify remote workspace', 'conflicting legacy job services', 'take over and retire old job services', 'legacy service takeover history'],
};

const actionAliases = {
  'chat.approval-elicitation': ['确认执行高危操作', '高危操作审批', 'confirm high-risk action'],
  'chat.attachment-import': ['上传文件', '上传附件', 'attach a file', 'upload a file', 'upload an attachment'],
  'deployment.prepare': ['只预览', '先预览输入', '预览后再运行', 'preview input snapshot'],
  'run.open-owning-workflow': ['原计算流程', '定位原步骤', 'Open original workflow step'],
  'run.open-original-roadmap-job': ['作业编号', '原作业编号', '从执行回执打开原作业', 'Open original job from its receipt'],
  'terminal.ssh-relogin': ['重新登录服务器', 'reconnect to server', 'sign in again'],
  'terminal.ssh-retry': ['服务器掉线', '重新登录服务器', 'reconnect to server', 'SSH disconnected'],
};
const returnToChat = ['返回原来的对话', '回到原会话', '返回对话', '作业返回原对话', '回到提交作业的聊天', 'return to original chat'];
const returnToChatFromDetails = ['作业详情返回会话', '从详情回到原会话', 'return to chat from job details'];
const pageActionAliases = {
  'app.home': {
    '连接集群': ['连接已有集群', '连接已有 SSH', '登录已有集群', 'connect to a saved cluster', 'connect to an existing SSH server'],
    '添加 SSH 集群': ['新建 SSH 连接', '添加 SSH 连接', '新建集群连接', '添加集群', 'set up SSH connection',
      'add SSH connection', 'add an SSH connection', 'create an SSH connection', 'create a new SSH connection', 'new SSH connection', 'add a new cluster'],
  },
  'app.runs': {'返回会话': returnToChat},
  'ops.clusterRun': {'返回会话': returnToChatFromDetails},
  'work.run': {'返回会话': returnToChatFromDetails},
  'work.review': {'返回会话': returnToChatFromDetails},
  'chat.menu.open': {
    '重命名': ['修改对话名字', '修改对话名称', '改会话名', '给会话改名', '重命名聊天', '修改聊天标题', 'rename chat', 'change conversation name', 'change chat title'],
  },
};

function readTranslations(read) {
  const translations = new Map();
  // The runtime looks in the main dictionary before its workflow fallback.
  const dictionaries = [
    ['frontend/ui/workflow-i18n.ts', 'workflowEnglish'],
    ['frontend/ui/i18n.ts', 'english'],
  ];
  for (const [file, name] of dictionaries) {
    const ast = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
    const dictionary = ast.statements.filter(ts.isVariableStatement)
      .flatMap(statement => [...statement.declarationList.declarations])
      .find(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === name)?.initializer;
    assert(dictionary && ts.isObjectLiteralExpression(dictionary), 'Missing UI translation dictionary ' + file);
    for (const property of dictionary.properties) {
      assert(ts.isPropertyAssignment(property) && ts.isStringLiteralLike(property.initializer),
        'Expected a static UI translation in ' + file);
      const key = property.name;
      assert(ts.isStringLiteralLike(key) || ts.isIdentifier(key), 'Expected a static UI translation key in ' + file);
      translations.set(key.text, property.initializer.text);
    }
  }
  return translations;
}

const plainText = value => (value ?? '').replace(/\s+/g, ' ').trim();
const location = (file, kind, id) => file + '#' + kind + '/' + encodeURIComponent(id);

export function projectUserInterfaceGuide(graph, {canvasFile, read}) {
  const translations = readTranslations(read);
  const current = ref => graph.sourceSnapshots[ref]?.origin === 'checkout';
  const currentVariants = new Set(graph.states.flatMap(state => state.variants.filter(v => current(v.src)).map(v => v.id)));
  const currentCase = entry => currentVariants.has(entry.fromVariant) && currentVariants.has(entry.toVariant)
    && [entry.src, ...(entry.otherSources ?? [])].some(current);

  function labelFields(label, terms = []) {
    const labelEn = translations.get(label);
    const candidates = [label, ...terms].flatMap(text => [text, ...text.split(/\s*[／/、·｜]\s*/u)]);
    const keywords = [...new Set([...candidates.flatMap(text => [text, translations.get(text)])]
      .filter(text => text && text !== label && text !== labelEn))];
    return {label, ...(labelEn && {labelEn}), keywords};
  }

  const states = graph.states.filter(state => state.variants.some(v => currentVariants.has(v.id))).map(state => {
    const active = state.variants.filter(v => currentVariants.has(v.id));
    const summary = current(state.src) ? state : active[0];
    const visibility = plainText(summary.see);
    const availableActions = plainText(summary.can);
    const variants = active.map(variant => {
      const variantVisibility = plainText(variant.see);
      const variantActions = plainText(variant.can);
      return {
        id: variant.id,
        label: plainText(variant.label),
        ...(variantVisibility !== visibility && {visibility: variantVisibility}),
        ...(variantActions !== availableActions && {availableActions: variantActions}),
      };
    });
    const actions = state.edges.flatMap(edge => {
      const cases = edge.cases.filter(currentCase).map(entry => ({
        id: entry.id,
        fromVariant: entry.fromVariant,
        toVariant: entry.toVariant,
        when: plainText(entry.when),
        outcome: plainText(entry.gain),
      }));
      if (!cases.length) return [];
      return [{
        id: edge.id,
        ...(edge.operationId && {operationId: edge.operationId}),
        kind: edge.kind,
        ...labelFields(plainText(edge.button), [...(actionAliases[edge.operationId] ?? []), ...(pageActionAliases[state.id]?.[edge.button] ?? [])]),
        to: edge.to,
        canvasAnchor: location(canvasFile, 'edge', edge.id),
        cases,
      }];
    });
    return {
      id: state.id,
      group: graph.groups[state.id.split('.')[0]],
      ...labelFields(plainText(summary.label), aliases[state.id]),
      visibility,
      availableActions,
      canvasAnchor: location(canvasFile, 'view', state.id),
      variants,
      actions,
    };
  });
  const projectedEdges = new Set(states.flatMap(state => state.actions.map(action => action.id)));
  for (const [operationId, edges] of Object.entries(graph.operationToEdges)) {
    for (const edge of edges) assert(projectedEdges.has(edge), `Current UI anchor missing for ${operationId} (${edge})`);
  }
  // Personal overlays follow the published UI, including renderer controls without a diagnostic ID.
  // A backend-only version bump or a relocated source line in main must not trigger a merge.
  const renderer=frontendModules().map(file=>[file,hash(read(file))]);
  const transitions=states.map(state=>[state.id,state.label,state.visibility,state.availableActions,state.variants,
    state.actions.map(action=>[action.id,action.label,action.kind,action.to,action.operationId??null,action.cases])]);
  const frontendRevision='ui-'+hash(JSON.stringify([renderer,transitions]));
  return {schemaVersion: 1, appVersion: graph.version, revision: graph.revision, frontendRevision, states};
}

export function serializeUserInterfaceGuide({schemaVersion, appVersion, revision, frontendRevision, states}) {
  return [
    '{',
    `  "schemaVersion": ${schemaVersion},`,
    `  "appVersion": ${JSON.stringify(appVersion)},`,
    `  "revision": ${JSON.stringify(revision)},`,
    `  "frontendRevision": ${JSON.stringify(frontendRevision)},`,
    '  "states": [',
    states.map(state => '    ' + JSON.stringify(state)).join(',\n'),
    '  ]',
    '}',
    '',
  ].join('\n');
}
