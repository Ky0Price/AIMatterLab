# AIMatterLab 开发者接入指南

本目录保存前端核验标准、外部工具接入指南和 Agent skill。工具接入以 [软件规范](../docs/software-specification.md) 为依据：满足 AIMatterLab 的工具定义，能够完成安装并通过测试用例。

## 前端状态机与核验

在浏览器离线打开[前端状态机画布](frontend-state-machine.html)。用节点核对界面可见内容和可用动作，用连线核对操作前置条件、结果及对应源码。为受影响的连线分别走查正常路径和可触发的失败、恢复分支，可从画布导出记录。实拍用例与证据的组织方式见[控件走查说明](../docs/development/frontend-button-review-20261201.md)。

每次修改前端，核对受影响的状态、连线、前置条件、结果和源码定位，按需更新状态机模型和报错操作映射。模型从[历史画布中的状态机索引](../docs/development/frontend-state-machine-20261201.html)与[当前修订脚本](../scripts/fsm/)合成。页面或行为变化记入对应的 `scripts/fsm/revise-*.mjs`。从包含历史基线提交的源码工作树运行以下命令，将模型、映射和生成文件中的变化一并纳入改动。

```powershell
pnpm run build:frontend-fsm
pnpm run check:frontend-fsm
```

构建从同一模型生成开发者画布 `developer/frontend-state-machine.html` 和随包 Agent 指南 `agent/context/user-interface-guide.json`。`check:frontend-fsm` 与源码 CI 都重新生成并逐字节核对两份文件。`pnpm run review:frontend-fsm` 生成可带隔离实拍的本地走查副本，保存到 `validation/local/fsm-review/`。仓库中的画布提供源码、条件和连线，点击验证结果保存在走查记录中。

已接入报错定位的交互使用 `版本号@操作 ID`，例如 `0.2.18@conversation.rename`。把报错编号、末尾带编号的报错文本，或单独的 `conversation.rename` 粘贴到画布搜索框并按 Enter，即可打开匹配连线。多个入口共用 ID 时，从详情中的「同一报错编号的其他操作路径」查看其他入口，按起始页面和触发条件定位。分享具体入口可使用「操作链接」。报错版本与画布不同时，画布若找到同一操作会提示版本差异并展示当前版本的路径。需要原有行为，或当前画布无此操作时，查报错版本对应的 Git 源码及画布。

同一个用户动作的 ID 由[操作索引](../contracts/frontend/operation-edges.json)维护。更新控件名称、文案、源码位置或版本号时沿用 ID，连线变化时更新索引里所有适用入口，新增操作使用新 ID。桌面主进程把诊断写入该用户配置目录下的 `diagnostics/frontend-errors.jsonl`，包含版本、操作 ID、时间和处理后的报错信息。

在负责该操作的异步调用或 `catch` 中，通过 `markOperationError` 附上操作 ID，或通过 `operationErrorMessage` 生成带编号的提示。启动和独立轮询的错误沿用各自的诊断上下文。接入后复查同一操作的成功和失败路径，用失败编号核对画布连线及 Agent 返回的入口、条件和结果。[报错定位实现](../frontend/api/operation-diagnostics.ts)

用户前端扩展的官方起点、动作、可覆盖按钮及位置由[扩展目录](../contracts/frontend/custom-fsm-catalog.mjs)声明。新增可挂接页面时，同时实现正常跳转和该页面自己的连线出口，并测试从该页返回个人节点。用户区记录引用稳定 ID，显示名称可修改。变更入口含义或删除旧入口时，通过兼容检查保留过期引用并说明失效原因，以便用户在设置或普通对话中修复。

随包指南的 `frontendRevision` 标识前端内容，用户区还核对可用动作目录的摘要。仅升级后端或调整软件版本号时，相同的前端可继续沿用已经核对的个人设置。跨版本测试使用隔离的旧个人配置，分别验证提醒、继续使用兼容项、修复、并发写入及重启后的结果。[个人配置存储](../desktop/platform/frontend-fsm-profile.mjs) · [升级合并回归](../scripts/native-frontend-customization-agent-check.mjs)

