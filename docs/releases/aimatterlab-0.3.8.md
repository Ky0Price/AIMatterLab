# AIMatterLab 0.3.8 开发与验证记录

2026-12-09，基于分支 `fix-checkpoints-update-notices` 完成 0.3.8 最终源码整合、回归验证、随包指导核对与 Windows x64 签名打包。用户可见改动见[更新日志](../../CHANGELOG.md)。[流程图检查点与更新提示](unreleased-checkpoints-update-notices.md)和[原流程执行历史](unreleased-original-workflow-history.md)保留各自早期专项记录。

## 核心功能与安全边界

- **计算图检查点、端口来源与两级科学参数**：长流程换行处以蓝色检查点标识同一中间产物的生成与使用端口；展开步骤可按实际调用查看两级科学参数、输入输出端口及原来源，未核对的来源不从同名文件猜测；冻结历史与无写权记录保持只读。
- **语义分组、共编辑与原来源安全写回**：相关步骤可按目的分组展示，不改变执行依赖或权限；兼容的独立表单字段支持选择与批量保存草稿；符合条件的独立作业草稿可在原来源核对后按单一操作数或字段保存为新修订，不改原归档，也不隐式提交作业。
- **空白会话首存、整图单次判读与原尝试核对**：普通空白会话在明确委托提交整图时，只在实际提交入口使用同一产品提供方、模型、账户与配置对用户原话做一次无工具独立判读，并核对同一图修订、原服务、项目、输入、硬限制与付费授权，仅派发一次冻结回执；`unknown` 回执只核对同一原尝试 (`task_id` + `attempt_id`) 或独立作业 ID，不自动重提；原服务/授权失效时拒绝操作并隐藏失去授权的历史详情。
- **历史原来源、独立作业回执与桌面兼容提醒**：从作业返回流程直接定位原服务与冻结步骤，托管历史无需前台连接或重存部署；独立作业的新修订已收到排队回执时不提示「执行反馈中断」；桌面更新仅展示「当前版本 < `introducedIn` ≤ 目标版本」新跨过的破坏性变更。

## 最终源码与实机验收结果

