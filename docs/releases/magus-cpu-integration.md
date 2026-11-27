# MAGUS 六项功能接入验收（未发布）

## 2026-11-27：移植到官方 v0.2.9

本地分支 `integration/magus-cpu-v0.2.9` 从官方 `v0.2.9`（`52da92a7c20021bb024e7c46f034e064ae6f9d26`）建立，移植了原提交 `52ffd2d`。两版使用同一 MAGUS 候选提交 `eff10ec6`。本次未打包，官方 0.2.9 安装包不包含这些改动。入口与输入见[使用指南](../magus-local-cpu.md)。

| 本次复测 | 结果 | 观测 |
| --- | --- | --- |
| 声明与工作台目录 | passed | 六项原生命令均匹配，0 项待接入。软件目录返回本地候选及六个功能，不给出未发布提交的远端手册链接；在集群安装 MAGUS 和运行 MAGUS 是两个不同的入口。 |
| 本地 WSL 作业 | passed | 9 个真实 CPU 用例均取得终态和产物。Li 种子按序生成 56、64 原子的两帧；搜索的 4 个候选全部配对；错误解释保留原生退出码 1。 |
| 生成 → EMT | passed | 本地、模拟 Slurm、模拟 LSF 均传递 3 帧 Al。对比生产者运行 ID 和输入文件摘要；本地轨迹为 3131 字节，SHA-256 为 `cdc8ded945c436f2651db5207fe3408b0a7cf514c8d254fb7a3b85d64bb41f78`。 |
| 队列模板与授权 | passed（模拟调度） | 两种调度器各通过 7 个模板测试并各完成两节点工作流。分配脚本运行真实 MAGUS；没有连接外部集群。无授权项目不能用本地 MAGUS 登记代替远端队列授权。 |
| 桌面入口 | passed | 源码版 Electron 的 8 项检查通过，覆盖来源登记、显式项目授权、MCP 草稿和经桌面确认的 `doctor` 提交与收集。独立浏览器回归另核对：选择远端测试模板只填写当前资源的表单；点击复核只创建草稿，不启动安装或队列作业。 |
| 工具首页与同级入口复核 | passed | 在隔离 Electron 窗口从「计算与建模」找到 MAGUS，未选择项目时可查看六项功能并展开登记面板。选定本地测试项目后，逐一打开六份草稿，核对引擎、项目与 CPU 字段。另从常用工具和工具关系图返回 MAGUS，打开生成后计算的任务计划。共 4 个桌面交互场景通过，包括分子动力学常用入口、哈密顿量入口和队列模板的对照用例。此次只改桌面入口与计划模板，没有重跑科学作业。 |
| 本轮目录与计划回归 | passed | 118 项定向 Node 测试、TypeScript、源码引用及文档链接检查通过。隔离窗口的截图和结果保存在 `.studio/magus-acceptance/directory-v029-20261127-final`。 |
| 移植时的定向工程回归 | passed | 204 项 Node、48 项 Python 测试通过；TypeScript、Vite 渲染器构建、契约镜像、内置指导的 19 条源码引用和文档链接通过。 |
| 唐楼、其他生产集群、发布包、GPU/DFT 与物理收敛性 | not_run | 本次没有向生产队列提交作业。上述回执不能替代所选真实资源上的测试。 |

本次使用文末的同一组复测命令，输出目录与上一轮分开。原始本地与调度器测试分别保存在验收目录 `magus-v029-port-20261127` 的 `worker-1`、`local-graph-1`、`slurm-1`、`lsf-1`；源码桌面回执保存在忽略目录 `.studio/magus-acceptance/native-v029-1127-1`。

## 2026-11-24：原 0.2.2 基线的验收

AIMatterLab 基线为 `v0.2.2`（`8fbfb13`）。MAGUS 为本地 `magus-aimatterlab` 的 `eff10ec6c1edf641b57fc320883f01ae21b51e5c`，包括上游 `master` 的 `e00ec1b3ba4dfe2ca512ab995f318ec4a331a65c`。此次未发布安装包。使用方法见[本地和队列操作指南](../magus-local-cpu.md)。