核对原作业导航时，从两台服务中选用相同作业号的记录，并在同一任务中保留两次含同名节点的冻结执行。检查返回路径只定位所选原节点、托管历史在没有前台 worker 时仍可读取、撤销原授权后不展示旧详情或生效迟到响应。读取失败编号 `run.open-owning-workflow` 与 `run.open-original-roadmap-job` 应分别指向从作业定位原节点和从历史节点打开原作业的只读连线。

普通对话用只读工具 `lookup_user_interface_guide` 查询随包指南，作业服务未连接也可查询。指南返回所依据的桌面版本、匹配状态或操作及对应画布位置。编号来自其他版本时说明原版本和当前指南版本，未匹配时保留原报错并说明查询结果。要执行某项操作，沿用用户另行给出的委托及当前授权。[查询工具](../agent/context/user-interface-guide.mjs)

## 从示例走通第一次接入

解压开发者 ZIP，进入其中的 `studio-tool-integration` 目录。以下命令需要 Node 22.13 或更高版本以及 Git，会在相邻目录生成一个带真实 Git 提交的小型 CPU 工具包。

```powershell
node scripts/create-cpu-reference.mjs --output ../cpu-worker-reference-package
node scripts/check-manifest.mjs ../cpu-worker-reference-package/tool.json
```

1. 在 AIMatterLab 打开「工作区 → 算力与管理 → 第三方工具包」，点击「选择并检查工具包」，选择刚生成的 `cpu-worker-reference-package` 目录。核对源码提交和声明后点击「登记此工具包」。再次打开桌面，仍可查到同一工具版本。
2. 在当前会话连接所选 SSH 资源的 Linux 作业服务。在「配置真实执行环境」中选择已登记的 Python 3 环境，生成配置计划。核对本次配置的命令、输入与检查条件，确认后执行，并从这次配置的回执读取结果和执行技能。
3. 在 AIMatterLab 源码根目录可以对同一份交付包重复下面的工程验收。将示例包路径换为 WSL/Linux 的绝对路径。脚本在仓库忽略的 `.studio/` 下新建独立运行目录，启动真实本地 worker，检查配置、安装、执行产物、重启恢复和权限。

```bash
node scripts/tool-configuration-integration.mjs --repo-root "$PWD" \
  --reference-package /path/to/cpu-worker-reference-package \
  --evidence-root "$PWD/.studio/third-party-reference" --python /usr/bin/python3
```

0.1.0 支持按 `tool.json` v1 登记外部开发者的工具定义。上述自动安装与执行示例使用随版本交付的固定串行 CPU `installation.check` 适配器。接入新的运行方式时，需实现相应适配并验证它在目标环境的产物。

### 托管 Snakemake 工作流

从开发者 ZIP 的 `studio-tool-integration` 目录执行以下命令，生成带固定源码提交的两步数列分析工具包。

```powershell
node scripts/create-snakemake-reference.mjs --output ../snakemake-series-package
node scripts/check-manifest.mjs ../snakemake-series-package/tool.json
```

在「工作区 → 算力与管理 → 第三方工具包」检查并登记目录。配置支持便携工具的托管 SSH 作业服务时，分别选择 `series.preview` 或 `series.run` 及其样例，在目标资源绑定有 Snakemake 的 Python，把 `Snakefile` 列入支持文件。预览和执行各有原始作业回执，规则使用父作业分配的一颗 CPU。分析产物记录均值、样本数、读取字节数和输入摘要。独立终端也可用同一注册版本和已授权的环境按[工具手册](skills/studio-tool-integration/assets/snakemake-series/manual.md)运行。

## 工具接入 skill

入口：[studio-tool-integration](skills/studio-tool-integration/SKILL.md)。

这份接入指导 skill 指导 Agent 与软件开发者协作，保留原软件的仓库布局，在工作空间中生成一个 `工具名-package` 交付包。包内包含原软件的 Git 仓库、用于操作该工具的交付 skill 和标准测试重定向入口。交付格式见 [交付指南](skills/studio-tool-integration/references/deliverables.md)。

它用于开发者的软件接入工作，与 AIMatterLab 中用于日常计算规划和执行的科学 skill 分开存放。可直接分发整个 skill 目录或 [ZIP](skills/studio-tool-integration.zip)；完整 schema、纯声明校验器、注册约束、引擎契约副本和小型 CPU 工程示例均在目录内，不需要访问 AIMatterLab 仓库才能理解交付格式与内部声明契约。

