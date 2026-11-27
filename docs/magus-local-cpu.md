# 在 AIMatterLab 中运行 MAGUS

工作台提供六个 MAGUS 功能：生成块体结构（bulk structure）、计算已有结构、搜索稳定结构，以及 `validate`、`doctor`、`explain-error` 三个诊断入口。这里的科学计算支持 CPU 上的串行 EMT 和 Lennard–Jones 势。工作台不会把 DFT、机器学习势或 GPU 请求替换为 EMT。

本指南适用于基于官方 `v0.2.9` 的本地集成分支 `integration/magus-cpu-v0.2.9`。官方 0.2.9 安装包不包含这些入口。

打开「工具与资源 → 计算与建模 → MAGUS 结构生成与搜索」。没有选择项目也能查看六项功能，或展开「内部源码声明与 MAGUS 环境」。连接本地 WSL 并选定计算项目后，点击功能名会打开对应的输入草稿。需要连续运行时，选择「用 MAGUS 生成并计算晶体结构」编写任务计划。

## 本地 WSL：登记一次，从草稿或工作流运行

1. 在 WSL 中准备干净的 MAGUS Git 检出、该版本的子模块和独立 Python 虚拟环境，按检出中的 `aimlab-tools/install.md` 安装为 editable。此轮接入的是 `magus-aimatterlab` 的本地提交 `eff10ec6c1edf641b57fc320883f01ae21b51e5c`，已合入上游 `master` 的 `e00ec1b3`；**远端同名分支尚不含此提交**。有此提交的本地克隆可用于登记，不要在正在运行作业的环境中原位升级。
2. 连接本地作业服务。在「工具与资源 → 技能库 → 内部源码声明与 MAGUS 环境」中选择仓库根目录（可从 `\\wsl.localhost\<发行版>\…` 选择）。确认提交，登记源码，再选择声明版本，填写该环境的 `bin/python` 绝对路径，点击「核验并登记已有环境」。`observed` 表示解释器、软件导入和源码已核对，功能测试另行记录。
3. 在「设置 → 计算权限 → 计算项目」选择已有环境、输入目录和实际需要的 `magus.*` 功能。新项目默认不勾选这些功能。`gpu: 0` 是本地 CPU 请求的兼容字段，不占用显卡。
4. 独立作业可以让 Agent 准备草稿，例如「用项目 X 和环境 Y 的输入生成 3 个 Al 结构，先不提交」。从运行记录打开草稿，核对实际文件并选择执行。明确委托提交时也可走已有项目授权的 `submit_run`；只要求准备或检查时不提交。多步任务可在任务规划中一次核对文件连接、各节点参数和环境。

## 每项功能读取和产生什么

下表为**运行目录内的文件名**，每个文件分别映射到一个经项目授权的真实源文件。不要把整个目录路径当作一个输入文件。

| 功能 | 输入和控制量 | 完成后检查 |
| --- | --- | --- |
| `magus.generate` | `config.yaml`，可选 `formula-pool.txt` 或主客种子 `seed.vasp`；`workers` 为 1 或 2 | `gen.traj`：逐帧检查晶胞与有限坐标。普通随机生成不填 `number` 时为 10 帧；带种子时按 YAML 中的比例顺序各生成一帧。 |
| `magus.calculate` | `config.yaml`、`structures.traj`、各计算阶段 YAML；`mode: scf` 为单点，`relax` 为弛豫 | `out.traj`：返回输入帧数和组成，逐帧检查能量（eV）和力（eV/Å）。 |
| `magus.search` | `config.yaml`、各计算阶段 YAML、可选 `formula-pool.txt` | 搜索日志、各代轨迹和选择记录；`search-results.json` 索引记录文件摘要。对启用主客识别的小搜索还保存候选结构、亲代和选留历史。 |
| `magus.validate` | `config.yaml`；选择 `generate`、`calculate` 或 `search`；计算需 `structures.traj`，按目标提供模板 | `report.json`：原生预检结果及 findings，不执行相应计算。 |
| `magus.doctor` | 不需输入文件 | `report.json`：环境观察。本地和队列 CPU 模板使用 `--scheduler none`；它不探测队列权限。 |
| `magus.explain-error` | `log.txt` | `report.json`：已知错误命中为 `matched`，保留原生退出码 1；未命中不伪装为成功诊断，不尝试修复。 |

计算或搜索应在 `MainCalculator` 中写明 `calculator: emt` 或 `lj`、各阶段不同的 `jobPrefix` 和 `mode: serial`，相应文件暂存为 `inputFold/<jobPrefix>/emt.yaml` 或 `lj.yaml`。多阶段模板一一对应。轨迹使用 ASE 格式，长度单位 Å。

**主客结构（host–guest structure）：** 给 `seed.vasp` 提供无约束、单元素的块体 POSCAR。`OffspringCreator.guestperiod.ratios: [[3,2],[3,4]]` 对随源码提供的 Li 种子生成 56、64 原子的两个公度近似结构。若显式给 `number`，必须与比例数一致。省略 `HGDectector` 且显式指定主客算子时自动启用；整数 `0` 关闭、`1` 开启。仅带种子的定向生成需要识别开启。

**连接两个节点：** 将 `magus.generate` 的输出端口 `structures` 接到 `magus.calculate` 的输入端口 `structures`；给两节点分别绑定 `config`。每份计算器模板在工作流中使用 `template-<jobPrefix>-<emt或lj>` 文件端口，例如 `template-EMT-emt`。工作台冻结上游运行 ID、输出端口和 SHA-256，后续节点从该轨迹读取，而不是按同名文件猜测。结果面板中的文件检查不评价收敛性或势函数精度。

## SSH 计算资源：在所选队列上单独测试

在已确认的计算资源工作区打开「接入其他软件 → 手动填写工具配置 → MAGUS CPU 测试模板」。模板只填写定义，不会自动安装、提交、激活或授权。队列登记的 Python 必须能导入上述固定检出的 MAGUS，计算节点须能读取该源码、已安装的作业服务文件及 Python 环境。没有该版本时先准备软件，不要用另一个节点的成功回执代替。

选择普通生成、种子生成、计算、搜索或三个诊断模板之一。核对项目、队列、CPU 数、时长和输入；计算模板需要一个实际可读的 Al 轨迹，种子模板需要 Li POSCAR，可将示例路径替换为已授权文件。确认后在分配的节点运行最小测试。只有该次测试和输出检查通过才会出现 `private.magus-…` 激活记录。项目另行授权后可在任务图中使用，例如 `private.magus-generate → private.magus-calculate`；这两个节点的 `structures` 端口格式都是 `ase-traj`。队列、环境或输入变动时重新核对。远端回执保留 `native_exit_code`，因此诊断命中可以区分于计算退出成功。

本轮队列测试使用本地 Slurm、LSF 模拟调度器执行实际程序，没有连接生产集群。唐楼必须在其实际环境取得独立的队列回执后，才能报告该资源可用。