| 范围 | 结果 | 验证内容 |
| --- | --- | --- |
| 源码声明、适配契约 | passed | 从候选 Git 提交检查 6 个功能、6 组上游用例、21 个声明文件。6 个命令契约全部通过，无待接入项。清单 SHA-256：`abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db`；声明文件集合摘要：`094ff4351f1b0536554955abbdf8a58d2098e0b7439f7a989f2ff57d87a24fbd`。 |
| 本地 Worker | passed | 在独立 WSL 作业服务登记现有 Python 环境，仅在测试项目授予六项功能；准备、校验、提交、按运行 ID 收集产物。9 个真实用例通过，见下表。 |
| 生成 → 计算 | passed | 本地、模拟 Slurm 和模拟 LSF 分别独立生成 3 帧 Al 并执行 EMT 单点。每次下游收到的轨迹 SHA-256 和上游输出一致，核对了上下游运行 ID、帧数、各帧组成以及有限的能量和力。三次为独立随机生成，不要求三份轨迹相同。 |
| 队列模板 | passed（模拟调度） | Slurm、LSF 各执行 7 个最小测试：六个原生命令，另含 `generate` 的种子模式。通过正常配置、测试和激活接口，先取得作业 ID，再运行该次分配脚本。每个调度器随后各执行上述两节点工作流。科学程序实际运行，提交和队列管理使用测试替身。 |
| 源码版原生桌面 | passed | 在隔离 Electron 配置和 WSL 服务上，完成 8 项检查：生产 preload 隔离、连接、选择固定 Git 源、取消核验、确认核验、项目显式授权、MCP 准备草稿并拒绝未授权引擎、桌面复核后仅提交一次 `doctor` 并读回报告。使用 DOM 事件和受控对话框选项，无模型 API。 |
| 定向工程回归 | passed | 144 项 Node 测试、44 项 Python 测试。覆盖源码/契约、资源授权、草稿、运行与工作流、既有私有工具和调度器。TypeScript 检查、Vite 源码渲染器构建、契约镜像与内置指导读取检查通过。 |
| 唐楼及其他生产集群、外部 DFT/ML 势、GPU、物理收敛性、发布包 | not_run | 没有连接生产集群或提交生产作业。临时测试环境不是用户已有项目的登记环境；发布、部署、项目授权互不替代。 |

## 本地 CPU 观测

WSL Ubuntu 24.04，Python 3.10.21，MAGUS 2.5.0，ASE 3.29.0，NumPy 2.2.6。临时虚拟环境使用已安装的科学依赖，MAGUS 从干净的固定 Git 源 editable 安装；记录了 `gensym` 的 `2f4e050` 构建和 `nepdes` 扩展的实际路径与摘要。

| 命令 | 原生退出码 | 实测结果 |
| --- | ---: | --- |
| `generate`，随机，1 / 2 个进程（两例） | 0 | 各生成 3 帧 Al，检查晶胞和坐标。 |
| `generate`，Li 主客种子，2 个工作线程 | 0 | 省略 `-n`，按 `[3,2]`、`[3,4]` 输出 56、64 原子的两帧；周期元数据与配置顺序一致。 |
| `calculate`，EMT 单点；EMT → LJ 弛豫（两例） | 0 | 各返回 1 帧。能量和力为有限值，输出组成与输入相符。 |
| `search`，一代 EMT，启用主客识别 | 0 | 正常终止，末代 4 帧。选择记录完整，历史中有 4 个候选、0 个未配对帧；未将结构分类结果当作稳定性证据。 |
| `validate generate` | 0 | 原生 `passed` 预检报告；不生成结构。 |
| `doctor --scheduler none` | 0 | 原生环境报告；不接触外部调度器。 |
| `explain-error`，缺模块日志 | 1 | 原生 `matched`，保留退出码 1；单测另检查未匹配不能报告命中。 |

## 复测

在具有此候选提交的干净 Linux 克隆和虚拟环境中运行；每次使用新的测试输出目录。`<声明报告>` 使用 `node scripts/check-aimlab-tools.mjs --repo <MAGUS> --commit <完整提交号> --out <报告>` 生成。

```sh
python scripts/magus-cpu-smoke.py --source-report <声明报告> --repo <MAGUS> --output <新目录>
python scripts/magus-workflow-smoke.py <上述通过的目录> <新的本地工作流目录>
python scripts/magus-queue-smoke.py <新的Slurm测试目录> --family slurm
python scripts/magus-queue-smoke.py <新的LSF测试目录> --family lsf
```

每套独立测试均保存 JSON 回执。此次本地轨迹传递的 SHA-256 为 `c4b345e7c5081fbed37382c7e7bfcd25fab65f12d4e9d3fdac671f80d3276b6b`（3126 字节）。Slurm、LSF 测试工作流的对应摘要分别为 `f27e197a13f3c130498fa189eabdab5f5d0d48330d2345011ee1b5eb69697f37`、`04849cc732cd841d832de6a8c4fbfc6bd46d5fbf3d918ef121171d57f41db387`。原始轨迹、运行标识和服务配置不纳入源码库。
