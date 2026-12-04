# AIMatterLab 0.2.16

本地 main 在 `ea48f2c` 的基础上升版。Qwen 百炼接入、跨模型选择题、本地测试与计算资源、流程节点执行条件、兼容 worker 接管旧作业以及 DSH 恢复与证据追溯均在本版范围内。[变更清单](../../CHANGELOG.md) · [规格修订对照](../development/spec-review-0.2.15.md)

## 修复后的本地验收

2026-12-02 复验中，前端和 Agent 交互的后端样例回归通过。原生主套件 425/425、独立专项 19/19、普通 SSH 终端回退 6/6。产品连接 Linux 远端的三路托管 PTY 在本机 WSL 1 上仍为 `blocked`。

本轮由主审准备后端样例应答，三名 GPT-6.2 Sol max 测试者使用公开输入与输出。历史失败逐项保留初次回执，并通过界面复验原操作。普通 SSH 回退另用生产 Electron、预加载、主进程、终端代理和真实 PTY 验证。科学引擎、生产作业与商业模型均为 `not_run`。

### 验收结果

| 范围 | 状态 | 回执与口径 |
| --- | --- | --- |
| 前端、Agent、桌面、契约、集成 Node 测试 | passed | 完整构建后运行五套原有入口，共 3,916 项，3,909 通过、0 失败、7 项按环境或显式选项跳过。含新增普通 SSH 原会话授权与撤销用例。 |
| 原生 Electron 主套件 | passed | 同一份代码上无筛选全量运行，四个分片分别通过 107、106、106、106 项。共 425 个唯一用例，包含原失败的 30 项，只有 3 个用例按现行入口更名。四个进程均以 0 退出。每个分片的测试窗口初始化各重试一次，交互断言均一次通过。 |
| 独立前端专项 | passed | 全部 19 套通过，共 363/363 项。16 套桌面和浏览器专项通过 216/216 项。三套 pyGAS 分别为组合器 75/75、框架 12/12、重排 60/60。组合器检查任务标识、图路径、文件版本、目录版本四种错误输入，并核对原回执完整。 |
| Agent 与计算派发样例 | passed | 黑盒会话 21/21，普通聊天独立作业 11/11；原生证据展开 8/8，其中 5 次正常读取、3 次预期拒绝。生产 Electron 与 DSH 另完成 5 个匹配模型请求，错误请求收到 422 且未推进回合，核对附件字节与像素、打断恢复和重开历史。 |
| 桌面独立入口 | passed | 当前代码另跑 8 个入口，全部以 0 退出。会话 6/6、工具工作流 6/6、长路径工具包 7/7、计算资源面板 5/5、资源控制台 4/4、流程图 12/12、SSH 发布工具栏 6/6。设置向导通过 16 项焦点与窗口几何检查。成功复读两个版本的工具元数据，文件路径均为 288 字符。 |
| 普通 SSH 终端回退 | passed | 原生操作 6/6。明确收到 `ssh_multiplex_unsupported`，从界面选择普通终端、重用同一 PTY、共享给当前会话并取回。错会话查询被拒绝，独立终端代理和子进程收尾已核对。 |
| 本地 WSL OpenSSH 命令通道 | passed | 52 条完整新回执，28 条成功、24 条预期拒绝。四个归属域的实际样例提交数为 1、0、0、0。缺少 `run_id` 返回具体字段名。监听、密钥和测试访问令牌均已清理。 |
| 两连接三路 Windows PTY | passed | 两个临时 Windows OpenSSH 服务各认证一次；Windows 客户端使用一路，WSL 客户端复用另一路连接上的两个独立 PTY。逐路输入、回显和单侧断开后的持续读写均经核对。 |
| 产品的 Linux 远端三路 PTY | blocked | 本机只有 WSL 1。独立调用 libc 的 `openpty` 返回成功，但从端 `isatty` 为假，`ttyname` 返回空值和 errno 25。公钥认证完成后，桌面仍收到 `ssh_master_unavailable`。 |
| 构建与静态检查 | passed | 按 `package.json` 的构建顺序完成 TypeScript、Vite、CLI 存档和固定版本 DSH 运行时；核对工具契约、内置指导源码、文档链接和样式。 |
| 科学引擎、生产 SSH、生产调度和商业模型 | not_run | 按约定使用后端样例和本地通道。异参同键在样例输入校验处被拒绝，真实服务的业务幂等冲突分支未实测。 |

