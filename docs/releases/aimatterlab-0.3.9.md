# AIMatterLab 0.3.9 开发与验证记录

2026-12-09，基于分支 `fix-checkpoints-update-notices`（紧接 `v0.3.8` / `main` `d77152a9`）修复 Windows 同目录安装包升级与发布验收 UI 脚本问题，重新生成界面状态机/操作指引与签名 Windows x64 安装包，并完成源码与隔离发布前核验。用户可见改动见[更新日志](../../CHANGELOG.md)。

## 0.3.9 修复范围

- **同目录 NSIS 升级兼容（`build/workspace-files.ps1`、`build/workspace-installer.nsh`）**：
  - 将 `resources\app-integrity.json` 加入 `build/workspace-files.ps1` 的 `$exact` 允许清单（与 `desktop/platform/app-payload.mjs` 保持一致）。
  - 新增 `PrepareUpgrade` 模式并在安装器 `customCheckAppRunning` 确认 `AIMatterLab.exe` 未运行后、调用旧版卸载器前执行：严格按 `Read-HotProgramFiles` 校验既有 `resources\studio-updater\app-files.txt`（拒绝软链接、越界目录或未授权路径），仅剥离 `F|resources\app-integrity.json`，使已发布的 `0.3.7` / `0.3.8` 卸载器（其内置 `Test-AppPath` 未包含该路径）能够正常执行并卸载旧版，同时新版 `Remove` 仍在删除阶段保留对 `resources\app-integrity.json` 的清理。
- **隔离 Windows UI 验收修复（`scripts/verify-published-windows-workspace-ui.ps1`、`scripts/verify-published-windows-workspace.mjs`）**：
  - `Get-ExecutableHash` 改用 .NET `[Security.Cryptography.SHA256]::Create()` 直接读取哈希，去除对 PowerShell `Get-FileHash` 模块自动加载的依赖。
  - 由 `verify-published-windows-workspace.mjs` 调用 PowerShell 5.1 时剥离父 `pwsh` 继承的 `PSModulePath`；延续 `d77152a9` 对 `release-assets.githubusercontent.com/github-production-release-asset/` 重定向和 8.3 短路径临时目录的修复。
- **元数据与随包指引对齐**：同步更新 `package.json`、`installation/manifest.json`、安装说明及默认发布工作流目标版本至 `0.3.9` / `v0.3.9`，并重新生成 `0.3.9` 前端状态机与 `user-interface-guide.json`。

## 回归与验证范围

遵循按改动层回归原则：所有核心产品代码（`agent/`、`backend/`、`contracts/`、`frontend/`、`desktop/` 运行时）与 `0.3.8`（`7aea258c`）相比仅修改 `package.json` 版本号、安装脚本与 CI 验收脚本。未改动科学引擎、工作流或 Codex 传输代码；对应全量 Node (`6,610` 通过 / `0` 失败)、WSL Worker (`1,258` 项 OK / `4` 跳过)、真实 Codex blank-to-submit (`lead-product-ordinary-Qn3NBo`) 与冰水两相法实机双窗口 (`run-T9N6NE` + `inspect-Rsg57N`) 证据继续归属于其原始 `0.3.8` 基线（详见[0.3.8 开发与验证记录](aimatterlab-0.3.8.md)），不改写为 `0.3.9` 重跑。

本版在最后一次代码改动后直接运行受影响的全部门检与安装包升级验收套件：

