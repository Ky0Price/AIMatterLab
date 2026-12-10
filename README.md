# AIMatterLab

AIMatterLab 是基于 GPU Sampling Studio 的科学计算桌面工作台。用户与 Agent 共同编写可检查的输入，在明确选择的计算环境中执行，并从作业记录回看结果。除了已有的 PyDyn、GPUMD、pyGAS、NEP 和 HotPP 工作流，第三方开发者也可以通过版本化工具包扩展工作台。

[更新日志](CHANGELOG.md) · [0.3.9 变更与验证记录](docs/releases/aimatterlab-0.3.9.md) · [软件规范](docs/software-specification.md) · [代码架构](docs/architecture.md) · [项目开发规范](docs/development/README.md) · [第三方开发者接入](developer/README.md)

要安装 GPU-Sampling、pyGAS、PyDyn、TorchNEP、HotPP 或 HotHam，可以在「工作区 → 算力与管理 → 第三方工具包 → 随版本收录的源码仓库」复制克隆命令，再按工具仓库提供的说明安装。源码和桌面版都随附这份[工具仓库清单](installation/tool-sources.json)。

本集成版在 0.3.7 工作区首页提供「MAGUS 结构生成与搜索」。无需连接即可编辑、导出输入模板；执行时使用当前会话的计算项目和明确选定的 SSH 资源，分别核对配置测试和科学作业。桌面不启动本机 WSL 计算，也不自动改挂历史作业。[MAGUS 输入与 SSH 作业](docs/magus-local-cpu.md)。

HotHam 的交付入口为 `aimlab-tools/SKILL.md`。安装与文档测试已有开发者按上游 Markdown 自行测试通过的报告。通过 AIMatterLab 完成安装、测试和结果核对的完整流程仍待验收。

开发者交付固定 Git 版本的源码、工具声明、操作指南和测试入口。用户在「工作区 → 算力与管理 → 第三方工具包」检查并登记交付包，在已有执行适配支持的范围内配置环境、运行检查。外部作者可使用独立的[开发者工具包](developer/skills/studio-tool-integration.zip)和[接入示例](developer/README.md)。

## 启动