本轮工程与浏览器回执位于 `.studio/validation/0.2.16-recheck/`。主审核对的 31 份记录列在其中的 `full/parent-acceptance.json`，16 套专项的索引为 `final-special-complete/index.json`，八个独立桌面入口的退出记录在 `.studio/d16v/summary.json`。独立后端样例的收发记录位于 `.studio/validation/0.2.16-final/`，真实桌面终端回执为 `.studio/s16m/receipt.json`，DSH 回执为 `validation/local/chat-turn-desktop-VuAFZa/result.json`。

修复过程中两次全量运行均为 424/425。第一轮发现从运行页返回工具页时丢失滚动位置，修复后通过 Electron 和 Edge 定点复验。第二轮的紧凑字段用例在手动卸载测试根节点后未能完成预期交互。用例改用产品实际的任务切换方式，等待缺项标记可见，再点击定位并验证第十项取得焦点。工程回归还修复了两个加载器缺失的布局钩子和翻译依赖。最终工程验收按仓库完整构建顺序执行，并核对了 CLI 存档的摘要。

### 原生 30 项逐项复核

原 30 个失败用例中，7 项同时修复软件和用例，23 项按现行规格修正用例，定点复验通过 30/30。下表保留原用例名，三个改名项以箭头标明。原始回执保存在忽略目录 `.studio/validation/0.2.16-recheck/` 的 `chat/`、`workflow/` 和 `resources/`。