仓库维护者在更新接入契约后，先运行 `node scripts/sync-tool-contracts.mjs` 同步源文件，再用 Python 3 运行 `scripts/package-developer-kit.py` 生成 ZIP。CI 使用 `--check` 只读核对 ZIP 与源文件。[生成脚本](../scripts/package-developer-kit.py)

真实支持跨工具接口时，按 [联用接口与运行环境交付](skills/studio-tool-integration/references/runtime-composition.md) 提供接口、加载模式、依赖与最小联合用例，重点包括力场—MD 和增强采样—MD。开发者交付事实和使用指导；AIMatterLab 为用户所选完整组配置兼容环境并验收，三方组合不能由两个配对测试推定。当前使用既有 `guidance.configuration` 和测试映射承载联用材料，不新增 v1 机器字段；自动解析和配置科学工具组仍待实现。

## 内部工具（AimLab Tools）声明

AimLab 自研工具（例如 GPU-Sampling）不按第三方 `<id>-package` 交付，而是在工具自己的仓库主工作分支维护 `aimlab-tools/`：机器可读 `manifest.json`、交付 `SKILL.md`、精简 `manual.md` 和 `tests/` 测试映射。声明与源码 commit 一起提交，AIMatterLab 按候选 commit 执行接入检查。内部标准见 [AimLab 内部工具声明与接入检查标准](../docs/aimlab-tools-internal.md)；随接入 skill 分发的自包含约定（目录、manifest、中立生产契约、token、测试与检查要求）见 [AimLab 内部工具约定](skills/studio-tool-integration/references/aimlab-tools.md)。

内部声明必须按随 skill 分发的 `references/engine-contracts.json` 书写：`manifest.id` 必须等于所声明引擎的 `aimlab_tool_id`（当前为 `gpu-sampling`、`pygas`、`pydyn`、`hotpp`）；`operation.command` 必须逐项绑定契约的 `declaration_tokens`（包括可选参数 `validation_history`、`kernel_capacity` 等 token）；可选参数默认值来源只能引用随附契约条目（如 `references/engine-contracts.json#/engines/bias.validate`）或工具仓库内相对路径，不得引用 AIMatterLab 内部路径（`backend/worker`、`backend/main`、`contracts/tools`、`desktop/`、`frontend/`、`agent/tools`、`studio_worker/`）。生成或更新 `aimlab-tools/` 时只允许修改工具仓库的 `aimlab-tools/` 目录，工具仓库其他文件保持既有默认分支内容不变。

检查命令（只读；不安装、不执行测试、不注册 AIMatterLab）：

```powershell
node scripts/check-aimlab-tools.mjs --repo <工具仓库> --commit <sha> --out <新报告文件>
node scripts/check-aimlab-adapter-conformance.mjs --repo <工具仓库1> --repo <工具仓库2> ... [--allow-pending] [--out <新报告文件>]
```

`check-aimlab-tools` 校验声明、路径闭包与测试映射，并扫描 `aimlab-tools/**` 文本、拒绝 AIMatterLab 内部路径引用。`check-aimlab-adapter-conformance` 对照生产声明与引擎契约检查必需输入/参数、`declaration_tokens` 覆盖和工具身份；没有内置引擎契约的功能记为 `pending_adapter`，默认不通过（退出码 1），只有显式 `--allow-pending` 才豁免。

替换内置 adapter 前，可在 Linux/WSL 中用以下命令逐例复现声明绑定 argv 与内置 adapter argv 的对比（`--repos-root` 指向含 GPUMD、pygas、pydyn、hotpp、torchnep 检出的目录）：

```bash
python3 scripts/check-aimlab-parity.py --repos-root <目录> [--out <新报告文件>]
```

检查通过只表示声明与文件闭包一致（`installation` / `tests` / `release` 仍为 `not_run`）；真实安装和声明测试通过后才进入放行与登记。接入测试只验证用户运行环境和声明计算的可运行性，不做代码正确性回归。

## 开发者接入与用户配置

