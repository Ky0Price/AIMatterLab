# AIMatterLab 本地测试库

本目录测试 AIMatterLab 自身的组件、接口、权限和持久化行为。相邻科学引擎、工具包内的测试及其通过标准由各工具维护，不在本库的整理范围内，也不会被以下默认入口执行。

验证科学路线时选用已明确登记的引擎环境和版本，保持相邻引擎仓库的源码和当前分支原样。仅在用户明确要求全面验收时运行全量软件或科学矩阵。

## 按改动选择入口

| 层次 | 入口 | 证明什么 |
| --- | --- | --- |
| 全部 Node 工程检查 | `node scripts/test-node.mjs` | 发现并执行 `tests/` 下全部 `.test.mjs`；不按版本或历史批次过滤 |
| 行为选集 | `node scripts/test-node.mjs --area=chat-draft,workflow-parameters` | 按行为选择现有文件，可跨组件、主进程和集成层；不是该行为的全部验收 |
| 按目录选择 | `node scripts/test-node.mjs --suite=frontend,contracts` | 按测试目录选择，不重复运行同一文件 |
| 精确回归文件 | `node scripts/test-node.mjs --file=tests/frontend/agent-send-lifecycle.test.mjs` | 仅运行指定的本库测试，可重复指定文件 |
| 查看选择结果 | `node scripts/test-node.mjs --list-areas`；`node scripts/test-node.mjs --area=roadmap --suite=frontend --list` | 前者只列领域名，后者只列交集中的文件；未知领域、外部文件、空文件选择均报错 |
| 精确用例名 | `node scripts/test-node.mjs --file=tests/integration/task-tool-display.test.mjs --test-name-pattern='^registered external display is read from the exact frozen function, overrides task hints and never inserts fields or defaults$' --strict-name-pattern` | Node 24+，进程隔离；实际没有用例匹配会失败。显式跳过的匹配项仍计为匹配，不是通过 |
| Worker 生命周期 | `node scripts/test-worker.mjs --pattern=test_launch_protocol.py` | 在明确的 Linux/WSL 环境执行 AIMatterLab worker 测试；不切换引擎环境 |
| Worker 目录与预检查 | `node scripts/test-worker.mjs --list`；`node scripts/test-worker.mjs --preflight-only` | 分别查看本库文件、核对当前进程能否使用所选平台／WSL 发行版；预检查不运行测试 |
| 全部 Worker 检查 | `node scripts/test-worker.mjs` | AIMatterLab worker 的完整工程测试；不等于科学引擎验收 |
| 浏览器渲染回归 | `node scripts/frontend-regression.mjs` | 默认 Edge，使用真实组件、布局和输入事件，所有业务 IPC 为隔离替身 |
| 桌面新手引导 | 构建后运行 `node scripts/setup-guide-native.mjs` | Windows Electron 实测首次配置、重启续接、升级、主题及字号、教程与工作页往返。使用独立配置，截图和结果在 `.studio/setup-guide-native/` |
| 会话侧栏定向交互 | `node scripts/conversation-sidebar-regression.mjs` | 当前 App、悬浮菜单、项目层级和键盘／主题／边缘布局；隔离模拟 IPC。设置 `STUDIO_SIDEBAR_ELECTRON=1` 使用实际 Electron 自动输入；证据写入 `.studio/conversation-sidebar-20261112/` |
| 流程图检查点与续接 | 构建前端后运行 `node scripts/native-workflow-roadmap-check.mjs --checkpoint=after`；有基线时追加 `--baseline=before-<id>` | 在独立 Electron 窗口检查同一产物身份、点击与键盘详情、初始输入引用、线长与外侧回线。用 `--checkpoint=before` 先在旧布局上记录同一份合成流程；两个窗口尺寸分别保存适应视图及固定缩放截图，不运行计算。 |
| 内置指导源码核对 | `node scripts/check-bundled-guidance.mjs --source` | 比对当前源码中的指导、工具契约和产品入口；不代替已提取发布包的实际回执 |
| 已暂存运行时校验 | `node scripts/package-runtime.mjs --validate` | 只读核对已存在构建资源、依赖、平台文件与版本；不安装、不打包 |