| 原用例及现用例 | 归因 | 已验证的操作 |
| --- | --- | --- |
| `experience-resource-tool-json-field-errors-zh-CN` | 用例 | 验证实际字段错误与无障碍关联。填入 3 类字段的语法与形状错误，保留原输入，修正后只发一次计划。 |
| `experience-resource-tool-json-field-errors-en` | 用例 | 英文入口逐字段验证错误关联、原输入和唯一计划请求。 |
| `continuous-work-history-anchor-replay-dark` | 用例 | 匹配失败工具组的现行折叠规则。核对展开详情、草稿及阅读锚点恢复，切回时无新轮。 |
| `continuous-work-history-anchor-replay-light` | 用例 | 浅色主题同路径核对详情切换、锚点与草稿，切回时无新轮。 |
| `interaction-experience-menus-and-groups-no-preference` | 用例 | 以现行 Disclosure 箭头的动效替换旧伪元素观察，保留键盘与菜单断言。 |
| `conversation-history-experience-pagination-search-branch-archive` | 两者 | 删当前只读 API 历史会话时避免意外连接服务商。现行分支/归档/检索入口和迟到分页锚点一并复测，零意外连接或派发。 |
| `workflow-experience-build-draft-survives-offline-source-update-and-navigation` | 用例 | 等待实际离线及重读状态，核对本地值、版本冲突、只读来源更新和跨任务隔离。 |
| `workflow-experience-unknown-stage-save-requires-read-without-resubmission` | 用例 | 从错误摘要展开详情并核对保存禁用，精确观察读、写、重读，写入恰一次。 |
| `workflow-experience-consumer-retains-inputs-rebinds-exact-assets-and-isolates-stages` | 两者 | 同步离线状态断言。同 ID 的资产内容变化时须重选，同内容改登记 ID 可恢复；核对数值与阶段隔离。 |
| `experience-round2-private-save-unknown-read-confirms-without-resaving` | 用例 | 按当前诊断控件核对未知保存消息。一写两读，保存值匹配后清除草稿。 |
| `experience-round2-private-read-retry-differences-narrow-large-text-keyboard` | 用例 | 展开错误详情，核对原输入及新旧值，窄容器放大字号下用键盘重选，所有动作均为读取。 |
| `review-narrow-panels-restore-focus-caret-and-scroll` | 两者 | 修正延迟初始化覆盖滚动值，保留隐藏前的滚动位置。持续核对工作区按钮、聊天草稿/选区以及终端焦点。 |
| `interaction-experience-guided-ssh` | 用例 | 隐藏 Electron 需要帧才可核验聚光提示。现行向导目标、登录入口和 Escape/关闭控件通过，使用合成交互。 |
| `navigation-quick-calculation-and-project-selector-from-runs` | 用例 | 查找含快捷键的现行 Tooltip，核对与触发按钮关联，三种导航尺寸可从运行页发起唯一新建入口。 |
| `compact-modules-limit-visible-fields-and-reveal-missing-field` | 用例 | 完整步骤默认露出四项；含缺项的折叠区自动展开，点击定位将焦点移到第十个编辑项。 |
| `deployment-loading-is-not-a-missing-project-and-keeps-workflow-binding` | 两者 | 加载中的选框保留原环境 ID，可信返回后按名称显示。按现行入口验证加载提示、同工作目录与执行门槛。 |
| `deployment-reconnect-rereads-a-stale-online-context-without-a-worker-flag-toggle` | 用例 | 以当前流程的资源选框取代旧项目摘要，核对两次同任务读、原诊断和恢复后的选中环境及工作目录。 |
| `deployment-draft-workspace-create-compute-project-local` → `deployment-draft-workspace-selects-session-resource-local` | 用例 | 按会话资源直选的现行规格。只在显式准备时发送同流程的本机部署和准备请求，原草稿项目及参数可读回。 |
| `deployment-draft-workspace-create-compute-project-cluster` → `deployment-draft-workspace-selects-session-resource-cluster` | 用例 | 按现行资源和自有队列登记入口。未授权付费队列缺席，准备请求包含准确队列身份及原流程。 |
| `deployment-restricted-project-has-actionable-settings-before-prepare` | 用例 | 真实权限限制发生在已显式选择的正式本地项目，显示引擎权限原因。选择已有授权项目才恢复准备与运行控件。 |
| `deployment-late-project-create-cannot-rebind-another-workflow` → `deployment-late-resource-context-cannot-rebind-another-workflow` | 两者 | 按现行资源查询替换已退役项目创建流程。错流程回执进入可重读错误，迟到旧回执不能改变当前任务环境或工作目录。 |
| `workflow-remount-joins-existing-save-and-keeps-newer-parameter` | 用例 | 等页面显示保存完成。核对同任务的 320 K、350 K 两次编辑和重挂载期间的最终值。 |
| `deployment-form-edits-queue-without-changing-science` | 用例 | 从会话资源入口进入旧式手动队列的可用路径。队列与目录显式保存，科学参数及修订相同，未准备或提交。 |
| `current-labels-preserve-existing-run-status-and-call-ready-ready` | 两者 | 给既有运行状态使用查看运行记录动作。按实际消息组与详情检查失败状态及原记录身份，ready 文案为就绪。 |
| `disconnected-status-consistent` | 用例 | 按当前运行队列入口和真实可见的待核对状态取证。保留最后运行记录，离线不误报队列空闲。 |
| `ase-builder-submits-recipe-and-displays-real-asset` | 用例 | 从工具目录走到结构工坊，选择项目/环境并验证一次结构配方和返回资产预览，结果为合成资产。 |
| `new-conversation-clears-thread-owned-drafts-and-questions` | 用例 | 按现行逐题卡和 App 新对话入口，旧会话未发送的答复、草稿与工作流不跨会话。 |
| `project-menu-one-labelled-new-chat-and-grouped-project-settings` | 两者 | 以现行导航和计算权限设置复测，并为重用同图标的 HotHam 与 MD 区分图标。复核旧政策与只读资源访问。 |
| `project-menu-create-only-on-explicit-save-keeps-old-policy` | 用例 | 通过当前工具目录比对精确 ID 和顺序，显式保存前无创建，旧授权保留。 |
| `agent-options-explicit-extra-workflow-keeps-review-and-execution-gates` | 用例 | 从输入区状态提示复核追加工作流。发送后取得新草稿，显式复核、准备和执行仍各自可控。 |

### 独立专项与 SSH 回退