| 层与入口 | 状态 | 观察与限制 |
| --- | --- | --- |
| 安装器、热更新与发布守卫测试 | `passed`（`173` 通过、`0` 失败、`1` 跳过） | 直接运行 `workspace-installer.test.mjs`、`published-windows-workspace.test.mjs`、`layered-update.test.mjs`、`workspace-updater.test.mjs`、`nsis-update-impact-handoff.test.mjs`、`repository-policy.test.mjs`、`doc-links.test.mjs`、`user-interface-guide.test.mjs` 与 6 项随包技能/合约测试：共 174 项（173 通过、1 项条件跳过 `AIMLAB_TEST_MAKENSIS` 原生弹窗编译）。新增用例覆盖 `app-integrity.json` 在 `Install`、`PrepareUpgrade` 与 `Remove` 全链路保留个人数据。 |
| 随包指导、FSM 与源码静态门检 | `passed` | `fsm/build-canvas.mjs --portable --check` 通过（修订 `0.3.9+763cbe57ffc0`，221 节点、535 变体、2,066 边、146 诊断操作）；`sync-tool-contracts.mjs --check`、`package-developer-kit.py --check`（17 文件）、`check-doc-links.mjs`（316 文件）、`check-frontend-style.mjs`、`check-skill-contracts.mjs` 与 `check-bundled-guidance.mjs --source`（13 项技能、59 份文档、42 条读取路由 / 9 混合、`skillInventorySha256: 97bfe24b40b03fece35ee681fd29bfce54510988e20a347d50925d4eb816ffe4`）均退出 0。 |
| 正式 Windows x64 成品（构建提交 `feec2af6`） | `passed` | 签发证书 `CN=AIMatterLab Update Signing`（指纹 `6FC78F9584D5B92C48E99398672282597AEBBCC8`，Windows `UnknownError`）；`runtimeAbiVersion: 528a5751343b0c7b57d1373ff377431166b37a61aa975dfbb75496622852da27`。NSIS 与便携 ZIP 独立解包核对 **6,061 文件 / 1,136 目录**、**6,004 块索引**、Git 原始字节、`app.asar` (`7bdfd18e...`) 与包内 **59 份指导文档**全通过；提取便携版 `AIMatterLab.exe` (`6d00395c...`) 隔离窗口 `5/5` 通过（回执 `window-portable-038-CCJrO8`）。 |
| 发布后公开下载与隔离 Windows CI | `passed` | 已推送不可变标签 `v0.3.9`（`e24cc71b`）并发布 7 项 GitHub Release 附件；`check-source.yml` 于 `v0.3.9`（`48354264976`）及 `main`（`48354257183`、`48357265718`、`48359201986`）均通过；本地公开校验 `latest.yml`、`SHA256SUMS.txt`、`blockmap`、`app.gz` 与 `developer-kit.zip` 一致；针对 `48354495047`（子进程继承管道导致 `ETIMEDOUT`）与 `48357300272`（PS 5.1 失效 UIA 属性转空引用 `RuntimeException`）在 `main`（`e7d31eec`、`98c32a42`，未改标签）修复验收脚本后，隔离 Windows CI `48359205577`（`0.3.7 -> 0.3.9`）三项全部通过：`fresh`（`6,061` 文件 / `1,136` 目录、`Range` HTTP `206`）、`upgrade`（`0.3.7 -> 0.3.9`、`retention.preserved: true`）与 `in-app`（UI 差分 `delta` 4.9 MiB、原进程退出、自动重启至 `0.3.9` `6d00395c...`、`6,061` 文件 / `1,136` 目录、`retention.preserved: true`）。 |
| 真实 SSH、外部调度与科学计算 | `not_run` | 本次仅修复 Windows 安装/升级与 CI 验收路径，不运行真实 SSH 或科学作业。 |

## 未发布的 MAGUS 集成分支：输入编辑与作业草稿

本节记录 `integration/magus-v0.3.9-20261210` 合入 `0.3.9` 后的开发验收，不属于下列 `v0.3.9` 发布包。结构生成、计算和搜索沿用原入口，统一 YAML 编辑、导入、Agent 建议和作业审阅。新增的 SSH 作业预检核对冻结输入与队列资源，不运行 MAGUS；旧服务仍可用项目文件路径。

| 验证 | 状态 | 范围 |
| --- | --- | --- |
| Windows 原生 Electron | `passed` | 隔离新配置 8 项：三个任务入口、生成表单与 YAML 往返、撤销／重做、四种导入、原有模板和返回保留草稿。回执 `.studio/native-magus-authoring-final/receipt.json`。文件选择使用注入的路径，实际读取经过原 preload 和主进程。 |
| 浏览器与作业服务契约 | `passed` | 浏览器定向测试 8 项通过，覆盖新建及已有对话的 Agent 草稿交接，以及生成、计算、搜索各自使用原 YAML 准备作业并预检、不派发。Node 定向测试 53 项通过、1 项条件跳过；Linux Worker 输入和兼容测试 12 项通过。 |
| 构建、状态机与随包指引 | `passed` | TypeScript、Vite、样式门检、状态机和界面指引同步检查、源码随包指引检查。 |
| 本机 AIMatterLab MAGUS 客户端 | `passed` | 2026-12-10 构建本机专用 Windows 成品，校验包内指引和本机程序签名清单。正常退出旧客户端后在原位置替换，保留旧程序回滚副本、快捷方式和独立用户目录。从原桌面快捷方式重启，实装窗口逐项核对三个新表单和 YAML 预览入口。应用 SHA-256：`b437219521b2bdd087ac946d8202ad99696cc1e8280b93f1fbca7981e76ea62c`。回执 `.studio/magus-local-authoring-20261210/installed-window.json`。 |
| 真实 SSH、模型服务、科学运行及新版安装器 | `not_run` | 未更新远端作业服务，未操作科学作业；未生成新版安装器，未发布。 |

### 本机构建：对称群、计算器与多阶段入口