| 阶段 | 面向谁 | 工作与产物 |
| --- | --- | --- |
| 工具接入 | 软件开发者及其 Agent | 保留原仓库布局，交付真实接口、联用约束、使用 skill 和最小用例，记录声明流程的实际验证范围 |
| 工具配置 | 工具使用者及其 Agent，由 AIMatterLab 承接 | 核对所选完整依赖组，划分运行单元，在真实资源上配置兼容版本化环境并完成对应联合测试，生成执行 skill |
| 日常执行 | 工具使用者及其 Agent | 使用执行 skill 操作已配置的工具，读取实际任务进度和结果 |

交付 skill 包含如何安装、测试和操作工具，使用包内相对路径及通用环境要求；开发者的验证结果不代替用户环境的真实配置。执行 skill 根据用户现场的安装、环境及测试结果生成，保存在用户私有运行配置中。

后端依据真实 worker 激活事实封存相应版本的交付、安装和配置指导，日常读取自足执行快照。明确的 configure/repair/update 人工操作才可按当前 owner、lease、版本、revision、资源和期限开放必要前置材料；失效配置仍保持封存。当前真实自动配置闭环仅支持固定串行 CPU worker 工程 reference，通用科学工具的安装/运行适配须另行实现验证；受控读取门不等同任意 shell 的全局文件系统隔离。

## 使用方式

将整个 `skills/studio-tool-integration` 文件夹提供给 Agent，保留 `references`、`scripts` 和 `assets`，让 Agent 先读取 `SKILL.md`。Agent 读取开发者指定的软件仓库，将接入材料写入交付包中原仓库之外的位置，通过相对路径引用原有接口、说明、测试和资源。

接入指导 skill 是生成工具交付包的指南；生成的交付 skill 是包内的 `SKILL.md`，用于指导后续 Agent 安装、使用和测试该工具。两者用途不同。

可以使用以下请求，并填写实际仓库、功能和授权范围：

```text
请读取 studio-tool-integration/SKILL.md，将我指定的软件整理为 AIMatterLab 工具。
软件仓库：填写实际位置或来源。
交付包位置：填写工作空间中用于保存工具名-package 的位置。
接入功能：填写本次需要纳入工具的功能；请先核对现有实现。
安装和测试：填写允许使用的环境、资源及执行范围。
请保留原仓库的源码和文件布局，生成 tool.json v1、交付 skill 和工具名-tests 测试重定向目录，
并记录安装及各项功能的测试结果、未通过原因和剩余缺项。
```

`工具名` 为占位名称。原软件不必按 AIMatterLab 的目录示例重新组织文件。`工具名-tests` 提供统一总介绍和各功能测试入口，重定向到包内原仓库的实际位置；缺少的说明或最小测试可以在交付包中补充。所有测试资源须在整个交付包内可取得，允许位于原仓库中。

机器字段、默认值、额外文件约束和注册方式见 skill 内的 [注册与版本契约](skills/studio-tool-integration/references/registration.md)。模型或大型测试数据可放包外层并声明 resources，不要求原作者将它们放进 Git。声明校验命令只需支持 JSON import attributes 的 Node 22.13+；示例生成器另需 Git，实际执行示例才需 Python 3。

## 仓库更新

源码、原有测试和资源继续按原作者的 Git 仓库维护。交付 skill 记录对应仓库提交和文件映射；同步仓库后核对这些映射、安装说明和环境要求，再运行相应测试并记录结果。原仓库中的路径或接口改变时，更新包内重定向和交付说明。

接入材料可以独立维护，不要求原作者将它们写入源码目录。AIMatterLab 不自动 pull；候选仓库更新后同步 tool.json 中的真实提交、重定向和指导，再检查/测试并显式注册更新。包版本是源码提交、manifest 与资源闭包的内容身份；已登记快照与旧任务保留，不能原地替换其程序。

## 验收范围

工具定义和测试材料齐备，与开发者实际安装、功能及声明流程测试通过分别记录。`schema_checked` 和 AIMatterLab `definition_checked` 分别证明声明检查、真实 Git/文件闭包检查；注册记录的安装及测试仍为 `not_run`。若缺少测试环境或资源，保留 failed/blocked/not_run 及原因，不把文档/注册完成视为接入通过。开发者接入通过与用户真实环境配置通过分别记录。

将软件整理为合格工具，不会自动为 AIMatterLab 新增运行适配器或界面入口。如还需要修改 AIMatterLab 的工具注册、worker 或前端，应依据其实际接口另行实施和验证。