- **0.3.9 源码发布：**使用用户指定的本地仓库和已核对的完整提交，仅在 GitHub `v0.3.9` 标签实际发布并经核对后才按标签在线安装。可让本机 Agent 按[单 prompt 安装说明](docs/one-prompt-install.md)核对提交、依赖锁和选定的 SSH 环境。
- **Windows 安装包：**在 [0.3.7 GitHub Release](https://github.com/tensor4627/AIMatterLab/releases/tag/v0.3.7) 选择 x64 安装器或便携 ZIP，并核对发布页上的摘要。请勿把本地源码构建当作已签发的安装包。

使用 Windows 安装包时，首次安装选择一个可写目录，升级选择原工作区。完成后可从桌面快捷方式或工作区根目录的 `AIMatterLab.exe` 启动。源码放在 `sources/`，用户缓存和技能默认放在 `user-cache/`。[项目提示词和用户技能](docs/project-skill-workspace.md)

Windows 工作区版可以在设置右侧点“检查更新”。发现正式新版后，点击高亮的“更新”即可下载并重启。从 0.2.1 起，源码版默认先查 GitHub，备用源为南大 GitLab。私有发行页使用更新面板中的“私有仓库访问”。[分发与升级说明](docs/releases/aimatterlab-0.1.16.md)

1. 普通对话无需连接作业服务。使用集群时，点侧栏「计算资源」旁的插头（「连接计算资源」），选择已保存的 SSH 连接或手动添加连接。
2. 在「工作区 → 算力与管理 → 计算环境」登记 Linux 绝对路径的 Python、GPUMD、NEP、HotPP 等可执行文件及源码目录，点击探测。Python 必须指向对应虚拟环境的 **bin/python**；保留符号链接路径。
3. 普通会话可按名称租用已认证的托管 SSH，查询队列或配置环境。在原会话中可查询科学工具状态、准备并确认最小测试，或提交明确委托的独立作业。工作区内可以读写和执行，区外默认只读。需要额外权限时在原会话申请，作业使用所选资源的实际限额。
4. Agent 顶部选择 Codex / Kimi / Qwen / DeepSeek，点击「账号与 API」；登录后连接并检查模型目录，再描述目标。Qwen 使用百炼或 Coding Plan 密钥。
5. 确认 Agent 显示「科学工具通道已连接」。这表示工具连接可用；具体环境、输入和执行配置仍须另行核对。连接异常时点击「修复工具连接」。
6. 新对话的「生成计算流程」默认关闭。可以手动开启，也可以请 Agent 把已有讨论整理成流程。流程图支持拖动调整；展开步骤可编辑一级参数，二级参数在内层。生成草稿不等于执行；实际计算仍按原会话的项目、环境、输入和授权提交。worker 记录验证和提交回执。日志、结果文件、曲线和轨迹在任务记录中打开。[托管 SSH 使用方式](docs/ssh-cluster-management.md#托管-ssh-的日常用法)

Qwen 的日常会话通过随包 DSH 接入阿里云百炼 API。Kimi 使用 ACP。需要 CLI 的入口单独检查本机安装，用户可在缺失时选择下载。

在「工作区 → 算力与管理 → 第三方工具包」登记声明、配置环境并生成执行技能。「技能库 → 工具包与执行环境」也可打开同一面板。当前内置配置器支持固定 CPU `installation.check` 参考；登记其他工具的定义不代表其安装、测试或执行适配已经通过。

作业输入保存在所选资源的运行目录。终端默认收起；底部标签切换已有终端，不新建连接或转交操作权。收起终端、切换页面不会断开连接。退出桌面会关闭本次交互连接，不会停止已提交的作业或删除持久运行环境。历史 WSL 记录仍属于原服务；不会在 SSH 上重提状态未知的作业。

日常从 Git 源码启动：双击根目录 `Launch-AIMatterLab.cmd`。启动器每次核对发布源码，有差异时可确认重新构建并进入 Dev 模式。首次自动准备依赖并构建，后续继续使用同一套 `.config` 设置与缓存。参见[首次启动、增量更新与 profile](docs/source-desktop.md)。

当前源码在全新配置首次启动时打开新手引导，可选择语言、外观、模型服务商并配置 SSH 计算资源。完成页提供铜晶胞 MD 操作示例和环境短例入口。已有用户可点击标题栏的「新手引导」，从工作页点击「返回新手引导」可回到上一步。

开发运行（Node 22.19+，pnpm 11）：

```powershell
pnpm install
pnpm dev
pnpm build
pnpm start
pnpm run pack
```

`pnpm run pack` 生成本地发行文件。发布到 GitHub 后的下载验证，以及跳过内测版本的处理，见[Windows 增量更新发布流程](docs/development/windows-update-release.md)。

本地测试的分层入口、筛选方法和合并规则见 [测试库说明](tests/README.md)。默认工程测试不执行工具自带测试或科学计算。

使用 PATH 中的 pnpm；安装器也支持在 desktop.pnpm 中登记可执行文件路径。

打包前由 electron-builder 的 `beforeBuild` 核对前端产物、CLI/PTY 版本、依赖、目标平台文件和应用导入，缺少暂存依赖时运行 `pnpm run stage:agents`。打包后核对成品的系统提示、内置技能和科学路由，并使用成品资源读取科学指导。[内置指导发布检查](docs/development/windows-update-release.md#核对内置指导)

安装版的 `.config/` 保存在选定工作区的根目录，包含连接、授权和作业索引。升级已有 ZIP 或旧版单文件程序时，可选择原 `.config/` 所在目录。源码开发继续使用 checkout 下的 `.config/`，显式 `STUDIO_PROFILE_DIR` 优先。

前身 GPU Sampling Studio 的 [v0.18.3](docs/releases/v0.18.3.md) 修复 Codex 空会话在修改上下文设置或重启后恢复失败：能证明为空的会话自动重连并保留原流程；旧会话记录无法读取时，点击 Agent 面板的“重新建立对话连接”。原流程、参数和作业保留，未确认的消息不会自动重发。

上一代五轮改进见 [v0.18](docs/releases/v0.18.md)，第一轮入口、默认值与工具反馈修复见 [v0.18.1](docs/releases/v0.18.1.md)。第二轮 [v0.18.2](docs/releases/v0.18.2.md) 按[交互设计基线](docs/design/interaction-design.md)重排工作区：侧栏集中展示历史会话，一级入口为工作区、任务和工具，底部默认收起；对话和当前流程可切换优先布局。「任务」统一查看本地和集群保存的记录，并可返回所属会话。断连时保留已读取内容和观测时间，本地参数仍可编辑，重新连接后再复核执行。SSH、凭据与真实作业记录保留。

## 本地源码与结构创建

在「设置 → 科学资源与技能」检查本地 pyGAS/PyDyn/GPUMD/HotPP/TorchNEP 源码；可填写额外绝对路径，并在所选资源的已登记环境中重新核对。源码绑定供 Agent 查询真实 API，不会改动引擎分支或注册环境。状态页区分源码/文件发现与尚未运行的科学验证；TorchNEP/NEPMaker/ActiveMiao 执行适配仍待实现。

在「数据资产」使用 ASE 结构工坊生成 bulk/molecule；Agent 工具还可导入文件、创建表面和显式坐标。结果为保存后重新加载检查的 extxyz 资产，附 ASE 版本、配方、参考默认值及轻量预览。让 Agent 读取本地 pyGAS CV 目录，使用真实图编译器生成可执行代码，并在原会话流程中持续修改；代码构建与计算仍需审阅执行。

要在 AIMatterLab 中使用 pyGAS 0.2，请在「设置 → 科学资源与技能」登记 pyGAS 仓库根目录，再打开 CV/Bias 组合编辑器。工作台按登记的源码显示类库、端口和设置，也支持已登记的旧版仓库目录。若更新 pyGAS 后已有组合提示源码变化，打开原组合并重新生成构建源码，核对保存的参数和选用的输入文件，再执行构建和模型验证。

在 pyGAS 0.2 组合图中，`EnvSim` 使用工作流设置选定的结构。旧组合若为 `EnvSim.atoms_path` 单独选择了结构，请先核对两处设置，再清除节点中的旧覆盖值。`EnvSim.ref_path` 继续用于选择参考环境。

「设置 → 数据源」可配置 Materials Project API key，使用系统加密保存。之后在数据资产按化学式/MP-ID 检索、选择目标晶相、经 ASE 校验导入，保留 MP ID/来源/哈希。未配置 key 时真实查询为 blocked，仍可用 ASE。参数建议保留用户条件，标记事实、参考默认值和试算建议；不能从结构确定的科学意图才需要讨论。

两轮改进与验证范围见 [v0.14](docs/releases/v0.14.md)、[v0.15](docs/releases/v0.15.md)。

在「技能库 → 管理资源与公开内容共享」统一登记来源、查看功能地图，并选择允许接收公开项目 skill 文本的服务商。Agent 按任务及阶段载入工作流、CV/Bias 规则和示例，显示来源与载入状态；同一会话按内容哈希去重，源码更新后重新载入。普通计算复用探测后的运行时信息，安装与修复指南仅在明确选择相应阶段时载入。公开 pyGAS 文本共享默认关闭；私有定义按精确版本另行授权，不包含凭据、SSH 或其他项目文件。

流程页面按模块展示参数。收起时显示重要输入摘要，展开可编辑一级参数，内层菜单可编辑二级参数。参数层级来自工具作者，不决定必填性；点击模块缺项提示会定位相应字段。显示默认值不会改写输入或替代必填选择。修改科学输入后，旧复核回执不再代表新版本。左侧会话旁的垃圾桶可删除会话和附带流程；真实作业与文件保留，删除不改变服务商自身的全局聊天记录。更新与验收见 [v0.16](docs/releases/v0.16.md)。

## 已实现

- 石墨/紫色工作区，深浅主题，随会话切换的单页工作区，布局记忆，可调整 Agent/底部面板，命令搜索。
- 本地 Monaco 编辑器，xterm SSH 终端（可使用明确选择的 Windows 或 WSL SSH 客户端），ECharts 原始列图，Three.js 分帧结构预览。
- Codex stdio JSONL 桥接：初始化、账户、模型、流式消息、工具结果卡片、审批、补充问题、恢复、中断及技能发现。
- 作业服务用 SQLite 持久化队列，单一调度进程锁，同 GPU 串行，保留项目并发/时限授权、幂等提交、取消、退出收据和日志续读；这不依赖桌面底栏的显示状态。
- GPUMD/PyDyn MD；注册源码驱动的 pyGAS CV/Bias 参数、图及代码编辑；MetaD、WTMetaD、umbrella、固定墙与两条采样路线。
- GPUMD 原生 NEB 参数、路径及有界运行；已实现路线与待接入适配器在功能地图中分开显示。
- 保存后 bias ABI 验证、实际邻居、CUDA 有限差分及可选 CV 参考值；动态 bias 可传验证历史。
- NEP/HotPP 训练、测试、导出；NEP 回归统计和原有 `nep-regression-rmse` 绘图 skill。
- WTMetaD / OPES 重加权工具接口；输出图片、表格与原始日志预览。
- 输入哈希、版本与本地修改标记、执行命令、环境探测、checkpoint、可复现输入 ZIP。超过 32 MiB 的输入在 ZIP 中列明来源和哈希。
- SSH 使用显式远程用户名及凭据引用；支持 LSF/Slurm 草稿、审阅提交、监控、文件与终端。真实集群科学短任务需要独立验收。

## 科学约定

`succeeded` 表示运行成功完成，具体进程或调度器证据见运行回执。收敛、模型准确性等科学结论有各自的验收判据。输入与续算见[任务契约](docs/contracts.md)，各版本的验证范围见[版本记录](docs/releases/README.md)。

普通 PyDyn 与 sampling PyDyn 使用独立环境，应用不会切换、同步或修改上游源码分支。PyDyn 使用匹配原子编号语义的 HotPP `ase-*` 导出。

默认 TorchScript `.pt`。AOTI `.pt2` 的显式构建请求当前阻止在未经验证的工具链上执行；现有 `.pt2` 的部署必须通过 pyGAS manifest/目标容量检查，失败保留原错误，绝不替换后端。AOTI 完整双产物构建和 OPES 动态 checkpoint 验收仍需匹配环境。

对话中创建的个人技能可跨会话复用，存储位置可在「设置 → 科学资源与技能 → 本地用户缓存目录」更改。见[本地技能工作区](docs/project-skill-workspace.md)。

外部登记的 skill 保留在原目录，工作台保存注册信息。设置 `skillRoots` 可添加 `pygas/agents/skills` 等目录；本项目公开科学技能随应用分发。隔离的 Agent 会话按功能地图接收有界规则文本，通过受限科学工具读取已选输入；不直接开放全盘原生技能或文件访问。

## 验证与源码

人工核对按钮、输入框与页签时，使用[前端状态机画布](developer/frontend-state-machine.html)，按节点或具体连线记录结果。更新前端后，按[前端状态机核验标准](developer/README.md#前端状态机与核验)维护模型并重新生成画布。

```powershell
pnpm test
pnpm test:worker
pnpm test:frontend
node scripts/startup-smoke.mjs
# 以下检查会使用真实账户与模型，创建隔离的待审阅草稿，不执行科学计算
node scripts/studio-acceptance.mjs
pnpm protocol
```

worker 的结构构建、NEB 几何和 HotHam 测试使用 ASE 与 PyYAML。在仓库根目录，用所选 WSL 发行版或原生 Linux 的 Python 准备一次测试环境。

```sh
python3 -m venv .studio/worker-test-venv
.studio/worker-test-venv/bin/python -m pip install -r backend/worker/requirements-test.txt
```

`pnpm test:worker` 会使用该环境。在原生 Linux 中，已激活的 Python 环境优先。也可用 `STUDIO_WORKER_TEST_PYTHON` 显式指定解释器。从 Windows 启动时填写所选 WSL 发行版内的 Linux 路径。离线安装可在上面的 pip 命令中加入 `--no-index --find-links /path/to/wheels`，使用与测试 Python 及平台匹配的 wheels。

Windows 可先运行 `node scripts/test-worker.mjs --preflight-only`，只读核对当前执行上下文能否访问所选 WSL 发行版；`STUDIO_WSL_DISTRO` 仍显式选择发行版，默认 Ubuntu。权限拒绝会报告 `wsl_access_denied` 并停止在 worker 启动之前，不替换为 Windows 测试。WSL 发行版按 Windows 账户登记；正常桌面可以访问而代理宿主被拒绝时，应核对实际进程身份及宿主权限，不能从继承的 `USERNAME`、目录写权限或桌面令牌检查推断 WSL 已可用。预检通过只证明当前账户的枚举能力，不代表 Python、引擎或科学验证通过。

真实科学验收脚本：`scripts/science-smoke.py`。仅在明确授权科学检查时运行，使用 `--config <IGNORED_PRIVATE_CONFIG.json>` 显式选择自己的环境和新运行目录；它没有开发者机器的默认路径。`--help` 不加载科学库或创建运行目录。合成 EMT Cu 短训练和 FES 不代表物理结果。配置字段见 [历史首版验收记录](docs/acceptance.md)。日常回归按改动层选择，不因界面改动或 dev 版本递增重跑科学短例。

Codex 协议版本基线记录在 `agent/providers/codex.mjs`，对应的请求方法由 `contracts/agent/codex-protocol-reference.json` 保存。使用基线版本的 CLI 运行 `pnpm protocol`，会更新这份记录并在 `desktop/generated` 生成完整类型。实际连接仍核对协议响应和严格隔离能力。协议变化时更新桥接、重新生成基线并验证受影响的操作。参考 [官方 app server 文档](https://learn.chatgpt.com/docs/app-server)。

## GPU Sampling Studio 历史 v0.2 · 对话设置与审阅工作流

右侧对话面板可以选择模型和该模型实际支持的 reasoning effort。「上下文」支持 token 预算及自动压缩阈值，留空继承默认配置；应用设置会重连本应用的 app server 并恢复当前会话，不修改全局 Codex 配置或停止计算。实际有效窗口与用量来自服务器回报，预算不会扩大模型容量。

Agent 的 prepare_run/resume_run 会打开 MD、Bias、增强采样或 NEP/HotPP 的独立任务标签。参数与文本输入可以修改；点击「确认并执行」生成新快照，重新验证后提交。MCP 无法验证或提交计算，后续依赖任务也必须审阅。

「设置」按外观、语言、Agent、计算连接、技能目录分类。界面字体/字号、代码/终端字号即时预览；中文和 English 即时切换。保存后下次启动保留；用户内容与科学日志保留原文。

本轮新增验收见 [v0.2 改进记录](docs/releases/v0.2.md)。

## GPU Sampling Studio 历史 v0.3 · 任务与工具生态

首页按任务开始，左侧按七类工具浏览能力；任务计划支持核心 / 可选步骤和用户已有输入。设置 → 工作区布局可将 Agent 改为中间大窗、任务标签放右侧。

关系图与任务分析见 [工具生态](docs/architecture-workflows.md)，功能及验证边界见 [v0.3](docs/releases/v0.3.md)，每代记录见 [CHANGELOG](CHANGELOG.md)。本地 Git 从 v0.3 开始跟踪，不自动推送；运行目录、科学输入、原始证据与分发包不入库。

## GPU Sampling Studio 历史 v0.4 · 可读界面与 SSH 集群

外观设置现在可以调整所有小字下限和 Agent 对话字号。登录窗口支持真实账户状态与自动完成刷新；开启任务规划模式后，对话请求才会打开中央计算流程和参数页。

SSH 集群页可以导入已有连接，选择 LSF / Slurm，协作探测环境、审阅版本化 SKILL.md、准备和预览批脚本、查看队列与日志以及回收文件。集群无需部署 Agent CLI；正式作业仍需点击审阅提交。实际科学短任务验收尚未执行。

见 [v0.4 功能与验证](docs/releases/v0.4.md) 和 [SSH 可行性与管理链路](docs/ssh-cluster-management.md)。连接信息保持私有，不进入仓库或报告。

## GPU Sampling Studio 历史 v0.5 · 规划、SSH 修复和安装入口

Agent 默认普通对话，开启「任务规划模式」才自动生成中央流程页。SSH 提供主机、用户名、端口独立设置，以及保存前连接测试。

该代引入了由本机 Agent 执行的安装与短例验收流程。[历史验证](docs/releases/v0.5.md)

## GPU Sampling Studio 历史 v0.5.1 · 前端修复与独立复核

保留参数编辑、失联状态和未确认请求身份，修复输入法、设置取消、弹窗焦点与产物展示；复核额外修补了切换运行草稿后的状态隔离。便携包与验证范围见 [v0.5.1](docs/releases/v0.5.1.md)。

## GPU Sampling Studio 历史 v0.6 · 会话流程与可视化审阅

左侧项目与对话同时恢复聊天和流程。同一会话可持续用自然语言或步骤菜单调整参数；红绿点提示缺项，手工修改后点击“复核”，准备当前版本草稿后点击“执行”。详见 [本代功能与验证](docs/releases/v0.6.md)。


DeepSeek API：在 Agent 面板选择 **DeepSeek API → 登录 / 账户**，输入 DeepSeek 开放平台 API Key。主进程通过系统加密保存密钥，连接后从官方 `/models` 读取目录；已知当前模型默认关闭思考，也可选择 low / high / max。无需安装 DeepSeek CLI；支持流式回复、科学工具、当前会话流程更新与复核，计算仍由你审阅后执行。真实账户推理需自行配置 Key 后验证；尚未进行 TPS 对比。[接入与验证说明](docs/releases/v0.10.md)。

开发与验收：[A/B/C 开发闭环 skill](docs/development/skills/studio-development-loop/SKILL.md)（开发专用，不自动附加到科学对话）。