- `passed`：隔离 Electron 实测 8 项；`1-230` 保存和回填，MACE / MatterSim 阶段与 `MLCalculator` 写入 YAML。另有模拟作业界面 5 项，核对原生 ML 搜索的角色、设备、附属文件及多阶段计算的顺序与单点模式，均不派发作业。
- `passed`：Node 定向验证 42 通过、1 条件跳过；Linux Worker 定向验证 5 通过，核对原生附属数据、空模型选择清单与拒绝序列化上传。TypeScript、Vite、样式、状态机与源码随包指引检查通过。
- `passed`：本机构建通过包内指引及签名清单校验，沿用原安装目录和桌面快捷方式。实装窗口核对 MACE、MatterSim 等下拉选项及 `MLCalculator`、多阶段入口；用户目录不迁移，旧程序保留用于回滚。应用 SHA-256：`5c1f57c1624b5d34349cb294460f5a44bcfddf1dec968e287995eeb900ecd8e5`。回执 `.studio/magus-local-authoring-20261210/calculators-installed-window.json`。
- `not_run`：未运行远端 MACE、MatterSim、其他计算器、多阶段数值计算或主动学习。

### 官方示例、结构类型和子作业配置

- `passed`：按 MAGUS 2.5.0 `9110caa` 的 Git 清单核对全部 35 个示例目录、39 个 YAML 输入；按实际命令分类。`03--14-Al-EMT-VASP` 属于计算；安装集成版保留的主客体示例另列。只读原始 YAML，不重新分发示例输入。
- `passed`：定向 Node 测试 47 通过、1 跳过（既有 Linux 项）；隔离 Electron 载入二维搜索及 EMT → VASP 计算示例，验证 ML 推荐列表和逐阶段并行脚本保存；没有连接或派发。原始回执位于 `.studio/native-magus-examples-*`。
- `passed`：本机 0.3.9 构建完成随包指引及签名完整性校验，在原安装位置更新并从原快捷方式重启；保留原用户目录和上一版回滚副本。实装窗口核对结构类型、搜索随机生成队列及载入示例入口。应用 SHA-256：`78b06c67eb068faee2707b88f78c48d4f32443c8f366ae27189bad281270ce32`；回执 `.studio/magus-local-examples-20261211/examples-installed-window.json`。
- `not_run`：未真实运行示例或外投子作业，未更新远端作业服务。现有工作台单分配方法不转发用户自定义的子作业脚本；原生并行输入可用于支持外投的 MAGUS 环境。旧远端服务如不支持原生附属文件随草稿传入，使用包含 YAML 与附属文件的项目清单；未替换远端服务。

### 阶段模板编辑与 Agent 联合检查

- `passed`：隔离 Electron 10 项。实际打开、修改并保存文本模板，验证源文件不变、修改值和当前 YAML 作为附件进入对话草稿，未自动发送。回执 `.studio/native-magus-templates-final/receipt.json`。
- `passed`：新对话和已有对话的定向前端测试 2 项，覆盖取消保持原草稿、追加、显式发送及采用回复中的 YAML。Node 47 通过、1 项条件跳过；WSL Worker 6 通过，包括授权项目文件读取、跨项目拒绝、模型文件排除和原文件保留。TypeScript、前端样式、状态机和随包指引通过。
- `passed`：本机程序包通过签名完整性和包内指引校验，在原路径更新并从原快捷方式启动；保留用户目录及上一版。应用 SHA-256：`42dc43d170a4132edf8dd65d34ff38b31e04e9523588c80072b513f62d086e88`。实装窗口核对搜索和 Agent 准备入口，模板编辑与附件交接的交互证据来自隔离 Electron。
- `not_run`：未对接真实 Agent 服务商、未升级远端作业服务，未运行科研作业。旧服务仍可用本机副本或粘贴；参与审阅的模板不随作业提交，使用编辑版前需要另存并绑定项目文件。

## 正式 Windows x64 附件清单（`v0.3.9`）

- `AIMatterLab-0.3.9-win-x64-setup.exe`：**125,730,672 字节**，SHA-256 `2b99c4f3e201258e1ff6497cfe84ede4a44703eb84333669800b7910859ea09e`
- `AIMatterLab-0.3.9-win-x64-setup.exe.blockmap`：**131,775 字节**，SHA-256 `f255a806f5f0d9fcee431d1f7e11cdb3c5691de60b947cb50558f3945159fdb7`（6,004 块）
- `AIMatterLab-0.3.9-win-x64-app.gz`：**5,795,289 字节**，SHA-256 `f2bd87f5660156296b3f39fac36799cfc1016b4d038bd9dd1b8f212f37e0a79c`（249 文件 / 43 目录）
- `AIMatterLab-0.3.9-win-x64.zip`：**169,456,203 字节**，SHA-256 `fb8aa840cc97e5d47aa871672242d59fcc589aa3be9adaded64d82615c70d65c`
- `AIMatterLab-0.3.9-developer-kit.zip`：**147,195 字节**，SHA-256 `b706c2af8ca183b712ba45239b68e39dda4387f6fbaa86b82eebec893ed14a74`
- `latest.yml`：**4,222 字节**，SHA-256 `5ca40256b26aae87c63593bc2cc80632d355a1c2750f13fd8399882ecfc18633`
- `SHA256SUMS.txt`：**780 字节**，SHA-256 `9ec5315529f8742e82db42be0da54bac7629fa6b684af3e8f200fe8a7cb78b44`