| 原专项 | 改动依据和复验范围 |
| --- | --- |
| 紧凑工具行 | 去除重复展开箭头，按生产样式核对折叠时可见的状态、数量及操作。 |
| 终端布局 | 按实际工具栏、菜单和提示区测量，分别核对就绪、传输、延迟查询和长诊断。 |
| 会话侧栏 | 菜单进入历史弹窗的焦点范围，按真实容器尺寸定位；核对迟到滚动事件、长子菜单与键盘操作。 |
| 私有 CV 控制器 | 草稿编辑暂停轮询，核对畸形回执、身份不符、未登记参考文件及显式重读。原生控制器 26/26、Edge 工作台 27/27。夹具先等界面就绪，再独立计量操作响应。手动刷新与自动轮询分别计时，自动轮询保留真实时钟。 |
| 故障恢复 | 核对渲染重试、读取拒绝和超时、晚回执、保存失败后的原值和重试。缺失流程返回工作台后点击标题栏关闭，实际隔离窗口及进程退出。 |
| pyGAS 组合器 | 默认读取仓库内明确标识的合成目录。核对字段编辑、修正后的完成状态、键盘定位、草稿、文件版本与保存请求。 |
| pyGAS 框架 | 使用相同目录核对显式建图、手工连线、模式切换、旧证据失效和当前版本写入。 |
| pyGAS 重排 | 核对 CV 顺序变更、来源与维度、参数列表和失效证据。 |
| 普通 SSH 回退 | 不支持托管连接的受控客户端返回明确错误。从原生按钮打开普通终端，再选同一配置仍只有一个 PTY。当前已保存会话显式接收终端后，人工写入被拒绝；点击取回后在原进程再次收到回显。旧连接记录、错会话和已撤销的使用权分别受契约检查。 |

pyGAS 的静态上游对照中，9 份文件经换行规范化后有 6 份与已有适配摘要相符。另外 3 份为 `base/colvar.py`、`base/neighbor.py`、`base/opes.py`。回归目录使用独立来源标识和合成摘要；生产适配继续核对真实来源。此次验证的是编辑器收到有效目录或错误回执后的行为。

**前一轮本地验收（修复前）未通过。** 原生主套件的 425 项中有 395 项通过，30 项复测仍失败。工程测试全部已执行项通过。独立专项、SSH 与具体科学软件分别计数。

## 前一轮本地验收方法

三名 GPT-6.2 Sol 测试者均使用 max 推理，分别负责原生前端、Agent 对话与计算派发、隔离 SSH。主审准备样例应答并核对服务端请求、客户端回执、独立断言和界面证据。测试者获得公开请求格式和客户端，未提供应答实现。测试人与主审共享检出目录，本轮隔离是按工作分工、会话和通道实现的。

前端与 Agent 使用实际组件、原生 Electron、生产预加载和主进程入口。独立样例校验资源、项目、会话、输入文件、额度及请求标识，并保留队列状态。只有匹配的输入才取得指定的示例结果。库内既有的组件回归使用各自的界面夹具。示例作业号、产物和科学指标均为合成数据。原始回执位于忽略目录 `.studio/validation/0.2.16/`，真实桌面对话另在 `validation/local/chat-turn-desktop-GlxxRK/`。

## 前一轮结果

| 检查 | 状态 | 证据与范围 |
| --- | --- | --- |
| 前端、Agent、桌面、协议与集成 Node 测试 | passed | 五套统一发现 3,914 项，3,907 通过、0 失败、7 跳过。最终修正后重复同组，计数相同。见 `evidence/node-postfix.log`。 |
| 全量原生 Electron 交互 | failed | 首轮不设筛选，425 项中 371 通过、54 失败。将全部 54 项精确分为三组，每组 18 项，随后对最终修正定点复测。逐项取最新回执为 395 通过、30 失败。见 `evidence/native-final.json`。 |
| 独立前端专项 | failed / blocked | 19 套中 11 套通过、4 套失败、4 套阻塞。见 `testers/interaction/frontend-specialized/final-status.json`。 |
| 桌面独立入口 | passed | 会话 6/6，工具工作流 6/6，Windows 长路径工具包 7/7，计算资源面板 5/5，资源控制台 4/4，流程图 12/12。另完成设置向导与 SSH 发布工具栏的原生回归。 |
| 普通 SSH 终端回退 | failed | 受控本地客户端触发一次打开请求。连接清单仍可读取，12.23 秒内桌面没有取得已有终端或显示普通 SSH 回退按钮，未产生终端会话。见 `.studio/s6/receipt.json`。 |
| 工程检查与构建 | passed | TypeScript、生产前端构建、工具契约、内置指导源码、文档链接和前端样式检查。工具包、流程与样例的最终所属契约复测为 48/48。 |
| Agent 黑盒对话与恢复 | passed | 21 项断言。覆盖四个会话与来源组合、选择卡应答、重开、原消息重放、未知问题及跨域拒绝。 |
| 普通聊天派发独立作业 | passed | 11 项断言。非法参数保留原队列与历史，合法提交只增加一个作业，重开重放仍只有一次提交。 |
| 原生证据展开 | passed | 8 次 Electron 交互分别比对请求、回执、DOM 和截图。退出码 0、观测值 2 和最低要求 4 同时可见。缺失文件显示不可用，跨域请求显示错误。各次动作记录 1 个请求。 |
| 真实桌面与 DSH 回环模型 | passed | 5 个匹配的模型请求。带图输入、引导、后台排队、打断、继续、仅粘贴附件及重开历史均有回执。错误输入返回 HTTP 422，不推进回合。3×2 图像通过尺寸、像素与文件摘要核对。 |
| WSL OpenSSH 命令通道 | passed | 临时密钥、固定主机公钥与本机回环。52 次调用，28 次返回预期样例，24 次按预期拒绝。四个来源的最终提交数为 1、0、0、0。监听、凭据和临时目录已清理。 |
| 桌面原生与 WSL 双连接、三路 PTY | blocked | Windows 客户端完成公钥认证，WSL 1 的 sshd 在建立 PTY 时报告 `openpty returns device for which ttyname fails`，桌面返回 `ssh_master_unavailable`。未取得三路交互终端成功回执。 |
| 科学软件、生产 SSH、商业模型、生产调度 | not_run | 按本轮约定以本地样例应答验证交互；无科学结果或生产作业验收。 |

