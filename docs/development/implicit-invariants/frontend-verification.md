# 前端隐式不变量补查与证明

初始清单对应 `aa38fff7` 的生产前端。本轮 F090 使用修复后的源码。对照[软件规范](../../software-specification.md)的「输入、调用与输出」「运行证据与结果」「Agent 协作与安全边界」「用户在工作台看见什么」和[初始前端清单](frontend.md)。下文的证明以所列源码和状态转移为公理。测试承担观测和反例重放，范围分别列明。

## F090 消费目标确认只显示在当前范围

[生产 Hook](../../../frontend/features/workflows/useConsumerTargetStatus.ts)为本次渲染构造范围对象。相关输入是任务 ID、服务商、会话、参数修订、部署修订、最后更新时间、引擎、能否读取和主动重查代次。令 (S) 为当前渲染持有的范围对象，(C) 为最后保存的通过对象。页面报告已确认的唯一表达式为 `scope.enabled && confirmed === scope`。

- 初始 (C) 为空，状态为待核对。更换任一记录的输入会重新计算范围对象，首次渲染时旧 (C) 已无法与新 (S) 相等。比较在渲染阶段成立，无需等待 effect。
- 每次 effect 只有读取资格为真才发起请求。它持有自己的活动标记与 (S)。只有仍活动、任务和两个修订一致、且回执状态为 `current` 时才可令 (C=S)。异常、拒绝、非当前回执和身份不匹配均保持 (C)。其所在范围退役后，原 effect 清理会使后续成功回复失效。
- 即使旧 Promise 在新渲染之后、清理之前完成，最多写入旧范围对象，当前渲染仍比较新对象。A→B→A 中，两次可观察的 A 范围对象经 B 后重新计算。旧 A 回执只携带其旧对象，新 A 成功回执可确认。这个推导作用于同一挂载的提交序列，废弃的试探渲染不是用户状态变更。
- [实际部署页](../../../frontend/features/workflows/DeploymentPanel.tsx#L193-L195)用该布尔值决定是否展示待核对提示。[执行入口](../../../frontend/features/workflows/DeploymentPanel.tsx#L83-L97)使用原有工作流和快照判断，没有依赖这个布尔值。符合规格的弱校验，人工目标提示及实际执行验证分开。

旧代码在两个生成属性分别报告首个反例。修复后，两个种子各运行 128 个案例，共 256 个，涵盖任务或所有者替换、参数和部署版本、引擎、更新、离线和主动重查，以及早晚响应顺序、拒绝和错误身份。后台 Edge 的真实 React 被测 Hook 在旧版四例均短暂确认，修复后四例的第一次提交都为待核对。实际部署页场景在无界面 Edge 和独立后台 Electron 通过。原生场景记录先显示待核对，切换修订的首次提交立即恢复待核对，取得新修订回执后才收起。全程使用本地受控回执，未提交任何作业。[生成属性测试](../../../tests/frontend/consumer-target-status.test.mjs) · [部署页回归](../../../scripts/frontend-continuous-work-cases.mjs)

## 旧清单的定向补证

| 编号 | 判定及局部证明或反例 | 证据入口 |
| --- | --- | --- |
| F001 | 局部证明。确认前捕获选择序号、会话 ID 和 nonce。确认返回的合取式要三者仍相同且组件挂载。确认失败或拒绝保持无许可。每次开始选择递增序号，因此工作台返回相同会话 ID 也无法满足旧序号。假定选择均经此控制器。 | [选择控制器](../../../frontend/features/conversations/useConversationSelection.ts#L43-L62) · [选择回归](../../../tests/frontend/conversation-selection-controller.test.mjs) |
| F002 | 局部证明。新选择先登记 Promise 与序号。旧 Agent 事件在同序号仍有新选择待定时被拦截。失败后仅在序号和挂载仍匹配时尝试恢复原选择，恢复另有同样的返回守卫。反复新建不视为旧恢复。 | [选择控制器](../../../frontend/features/conversations/useConversationSelection.ts#L53-L87) · [导航回归](../../../tests/frontend/app-conversation-navigation.test.mjs) |
| F007 | 局部证明。优先托管读取，在等待后检查原选择仍当前。托管回执需要来源和代次字段。只有允许前台回退时才走旧入口。旧入口在读两份记录前、后分别验证 SSH 指纹和档案，前后不一致无 ready 返回。`Promise.allSettled` 保留单项读取失败。保证依赖主进程对实际来源的观测。 | [来源选择与回退](../../../frontend/features/runs/selected-service-records.mjs#L13-L42) · [来源回归](../../../tests/integration/selected-service-records.test.mjs) |
| F030 | 局部证明。一次刷新持有同一批次快照，收到保存回执后逐字段比较递增序号。新编辑即使写回旧值也有更大序号，旧批次无法删除它。若批次失败或回执未认领则没有删除路径。任务删除在同一个 outbox 实例设不可逆标记，返回后在解析回执前终止。 | [参数写入队列](../../../frontend/features/workflows/draft-outbox.mjs) · [草稿回归](../../../tests/frontend/draft-reliability.test.mjs) |
| F031 | 局部证明。部署队列回执须同时匹配任务、原变更、有效版本和配置。落在原序号的回执清除该条。晚于它的本地输入保持并仅用返回修订转接。身份不匹配抛出并留下待核对资料。假定存储接口每次成功或抛错，跨进程整组原子性待证。 | [部署写入队列](../../../frontend/features/workflows/deployment-draft.mjs#L4-L12) · [部署诊断回归](../../../tests/frontend/deployment-diagnostics.test.mjs) |
| F032 | 局部证明。每个存储实例和任务 ID 对应一个 outbox 对象，在进程中重挂载取回原对象。删除沿同键取对象并设置 deleted，因此旧扇出回调不能恢复同进程草稿。磁盘移除错误时旧字节可能仍存在，跨进程保证不能从 WeakMap 推出。 | [草稿实例表](../../../frontend/features/workflows/task-outboxes.mjs) · [草稿回归](../../../tests/frontend/draft-reliability.test.mjs) |
| F034 | 局部证明。人工输入状态投影仅在当前读取记录归属与任务参数匹配时返回 ready。错误、离线、不适用或正在读取投影均无可授权值。权威类型必须为本机用户回执。本条范围为投影，旧闭包的全部 React 交错需另证。 | [输入审阅状态](../../../frontend/features/workflows/useLocalReviewStatus.ts) · [部署诊断回归](../../../tests/frontend/deployment-diagnostics.test.mjs) |
| F045 | 局部证明。令全部日志串长度为 (N)，保留上限 (L>0)。若 (N>L)，循环每丢弃一个完整前缀块便将待丢长度减去该块长度，保持未扫描区段与待丢数量相等关系。最后去掉块内剩余量，所得为长度 (L) 的原串尾部。如果边界是高低代理对，再去掉第一个低代理码元。正常追加的字符串分块满足该计算，未主张修复输入中原有的无效代理码元。35 个边界组合复放含跨块及上限 1。 | [日志尾部算法](../../../frontend/features/runs/log-buffer.mjs) · [日志回归](../../../tests/frontend/tool-workflow-run-ui.test.mjs) |
| F075 | 局部证明。普通 renderer 入口只有预加载导出的调用和事件。类型化接口路由到列入白名单的方法，原生主进程另外核对发送者。事件解除只撤销该次注册回调。主进程能否实际授予项目能力需到 worker 核对。 | [预加载桥](../../../desktop/preload.cjs) · [桥接契约](../../../tests/contracts/ipc-and-ownership-contracts.test.mjs) |
| F083 | 有界证明。运行生成器对每一份当前画布和随包指南进行字节比较，两者由同一个 graph 派生，当前检查成功。证明当前源码及生成输入下的文件一致性。运行时从按钮进入的结果另见 F094。 | [生成器](../../../scripts/fsm/build-canvas.mjs) |
| F089 | 复现反例。同一任务在线时点击实际流程图的预览，IPC 回执挂起。真实 React 组件保持挂载，先离线，再以相同来源恢复在线。仅序列化范围相等让先前预览仍被接纳，实际面板出现旧快照和确认控件。未调用确认、提交或真实服务。由 `act` 等待后的等式直接推出复现，其他列表路径使用另外的读取代次。 | [流程图预览与确认](../../../frontend/features/workflows/RoadmapExecutionPanel.tsx#L102-L150) |
| F091 | 两个生产调用者里的局部证明。每个 effect 为捕获的 session 建独立 writer，切换 session 后首先使旧输入守卫失效，新的 effect 独立初始化 accepted。已开始的旧请求只会写原 writer 的闭包。队列对同一 writer 串行，核对回复序号成功后才增加 accepted。两个 writer 使用同 epoch、旧确认迟到和错误确认已复放。保证依赖调用者保持每会话实例。 | [共享终端](../../../frontend/features/terminal/SharedTerminalPanel.tsx#L171-L194) · [托管 SSH 终端](../../../frontend/features/terminal/SshConnectionPanel.tsx#L78-L166) · [输入协议回归](../../../tests/integration/terminal-session-suite.test.mjs) |
| F094 | 对当前登记 ID 给出局部证明。生成器以操作目录建立集合，检查每项的现存源码和预期线边。诊断参考包含版本和 ID，旧标记保留内层所有者。以 155 个登记 ID 的构建一致性和入口诊断回归作为证据。未实拍的错误结果、取消轨迹和窗口组合仍在运行边界内待查。 | [诊断契约](../../../tests/contracts/frontend-operation-diagnostics.test.mjs) · [操作引用](../../../frontend/api/operation-diagnostics.ts) |
| F100 | `ObservedRead` 局部证明。连接状态改变及销毁递增代次。成功、失败及 finally 的发布只在原代次有效。失败只更新错误和计数，保留值及观察时间，重连期间原值仍是上次观察。该结论仅覆盖使用此读控制器的入口，不能外推所有列表。另见 F112 对调用开始的反例。 | [观察控制器](../../../frontend/api/observed-read.mjs) · [观察回归](../../../tests/frontend/project-and-materials-ui.test.mjs) |
| F106 | 局部证明。失效谓词为 disabled、loading 或显式 ARIA 禁用的析取。无论是否因为解释需求保留按钮焦点，失效时的 click 处理器只阻止默认动作和传播。正常情况下原动作保持。原生辅助技术的遍历仍按 F098 另证。 | [共享按钮](../../../frontend/ui/Button.tsx) |
| F111 | 部分证明。集群只读状态仅在旧服务确实不支持观察路由时回退到旧列表。回退沿同一个预期来源查相同 ID。找不到或收到其他错误，返回原错误。多种旧组件入口的整体等价还未建立。 | [集群读取](../../../frontend/features/cluster/ClusterRunPage.tsx#L47-L60) · [集群回归](../../../tests/integration/ssh-connection.test.mjs) |

## 函数补查发现的条目

| 编号 | 条件及证明结果 | 实现位置 |
| --- | --- | --- |
| F112 | 反例。断开连接可以使已登记读的发布失效，但不能保证尚未执行的读闭包不运行。连接后在同一同步栈立即断开，随后微任务仍调用本地读取一次。晚到值没有发布，也没有产生下一次轮询。原因是读取微任务里没有 epoch 条件，后续发布才有。此处复放的是只读动作。 | [轮询请求和结果守卫](../../../frontend/api/observed-read.mjs#L9-L30) |
| F113 | 反例。冻结快照缓存应同时属于任务和执行。在两个隔离测试位置使用相同显示 ID 时，实际 React 面板先读 A 的冻结快照，再切 B 并收到 B 列表，仍显示 A 的旧快照。父项只用相同记录 ID 作为 key，子项 review 存在时跳过重新读取。实际请求日志只含 A 的快照读取。正常工作台按任务 ID 重挂载该面板，因而此反例的边界是未重挂载调用，工作台未证实受影响。 | [冻结快照显示](../../../frontend/features/workflows/RoadmapExecutionPanel.tsx#L41-L50) · [执行列表渲染](../../../frontend/features/workflows/RoadmapExecutionPanel.tsx#L166-L179) |
| F114 | 异常夹具反例。PDF 解析异步拒绝会执行终止 worker 的 finally。在 Web Worker 已创建但 PDF 库初始化同步抛错的模型里，`PDFWorker.create` 与 `getDocument` 在 finally 保护区外，两条路径都不终止已创建的 Worker。已用真实前端函数及受控库异常复放，当前 PDF.js 实际支持环境下是否能触发同类同步故障待证。 | [PDF 创建与清理](../../../frontend/features/conversations/read-pdf-text.ts#L7-L42) |
| F115 | 局部证明。独立本机作业的审阅并发保存由同一事务对象接管，修订签名相同才复用请求键。若原来源改变、收到的运行属于工作流或页面不可操作，提交不会继续。提交抛错后仅作同修订的状态读取，无第二次提交路径，读取也必须返回同一个作业。作业是否确实派发由原 worker 保持。 | [独立作业审阅](../../../frontend/features/runs/RunReview.tsx#L115-L139) |
| F116 | 局部证明。会话恢复中，观察读取与模型目录每次 await 后都核对选择序号、provider、nonce。任何本地检查失败仅更新当前所属的失败提示。遇到原历史锚点失效时可以回到已取得的一页，分页回执至少匹配本地会话记录。不涵盖外部提供者是否保留历史语义。 | [会话恢复](../../../frontend/features/conversations/Agent.tsx#L804-L866) |
| F117 | 局部证明。人工导入私有 CV 独立参考后，只有对话框回执匹配任务、资产 ID 和摘要，后续读回同资产且当前发起对象仍有效时，才能在当前 UI 选为参考。取消和过时回执均不进入选择。已经导入的文件可能持久保留，实际科学验证由后端承担。 | [独立参考导入](../../../frontend/features/custom-cv/CustomCvTaskController.tsx#L56-L67) |
| F118 | 局部证明。文件转换从声明字节大小检查开始，先识别实际图像签名，且解码成功后才给出图片结果。后缀和 MIME 不能把无图像签名的图片推到成功路径。空文件、超过上限和不可解码都缺少成功返回。PDF 走单独异步解析及资源清理，异常边界见 F114。本条以浏览器 File 对象的字节大小为前提。 | [聊天文件读取](../../../frontend/features/conversations/read-chat-file.ts#L10-L41) |
| F119 | 局部证明。旧审阅草稿归属已包含服务来源、项目、环境、目录、引擎和创建时间。构造时只接受该身份及合法值，基线、已记录输入摘要需匹配才恢复。多个不同值候选产生 conflict，保存失败时可留本进程恢复。跨进程同时编辑和配额失败仍需要独立时序。 | [审阅草稿恢复](../../../frontend/features/runs/run-review-draft.mjs#L23-L57) · [草稿回归](../../../tests/frontend/run-review-draft.test.mjs) |

## 交互、兼容与诊断条件

| 编号 | 判定及局部证明或反例 | 实现位置 |
| --- | --- | --- |
| F046 | 局部证明。认证输入只能通过当前 pane 的私有会话。对同一 pane，Promise 队列将写动作排成序列。每次实际派发前检查 pane 代次和认证阶段，错误走锁定展示路径，不回放已发输入。从不确定错误推出远端未收到输入不成立。 | [私有登录引导](../../../frontend/features/cluster/SshConnectionGuide.tsx#L29-L69) · [登录引导测试](../../../tests/frontend/ssh-connection-guide.test.mjs) |
| F076 | 局部证明。预加载选取当前可编辑控件，属于该事件的候选还须通过原生的窗口焦点检查。异步剪贴板返回后，重新检查控件是否仍连接和当前目标条件，原对象消失时无派发。证明针对受控预加载及两个已接入目标。 | [预加载粘贴](../../../desktop/preload.cjs#L43-L116) · [编辑器右键](../../../tests/desktop/composer-right-click-paste.test.mjs) · [终端右键](../../../tests/desktop/terminal-right-click-paste.test.mjs) |
| F077 | 局部证明。每次生产错误比较已有内部动作标记，有合法原标记时不重写，同正文的两项通过动作和诊断上下文区分。图侧按可解析版本和动作 ID 的组合检索。其余输入返回原错误信息及未匹配状态。 | [错误位置](../../../frontend/api/operation-diagnostics.ts#L16-L34) · [诊断展示](../../../tests/contracts/frontend-operation-diagnostics.test.mjs) |
| F078 | 局部证明。修复草稿的唯一生成路径先比较原任务、会话和服务商。仅同号运行进入证据对象，文本经脱敏和截断。函数体只返回字符串与所有者，没有提交端口。已经附有错误证据也不会改变项目授权。实际 App 草稿恢复另有回归。 | [修复草稿生成](../../../frontend/features/diagnostics/repair-request.mjs) · [工作台连续工作回归](../../../scripts/frontend-continuous-work-cases.mjs) |
| F079 | 局部证明。配置应用检查挂载、最新请求及当前修订，较小修订不能替换较大修订。冲突分支采用真实返回的配置并保留原用户草案进入合并。假定一次调用使用同一实际配置根。 | [配置读写控制](../../../frontend/features/ui-customization/useFrontendFsm.ts) · [自定义配置回归](../../../tests/integration/frontend-customization.test.mjs) |
| F080 | 证明为集合投影。在已通过结构验证的 snapshot 中，`fsmActions` 只保留 enabled 且不存在相同类型及 ID 问题的边和按钮。组件再分别按 from 或 placement 过滤。遍历返回新数组，没有删除原配置中的失效项。 | [个性化控件投影](../../../frontend/features/ui-customization/CustomFsmSurface.tsx#L12-L47) |
| F081 | 局部证明。激活前后两次对原 UI 选择、挂载、可见控件和最上层对话框取一致性。返回时还要求原 revision 与 ready 一起成立。函数只将已取得的目标交给既有导航或起草入口。错误或迟到回执不会跳往备用目标。 | [个性化激活](../../../frontend/app/App.tsx#L1530-L1591) · [自定义配置回归](../../../tests/integration/frontend-customization.test.mjs) |
| F082 | 局部证明。每一组旧新基线构造唯一提示键，首次展示之前先将键记入本进程集合。模态状态或覆盖层已打开时早退。失效个人节点从路径中剔除，空路径关闭页面。假定声明的控件 ID 不复用为另一含义。 | [基线提示与路径](../../../frontend/app/App.tsx#L1501-L1519) |
| F084 | 局部证明。App 为任务、主视图、Agent 和终端分别建立错误边界，其错误影响各自子树。隐藏终端通过容器状态表达，与关闭原会话请求不同。队列展示是否为已知空独立依赖状态观测。操作系统退出或系统服务死亡不受 renderer 边界控制。 | [工作台边界](../../../frontend/app/App.tsx#L1937-L1944) · [终端及队列](../../../frontend/app/App.tsx#L2093) |
| F085 | 局部证明。初始化以当前资源和引导状态选默认路径，后续 effect 只在 routeChosen 未置位时更新。所有实际动作由 pending 引用同步占用，catch 及 finally 仅在组件仍挂载时写提示。当前未持有账户授权不意味着该 provider 不可用。 | [新手引导](../../../frontend/features/onboarding/SetupAssistant.tsx#L35-L69) · [引导回归](../../../tests/frontend/setup-guide.test.mjs) |
| F086 | 局部证明。布局读取先采用当前明确存储值，旧尺寸仅在新标记为空时参与默认推导。缩放事件最多排一个 animation frame，以最新宽度读取。设置快捷键采用既有独立入口，个人覆盖只作用于该按钮。 | [首屏布局函数](../../../frontend/app/workspace-shell.mjs#L7-L11) · [尺寸监听](../../../frontend/app/useWorkspaceLayout.ts#L5-L42) · [快捷键](../../../frontend/app/workspace-shortcuts.ts) |
| F087 | 局部证明及表述反例。有限数值和缺项按列返回，文件本身无写入路径。横坐标在单列或 NEB 情形取候选行索引，不是物理文件行号。执行原函数输入含注释、空行及坏列宽的五行，数据来自源文件第 3、5 行，横坐标却为 0、2，另有 `sourceLine` 保留源行。 | [图表原始数据投影](../../../frontend/ui/chart-data.mjs#L4-L37) |
| F088 | 局部证明。静态 reviewState 的 locked 恒假，异常原因同阶段、是否允许执行分别投影。断线和旧复核不构成草稿数据删除操作，旧工作台执行条件仍要求有效 worker 和原运行。其他独立入口的弱校验覆盖见 F095。 | [流程审阅投影](../../../frontend/features/workflows/review-state.mjs) · [持续工作测试](../../../tests/frontend/continuous-work.test.mjs) |
| F093 | 局部证明，跨窗口待证。outbox 删除在当前实例写入 tombstone 并清理本机持久副本。已发写回后只要同一对象标记仍在就早退。浏览器存储删除可抛错，另一个窗口拥有自己的内存对象，不能用此局部证明排除磁盘重启复现旧草稿。 | [会话草稿](../../../frontend/ui/session-drafts.ts) · [工作流草稿](../../../frontend/features/workflows/task-outboxes.mjs) · [写入回执](../../../frontend/features/workflows/draft-outbox.mjs) |
| F095 | 部分证明。部署 F090 提示、运行准备和普通对话的回归分别覆盖软校验。当前部署执行路径检查实际目标、队列、准备身份和未知尝试。准备没有人工目标确认也可以继续。能否把证明推广到每一只读、断开或模态组合仍待实测。 | [部署执行](../../../frontend/features/workflows/DeploymentPanel.tsx#L83-L97) · [普通路径回归](../../../tests/frontend/continuous-work.test.mjs) |
| F096 | 待实证。个性化激活的当前最顶层窗口检查不覆盖多个原生系统对话框进入、操作系统焦点重新分配及输入法候选窗口。现有工作台测试只能给出其固定顺序的证据。 | [模态触发](../../../frontend/app/App.tsx#L1501-L1591) · [通用对话框](../../../frontend/ui/Dialogs.tsx) |
| F097 | 部分证明。集群文件请求以项目、集群、路径及预览摘要冻结下载意图，读取仅在当前范围展示。在可定位来源的运行结果中，预览回执还逐项比较文件 ID、名称、摘要和大小。现场收集内容、下载条目与实际磁盘的组合仍由原服务取证。 | [任意受权文件](../../../frontend/features/cluster/ClusterFiles.tsx#L15-L38) · [集群产物](../../../frontend/features/cluster/ClusterResults.tsx#L20-L65) |
| F098 | 待实证。图形布局与辅助技术通过不同软件与主题处理，没有仅从 JSX 或样式选择器推出所有分辨率和输入设备可达性的演绎路径。仅能报告已有视口验收。 | [工作台布局](../../../frontend/app/layout.css) · [原生窗口案例](../../../scripts/fsm/native-window-cases.mjs) |
| F099 | 局部证明与组合缺口。特权入口通过预加载允许列表，主进程独立验证 sender 及请求参数。是否可看按钮未传为权限依据。所有不同 Worker 连接和项目授予路径的端到端覆盖还未完成。 | [预加载](../../../desktop/preload.cjs#L123-L132) · [主进程信任检查](../../../desktop/main.mjs#L229-L251) |
| F101 | 局部证明。带来源的新键与按作业号旧键分开。选择将旧记录归入当前运行时重读原文本，要求与先前捕获相等并且新键仍空。将旧记录标为其他作业不删除旧键。跨窗口中两个非事务读写之间的原子性未由此证明。 | [续算缓存](../../../frontend/features/runs/RunDetail.tsx#L64-L113) |
| F102 | 局部证明。续算在发送前将参数及选定请求键先保存。重试使用已有请求元组，同一个成功回执只清除仍与本次存档相符的键。网络拒绝仅保留待核对，后续实际服务去重要求 worker 实施同一个键。 | [续算入口](../../../frontend/features/runs/RunDetail.tsx#L236-L296) |
| F103 | 局部证明。部署计算旧项目队列策略只有档案版本匹配才参与投影。若保留原项目授权且当前 profile 版本不匹配，则提供空队列选项。实际远端站点配额需要另取证。 | [运行设置的队列选择](../../../frontend/features/workflows/DeploymentPanel.tsx#L128-L141) · [授权兼容](../../../contracts/compute/deployment-authorization.mjs) |
| F107 | 局部证明。调用 persist 传入草稿捕获的 revision。冲突只设置反馈且不清除 draft。合法写入成功才清空。名称编辑把原 entry 展开再覆盖 label，因此原 ID 不变。 | [个性化编辑](../../../frontend/features/ui-customization/CustomFsmSettings.tsx#L37-L125) · [自定义配置回归](../../../tests/integration/frontend-customization.test.mjs) |
| F108 | 有界证明。旧源码行在当前文件内唯一匹配才承接精确引用，另有相似度门槛及候选唯一性。无法建立现行来源时保留旧提交引用。重复线边可合并，相异条件仍有自己的状态范围和锚点。 | [画布生成与锚点](../../../scripts/fsm/build-canvas.mjs#L28-L115) |
| F109 | 有界证明。若已登记的诊断操作缺少有效现行引用或预期边，构建报错。因此检查通过蕴含当前登记集合满足映射。提交原因明确截断前 16,384 个 UTF-16 码元。该构造未覆盖未登记的错误来源。 | [画布映射核对](../../../scripts/fsm/build-canvas.mjs#L134-L197) · [诊断报告](../../../frontend/api/operation-diagnostics.ts#L16-L34) |
| F110 | 有界证明。对有前后动作证据的条目计算验证覆盖，端点分别存在状态截屏只参与另一项计数。分别存在两张状态图片无法直接进入动作证据映射。 | [画布覆盖核对](../../../scripts/fsm/check-canvas-all.mjs) |



## 工作台、会话与历史补证

以下证明约束界面能够接收及展示的状态。服务进程实际派发及记录的持久化需看原 API 的回执。比较条件使用代码中的原始 ID、对象身份和序号。

| 编号 | 判定及局部证明或反例 | 证据入口 |
| --- | --- | --- |
| F003 | 局部证明。将输入分成后继项目为空、当前项目为空或等于上一会话项目、其他三个互斥分支。第一和第三分支返回原值，只有第二分支替换项目。因此独立选择有不同 ID 时可保留。相同 ID 的独立选择与跟随意图在这组输入里无法区分。 | [项目跟随决策](../../../frontend/app/project-follow.mjs#L3-L7) |
| F004 | 局部证明。每次刷新预先捕获读序号、原资源范围与会话序号，只有等式全部成立且仍挂载才走 `acceptComputeResource`。接受还推进读序号，否决并行请求原票据。失败没有调用该写入入口，原观察因此保留。 | [刷新与接受](../../../frontend/app/App.tsx#L310-L330) |
| F005 | 局部证明。接受到受支持的连接配置变更时，`beginWorkerGate` 同步推进代次并清空就绪引用。旧观察在至少一个 `await` 后必经命中的代次比较，最多落入放弃路径。只有新回执报告 connected 且适用任务／会话 ID 相等才重新开启。 | [设置变更](../../../frontend/app/App.tsx#L277) · [Worker 门与恢复](../../../frontend/app/App.tsx#L598-L609) |
| F006 | 局部证明。并行 API 的每个成功或失败处理均按该回调自己的 `ownsResult` 检查刷新序号、Worker 代次和来源代次。作业类还要求当前没有另选来源。全体结算后再次校验，故不会用过期的结果或汇总覆盖新来源。 | [全局刷新](../../../frontend/app/App.tsx#L669-L709) |
| F008 | 局部证明。作业可见行按类别加 ID 区分，跳转再将实际 source、kind 和 run ID 组成索引键。未绑定作业的回退还要求项目匹配并排除工作流和托管子项。收敛到唯一会话才返回，两个来源同号时无法穿过索引。 | [作业列表与回跳](../../../frontend/app/workspace-shell.mjs#L16-L84) |
| F009 | 局部证明。两槽模型中，空 current 直接打开，同键只保留 current，其余请求只赋值 queued。退出时 current 为空才提升 queued 并立即清空，由归纳知当前打开期间重复请求不可抢占，最多只留最后一个异键排队。 | [引导队列](../../../frontend/app/ssh-guide-queue.mjs#L2-L17) · [应用调度](../../../frontend/app/App.tsx#L220-L224) |
| F010 | 局部证明。创建只有 ref 为空时才分配新 Promise。关闭匹配 ref 的唯一 ID 后先清引用、再 resolve。旧 ID 无赋值路径。卸载清理仍未完成的一项以 false 结算。共享 pending Promise 的调用者仍各自负责验证会话。 | [结算与卸载](../../../frontend/app/App.tsx#L234-L237) · [打开与关闭](../../../frontend/app/App.tsx#L710-L712) |
| F011 | 局部证明。已核验 SSH 资源若与档案及版本匹配，只打开终端面板。不匹配才让人重新选。草稿绑定在服务状态、连接引导和绑定回执返回后要求原 epoch、序号和会话仍成立。结果过时时放弃，finally 只释放自己占用的连接。 | [恢复原连接](../../../frontend/app/App.tsx#L712) · [绑定草稿](../../../frontend/app/App.tsx#L741-L747) |
| F012 | 局部证明。成功集合才更新列表及观察时间。无法确认时只标 stale 与 unavailable，明确发现来源变化则使原行和详情清空。展示函数读取实际来源是否与观察来源相符，因此旧来源记录不能当作新观察。 | [展示守卫](../../../frontend/app/App.tsx#L500-L505) · [记录读取](../../../frontend/app/App.tsx#L625-L664) |
| F013 | 局部证明。启动读记录 settingsRevision，返回不同代次时跳过设置写入。环境保存分别使用起始 Worker epoch 和编辑器 revision：前者不同直接返回，后者不同保留较新的表单，作用范围以成功回执到达当时为准。失败不会关闭该新表单。 | [启动读取](../../../frontend/app/App.tsx#L523-L528) · [环境保存](../../../frontend/app/App.tsx#L780-L792) |
| F014 | 局部证明。入口先拒绝 authoring_only，编辑器独立重验记录和类型。打开与写入各 await 后重新运行 owner 合取式。当前记录不同于基线则阻止保存，写入回执丢失时提示可能已写，原服务回读不同也不显示确认。 | [授权界面](../../../frontend/app/App.tsx#L750-L772) · [版本与回读](../../../frontend/features/compute/project-policy-edit.mjs#L7-L34) |
| F015 | 局部证明。存储键是 `(provider, kind, id)`，有会话用原 thread ID，未绑定用独立 blank ID。激活只选择对应条目，打开缓存故障只影响该条目。跨归属移交只经 `rebind/rekey`，目标已编辑时保留目标并分开保存来源。 | [草稿键与加载](../../../frontend/features/conversations/composer-drafts.mjs#L9-L52) · [重绑](../../../frontend/features/conversations/composer-drafts.mjs#L85-L101) |
| F016 | 局部证明。已受理使用捕获条目及修订，正文清空需同时相等。文件按捕获时 ID 集合进行差集，新的文件保留，指导按独立 attachment ID 识别。请求在途没有原轮次回执时走保留草稿，界面不把失败标为受理。 | [受理分支](../../../frontend/features/conversations/Agent.tsx#L268-L280) · [发送结果](../../../frontend/features/conversations/Agent.tsx#L973-L1002) · [草稿清理](../../../frontend/features/conversations/composer-drafts.mjs#L52-L61) |
| F017 | 局部证明。导入结果只可写捕获的未删除草稿对象及同键，当前已切换时原草稿仍可独立接收。预览要同时匹配当前所有者和最新票据，旧请求无法覆盖已开始的新预览。 | [导入与预览](../../../frontend/features/conversations/Agent.tsx#L177-L196) · [固定草稿](../../../frontend/features/conversations/composer-drafts.mjs#L62-L74) |
| F018 | 局部证明。正文已存在且有改变时先保存 proposal，不触及正文。用户回应先取出并清空 proposal，取消或 owner 不同则返回。剩余两种动作显式追加或替换，替换且无新指导的分支令旧指导不可再发送。正常切换经 `selectDraft` 同步清 proposal。 | [建议处理](../../../frontend/features/conversations/Agent.tsx#L251-L263) |
| F019 | 局部证明。准备取消将 flight 标为 cancelled 并保留草稿。如果已调用发送，迟到的提交回执只填写同一 flight 的 turnId，由 `interruptFlight` 发向捕获 provider、thread 与 turn。finally 只比较并释放相同 sendOwner 或相同 flight。停止 RPC 拒绝只显示待核对。 | [发送与停止锁](../../../frontend/features/conversations/Agent.tsx#L274-L308) · [迟到回执](../../../frontend/features/conversations/Agent.tsx#L973-L1002) |
| F020 | 局部证明。`requestScope` 用 WeakMap 将对象映射到含本地递增序号的键。不同对象即使复用外部 ID 也不会获得相同的填写键。答复前还要求挂起状态为空、选择代次和 nonce 一致及对象仍在 live 列表。 | [请求对象键](../../../frontend/features/conversations/Agent.tsx#L330-L344) · [响应守卫](../../../frontend/features/conversations/Agent.tsx#L1015-L1018) |
| F021 | 局部证明。通过 `canRespond` 后，在下一次 await 之前同步占用实例 key，因此第二次同实例提交被拒绝。成功只移除对应对象，失败的错误提示也需原范围。替换后的 draft 引用不同就不会被旧 finally 清掉。具有完全相同 stamp 的恢复按代码视为同一逻辑问题。 | [问题修改与响应](../../../frontend/features/conversations/Agent.tsx#L1015-L1060) |
| F022 | 局部证明。候选先按当前可用对话集过滤，以 provider、thread 和 request/receipt ID 排序和寻找上一项。主动下一项从后一位置开始，只有环回或唯一条目时回到同一目标。异步切会话完成需核当前选择序号才高亮，正文不参与身份判定。 | [注意候选](../../../frontend/features/conversations/useConversationActivity.ts#L6-L35) · [跨会话跳转](../../../frontend/app/App.tsx#L389-L412) |
| F023 | 局部证明。回放和实时 upsert 共用 `messageKey`，补丁先选择兼容的原条目。已知两个不同 turnId 时 `acceptsDelta` 为假，追加为独立的界面消息。RAF 的批量合并只连接尾部相同 id 及 turnId，流本身缺 turnId 的兼容情形留给 F092。 | [映射与增量](../../../frontend/features/conversations/message-mapping.mjs#L39-L80) · [帧批次](../../../frontend/features/conversations/Agent.tsx#L389-L405) |
| F024 | 局部证明。键缺 thread 不写。非跟随模式从首个可见实际消息采样锚点，恢复要求消息身份及已保存 turn 一致。找到闭合 details 时用 summary 的位置计算，找不到再退回坐标，存储异常不妨碍本次视图。 | [阅读位置](../../../frontend/features/conversations/reading-position.mjs#L1-L28) |
| F025 | 局部证明。迁移仅查原 provider 和 thread，并在持久入口确认后才删旧项。入队未确认用同键且完整草稿指纹读回原 ID，删除旧确认需 ID 再次匹配。队列事件以 revision 只接纳更新的该 owner 快照。 | [迁移与暂存](../../../frontend/features/conversations/follow-ups.mjs#L1-L51) · [队列合入](../../../frontend/features/conversations/Agent.tsx#L162-L166) · [未确认入队](../../../frontend/features/conversations/Agent.tsx#L1118-L1155) |
| F026 | 部分成立。一个给定 intent 连续驻留时，只有目标和界面就绪条件都满足才写 `consumedIntent.current`，写入早于调用 `send`。它保存最近一次 ID 因而可排除当前重渲染，无法单独排除上游重放 A→B→A，需上游新 ID 约定。 | [自动发送入口](../../../frontend/features/conversations/Agent.tsx#L892-L906) |
| F027 | 局部证明。默认读取仅在无已选会话且空闲时启动，等待恢复后实际比较选择序号、捕获草稿对象及其修订。正常手动输入推进修订，切换重放推进序号或创建新草稿实例，任何失配都没有修改服务商的路径。 | [项目默认服务商](../../../frontend/features/conversations/Agent.tsx#L374) |
| F028 | 部分成立。文本编辑同步清旧结果，effect 清理令旧 Promise 不再发布。会话单独查找按 `historyConversationId` 重挂，项目弹窗按当前项目及会话过滤。通用搜索组件的 result 没有 scope/attempt 附签，首次渲染到被动 effect 清理之间的组合仍需核对，含搜索范围和项目归属同时更新。 | [搜索组件](../../../frontend/features/conversations/ConversationHistory.tsx#L13-L39) · [会话入口](../../../frontend/features/conversations/Agent.tsx#L1348) · [项目入口](../../../frontend/app/App.tsx#L2114) |
| F029 | 局部证明。组关闭时从工件及连接证据收集适用动作，以 kind 加原工件或来源 ID 去重并放在 Disclosure 外。组展开后保留内部详情。指定动作还要求对应能力属性与关联记录。 | [摘要与动作](../../../frontend/features/conversations/ConversationMessages.tsx#L37-L81) |
| F092 | 部分成立。同一会话、消息有明确轮次时，批次先后顺序加同项内拼接保持已收到序列。跨会话历史通过 owner 键、nonce、读票据隔离。缺失 turnId 的兼容数据或提供者返回重叠历史页时，仍无法由界面序列推导实际轮次绝对顺序。后者已有原生游标 A007 反例，A025 则证明历史投影可能先于界面合并发生缩减。 | [实时／历史合并](../../../frontend/features/conversations/Agent.tsx#L100-L108) · [隔离批次](../../../frontend/features/conversations/Agent.tsx#L389-L405) · [服务商反例](agent-verification.md) |
| F104 | 局部证明。preload 仅显式提供能力标记时使用新接口。可见分页对象只有与 `provider:thread` 相等才参与显示，旧版则由原生回放投影。恢复合并使用统一消息键，已有 agent 文本只由非延迟详情且是原文本延长的项覆盖。 | [能力判断](../../../frontend/api/conversation-history.ts#L5-L16) · [消息合入](../../../frontend/features/conversations/Agent.tsx#L100-L108) · [保存页过滤](../../../frontend/features/conversations/Agent.tsx#L235-L238) |
| F105 | 局部证明。`invoke` 的无 preload 分支直接拒绝，函数只有另一条真实 bridge 路径。Worker 请求封装固定 IPC 入口并携带源范围，浏览器前端没有备选执行或构造成功回执的分支。 | [预览入口](../../../frontend/api/studio.ts#L4-L10) · [Worker API](../../../frontend/api/worker.ts#L4-L8) |

本节对应的 18 份前端定向测试共 419 项通过，零跳过。原始报告位于 `.studio/verification/frontend-verification-conversation-supplement-test.log`。

## 工作流核对、编辑与原作业导航

| 条目 | 判定与可检查的推导 | 实现与回归 |
| --- | --- | --- |
| F033 | 有界证明。读请求进入时须有 Worker、未恢复且原任务仍挂载。发起编号递增，只有当前任务且编号相等才能发布成功或错误，响应自报任务也必须匹配。失去 Worker 的 effect 递增编号并转离线。原任务重连 Promise 返回时再核对任务 ID。Worker 地址改变但 `worker` 布尔值不变的交错不由本函数证明。 | [useDeploymentContext](../../../frontend/features/workflows/useDeploymentContext.ts#L19-L42) · [上下文测试](../../../tests/frontend/deployment-context-controller.test.mjs) |
| F035 | 有界证明。局部 owner 为任务和 Worker 就绪对的序列化标识，该对任何可观测改变在 render 即增加票据。读取和确认携带所见 inspection 的同一 `snapshotId`，成功、失败和 busy 清理只由最新票据发布，确认按钮还需后端预览 `canConfirm`。已发 IPC 的拒绝与原任务快照属于后端权威范围。语义证明假定操作者从当前已生效组件读取按钮，首帧实际绘出另验。 | [LocalInputReview](../../../frontend/features/workflows/LocalInputReview.tsx#L18-L28) · [输入检查回归](../../../tests/frontend/workflow-experience.test.mjs) |
| F036 | 有界证明。目标审阅的 owner 含 `taskId/parameterRevision/deploymentRevision/workerReady`，变化使进行中的票据作废。inspect 回执核对任务、参数修订、范围摘要和挑战。接口无 inspect 部署修订，目标等式由后端挑战确认，状态读回另由修复后的 Hook 双重核对。confirm 只接受同任务的 confirmed 或 cancelled。取消分支不调已确认回调。成功通知只陈述目标检查已记录。 | [ConsumerTargetReview](../../../frontend/features/workflows/ConsumerTargetReview.tsx#L10-L17) · [协议](../../../contracts/dto/stage.ts#L13-L15) · [工作流回归](../../../tests/frontend/workflow-experience.test.mjs) |
| F037 | 有界证明。输入走同一任务/修订接受检查，读入的 inspection 与本地字段由不同记录表示。令 `U` 为已发保存的不确定值，保存前固定写入 `U=true`。丢弃会还原检查值且按原表达式保留 `U`。请求失败使 loaded/预览失效。保留原本地缓存。只有持有同一草稿保存令牌的 finally 可清理原保存槽。 | [构建阶段](../../../frontend/features/workflows/TaskStageEditor.tsx#L18-L40) · [消费阶段](../../../frontend/features/workflows/ConsumerStageEditor.tsx#L19-L44) · [草稿回归](../../../tests/frontend/draft-reliability.test.mjs) |
| F038 | 范围限定。历史读取同时核对挂载、范围及递增编号，变化后老行或异常不能写入新范围。预览/确认有单作业引用，响应只比较字符串 `expected===owner.current` 和存活，未获得单调 owner 代次。若同一组件观察 A→B→A 则范围字符串再相等，此处不能证明初始 A 结果已淘汰，交给 F089 复核。 | [RoadmapExecutionPanel](../../../frontend/features/workflows/RoadmapExecutionPanel.tsx#L89-L159) · [流程图回归](../../../tests/frontend/workflow-roadmap.test.mjs) |
| F039 | 有界证明。生命周期三元组为 key、generation、enabled，放行条件为三者相等并挂载。状态读取另有 sequence。动作前、返回后均按当前 owner key 核对上下文，或失效选择。prepare 要当前对象的 pending 且 eligible。execute 要同一步骤当前对象、prepared、同 run 的 review 并携带当前 revision 和 review SHA。异常只有仍属于当前操作才显示并暂停轮询。桌面/Worker 之间的远端写事务须独立验证。 | [useToolWorkflows](../../../frontend/features/workflows/useToolWorkflows.ts#L17-L57) · [步骤动作](../../../frontend/features/workflows/useToolWorkflows.ts#L104-L111) · [工具组回归](../../../tests/frontend/tool-workflow-run-ui.test.mjs) |
| F040 | 有界证明。定位须有匹配的运行号与仍存在的会话四元组，并在选择回执后再比较会话及两个递增代次。导航只发布 focus/onOpen。读原快照另检查 task/workspace/execution 索引。索引没有该项时清除界面选择并报错。该调用链只请求 locate/choose/read。 | [useToolWorkflowNavigation](../../../frontend/features/workflows/useToolWorkflowNavigation.ts#L21-L39) · [工具组定位](../../../frontend/features/workflows/useToolWorkflows.ts#L94-L106) · [导航回归](../../../tests/frontend/tool-workflow-navigation.test.mjs) |
| F041 | 有界证明。执行旧入口的谓词含旧工作流、无在途或未知、无保存错误、无缺项、有 Worker，且作业 ID 与当前草稿修订匹配并处于 draft/ready。每个布尔项独立为必要条件。编辑是否禁用返回单独的 `locked:false`。AI review 展示与实际执行条件分开，未复核的提示属于弱校验。 | [reviewState](../../../frontend/features/workflows/review-state.mjs#L1-L9) · [控制回归](../../../tests/frontend/workflow-control-affordances.test.mjs) |
| F042 | 有界证明。关系数据由资源映射与独立排序约束产生。无资源绑定的必需端口使用 missing 边界标签，绘图对象本身不能改写 Worker 输入。冻结组的 `depends_on` 采用冻结定义优先，未提供冻结定义时仅保留编译排序中未已有入边的项目。此处假定传入通过契约验证的图与冻结定义。 | [布局函数](../../../frontend/features/workflows/roadmap-layout.ts#L46-L122) · [冻结前置列表](../../../frontend/features/workflows/roadmap-layout.ts#L168-L205) · [图回归](../../../tests/frontend/workflow-roadmap.test.mjs) |
| F043 | 有界证明。在有效、规范字段取值域中，草稿键是来源/运行/项目/环境/目录/引擎/创建时间的编码。声明主键相等只是第一关。读回还比较身份、基线和输入摘要，冲突不采用旧字段。兼容别名只在所有可读的旧草稿等价时迁移。持久化失败保留原内存记录和错误。 | [RunReviewDraft](../../../frontend/features/runs/run-review-draft.mjs#L7-L58) · [来源与草稿回归](../../../tests/frontend/run-review-draft.test.mjs) |
| F044 | 有界证明。解析只接受顶层对象，保存/提交时另拒绝重复键或不可表达数值。结构编辑按 JSON 节点范围操作。按引擎做的 continuation 缺项判断只能覆盖已声明的字段。路径的实际身份、类型及 checkpoint 存在性需 Worker 复核。读取/编辑只改本地状态。运行继续 RPC 在显式操作完成解析和检查后才发起。 | [参数编辑与验证](../../../frontend/features/runs/resume-parameters.mjs#L5-L45) · [RunDetail 继续入口](../../../frontend/features/runs/RunDetail.tsx#L263-L280) · [作业回归](../../../tests/frontend/workflow-and-jobs-ui.test.mjs) |

## SSH 界面、工作区绑定和调度观察

| 条目 | 判定与可检查的推导 | 实现与回归 |
| --- | --- | --- |
| F047 | 有界证明。关闭先清空和销毁终端，置 removed。未确认的 `finish` 返回令关闭退出而保留恢复文案。命令只复用当次 Promise。发送 `ssh.auth.closed` 等待两帧，并要求确已卸载。若确认失败不更新 acknowledged。主进程隐私锁释放以该确认的实际接收为前提。 | [SshConnectionGuide](../../../frontend/features/cluster/SshConnectionGuide.tsx#L32-L54) · [关闭回归](../../../tests/frontend/ssh-login-recovery.test.mjs) |
| F048 | 有界证明。输出循环的可提交条件是仍可见、挂载、当前 session/ownerEpoch、当前请求/资源/服务商及同一循环代次。返回额外须 session/epoch 匹配且游标不小于已消费值。附接新会话重置游标并递增代次。旧错误只在仍合格时刷新操作提示。 | [并发状态与 attach](../../../frontend/features/terminal/SharedTerminalPanel.tsx#L78-L130) · [读循环](../../../frontend/features/terminal/SharedTerminalPanel.tsx#L198-L209) · [终端回归](../../../tests/frontend/shared-terminal-panel.test.mjs) |
| F049 | 有界证明。排队前与派发前都检查会话和当前人类所有权。支持累计回执时，候选 seq 取 max(已确认,当前观测)+1。只有 accepted=true 且回复 seq 相等才写回累计值。该 writer 在具体 session ID 的 effect 内创建，换会话后重建。连续硬回执与自动重试的主进程性质另见 F091。 | [createHumanInputWriter](../../../frontend/features/terminal/human-input.mjs#L2-L12) · [排队与释放](../../../frontend/features/terminal/SharedTerminalPanel.tsx#L171-L196) · [终端回归](../../../tests/frontend/shared-terminal-panel.test.mjs) |
| F050 | 有界证明。open 的可提交条件含原资源范围、nonce、服务商及挂载。特定恢复错误才用该范围保存复制的目标和新 request ID。newConnection 先重验当前与可见，再经独立显式操作用原 request ID 调 open。其他异常只报告，不请求新连接。未知网络结果的真实主机状态仍来自后端观察。 | [open/newConnection](../../../frontend/features/terminal/SharedTerminalPanel.tsx#L142-L169) · [通道回归](../../../tests/frontend/ssh-independent-channels.test.mjs) |
| F051 | 有界证明。普通切换先判同一保留通道与 SSH 服务状态，状态未知时拒绝切换。交接先排空输入队列、重读原会话。只有同一 session 的服务处于已连接且 workflowReady 且 access 非 unknown 才进入服务交接分支。否则服务预留只生成等待提示。主进程另核验资源授权。 | [切换与服务观测](../../../frontend/features/terminal/SharedTerminalPanel.tsx#L82-L124) · [所有权](../../../frontend/features/terminal/SharedTerminalPanel.tsx#L212-L242) · [通道回归](../../../tests/frontend/ssh-independent-channels.test.mjs) |
| F052 | 有界证明。确认所用输入必须与最近审阅的原目录相等，并带原连接、档案、档案版本及挑战 ID。返回的路径、账号、主机、连接坐标任一不相等，不进入交接回调。收到确认才把阶段切到 handoff。异常按当前阶段与输入落本地故障记录，确认栏错误与交接错误互不代替。 | [ResourceWorkspaceReview](../../../frontend/features/compute/ResourceWorkspaceReview.tsx#L22-L75) · [恢复回归](../../../tests/frontend/ssh-workspace-service-recovery.test.mjs) |
| F053 | 范围限定。显式连接、停止和刷新路径经过 `verifiedSshService`，核对 `schemaVersion`、连接及相应 attempt ID。状态合并在同连接并旧 revision 较新时保留旧观测。背景 `observeService` 只核对发起时 ticket 与当前所选 ID，然后按响应 merge，没有再调用相同的结构验证。全入口的结论需要受信 IPC 返回合格状态的前提。 | [响应守卫](../../../frontend/features/compute/ssh-connection-types.ts#L13-L17) · [显式与背景更新](../../../frontend/features/compute/IndependentSshServiceSettings.tsx#L81-L112) · [设置回归](../../../tests/frontend/ssh-service-settings.test.mjs) |
| F054 | 有界证明。目标身份以连接和 attempt 为作用域，读取/切换分别递增序号。候选 profile 回复必须为本次 ID、更大于零的合法版本及明确的本地 SSH 转发类型。编辑后只有所选记录仍对应所见版本才提交。回执未确认时提交入口保持关闭直至重读，原草稿用于核对。 | [SshSchedulerSetup](../../../frontend/features/compute/SshSchedulerSetup.tsx#L17-L42) · [调度器编辑回归](../../../tests/frontend/ssh-scheduler-setup.test.mjs) |

## 计算观察、文件、账号与升级

| 条目 | 判定与可检查的推导 | 实现与回归 |
| --- | --- | --- |
| F055 | 有界证明。观察必须具备受支持状态和有效时间。只选最新观察。范围不匹配或超出容许未来时间置 stale，超过有效窗口置 expired。队列策略另外比较已保存档案版本、项目权限、启用记录及是否有未保存编辑。静态可配置环境只标 configured。 | [clusterReadiness](../../../frontend/features/cluster/cluster-readiness.ts#L19-L78) · [队列回归](../../../tests/frontend/cluster-queue-settings.test.mjs) |
| F056 | 有界证明。只有 JSON 对象及满足编辑能力的目标区段进入结构化操作，有重复键或语法错误时保留原文本和错误。结构编辑按原文目标节点替换后重新解析，未管理的对象成员保持同一原始字节区段。路径有效性或解释器可用性另由 Worker 查验。 | [表单草稿读写](../../../frontend/features/cluster/cluster-environment-draft.ts#L38-L95) · [表单回归](../../../tests/frontend/cluster-environment-draft.test.mjs) |
| F057 | 有界证明。浏览请求保存原项目、集群、根序号、相对位置。认作文件前要求可解码预览与可比较 SHA。下载从已接受结果构造同一组值和摘要，owner epoch 变化拒绝旧完成回调。提示仅当返回非空下载回执。实际字节及摘要的相等性依靠桌面下载端。 | [ClusterFiles](../../../frontend/features/cluster/ClusterFiles.tsx#L15-L38) · [文件界面回归](../../../tests/frontend/ssh-ui-misc.test.mjs) |
| F058 | 有界证明。作用域变化构造新 owner 对象，旧列表、采集、预览不能写它。请求列表核对原运行、项目、集群。文件名始终比对。带受核实来源时额外比较资产号、摘要和大小。无来源的兼容入口不由该强命题覆盖。当下可写和终态决定采集入口，显示已有文件另有读条件。 | [ClusterResults](../../../frontend/features/cluster/ClusterResults.tsx#L13-L64) · [作业详情回归](../../../tests/frontend/workflow-and-jobs-ui.test.mjs) |
| F059 | 有界证明。给定同一连接代次，第一次 refresh 先保存 flight，后续返回它的 Promise。修改连接使 epoch 变更。原飞行的 then、catch 和 finally 均不得发布新代次状态。失败只更新错误、失败数和暂停标志，保留此前值和时间。达到阈值便不再排 timer，下一次独立人工请求会复位预算。 | [ObservedRead](../../../frontend/api/observed-read.mjs#L2-L32) · [轮询回归](../../../tests/frontend/ssh-read-observation-recovery.test.mjs) |
| F060 | 有界证明。账号读取比较当次 lifecycle 和读取序号，用户字段采用另比对本地 revision，后续异步成功或失败不会覆盖新的编辑。Codex 取消携带已看到的 login ID，返回时只在本 lifecycle 且无更新登录事件的前提下改登录状态。实际供应商取消是否成功需登录回执。 | [ProviderLogin 的账号和取消路径](../../../frontend/features/settings/ProviderLogin.tsx#L54-L106) · [账号界面回归](../../../tests/frontend/agent-and-provider-ui.test.mjs) |
| F061 | 有界证明。事件条件是相同 provider 和已保存的安装 request ID。提供者改变使 generation 递增，旧动作的成功、错误、清理都被拒绝。关闭时只取消当前挂起的 install ID，取消失败保留窗口并反馈错误。已经启动的软件进程需主进程实际取消回执。 | [CliRuntimeDialog](../../../frontend/features/settings/CliRuntimeDialog.tsx#L22-L54) · [安装窗口回归](../../../tests/frontend/cli-runtime-dialog.test.mjs) |
| F062 | 已复现的范围反例。由 accepted UpdateState 得出的 sequence 单调不减。相同 sequence 仍允许替换，不比较不同 phase。IPC reject 的本地 catch 可以把当前 state 的 phase 直接置 error，不经过序号合并，后台 Edge 使用实际 Hook、React 与受控 IPC 重放：等待 updates.check 返回时先接到 ready，序号 2，随后原请求拒绝将同一序号的 UI 改为 error。发布令牌表单关闭或切换源都会清空局部输入，成功保存后的输入也清空。 | [useWorkspaceUpdate](../../../frontend/features/settings/SoftwareUpdate.tsx#L16-L35) · [ReleaseAccess](../../../frontend/features/settings/SoftwareUpdate.tsx#L81-L102) · [更新渠道回归](../../../tests/desktop/update-feeds.test.mjs) · `frontend-verification-f062-witness.json` |
| F063 | 有界证明。先去重可选环境 ID，建议只有是集合元素或集合唯一时返回，否则返回空。输入根形状检查排除非绝对、根目录、双首斜线、控制符和点路径段。它是候选表达式的检查，远端真实目录与授权需独立证明。 | [项目默认值](../../../frontend/features/compute/project-setup-defaults.mjs#L1-L5) · [项目界面回归](../../../tests/frontend/project-and-materials-ui.test.mjs) |
| F064 | 有界证明。读配置状态捕获初始 writeRevision，保存动作先递增，旧读的成功和错误都不再更新。写入同一时间只有保存锁的持有者，成功且挂载才发布并清空输入。保存失败保留输入供修改。操作系统实际写入的持续性另取主进程证据。 | [MaterialsProjectSettings](../../../frontend/features/assets/MaterialsProject.tsx#L14-L30) · [项目与资产回归](../../../tests/frontend/project-and-materials-ui.test.mjs) |

## 科学草稿、资产导入与工具配置

| 条目 | 判定与可检查的推导 | 实现与回归 |
| --- | --- | --- |
| F065 | 有界证明。任一 scope 改变会在 render 构造新对象并递增 epoch，旧票据无法与 owner 相等，即便字符串回到原值。完成与错误须同对象、挂载、同 epoch/seq。finally 只能更新与原 epoch 同值的旧 pending 标记。已派发写入是否落库须由持久回执确定。 | [useAssetRequest](../../../frontend/features/assets/useAssetRequest.ts#L4-L19) · [资产复现回归](../../../tests/frontend/asset-inspector-lifecycle.test.mjs) |
| F066 | 有界证明。材料搜索只依赖 query，导入的 owner 另含项目及环境。结构生成含设备、项目、环境及表单参数。资产读取/登记/选择各自有 request，含 Worker 目标、源路径、种类和帧。scope 改变后依据 F065 原回执不能更新当前预览或成功回调，后端已接收的写请求保留自己的生命周期。 | [材料库](../../../frontend/features/assets/MaterialsProject.tsx#L44-L55) · [结构构建](../../../frontend/features/assets/StructureBuilder.tsx#L14-L43) · [资产读取](../../../frontend/features/assets/AssetInspector.tsx#L22-L65) |
| F067 | 有界证明。catalog SHA 按所见源码收据逐一比对。端口与编辑提示只接受相同来源，结构派生字段从 derived 独立取得。令当前边集合为 E。给目的端口 t 换线是先移除所有 target=t，再加零或一条新边，因此非 t 的边保留。多个目标端口的连接规则及科学语义由后端图契约处理。 | [目录与源码守卫](../../../frontend/features/pygas/pygas-composer-state.ts#L6-L36) · [连接更新](../../../frontend/features/pygas/pygas-composer-state.ts#L58-L73) · [工作流回归](../../../tests/frontend/workflow-experience.test.mjs) |
| F068 | 有界证明。存取按任务/图路径索引，删除后同进程的 deletedTasks 集合令原写返回。baseIdentity 随源文件、配对日志等摘要变化，原草稿仍显示为冲突并保留，不能直接解释为匹配。超过预算或无效 JSON 不读取。浏览器其他进程与新实例中的删除持久性不由该集合代表。 | [分离草稿键](../../../frontend/features/pygas/pygas-local-draft.ts#L10-L21) · [草稿身份核对](../../../frontend/features/pygas/PygasTaskComposer.tsx#L41-L45) · [草稿回归](../../../tests/frontend/draft-reliability.test.mjs) |
| F069 | 有界证明。选择返回非取消且通过人类原生回执、摘要、长度后，再比较原选参数序列化值、节点类型、形状范围及任务/owner/图配对。成功时以返回时 graph 做局部合并，其他字段取当前值而非选择时的旧图。取消或已失效不写。后端可能已经导入独立文件，其归属由实际回执确定。 | [useCompositionAssetImport](../../../frontend/features/pygas/CompositionAssetImport.ts#L7-L21) · [工作流回归](../../../tests/frontend/workflow-experience.test.mjs) |
| F070 | 有界证明。approval 匹配 spec/code 摘要。numericalCurrent 是对摘要、环境、已通过的环境观察、实际结构、两类独立比较共同状态的合取。令这些条件为 `C_i`，对任一 `C_i=false`，整个合取为 false。该条件只报告已有证据是否属于当前配对。 | [CV 状态](../../../frontend/features/custom-cv/custom-cv-state.ts#L3-L6) · [回执合同](../../../frontend/features/custom-cv/custom-cv-contract.ts#L4) · [工作流回归](../../../tests/frontend/workflow-experience.test.mjs) |
| F071 | 有界证明。草稿键包含编码后的任务和条目。sameDraftValue 的基础比较原始值，递归时数组按下标，记录按同键集合与各键值。对有限 JSON 树结构归纳可知，重排对象键不改变相等，改变数组顺序则仅当各对应值仍相等时不产生差异。保存值作为当次实际基线。 | [CV 草稿函数](../../../frontend/features/custom-cv/custom-cv-drafts.ts#L5-L26) · [草稿回归](../../../tests/frontend/draft-reliability.test.mjs) |
| F072 | 有界证明。动作锁和 scope 票据同时限制回执，配置结果额外匹配包 ID、版本及配置号。执行携带原配置 revision 和计划 SHA。激活仅在回执 active 且含实际执行技能时提示成功。权限绑定再核对当前 owner 和 provider。后台已经应用的变化仍以 Worker 持久回执为准。 | [useToolPackages](../../../frontend/features/tools/useToolPackages.ts#L31-L47) · [读取、执行、绑定](../../../frontend/features/tools/useToolPackages.ts#L75-L105) · [工具界面回归](../../../tests/frontend/workflow-experience.test.mjs) |
| F073 | 有界证明。owner 对象、列表 read 票据及 actionVersion 共同隔离旧查询。合并按 setup ID 和 revision，严格较旧的记录保留当前状态。计划 request ID 在完整 JSON 参数 stamp 相等时复用，否则生成新 ID。计划不确定、取消和实际 Worker 收到请求是三个观测。 | [ResourceToolSetup](../../../frontend/features/tools/ResourceToolSetup.tsx#L38-L44) · [生命周期](../../../frontend/features/tools/ResourceToolSetup.tsx#L89-L147) · [计划和动作](../../../frontend/features/tools/ResourceToolSetup.tsx#L203-L221) · [配置 JSON 回归](../../../tests/frontend/resource-tool-json.test.mjs) |
| F074 | 有界证明。扫描器同时建立对象键集合、目标节点区间、重复标记和数值精度标记。非法解析不投影，重复键让类型化区域退回原文本。合规编辑只替换目标区间，保留区间外的格式和值。数值和真实端口的执行资格还由发送与后端合同核对。 | [JSON 扫描与编辑](../../../frontend/ui/json-draft.mjs#L19-L107) · [结构表单](../../../frontend/features/tools/ResourceToolInterfaceEditor.tsx#L117-L138) · [JSON 回归](../../../tests/frontend/json-draft.test.mjs) |

## 覆盖与重放

AST 清单在 `.studio/verification/implicit-audit-frontend-functions.tsv`。扫描 237 个跟踪源码路径，登记了 5,999 个函数及嵌套回调。其中 492 个有显式抛错或清理，416 个含 await 或 then。旧清单行号与 1,275 个函数范围相交，仍有 324 个记录异常出口的函数无旧锚点。范围相交只用于定位与筛选。上表结论限于写明的函数和前提。

本页共登记 F001–F119，其中 F112–F119 是本轮新增。F062 和 F089 已在真实 React 组件或 Hook 中复现。F087 以实际解析器反驳了关于物理源行的过宽说法。F090 有修复证明。其余条目状态以逐条注记为准。焦点模态组合、屏幕阅读器及系统输入法、实际远端服务内容续页、样本产物及全平台持久化时序仍需要独立实验。

可重放证据和成功回执在隔离工作树下 `.studio/verification/`。文件名为 `consumer-target-property-baseline.log`、`consumer-target-properties-seed-*.log`、`consumer-target-native-final.log`、`implicit-audit-frontend-roadmap-witness.mjs`、`implicit-audit-frontend-function-witness.mjs` 及两份同名 JSON。更新状态的 F062 见 `frontend-verification-f062-witness.*`。Windows 原生回执确认后台桌面独立，前台未切换。
