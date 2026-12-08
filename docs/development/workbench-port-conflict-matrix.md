# 工作台移植：旧整树合并的逐文件冲突矩阵

本表的 81 条路径来自一次对 `d533d566`（0.3.6 主线、自治快照与 PR19 的集成基线）和 `da1a6b37`（旧工作台重设计）的 `merge-tree` 冲突探测，按原名单次序编号。它记录整树合并会触及的路径，**不是**本次移植手工解决了 81 个冲突的声明。实际采用选择性移植；仅把 `eb365da8..da1a6b37` 当作旧设计的纯来源差异。集成审阅固定在 `8e70ce11`，不把后续提交、未提交工作或运行结果当作这一树的证据。另一次只读观察确认后续提交 `2c18b694` 已更新两项 FSM 生成件（08、30）；下表保留它们在审阅点的原状态。

- **修改**：`git diff --name-status d533d566 8e70ce11 -- <路径>` 有修改；括号内是该路径的集成提交，不表示照搬其所有来源 hunk。**未改**：同一命令没有差异，保留基线文件；这不保证其他文件改动后该路径的用例仍通过。**同源**：另以 `git diff --quiet 8e70ce11 da1a6b37 -- <路径>` 确认路径与旧来源内容完全相同。
- 复查两侧可用 `git diff eb365da8 da1a6b37 -- <路径>` 与 `git diff d533d566 8e70ce11 -- <路径>`；逐文件提交用 `git log --oneline d533d566..8e70ce11 -- <路径>`。生成件和测试分别标出，不以它们的存在替代生产行为或执行证据。