`--suite` 的目录为 `agent`、`backend`、`contracts`、`desktop`、`diagnostics`、`frontend`、`integration`。文件按受测责任归属；多层契约保留在 integration。同类选择取并集，`--area`、`--suite`、`--file` 之间取交集，同一文件只交给 Node 一次。精确选子例时，名称包含父组（用空格分隔，如 `^组名 用例名$`）；不加 `--strict-name-pattern`，原生筛选可能在零用例时成功退出。Worker 的 `--pattern` 也会拒绝零文件或零用例。文件数、匹配数和实际通过数分别看报告。

## 行为 → 代码 → 本库选集 → 跨层补充

选集定义以 [`scripts/regression-areas.mjs`](../scripts/regression-areas.mjs) 为准。下表的路径从仓库根目录起；选集中的文件是相关工程检查，不代替同行的跨层证据。

| 行为与边界 | 主要代码入口 | 本库选集 | 跨层补充与限制 |
| --- | --- | --- | --- |
| **普通聊天与草稿 owner。** 新对话默认关闭规划；只讨论或明确不保存时不建任务。已有流程时明确要求另开分支走 `task.create`；原话题请求建图或已形成可审阅计划时，用本轮可用的 `save_calculation_workflow` 首存，随后用 `present_task` 更新同一任务。原会话、草稿、工程项目及授权不随切页转移；保存本身不提交，也不授予后续执行权限。 | `frontend/features/conversations/Agent.tsx`、`agent/sessions/requests.mjs`、`backend/main/workspace/workflow-draft-tool.mjs`、`backend/main/workspace/routes.mjs` | `node scripts/test-node.mjs --area=chat-draft` | 浏览器验证明确分支、自然续改、规划状态和恢复；还须从原会话核对同一任务回执及无执行请求。合成 IPC 不证明真实提供方会选对工具。 |
| **会话导航与原来源历史。** 区分旧工具组和 `schema_version=2` 整图；按原会话、原服务、冻结快照和步骤精确定位。前台未连接不等于原来源不可读；不能核实或租约已撤回时不泄漏迟到回执，不换源或派发。 | `backend/main/workspace/tool-workflows.mjs`、`backend/main/workspace/roadmap-execution.mjs`、`frontend/features/workflows/useToolWorkflowNavigation.ts`、`frontend/features/workflows/RoadmapExecutionPanel.tsx` | `node scripts/test-node.mjs --area=conversation-history,tool-workflow-history` | 临时索引与合成服务覆盖同名跑号／节点、手动与受委托回执、撤权；Edge 核对焦点和可见内容。不代替实际原服务读回。 |
| **已绑定参数与原生投影。** 按包 ID、不可变版本及函数 ID 取 `display`；精确来源之外不猜值、不修改科学默认值，区分显式零、已知缺省和无法确认。 | `backend/main/workspace/task-tool-display.mjs`、`backend/main/workspace/task-native-parameters.mjs`、`contracts/workflows/scientific-parameter-view.mjs` | `node scripts/test-node.mjs --area=workflow-parameters` | [参数规范](../docs/development/workflow-io-roadmap.md#调用参数的分级分组与编辑)：分开核对 NEP `model/train` 与 MD `stat/simul/module` 的单位、阶段、文件／原生行及冲突。Worker 定向：`node scripts/test-worker.mjs --pattern=test_md_control_consistency.py`；不证明真实引擎数值。 |
| **语义分组、图下与列表编辑。** 分组不合并重复调用，不改变资源边、端口、顺序边或冻结身份；两个入口共用编辑器。单条保存按绑定校验，冲突或回执丢失先核对读回；检查点、产物及冻结历史只读。 | `contracts/workflows/roadmap.mjs`、`frontend/features/workflows/WorkflowInvocationEditor.tsx`、`frontend/features/workflows/WorkflowRoadmap.tsx` | `node scripts/test-node.mjs --area=roadmap,workflow-parameters` | Edge 核对两入口、字段层级、键盘、明确的批量作用域及保存读回；`node scripts/test-worker.mjs --pattern=test_roadmap_display_groups.py` 验证展示分组不改变冻结契约，不证明实际产物交付。 |
| **普通独立作业。** 明确委托且已获原服务授权时无需先建图或 Agent 复核。本地审阅只暂存本次输入改动；集群按原快照派生独立子修订，不覆盖原记录。未知提交只用原 `resource_id` 和 `run_id` 读 `read_compute_run_status`，不重投。 | `agent/tools/managed-compute-tools.mjs`、`frontend/features/runs/RunReview.tsx`、`frontend/features/cluster/ClusterRunPage.tsx`、`backend/worker/studio_worker/compute/cluster_input_revision.py` | `node scripts/test-node.mjs --area=independent-jobs` | Edge 使用合成输入回执；`node scripts/test-worker.mjs --pattern=test_cluster_input_revision.py` 用隔离 SQLite 核对主输入；`node scripts/test-worker.mjs --pattern=test_cluster_module_config.py` 单独核对 OPES 配置和主输入的双摘要、唯一操作数与实际子归档。两者均不接真实 SSH 或队列。 |
| **明确委托的整图提交。** 原普通发送明确委托时，用原图修订或本轮首次保存回执。尝试 `submit_calculation_workflow` 时才在原服务商／模型通道做独立无工具判读；判读不授予权限，原服务、队列、限额及冻结仍需核对，不强加 Agent 复核或重复点击。仅计划、另行人工入口及独立作业各自有边界；未知用原 `task_id` 和 `attempt_id` 调 `read_calculation_workflow_submission` 只读核对。 | `agent/sessions/roadmap-delegation.mjs`、`agent/tools/roadmap-submission.mjs`、`backend/main/workspace/roadmap-attempts.mjs` | `node scripts/test-node.mjs --area=roadmap-submission` | 合成传输和文件 SQLite 测拒绝、权限变更、限额、一次冻结和 unknown 不重投；另跑 `node scripts/test-worker.mjs --pattern=test_roadmap_bound_walltime.py` 区分用户与站点限制。判读质量、真实队列及科学结果另验。 |
| **空会话冰图，仅保存。** 无工作区初始资产时从新对话发送只规划请求，核对原首存、同一草稿的参数编辑和重启读回；不执行、不创建或提交作业、不报物理结果。 | `scripts/native-ice-workflow-review.mjs`、`desktop/preload.cjs`、`desktop/main.mjs` | `node scripts/test-node.mjs --file=tests/integration/native-ice-workflow-review.test.mjs`（也在 `--area=chat-draft`） | 单测只验证 CLI、隔离守卫、归属和回执核对，不启动 Electron 或 provider；真实产品模型的入口见下。 |
| **工具登记与离线。** 浏览元数据不登记或安装；登记、升级包版本、仅改包位置是不同操作；离线草稿仍归原会话，不获得执行权限。 | `backend/main/tools/package-registry.mjs`、`frontend/features/tools/ToolPackagesPanel.tsx`、`backend/main/compute/tool-configurations.mjs` | `node scripts/test-node.mjs --area=tool-registry` | 本库 `native-tools-regression.test.mjs` 测夹具和请求边界，不启动 Electron。离线原生工具包／工作区脚本用独立 profile 核对真实窗口及 IPC，不证明安装、活跃工具配置或连接态服务。 |
| **更新、发布与内置指导。** 核对签名、版本、分层更新、离线恢复；分别核对发布时用户和 Agent 实际能看到的说明。 | `desktop/platform/update-release.mjs`、`desktop/platform/workspace-updater.mjs`、`scripts/check-bundled-guidance.mjs`、`agent/builtin-skills/` | `node scripts/test-node.mjs --area=desktop-updates,release-guidance` | 按 [发布指导检查](../docs/development/windows-update-release.md#核对内置指导) 核对已提取包及实际指导回执；NSIS 和交互窗口另测。源码通过不是已打包、已发布、已更新或科学验证通过。 |
| **授权、运行归属与不重投。** 选择的资源和授权随请求会话；只观测已知原身份，过期回执不能扩权；unknown 不自动重投。 | `frontend/api/compute-resources.ts`、`backend/main/compute/`、`backend/main/workspace/task-execution.mjs`、`contracts/compute/` | `node scripts/test-node.mjs --area=compute-ownership`；提交不变量另用 `node scripts/test-node.mjs --file=tests/backend/spec-submit-attempt-invariants.test.mjs` | 组件、IPC 和隔离服务断言不能推出真实 SSH、站点队列或用户权限可用；这些只在明确授权的目标上验证。 |
| **诊断与可追查性。** 用户收到的错误引用定位到对应前端转换；普通聊天可读指导而无须 worker。 | `frontend/api/operation-diagnostics.ts`、`scripts/fsm/`、`agent/context/user-interface-guide.mjs` | `node scripts/test-node.mjs --area=diagnostics` | 用受影响的真实 UI 入口核对错误和只读提示；不要用源码站点映射代替交互。 |
| **纯 worker 生命周期。** 核对提交身份、并发、状态和恢复，不需要真实科学引擎。 | `backend/worker/studio_worker/` | `node scripts/test-worker.mjs --pattern=test_launch_protocol.py`；并发用 `node scripts/test-worker.mjs --pattern=test_cluster_concurrency.py` | 使用明确的 Linux／WSL 测试环境；工程检查不证明站点调度或科学数值。 |
| **科学路线。** 核对真实输入快照、已登记的引擎、产物与选定数值判据。 | `backend/worker/studio_worker/workspace/roadmap_execution.py`、`scripts/verify-roadmap-md.py` | 不由 Node area 或纯 worker 选集执行 | 只有执行或数值受到影响且工程契约不足时，按 [流程执行说明](../docs/development/workflow-io-roadmap.md#规划完成后怎样交给确定性执行) 单独选择路线；真实 GPUMD → 数密度样例不保证其他引擎、模式或收敛性。 |

浏览器测试可按行为选择，证据留在忽略目录：

```powershell
$env:STUDIO_FRONTEND_FILTER = '^(planning-retains-saved-project-without-file-location-entry|app-toolbar-and-primary-navigation-persist-across-routes-(rail|palette)|deepseek-provider-fast-mode-and-project-workflow-request|conversation-reuses-flow-for-natural-updates|agent-options-explicit-extra-workflow-keeps-review-and-execution-gates)$'
$env:STUDIO_FRONTEND_OUTPUT = '.studio/local-checks/renderer-chat-routes'
node scripts/frontend-regression.mjs
Remove-Item Env:STUDIO_FRONTEND_FILTER
Remove-Item Env:STUDIO_FRONTEND_OUTPUT
```

换用独立输出目录后，可分别筛选下列场景：参数编辑用 `^invocation-(editor|group-native)-`，独立作业用 `^(independent-science-|cluster-mixed-inputs-review-revision$|review-confirmed-child-does-not-show-a-lost-receipt$|ambiguous-submit-keeps-revision$)`。原来源历史分别用 `^roadmap-original-history-exact-hosted-focus-with-same-source-foreground-and-revocation$`、`^roadmap-original-history-no-foreground-exact-focus-and-revocation$` 和 `^fault-work-historical-tool-group-read-only$` 单独运行，避免其中一个陈旧名称被其他命中掩盖。筛选没有匹配场景会失败，不能将“零项运行”报告为通过。浏览器命令需要本地前端依赖、Playwright 和所选浏览器；默认 Edge，可用 `STUDIO_BROWSER_CHANNEL` 指定已安装的渠道。设置 `STUDIO_FRONTEND_NATIVE=1` 会用真实 Electron 窗口运行渲染夹具，仍使用合成 IPC，不等于实际 main 业务路径或发版包验收。

下面两条在构建当前前端后，从能启动桌面应用的交互身份运行；`--out` 必须是 `.studio/` 下尚不存在的目录。重复执行时换目录，不复用运行目录、profile 或输入：

```powershell
node scripts/native-tool-package-check.mjs --out .studio/local-checks/native-tool-package
node scripts/native-tool-workflow-check.mjs --out .studio/local-checks/native-tool-workflow
```

这两条通过生产 Electron／preload／main 与隔离的 SQLite 验证离线入口；不证明实体输入、发布包、已连接资源的历史定位、真实模型或科学结果。`guidance-main-wiring.test.mjs` 执行真实 main 截取的处理器与指导 owner（不是完整 Electron），验证原文发送、当前来源、授权撤回及不读取密封归档。`roadmap-direction-transport.test.mjs` 用合成传输测判读的协议、输入范围和取消。另在本地装有固定官方 DSH CLI 及 API 适配器时，可定向核对真实 DSH 对回环 HTTP 夹具的请求；这也不调用实际模型：

```powershell
node scripts/test-node.mjs --file=tests/agent/api-model-bridge.test.mjs --strict-name-pattern --test-name-pattern='^real DSH one-shot wire uses the active profile, no tool schema, no history and no session prompt$'
```

**实际产品模型（仅规划冰图，手动验收）。** 构建当前前端后，使用可交互桌面、受支持的原生 Codex CLI 和已授权的产品 Codex 订阅。先执行 `node scripts/native-ice-workflow-review.mjs --probe`：只观察账号与模型目录，不发消息，不因为看到了模型就报告推理成功。显式执行 `node scripts/native-ice-workflow-review.mjs --run` 才从隔离的空 profile 走一次普通发送（可另加 `--enter`）；`--inspect run-XXXXXX` 以同一构建只读重开原隔离目录，不发模型消息；仅在显式传 `--edit STEP FIELD` 时检查该调用的一处编辑。脚本以实际产品可选的 `gpt-6.2-sol`／`high` 为目标，不使用开发代理路由或替补账号。记录保存在 `.studio/native-ice-workflow-review/`。退出码 0 只表示 `catalog-observed` 或 `needs-human-review`；草稿、编辑／重开和零作业的证据看回执，不据此认定整图派发、科学执行或物理熔点。

真实 SSH、站点调度、工具安装及科学计算都另需隔离场景与明确授权。若明确选定本地 GPUMD → 数密度科学样例，可在已登记环境中先用 `python3 scripts/verify-roadmap-md.py --help` 核对必需的 `--root`（新的隔离目录）、`--gpumd` 和 `--potential`，不要套用未核实的引擎或势文件路径。

## Linux 源码 CI 的有界检查

[Check source](../.github/workflows/check-source.yml) 在 Linux 上按受影响路径跑明确的文件／用例，不直接执行全部 area。除 Node 和系统 Python，使用 `package.json` 里的固定 TypeScript、既有 DSH 源码依赖、组件测试所需的 React／ReactDOM／Lucide，以及 Codex wire 夹具导入的 `smol-toml`。不装浏览器、Electron、其他 provider CLI 或科学依赖，不连接实际 provider、SSH、WSL 或调度站点。PR 和主分支比较受影响路径；标签和无有效基线运行有界清单。手动检查旧修订只用该修订已有的入口；当前检查的必需文件缺失应失败。

- 选择器／选集改动：`node scripts/test-node.mjs --list`、`node scripts/test-node.mjs --list-areas` 和 `node scripts/test-node.mjs --file=tests/integration/regression-selection.test.mjs`。Worker 与空选择：`node scripts/test-worker.mjs --list`、`node --test tests/integration/regression-nonempty.test.mjs`；pyGAS 子用例用本地替身，不装实际 Vite 或引擎。
- 科学投影、原生参数、独立作业、原来源、整图审阅／委托、冰图 runner 守卫及 main 指导用各自的 Node 清单。独立提交回归从 `tests/integration/worker-and-ssh-misc-suite.test.mjs` 严格选 `^run-results-recovery$`，另在 `tests/integration/ssh-connection.test.mjs` 精确选子修订读回和未知提交核对用例；不把杂项套件整体加进 CI。Python 侧使用临时 SQLite、字节快照和隔离替身。前端词典、诊断、提交不变量、检查点布局和分层更新保留各自触发。
- 按钮空闲／忙态、键盘焦点和禁止误触发另在具有 React 依赖的本地环境执行 `node scripts/test-node.mjs --file=tests/frontend/shared-components.test.mjs`。渲染补测将上面的 `STUDIO_FRONTEND_FILTER` 设为 `^shared-button-compact-idle-and-focusable-pending$`；实际 Electron 窗口与普通浏览器的结果分别记。

## 需要显式环境的补测

默认运行中的 `skipped` 不代表通过。以下 AIMatterLab 自有用例需要单独满足前置条件；不修改跳过条件或断言来消除跳过记录。

| 测试文件与确切组／用例 | 前置条件 / 开关 | 实际范围 |
| --- | --- | --- |
| `tests/agent/scientific-opes-analysis.test.mjs` · `actual declared public CLI mapping/parser, native weighting expression and prefix/empty-bin contract` | `STUDIO_TEST_PYGAS_SOURCE` 指向现有 pyGAS 源码；可用 Python 标准库 | 只读核对源码回执、CLI 参数、权重表达式与 adapter；不运行科学分析 |
| `tests/agent/mcp-and-tool-scoping.test.mjs` · `workspace-materialize-transport` | Linux 用 `python3`；Windows 仅当 `STUDIO_TEST_WSL_DISTRIBUTION` 指定已存在的测试发行版时运行 Python 传输子例 | 真实 WorkerClient → 回环 Python dispatch、临时 SQLite 和原子创建；保留 renderer 路由拒绝及 MCP 非管理员拒绝，不接生产 worker |
| `tests/backend/workspace-and-task-records.test.mjs` · `existing-data-root` | 默认用当前平台 Python（可设 `STUDIO_TEST_PYTHON`）；Windows 可用 `STUDIO_TEST_WSL_DISTRIBUTION` 明确改用选定的 WSL | 在临时目录核对实际 SQLite、WAL 和 SHM 字节未变。原生 Windows 无文件软链接权限时核对目录联接，不证明 POSIX UID 或文件软链接；Ubuntu CI 用同一探针核对这两项 |
| `tests/backend/tool-package-registry.test.mjs`、`tests/integration/managed-tool-context.test.mjs` | 平台允许创建真实文件符号链接；Node 支持 `node:sqlite`，Git 可用 | 真实相对链接、迁移和越界拒绝；Linux 链接证据不冒充 Windows 原生链接 |
| `tests/integration/nsis-update-impact-handoff.test.mjs` · `old NSIS handoff exits before restart.ready while detached review can outlive the old desktop deadline` | Windows 设置 `AIMLAB_TEST_MAKENSIS` 指向 electron-builder 固定版的 `makensis.exe`；若也验原生对话框，在交互桌面另设 `AIMLAB_TEST_NATIVE_DIALOG=1` | 更新交接与可选原生窗口取消；不安装实际产品，不写真实工作区 |
| `tests/integration/terminal-session-suite.test.mjs` · `terminal-session-native` / `owned local ConPTY daemon survives bootstrap EOF, preserves real shell PID/exit and hides pre-handoff output` | Windows、已有 Electron／ConPTY 依赖，显式设置 `STUDIO_TEST_TERMINAL_NATIVE=1` | 独立终端服务、真实 shell、交接隔离和退出码；不连接既有终端 |

原 `workspace-materialize-transport.test.mjs` 和 `terminal-session-native.test.mjs` 已并入上表对应的组，不再作为文件入口。从仓库根目录选确切组（锚定组名包含其子例），并开启严格名称匹配：

```powershell
node scripts/test-node.mjs --file=tests/agent/mcp-and-tool-scoping.test.mjs --strict-name-pattern --test-name-pattern='^workspace-materialize-transport$'
node scripts/test-node.mjs --file=tests/backend/workspace-and-task-records.test.mjs --strict-name-pattern --test-name-pattern='^existing-data-root$'
node scripts/test-node.mjs --file=tests/integration/terminal-session-suite.test.mjs --strict-name-pattern --test-name-pattern='^terminal-session-native$'
```

`workspace-materialize-transport` 的三个完整用例名：

- `internal materialization route is allowed while renderer aliases remain denied`
- `real WorkerClient reaches actual copied Python dispatch/atomic creator; identical retry and conflict preserve bytes`
- `actual Python dispatch rejects MCP/nonadmin and arbitrary overwrite fields`

`STUDIO_TEST_WSL_DISTRIBUTION` 是上述 Node 夹具的发行版名称，不是布尔开关，也不是 Worker runner 的 `STUDIO_WSL_DISTRO`。Windows 终端和 NSIS 原生窗口各用自己的 `=1` 开关，互不替代；未满足条件看实际 `skipped`，严格匹配只保证非空，不把跳过当成功。环境变量仅设给测试进程，用后清除。文件 SQLite 验收、Windows 原生 UI／终端、WSL 和合成 wire 的结果分别记录。

## 测试组织与合并规则

- `helpers/` 存放测试底座和领域模拟服务，`fixtures/` 存放合成输入；二者不直接注册测试。
- 发送、准备取消、历史恢复和迟到回执统一在 `frontend/agent-send-lifecycle.test.mjs`。原 `agent-send-blocked.test.mjs` 和 `agent-experience.test.mjs` 的有效断言保留；resume/read 两种恢复失败共用参数化场景。草稿持久化与问答各自保留专门文件。
- 设置页入口与保存回归共用 `helpers/settings-page-hooks.mjs`，执行实际 SettingsPage 的 hooks，避免各文件自建过期 React 桩。
- 结果页与审阅页回归共用 `helpers/run-detail-hooks.mjs`；保留未挂载后写入检测、迟到返回和时间推进能力。
- 工具包与工作流面板共享组件执行底座，各自保留模拟服务、版本/授权/归属数据与业务断言。这些是 AIMatterLab 集成测试，不是工具包自带测试。
- 不因标题相近或同时涉及同一函数就删除用例。组件、接口、安全拒绝、真实渲染分别验证不同边界，不能相互替代。候选合并要先列出旧场景到新场景的对应关系，再确认断言与失败可见性保留。
- 不为了减少统计数量删除晚到响应、不同 owner、重复点击、部分生效、unknown 不重提等独立风险用例。不按发布版本新增一份整套相同矩阵。

## 结果记录

按受影响层次做定向回归；修改测试发现或共享底座后，复核选择范围及受影响选集。只有明确要求全面验收时才运行完整矩阵。共享前后端契约两端均测。科学数值验证只在执行或数值受影响且工程契约不足以验证时单独选择路线。

原始日志、临时数据库、截图、真实服务记录放 `.studio/` 等忽略目录。发布文档写明命令、范围和 passed / failed / blocked / not_run；初次失败与修复后的结果分别保留。不得把旧证据算作本轮新运行，或把合成服务通过写成真实后端/科学通过。

[历史测试库重组记录（1.0.2-dev.2）](../docs/releases/v1.0.2-dev.2.md) 仅供追溯，不是当前回归结果。
