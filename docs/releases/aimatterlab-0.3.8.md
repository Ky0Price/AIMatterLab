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

- **passed：签名与发行清单（基线构建提交 `c9d59574`）**。从干净工作树打包生成 Windows x64 正式附件（项目签名证书 `CN=AIMatterLab Update Signing`，指纹 `6FC78F9584D5B92C48E99398672282597AEBBCC8`；分层应用更新 `runtimeAbiVersion`：`e1f25898178739bc3333aaf207ce3d62aec141d6af51792ef313d8001cbf18c3`）。`latest.yml` 更新清单、应用载荷扩展签名及全部 `SHA256SUMS.txt`（8 条目）核验通过；Windows `Get-AuthenticodeSignature` 识别安装器签发者为项目证书且本机不信任该自签根证书（`UnknownError`），`windows-release-signature.ps1 -Mode Verify` 通过：
  - `AIMatterLab-0.3.8-win-x64-setup.exe`：**125,729,952 字节**，SHA-256 `589431055521301d25625a0229c6e5f6ec27ae504a072c199511b88b8017497b`
  - `AIMatterLab-0.3.8-win-x64-setup.exe.blockmap`：**131,738 字节**，SHA-256 `a5e930da151742ec986c1d8599f4672c4149071fe22ea35f63720da739a290c0`（6,002 块）
  - `AIMatterLab-0.3.8-win-x64-app.gz`：**5,795,344 字节**，SHA-256 `9631a019763fcc4f383e88ea8aaf09b3a37db318a5e787275b8ed11cf99abfde`（249 文件 / 43 目录）
  - `AIMatterLab-0.3.8-win-x64.zip`：**169,455,339 字节**，SHA-256 `db4d54a23a42c6dd50581fafb1840dde567334aaf964faddf6bba42025a0d9e5`
  - `AIMatterLab-0.3.8-developer-kit.zip`：**147,195 字节**，SHA-256 `b706c2af8ca183b712ba45239b68e39dda4387f6fbaa86b82eebec893ed14a74`
  - `latest.yml`：**4,222 字节**，SHA-256 `b31f98613c1eb419767b1edff30f4a152a252b485ce064ab584499397d34c458`
  - `SHA256SUMS.txt`：**780 字节**，SHA-256 `8fdb5c4e2698e99bd87c6e27ca0e5109f145e907aa1878df36de418899db12ab`
- **passed：NSIS 与便携 ZIP 独立解包、完整性与包内指导读回**。使用 `7z.exe` 与安装包内嵌 `workspace-7za.exe` 分别完整解包两份成品，**6,061 个程序文件**、**1,136 个目录**、内嵌清单、增量载荷与 Git 原始字节逐一吻合（`app.asar` SHA-256 `90bb22c0500e88a3f0d3a6d1f240eb784f832b8d1fa54dc9ecf5991fd5f00ff5`；`AIMatterLab.exe` SHA-256 `1699902cb7174dd096e4640b45e2b920bd35920a93b7874f871b8220364001a6`）。两份成品均从 ASAR 加载指导读取器并读回全部 **59 份文档**、**13 项技能**、**42 条路由**与指引修订 `0.3.8+aeb4db557040`，与源码检查结果一致。
- **passed：隔离提取便携版 Windows EXE 实窗启动（5/5）**。在新建隔离用户配置中启动解压出的 `AIMatterLab.exe`（校验程序 SHA-256 与签名清单一致，未触及既有安装或用户凭据）：验证 `sandbox=true` / `contextIsolation=true` / `nodeIntegration=false` 与 ASAR 路径、跳过首次引导（0 登录/SSH/算力）、主工作台入口、会话搜索开关与 SSH 连接器开关全部通过（回执 `window-portable-038-CHZ3wX`）。
- **published & isolated CI (`v0.3.8` 标签 `7aea258c`，不移动原标签，由 `v0.3.9` 修复接续)**：
  - GitHub Release [v0.3.8](https://github.com/tensor4627/AIMatterLab/releases/tag/v0.3.8) 已公开发布全部 7 项附件。
  - **源码 CI (`check-source.yml`)**：初始推送 `7aea258c`（[run 48310420137](https://github.com/tensor4627/AIMatterLab/actions/runs/48310420137) / [标签 run 48310427024](https://github.com/tensor4627/AIMatterLab/actions/runs/48310427024)）因工作流中旧 `ssh-connection.test.mjs` 用例名未同步而 `failed`（仅 CI 选择器差异，不影响包内代码）；在 `main` 同步选择器后 [run 48311281834](https://github.com/tensor4627/AIMatterLab/actions/runs/48311281834) 与 [run 48312302234](https://github.com/tensor4627/AIMatterLab/actions/runs/48312302234) 均 `passed`。
  - **隔离 Windows 发布验收 (`verify-windows-release.yml` [run 48312304386](https://github.com/tensor4627/AIMatterLab/actions/runs/48312304386))**：
    - `verify (fresh)`：**`passed`**（在独立 `windows-2025` VM 完成 `v0.3.8` 公开清单校验、`Range: bytes=0-0` HTTP `206` (`bytes 0-0/125729952`)、全量下载 SHA-256/SHA-512 匹配、项目证书 Authenticode 指纹 `6FC78F9584D5B92C48E99398672282597AEBBCC8` 核对、静默 NSIS 全新安装 `0.3.8` 且 6,061 文件 / 1,136 目录全匹配）。
    - `verify (upgrade)`（`0.3.7 -> 0.3.8`）：**`failed`**（`NSIS 0.3.8: exited, exit code 1`）。根因为 `desktop/platform/app-payload.mjs` 将 `resources/app-integrity.json` 写入 `resources/studio-updater/app-files.txt`，而 `0.3.7` 与 `0.3.8` 的 `build/workspace-files.ps1` 的 `$exact` 均漏列该路径，导致 `workspaceFiles Install` / 旧 `0.3.7` 卸载器报 `Invalid application update program path`。
    - `verify (in-app)`（`0.3.7 -> 0.3.8`）：**`blocked`**（`CommandNotFoundException` at `ordinary first launch and first-run setup`）。根因为 CI 的 `pwsh` 将 PS7 `PSModulePath` 传给启动 UIAutomation 的 PowerShell 5.1 子进程，导致调用 `Get-FileHash` 失败；同时旧 `0.3.7` 卸载器亦有同一 `app-integrity.json` 缺陷。
  - **结论**：按发布规程修订已发布的安装包须使用新版本号，保留 `v0.3.8` 原标签不变，全部升级与 UI 验收修复在 [0.3.9](aimatterlab-0.3.9.md) 完成并整体验收。