| 层与入口 | 状态 | 观察与限制 |
| --- | --- | --- |
| 静态门检、契约、文档链接与样式 | `passed` | `fsm/build-canvas.mjs --portable --check` 通过（修订 `0.3.8+aeb4db557040`，221 节点、535 变体、2,066 边、146 诊断操作）；`sync-tool-contracts.mjs --check`、`package-developer-kit.py --check`（17 文件）、`check-doc-links.mjs`（315 文件）、`check-frontend-style.mjs` 均退出 0。 |
| Node 全量回归 (`test-node.mjs`) | `passed` | 共 6,638 项（163 套件）：**6,610 通过、0 失败、28 跳过**（Windows 文件软链接权限与 POSIX 专属条件跳过）；包含 `roadmap-direction-transport.test.mjs`、`roadmap-direction-child-revocation.test.mjs` 与 `codex-subscription-runtime.test.mjs` 97/97 通过，覆盖 `directionOnly` 可重试 `error` 与子认证失效隔离。 |
| WSL Python Worker 全量 (`test-worker.mjs`) | `passed` | 在隔离 Ubuntu WSL 环境运行 **1,258 项（361.051s）：OK（skipped=4）**；包含 `step_parameters` 剥离显式端口绑定的内置输入字段回归 (`test_md_control_consistency.py` 4/4、`test_cluster_roadmap.py` 13/13)。跳过项为未委托真实 cgroup 内核限额与跨平台专属断言。 |
| 前端独立科学回归 (`frontend-independent-science-regression.mjs`) | `passed`（4/4） | `independent-science-nep-keyboard-reopen-and-exact-draft`、`independent-science-gpumd-stage-fields-fallback-and-history`、`independent-science-offline-conflict-replacement-and-late-source`、`independent-science-jobs-graph-count-and-real-gaps` 全通过。 |
| 0.3.8 定向前端回归 (`frontend-regression.mjs` 过滤) | `passed`（12/12） | `invocation-editor` 2/2、`roadmap-original-history` 2/2、`independent-science` 4/4、及 4 项更新后的 FSM 故障用例（`fault-app-record-source-offline`、`fault-app-reopen-setup-guide`、`fault-work-local-review-edited-source-and-local-storage-retry`、`fault-work-local-review-selected-revision-submits-once`）4/4 全通过。另一次全量扫描 667 项历史夹具为 **622 通过 / 45 失败**（未改动的旧夹具/文案基线），如实区分不合并计入本版通过。 |
| 原生 Electron 与隔离 SQLite 套件 | `passed` | `native-conversation-check.mjs`（7 项）、`native-tool-workflow-check.mjs`（5 项）、`native-tool-package-check.mjs`（8 项）、`native-workflow-roadmap-check.mjs`（14 项）全部退出 0。 |
| 真实 Codex 订阅：空白到整图单次冻结 (`lead-product-original-direction.mjs --run --fresh`) | `passed` | 实测回执 `lead-product-ordinary-Qn3NBo`（`codex-subscription/gpt-6.2-sol/high`）：`verified-original-model-and-one-frozen-receipt`，`foregroundTurns: 1`、`directionCalls: 1`、`directionTurns: 1`、`freezes: 1`、`realJobs: 0`、`outcomeFromModel: build_and_submit_same_graph`、`durableBeforeFreeze: true`、`originalFrozenBytesReadBack: true`，未调度真实作业。 |
| 真实桌面空白会话：冰水两相法熔点编排 (`native-ice-workflow-review.mjs`) | `passed`（待人工科学复核 `needs-human-review`） | `--probe` (`run-MhGkj8`) 确认 8 个模型、含 `gpt-6.2-sol/high`（0 回合）。`--run` (`run-T9N6NE`) 在真实 Electron 窗口从空白对话使用 `codex-subscription/gpt-6.2-sol/high` 首存：`originalDraft.status: structurally-observed`，含冰 Ih/液水制备、真实界面组装平衡、5 个独立共存在扫描点（`a..e`）及下游判相/括区步骤与显式 `{port, resource}` 产出消费连线；`1500x940` 与 `1000x760` 两种原生窗口均观察到 `graph-port-origin`（`ice_traj`）、键盘缩放与节点开关、`graph-group-edit`（`a.T_K: 245→246`）、`list-group-readback`（「已手动修改」）、`reopened-provider-history` (`sameTurn: true`) 与完整重启读回；第 2 个温点 `--inspect run-T9N6NE --edit b b.T_K` (`inspect-Rsg57N`) `nativeTurnSent: false`、`b.T_K: 255→256` 重启读回一致；全程 0 违规、0 SSH、0 真实作业。 |
| 真实 SSH、外部调度、科学作业与数值收敛 | `not_run` | 未连接真实远端集群，未运行科学作业、熔点数值或物理收敛验证；WSL 仅作为隔离测试环境，不恢复桌面本地算力入口。 |

## 随包指导与发行门检（源码）

- **源码静态检查**：`node scripts/check-bundled-guidance.mjs --source` 与 `node scripts/check-skill-contracts.mjs` 退出 0。覆盖 **13 项内置技能**、**59 份文档**、**42 条读取路由**（含 9 条混合路由）、**46 条目录路由**、**21 个引擎**与 **27 处产品源码引用**；`skillInventorySha256` 为 `97bfe24b40b03fece35ee681fd29bfce54510988e20a347d50925d4eb816ffe4`，`userInterfaceGuide.revision` 为 `0.3.8+aeb4db557040`（`indexSha256: 272b87ff1c7186d31bf019da3c20280c1febb1b7cc9b42ecc1f20a256693e8a0`）。
- **重点复核与修订**：核对 `agent/builtin-skills/studio-workflow-roadmap/references/roadmap-contract.md` 澄清跨阶段中间产物须通过 `roadmap.steps` 的 `outputs` → `inputs` `{port, resource}` 边传递（而非仅用占位输入配 `depends_on` 虚线），并可连接注册下游工具（如 `trajectory.density`）或标明未配置执行器的规划步骤；同步更新检查点/分组/原来源写回与操作诊断映射；沿用既有 `installation/desktop-compatibility.json` 与 `not_run` 科学边界。

## 正式 Windows x64 成品与发布核验

（将在 Clean Commit 并完成签名打包、包内指导解包核对、独立便携窗启动验证、GitHub Release 上传与隔离 Windows 新装/升级 CI 后按实际观察补充。）
