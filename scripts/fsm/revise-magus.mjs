import {readFileSync} from 'node:fs';
const messages=JSON.parse(readFileSync(new URL('../../frontend/ui/locales/magus.json',import.meta.url),'utf8')).messages;
const label=(id,values={})=>messages[id].zh.replace(/\{(\w+)\}/g,(token,key)=>values[key]??token);
export function resolveMagusOperationLabels(registry){
  return Object.fromEntries(Object.entries(registry).map(([id,value])=>{
    const resolve=selector=>selector.button.startsWith('magus-text:')?{...selector,button:label(selector.button.slice(11))}:selector;
    return [id,Array.isArray(value)?value.map(resolve):resolve(value)];
  }));
}

// Retain MAGUS entry points alongside the upstream physical-workspace model.
const source=(file,needle)=>{
  const path='frontend/'+file;
  const index=readFileSync(new URL('../../'+path,import.meta.url),'utf8').split(/\r?\n/).findIndex(line=>line.includes(needle));
  if(index<0)throw Error('Missing MAGUS source '+needle+' in '+path);
  return path+':'+(index+1);
};
export function reviseMagus(graph){
  const owners=new Map(graph.states.flatMap(state=>state.variants.map(variant=>[variant.id,state])));
  const addVariant=(parent,id,label,see,can,src)=>{
    const state=owners.get(parent);state.variants.push({id,label,see,can,src});owners.set(id,state);
  };
  const add=(fromVariant,toVariant,button,kind,when,gain,src)=>{
    const state=owners.get(fromVariant),to=owners.get(toVariant).id;
    let edge=state.edges.find(edge=>edge.button===button&&edge.kind===kind&&edge.to===to);
    if(!edge)state.edges.push(edge={button,kind,to,cases:[]});
    edge.cases.push({fromVariant,toVariant,when,gain,src});
  };
  const page=needle=>source('features/workflows/Workflows.tsx',needle);
  const jobs=needle=>source('features/tools/MagusResourceJobs.tsx',needle);
  const setup=needle=>source('features/tools/ResourceToolSetup.tsx',needle);
  const results=needle=>source('features/cluster/ClusterResults.tsx',needle);
   const template=needle=>source('features/tools/MagusDraftTemplates.tsx',needle);
   const author=needle=>source('features/tools/MagusAuthoring.tsx',needle);
    const actions=template('data-testid="magus-draft-actions"');
   const extra=template('data-testid="magus-extra-templates"');
   addVariant('app.tool.md','app.tool.magus',label('overview.title'),
     '首屏有三个独立操作、SSH 入口、折叠的其他操作及组合工作流。',
     '按生成、计算或搜索准备输入，也可打开已选资源准备作业。',page("{id==='magus'?"));
   for(const from of ['app.home','app.home.resourcesOpen'])add(from,'app.tool.magus',label('overview.title'),'nav','在工作区首页选择 MAGUS。','打开工具详情；不会连接或提交作业。',source('features/workflows/workflow-catalog.mjs',"{id:'magus'"));
   addVariant('app.tool.magus','app.magus.extraTemplates',label('editor.additional'),'按用途分组的选择器及源码版本登记。','选择用途后打开输入模板。',extra);
   addVariant('app.tool.magus','app.magus.template','MAGUS 输入模板','该操作的输入路径与参数；计算和搜索分别显示适用的方法示例。','切换操作会保留各自的会话草稿，可编辑或导出。',template('data-testid="magus-template-editor"'));
   addVariant('app.tool.magus','app.magus.templateParameters','MAGUS · '+label('editor.advanced'),'当前操作的其他参数与输入文件清单。','编辑模板，不修改 SSH 资源。',template('data-testid="magus-template-parameters"'));
   addVariant('app.tool.magus','app.magus.templateJson','MAGUS · '+label('editor.json'),'当前模板的 JSON 编辑区。','应用修改后可导出 JSON。',template('data-testid="magus-template-json"'));
   addVariant('app.tool.magus','app.magus.author','MAGUS 科学输入',
      '结构生成和搜索显示固定或可变组成、晶胞与任务参数；结构计算显示结构文件、任务与计算方法。',
      '离线编辑；基本检查不运行 MAGUS；其他模板继续可用。',author('data-testid="magus-authoring"'));
    add('app.magus.author','app.magus.author','允许的对称群','input','结构生成或搜索的高级参数已展开。','接受单号、区间和逗号混合写法；失焦后保存到 YAML。',source('features/tools/MagusAuthoringForm.tsx',"l('允许的对称群'"));
     const calculator=needle=>source('features/tools/MagusCalculatorForm.tsx',needle);
     add('app.magus.author','app.magus.author','能量计算方法 / 弛豫优化器','input','正在准备结构计算或搜索。','选择原生计算器；ASE 优化算法与势模型分别配置。',calculator("l('能量计算方法（MainCalculator）'"));
     add('app.magus.author','app.magus.author','添加 MLCalculator','input','正在准备结构计算或搜索。','写入独立的机器学习计算器；机器学习搜索使用 search -m。',calculator('data-testid="magus-author-ml"'));
     add('app.magus.author','app.magus.author','设置多阶段优化','input','正在配置主计算器或机器学习计算器。','排列原生阶段及优化参数；naive 弛豫时按顺序传结构。',calculator('data-testid={`magus-add-chain-'));
     addVariant('app.tool.magus','app.magus.yamlImport','MAGUS · YAML 导入',
      '新建、拖入、选择本机 YAML 或填写路径。','只读取选中的本机文件或当前项目可读的远端文件。',author('data-testid="magus-yaml-import"'));
    addVariant('app.tool.magus','app.magus.yamlEditor','MAGUS · YAML 编辑器',
      '可修改并下载当前输入，自动保存的内容仅归当前会话草稿。','保存并返回；手改字段、注释和插件字段不由整个表单覆盖。',author('data-testid="magus-yaml-editor"'));
    addVariant('app.tool.magus','app.magus.agent','MAGUS · Agent 准备输入',
      '自然语言描述需求。','把请求草稿带到对话；发送由用户确认，回复可打开到对应的编辑器。',author('data-testid="magus-agent-prepare"'));
    add('app.magus.author','app.magus.yamlImport','导入 YAML 文件','input','已打开三类独立任务之一。','展开四种导入方式。',author('data-testid="magus-yaml-import"'));
    for(const [button,needle] of [['选择 YAML 文件','data-testid="magus-yaml-pick"'],['拖入 YAML 文件','data-testid="magus-yaml-drop"'],['按路径打开','data-testid="magus-yaml-path-open"'],['新建空白 YAML','async()=>\'\'']])add('app.magus.yamlImport','app.magus.yamlEditor',button,'action','用户选择对应方式；远端路径走当前项目的原服务。','导入到编辑器，不改源文件；失败或拒绝替换保留当前草稿。',author(needle));
    add('app.magus.author','app.magus.yamlEditor','预览 MAGUS 输入','action','已选定一项 MAGUS 操作。','打开可编辑的 YAML 草稿，不提交。',author('data-testid="magus-yaml-preview"'));
    const example=needle=>source('features/tools/MagusExamples.tsx',needle);
     addVariant('app.tool.magus','app.magus.examples','MAGUS · 载入示例','本任务的官方示例、输入变体、原生命令选项和配套文件简注。','从本机 MAGUS 检出只读载入 YAML；工作台入门示例无需来源目录。',example('data-testid="magus-load-author-example"'));
     add('app.magus.author','app.magus.examples','载入示例','input','已选定生成、计算或搜索任务。','打开相应的示例目录。',example('data-testid="magus-load-author-example"'));
     for(const [button,testid] of [['载入到 YAML 草稿','magus-apply-example'],['改选示例目录并载入','magus-example-source']])add('app.magus.examples','app.magus.yamlEditor',button,'action','已选定示例；当前草稿有内容时须确认替换。','读取示例原文；拒绝或读取失败保留草稿，不执行命令。',example('data-testid="'+testid+'"'));
     add('app.magus.author','app.magus.author','计算器执行方式与子作业资源','input','已选择一个计算器或逐阶段配置。','在 YAML 中设置 serial／parallel、子作业资源及 preProcessing；不修改主作业资源。',source('features/tools/MagusQueueFields.tsx','magus-calculator-queue'));
     add('app.magus.author','app.magus.author','搜索随机生成：执行方式与队列','input','正在准备结构搜索。','单独编辑 generator 队列，而非计算器或主作业。',source('features/tools/MagusQueueFields.tsx','magus-generator-queue'));
     add('app.magus.author','app.magus.author','结构类型','input','正在准备生成或搜索。','二维层使用低维参数；分子构件有独立开关；专项结构按示例准备 YAML。',source('features/tools/MagusAuthoringForm.tsx',"l('结构类型'"));
    add('app.magus.yamlEditor','app.magus.author','保存并返回','action','正在编辑此任务草稿。','使用最后保存的 YAML 并返回表单；不会覆盖源文件。',author('data-testid="magus-yaml-save"'));
    add('app.magus.author','app.magus.author','检查输入','action','已填写或导入部分输入。','仅核对草稿语法与基本字段，不作科学或远端环境结论。',author('data-testid="magus-yaml-check"'));
    add('app.magus.author','app.magus.agent','让 Agent 帮我准备','input','已选定一项 MAGUS 操作。','显示自然语言输入。',author('data-testid="magus-agent-prepare"'));
    add('app.magus.agent','chat.composer.draft','带到 Agent 对话','action','已填写需求或选定输入文本。','把选定的 YAML、阶段模板和未提供项带到当前对话；由用户另行发送，不执行计算。',author('data-testid="magus-agent-send"'));
     const inputFold=needle=>source('features/tools/MagusTemplateEditor.tsx',needle);
     addVariant('app.tool.magus','app.magus.inputFold','MAGUS · 阶段模板编辑器','当前 inputFold/jobPrefix 的文本模板，可从本机选择或读取当前授权项目。','保存会话草稿或明确选择另存位置，不覆盖远端文件。',inputFold('data-testid="magus-template-text-editor"'));
     add('app.magus.author','app.magus.inputFold','编辑模板','action','选定支持文本编辑的阶段模板。','打开与阶段路径对应的模板草稿。',author('data-testid="magus-template-text-open"'));
     add('app.magus.agent','app.magus.inputFold','打开模板','action','联合检查清单显示阶段模板。','可读取或编辑该文件，再返回选择附件。',author("l('打开模板'"));
     for(const [button,needle] of [['打开本机模板','magus-template-read-local'],['读取已绑定的项目文件','magus-template-read-project'],['另存模板文件','magus-template-save-copy']])add('app.magus.inputFold','app.magus.inputFold',button,'action','已选定模板及对应文件来源或另存位置。','只读取获准的文本，或另存本机副本；失败保留编辑内容。',inputFold('data-testid="'+needle+'"'));
     add('app.magus.inputFold','app.magus.author','保存模板草稿','action','模板为受支持的有界文本。','记住编辑内容并返回，不覆盖源文件。',inputFold('data-testid="magus-template-save-draft"'));
     add('app.magus.agent','app.magus.agent','选择要联合检查的输入','input','已打开 Agent 准备面板。','选择并预览当前 YAML 与各计算阶段的文本模板，不自动读取文件或发送。',author('data-testid="magus-review-files"'));
     add('app.magus.agent','app.magus.agent','读取已绑定的阶段模板','action','当前授权项目已绑定尚无草稿的文本模板。','只读取已绑定模板；不发送、不改源文件。',author('data-testid="magus-review-load-bound"'));
    add('chat.message.actions','app.magus.yamlEditor',label('author.agentOpen'),'action','已完成的回复包含绑定当前草稿的 YAML；用户明确打开。','确认后将建议放入对应任务的编辑器。',source('features/conversations/MessageText.tsx','data-testid="magus-adopt-agent-yaml"'));
    add('app.magus.author','app.magus.template',label('author.legacy'),'input','已打开三类独立任务之一。','展开原有文件路径模板与工作台 JSON。',template('data-testid="magus-legacy-templates"'));
    const templates=['app.magus.author','app.magus.template','app.magus.templateParameters','app.magus.templateJson'];
   const overview=['app.tool.magus','app.magus.extraTemplates',...templates];
   for(const from of [...overview,'app.magus.yamlEditor','app.magus.yamlImport','app.magus.agent'])for(const operation of ['generate','calculate','search'])add(from,'app.magus.author',label('overview.action',{operation:label('operation.'+operation)}),'nav','可在离线状态使用。','打开独立科学输入；保留其他操作的草稿。',actions);
   for(const from of ['app.tool.magus',...templates])add(from,'app.magus.extraTemplates',label('editor.additional'),'input','其他操作折叠。','显示分析、检查和维护选项。',extra);
   add('app.magus.extraTemplates','app.tool.magus',label('editor.additional'),'input','其他操作已展开。','收起选择器，不删除模板。',extra);
   add('app.magus.extraTemplates','app.magus.template',label('editor.prepare'),'nav','已选中一项分析、检查或维护操作。','打开相应模板，不启动 MAGUS。',template('data-testid="magus-prepare-extra"'));
   add('app.magus.template','app.magus.template',label('preset.apply'),'input','选择了当前操作的计算方法示例。','用所选示例替换本模板的输入和参数。',template('data-testid="magus-load-preset"'));
   add('app.magus.template','app.magus.templateParameters',label('editor.advanced'),'input','已打开输入模板。','显示结构化的补充参数。',template('data-testid="magus-template-parameters"'));
   add('app.magus.template','app.magus.templateJson',label('editor.json'),'input','已打开输入模板。','查看或编辑模板 JSON。',template('data-testid="magus-template-json"'));
   add('app.magus.templateJson','app.magus.templateJson',label('copy.35a2a76c2781'),'action','已修改 JSON。','应用有效的修改；格式有误时保留输入。',template('editor.invalidJson'));
   for(const from of templates)add(from,'app.magus.template',label('editor.export'),'action','没有未应用的 JSON 修改。','下载模板 JSON，不提交作业。',template('onClick={exportDraft}'));
   for(const from of overview){
     add(from,'ops.resources',label('ssh.select'),'nav','未选定可用 SSH 资源。','打开计算资源管理，不连接或提交作业。',page('data-testid="magus-select-resource"'));
     add(from,'app.resourceTool',label('ssh.selected'),'nav','已明确选中 SSH 资源。','打开该资源的作业入口；若已选生成、计算或搜索，只预选操作筛选，不选择具体方法或提交作业。',page('data-testid="magus-open-selected-resource"'));
     add(from,'work.plan',label('workflow.title'),'nav','需要先生成再计算时。','打开组合工作流，不运行独立操作。',page('className="tool-task-links"'));
   }
   addVariant('app.resourceTool','app.magus.sshFilter',label('ssh.title'),'MAGUS 操作筛选及符合条件的项目、方法、环境和队列。','筛选能用的配置，或查看最近的原作业。',jobs('data-testid="magus-science-operation"'));
   add('app.resourceTool','app.magus.sshFilter',label('editor.operation'),'input','资源返回了 MAGUS 作业清单。','筛选生成、计算、搜索或其他操作，服务授权不变。',jobs('data-testid="magus-science-operation"'));
   add('app.resourceTool','app.rt.custom',label('ssh.testMethod'),'input','展开 MAGUS 环境测试，原资源已提供测试方法。',
     '选择要测试的方法，填写测试输入和队列；不会自行提交。',setup('data-testid="magus-queue-recipe"'));
  addVariant('app.resourceTool','app.magus.draft','MAGUS · 项目科学作业草稿',
    '原资源上已测试的功能、项目、环境和队列，以及用户绑定的输入、参数与资源。',
    '仅选择该项目的有效安装，准备独立科学作业的审阅草稿。',jobs('data-testid="magus-science-target"'));
  addVariant('app.resourceTool','app.magus.review','MAGUS · 原队列作业审阅',
    '原作业 ID、冻结输入散列、提交脚本、执行状态和结果回收区。',
    '审阅后提交一次；反馈未知时核对原作业，不自动重投。',jobs('data-testid="magus-science-review"'));
  add('app.resourceTool','app.magus.draft',label('ssh.method'),'input','当前资源具有该项目的已测试 MAGUS 功能。',
    '选择精确项目及安装，显示该配方的输入与参数；切换物理工作区后清除原作业审阅。',jobs('data-testid="magus-science-target"'));
  add('app.resourceTool','app.magus.review',label('ssh.recent'),'nav','原资源可用且已选择记录。',
    '读取属于该资源和项目的原作业详情，不提交新作业。',jobs('const open='));
  add('app.magus.draft','app.magus.review',label('ssh.review'),'action','原资源可用，已填写受授权输入和资源限制。',
    '冻结输入并显示原生提交脚本；失败时保留输入，不提交队列。',jobs('data-testid="magus-science-draft"'));
  add('app.magus.review','app.magus.review','预检作业输入与资源','action','原服务支持草稿预检，作业未提交且范围未变化。',
     '复查冻结输入散列、安装与队列资源；不启动 MAGUS 或派发。失败时保留原审阅。',jobs('data-testid="magus-science-preflight"'));
   add('app.magus.review','app.magus.review',label('copy.396c7b49de41'),'action','原资源可用，作业仍为未提交草稿，没有待核对的提交。',
    '按原物理工作区、冻结的 MAGUS 安装和项目授权提交一次；工作区已切换时拒绝旧操作，反馈未知时不重复提交。',jobs('data-testid="magus-science-submit"'));
  add('app.magus.review','app.magus.review',label('copy.9d6059e4e2a4'),'action','原资源可用且当前没有其他操作。',
    '核对同一原作业，不创建或重投新作业。',jobs("action:'status'"));
  add('app.magus.review','app.magus.review',label('copy.28637e9435fc'),'action','原作业仍在运行或排队且用户确认取消。',
    '核对原调度器身份后取消该作业，保留取消回执。',jobs("action:'cancel'"));
  add('app.magus.review','app.magus.review',label('restart.prepare'),'action','原搜索已核实中断，已有原生执行与检查点证据。',
    '沿用原队列、冻结输入和安装创建独立续算草稿，等待人工提交。',jobs('data-testid="magus-queue-restart"'));
  add('app.magus.review','app.magus.draft',label('copy.b51787449ee6'),'nav','没有未确认的提交或进行中的操作。',
    '返回原资源的功能和项目选择，不删除原作业。',jobs("setRun(null);setKey('')"));
  add('app.magus.review','app.magus.review','回收结果','action','原作业已到终态且原资源可用。',
    '通过原资源专用回调回收文件与原生报告，保留散列和输入来源。',jobs('<ClusterResults'));
  addVariant('ops.clusterRun.results','ops.clusterRun.magusFrames','MAGUS · 已回收结构分帧预览',
    '原生回执核验的结构、帧序号、轨迹散列及模型身份。',
    '在当前原服务逐帧读取；只读历史仅使用其固定服务的文件预览。',results('showing&&trajectory&&!readRun'));
  add('ops.clusterRun.results','ops.clusterRun.magusFrames','查看 MAGUS 结构','action','已回收轨迹、帧索引与原生 MAGUS 回执，且原服务可用。',
    '按原作业和轨迹散列显示结构，不把原资源读取转发给其他作业服务。',results('function open('));
  add('ops.clusterRun.magusFrames','ops.clusterRun.magusFrames','上一帧 / 下一帧','action','原服务可用且目标帧在索引范围内。',
    '核对轨迹身份后显示指定帧，拒绝过期读取结果。',source('features/cluster/MagusFrameViewer.tsx','export default'));
}