**交付版请同时看文末[补记](#交付时补记)**，尤其是已恢复的工具原生输入入口（44）、已重建的指南/画布（08、30）和已迁移的 SSH 测试（67、76）。[PR 全表、实际合并冲突与规范选型](workbench-port-review.md)在主审阅单。

## 用户文档、Agent 指导与会话工具（01–14）

| # | 路径 | `8e70ce11` 选择与审阅依据 |
|---:|---|---|
| 01 | [CHANGELOG.md](../../CHANGELOG.md) | 修改（`d19e5df1`）：重新归纳当期工作台、流程、对话、连接入口变化，保留基线发布历史；不取旧未发布段落作为当前发布记录。 |
| 02 | [README.md](../../README.md) | 修改（`d19e5df1`、`9c4992b9`）：改第三方工具的新导航，同时保留并对齐 PR19 的 SSH 草稿恢复说明。 |
| 03 | [workbench.md](../../agent/builtin-skills/studio-main-agent/references/workbench.md) | 修改（`d19e5df1`）：将旧独立工具页与规划入口说明换为工作区、流程草稿和现行导航描述。 |
| 04 | [工具发现 SKILL.md](../../agent/builtin-skills/studio-tool-discovery/SKILL.md) | 修改（`d19e5df1`）：改成核对实际目标及已登记环境，不把旧本地 WSL 创建入口当作安装前提。 |
| 05 | [工具接入 SKILL.md](../../agent/builtin-skills/studio-tool-onboarding/SKILL.md) | 修改（`d19e5df1`）：按真实程序、固定源码和最小验证案例编写接入说明；未恢复旧导航。 |
| 06 | [路线图 SKILL.md](../../agent/builtin-skills/studio-workflow-roadmap/SKILL.md) | 修改（`d19e5df1`）：补充表单模块与调用 ID 对应、使用选中版本建议；仍用原路线图/参数契约。 |
| 07 | [Agent 运行指导](../../agent/context/AGENTS.md) | 修改（`e6f6446d`）：在自治和安全规则上补普通对话打开或生成计算草稿的语义，不把生成草稿解释为执行授权。 |
| 08 | [user-interface-guide.json](../../agent/context/user-interface-guide.json) | 未改：该树仍为 `d533d566` 的生成件；新版生成规则见 55。不能据此称指南已随本次 UI 再生成。 |
| 09 | [codex.mjs](../../agent/providers/codex.mjs) | 修改（`e6f6446d`）：将首份流程草稿工具并入现有 provider 路由；保留新基线的隔离与自治接线。 |
| 10 | [dsh-policy.mjs](../../agent/providers/dsh-policy.mjs) | 修改（`e6f6446d`）：普通对话下接入首份流程草稿工具，沿用基线的权限分类和子代理限制，不整体重放来源的 allowlist。 |
| 11 | [requests.mjs](../../agent/sessions/requests.mjs) | 修改（`e6f6446d`）：给会话请求加草稿创建上下文，基于基线的请求构建叠加，不复用旧整文件。 |
| 12 | [wake-delivery.mjs](../../agent/sessions/wake-delivery.mjs) | 修改（`e6f6446d`）：调整会话绑定后的唤醒归属判定，仍经调度归属和原作业路径，不照搬旧会话谓词。 |
| 13 | [managed-compute-tools.mjs](../../agent/tools/managed-compute-tools.mjs) | 未改：来源对 `runScope` 的重写未落在此文件；保留基线工具路由。原作业行为另看 16、27，不能从此行推断所有来源场景已覆盖。 |
| 14 | [terminal-mcp.mjs](../../agent/tools/terminal-mcp.mjs) | 修改（`e6f6446d`）：在现有子代理、终端和工具作用域上接入草稿工具，不用旧终端 MCP 实现替换。 |

## 计算服务、工作区、桌面边界与开发者资料（15–34）

| # | 路径 | `8e70ce11` 选择与审阅依据 |
|---:|---|---|
| 15 | [managed-compute-console.mjs](../../backend/main/compute/managed-compute-console.mjs) | 修改（`269ac1e5`）：桌面不再探测或呈现新建本地计算入口；保留已有运行与 SSH 观测的独立路径。 |
| 16 | [managed-compute-resources.mjs](../../backend/main/compute/managed-compute-resources.mjs) | 修改（`269ac1e5`）：加退役本地目标判断，不将本地意图改投 SSH；在 PR19 的项目缺失预检和自治原作业路径上增量调整。 |
| 17 | [worker-restore.mjs](../../backend/main/compute/worker-restore.mjs) | 修改（`269ac1e5`）：旧本地来源保留为历史，不探测或替换；SSH 恢复按原已核对连接身份继续，不移走原记录。 |
| 18 | [review-authority.mjs](../../backend/main/workspace/review-authority.mjs) | 修改（`4cda140d`）：审阅指纹适配参数展示元数据，展示变动不冒充科学输入变化；以基线审阅权限为底。 |
| 19 | [routes.mjs](../../backend/main/workspace/routes.mjs) | 修改（`4cda140d`）：新增 `task.toolDisplay`；保留 PR19 的项目状态/恢复路由和自治预设参数，不取来源整文件。 |
| 20 | [task-authoring.mjs](../../backend/main/workspace/task-authoring.mjs) | 未改：不采纳来源另写的旧草稿关联拒绝文案和路径；保留基线任务创作/worker 绑定。桌面是否提供入口不由此文件单独决定。 |
| 21 | [task-consumer-stage.mjs](../../backend/main/workspace/task-consumer-stage.mjs) | 未改：来源的消费阶段字段重写未移植到此文件；保留基线后端核对。不能据此判定来源所有新字段情形已覆盖。 |
| 22 | [task-input-preview.mjs](../../backend/main/workspace/task-input-preview.mjs) | 未改：保留基线预览校验；来源另加的 worker 断言/预览版本改写未落入此路径，不将其记作已移植。 |
| 23 | [ipc.ts](../../contracts/dto/ipc.ts) | 修改（`9c4992b9`、`4cda140d`、`e6f6446d`）：分别补 SSH 恢复类型、工具参数展示和会话规划请求，保留已有 IPC 契约。 |
| 24 | [custom-fsm-catalog.mjs](../../contracts/frontend/custom-fsm-catalog.mjs) | 修改（`daac05ef`）：移除旧独立工具、历史页等不再存在的导航枚举，使用新工作台目标。 |
| 25 | [operation-edges.json](../../contracts/frontend/operation-edges.json) | 修改（`daac05ef`）：重接现行按钮与操作边，更新集群入口；保留恢复草稿的诊断操作 ID，不沿用旧拓扑。 |
| 26 | [desktop/main.mjs](../../desktop/main.mjs) | 修改（`4cda140d`、`e6f6446d`、`269ac1e5`）：接入参数展示、会话草稿和 SSH 档案入口，在宿主边界退役新本地计算；保留 PR19 恢复和自治的可信宿主接线。 |
| 27 | [managed-workbench.mjs](../../desktop/platform/managed-workbench.mjs) | 修改（`269ac1e5`）：撤下本地计算附接入口；仍以集成基线的会话、来源和作业证据管理原作业，不用来源整套授权替代。 |
| 28 | [preload.cjs](../../desktop/preload.cjs) | 修改（`4cda140d`、`e6f6446d`、`269ac1e5`）：随 main 端调整显式方法集合；草稿、参数、恢复及自治预设仍通过受限桥接。 |
| 29 | [开发者 README.md](../../developer/README.md) | 修改（`d19e5df1`）：示例进入「工作区 → 算力与管理」，按已登记的目标和环境确认配置，不把旧入口当先决条件。 |
| 30 | [frontend-state-machine.html](../../developer/frontend-state-machine.html) | 未改：该树仍保留 `d533d566` 的生成画布；FSM 源修订已入树，画布再生成及同步要在后续树另行核实。 |
| 31 | [studio-tool-integration.zip](../../developer/skills/studio-tool-integration.zip) | 修改（二进制；`4cda140d`、`36de0686`）：按当前打包器重建作者包，未复制来源二进制；内容依据 32–33 的作者文档。 |
| 32 | [工具集成 SKILL.md](../../developer/skills/studio-tool-integration/SKILL.md) | 修改（`4cda140d`）：采用显式 `display` 元数据区分一级和二级，保留真实默认值来源及必填科学选择。 |
| 33 | [registration.md](../../developer/skills/studio-tool-integration/references/registration.md) | 修改（`4cda140d`）：规定调用 ID、字段键、冻结版本及作者展示覆盖，旧任务仍走兼容字段选择。 |
| 34 | [软件规范](../software-specification.md) | 未改：不采纳旧来源的条款改写；该树的[开发规范](README.md)（不在冲突名单）也与基线一致。 |

## 渲染器与回归入口（35–47）

| # | 路径 | `8e70ce11` 选择与审阅依据 |
|---:|---|---|
| 35 | [App.tsx](../../frontend/app/App.tsx) | 修改（`b636777e`）：接入工作区目录、会话导航、终端底座和 SSH 入口，同时接回 PR19 草稿项目来源、自治诊断与原作业读取。移除无上下文的全局计算创建入口。 |
| 36 | [useWorkspaceLayout.ts](../../frontend/app/useWorkspaceLayout.ts) | 修改（`b636777e`）：尺寸设置纳入边界与终端面板布局，不沿用旧底栏共享的状态。 |
| 37 | [ComputeConnectionChooser.tsx](../../frontend/features/compute/ComputeConnectionChooser.tsx) | 修改（`269ac1e5`）：入口只新建或选择 SSH；明确选中的 WSL OpenSSH 仍可作为 SSH 客户端，不视为本地计算。 |
| 38 | [ComputeResourceConsole.tsx](../../frontend/features/compute/ComputeResourceConsole.tsx) | 修改（`269ac1e5`）：撤下本地作业服务操作而保留 SSH 服务和已有终端观察；以集成基线资源控制台分工适配。 |
| 39 | [Agent.tsx](../../frontend/features/conversations/Agent.tsx) | 修改（`e6f6446d`）：规划草稿与普通聊天切换按会话归属，流式内容维持阅读位置；保留基线审批/诊断等接线。 |
| 40 | [Composer.tsx](../../frontend/features/conversations/Composer.tsx) | 修改（`e6f6446d`）：将规划开关适配「生成计算流程」，不把它变成提交执行；去掉旧计算文件位置快捷入口。 |
| 41 | [SettingsPage.tsx](../../frontend/features/settings/SettingsPage.tsx) | 修改（`b636777e`）：设置承接通用搜索与命令，不呈现旧本地作业端口编辑；在已有设置入口上接入。 |
| 42 | [AgentTaskPage.tsx](../../frontend/features/workflows/AgentTaskPage.tsx) | 修改（`4cda140d`、`d71b8d82`）：作者声明的一级/二级模块、聚焦与保存状态替代旧摘要；保留 PR19 项目恢复接线而不照搬来源整页。 |
| 43 | [DeploymentPanel.tsx](../../frontend/features/workflows/DeploymentPanel.tsx) | 修改（`fbdd0dbb`）：历史本地草稿和部署留下可读回执，同时挡住编辑/重新执行，不访问已退役 worker。 |
| 44 | [Workflows.tsx](../../frontend/features/workflows/Workflows.tsx) | 修改且同源（`b636777e`）：该树的工具页不含 `onPrepare`/`canPrepare`。维护者后续拟恢复 #5 的工具特定高级原生输入动作；这里不把它算作已合入，也不与无上下文的全局「新建计算」混为一谈。 |
| 45 | [frontend-original-worker-update-cases.mjs](../../scripts/frontend-original-worker-update-cases.mjs) | 修改（`084f6d0a`）：替换旧本地升级入口的交互夹具，验证场景按历史本地和原 SSH 来源区分；本表不声明脚本已跑。 |
| 46 | [frontend-regression.mjs](../../scripts/frontend-regression.mjs) | 修改（`084f6d0a`）：注册工作区流程定向用例，适配现行渲染加载入口，保留集成基线自己的回归框架。 |
| 47 | [frontend-workflow-experience-cases.mjs](../../scripts/frontend-workflow-experience-cases.mjs) | 修改（`4cda140d`、`2ea42a72`）：以模块卡直改和二级定位用例替代旧摘要的定位，清理已撤下的入口断言。 |

## FSM 源模型与其他浏览器脚本（48–57）

| # | 路径 | `8e70ce11` 选择与审阅依据 |
|---:|---|---|
| 48 | [custom-fsm-route-cases.mjs](../../scripts/fsm/custom-fsm-route-cases.mjs) | 修改（`daac05ef`）：自定义连线的目标按工作区工具目录而非旧独立工具页验证。 |
| 49 | [fault-ops-chooser.mjs](../../scripts/fsm/fault-ops-chooser.mjs) | 修改（`daac05ef`）：删旧本地 WSL 连接计划夹具，保留 SSH 选择器适用的故障路径。 |
| 50 | [revise-original-worker-update.mjs](../../scripts/fsm/revise-original-worker-update.mjs) | 修改（`daac05ef`）：原作业服务/历史本地的源锚点移到流程页，不以已退役本地引导作为入口。 |
| 51 | [revise-resources.mjs](../../scripts/fsm/revise-resources.mjs) | 修改（`daac05ef`）：用 `pruneRetiredLocalCompute` 剪掉退役本地资源操作，重接现行 SSH 节点及诊断。 |
| 52 | [revise-shell.mjs](../../scripts/fsm/revise-shell.mjs) | 修改（`daac05ef`）：重建工作区与设置导航的边和源锚点，非复制旧整图；旧入口按新壳层落点收敛。 |
| 53 | [revise-task.mjs](../../scripts/fsm/revise-task.mjs) | 修改（`daac05ef`）：补模块、路线图和会话相关的现行状态；不删除基线 PR19 草稿恢复操作。 |
| 54 | [shell-cases.mjs](../../scripts/fsm/shell-cases.mjs) | 修改（`daac05ef`）：适配新导航与工作区路径，引入不派发执行的检查，替换旧命令入口定位。 |
| 55 | [user-interface-guide.mjs](../../scripts/fsm/user-interface-guide.mjs) | 修改（`daac05ef`）：入口词和别名指向工作区，不再引用旧独立工具页；生成后的指南文件在此树仍未更新（08）。 |
| 56 | [run-detail-log-regression.mjs](../../scripts/run-detail-log-regression.mjs) | 未改：保留基线日志回归；未带入来源测试渲染加载器变化，此路径的运行兼容性不由 Git 差异证明。 |
| 57 | [workspace-shell-regression.mjs](../../scripts/workspace-shell-regression.mjs) | 未改：保留基线独立壳层脚本，来源的夹具与过滤改法未移植；新工作区浏览器用例另从 46 注册。 |

## 测试与夹具（58–81）

| # | 路径 | `8e70ce11` 选择与审阅依据 |
|---:|---|---|
| 58 | [managed-compute-console.test.mjs](../../tests/backend/managed-compute-console.test.mjs) | 修改（`269ac1e5`）：区分桌面不提供旧 WSL 操作与仍观察原 SSH、已有通道；按新开关构造夹具。 |
| 59 | [app-conversation-navigation.test.mjs](../../tests/frontend/app-conversation-navigation.test.mjs) | 修改（`b636777e`）：覆盖侧栏新会话等 main 确认、拒绝旧 Agent 所属上下文迟到回调。 |
| 60 | [app-shell-and-navigation.test.mjs](../../tests/frontend/app-shell-and-navigation.test.mjs) | 修改（`b636777e`）：更换旧普通聊天 WSL 引导的夹具与入口断言，改以现行壳层和记录导航为准。 |
| 61 | [app-three-pane-startup.test.mjs](../../tests/frontend/app-three-pane-startup.test.mjs) | 修改（`b636777e`）：验证默认不挂终端，改用新底栏的单一切换控件；不把旧队列展开当作终端启动。 |
| 62 | [compute-connection-chooser.test.mjs](../../tests/frontend/compute-connection-chooser.test.mjs) | 修改（`269ac1e5`）：WSL 清单故障用例限定在明确选择 WSL OpenSSH 客户端，保持手工输入；不再覆盖旧本地计算入口。 |
| 63 | [compute-connection-guide.test.mjs](../../tests/frontend/compute-connection-guide.test.mjs) | 修改（`8e70ce11`）：核对 main 注册和 preload 方法集合，覆盖退役入口、仍可用的 SSH 与类型化观测，而非恢复旧 WSL 引导用例。 |
| 64 | [key-parameter-summary.test.mjs](../../tests/frontend/key-parameter-summary.test.mjs) | 修改（`4cda140d`）：将旧关键参数卡断言换成模块卡，核对长列表摘要和原字段定位。 |
| 65 | [setup-guide.test.mjs](../../tests/frontend/setup-guide.test.mjs) | 修改（`b636777e`）：入门只提供 SSH 或稍后；选稍后不派发连接，SSH 仍经现有终端认证。 |
| 66 | [shared-terminal-panel.test.mjs](../../tests/frontend/shared-terminal-panel.test.mjs) | 修改（`8f454929`）：夹具适配底部终端及原会话面板，检查标签而不是通过新建连接替代既有通道。 |
| 67 | [ssh-independent-channels.test.mjs](../../tests/frontend/ssh-independent-channels.test.mjs) | 未改：来源拟加原登录标签、连接与 shell 组合标识的场景未落入此文件；保留基线通道测试。 |
| 68 | [unified-compute-entry.test.mjs](../../tests/frontend/unified-compute-entry.test.mjs) | 未改：来源对窄屏/SSH 首页统一入口的改写未移植于该文件；保留基线，未确认该独立套件对新入口的适配性。 |
| 69 | [workflow-control-affordances.test.mjs](../../tests/frontend/workflow-control-affordances.test.mjs) | 未改：不把来源参数标签与定位断言记入此文件，已合入的模块相关证据参见 47、64；此文件未判定运行兼容性。 |
| 70 | [app-worker-hooks.mjs](../../tests/helpers/app-worker-hooks.mjs) | 修改（`b636777e`）：组件夹具接新壳层和快捷键，不替换生产 worker，也不把旧引导完成流程当作入口。 |
| 71 | [deployment-diagnostic-hooks.mjs](../../tests/helpers/deployment-diagnostic-hooks.mjs) | 修改（`fbdd0dbb`）：夹具可加载历史计算来源提示；使用现有测试编译器，不复制旧夹具加载实现。 |
| 72 | [frontend-source-paths.mjs](../../tests/helpers/frontend-source-paths.mjs) | 未改：来源移除 WSL 引导组件映射的 hunk 未应用；保留基线路径表不等同保留生产入口。 |
| 73 | [settings-page-hooks.mjs](../../tests/helpers/settings-page-hooks.mjs) | 修改（`b636777e`）：设置测试沿现有 loader 增补当前依赖，不照搬旧壳层的模块路径。 |
| 74 | [ssh-ui-hooks.mjs](../../tests/helpers/ssh-ui-hooks.mjs) | 修改（`b636777e`）：允许显式给 SSH 组件夹具传模块映射，保留现有调用注入。 |
| 75 | [workflow-experience-components.mjs](../../tests/helpers/workflow-experience-components.mjs) | 未改：来源对参数展示和字段标签 loader 的扩展未落入该公共夹具；不能据此声称旧 fixture 都跟随 UI。 |
| 76 | [agent-compute-recovery.test.mjs](../../tests/integration/agent-compute-recovery.test.mjs) | 未改：保留基线原服务与凭据恢复测试；未采纳来源夹具的重写，不声称这些用例已重新验证。 |
| 77 | [compute-connection-entry.test.mjs](../../tests/integration/compute-connection-entry.test.mjs) | 未改：沿用基线入口/注册断言；来源 AST 辅助重写未移植，此独立套件未判定。 |
| 78 | [task-planning-current-mode.test.mjs](../../tests/integration/task-planning-current-mode.test.mjs) | 修改（`e6f6446d`）：核对会话当前规划模式提示和语义；不把来源更广的启动索引场景视为该文件已照搬。 |
| 79 | [worker-global-restore.test.mjs](../../tests/integration/worker-global-restore.test.mjs) | 修改（`269ac1e5`）：无归属的桌面恢复限定原已核对的 SSH；不再把 WSL 探测成功当作桌面可连接判据。 |
| 80 | [worker-restore.test.mjs](../../tests/integration/worker-restore.test.mjs) | 修改（`269ac1e5`）：明确历史本地数据不探测、不附接，并保留原 SSH 来源恢复相关断言。 |
| 81 | [workspace-task-routes.test.mjs](../../tests/integration/workspace-task-routes.test.mjs) | 修改（`4cda140d`、`269ac1e5`）：加参数展示路由/历史本地只读用例；保留 PR19 当前 SSH 恢复主场景和原作业来源约束，不用旧集成用例覆盖。 |

## 交付时补记

以下复核固定在最终功能与测试提交 `ba595e2a`，后续交付提交仅补文档。就这 **81 条**而言，相对 `d533d566` 有 **73 条已修改，8 条保留基线**；相对表头的中间审阅点，只有下表 **23 条**又变化。其他路径继续适用原行的源码取舍，不意味着使用了旧测试结论。比较命令：`git diff 8e70ce11 ba595e2a -- <路径>`。

| 原表编号 | 较中间快照的最终处置 |
|---|---|
| 01、02、03 | 补统一导航、SSH 与旧记录的用语，注明特定工具的输入表单须单独确认。老版本的说明仍标注为历史，不将其挪用为本版证据。 |
| 08、25、30、52、53 | 指南、画布和可诊断操作都已重建。`compute.bind-draft` 仅指可核验且明确操作的旧草稿关联；`run.create-native-draft` 仅在特定引擎表单上可用。工具目录、训练、草稿的锚点按最终源码生成，不恢复全局建任务。 |
| 35、42、44 | 在壳层和工具详情恢复 HotHam 五项、已接入引擎的高级输入，以及训练页的原生操作；PR19 的项目恢复仍保留。历史本地来源在流程页明确说明，不能向当前 SSH 打开“恢复”，混入在线资源也不算可用 worker。 |
| 45、46、47 | 把旧 WSL 启动成功预期换为历史只读，保留 SSH 原来源审批和核验；工具入口测试从“目录可见”改为实际点开五项、编辑、确认、拒绝失效确认并核对 IPC。 |
| 57、66、67、68、69、70、74 | 工作区独立回归改走真实目录和当前导航，测试载入原有 SSH 通道、键控标签、原登录、已退役本地项、双语模块缺项定位和设置；用真实审批回执，不为夹具恢复产品旧入口。原表 56 的脚本本身不动，通过公共加载器复验。 |
| 76、77 | 恢复/维修测试核对原 SSH 标识、忙碌与延迟回执、选定连接；桌面入口不再用 WSL 模型代替。 |

8 条基线未改路径是 **13、20、21、22、34、56、72、75**。其中 75 的公共组件加载器不需要替换；阶段草稿的[专用测试数据](../../tests/fixtures/frontend-workflow-experience.mjs)改为带可核验的合成 SSH 来源，保留无来源和 PR19 可恢复项目的反例。本次验证的结果、已知限制以及未运行项见[本地验证记录](../releases/aimatterlab-0.3.7.md#本地工作台与自治整合验证)。