## 首轮失败与修复

- 前端和 Agent 的首轮 1,836 项中有 196 项失败。组件测试加载器漏载两个依赖，英文文本缺六项。修复后同组 1,833 项通过、0 失败、3 跳过。
- 桌面、协议与集成首轮 2,076 项中有 69 项失败。复测使用本机实际 Python 与锁文件所列 esbuild，修正了符号链接路径、作用域依赖、JSON-RPC 回执、路由注入以及旧断言。统一复测结果见上表。
- 修复短窗口中成功提示遮住聊天排队按钮的问题。在原生窗口重新走完带附件的排队、打断与恢复流程。
- Windows 上的相对工具包链接按可移植路径登记和复核。缺少必填派发参数时，模型可看到具体字段路径。流程证据读取通过共享的只读索引核对所有者。

- Windows 下超过 260 字符的快照在短临时路径复核内容。277 字符路径上保留了两个不可变版本，重复迁移后复读通过。
- 设置页的固定底栏曾挡住“使用推荐值”。改为随内容滚动后，1024 像素宽的真实窗口可以点击、预览并取消修改。
- SSH 工具栏能以独立状态条显示作业服务，读取恢复后移除对应终端错误。桌面复测覆盖窄窗、实际字符行数和键盘操作。

## 前一轮失败与阻塞的范围

| 原生主套件涉及的操作 | 失败数 | 复测观察 |
| --- | ---: | --- |
| 部署目标与项目 | 7 | 绑定信息、重连、创建本地或集群项目、受限项目、迟到的创建回执与编辑队列仍在等待期望控件。 |
| 工作流草稿与参数保存 | 6 | 离线编辑、未知保存结果、消费阶段、私有草稿核对与重新挂载后的保存反馈仍有失败。 |
| 会话与项目导航 | 9 | 深浅主题的历史锚点、菜单焦点、历史分页、新会话清理、历史记录入口、项目菜单与追加工作流仍有失败。 |
| 其他交互 | 8 | 中英文资源工具 JSON 错误、窄窗焦点、SSH 向导、紧凑字段、就绪状态、断开状态和结构构建器。 |

这些数字是失败用例数。用例中的定位超时或文本差异，需要结合界面和规格逐一归因。按用例名保留了最后一次断言、错误和原始回执位置。

独立专项的四项失败为紧凑工具行（4/8 通过）、终端布局（0/1）、会话侧栏（9/12）和自定义 CV 控制器（22/26）。故障恢复的组件重试及缺失流程返回工作台均通过，合成环境的标题栏关闭动作未能结束窗口，因此整套记为 `blocked`。其余三个阻塞是 pyGAS 组合器、框架和重排专项缺少原用例所需的静态目录。主审另提供仓库内的合成目录复试，框架和重排失败，组合器在时限内未产出完整回执。科学引擎未运行。

WSL SSH 回环的原始缺参示例返回了通用错误，补充的所属契约验证了修复后的字段路径。回环样例能验证错域拒绝和重复提交计数。相同意图键使用不同参数时，固定样例先拒绝了请求，这一轮未独立证明真实服务的幂等冲突分支。
