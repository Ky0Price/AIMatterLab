import {readSource} from './portable-canvas.mjs';

function reviseInvocationViews({state,variant,revise,link,dropCases,anchor,taskPage}) {
  const task='work.task',roadmap='work.roadmap',compact='work.roadmap_compact',node='work.roadmap_node';
  const first='work.task_primary',second='work.task_secondary',group='work.task_group',members='work.task_group_members';
  const saving='work.task_saving',uncertain='work.task_native_unconfirmed';
  const fieldForm='frontend/ui/ParameterFields.tsx',scientific='frontend/ui/ScientificParameterEditor.tsx';
  const editor='frontend/features/workflows/WorkflowInvocationEditor.tsx',native='frontend/features/workflows/useWorkflowNativeParameters.ts';
  const diagram=marker=>anchor('frontend/features/workflows/WorkflowRoadmap.tsx',marker),page=marker=>anchor(taskPage,marker);
  const diagramRoot=diagram('data-testid="workflow-roadmap"'),cards=page('className="visual-step-heading"');
  const graphForm=page('data-testid="roadmap-invocation-editor"'),groupForm=anchor(editor,'className="invocation-group-primary"');
  const unmatched='work.task_invocation_unmatched';
  const graphFields=page('graphInvocation?<WorkflowInvocationEditor'),listFields=page('<WorkflowInvocationEditor invocation={invocations.get(step.id)!}');
  const tierMenu=anchor(scientific,"className={groupClassName??'advanced-field-group'}"),memberMenu=anchor(editor,'className="invocation-group-members"');
  const choose=diagram('function choose(key:'),diagramClose=diagram("aria-label={t('关闭节点详情')}");
  const chooseInvocation=page('function chooseGraph('),groupButton=diagram('data-roadmap-group={display.id}');
  const noInvocationFields=page("invocationText('没有可唯一关联的调用字段");
  const writeStatus=page('data-testid="workflow-parameter-status"'),scalarSave=page('function patch(');
  const closeGraph=page('data-testid="close-roadmap-invocation"'),closeListGroup=page('if(listGroup)restoreFocus(listGroup.trigger);setListGroup(undefined);');

  revise(roadmap,{label:'计算流程图',see:'图上保留各个工具调用。长图可在蓝色产物检查点分行，后续行引用同一产物或所需初始输入；这些是依赖说明，不是作业回执。',
    can:'选择工具节点或语义组查看调用参数。初始输入、端口、目标产物和蓝色检查点打开只读详情。可缩放、平移或调整高度。',src:diagramRoot});
  variant(roadmap,compact,'紧凑流程图','图的高度缩小，节点和组仍可操作。','可选择同样的节点或组，也可放大图。',diagramRoot);
  revise(node,{label:'流程图节点详情',see:'输入、目标、端口或产物检查点的来源与要求；蓝色检查点显示生产步骤与使用端口。步骤节点旁可见工具信息。',
    can:'只读核对来源或关闭详情。标为待确认的输入或目标可向原会话草稿加入确认文字；只有可编辑的工具步骤提供依赖与组件编辑。',src:diagram('className="roadmap-detail-heading"')});
  dropCases((c,e)=>['流程图节点 / 查看流程图','收起计算流程图','展开计算流程图','点击节点','定位参数','在对话中确认','关闭节点详情'].includes(e.button)&&[task,roadmap,compact,node].includes(c.fromVariant));
  for(const [to,mode] of [[roadmap,'放大'],[compact,'紧凑']])link(task,to,'auto','显示计算流程图',
    '打开已有节点的流程；按视口或上次选择显示'+mode+'视图。','图在模块列表上方；绑定工具组时按指定标识和版本读取图依赖，不打开管理区、不编辑或执行。',diagramRoot,[page('toolGroups.read(groupId,groupVersion)')]);
  const size=diagram('data-testid="roadmap-size-toggle"'),resize=diagram('data-testid="roadmap-resize"');
  link(roadmap,compact,'input','收起计算流程图','当前图是放大视图。','减少图占用的高度，保留节点和组。',size);
  link(compact,roadmap,'input','展开计算流程图','当前图是紧凑视图。','放大同一张图。',size);
  link(roadmap,roadmap,'input','调整流程图高度','展开视图的分隔条可拖动，也可用方向键、Shift 加方向键或 Home / End。','在允许范围内调整高度，不改变图或参数。',resize);
  link(roadmap,roadmap,'input','双击重置流程图高度','展开视图的分隔条可操作。','恢复初始高度。',resize);
  for(const edge of state(roadmap).edges.filter(e=>['缩放／适应画布／平移','流程图范围','待明确'].includes(e.button))){
    const original=edge.cases.filter(c=>c.fromVariant===roadmap);
    for(const c of original)link(compact,c.toVariant===roadmap?compact:c.toVariant,edge.kind,edge.button,c.when,c.gain,c.src,c.otherSources);
  }

  variant(task,first,'调用一级参数','图下就近打开调用区，或在模块列表展开同一调用。两处共用字段、草稿和原生来源。',
    '直接编辑可写的一级参数，并可打开二级参数；来源不明或只读的值不能当成可写字段。',anchor(editor,'export function WorkflowInvocationEditor('));
  variant(task,second,'调用二级参数','显示其余声明、实际原生来源及调用端口（如有）。',
    '核对端口、出处与原文；只修改有权限且已核对为可写的字段。收起不会保存或提交。',tierMenu);
  variant(task,group,'语义组一级参数','图和模块列表打开同一语义组；各成员的字段、原生条目、来源与注记仍按独立调用列出。',
    '编辑已确认的独立字段，查看只读来源或展开二级区；分组不合并步骤、输入或作业。',groupForm);
  variant(task,members,'语义组二级参数','显示各成员自己的调用、参数与端口。','逐成员核对来源和参数，可收起成员明细。',memberMenu);
  variant(task,unmatched,'调用字段尚未关联','显示工具步骤和未能匹配字段的提示。','核对实际模块和来源，或关闭调用区；不猜测字段。',noInvocationFields);
  for(const from of [roadmap,compact,node,first,second,group,members,unmatched]){
    link(from,first,'nav','点击节点','点击可关联调用的工具节点，或聚焦后按 Enter / Space；不是冻结工具组，也不是再次激活同一节点以关闭。',
      '在图下打开调用区；同一调用的列表编辑收起。',choose,[graphForm,graphFields]);
    link(from,unmatched,'nav','点击节点','在当前草稿图中选择尚未展开的工具节点，但没有唯一可关联的调用。',
      '显示节点信息和未能关联的提示，不猜测可编辑字段。',choose,[noInvocationFields]);
    link(from,node,'nav','点击节点','选择尚未展开的初始输入、目标产物、端口、行内引用、蓝色检查点或冻结工具组的只读工具节点。',
      '打开只读详情，核对来源、格式及生产和使用端口；不改写参数、依赖或运行状态。',choose,
      [diagram('const selected:DetailNode|undefined='),anchor('frontend/features/workflows/RoadmapGraphic.tsx','data-resource-key={resource}')]);
    link(from,group,'nav','选择图中语义组','图显示语义组，用户激活尚未在图中打开的组名。','在图下打开该组的调用参数，关闭列表里的组详情。',groupButton,[graphForm,groupForm]);
  }
  for(const [ids,button,control] of [[[first,second,unmatched],'点击节点',choose],[[group,members],'选择图中语义组',groupButton]]){
    for(const from of ids)link(from,task,'nav',button,'再次激活图上当前打开的同一调用或组。','收起图下调用区，焦点返回原节点或组名；草稿保留。',control,[chooseInvocation]);
  }
  for(const [to,mode] of [[roadmap,'放大'],[compact,'紧凑']]){
    link(node,to,'close','关闭节点详情','当前是'+mode+'图，详情已打开；点击关闭或在画布按 Escape。',
      '只收起图内详情，不修改草稿。',diagramClose,[diagram("if(e.key==='Escape'){onSource()")]);
    link(node,to,'nav','点击节点','当前是'+mode+'图，再次选择同一已展开的只读节点。',
      '收起只读详情，不修改草稿。',choose);
  }
  link(unmatched,task,'close','关闭调用参数','图下显示调用字段未关联。','关闭调用区、将焦点还给原工具节点，不修改参数。',closeGraph);
  const structure='work.roadmap_edit',structureEdit=diagram("t('编辑步骤依赖与组件')");
  const stepEditor=marker=>anchor('frontend/features/workflows/RoadmapStepEditor.tsx',marker);
  const closeStructure=diagram('function closeEditor(');
  const structureForm=stepEditor('className="roadmap-step-editor"');
  revise(structure,{see:'工具步骤的先决步骤与同次调用组件；与调用参数分开编辑。',can:'保存步骤或取消。保存不提交作业。',src:structureForm});
  dropCases((c,e)=>([node,first,second,unmatched].includes(c.fromVariant)&&e.button==='编辑步骤依赖与组件')||
    (c.fromVariant===structure&&['取消','保存步骤'].includes(e.button)));
  for(const from of [node,first,second,unmatched])link(from,structure,'action','编辑步骤依赖与组件',
    '图中选中工具步骤，原流程草稿可编辑；不是冻结组，没有保存、导航或其他编辑锁。',
    '打开该节点的依赖与组件编辑器，区别于调用参数编辑。',structureEdit,[structureForm]);
  link(structure,node,'close','取消','已打开结构编辑器，尚无在途保存。',
    '不保存结构变更，恢复图内工具详情和节点焦点。',stepEditor("t('取消')"),[closeStructure]);
  link(structure,node,'action','保存步骤','结构修改有效，原草稿可写，服务确认保存。',
    '刷新同一草稿，恢复工具详情和节点焦点；不提交作业。',stepEditor("t('保存步骤')"),[closeStructure]);
  link(structure,node,'action','保存步骤','未修改依赖或组件且可使用保存按钮。',
    '关闭编辑器，不写入草稿。',stepEditor('if(!dependenciesChanged&&!componentsChanged)'),[closeStructure]);
  link(structure,structure,'action','保存步骤','结构校验、保存或刷新失败。',
    '保留编辑器并显示原因，不宣称改动已核对。',stepEditor('}catch(error){setError('));
  link(node,'chat.composer.draft','nav','在对话中确认','原图把此输入或目标标为待确认，原会话可核对。',
    '在原会话准备确认文字；由用户决定是否发送，不更改草稿值或提交作业。',diagram("t('在对话中确认')"),[anchor('frontend/app/App.tsx','function askAgent(')]);

  dropCases((c,e)=>[task,'work.task_inputs_needed'].includes(c.fromVariant)&&['展开步骤 / 编辑参数','修改参数','编辑参数'].includes(e.button));
  const listGroup=page('data-module-group={group.id}'),openListCard=page('if(sameGraph||inOpenGroup)closeGraph()');
  for(const from of [task,'work.task_inputs_needed',first,second,group,members,unmatched]){
    link(from,first,'input','展开模块卡','激活折叠的模块标题；也可从图中同一调用切换到列表。','展示同一调用的一级参数和可用的二级入口；收起同一调用的图下编辑区。',cards,[openListCard,listFields]);
    link(from,group,'nav','选择列表中的语义组','模块列表显示该组，用户激活尚未在列表打开的组名。','打开该组的一级参数和来源，关闭图中调用区。',listGroup,[groupForm]);
  }
  for(const from of [group,members])link(from,task,'nav','选择列表中的语义组','再次激活列表中当前打开的组名。',
    '收起列表组详情，不清除该组的草稿。',listGroup,[page('setListGroup(listGroup?.id===group.id?undefined:')]);
  link(first,second,'input','二级参数','该调用有其他字段、原生说明或端口。','展开二级资料，不修改参数。',tierMenu,[anchor(editor,'function InvocationPorts(')]);
  link(second,first,'close','收起二级参数','单个调用的二级区已展开。','仅收起此区，不清除草稿。',tierMenu);
  link(group,members,'input','二级参数','展开「二级参数 · 独立调用及端口」。','显示各成员自己的参数、来源与端口。',memberMenu);
  link(members,group,'close','收起二级参数','成员明细已展开。','保留该组一级条目，不保存或提交。',memberMenu);
  const nativeSave=anchor(scientific,'data-testid="native-operand-save"');
  const guardedNativeSave=anchor(native,'async function onSave(');
  const scientificBlocked=anchor(scientific,'export function scientificBlockedFields(');
  const retryNative=anchor(editor,'onClick={()=>native.retry(scope)}'),discardNative=anchor(editor,'onClick={()=>native.discard(scope)}');
  for(const from of [first,second,group,members]){
    link(from,saving,'input','修改字段','当前字段已声明且可写，任务和来源不变，无不相容写入或执行锁。',
      '在原草稿按顺序保存该字段，不提交作业。',scalarSave,[writeStatus,scientificBlocked]);
    link(from,saving,'action','保存此操作数','任务和来源、修订及操作数确切匹配，已确认可写，无其他在途写入或尚未核对的原生修改。',
      '只保存一个操作数，回读草稿及实际来源后才确认保存；不运行科学检查。',nativeSave,[guardedNativeSave,writeStatus]);
    link(from,from,'action','重试读取','当前调用显示原生来源读取失败、忙或执行锁尚未核对，且没有待核对的写入。',
      '只读核对本调用原来源；没有可靠回执、锁未解除或范围变化时仍不写。',retryNative);
    link(from,from,'action','丢弃旧来源的未保存值','保留的操作数缓冲不属于当前有效原生来源。',
      '仅清除该调用的旧缓冲，不覆盖新来源。',discardNative);
    link(from,task,'close','关闭调用参数','图下的调用区已打开；点击关闭或在区内按 Escape。',
      '关闭详情、将焦点还给原入口；不把旧来源缓冲带到另一来源。',closeGraph);
    if(from===group||from===members)link(from,task,'close','关闭调用参数','打开的是列表语义组；点击关闭或在区内按 Escape。',
      '收起所选组并返回原组入口。',closeListGroup);
  }
  for(const from of [first,second])link(from,task,'close','收起模块卡','从列表打开的模块卡仍展开。','收起此卡，返回一级预览。',cards);
  link(group,group,'action','预览批量修改','明确选择了至少两个不同成员的兼容、独立可写标量字段，且新值有效。',
    '只列出确切的成员和字段；原生条目、共用字段和未核对来源不批量写入。',anchor(editor,"text('预览批量修改'"));
  const batchSave=anchor(editor,'data-testid="invocation-batch-save"');
  link(group,saving,'action','确认并保存所列字段','已预览且选择、声明、值、原任务修订和写入范围仍匹配。',
    '只保存所列字段，不发起计算。',batchSave,[page('async function applyBatch(')]);
  link(group,group,'action','确认并保存所列字段','保存前的只读核对发现原草稿或所选字段已变化。',
    '完成 0 项，不尝试所列字段；核对后才可重新预览。',batchSave,[page('草稿已变化：已完成 0 项')]);

  revise(task,{see:'流程图与模块列表共享两级调用参数。列表卡折叠时预览一级参数；选择图中工具或语义组后在图下展开。普通草稿不因项目来源或已绑定的工具组而读取管理区；可见流程图仍可读取绑定的准确组版本。',
    can:'编辑原字段、定位缺项或查看实际文件；复核是独立的可选操作，运行和历史核对各有入口。',src:page('className="workflow-modules"')});
  revise('work.task_inputs_needed',{see:'模块标出缺项或待确认事项；无法确认的输入来源不作推断。',
    can:'定位到实际字段，或展开步骤核对文件用途及参数。',src:page('function locateMissing(')});
  revise(saving,{see:'同一草稿正在保存字段或原生操作数，以原回执为准。',
    can:'普通字段可以继续编辑，按输入顺序保存；原生或批量操作占用写入通道时等待回执。旧回执只确认当时发出的修改。',src:writeStatus});
  const saveError='work.task_save_error',retryFields=page('onClick={()=>void retrySave()}');
  revise(saveError,{see:'普通字段尚未保存；原草稿保留本机修改。切到另一来源时只提示返回原来源核对。',
    can:'只有回到原草稿与来源，才能重试保存待存字段；原生修改待核对时使用只读回查。',src:writeStatus});
  dropCases((c,e)=>(c.fromVariant===saveError&&e.button==='重试保存')||
    (c.fromVariant===saving&&e.kind==='auto'&&[task,saveError].includes(c.toVariant)));
  const retrySave=page('async function retrySave(');
  link(saveError,saving,'action','重试保存','普通字段保存失败；仍在同一原来源，按钮可用且没有其它写入。',
    '保存原草稿中的待存字段，不自动回放原生写入或提交作业。',retryFields,[retrySave]);
  link(saveError,task,'action','重试保存','原来源收到这一次待存字段的保存回执，已无后续待存值。',
    '更新同一草稿的共享值，撤下未保存提示；不提交作业。',retryFields,[retrySave,writeStatus]);
  link(saving,task,'auto','普通字段保存完成','原草稿回执已确认本次字段编辑；没有后续待存字段。',
    '以原回执更新共享草稿，不把编辑后的参数视为已运行。',page('rememberEditReceipt(saved);'),[writeStatus]);
  link(saving,saveError,'auto','普通字段尚未保存','当前草稿收不到字段保存回执，仍有本机待存字段。',
    '保留原来源的待存字段并显示提示，不将它们发往另一来源。',page('const foreignPending='),[writeStatus]);
  variant(task,uncertain,'原生修改待核对','保存回执丢失、冲突或实际来源尚未回读；未自动重试。',
    '只回读当前草稿与原来源，不重写或执行；旧来源输入不能套用到新来源。',writeStatus);
  link(saving,uncertain,'auto','原生修改待核对','原生保存回执丢失、过期或冲突，或保存应答还没有匹配的实际回读。',
    '保留待核对记录；原生写入和执行不能据此继续，不自动重复写。',anchor(native,"model.pending=pending;model.outcomes.set(id,acknowledged?'acknowledged_unread'"),[writeStatus]);
  const nativeReadback=anchor(native,"const status=exact?'saved'");
  const sourceMismatch=anchor(native,"model.outcomes.set(stepId,'readback_mismatch')");
  link(saving,task,'auto','原生修改未保存','原服务明确返回只读、能力不支持或其他未保存状态，不是待核对的应答。',
    '展示原返回状态并在同源重读实际输入，不将应答当成成功，不自动再次写入。',anchor(native,'model.outcomes.set(id,status);'),[writeStatus]);
  for(const [to,when,outcome] of [
    [task,'同一草稿及实际来源可读；保存回执与来源匹配、读回更新的修订，或只核对到当前版本而没有保存回执。','只有回执与来源吻合才显示已保存；其余只展示实际版本，不代替写入回执。'],
    [uncertain,'原来源仍不可读，或修订未更新且回读与待核对的保存记录不匹配。','保留待核对，本次不重新发送修改。'],
  ])link(uncertain,to,'action','回读当前草稿与来源',when,outcome,page('data-testid="recheck-native-draft"'),
    [anchor(editor,'data-testid="recheck-invocation-native"'),anchor(native,'async function recheck('),to===task?nativeReadback:sourceMismatch]);
  link(saving,task,'auto','读回已保存的原生修改','回读同一草稿与实际来源，原修订及保存回执已核对。',
    '刷新共用参数与来源；切换图或列表时仍读取同一草稿，不派发作业。',nativeReadback,[writeStatus]);
  link(first,first,'input','步骤条件与说明','该步骤有说明或可选条件。','展开或收起说明，不改条件。',page("summary={t('步骤条件与说明')}"));
  dropCases((c,e)=>state(c.fromVariant)?.id===task&&[
    '点击关键参数 / 定位缺项 / 模块缺项','定位缺项 / 点关键参数','定位缺项 / 点推荐参数','推荐参数 / 定位模块缺项',
    '预览文件','完整路径','已手动修改',
  ].includes(e.button));
  const locateField=page('function locateField('),findMissing=page('function locateMissing(');
  const locateMissing=page('onClick={()=>locateMissing()}'),fieldPreview=page('onClick={()=>locateField(step.id,field.key)}');
  for(const from of [task,'work.task_inputs_needed']){
    for(const [label,when,control,handlers] of [
      ['点击一级参数预览','模块卡折叠，点击显示字段和值的预览条目。',fieldPreview,[locateField]],
      ['定位模块缺项','模块标记待补充，选择该模块的缺项入口。',page('onClick={()=>locateMissing(step.id)}'),[findMissing,locateField]],
      ['定位缺项','当前列表上方有缺项，点击「定位缺项」。',locateMissing,[findMissing,locateField]],
    ])for(const [to,tier] of [[first,'一级'],[second,'二级']])link(from,to,'nav',label,when+' 当前页可在'+tier+'参数区定位目标字段。',
      '展开模块卡，按需打开二级参数，只滚动工作区内容，标题栏和侧栏不动。聚焦可操作控件，无则聚焦字段；只读字段仍只读。定位不编辑、保存或执行。',control,handlers);
    link(from,from,'nav','定位缺项','从列表上方发起定位，没有可定位的结构化字段，但流程仍有待确认事项。',
      '展开「待确认事项」，仅在工作区内容中定位并聚焦其标题；不替用户选择、填值、保存或执行。',locateMissing,[findMissing,page('function locateRequirements(')]);
  }
  const file='work.task_file',previewFile=anchor(fieldForm,"aria-label={t('预览实际文件')"),fileRead=page('async function previewFile(');
  const filePanel=page('data-testid="task-input-preview"'),retryPreview=page('onClick={()=>void previewFile(filePreview.path)}');
  const nativeText=anchor(scientific,'className="scientific-source-preview"');
  const fullPath=anchor(fieldForm,"summary={t('完整路径')}"),fieldNotes=anchor(fieldForm,'className="parameter-notes"');
  revise(file,{see:'按实际文件展示路径、哈希、大小及可读文本。读取中或失败有明确提示。',can:'关闭或按原路径重新读取；可选取实际文本证据加入普通会话草稿。读取不代表验证通过。',src:filePanel});
  dropCases((c,e)=>c.fromVariant===file&&['重新读取','关闭预览'].includes(e.button));
  for(const from of [first,second,group,members]){
    link(from,file,'action','预览实际文件','文件行显示可用的预览按钮，参数没有待保存修改，原任务仍可见。',
      '按该字段路径读取文本或文件身份；二进制只显示元数据，范围变化时丢弃旧结果。',previewFile,[fileRead]);
    link(from,from,'input','完整路径','展开的字段有文件条目。','展开对应路径；来源和执行输入清单只读，只有可写文件字段可更改路径。',fullPath);
    link(from,from,'input','已手动修改','当前字段有手动编辑说明。','查看字段标识及来源说明。',fieldNotes);
  }
  for(const from of [first,second,members])link(from,from,'action','预览实际文件',
    '条目的原生来源已读回，路径与当前调用的已核对来源相同，界面提供预览。',
    '就近显示只读行和完整原文，不发起保存，不把原文当作执行或验证回执。',nativeText,[anchor(scientific,'source&&origin.path===source.path?()=>setPreview')]);
  link(file,file,'action','重新读取','原文件预览读取失败，原任务仍可见且作业服务可访问。','只读重查原文件；不改参数或执行草稿。',retryPreview,[fileRead]);
  link(file,task,'close','关闭预览','文件预览已打开。','只收起文件预览；不改动模块展开状态或草稿。',filePanel);
}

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
    'chat.message.branchPreview', 'chat.message.branching', 'chat.options.model',
    'chat.workspace.open','chat.workspace.closed','chat.workspace.loading','chat.workspace.error','chat.options.newWorkflow']);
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
  function link(from, to, kind, button, when, gain, source, otherSources = []) {
    const owner = state(from), target = state(to).id;
    let edge = owner.edges.find(e => e.to === target && e.kind === kind && e.button === button);
    if (!edge) {edge = {to:target,kind,button,cases:[]};owner.edges.push(edge);}
    if (edge.cases.some(c => c.fromVariant === from && c.toVariant === to && c.when === when)) return;
    edge.cases.push({fromVariant:from,toVariant:to,when,gain,src:source,order:owner.edges.indexOf(edge),...(otherSources.length&&{otherSources})});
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
  for(const [from,oldLabel,button] of [['work.task','重新连接 / 连接并关联此草稿','重新连接'],['work.deploy_context','恢复此流程的连接','恢复此流程的连接']]) {
    dropCases((c,e)=>c.fromVariant===from&&e.button===oldLabel);
    link(from,'ops.chooser','nav',button,'当前为未绑定的草稿，没有已选且可用的 SSH 资源。','打开计算资源选择器；不自动创建或分配连接。',app('else openComputeResources();'));
    link(from,'ops.chooser.service','nav',button,'原 SSH 档案已保存在流程中，但该档案的终端尚未选中。','打开对应 SSH 档案和版本的作业服务配置；不改绑定。',app('else configureTerminalSsh({profileId:binding.profileId'));
    link(from,'term.main','nav',button,'已选 SSH 终端匹配原绑定，或未绑定草稿已选活动 SSH 终端。','复用已选终端核对原登录，不新开终端。',app('function reuseSelectedTerminal('));
  }
  const bindDraft='连接并关联此草稿';
  const bindDraftControl=anchor(files.task,'data-testid={legacyBinding?\'connect-bind-draft\'');
  link('work.task','ops.chooser','nav',bindDraft,'当前会话仍拥有可恢复的旧草稿，没有已验证且流程可用的 SSH 连接。','打开 SSH 连接选择器，等待用户核对原连接；此次不修改草稿。',bindDraftControl);
  link('work.task','term.main','nav',bindDraft,'选中的 SSH 连接已经认证，但未核对到同一档案版本的原作业服务。','打开已选 SSH 的原终端，不绑定、不启动另一个连接。',app('setWorkerRestoring(false);reuseSelectedTerminal(resource);'));
  link('work.task','work.task','action',bindDraft,'旧草稿归当前会话，且核对到同一已验证 SSH 连接、档案版本及原作业服务。','请求绑定该草稿；当前范围不变且成功时刷新关联。失败时保留原草稿并显示操作编号，不提交计算。',app("operationFailed('compute.bind-draft'"));
  link('work.run','work.run','action','核对原记录','本地提交仍待核对，当前是同一原记录和可连接的原服务。','只读原作业。仅确认仍未提交时恢复人工提交入口，须重新确认。',anchor(files.run,'function checkOriginalSubmission()'));
  const draft='chat.composer.draft', model='chat.composer.model', effort='chat.composer.effort',
    permission='chat.composer.approval', workspace='chat.composer.workspace',
    latest='chat.history.latest', scrolled='chat.history.scrolled', directory='chat.history.directory', locating='chat.history.locating',
    message='chat.message.actions', selected='chat.message.selected';
  const turnDirectory=marker=>anchor(files.directory,marker),outline=marker=>anchor(files.outline,marker);
  const history=marker=>anchor(files.history,marker);
  revise('chat.options.open', {see:'服务商、账号、会话审批记录、上下文、回车行为及工具状态。',can:'按连接状态调整设置、查阅会话审批、导入会话或收起选项。'});
  const chatScroll=agent('className="chat-scroll"');
  revise(latest,{see:'当前会话的正文、回合目录、来源及历史分页入口。',can:'查找正文、定位回合、加载历史或手动滚动阅读。',src:chatScroll});
  revise(scrolled,{see:'当前页内的阅读位置；新内容抵达时仍可手动向上或向下滚动。',can:'在最新页滑到底部以恢复跟随；也可显式回到底部或从历史分页读回最新页。',src:agent('function observeScroll(')});
  link(scrolled,latest,'input','手动向下滚到底部','在最新一页，用户通过滚轮、卷动条或触控把正文滚到末尾附近。','恢复跟随最新消息，不需要点回到底部；不发送消息、不读取另一会话。',agent('function observeScroll('));
  dropCases((c,e)=>c.fromVariant==='chat.options.open'&&e.button==='恢复原作业服务');
  const restoreWorker=agent("markOperationError('chat.restore-worker',error)");
  link('chat.options.open','ops.chooser.service','action','恢复原作业服务','流程绑定原 SSH 档案，且当前没有相符的活动连接。','打开原档案版本的作业服务设置；不自动登录、连接或提交作业。',restoreWorker);
  link('chat.options.open','term.main','action','恢复原作业服务','已选活动 SSH 终端匹配原流程的档案和版本。','展开原连接的终端以供核对，不切换到其他连接。',restoreWorker);
  link('chat.options.open','chat.options.open','action','恢复原作业服务','原服务为已退役的本地服务，或历史来源不可核对。','保留原会话并提示来源不可接入，不启动服务。',restoreWorker);
  const generationControl=agent('data-testid="agent-planning-mode"');
  revise(draft,{label:'对话草稿与生成计算流程',see:'当前对话的草稿与「生成计算流程」开关。新对话默认关闭。',can:'继续普通对话、请助手整理讨论，或手动开启流程生成。',src:generationControl});
  revise('chat.composer.planning',{label:'生成计算流程已开启',see:'同一对话内已开启流程草稿的生成或编辑。',can:'发送补充信息或关闭生成。创建草稿不等于批准计算、部署或提交。',src:generationControl});
  const notice=anchor('frontend/features/diagnostics/DiagnosticNotice.tsx','data-testid="diagnostic-repair"');
  const staged=agent('data-testid="composer-diagnostic-tag"');
  variant(draft,'chat.composer.diagnostic','已附诊断证据','草稿中的诊断 ID、原操作编号及摘要。','可查看证据标记、移除附件或自行决定是否发送。',staged);
  link('app.shell','chat.composer.diagnostic','action','交给 Agent 修复','工作台显示可修复的诊断，成功创建范围与当前会话一致的附件。','把摘要及操作编号放入该普通会话的可审阅草稿，不发送消息。已有不同草稿时先提示如何处理。',notice);
  link('app.shell',draft,'action','交给 Agent 修复','无法创建诊断附件。','仍可审阅简短诊断草稿；不自动发送消息或执行操作。',app('function openDiagnosticRepair('));
  link('work.deploy_receipt','chat.composer.diagnostic','action','交给 Agent 修复','该诊断适用于原流程，原会话绑定及附件创建均已核对。','将证据放入原流程会话的草稿，等待用户决定是否发送；结果待核对时不重复提交。',notice);
  link('chat.composer.diagnostic',draft,'input','移除诊断附件','诊断附件已附在当前草稿。','清除该附件标记，不发送草稿。',agent('data-testid="composer-diagnostic-remove"'));
  const sending=agent('async function send(');
  revise('chat.turn.preparing',{src:agent("phase:'preparing',cancelled:false")});
  link(draft,'chat.turn.preparing','action','发送明确的新流程请求','输入框包含明确的新流程请求，且当前可以发送。','从当前对话准备这一轮；发送请求本身不执行计算。',sending);
  const bias=state('work.bias');bias.edges=bias.edges.filter(edge=>edge.button!=='历史会话');
  revise('work.bias',{can:'返回当前流程，或在无关联流程时请助手先起草，不构建或运行。',src:app("{section==='bias'&&")});
  rename('work.bias','开启任务规划','生成计算流程',app("tr('请基于我的实际体系准备 pyGAS"));
  rename(draft,'任务规划模式','生成计算流程',generationControl);
  rename(draft,'取消任务规划模式','关闭生成计算流程',generationControl);
  for(const edge of state(draft).edges.filter(e=>e.button==='生成计算流程'))for(const entry of edge.cases)entry.gain='为本会话启用流程生成；尚未执行或提交任何作业。';
  link(draft,'chat.composer.planning','auto','助手将讨论整理为流程草稿','本会话的讨论已成形或用户请求整理，并收到了保存草稿的当前会话回执。','原对话的生成开关同步开启，可通过「打开当前流程」查看已保存草稿；不打断其他对话，不授予算力。',agent('setWorkflowId(c.taskId??null)'));
  revise(message,{label:'消息正文和附件',see:'当前会话可读的消息与附件。',can:'划选可见正文或预览附件。',src:src('selection',63)});
  state(message).mergeReason='消息正文与选区浮层共享同一段会话内容。';
  variant(message, selected, '已划选会话文字', '选区附近出现「添加到会话」。', '追加带引用符号的选区到草稿，或关闭。', src('selection',180));
  const directoryControl=turnDirectory('data-testid="conversation-turn-directory"');
  variant(latest, directory,'浏览回合目录','纵向回合标记、当前位置和键盘焦点。','用方向键或 Home / End 浏览标记，按 Enter 或空格定位所选回合。',directoryControl);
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
  const directoryEntry=turnDirectory('data-testid="conversation-turn-directory-entry"');
  const moveDirectory=turnDirectory('function move(');
  const jump=outline('function jump('),locateTurn=outline('onLocate(entry.turnId)');
  const readAnchor=agent("void loadHistoryPage('locate',");
  link(latest,directory,'nav','聚焦对话目录','目录包含可读回合','焦点进入回合标记；不跳转正文。',directoryEntry,[directoryControl]);
  link(directory,directory,'input','方向键 / Home / End','焦点在回合标记上','只移到相应目录标记，必要时滚动目录；正文保持读位。',moveDirectory,[directoryControl]);
  link(directory,scrolled,'nav','定位当前页回合','用户激活目录条目且回合已在当前页。',
    '只在 .chat-scroll 内定位并标记该回合，保持该处读位；键盘焦点不移入正文。',jump,[directoryEntry,chatScroll]);
  link(directory,locating,'nav','定位未加载的回合','用户激活当前会话中尚未加载、有已保存标识的回合。',
    '先读取目标页，等目标渲染后定位；键盘焦点不移入正文。',locateTurn,[directoryEntry,agent('onLocate={turnId=>'),readAnchor]);
  const localHistoryHandler=agent('function openHistoryLocation('),historySelection=app('async function openHistoryLocation(');
  const historyTarget=state(locating).id,searchResults='chat.history.searchResults';
  const historyCases=(from,to,kind,button)=>state(from).edges
    .find(e=>e.to===historyTarget&&e.kind===kind&&e.button===button).cases.filter(c=>c.fromVariant===from&&c.toVariant===to);
  for(const entry of historyCases(latest,locating,'nav','返回来源'))Object.assign(entry,{
    gain:'必要时先选择来源会话；按保存的消息锚点请求定位，未加载时先读目标页。',
    src:history('className="text-button chat-original-source"'),otherSources:[localHistoryHandler,historySelection,readAnchor],
  });
  for(const entry of historyCases(searchResults,locating,'nav','打开命中片段'))Object.assign(entry,{
    gain:'按选中的消息锚点发起定位；跨会话时先选择所属会话，未加载时读取目标页。定位未完成前不视为成功。',
    src:history('onClick={()=>onOpen(anchor)}'),otherSources:[localHistoryHandler,historySelection,readAnchor],
  });
  for(const entry of historyCases(locating,scrolled,'auto','定位读取并渲染'))Object.assign(entry,{
    when:'请求仍属于当前会话，目标回合或指定消息已渲染且存在。',
    gain:'如目标在折叠的工具组内则展开；只在 .chat-scroll 内定位，标记目标并保留读位。不发送消息或重跑。',
    src:agent("row.setAttribute('data-located','true')"),
    otherSources:[agent('historyJump.conversationId!==historyConversationId)return;'),agent('if(!current()||operation!==historyOperation.current)return;'),agent('saveReadingPosition();setHistoryJump(undefined)'),chatScroll],
  });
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
  const originalControl=anchor('frontend/features/conversations/ChatMessage.tsx','data-testid="agent-open-original-run"');
  const observeOriginal=agent("'compute.managed.observeToolRun',request");
  const openOriginal=app('async function openChatOriginalRun('),readIndexed=app('async function openIndexedRun(');
  const pinnedReadOnly=app('const pinnedReadOnly='),reviewableRun=runReview('const reviewable=!history&&!workflowBound&&unsubmitted');
  const archiveCandidate=app('const archiveCandidates=exact?[]:allJobs.filter(job=>'),migratedRecord=app('const migrated=!exact&&archiveOf(record,id,location)');
  const originalObserved=agent('updateObservedSubmission(activity,receipt)');
  const originalConfirmed='已在原会话核对作业引用、项目权限和同源记录。';
  revise(toolActivity,{see:'工具回执区分查询未开始、命令尚未发送和派发结果待核对。清单查询失败时可查看原配置回执。恢复普通会话后仍能查看原提交记录。',
    can:'展开详情或按原来源核对作业。已完成的历史结果保留；本地作业由原作业服务确认，集群作业号由调度器回执确认。',
    src:anchor('frontend/features/conversations/ConversationMessages.tsx','function ToolGroup(')});
  link(latest,toolActivity,'auto','显示原会话的作业提交','当前会话已核对原服务、作业归属及可见的提交记录。',
    '显示原尝试和实际回执，提供原作业读入口。',agent('items:page.recoveredSubmissions'));
  dropCases((entry,edge)=>entry.fromVariant===toolActivity&&edge.button===originalRun);
  link(toolActivity,'work.run','nav',originalRun,originalConfirmed+' 本地记录为历史、已启动、被流程绑定或当前对原服务只读。',
    '打开原本地作业详情。一次读取不会提交作业，也不会把待核对的提交标为成功。',originalControl,[observeOriginal,openOriginal,pinnedReadOnly,reviewableRun]);
  link(toolActivity,'work.review','nav',originalRun,originalConfirmed+' 本地记录仍是无启动凭据、未被替换且未绑定流程的独立草稿，原服务当前可写。',
    '进入原草稿的「审阅计算参数」；不发起提交或重放原尝试。',originalControl,[observeOriginal,openOriginal,pinnedReadOnly,reviewableRun]);
  link(toolActivity,'ops.clusterRun','nav',originalRun,originalConfirmed+' 引用指向原集群作业。',
    '打开原集群作业；修订与提交仍按原状态和权限守卫。',originalControl,[observeOriginal,openOriginal,readIndexed]);
  const observedReplacement=app('const exact=(!differentSource||observed?.id===id)');
  const originalReadOnly=app('readOnly:!!migrated||differentSource');
  for(const [to,kind] of [['work.run','本地'],['ops.clusterRun','集群']]){
    const readOnlyOutcome='打开匹配的'+kind+'作业记录，只读；不使用其他同号作业，不修改或重提。';
    link(toolActivity,to,'nav',originalRun,'原会话的结构化引用已在 Agent 核对兼容替换，运行 ID 相同，当前索引匹配项目和实际来源。',
      readOnlyOutcome,originalControl,[observeOriginal,observedReplacement,originalReadOnly]);
    link(toolActivity,to,'nav',originalRun,'原会话的结构化引用已定位唯一接管归档；当前索引、归档原服务与项目一致。',
      readOnlyOutcome,originalControl,[observeOriginal,archiveCandidate,migratedRecord,originalReadOnly]);
  }
  link(toolActivity,'ops.clusterRun','nav',originalRun,'旧认证回执没有独立提交引用；作业是当前原会话中已登记的集群记录。',
    '打开已核对的原作业，或仅显示恢复原服务的提示；不以另一来源的同号作业替代。',originalControl,[openOriginal,app('async function openWorkflowRun(')]);
  link(toolActivity,toolActivity,'nav',originalRun,'原会话、原服务、项目许可或匹配的作业记录未能核对，且请求仍有效。',
    '保留原尝试和会话，显示报错编号。按原来源恢复后可重试读取；不重发。',originalControl,
    [agent("markOperationError('chat.open-original-run'"),app('}catch{if(current())onRecordError(unavailable(),operation);')]);
  link(toolActivity,toolActivity,'auto','更新原提交回执','原服务已确认本地作业的提交，或集群回执含已核对的调度作业号。',
    '工具卡显示已提交，保留相应的来源。',originalObserved);

  rename(draft,'选空白示例／引用到草稿','选择空白示例',src('agent',1269));
  rename(draft,'选示例／引用或外部建议','已有草稿时选择示例或加入外部建议',src('agent',1318));
  for(const e of state(draft).edges.filter(e=>e.button==='选择空白示例')) for(const c of e.cases)c.when='空草稿且显示示例提示';
  for (const edge of state(latest).edges.filter(e=>e.button==='回到最新记录')) for(const c of edge.cases)c.src=src('agent',1304);
  reviseInvocationViews({state,variant,revise,link,dropCases,anchor,taskPage:files.task});
  const artifacts=anchor(files.task,'className="flow-artifacts"'),artifactOpen=app('async function openWorkflowRun(');
  const artifactGuard=app('function workflowRunOrigin('),recoverArtifact=app('if(task&&!indexed){recover();return;}');
  const localRecovery='work.run.originalUnavailable';
  variant('work.run',localRecovery,'原本地作业记录尚待核对',
    '未取得已核对的记录时，只显示原来源提示。',
    '原记录归属仍可核对且原服务未退役时，可恢复保存的原 SSH 服务。',app("section.startsWith('task:')&&!runSourceReady&&pinned&&"));
  const unobservedArtifact=app('function showRecoveryRun(');
  const artifactSummary=anchor(files.task,'data-testid="workflow-run-history"'),artifactView='work.task_run_observation';
  revise(artifactView,{label:'任务关联作业摘要',see:'从同一服务读到的实际作业摘要，标出原参数版本及核对到的检查；旧作业不代表当前草稿已运行。',
    can:'展开「当前版本作业」或「历史作业」；已有非草稿的本地记录可查看内嵌只读详情。',src:artifactSummary});
  for(const edge of state('work.task').edges) for(const entry of edge.cases.filter(c=>c.toVariant===artifactView&&edge.kind==='auto')){
    entry.src=anchor(files.task,'const matchesArtifact=(value:');
    entry.otherSources=[artifactSummary];
  }
  const embeddedDetail=anchor(files.task,"historyOpened&&!('kind' in run)");
  link(artifactView,artifactView,'input','当前版本作业 / 历史作业','对应的原作业摘要已经显示。',
    '展开该作业的身份和检查记录；非草稿本地作业可同时显示内嵌只读详情。',artifactSummary,[embeddedDetail]);
  // Each row displays the artifact's name, engine or kind, not a fixed action label.
  const localArtifactAction='模块草稿与输入记录 · 本地作业',clusterArtifactAction='模块草稿与输入记录 · 集群作业';
  for(const [to,when,outcome] of [
    ['ops.clusterRun','该条是集群作业。','打开原集群详情；修订或提交仍取决于原权限与作业状态。'],
    ['work.review','该条是可写的本地独立草稿，尚未提交且无启动凭据、替换或流程绑定。','打开「审阅计算参数」，不自动创建新作业。'],
    ['work.run','该条是只读历史、已有执行的本地作业或绑定流程的记录。','打开已核对的原详情，保留只读与执行状态守卫。'],
  ])link('work.task',to,'nav',to==='ops.clusterRun'?clusterArtifactAction:localArtifactAction,
    '在「模块草稿与输入记录」点击作业行；精确匹配原会话、作业类型、标识、项目与原服务。'+when,
    outcome,artifacts,[artifactOpen,artifactGuard,pinnedReadOnly]);
  for(const [label,to,recoveryView] of [[localArtifactAction,'work.run',localRecovery],[clusterArtifactAction,'ops.clusterRun','ops.clusterRun.loading']]) {
    link('work.task',to,'nav',label,'选定服务先有对应接管归档；读取后再核对索引、原绑定、作业类型、原标识及项目。',
      '打开导入的原记录，只读；不能仅凭同 ID 改用另一服务。',artifacts,[artifactOpen,archiveCandidate,migratedRecord,app('archiveIdentity(job.run.migration_origin)===archiveIdentity(record.migration_origin)')]);
    link('work.task',recoveryView,'nav',label,'原作业归属明确但还没有保留的已核对记录；原服务已退役、尚未连接、刚断开，或索引没有该条。',
      '显示原来源待核对提示，不显示未获准的详情；如可恢复，仅提供恢复原服务。',artifacts,[artifactOpen,recoverArtifact,unobservedArtifact]);
    link('work.task','work.task','nav',label,'原会话、项目或服务绑定不明，或取得的来源、索引或作业不匹配；请求仍有效。',
      '保留当前草稿，显示读取提示；不打开其他来源或同号作业。',artifacts,[artifactGuard,readIndexed]);
  }
  for (const [oldLabel,newLabel,marker] of [['按流程图执行','执行整张流程图','<RoadmapExecutionPanel '],['本地人工复核 · 不发送模型','人工核对输入（不发给模型）','data-testid="open-local-review"'],['复核','让 Agent 复核','data-testid="review-workflow"'],['配置部署','配置当前任务运行','data-testid="open-deployment"'],['执行','执行当前任务','data-testid="execute-workflow"']]) rename('work.task',oldLabel,newLabel,anchor(files.task,marker));
  rename('work.local_receipt','配置部署','配置当前任务运行',anchor(files.task,'data-testid="open-deployment"'));
  for(const [label,marker] of [['复核输入','data-testid="workflow-review-entry"'],['部署与运行','data-testid="workflow-run-entry"']]){
    link('work.task','work.task','input',label,'当前流程提供对应的次级入口。','在参数卡之外按需展开或收起，不准备或运行计算。',anchor(files.task,marker));
  }
  const workspaceEntry=anchor(files.task,'data-testid="workflow-workspace-entry"');
  link('work.task','work.workspace','input','工作区与工具组','在当前流程草稿中手动展开该入口。',
    '按原来源和连接状态读取项目状态及工作区列表；可在这里核对项目恢复，不自动改绑、导入或派发。',workspaceEntry,[anchor(files.task,'<WorkspacePanel ')]);
  link('work.workspace','work.task','close','工作区与工具组','收起已打开的入口。',
    '停止管理区读取，保留草稿。切页再返回不会仅因先前展开而重新读取。',workspaceEntry);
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
  const withSentence=(summary,sentence)=>summary.replace(/[。\s]+$/u,'')+'。'+sentence;
  const localRun=state('work.run').variants.find(variant=>variant.id==='work.run');
  const taskRun=state('work.task').variants.find(variant=>variant.id==='work.task');
  revise('work.run',{see:withSentence(localRun.see,'可核实为旧 AOTI 回执时，概览说明独立有限差分未记录；在验证详情中仍可阅读标注的历史回执原文。'),src:anchor(files.run,'className="run-detail"')});
  revise('work.task',{see:withSentence(taskRun.see,'本地作业摘要在可核实的旧 AOTI 回执上说明独立有限差分未记录。')});
  const localValidationScope=anchor(files.run,'const legacyAotiReceipt=');
  for(const owner of graph.states)for(const edge of owner.edges.filter(edge=>edge.button==='概览')){
    for(const entry of edge.cases.filter(entry=>entry.toVariant==='work.run')){
      entry.gain=withSentence(entry.gain,'呈现实际验证范围，并按旧 AOTI 回执区分摘要与历史原文。');
      entry.otherSources=[...entry.otherSources??[],localValidationScope];
    }
  }
  const filter='app.runs.status', planning='app.runs.planning';
  const planningSummary=anchor(files.jobs,'id="planning-overview"');
  variant('app.runs',filter,'运行记录 · 已选状态筛选','状态卡片已选中，列表及计数应用全部筛选。','再次点击同一卡片可仅清除此状态，其他筛选不变。',src('jobs',48));
  variant('app.runs',planning,'规划中的计算流程','规划列表展开；从计数卡定位时，焦点在列表标题。','可收起或打开对应的流程会话。',planningSummary);
  for(const button of ['运行中','排队中','待核对']) {
    link('app.runs',filter,'input',button,'状态卡片尚未选中','选中该状态，保留搜索和其他筛选。',src('jobs',48));
    link(filter,'app.runs','input',button,'再次激活已选中的状态卡片','仅清除状态筛选。',src('jobs',48));
    link(filter,filter,'input',button,'选择另一状态卡片','切换状态，保留其余条件。',src('jobs',48));
  }
  dropCases((c,e)=>c.fromVariant==='app.runs'&&['正在规划','规划中的计算流程卡片'].includes(e.button));
  link('app.runs',planning,'nav','正在规划','规划计数卡可见。',
    '展开规划列表，只在工作区内容中定位到列表标题并聚焦。不会自动打开流程或执行。',
    anchor(files.jobs,'showPlanning(event.currentTarget)'),[anchor(files.jobs,'function showPlanning('),planningSummary]);
  link(planning,'app.runs','close','规划中的计算流程','规划标题已展开','收起列表并保留焦点。',planningSummary);
  link(planning,'chat.select.existing','nav','规划中的计算流程卡片','所选任务有关联会话','选择对应会话。',anchor(files.jobs,'onClick={()=>conversation&&onConversation(conversation)}'));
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
    revise(id,{see:withSentence(detail.see,'已匹配原作业来源且会话归属唯一时，可从标题区返回原会话。')});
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
  // The shared sidebar/rail search transitions belong to revise-shell.
  const historyGroups=app("summary={t('会话分组')}");
  revise('chat.history.list',{label:'搜索会话',see:'输入会话名称并从匹配项选择；支持正文搜索的会话还能按消息定位。',can:'搜索并选择原会话、查看归档条目或关闭搜索。',src:app('function openConversationSearch()')});
  const groupDialog=app('onClose={closeChatGroup}');
  revise('chat.group.create',{src:groupDialog});
  revise('chat.group.creating',{src:app('async function createChatGroup()')});
  for(const edge of state('chat.group.create').edges)for(const item of edge.cases){
    item.src=edge.button==='创建失败'?app("operationFailed('conversation.group-create'"):
      edge.button==='创建回执成功'?app('startGroupConversation(group.id,chatGroupFromSearch)'):groupDialog;
    if(edge.button==='关闭'&&item.toVariant==='chat.sidebar')item.when='从侧栏打开，且未在保存';
  }
  link('chat.history.list','chat.group.create','nav','新建会话分组','会话搜索弹窗可操作','在会话搜索上方打开分组名称窗口。',app('onClick={()=>openChatGroup(true)}'));
  link('chat.group.create','chat.history.list','close','关闭','从会话搜索打开，且未在保存','返回原会话搜索，保留搜索，焦点回到原按钮。',app('function closeChatGroup()'));
  link('chat.history.list','chat.history.list','input','会话分组','会话搜索内存在已保存的分组','展开或收起可选组，不创建或移动会话。',historyGroups);
  link('chat.history.list','chat.select.new','nav','在分组中新建对话','会话搜索中已展开分组并激活原组的按钮','关闭会话搜索并在所选组中新建普通对话；保留原计算授权。',app('onClick={()=>startGroupConversation(group.id,true)}'));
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
  const independent='work.review',reviewUncertain='work.review_uncertain';
  const readOriginalReview=runReview('onClick={()=>void checkRevision()}');
  const executeReviewed=runReview('data-testid="execute-reviewed"'),reviseReviewed=runReview("const revised=await runRequest<Run>('revise'");
  const submitReviewed=runReview("await runRequest<Run>('submit',{run_id:revised.id");
  const reviewError=runReview('catch(e){if(current()){onError(e);await onRefresh();}}');
  const retainReviewed=runReview('if(!activeView.current||!isUnsubmitted(revised)||readOnlyRevision(revised))');
  const observeReviewed=runReview("await runRequest<Run>('status',{run_id:revised.id})");
  const retainUnknown=runReview("retainRevision({...retained,run:{...revised,status:'unknown'}");
  const checkReviewedOutcome=runReview('function reviewOutcome(');
  const acceptReviewedObservation=runReview('function canObserveRevision(');
  const reviewDraft=runReview('data-testid="run-review-draft"');
  revise(independent,{see:'只审阅未提交、无执行或历史绑定的独立草稿。显示参数、资源、实际快照及本机草稿冲突或保存状态。已匹配唯一归属时可从标题区返回原会话。',
    can:'直接编辑字段或核对实际输入，可丢弃本机修改。保存操作数只修改本机草稿；点击「确认并执行」才创建新输入快照并按实际环境检查和提交。',src:runReview('data-testid="task-review"')});
  const localActions={
    '名称 / 计算环境 / GPU / 时长 / 科学参数':[runReview('function stageField('),'同一未提交草稿仍可编辑，没有草稿冲突或其他操作。','将输入修改保存在本机审阅草稿，不创建作业。'],
    '实际输入文件':[runReview('async function open(name:'),'当前文件仍指向同一快照；新版快照还须匹配原服务和实际文件身份。','已核对且可编辑的原文本才打开编辑器；未知、冲突和二进制不能按可写文本呈现。'],
    '来源路径或可编辑源码':[runReview('async function changeSource('),'草稿可编辑；替换已有手工文本的来源时需明确确认丢弃该文件的编辑。','只暂存下一次修订应使用的输入来源或文件文本。'],
  };
  for(const edge of state(independent).edges)for(const entry of edge.cases){
    if(Object.hasOwn(localActions,edge.button)){
      const [src,when,gain]=localActions[edge.button];Object.assign(entry,{src,when,gain});
    }
    if(edge.button==='确认并执行'){
      const uncertain=entry.toVariant===reviewUncertain,failed=entry.toVariant===independent;
      const guard='原独立草稿仍可写、原服务在线，环境、GPU 与时限有效，无冲突或在途操作；用户明确点击。';
      Object.assign(entry,{src:executeReviewed,otherSources:[reviewableRun,reviseReviewed,failed?reviewError:submitReviewed,...(uncertain?[retainUnknown]:[])],
        when:guard+(uncertain?' 已取得新修订，但提交结果尚待核对。':failed?' 未取得可接受的新修订。':' 取得同源新修订及已确认的执行回执。'),
        gain:uncertain?'保留同一新修订，只读核对其状态，不重提。':failed?'保留原审阅草稿并报告当前操作失败；不提交父记录。':'先按原作业生成新输入快照；仅在新修订匹配且仍可见、未提交、可写时提交该新修订。状态以实际回执为准。'});
    }
  }
  link(independent,'work.run','action','确认并执行',
    '已得到可核对的新修订，但页面已隐藏，或新修订不是可写的未提交草稿；实际结果不是未知。',
    '只保留实际新修订。不发起本次提交；可见时查看结果或按实际权限打开审阅版本。',executeReviewed,[reviseReviewed,retainReviewed,checkReviewedOutcome]);
  link(independent,'work.run','action','确认并执行',
    '已对同一新修订发出提交请求；原服务明确返回本次预检失败，且没有启动凭据。',
    '保留该新修订，并显示「本次执行未提交」和诊断；不把它误记为已启动。',executeReviewed,[submitReviewed,checkReviewedOutcome]);
  const discardReview=runReview('data-testid="discard-run-review-draft"');
  dropCases((entry,edge)=>entry.fromVariant===independent&&['丢弃本地草稿','丢弃本地草稿 / 撤销'].includes(edge.button));
  link(independent,independent,'action','丢弃本地草稿','显示本机草稿、冲突或持久化失败，当前未执行写入且没有待核对的修订。',
    '清除对应本机编辑并回到原快照；不修改原作业。',discardReview,[runReview('function discardDraft(')]);
  link(independent,independent,'action','撤销','丢弃后仍显示撤销提示，本机草稿仍可恢复。',
    '只恢复原身份下兼容的本机草稿；若已有新的编辑或失去归属，不替换当前编辑。',runReview("action:{label:t('撤销')"));
  link(independent,independent,'action','保存此操作数','独立草稿仍可编辑，实际快照、来源及操作数均已核对。',
    '只保留此操作数的本机草稿，不写原快照，不启动作业。',anchor('frontend/ui/ScientificParameterEditor.tsx','data-testid="native-operand-save"'),
    [anchor('frontend/features/runs/IndependentScientificReview.tsx','const next=editRunScience('),reviewDraft]);
  revise(reviewUncertain,{see:'保留同一新修订及内嵌运行详情，未核对前不提供重新提交。',
    can:'用「核对原记录」只读刷新该修订。仅有 draft 或 ready 不能证明本次未提交。',src:readOriginalReview});
  dropCases((entry,edge)=>entry.fromVariant===reviewUncertain&&['核对原记录','提交失败后状态回读'].includes(edge.button));
  const reviewOutcomes=[
    [reviewUncertain,'原记录仍未知、只有 draft/ready、回执不匹配或未读到。','保留该修订和待核对状态，不重发。'],
    ['work.run','同源同修订有匹配的执行回执，或明确返回了本次预检失败且没有启动凭据。',
      '显示实际作业或「本次执行未提交」诊断。若允许再次提交，也只能在该新修订明确操作；不回到父草稿重提。'],
  ];
  for(const [to,when,outcome] of reviewOutcomes){
    link(reviewUncertain,to,'auto','提交失败后状态回读','原提交回执中断，原服务可读。'+when,
      outcome,observeReviewed,[acceptReviewedObservation,checkReviewedOutcome]);
    link(reviewUncertain,to,'action','核对原记录','用户在相同原服务读取该修订。'+when,
      outcome,readOriginalReview,[runReview('async function readOriginal('),acceptReviewedObservation,checkReviewedOutcome]);
  }
  revise('work.deploy_receipt',{src:anchor(files.deploy,'<DeploymentDiagnostics records=')});
  revise('chat.provider.failed',{see:'服务商连接没有完成，可显示认证入口或连接错误。',can:'按提示连接账号或重试服务商连接。',src:agent('const authError=authenticationError(error)')});
  const roadmapPanel='frontend/features/workflows/RoadmapExecutionPanel.tsx';
  const roadmapConfirm=anchor(roadmapPanel,'data-testid="roadmap-confirm"');
  const previewScope=anchor(roadmapPanel,'const value=preview?.scope===scope');
  const nativeConfirm=anchor('desktop/main.mjs',"buttons:en?['Cancel','Freeze and run']");
  revise('work.roadmap_exec',{label:'执行整张流程图',see:'人工执行入口及原执行记录。只有预览和确认新执行需要已配置的可用目标；读取获准的历史无需重新配置。',
    can:'按需核对执行快照和目标，或只读刷新回执。已在原会话明确委托整图提交时，不需要另外点击此处。',src:anchor(roadmapPanel,'data-testid="roadmap-execution"')});
  revise('work.roadmap_snapshot',{can:'人工路径可继续查看、确认或取消；快照所属范围变化后须重新核对。',src:previewScope});
  const snapshot='work.roadmap_snapshot',receipt='work.roadmap_receipt';
  const confirmFailure=anchor(roadmapPanel,'setFailure({scope,message:String(');
  const manualDispatch=anchor('backend/main/workspace/roadmap-execution.mjs','attempts.claimManual(');
  const manualGuard='选用人工路径，原快照和目标仍匹配、连接可用，无未确认提交或在途操作；原生框选择「冻结并执行」。';
  dropCases((entry,edge)=>entry.fromVariant===snapshot&&edge.button==='确认并执行整张图');
  link(snapshot,receipt,'action','确认并执行整张图',manualGuard+' 当前不是预检重试；原服务返回匹配回执。',
    '显示该执行的摘要并只读刷新，不让旧请求覆盖新回执。收到回执不等于科学结果通过。',roadmapConfirm,[nativeConfirm,manualDispatch]);
  link(snapshot,snapshot,'close','取消','已经打开原生冻结确认框，用户取消。',
    '不发送执行请求；可继续查看同一快照。',nativeConfirm,[roadmapConfirm,anchor('backend/main/workspace/roadmap-execution.mjs','if(!await confirm(review,event))return null')]);
  link(snapshot,receipt,'action','重新检查并提交原草稿',manualGuard+' 原本地预检明确未启动、未提交，且失败回执仍匹配原快照。',
    '只重新检查此原草稿；此入口不能重提未确认的尝试。',roadmapConfirm,[nativeConfirm,manualDispatch]);
  const send=agent('const source:ComposerSendSource|undefined=manual');
  const composer='frontend/features/conversations/Composer.tsx';
  const sendControl=anchor(composer,'onClick={()=>onSend()}'),sendFromKeyboard=anchor(composer,'if(!event.repeat)onSend(');
  const delegated=anchor('agent/tools/roadmap-submission.mjs','return controller.submitDelegated(');
  const interpretOnce=anchor('agent/tools/roadmap-submission.mjs','const claim=catalog.transaction(');
  const mustNotReplay=anchor('backend/main/workspace/roadmap-attempts.mjs',"const received=row.status==='received'");
  const sendLabel='发送／Enter',preparing='chat.turn.preparing';
  for(const edge of state(draft).edges.filter(e=>e.button===sendLabel&&e.kind==='action')){
    for(const entry of edge.cases.filter(c=>c.fromVariant===draft&&c.toVariant===preparing)){
      entry.src=sendControl;entry.otherSources=[...new Set([...(entry.otherSources??[]),sendFromKeyboard,send])];
      entry.gain=withSentence(entry.gain,'明确委托的独立作业仍按原会话与原服务处理，不要求建立流程或先做 Agent 复核；未知只读核对原作业，不重提。');
    }
  }
  link(draft,preparing,'action',sendLabel,
    '在原普通 Send 中，默认 Agent 实际尝试使用原服务的整图提交工具；仅发送、讨论或保存草稿不触发判读。',
    '只用支持的原选模型对原人类文字作一次无工具判读。仅明示委托从头建并提交，或提交发送时已有的原图，才按原授权、原修订或本轮首存回执核对快照；无需 Agent 复核或重按人工确认，付费审批不变。拒绝、仅规划或未能核对均不派发；真正含糊只问一次。未知用 read_calculation_workflow_submission 按原 task_id 与 attempt_id 只读核对，不重投。',
    sendControl,[sendFromKeyboard,send,delegated,interpretOnce,mustNotReplay]);
  const readOriginalHistory=anchor(roadmapPanel,"request('task.roadmap.list',{taskId,history:true})");
  link('work.roadmap_exec',receipt,'auto','读取原执行记录',
    '打开所属会话的执行区，至少有一个仍获准的原服务回执；托管回执不要求前台 worker 或另存部署。',
    '合并原服务逐一核对的回执；读不到的来源不显示旧详情。此操作不连接、不配置、不执行。',readOriginalHistory);
  link(receipt,receipt,'auto','原执行记录范围变化',
    '会话、作业服务绑定或授权代次变化，或者原记录读取失败。',
    '停止使用旧范围的详情和快照，忽略迟到回执；未核对的来源只显示通用提示。',anchor(roadmapPanel,'const historyScope=useMemo('),[readOriginalHistory]);
  link('work.roadmap_exec','work.roadmap_exec','auto','读取当前集群队列目录',
    '展开集群整图执行面板，目标集群已连接。读取期间编辑同一任务的参数，队列目录仍属于原项目和集群。',
    '读取成功后显示获准的可用队列。失败时显示原因，收起并重新展开执行面板可重新读取。切换项目或集群后只显示新范围的结果。',
    anchor(roadmapPanel,'if(!queueScope)return'));
  dropCases((entry,edge)=>entry.fromVariant==='work.roadmap_snapshot'&&edge.button==='快照作用域变化');
  link('work.roadmap_snapshot','work.roadmap_exec','auto','快照核对范围变化',
    '任务、草稿、目标或服务连接变化，即使随后回到相同目标。',
    '隐藏旧快照及确认入口，忽略迟到的预览回执。重新核对当前范围后才能确认。',previewScope);
  link(snapshot,'work.roadmap_exec','auto','确认请求被拒绝或回执未确认',
    '当前请求收到拒绝、原服务反馈中断或回执身份不匹配。',
    '清除预览，显示错误并只读刷新原执行记录。未知尝试不重提；明确未发出则保留草稿。',confirmFailure,[manualDispatch]);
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
    ['frontend/features/runs/RunReview.tsx:122',observeReviewed],
    ['frontend/features/runs/RunReview.tsx:125',runReview('let submitted:Run;')],
    ['frontend/features/runs/RunReview.tsx:128',runReview('if(!pendingExecution&&!reviewable)return <RunDetail')],
    ['frontend/features/runs/RunReview.tsx:129',retainUnknown],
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
  revise('chat.menu.open',{can:'在侧栏或会话搜索弹窗内选择菜单项。Escape 先关闭当前菜单，焦点回到会话行的菜单按钮。'});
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
    link(from,'chat.history.list','close',button,'菜单由会话搜索弹窗中的会话行打开','收起菜单并保留会话搜索弹窗。按 Escape 时焦点回到原会话行的菜单按钮。',sidebarCase.src);
  }
  const cvDraft=state('work.cv_formula').variants.find(v=>v.id==='work.cv_formula');
  revise('work.cv_formula',{can:withSentence(cvDraft.can,'编辑后保留当前任务的未保存草稿；后台状态刷新等待保存或放弃修改。')});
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
