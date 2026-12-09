# 在 AIMatterLab 中运行 MAGUS

**0.3.7 集成版：** 首页「MAGUS 结构生成与搜索」可以离线编辑输入模板，在当前桌面会话中保留修改，或导出 JSON。执行请使用已关联计算项目的会话，在明确选择的 SSH 资源中按已授权配方准备、审阅并提交。下文的本机执行和 WSL 登记示例属于 0.3.5 及更早版本；0.3.7 不启动本地作业服务，也不会将旧作业迁到 SSH。

全部计算器可用[共用原生配置入口](<magus-native-route.md>)准备本地／授权 SSH 的计算和搜索草稿；该入口已接入代码，运行验证后置。

第一次试用可从[首批人工试用：生成、计算、搜索、训练与 SSH](magus-manual-pilot.md)开始。选择计算器前可查看[计算器与连接器的实测范围](magus-calculator-status.md)。

<a id="magus-fit"></a>

### DeePMD / MACE：从项目标签训练新势（可人工试用，尚无实算记录）

本地打开 `magus.calculate → 按环境绑定外部计算器`，选择「DeePMD · 从标签训练新势」或「MACE · 从标签训练新势」。选择 CPU 或项目获准使用的一张 GPU。先登记该环境的 `dp` 或 `mace_run_train`；该程序必须来自与 MAGUS 相同的 Python 环境。SSH 资源另需 `bwrap`，在「配置资源工具」中选择对应的 `MAGUS · dp-otf / mace · train · CPU / CUDA`。**配置测试本身也会训练**；使用小样本并核对训练长度。配置通过并授权后，再从「运行 MAGUS 作业」为科学项目选择自己的输入，不沿用配置测试的数据。

| 选择 | 输入（项目文件） | 成功后检查 |
| --- | --- | --- |
| DeePMD `dp-otf` | `fit.yaml`、`labels.traj`（三维周期 ASE 结构，已标注总能量、原子力和应力） | `trainer.log` 中的训练及冻结步骤；`graph.pb`、实际的 `input.json`、`potential-fit.json` 中的元素顺序和输入／产物哈希。 |
| MACE `mace` | `fit.yaml`、`train.xyz`、`valid.xyz`（非空且独立选择，推荐使用工作台标签划分导出的 extxyz，保留 energy、forces、stress） | `trainer.log`、实际的 `mace_train.yaml`、训练模型 `mace_fit.model`、供原生插件重载的 `mace_pot.model`、描述符模型 `mace_desc.model` 和 `potential-fit.json`。 |

例如用一小份硅数据检查接口时，DeePMD 的 `fit.yaml` 可以写为：

```yaml
type_map: [Si]
seed: 19
batch_size: 1
cutoff_A: 5.0
steps: 10
```

MACE 将最后一行改成 `epochs: 1`；按实际训练数据修改元素。两种训练都从头开始，不传初始权重。使用 eV、Å 和拉伸为正的 ASE 应力（eV/Å³）。短程训练只用于核对程序、数据和产物，不衡量势的预测精度。完成后在本地运行详情点「收集产物」，或在 SSH 科学作业下点「回收结果」，先看日志再打开训练报告。程序失败时保留本次 `trainer.log`，不改用其他训练器。当前单个输出限 128 MiB，SSH 默认一次回收总量也限 128 MiB。

### `dp` / `dp-noselect`：用已有 DeePMD 势做单点或弛豫（代码接入，待实测）

本地选择「按环境绑定外部计算器 → DP 或 DP-NOSELECT」和 CPU／CUDA；在授权 SSH 项目选择对应的 CPU 或单 GPU 作业。输入是 `config.yaml`、三维周期结构 `structures.traj` 和 `inputFold/DP/model.yaml`。模型卡只填 `model`（资源登记的编号）与 `sha256`（冻结图的实际 SHA-256）。图文件保留在资源上，不从项目加载可执行模型，不自动下载。

```yaml
symbols: [Si, O]       # 与实际图内 type_map 一致，顺序也必须相同
MainCalculator:
  calculator: dp       # 或 dp-noselect
  jobPrefix: DP
  mode: serial
  pressure: 0         # GPa
  relaxLattice: true  # 弛豫时使用；单点请删除此项
```

**登记模型**：在计算环境登记同一解释器的 `dp` 可执行文件；SSH 还需 `bwrap`。由资源管理员在该可执行文件旁维护 `<文件名>.models.json`：`schema` 为 `aimatterlab-deepmd-tf-v1`，`program_sha256` 为可执行文件的实际指纹，`versions` 写明 `deepmd-kit` 和 `tensorflow` 的实际版本。`models` 按编号列出各图的绝对 `path`（`.pb`）、`sha256` 和有序 `type_map`。只登记来源可信且允许当前项目使用的图。此入口不调用 `dp train`。

结果表给出能量、最大原子力和模型求值次数。应力 / stress 用 `−sym(virial)/V`，焓 / enthalpy 用 `(E+PV)/N`。`dp` 允许 `nEnsemble: 1…32`，只支持 `keepProb: 1`；同一图重复求力得到的标准差不评估模型泛化误差。原始结果包含逐原子的类型编号、力和完整维里张量；弛豫另保留逐帧优化轨迹、日志和优化器终止原因。GPU 作业要求在运行记录里识别实际 GPU 算子，仅检测到显卡不足以判定完成。

### `confine`：一维或二维受限结构的单点与弛豫（代码接入，待实测）

**资源端**：登记带受限势补丁的 VASP 可执行文件，程序名为 `vasp_confine`；SSH 队列同时登记 `bwrap`。在实际可执行文件旁放置 `<二进制文件名>.confine.json`。其中 `schema` 为 `aimatterlab-confined-vasp-v1`，`patch` 为站点补丁版本名，`program_sha256` 为该二进制的 SHA-256，`potentials` 按 PAW 标签列出 `{"path":"/站点授权路径/Si/POTCAR","sha256":"实际文件的 SHA-256"}`。清单和文件由拥有许可证的资源管理员维护。不上传 PAW 库，不从项目输入接受执行命令或赝势目录。此声明标识站点选择的程序，并不能独立证明补丁物理实现正确。

**项目端**：本地选择 `MAGUS → 按环境绑定外部计算器 → CONFINE`；SSH 独立项目选择获准使用的 `MAGUS calculate · confine`。提供结构轨迹、配置和 `inputFold/Confine/INCAR`。例如：

```yaml
symbols: [Sn, Se]
formula: [1, 1]
structureType: confined_1d
MainCalculator:
  calculator: confine
  jobPrefix: Confine
  mode: serial
  ppLabel: ['', '']
  LJ_D: [1.831, 1.191]
  LJ_A: [7.007, 5.821]
  LJ_W: [11.395, 9.953]
```

这三组数值来自固定版 SnSe 一维示例，仅用于说明 `symbols` 顺序。输入用无约束的三维周期盒；`confined_1d` 沿 c 轴（`OPTCELL=001`），`confined_2d` 在 ab 平面内（`110`）。当前接入非自旋极化的 PBE；INCAR 显式给出 `GGA=PE`、`ENCUT`、`ISMEAR=0` 或 `-1`、`ISIF=2` 或 `3`。单点用 `NSW=0`；弛豫用正的 `NSW` 和 `IBRION=1/2/3`。每行一个设置，勿自行写入 `PSTRESS` 或 `LJ_*`。每个阶段以实际 POSCAR 元素顺序写入对应的 PAW 和受限势参数。归档可查看原生 INCAR、POSCAR、KPOINTS、OPTCELL、OUTCAR、EIGENVAL，不含 POTCAR。结果页区分采样直接／间接能隙；有部分占据时不显示带隙。此入口不做结构搜索。

### `dp-otf`：从已标注轨迹导出 DeePMD NPY 数据（代码接入，待实测）

在本地 `magus.calculate` 选择「按环境绑定外部计算器 → dp-otf · DeePMD 数据导出」；独立授权 SSH 项目选择 `dp-otf · updatedataset · fresh` 或 `append`。两者调用固定版 `OTFDPCalculator.updatedataset`，需要计算环境已安装可用的 `dpdata`，不需要 DeePMD 模型或训练程序。给项目提供 `labels.traj`（已有能量、力和应力标签的无约束三维周期结构）和如下 `dataset.yaml`：

```yaml
type_map: [Si, O]   # Si = 0, O = 1；按本项目预期的类型编号填写
stress_unit: eV/A^3
```

追加时再绑定 `previous/data.traj`，可以使用上次导出的累计轨迹。输出包括新的累计轨迹、按组成分目录的 `deepmd-npy.zip`，以及 `dataset-frames.json`。在索引 `files` 中，每行依次为来源文件、从 0 开始的源帧号、输出原子到源原子的编号列表。相同输入帧可重复出现，不去重。NPY 中的能量单位为 eV、力为 eV/Å；维里张量 / virial（eV）按 `−Vσ` 从拉伸为正的 ASE 应力换算。固定版插件先转为 float32，再交给 `dpdata` 写出；输出精度不能视为原始双精度。按组成分目录不等于划分训练集、验证集和测试集。

### MACE / MatterSim：从已有标签准备训练数据（代码已接入，待实测）

在本地 `magus.calculate` 的「按环境绑定外部计算器」中选 `MACE · 训练数据划分` 或 `MatterSim · 训练数据划分`。授权 SSH 项目在「运行 MAGUS 作业」选择对应插件的 `updatedataset · fresh`（新建）或 `updatedataset · append`（追加）。计算环境须能导入该 MAGUS 插件；不需要势文件、训练脚本或 GPU。两个入口执行同一原生插件方法，不运行 `magus calculate` 的能量计算分支。

项目绑定 `labels.traj` 和 `dataset.yaml`，可逐文件选择或使用项目清单。轨迹取三维周期、无约束结构（最多 1000 帧，单帧最多 256 个原子），每帧须已有总能量（eV）、原子力（eV/Å）和拉伸为正的 ASE 应力（eV/Å³）。不从压力或维里张量猜测应力单位。以下配置将新增结构打乱后分到 train / valid / test：

```yaml
stress_unit: eV/A^3
seed: 19
split_ratios: [8, 1, 1]
train_mode: all
```

追加时再绑定 `previous/all_train.xyz`、`previous/all_valid.xyz`、`previous/all_test.xyz`，使用上次导出的累计 extxyz（空组可用零字节文件）。`new_*.xyz` 只含本次新增，`all_*.xyz` 是追加后的累计集，`train.xyz`、`valid.xyz`、`test.xyz` 是本次供训练程序使用的文件。`new` 模式只用新增帧；`all` 使用累计帧；`mix` 可设 `mix_ratio`，训练和验证从**已追加的累计集**抽样后再拼入全部新增帧，故同一源帧可能出现两次，测试集取全部累计帧。帧数来自原生打乱、取整和切片，少量样本时会有空组。分组不按结构家族去重，不能据此认定测试集独立。

结果显示每组新增、累计、实际使用和重复行数。`dataset-frames.json` 以输入文件名和从 0 开始的帧号记录每个导出文件的行序。数据准备不生成模型、误差指标或新的参考标签。

### CASTEP：周期结构单点与几何优化（代码已接入，待实测）

在本地独立计算中选择外部计算器 `CASTEP`，或在已授权的 SSH 项目中选择 `MAGUS calculate · castep`。目标环境须已登记有许可的 `castep` 程序，并安装兼容的 ASE CASTEP 接口。项目提供三维周期、无约束的元素结构；本入口不读取计算节点的默认赝势库，也不生成或下载赝势。示例是硅的输入格式，不是经过收敛验证的参数：

```yaml
symbols: [Si]
formula: [1]
MainCalculator: {calculator: castep, jobPrefix: Castep, mode: serial, kpts: [3, 3, 3], cut_off_energy: 400, xc_functional: PBE, pspot: 00PBE, suffix: usp}
```

在 `inputFold/Castep/` 绑定 `settings.param`、与目标程序版本对应的 ASE `castep_keywords.json` 和 `Si_00PBE.usp`。多元素体系用项目输入清单为每种元素各绑定一个 `元素_势族.后缀` 文件；支持 `usp`、`UPF` 和 `recpot`。参数卡至少写 `calculate_stress: true`；可另设 `max_scf_cycles: 100`、`elec_energy_tol: 1e-6 eV` 等数值控制。几何优化另支持 `geom_max_iter`、`geom_method`（BFGS 或 LBFGS）、能量、力、应力及位移容差。截断能（eV）、三维 k 点网格和交换关联泛函在 YAML 中设置，任务类型由工作台选择。不能用参数卡改程序路径或复用另一个作业的波函数。

每一输入帧在独立目录调用固定版 MAGUS 的 `calc_castep`。结果分开显示关键字字典版本和程序输出中的 CASTEP 版本；若未识别程序版本，显示 `—`，不使用字典版本代替。几何优化同时核对 `.geom` 与 `.castep` 的末态晶胞和位置；单点没有 `.geom` 时直接核对 `.castep`，几何轨迹帧数记为 0。原始 `.cell`、`.param`、`.castep` 及已有的 `.geom` 按帧归档。核对返回结果与原始记录的一致性，并不证明电子或离子收敛。面板的原生焓值沿用插件的 `[E + mean(σxx, σyy, σzz)·V/10]/N`；不要把它当成用设定外压计算的 `(E + P_ext V)/N`。

### SIESTA 与 GULP 的独立单点和弛豫（代码已接入，待实测）

在目标环境登记 `siesta` 或 `gulp` 程序。本地选 `magus.calculate` → 外部计算器；SSH 选同名的外部程序作业。两者都接收三维周期、无约束结构，可逐项填写文件，也可用项目输入清单（适合多元素赝势）。模板目录名须等于 `MainCalculator.jobPrefix`。

| 计算器 | 配置及阶段文件 | 单点与弛豫的区别 |
| --- | --- | --- |
| SIESTA | 例如 `MainCalculator: {calculator: siesta, jobPrefix: SIESTA, mode: serial, xc: PBE, append_fdf: preset.fdf}`。阶段内放 `preset.fdf` 和与 `symbols` 一一对应的 `Si.psf`、`O.psf` 等。 | 单点可以用空 FDF 或 `MD.NumCGsteps 0`；固定晶胞弛豫须设 `MD.TypeOfRun CG` 和正的 `MD.NumCGsteps`。原生插件按零压计算焓，不接受非零外压。 |
| GULP | 例如 `MainCalculator: {calculator: gulp, jobPrefix: Gulp, mode: serial}`。阶段内放 `gpot`（`species` 电荷与内联 `buck`、`lennard` 或 `morse` 对势）及 `goption.relax`。 | 固定版在两种模式都从 `goption.relax` 首行取最终关键词。单点示例为 `nosymmetry conp gradients`；弛豫示例为 `opti conjugate nosymmetry conp`。当前仅接显式核位点，不含壳模型或外部势库指令。 |

除轨迹和逐帧报告外，`external-native-files.zip` 按帧保存实际送入程序的文件及程序原始输出。SIESTA 包含 FDF、输出、XV 和 FORCE_STRESS；GULP 包含完整 input、output。固定版 GULP 可能在读回时将晶胞标准化；若变换后不能把原始力逐行对应到返回坐标，作业报错，不给出未核实的原子力。

### 一份已有 MTP 势：单点或结构弛豫（代码已接入，待实测）

本地选择外部计算器 `MTP · mtp-noselect`；SSH 选择 `MAGUS calculate · mtp-noselect`。环境中登记的程序名是 `mlp`。项目输入是配置、三维周期无约束结构轨迹，以及同一阶段目录内的 `pot.mtp` 和 `mlip.ini`。`symbols` 的顺序必须对应拟合这份势时使用的 MLIP 类型编号；仅凭势头部的元素种数不能推断顺序。示例配置：

```yaml
symbols: [Al]
formula: [1]
MainCalculator: {calculator: mtp-noselect, jobPrefix: MTP, mode: serial}
```

`mlip.ini` 分两行设置 `mtp-filename pot.mtp` 和 `select FALSE`。单点直接调用 `calc-efs`；弛豫使用 `relax`，可在 `MainCalculator` 中给出 `pressure`（GPa）、`force_tolerance`、`stress_tolerance` 和 `min_dist`。原始批量 CFG、输出帧对应关系与势文件哈希随结果保存。无需训练集；双级拟合请用下面的独立入口。

### 双级 MTP 预测、拟合与选点（代码已接入，待实测）

先在目标资源登记 MLIP 的 `mlp` 可执行程序。本地在独立 `calculate` 草稿的外部计算器中选 `MTP · share-trainset`；SSH 选择与所需训练和预测范围一致的独立作业。各模式均绑定配置、两份势（`inputFold/Robust/pot.mtp` 和 `inputFold/Accurate/pot.mtp`）以及一份 `shared-train.cfg`。MLIP 的整数原子类型从 0 开始，对应 `symbols` 的顺序。仅预测时可给空 CFG；拟合需要含能量、力和应力的 CFG，精确级的原生重加权要求训练集含不同的每原子焓。最小预测配置：

```yaml
symbols: [Al]
formula: [1]
MainCalculator: {calculator: lj, jobPrefix: Reference, mode: serial}
MLCalculator:
  connect: share-trainset
  jobPrefix: [Robust, Accurate]
  calculator: [mtp, mtp2]
  mode: serial
```

`Reference` 用于构造原生 MLCalculator，不参与预测。拟合模式可在 MLCalculator 中设置 `nEpoch`、共享的三项 `weights` 和标量或分级 `scaled_by_force`。作业记录区分共享输入和各级实际传给 `mlp train` 的数据。两份拟合势分别导出为 `fitted-robust.mtp`、`fitted-accurate.mtp`。默认 `predict`、`fit-predict` 用 Accurate；`predict-robust`、`fit-predict-robust` 用 Robust。该绑定调用登记的 `mlp` 单进程程序，不运行 `mpirun`。固定版在精确级计算逐帧权重，但其 CFG 写出函数不保存 `energy_weight`；不能据此声称 MLIP 实际读入了逐帧权重。实际效果与预测精度均待验。

**只训练，不预测**：本地选「只拟合两级 MTP，不预测」（`fit`）；SSH 选已获授权的 `MAGUS · share-trainset · fit`。四项输入是配置、共享训练 CFG、Robust 和 Accurate 的初始势。其余模式仍需绑定与操作匹配的结构轨迹。两级拟合后可以直接导出势文件用于后续独立作业。`accurate-fit-input.cfg` 是 Accurate 重写后、交给 MLIP 的实际训练输入；Robust 使用原始共享 CFG。结果页给出两者的哈希和 `mlp train` 的最大迭代数，不将其当作已完成的迭代次数。若需误差，请另建有参考标签的评估作业。

**比较两级势**：选 `compare` 可比较两个已有势；`fit-compare` 则先用共享训练集拟合两级，再用相同结构比较。比较模式用 `robust-predictions.traj` 保存 Robust 预测，用 `out.traj` 保存 Accurate 预测；单级模式的 `out.traj` 始终属于所选级。使用已有势时，实际参与预测的级必须提供已拟合的参数。

结果按原始帧号展示三项差异：每原子能量差为 `(E_Accurate − E_Robust) / N`（eV/atom）；最大原子力差是所有原子中最大的力矢量差的模（eV/Å）；最大应力分量差是六个 Voigt 分量中最大的绝对差（eV/Å³）。两级输入使用相同的 CFG 内容与帧编号，并核对返回的晶胞、原子顺序和位置。差异为零只说明两份势的预测一致；本操作不使用独立参考标签，不报告准确率或不确定度。

**对已有参考标签评估误差**：选 `evaluate` 评估 Accurate，`evaluate-robust` 评估 Robust，或 `evaluate-both` 在完全相同的标签上评估两级。绑定两份势、已标注周期轨迹、连接器配置及共享训练 CFG（可为空）。训练 CFG 供连接器初始化，不用作评估标签。选择参与评估的级必须有已拟合的势。输入轨迹必须已有总能量、逐原子力和应力。用于评估泛化性能时，另选未参与这些势训练或选模的结构，工作台不推断数据独立性。

原生 `get_loss` 调用 MLIP `calc-errors`。结果按 MLIP 原文列出每原子能量、力和应力三项平均绝对误差，并保存实际传给 MLIP 的 `evaluation-labels.cfg` 与每级的完整标准输出。注意区分 MLIP 的应力项和体积归一化后的压力单位；以所选原始标题及数值行为准，不自动换算，也不把总能误差当成每原子误差。固定版不计算 R²。本操作不拟合、选点、追加标签或生成预测轨迹。

**只选待标注结构**：在同一入口选 `select`（已有 Robust 势），或 `fit-select`（用原有训练集先拟合两级，再由 Robust 选点）。SSH 对应两种独立作业。两种模式均需非空的已有训练 CFG 和独立候选轨迹；候选帧不需参考标签。工作台调用 `share-trainset.select`，由 Robust 执行 MLIP `select-add`。归档 `mtp-selection.zip` 保留原生候选和选中 CFG；有选中项时另含 `selected.traj`，按 MLIP 返回顺序保存原输入几何。空选集不生成假帧。结果中的源帧号从 1 显示，报告内 `source_frame` 从 0 计。此次选点不更新训练集，不调用参考计算器，也不提供能量、力或不确定度；若要标注，另建作业。新增路径待实测。

**将已标注轨迹加入训练集**：在同一入口选择 `append`（不拟合）或 `append-fit`（追加后拟合 Robust、Accurate）。这次给 `structures.traj` 绑定的是已有总能量、逐原子力和六分量应力的周期轨迹，不是选点时得到的无标签结构。总能以 eV、力以 eV/Å、ASE 拉应力以 eV/Å³ 计；新旧标签的计算方法与能量零点应一致。可从空的 `shared-train.cfg` 开始，非空原文件末尾应有换行。拟合时要求**合并后**的训练集具有不同的每原子焓。

原生 `updatedataset` 按轨迹顺序向两级工作副本追加，不去重；不要把已经加入的帧再选一遍。输出 `added-labels.cfg`（仅本次新增）与 `updated-train.cfg`（原文件字节加新增段），后者可作下一轮训练集。`append-fit` 还导出两份拟合势；合并文件在 Accurate 重写其训练输入前保存。结果显示原有、新增、合计帧数及文件 SHA-256。标签来自输入轨迹，工作台没有计算或验证参考标签的物理准确性。

### 让多个计算器依次弛豫（代码已接入，待实测）

在本地计算或搜索草稿勾选「原生多阶段计算」，或在 SSH 资源选择对应的 `calculate · naive`、`search · naive` 功能。依次填写阶段名、计算器和项目文件。配置中的 `jobPrefix`、`calculator` 列表须与界面顺序相同。例如，先用 LJ 粗弛豫，再用已有 NEP 势弛豫：

```yaml
symbols: [Al]
formula: [1]
MainCalculator:
  connect: naive
  mode: serial
  jobPrefix: [coarse, refine]
  calculator: [lj, nep-noselect]
  maxStep: [20, 100]
  eps: [0.2, 0.04]
  relaxLattice: false
```

绑定 `inputFold/coarse/lj.yaml`、`inputFold/refine/nep.txt`；独立计算还需绑定输入结构轨迹。使用自有模型时，请选与元素和目标体系相符的势。弛豫（relaxation）依次调用两个阶段；将同一草稿改为单点（single point）时，固定版 `naive` 只用末阶段 NEP 计算能量和力，不会先用 LJ 弛豫。体相搜索还需指定种群大小、代数和优选数；不绑定组成池时，沿用固定组成搜索。作业产生的阶段记录列出实际调用顺序及各批次结构数，不把达到步数上限等同于收敛。

### 用目标衍射峰或热力学量选种（代码已接入，待实测）

在本地或授权 SSH 项目的多阶段体相搜索中，展开「原生搜索目标」，把生成的 YAML 加入项目配置。比如要兼顾低焓和 X 射线衍射（X-ray diffraction，XRD）峰匹配，可用以下格式；将示例峰位、强度和波长换为自己的数据。两行分别是 2θ（度）和相对峰强，不是逐行的角度–强度对。

```yaml
Fitness: [Enthalpy, XRD]
waveLength: 1.5406  # Å
matchTol: 2
targetXrd:
  - [38.5, 44.7, 65.1]
  - [100, 47, 22]
```

`XRD` 可单独使用。固定版把目标峰最高强度归一为 1，理论峰只保留强度大于最高峰 10% 的峰。计算窗口是目标最小、最大峰位分别向外扩 2°（截在 0–180°）；匹配容差随角度按 `matchTol × tan(θ)` 变化，不是固定的 ±2°。得分是原生峰匹配损失的负值，不是全谱精修的 R 因子。变组成搜索还可用 `Ehull`（须绑定至少两种公式单元的组成池）；其分数是相对于本次评分种群的凸包距离的负值，并非外部热力学相图给出的稳定性。

不写 `Fitness` 时默认采用固定组成的 `Enthalpy` 或变组成的 `Ehull`。多个目标按各自分数比较，不加权求和。结果的分数范围取自每代去重后保存的结构；谱系归档保留逐帧分数和去重前计算的支配数。选择 XRD 时，归档内的 `first-xrd.json` 是首次实际参与匹配的结构及其理论峰、目标峰和损失，可据此复核数值；它不一定是末代或最优结构。相同结构可以多次参与评分。当前多阶段势不提供直接和间接带隙，不能用 `Gap` 选种。

### 选择体相搜索的结构去重与聚类方法（代码已接入，待实测）

在多阶段搜索草稿展开「结构去重与聚类指纹」，按所需顺序勾选比较器，把生成的 YAML 加入项目配置。本地与 SSH、带组成池与不带组成池的作业用法相同。以下例子要求两种方法都判为相似才匹配，同时使用周期 SOAP 指纹聚类：

```yaml
Comparator:
  connect: and
  comparator_list: [naive, PMG-SM]
  naive: {dE: 0.01, dV: 0.05}
  PMG-SM: {scale: true, stol: 0.3}
Fingerprint: {name: soap, periodic: true, r_cut: 5.0, nmax: 6, lmax: 4}
```

`naive` 比较空间群、原胞相对体积差，双方有能量时再比较每原子能量差（eV/atom）；它本身不要求组成相同。对变组成体系，不能把一次 `naive` 匹配视为化学等价。`zurek` 做几何等价比较；`PMG-SM` 调用 pymatgen 的 StructureMatcher；`soap` 比较归一化局部 SOAP 描述符的 REMatch 相似度（严格大于 `threshold`）。`or` 遇到首个匹配就停止，`and` 遇到首个不匹配就停止。省略两段时沿用固定版的 `naive OR zurek` 和 NEPDes 指纹。NEPDes 不需要已训练的 NEP 势；SOAP 指纹的原生 `periodic` 默认是 `false`，周期晶体可显式选 `true`。选择可选插件须在授权环境安装对应库，不会自动下载或改用别的算法。

结果列出比较次数、匹配次数、各比较器实际执行次数，以及真正计算指纹的次数与向量维数。相同结构可在不同步骤重复比较；匹配次数不等于删掉了多少结构。原生聚类在请求簇数不小于候选数时直接返回，并可能复用已有指纹；没有计算指纹时维数显示为「—」。

### 在多个阶段使用已有 QUIP 势（代码已接入，待实测）

本地和 SSH 的阶段编辑器可选 `quip-sw`（Stillinger–Weber 势）或 `quip-gap`（已拟合的单元素 `distance_2b` Gaussian Approximation Potential）。这两个选项调用同一个原生 `quip` 插件。例如阶段名为 `coarse` 和 `refine` 时，在主配置填写 `jobPrefix: [coarse, refine]`、`calculator: [quip, quip]`；两个阶段可使用不同模型。

| 阶段 | 该阶段的 `quip.yaml` 内容 | 另需绑定的项目模型 |
| --- | --- | --- |
| `coarse`（SW） | `{args_str: 'IP SW', param_filename: inputFold/coarse/potential.xml}` | `inputFold/coarse/potential.xml` |
| `refine`（GAP） | `{args_str: 'IP GAP', param_filename: inputFold/refine/gap.xml}` | `inputFold/refine/gap.xml` |

配置与势文件可以逐项绑定，也可以写入项目输入清单。须选择已安装 quippy-ase 的环境，并使用与元素相符的自包含 XML，每份不超过 128 KiB。执行 QUIP 阶段的结构须为三维周期结构。支持多阶段单点、依序弛豫以及体相搜索；不包括外置稀疏点、SOAP、多描述符 GAP 或拟合。结果中的「各阶段的 QUIP 势」分别列出势文件哈希、截断半径、初始化次数和调用批次。例如单点会构造两个阶段的势，但只有末阶段参与能量和力计算。

### 用项目组成池做多阶段体相搜索（代码已接入，待实测）

本地在「原生多阶段计算」中勾选「使用组成池」，SSH 在已授权的项目队列选 `search · naive · formula pool`。按阶段绑定计算器文件，再绑定 `formula-pool.txt`；也可一次绑定包含这些文件的项目输入清单。

例如对 Al–Cu 做变组成搜索，保留上例 `MainCalculator` 的阶段配置，换用适用于 Al 和 Cu 两种元素的势，并设置：

```yaml
symbols: [Al, Cu]
formulaType: var
formula: [[1, 0], [0, 1]]
min_n_atoms: 4
max_n_atoms: 4
full_ele: false
initSize: 8
popSize: 8
numGen: 3
saveGood: 2
```

组成池可逐行填写 `4 0`、`3 1`、`2 2`、`1 3`、`0 4`。列数对应公式单元数，不一定等于元素数：若公式单元是化合物，每列仍填该单元的个数。定组成用 `formulaType: fix` 和一维 `formula`，组成池只填一列倍数。变组成搜索默认按原生 `Ehull` 选择；池中允许某个端元，不代表该代已实际采样到它。结果页分别列出各代结构数和优选种群数，逐代轨迹、选择记录和原生组成池可在结果归档中核对。

### 指定多阶段搜索的遗传算子（代码已接入，待实测）

本地和 SSH 的「原生多阶段计算」共用同一份项目配置。遗传算子在第 2 代起用于生成子代，与负责弛豫的计算器阶段分别设置。例如：

```yaml
OffspringCreator:
  cutandsplice: {prob: 0.35, cut_disp: 0.1}
  rattle: {prob: 0.25, p: 0.3, rattle_range: 0.6}
randRatio: 0.2
autoOpRatio: true
```

`prob` 是算子之间的初始权重，`rattle.p` 是该算子扰动单个原子的概率，`randRatio` 是随机结构的目标比例。未指定 `prob` 的普通算子分享剩余概率，也可用原生负数标记表示待分配。主客算子省略 `prob` 时，固定版默认给它 0.10；若全部显式给出正权重且总和小于 1，原生程序会将权重归一化。`autoOpRatio` 根据亲本表现调整算子权重；同时启用 `autoRandomRatio` 时，原生程序还可调整随机结构比例。

适用条件由算子决定。例如 `perm` 需要至少两种元素，`formula` 需要有不同的可选组成；`rotate` 需要原子组成的体相中识别出分子（`molDetector: 1` 或 `2`）。`soft` 使用 ASE 的软模变异模型；`rattle.keep_sym` 可选 `['None']`、`['keep_spg']`、`['keep_comb']` 或其组合。四种主客算子使用固定版的 `HGDectector` 与 `OffspringCreator` 参数；没有合适亲本不产生这类子代。这里不绑定 `molDetector: 3` 的外部参考图，也不启用上游已停用的 `cutandsplice.best_match: true`。

在结果中打开「算子权重与子代来源」可比较每代的基础权重、进入弛豫的结构数和检查去重后的结构数。来源取自原生轨迹的 `origin`，包括随机生成的结构；逐帧编号和亲本编号保存在谱系归档中。这些计数不包含失败的尝试，也不是算子抽取次数。

### 按代加入已有晶体结构（代码已接入，待实测）

在本地或 SSH 项目的多阶段体相搜索草稿中展开「按代加入种子结构」，选引入代数和文件格式，再绑定项目内的源文件。普通搜索和显式组成池搜索共用该入口。使用项目输入清单时，直接把 `Seeds/POSCARS_1`、`Seeds/seeds_2.traj` 等目标名映射到源文件；不需要设置额外的 MAGUS 命令行参数。

固定版在生成该代的初始种群后附加种子，同一代先读 XDATCAR，再读 ASE 轨迹。种子不占用原有 `initSize` / `popSize` 配额。输入应为项目元素范围内的无约束三维周期结构，符合固定公式或显式组成池的元素计数，且不携带旧的 MAGUS 结构编号、亲本或计算标签。XDATCAR 使用带元素名的单晶胞头和 `Direct configuration=` 坐标块；固定版根据完整路径是否含小写 `traj` 选择读法，使用 XDATCAR 时应选不含该子串的运行目录。每帧最多 256 个原子，所有种子文件合计不超过 32 MiB；代数不能超过 `numGen`。配置 `check_seed: true` 可让原生个体检查同样作用于种子；不设置时固定版体相个体的 `check_seed` 默认为 `false`。

结果中的「逐代种子记录」按文件列出绑定、原生读入、进入弛豫、当代检查去重后保留的帧数。读入时核对元素、晶胞、坐标及周期标志；谱系归档记录原生编号与输入文件、零起始帧号的对应关系。保留数只针对种子加入的那一代，不是后代总数。该功能不作断点续跑。

### 使用已有 ABACUS 或 Gaussian 程序（代码已接入，待实测）

在本地环境登记处展开「外部计算与训练程序」，按名称填写所选资源上已有程序的绝对路径。例如，`gaussian` 可以指向获许可的 Gaussian 安装中的 `g16`。核对程序后，为项目授权该环境及独立计算功能。在原生计算草稿选「按环境绑定外部计算器」和计算模式；配置不需要写启动命令。SSH 在所选队列的环境中登记同名程序并选择对应的独立计算功能；ABACUS 队列另需登记 `bwrap`，用于作业私有共享内存。两条队列入口均使用单个串行程序，不在作业内再次提交。

- **Gaussian**：绑定配置和非周期分子轨迹。请给分子设置体积大于零的模拟盒，供固定版 MAGUS 计算每原子焓。例：`MainCalculator: {calculator: gaussian, jobPrefix: G, mode: serial, xc: B3LYP, basis: 6-31+G*, charge: 0, mult: 1, relaxLattice: false}`。支持单点（single point）或定胞离子弛豫（fixed-cell relaxation），此入口使用内置基组。
- **ABACUS**：绑定配置、三维周期结构和各元素的 UPF 赝势（pseudopotential）。例如 `MainCalculator: {calculator: abacus, jobPrefix: ABACUS, mode: serial, pp_map: {Si: Si.upf}, parameters: {basis_type: pw, ecutwfc: 60, calculation: scf}}`；在项目清单中绑定 `inputFold/ABACUS/Si.upf`。使用数值原子轨道时选择 `basis_type: lcao`，并用 `basis_map` 映射每种元素的 `.orb`。变胞弛豫（variable-cell relaxation）须选择 `relax` 并显式填写 `calculation: cell-relax`。

两种配置都在顶层填写体系的 `symbols` 和 `formula`。作业记录用于核对程序、输入和输出轨迹。它不会单凭程序退出或生成轨迹就认定几何优化已收敛。

### 从项目输入清单创建草稿（代码已接入，待实测）

在本地原生草稿或 SSH 资源的独立作业中选「从清单绑定本次作业的全部输入」。填清单在**所选资源**上的绝对路径。下面的例子把已有 NEP 势用于独立计算；配置中的阶段名应是 `NEP`。左侧是 MAGUS 在作业目录中读取的文件名，右侧是相对于清单目录的源文件：

```json
{
  "schema": "aimatterlab-magus-inputs-v1",
  "files": {
    "config.yaml": "settings/calculate.yaml",
    "structures.traj": "data/structures.traj",
    "inputFold/NEP/nep.txt": "models/carbon-nep.txt"
  }
}
```

清单只列文件，不设命令、程序路径或队列。源文件仍须位于项目授权的输入目录。已有固定势、训练用的带标签数据及外部计算器模板均可按所选作业的文件名绑定。Worker 在草稿中保存清单哈希和逐文件快照；提交单独确认。SSH 科学作业必须选已经在该队列激活且获项目授权的功能，文件集须与它匹配。项目搬到另一个资源后，可以保留相对目录，不会继承原资源授权。

SSH 的 `validate generate`、`validate calculate`、`validate search` 是**输入检查**。生成与搜索各有带或不带化学式池的入口。使用清单时可以用项目自己的 `inputFold/`、`Ref/` 或 `blocks/` 数据替换预检示例；不会因此运行插件或训练。搜索续算预检可以携带日志、最佳结构与优选结构的轨迹，以及原组成池快照。原生报告中没有检查的模型、依赖、环境仍须另行验收。

工具页提供原生生成、计算、搜索和诊断，也提供 `prepare`、`summary`、`checkpack`、`clean` 四个工作目录工具。`clean` 只对本次作业的工作副本预览或执行清理。当前可实测使用 EMT、Lennard–Jones，以及用户已有的 NEP 势（`nep-noselect`）。固定势搜索不训练新势，也不是 `magus search -m` 主动学习。

**DFTB+ · H/C · SCC（本地 WSL CPU）**：在「内部源码声明与 MAGUS 环境」登记现有 DFTB+ 可执行程序，给项目授权这个环境和 `magus.calculate`。在 MAGUS 工具页选「DFTB+ · H/C · SCC」和参数集元素。配置使用 `MainCalculator: {calculator: dftb, jobPrefix: TB, mode: serial}`，`symbols`、`formula` 按项目填写。轨迹需为中性、偶数价电子、无约束的三维周期结构。为每个**有序**元素对绑定同一套 Slater–Koster 参数；H/C 混合体系需要 H–H、H–C、C–H、C–C 四份，纯碳只需 C–C。作业不下载参数。以下是含氢和碳的 Γ 点模板；纯碳移除 H 的角动量，并按晶胞选择 k 网格：

```yaml
kpts: [1, 1, 1]
Hamiltonian_SCC: 'Yes'
Hamiltonian_SCCTolerance: 1.0e-10
Hamiltonian_MaxSCCIterations: 150
ParserOptions_ParserVersion: 14
Analysis_: ''
Analysis_PrintForces: 'Yes'
Hamiltonian_Differentiation_: FiniteDiff
Hamiltonian_Differentiation_Delta: 0.001  # Bohr
Hamiltonian_MaxAngularMomentum_H: s
Hamiltonian_MaxAngularMomentum_C: p
```

概览逐帧列出自洽电荷（SCC）残差、迭代数、能量、最大力和当前 k 网格的能隙；展开查看净原子电荷及各有序参数文件的摘要。结果页保留 DFTB+ 实际读取的 HSD、GEN 坐标、日志和原始数值标签。采样能隙不能代替 k 点收敛或材料带隙精度验证。

**DFTB+ · 授权 SSH 项目（代码接入，待实测）**：在队列环境把已有 DFTB+ 程序登记为 `dftb`，并登记 `bwrap`。配置测试使用纯碳的周期轨迹和项目有权使用的 C–C 参数。独立项目获准使用 `MAGUS calculate · DFTB+ · SCC` 后，自选 H、C 或 H+C，并绑定自己的轨迹、模板和对应的全部有序 SKF。逐文件选择默认使用 `inputFold/TB/`；使用项目清单可以选择与 `jobPrefix` 一致的其他阶段名。无须、也不会继承测试用碳参数。此入口只做串行周期单点，不运行结构弛豫或搜索。

远端结果保留每帧最后一次计算的 HSD、GEN、SCC 日志、原始数值标签和每帧的程序启动次数。多次启动可能是 ASE 分次请求能量和力，不是增加了输入结构。可查看**项目绑定的有序 SKF**与**程序在日志中列出的 SKF**；后者可能少于前者，不能用启动次数或日志行数推断文件读取次数。原始归档不打包项目提供的 SKF 参数库。

**EMT / LJ · 外压与单点焓（本地 WSL CPU）**：选这一入口并选择计算器，绑定配置、三维周期结构轨迹和对应模板。用 `MainCalculator: {calculator: emt, jobPrefix: EMT, mode: serial}`，或改为 `lj` 和 `LJ`。在草稿的命令行压力框可填整数 GPa；留空与显式填 `0` 不同。配置顶层、`MainCalculator` 及 EMT 模板的 `pressure` 可取小数，LJ 模板只设置势参数。**生效顺序从低到高**：默认 0 → 配置顶层 → 命令行 → `MainCalculator` → EMT 模板（仅 EMT）。概览显示实际计算器读到的压力，并逐帧列出总能量 E、晶胞体积 V、PV、每原子焓 (E+PV)/N 和由应力算出的内压。相同结构的单点计算改变外压时，势能和力不变，焓改变；内压与外压不必相等。

**ANI-1ccx 分子单点（本地 WSL CPU）**：在已授权项目选「MAGUS → ANI-1ccx · 分子单点计算」。绑定分子轨迹、配置和 `inputFold/ANI/ani.yaml`。设置文件写 `{}`；固定版插件即使读到其他模型参数也不会采用，因此工作台不让这些设置静默失效。配置中使用实际的 `symbols`、`formula` 和 `MainCalculator: {calculator: ani, jobPrefix: ANI, mode: serial, pressure: 0}`。计算环境须事先备有完整的 TorchANI 2.2.4 与 ANI‑1ccx 八成员权重；作业不下载模型。

只输入没有电荷或自旋标记、无约束的 H/C/N/O 分子，`pbc=False`，提供有限三维盒供原生接口计算应力。能量和原子力不因真空盒大小改变；此处的应力按盒体积归一化，不是分子的体相应力。概览显示平均总能、最大原子力和八个模型总能量的样本标准差 `s(E)`，可展开查看每个成员。`s(E)` 衡量成员之间的分歧，不提供相对于量子化学参考能量的误差。

**在 SSH 资源工作台选择 ANI 队列作业**：选中资源后，测试 `magus-calculate-ani`：提供小分子的配置和轨迹，让计算节点在 CPU 上加载权重并完成一次单点。测试通过后，再给目标计算项目授权 `private.magus-calculate-ani` 和对应队列。切到该项目，绑定自己的配置、轨迹和内容为 `{}` 的设置文件；核对界面显示的模型摘要后提交。回收完成后点「查看 ANI 分子计算」可看八成员能量；「查看计算结构」可切换帧。计算节点的模型或实现与测试记录不一致时，应重新审阅环境。本入口已通过本机隔离 Slurm/LSF 验证，生产 SSH 未验。

**已有径向 GAP 模型（本地 WSL CPU）**：选择「MAGUS → QUIP · GAP distance_2b · 固定势单点计算」，绑定轨迹、配置、`inputFold/QP/quip.yaml` 和拟合好的 `inputFold/QP/gap.xml`。环境需有 QUIP；推断不需要 `gap_fit`。项目配置可写 `symbols: [Ar]`、`formula: [1]`、`MainCalculator: {calculator: quip, jobPrefix: QP, mode: serial, pressure: 2}`；元素按实际模型填写。设置文件为：

```yaml
args_str: IP GAP
param_filename: inputFold/QP/gap.xml
```

此入口使用一个同元素 `distance_2b` 描述符、平方指数核和内嵌稀疏点（拟合时 `sparse_separate_file=F`）。界面按描述符识别元素；`e0` 表中的元素不等于模型训练过的元素。概览显示稀疏点个数、距离范围、核长度尺度及模型摘要，可展开逐原子势能和应力。只验证了固定几何推断；不接受 SOAP 或外部分片，现有模型的适用性由训练标签及独立测试决定。

**QUIP 的 Stillinger–Weber 势（本地 WSL CPU）**：选择「MAGUS → QUIP · Stillinger–Weber · 固定势单点计算」。在已授权项目中选用包含 `quippy-ase` 的 MAGUS 环境；绑定配置、结构轨迹、`inputFold/QP/quip.yaml` 及 `inputFold/QP/potential.xml`。例如，Si–Ge 批次使用 `symbols: [Si, Ge]`、`formula: [1, 1]` 和 `MainCalculator: {calculator: quip, jobPrefix: QP, mode: serial, pressure: 4}`。设置文件内容如下，势文件可以从项目目录中另选；绑定后使用的名字及 SHA-256 随作业保存。

```yaml
args_str: IP SW
param_filename: inputFold/QP/potential.xml
```

XML 只含一个 `SW_params` 参数组；需为本批结构中的元素提供完整的成对参数及以各元素为中心的三体参数。几何要求三维周期、无约束。概览列出总能、每原子焓和最大力，可展开查看逐原子位点势能和六个应力分量（eV/Å³）。位点能量按输入原子顺序分配，总和是势能，不是可直接与实验比较的逐原子观测量。这是 `IP SW` 的固定几何单点；已拟合的径向 GAP 使用上方的单独入口。

**2–4 个端元的焓凸包（本地与授权 SSH 项目）**：打开「MAGUS → 焓凸包与结构导出（2–4 个端元）」。按轴顺序填写元素或不带括号的化学式，如 `MgO`、`SiO2`。选择项目的 1–16 份 ASE 轨迹（共不超过 256 帧），每个端元至少要有一个参考结构；每帧须为周期体相并带 `info['enthalpy']`（eV/atom）。所有焓应使用相同计算方法、势、能量参照和压力。每帧应能唯一分解成所列端元的非负整数个化学式单元。若希望允许其他分解产物，应将对应候选相纳入适当的组分空间；当前凸包不能据此判定实验稳定性。

例如 `MgSiO3 = MgO + SiO2`：二元图横轴是第二端元的化学式单元分数，本例为 1/2；计算每原子相对焓 `ΔH` 时，这两个端元的参考焓分别按 2/5 和 3/5 加权。三元、四元视图的组成坐标也按各端元贡献的原子数加权。四元视图显示原生下凸包四面体的投影，可切换投影到图内的端元；线段交叉本身没有共存含义。`Ehull (LP)` 对照所选候选相允许分相的最低焓。`Ehull (MAGUS)` 低于 1 meV/atom 时显示零，零值不一定是顶点。简并输入可能使原生 Qhull 退出；工作台不扰动数据来补出相图。

`summary --var --boundary` 先按凸包上方焓、再按每原子焓排序，可设置逆序、显示数及是否导出 POSCAR。SSH 在资源工具页选择 `MAGUS summary · 2–4 endmember phase diagram`；配置测试用真实的 Cu–Ag 周期轨迹（含两种纯端元）。激活后另选本次端元、项目文件或项目输入清单。报告按来源和帧号关联到排序及导出结构；归档保存原生图像、数值相图和排序记录。化合物端元、四端元及 SSH 路径尚未实测。

**LAMMPS 单点（本地 WSL CPU）**：在「内部源码声明与 MAGUS 环境」登记已有 Linux `lmp` 可执行程序，给计算项目授权这个环境。在工具页选「LAMMPS · lj/cut · 固定势单点计算」，绑定 `config.yaml`、`structures.traj`、`inputFold/LM/in.scf`。配置示例：`symbols: [Ar]`、`formula: [1]`、`MainCalculator: {calculator: lammps, jobPrefix: LM, mode: serial, units: metal, pressure: 2}`。用无约束、三维周期、正交或限制性三斜晶胞（a 沿 +x、b 在 xy 平面）。项目模板如下；可调整质量、截断半径、ε、σ 和能量平移选项。这里的 `scf` 是原生单点入口，只执行经典势的 `run 0`，没有电子迭代。

```text
units metal
atom_style atomic
boundary p p p
read_data data
mass 1 39.948
pair_style lj/cut 8.5
pair_coeff 1 1 0.0103 3.4
pair_modify shift yes
thermo_style custom step temp press pe etotal pxx pyy pzz pyz pxz pxy
thermo_modify norm no format float %.17g
dump d all custom 1 out.dump id type x y z fx fy fz
dump_modify d sort id format float %.17g
run 0
```

结果中 `E` 是整个晶胞的势能（eV），`H` 是 `(E+PV)/N`（eV/atom）；外压不会改变固定坐标下的力。MAGUS 按分数 z 坐标重排原子，因此结果页按输出顺序列出对应的输入编号。原生 `out.traj` 的 `info['stress']` 是拉伸为正的 **GPa**，不是 ASE 默认的 eV/Å³；顺序为 xx、yy、zz、yz、xz、xy。每帧独立保留 `data`、`in.lammps`、`log.lammps` 与 `out.dump`。任意输入脚本、其他力场、弛豫与队列未在此入口验收。

**已有合金 EAM 势（本地 WSL CPU）**：选「LAMMPS · EAM/alloy · 固定势单点计算」。除结构、配置和模板外，再选择项目中的 DYNAMO `setfl` 势文件；作业内固定保存为 `inputFold/LM/potential.eam.alloy`。例如，Al–Cu 批次在 YAML 中写 `symbols: [Al, Cu]`、`formula: [1, 1]`，沿用上面的串行 LAMMPS 配置。允许同一批次含纯元素和合金，只要所有结构中的元素都已映射。在上述 `in.scf` 示例中，把 `mass` 至 `pair_modify` 的四行替换为：

```text
pair_style eam/alloy
pair_coeff * * potential.eam.alloy Cu Al
```

这里类型 1 是 Cu，类型 2 是 Al；质量、截断半径和嵌入能等由势表提供。势表首部可以按 Al、Cu 排列；**势表元素顺序与原子类型编号是两件事**。结果页分别显示这两种顺序及实际使用的势文件 SHA-256。原始 `data`、`out.dump` 和 `log.lammps` 按帧保存，实际执行的模板和势表在该作业的计算阶段目录中各保存一份。此入口只验收常规 `eam/alloy` 单点，不含 Finnis–Sinclair 的 `eam/fs` 或 `eam` 的 funcfl 格式。

**LAMMPS 单点（授权 SSH 项目，代码已接入，队列待实测）**：在目标队列环境中登记已有的 Linux `lmp` 与 `bwrap`。资源页有 `LAMMPS · lj/cut · run 0` 和 `LAMMPS · eam/alloy · run 0` 两个独立功能。配置验证使用资源工作目录内的 `lammps-lj.{yaml,traj,scf}` 或 `lammps-eam.{yaml,traj,scf}`，EAM 另需 `potential.eam.alloy`；这些文件由资源所有者提供。待对应功能在该队列完成配置验证并获项目授权后，在「运行 MAGUS 作业」绑定本项目的配置、结构、单点模板和所需势表，可逐项选择，或用项目输入清单指定自定义 `jobPrefix`。准备草稿不会提交。这里仅使用串行 CPU `run 0`，不接受用户命令或任意 LAMMPS 输入脚本。

回收后查看每帧的总势能、每原子焓、力和六个拉应力分量。`lammps-native.zip` 保留实际模板、数据、热力学日志、dump、运行库清单与逐帧文件哈希；EAM 还保留实际使用的势表。输出帧沿用 MAGUS 的分数 z 排序，结果表给出与输入原子的对应关系。

**CHGNet 单点与局域磁矩（本地 WSL）**：在 MAGUS 工具页选择「CHGNet · 固定势单点计算」，绑定项目中的 `structures.traj` 和 `config.yaml`，选择 CPU 或项目授权的一张 CUDA 卡。使用包含 CHGNet 的 MAGUS 环境；此入口读取包随附的 MPtrj v0.3.0，不要求上传势文件。配置示例：`MainCalculator: {calculator: chgnet, jobPrefix: CG, mode: serial, pressure: 3}`，顶层的 `symbols` 和 `formula` 按体系填写。使用无约束的三维周期结构。单点计算保留输入几何；外压（GPa）只用于换算每原子焓 `(E+PV)/N`。在运行概览展开「逐原子磁矩大小」，按输入顺序查看各位点的模型预测值（μB）。它们没有正负号，不能据此判断反铁磁序或净磁化。`out.traj` 含能量、力、应力和 `chgnet_magmom_magnitudes_muB`，`chgnet-results.json` 另给出模型 SHA-256 和设备。

**CHGNet 定胞与变胞弛豫（本地与 SSH 代码接入，待实测）**：本地选「CHGNet · 固定势结构弛豫」，再选 CPU 或已授权的单张 GPU；SSH 选对应设备的 `CHGNet · CPU · relax` 或 `CHGNet · CUDA · relax` 作业。单点作业的授权不能代替弛豫作业授权。仍只需项目配置和周期轨迹，使用环境随附的 MPtrj 0.3.0，不上传、下载或训练模型。例如：

```yaml
symbols: [Fe, O]
formula: [1, 1]
MainCalculator: {calculator: chgnet, jobPrefix: CG, mode: serial, relaxLattice: true, pressure: 3, eps: 0.05, maxStep: 50, maxMove: 0.1}
```

`relaxLattice: false` 固定晶胞，仅优化原子；`true` 用原生 BFGS 和 ASE `FrechetCellFilter` 同时优化原子和晶胞，`pressure` 为各向同性外压（GPa）。结果将末态最大原子力与优化器实际判停用的最大广义力分开显示，并标明满足 `eps` 或达到 `maxStep`。定胞时应力残差不参与判停。每帧保留独立的优化轨迹和日志；SSH 将其汇集为 `chgnet-histories.zip`。逐原子磁矩大小取自弛豫模型的最后一次评估，与最终周期结构、力和应力对应，不额外调用单点模型，也不推断自旋方向。

**OpenKIM 势（本地 WSL CPU）**：在 MAGUS 工具页点「OpenKIM · 已安装的势模型」，选择项目环境，填写该环境 KIM system collection 里已安装的完整 Portable Model ID，选择单点、定胞离子弛豫或变胞弛豫。只需绑定项目的 `structures.traj` 与 `config.yaml`。例如，后者写 `MainCalculator: {calculator: kim, model: SW_StillingerWeber_1985_Si__MO_405512056662_005, mode: serial, jobPrefix: KM, relaxLattice: false, eps: 0.025, maxStep: 25}`。草稿 `kim_model` 须与 `MainCalculator.model` 一致；`KIM` 也可作为计算器名。使用无约束、三个方向均周期的结构。单点的 `mode: scf` 不含电子自洽迭代。定胞时即使指定外压，压力项也只改变所报焓，不改变固定晶胞中的原子力。结果页提供每帧能量、力、应力、弛豫步数及是否满足 `eps`，可展开检查模型和驱动的版本 ID 与 SHA-256。此入口不安装模型，当前支持带独立驱动的 Portable Model。

**授权 SSH 的 OpenKIM（代码已接入，待实测）**：资源管理员在「配置资源工具」选择 `MAGUS calculate · OpenKIM Portable Model` 或 `MAGUS search · OpenKIM Portable Model`。资源须已安装带独立驱动的 Portable Model，并登记 `bwrap`。计算配置测试从资源选择 `kim-calculate.yaml` 和周期轨迹 `kim-structures.traj`；搜索配置测试选择 `kim-search.yaml`（固定组成、定胞、一个串行 KIM 阶段）。模型 ID 来自该配置的 `MainCalculator.model`。计算节点记录实际选中的系统集合、模型和驱动库的路径及 SHA-256，以及 KIM API、kimpy 和 ASE 的身份，不在登录节点导入模型。

获得相应私有引擎授权的项目可在「运行 MAGUS 作业」按完整模型 ID 选择该势。不沿用配置测试的输入：计算绑定自己的 `config.yaml` 和 `structures.traj`，搜索只绑定自己的 `config.yaml`；也可从项目输入清单选取。`MainCalculator.model` 必须与激活模型相同。选择定胞或变胞时，配置中的 `relaxLattice` 应相应为 `false` 或 `true`；更换模型须使用另一项资源配置。回收后可以比较单帧能量、应力与弛豫判据，或查看逐代候选及选种记录。归档包括原生优化轨迹和日志（单点没有优化历史）；不打包或下载模型。Slurm／LSF 使用队列默认 walltime，工作台仍限制项目作业时长。这一路径的数值和队列执行尚待验证。

**OpenKIM 变胞弛豫**：选「变胞弛豫」，草稿写入 `mode: relax` 和 `kim_variable_cell: true`。将上述项目配置改为 `relaxLattice: true`（也是固定版 MAGUS 的原生默认值），例如指定 `pressure: 5`、`eps: 0.008`、`maxStep: 45`。`pressure` 单位为 GPa，正值压缩、负值表示各向同性张力。原生 BFGS 同时优化晶胞和原子以降低总焓 `E+PV`。结果页分别列最大原子力、优化器判停用的最大广义力（eV/Å）、相对初始晶胞的体积变化及 `max|σᵢⱼ + Pδᵢⱼ|`（GPa）。判停比较广义力与 `eps`；原子力接近零不代表变胞已经收敛。每个输入帧的优化轨迹和日志均可从结果页单独回收。

**用 OpenKIM 搜索晶体（本地 WSL CPU）**：选择「OpenKIM · 结构搜索」，填写模型完整 ID 并绑定项目的 `config.yaml`。原生 `magus search` 生成初始结构，不需要输入轨迹。使用固定组成体相配置和单个串行 `MainCalculator`；在草稿和 YAML 中一致选择定胞或变胞。`eps` 判定的是各候选的弛豫，`numGen` 决定搜索何时结束。下面是两代硅结构搜索的最小实算例；模型须已安装在所选环境中。

```yaml
symbols: [Si]
formula: [2]
min_n_atoms: 2
max_n_atoms: 2
spacegroup: [1]
minVolume: 34
maxVolume: 52
volRatio: 2
dRatio: 0.8
initSize: 3
popSize: 4
saveGood: 2
numGen: 2
randRatio: 0.25
MainCalculator:
  calculator: kim
  model: SW_StillingerWeber_1985_Si__MO_405512056662_005
  jobPrefix: KM
  mode: serial
  relaxLattice: false
  pressure: 3
  eps: 0.06
  maxMove: 0.1
  maxStep: 36
```

在运行概览展开每一代，可核对亲本、每原子焓 `(E+PV)/N`、判停用力及去重代表。`gen` 是本代检查和去重后留下的候选，`good` 可包含以前代的结构，`keep` 是从中保留的结构。每代最佳编号可以连续相同；达到代数上限也可能所有候选都未弛豫收敛。轨迹在 `calcFold/<jobPrefix>/genN/frame-NNNN.traj`，旁边是同名 `.log`；`kim-search.json` 给出轨迹与候选编号的对应关系。这里使用已有势，不训练模型。

**用分子构件生成晶体（本地 WSL）**：在「MAGUS → 结构生成」点「添加分子构件」。每个输入绑定项目里一个非周期、单帧的 XYZ 文件。将草稿列出的作业内文件名按顺序填入 `inputMols`，`formula` 是每个公式单元所含的**分子数**，而 `min_n_atoms`、`max_n_atoms` 按**原子数**计。可使用原生默认组成池，也可绑定 `formula-pool.txt`。例如以下配置中，第一个 XYZ 是水，第二个是二氧化碳，组成池的一行 `2` 表示每个晶胞各有两个分子、共 12 个原子。可在草稿指定生成结构数和 1–2 个进程。

```yaml
structureType: bulk
molMode: true
inputMols: [blocks/block-1.xyz, blocks/block-2.xyz]
symbols: [H, C, O]
formula: [1, 1]
min_n_atoms: 12
max_n_atoms: 12
spacegroup: [2]
minVolume: 370
maxVolume: 450
distanceMatrix: [[2.25, 2.25, 2.25], [2.25, 2.25, 2.25], [2.25, 2.25, 2.25]]
threshold_mol: 1.3
```

「分子晶体几何」按上述顺序给出每帧识别数和预期数。识别时将小于两原子共价半径之和 1.2 倍的间距视为近邻，把跨晶胞边界的分子还原到连续坐标，再匹配元素和全部原子对的距离（容差 0.003 Å）。不同分子的最近接触取最小镜像原子距，不含同一分子与其自身周期镜像；只有一个分子时不报告此值。对非共价构件、彼此接触过近的分子或几何相同的模板，识别可能显示「未确认」；原生生成轨迹仍保留。这是几何检查，不判断手性、成键性质或热力学稳定性。

**变组成分子晶体**：添加两种或更多构件后，草稿可展开「变组成分子晶体配置示例」。在项目 YAML 中写 `formulaType: var`。`formula` 的每一行定义一种公式单元，每一列对应 `inputMols` 中的一种分子。组成池的一行是各**公式单元的数量**，乘以 `formula` 才得到分子数。

例如在上面的水/二氧化碳示例里，改为 `formula: [[1,1],[0,1]]`，即单元 1 含水和二氧化碳各一，单元 2 只含一个二氧化碳。设 `min_n_atoms: 6`、`max_n_atoms: 12`、`full_ele: false`，绑定以下 `formula-pool.txt`：

```text
0 2
1 0
1 1
2 0
```

第三行 `(1,1)` 对应 **1 H₂O + 2 CO₂**，不是两个分子。`full_ele: false` 允许某个公式单元计数为零。也可不绑定文件，用 `min_n_formula`、`max_n_formula` 和原子数范围生成默认池；前两项都按公式单元顺序填写。结果页显示实际识别的分子数、出现帧数和与每帧相容的公式单元计数。不同公式单元组合若生成相同的分子数，界面显示「不唯一」，不推断 MAGUS 实际抽到了哪一行。表中帧数是本次随机生成的计数，不是热力学概率。

**双构件分子晶体（SSH 项目）**：在「计算资源 → 配置工具」选择 `MAGUS generate · two molecular building blocks`，在选定队列登记 Python 和 `bwrap`，完成计算节点测试。再到「运行 MAGUS 作业」选择已授权项目，绑定配置、显式组成池和两个项目 XYZ。输入会分别保存为 `blocks/block-1.xyz` 和 `blocks/block-2.xyz`；`formula` 的列顺序以 YAML 的 `inputMols` 为准，允许反序。选串行或多个生成进程，每进程至少一个 CPU；它们共享一次分配，不提交生成子作业。`min_lattice` 和 `max_lattice` 可分别指定三个边长（Å）与三个夹角（°）的上下限。回收后点「查看分子晶体」检查逐帧构件数、分解歧义和分子间最近距离，「查看并行生成记录」查看实际进程及批次。这里只生成三维晶体，不做能量计算；本地 WSL 的默认组成池和可变构件端口数不适用于这个队列模板。

**生成二维原子层（本地 WSL）**：在「MAGUS → 结构生成」展开「二维原子层配置示例」，将 YAML 保存到项目并绑定为 `config.yaml`。使用 `structureType: layer` 和 `dimension: 2`，显式选 `spg_type: plane`（平面群 1–17）或 `spg_type: layer`（层群 1–80），并在 `spacegroup` 指定这个体系内的群号或范围。配置例生成 B₃N₃；可改用自己的元素、组成及原子数。`min_thickness`、`max_thickness` 和 `thickness_tolerance` 传给原生生成器，不是对输出原子层厚度的严格验收区间。可用一个或两个生成进程，选择自己的组成池或使用原生生成的池。

结果中的 `vacuum_thickness` 是 `Layer.for_calculate()` 写入的**法向晶胞高度**。层厚是最外侧原子中心沿法向的间距；真空间隙是法向晶胞高度减去层厚。不要用晶胞第三个矢量的长度代替法向高度，也不要沿不周期的 c 轴做最小镜像折回。`gen.traj` 记录 a、b 周期而 c 不周期的原始结构；`layer-geometry.json` 保存每帧的面积、层厚、空隙及 spglib 在 0.001 Å 容差下检测的层群。平面群和层群是两套编号；检测结果可能比指定的生成群有更多对称操作。这里不运行能量计算，也不包含分子构件或衬底。

**在 SSH 工作台生成二维原子层**：在目标资源的「配置资源工具」选 `MAGUS generate · 2D atomic layers`（`magus-generate-layer-pool`）。选择装有固定版 MAGUS、gensym 和 spglib 的队列 Python，登记 `bwrap` 后做配置测试。通过后，将该功能授权给科研项目，在「运行 MAGUS 作业」选择项目和队列，分别绑定配置与 `formula-pool.txt`。后者写的是**公式单元的数量**：例如 `symbols: [B,N]`、`formula: [1,1]` 的一行 `3` 指 B₃N₃。生成进程数不超过申请的 CPU 数；每批结构数控制本作业内分块，不另投子作业。回收后点「查看二维原子层」读层厚、法向空隙及检测层群，点「查看并行生成记录」查实际进程与分块数。原生轨迹和用于生成它的配置、组成池也随作业回收。此入口已在隔离模拟 Slurm、LSF 中实算，生产 SSH 队列需在对应资源单独测试。

**已有 MatterSim 势（本地 WSL GPU）**：在 MAGUS 工具页选「MatterSim · 固定势单点计算 · GPU」，选择含 MatterSim、PyTorch 和固定版 MAGUS 的环境，以及项目允许的 GPU。作业绑定自己的 `config.yaml`、三维周期 `structures.traj`、`inputFold/MS/mattersim_setting.yaml` 和 `inputFold/MS/msim_pot.pth`。设置 `MainCalculator: {calculator: mattersim-noselect, jobPrefix: MS, mode: serial}`；模板只写 `potFile: inputFold/MS/msim_pot.pth`（相对于原生工作目录，不是相对于模板）。接受能按仅权重模式读取、与 M3GNet 网络匹配的 checkpoint；必须指定本次作业的文件；不会隐式下载或使用默认缓存名称。草稿参数 `mode: scf` 在此表示固定结构的势模型单点预测，不运行电子自洽迭代。`out.traj` 保留每原子的力；结果概览显示能量、焓、最大原子力及 ASE 顺序的六个应力分量。此入口不训练，也不回退到 CPU。

**用同一 MatterSim 势做弛豫**：选择「MatterSim · 固定势结构弛豫 · GPU」，绑定与单点相同的四个文件。草稿 `mode: relax`。在 `MainCalculator` 中写 `relaxLattice: false` 固定晶胞，只移动原子；用 `relaxLattice: true` 让晶胞与原子共同优化，`pressure` 为压缩为正的外压（GPa）。未给 `relaxLattice` 时，固定版 MAGUS 默认变胞。例：`eps: 0.018`、`maxStep: 55`、`maxMove: 0.08`。这里的 `eps` 用于判停：定胞时比较最大原子力；变胞时比较 ASE `FrechetCellFilter` 产生的最大广义力（包括晶胞自由度）。结果页另列最大应力残差 `max|σᵢⱼ + Pδᵢⱼ|`（GPa），它不是 `eps`。每个输入结构的原生优化轨迹和日志分别在 `calcFold/MS/frame-NNNN.traj` 和 `.log`，可独立回收。只走完 `maxStep` 不代表收敛。

**二元变组成搜索（本地 WSL，EMT）**：在 MAGUS 工具页选「EMT · 二元变组成搜索」，绑定自己的配置、`inputFold/EMT/emt.yaml`（内容 `{}`）和两列整数的 `formula-pool.txt`。例如 Al–Cu 的 4 原子晶胞：配置 `symbols: [Al, Cu]`、`formula: [[1, 0], [0, 1]]`、`formulaType: var`、`Fitness: [Ehull]`，组成池每行写一种计数，如 `3 1`。用 `full_ele: false` 允许纯相，`ele_size: 1` 在后续代补入纯元素候选；此时池内还需有 `4 0`、`0 4`。只研究混合组成时用 `full_ele: true`、`ele_size: 0`。设定 `min_n_atoms`、`max_n_atoms`、`initSize`、`popSize`、`saveGood` 和 `numGen`，使用单级串行 EMT 与 `relaxLattice: false`。工作台参数 `binary_hull: true` 用于保存适应度计算时的参考结构，不是 MAGUS 命令行参数。

结果页的各代 `good` 表给出当时选种用的凸包距离与原生最佳编号；图中的凸包则使用历代 `genN.traj` 的并集。只有采到两种纯元素时才给出相对于**本次采样**的形成焓。压力用于计算 `(E+PV)/N`；晶胞固定，不代表达到外压平衡。检查力阈值后再比较候选。`binary-hull.json` 保存组成、凸包、各代最佳和相关文件哈希，`binary-fitness.jsonl` 保留原生 `EhullFitness` 各次调用的参考种群与输出。本地与队列的专用入口均限于二元、单目标固定晶胞 EMT 搜索。

**SSH 工作台的二元变组成搜索**：在「配置资源工具」为独立计算环境选择 `MAGUS search · binary EMT hull`。在所选队列运行配置测试，使用该计算节点上的 MAGUS、ASE EMT 与 SciPy。再到「运行 MAGUS 科学作业」选择已授权 `private.magus-search-binary-emt` 的科学项目，分别绑定本次配置、两列计数的组成池、EMT 模板；配置测试的输入不会替代科学作业输入。作业结束后回收产物，点「查看二元焓凸包」比较逐代选择，点「查看末代结构」逐帧检查。`binary-hull-files.zip` 含本次输入、原生逐代轨迹与适应度调用、科学报告和环境指纹；`files.json` 给出各成员 SHA-256。已用真实原生计算核验隔离模拟的 Slurm 与 LSF 流程，未在生产站点提交。

**xTB 分子计算（本地 WSL）**：在 MAGUS 工具页选择「xTB · 分子计算」，选用能导入 `xtb.ase.calculator.XTB` 的固定版 MAGUS 环境；工作台记录实际加载的 libxtb，不使用 TBLite 或命令行替代。绑定 `config.yaml`、`structures.traj`、`inputFold/XTB/xtb.yaml`。例如配置 `MainCalculator: {calculator: xtb, jobPrefix: XTB, mode: serial, relaxLattice: false, eps: 0.015, maxStep: 35}`，模板 `{method: GFN2-xTB, accuracy: 0.05, solvent: water}`；无溶剂用字符串 `None`。以 ASE 轨迹提供非周期、无约束的分子和满秩盒（原生 MAGUS 会读取体积），外压为零。总电荷取 `initial_charges` 之和，未配对电子数取共线 `initial_magmoms` 之和；默认均为零，奇电子分子需明确设置。草稿参数 `mode: scf` 做单点，`mode: relax` 在固定盒内优化。结果页逐帧列出电荷、未配对电子数、能量、最大原子力和弛豫判据；应力不适用。原始标签在 `out.traj`，弛豫轨迹在 `calcFold/XTB/frame-NNNN.traj`。本地实测 GFN1-xTB、GFN2-xTB，不支持周期应力或晶胞优化。

**xTB 分子计算（SSH 工作台）**：在所选资源的「配置资源工具 → MAGUS」选择 `magus-calculate-xtb`。选择能加载 xtb-python、libxtb 的队列 Python，用非周期分子进行配置测试。科学项目获准使用 `private.magus-calculate-xtb` 后，在「运行 MAGUS 作业」中选择项目与队列，核对 libxtb 哈希，绑定自己的配置、分子轨迹和 xTB 模板，选择单点或固定盒弛豫并提交。每个作业核对实际加载的库；TBLite 的测试记录不能代替。回收后可点「查看 xTB 分子计算」比较两帧的电荷、未配对电子数与力，或点「查看计算结构」切换几何帧。`xtb-batch.zip` 包含冻结输入、逐帧报告及弛豫时的优化日志和轨迹。已在本机隔离模拟 Slurm/LSF 中实算，未连接生产 SSH。

**TBLite 紧束缚计算（本地 CPU）**：选择已安装 `tblite` 及所需 CFFI 库的本地 MAGUS 环境，从工具页点击「TBLite · 紧束缚计算」。绑定 `config.yaml`、`structures.traj` 和 `inputFold/TB/tblite.yaml`。前者指定 `MainCalculator: {calculator: tblite, jobPrefix: TB, mode: serial, relaxLattice: false, eps: 0.015, maxStep: 50}`；模板可写 `{method: GFN2-xTB, accuracy: 0.05}`。作业参数 `mode` 默认为 `scf`，改为 `relax` 即在每帧各自的固定晶胞内优化原子。工作台不安装依赖、不调用外部 `xtb` 命令，也不回退到其他势。结果页逐帧显示方法、能量、最大原子力、实际离子步数和是否满足力阈值。`out.traj` 保留原子力和周期应力（ASE 拉伸为正，eV/Å³），`calcFold/TB/frame-NNNN.traj` 保存各输入帧独立的弛豫历史。达到步数上限不等于收敛。

**TBLite 队列作业（SSH 工作台，CPU）**：打开「计算资源 → 所选 SSH 资源 → 配置资源工具 → MAGUS」，选择 `magus-calculate-tblite`。登记能导入固定版 MAGUS 和 TBLite 的队列 Python，用上面的三种输入做一次小型配置测试。授权独立计算项目使用 `private.magus-calculate-tblite` 后，在「运行 MAGUS 作业」选择该项目、环境与队列；核对库版本，绑定项目自己的三个文件，选择 SCF 或固定晶胞弛豫，再提交。运行时库与配置测试不一致会停止计算。回收后点「查看紧束缚计算结果」读逐帧能量和力判据，点「查看计算结构」切换轨迹帧。`tblite-batch.zip` 保留原始输入及弛豫时各帧的日志和优化轨迹。已用本机模拟 Slurm 和 LSF 运行实际批量计算。此队列配方不做搜索或变胞，生产队列未测试。

**TBLite 结构搜索（本地 WSL）**：在工具页选择「TBLite · 结构搜索」，选择获准使用 `magus.search` 的项目和 TBLite 环境。只需绑定搜索配置 `config.yaml` 和计算器模板 `inputFold/TB/tblite.yaml`；不需要已有种群轨迹。设置固定组成、体相、串行 `MainCalculator` 和 `relaxLattice: false`：MAGUS 生成各候选的晶胞，TBLite 在各自晶胞内弛豫离子。`MainCalculator.pressure`（GPa）参与每原子焓 `(E+PV)/N` 的计算，并不把晶胞优化到该压力。「概览」中可按代查看候选、亲本、焓和最大原子力，区分原生选择与离子收敛。`tblite-search.json` 记录候选对应的优化轨迹，即 `calcFold/TB/genN/frame-NNNN.traj`。若最佳候选未达到 `eps`，请用该候选继续弛豫后再作能量比较。本入口不训练势、不断点续算。

**TBLite 结构搜索（SSH 工作台）**：在所选 SSH 资源的「配置资源工具 → MAGUS」选择 `magus-search-tblite`，用一份小规模搜索配置和 TBLite 模板做配置测试。此前 `magus-calculate-tblite` 单点或弛豫的测试不能替代搜索测试。授权科学项目使用 `private.magus-search-tblite` 后，在「运行 MAGUS 作业」选择项目、环境与队列，核对测试过的 TBLite 库，绑定项目自己的 `config.yaml` 和 `inputFold/TB/tblite.yaml`，审阅后提交。回收后点「查看 TBLite 搜索候选」按代查看亲本、焓与力判据；「查看末代结构」可切换帧。`tblite-search-files.zip` 包含两份输入、各代种群、原生选择记录以及每个候选的优化轨迹和日志。此处测试了本机模拟 Slurm/LSF 中运行的实际固定组成搜索，未在生产队列运行。

**Quantum ESPRESSO 单点计算（SCF）**：在 MAGUS 本地环境中登记 `pw.x` 的绝对路径，授权项目使用该环境和 `magus.calculate`。从工具页选择「Quantum ESPRESSO · SCF」，绑定项目内的 `config.yaml`、`structures.traj`、`inputFold/QE/pw.scf` 和 `inputFold/QE/species.UPF`。以硅为例，配置中填写 `symbols: [Si]`、`formula: [2]`、`MainCalculator: {calculator: qe, mode: serial, jobPrefix: QE, ppLabel: [species.UPF]}`；`espresso` 是同一插件的原生名称。`pw.scf` 的 `&CONTROL` 需设 `calculation='scf'`、`tstress=.true.`、`tprnfor=.true.`、`pseudo_dir='./'`、`outdir='./tmp'`，以 `/` 结束。随后写 `&SYSTEM`、`ibrav=0` 和自己核定的 `ecutwfc`；保持该段打开，由 MAGUS 填写原子数、元素和晶胞等。工作台从 UPF v2 文件核对元素。队列环境将可执行文件登记为 `pw`，另登记 `bwrap`；选择 `magus-calculate-qe` 做配置测试，再在授权科学项目建立作业。队列内置表单目前绑定一个元素的 UPF。结果页显示逐帧总能量、最大原子力和以压缩为正的应力，队列回收的 `qe-pw-files.zip` 包含逐帧原始输入和输出。此入口不做离子或晶胞弛豫。

**Quantum ESPRESSO 固定晶胞离子弛豫（ionic relaxation）**：选择「Quantum ESPRESSO · 固定晶胞离子弛豫」；使用同一登记的程序和赝势，将模板改为 `inputFold/QE/pw.relax`，在 `&CONTROL` 中指定 `calculation='relax'`。可设置 `nstep`、`etot_conv_thr`（Ry）和 `forc_conv_thr`（Ry/Bohr）。`MainCalculator.mode` 仍是 `serial`，作业参数是 `mode: relax`。选择无位置约束的三维周期结构；本入口不支持 `vc-relax`。SSH 工作台配方为 `magus-calculate-qe-relax`。在结果中查看每个输入帧的 BFGS 步数、各次电子计算的能量和最大原子力、末态结构与应力。`qe-relax.json` 保存逐步记录，队列回收的 `qe-pw-files.zip` 保存原始 PW 输入输出。达到步数上限但未达到离子收敛条件的任务不会标为弛豫成功。

**Quantum ESPRESSO 结构搜索**：在 MAGUS 工具页选择「Quantum ESPRESSO · 结构搜索」，授权项目使用 `magus.search` 和已登记 `pw.x` 的环境。绑定 `config.yaml`、`inputFold/QE/pw.relax` 和 `inputFold/QE/species.UPF`；初始种群由 MAGUS 生成，不需要 `structures.traj`。在配置中设定组成、`initSize`、`popSize` 和 `numGen`，使用上述串行 QE 计算器和离子弛豫模板。不同候选可有不同晶胞；一次候选弛豫不改变其晶胞。此流程按固定组成的每原子焓 `(E+PV)/N` 选择结构。SSH 配方 `magus-search-qe` 先在配置项目测试，再在计算项目建立独立作业。结果页逐代列出候选及其亲本、末态能量和焓、`gen`/`good`/`keep` 及原生去重记录。`qe-search.json` 可按代数和帧号定位 PW 原件，队列的 `qe-search-files.zip` 含各代独立的 PW 输入输出及种群轨迹。本入口不训练势，不从中断代续跑。

**QE 标注并训练 NEP（本地 GPU）**：在同一个本地 MAGUS 环境同时登记 `pw.x` 和 GPUMD `nep` 训练程序，项目授权 GPU 和 `magus.search`。选择「ML 搜索 · QE 标注与 GPU 训练」，绑定 `config.yaml`、`inputFold/QE/pw.scf`、赝势及 `inputFold/ML/train.xyz`。配置 `MainCalculator` 为上述串行 QE，`MLCalculator` 为 `calculator: nep, jobPrefix: ML, mode: serial`，启用 `DFTScf: true` 并给出 `initNum`、`minNum`；从头训练时用 `initTimes` 和 `poolSize` 指定初始训练池。种子训练集必须是与本次参考计算相容的已标注数据，元素、赝势及能量参照由使用者核定。计算先用当前 NEP 弛豫，再由 QE 给选中的几何做单点标注。结果页逐轮显示 QE 返回数、实际加入训练集的结构编号、训练集大小和本代使用/训练得到的模型。原始参考计算在 `calcFold/QE/batch-*`，各轮模型在 `mlFold/ML/training-*`。`test.xyz` 复用训练集，不能当作独立验证集。

**用 QE 弛豫末态训练 NEP（本地 GPU）**：若要让 QE 在 ML 弛豫后继续优化离子，选择「ML 搜索 · QE 弛豫末态与 GPU 训练」。在搜索配置中设 `DFTRelax: true`、`DFTScf: false`，不要同时启用两种校正。从头训练时同时绑定 `inputFold/QE/pw.scf` 和 `inputFold/QE/pw.relax`：初始随机池用前者做单点，每一代的 ML 候选用后者做固定晶胞 BFGS 离子弛豫。两份模板应使用可比较的赝势、截断能和电子设置。仅把实际选中的末态几何与同一步的能量、力、应力加入训练。作业概览可展开各代查看入选编号、BFGS 步数、相对 ML 输入的最大位移以及更新前后的模型。SSH 工作台对应配方为 `magus-search-qe-relax-train-nep`；它使用上述双模板和初始训练池。此入口不做变胞弛豫。

**在 SSH 工作台提交主动学习搜索**：打开「计算资源 → 所选 SSH 资源 → 配置资源工具 → MAGUS」，按参考计算选择配方：`magus-search-qe-train-nep` 用单点标签；`magus-search-qe-relax-train-nep` 用弛豫末态，除单点模板外须再绑定 `inputFold/QE/pw.relax`。在同一队列环境登记 `pw`（QE）、`nep`（GPUMD）和 `bwrap`，先用测试输入完成一次配置测试。再选择已授权的科学项目，绑定自己的搜索配置、`pw.scf`、单元素 UPF 和带标签的初始训练集，审核草稿后提交。QE 和训练器在同一次 GPU 分配中工作；工作台不自行指定 GPU 编号。回收后点「查看 QE 标注与逐轮模型」核对各轮选点和模型。除最终势和训练集外，`qe-training-files.zip` 保存逐批 PW 输入输出、分轮模型、训练回执和种群轨迹；赝势保留在原项目输入快照。此 SSH 路径的自动验收使用本地模拟 Slurm/LSF，不代表已在生产集群运行。

**隔离更新（本地 WSL）**：在工具页选择「隔离更新」，选择已授权的 MAGUS 环境，审核草稿后提交。更新器使用已登记源码及三个固定子模块的 Git 对象，不连接上游 GitLab。默认勾选 `--force`，重新编译安装 MAGUS，但沿用基础环境的依赖。`--user` 把文件装到本次候选目录的 `user-site`，不是登录账户的 `~/.local`。取消 `--force` 时，原生 pip 会尝试解析依赖；离线构建所需的后端缺失会导致失败。选中环境需有可用的 bubblewrap（`/usr/bin/bwrap` 或虚拟环境 `bin/bwrap`）。完成后在作业概览核对 Git 提交、Python、MAGUS CLI；「结果」保留安装日志和身份报告。原项目不会改用候选环境。这不是联网升级到最新提交，也不用于给生产队列换版本。

本指南适用于基于官方 `v0.2.9` 的本地集成分支 `integration/magus-cpu-v0.2.9`。官方 0.2.9 安装包不包含这些入口。

打开「工具与资源 → 计算与建模 → MAGUS 结构生成与搜索」。没有选择项目也能查看功能，或展开「内部源码声明与 MAGUS 环境」。连接本地 WSL 并选定计算项目后，点击功能名会打开对应的输入草稿。需要连续运行时，选择「用 MAGUS 生成并计算晶体结构」编写任务计划。

## 并行生成指定组成的晶体

在本地工具页选「结构生成」，设置结构数量、生成进程数和每批结构数。每批数量留空时由 MAGUS 自动分块。勾选「使用组成池」，绑定组成池文件；每行是输入配置中各个化学式单元的整数个数。使用主客结构种子时，原生 `-j` 处理的是不同周期比对应的线程任务，此时不设置分块大小。

SSH 项目在「配置资源工具」中选择 `MAGUS generate -j · process pool`（原生默认组成池）或 `MAGUS generate -j · formula pool`（选择组成池文件）。队列环境须登记 `python` 和 `bwrap` 的绝对路径，CPU 分配数至少等于生成进程数。安装测试通过后，在「运行 MAGUS 作业」选择项目和功能，填写自己的配置，再审阅、提交。回收后点「查看并行生成记录」核对实际返回结果的进程数、分块数和各组成的帧数；「查看生成结构」可逐帧检查几何。私有进程命名空间会复用进程号；工作台为这个多进程入口在原生初始化后用作业 ID 和进程号设置 NumPy 随机种子，并随分块记录保存种子。这些是生成的候选结构，不包含能量或弛豫结果。

固定提交中，独立的 `generate -j` 在单个节点上运行，整个科学作业只需要一次队列提交。`search` 的 `generator.mode=parallel` 才会发出额外的调度器子作业，这两条执行路径分别验收。

## 用空间群和片段生成下一代（SMFR）

本地「结构搜索」勾选「空间群挖掘与片段重组」。SSH 项目在所选资源上测试 `MAGUS search -smfr · EMT` 或 `fixed NEP`，再从「运行 MAGUS 作业」绑定项目自己的输入。计算环境需能导入 pymatgen 的对称性分析和分子匹配模块。此入口支持体相、串行搜索、显式元素组成池，不需要建立任务图。`formula-pool.txt` 每行按 `symbols` 的顺序给出一种允许的原子数，例如 `symbols: [Al]` 时一行 `8` 表示 Al₈。

保留原有种群、体积及计算器设置，在搜索配置里选用 `spg_miner`、`frag_gen` 或两者。例如：

```yaml
spg_miner: {mine_ratio: 0.8, mine_probabilities: 0.8}
frag_gen: {neighbor_dis: 3.9, path_length_cut: 2, n_community: [2, 7]}
```

这里 `neighbor_dis` 的单位为 Å，数值来自铝的小规模验收。当前采用原生默认共价半径判键，不接受带 Python 类型标签的逐元素对键长表。选择已有势时还要绑定相应 `nep.txt`。本轮入口不与 `-p`、`-m` 或续算叠加。

本地作业详情或队列「回收结果 → 查看空间群与片段记录」列出每代获正挖掘权重的空间群数、代末选入库的多原子片段数，以及随机候选中实际用了这些片段的结构数。获正权重不等于该群已被选中；片段入库也不等于下一代用了它。数值为 0 是有效观测，不会自动重投。原始空间群跟踪记录、最终片段库及逐代摘要均可回查。

## 单次 CPU 分配中的并行搜索（PaMagus）

本地项目：从 MAGUS 工具页打开「结构搜索」，勾选「并行生成和弛豫」，分别设置生成进程数和弛豫进程数（目前各 1–2）。SSH 项目：在已登记 `python` 和 `bwrap` 的资源上配置并测试 `MAGUS search -p · EMT` 或 `MAGUS search -p · fixed NEP`，授权后从「运行 MAGUS 作业」选择自己的输入。固定 NEP 路径需要已有势文件，不训练模型。两种入口都不需要任务图。

在配置中把 `num_para_generator` 和 `num_para_calc` 设为表单中对应的进程数；计算器 `mode: serial`。两个进程池依次运行：生成用 2 个进程、弛豫用 2 个进程时只需一次 2 CPU 分配，不是 4 CPU，也不会另投子作业。`kill_time` 是单个原生任务的等待秒数，不改变队列 walltime。后续代的随机生成比例使用 `rand_ratio`（例如 `0.5`），不要只写普通搜索的 `randRatio`：固定版 PaMagus 不读取这个拼法。此版本不能同时使用 `-m` 或 `generator.mode: parallel`。进程没有返回、传回的弛豫结果不完整或与保存的轨迹不符时，不会显示为已验证的并行搜索。原生结构筛选仍可使最终种群小于初始种群。

本地结果概览和队列「回收结果 → 查看并行搜索记录」都可核对每代实际返回结果的进程 PID、弛豫数和保留数。队列作业还可查看末代结构。只核对两步弛豫并不证明结构已收敛。

## 在 SSH 队列分派搜索生成子作业

在「计算资源 → 所选 SSH 资源 → 配置资源工具」选择 `MAGUS search · EMT · queue generation`，或选择带 `fixed NEP ML` 的版本并绑定主计算器和 ML 计算器的模型。队列环境须登记 `python`、`bwrap`；项目必须允许父作业和至少一个子作业同时运行。功能测试也会提交子作业，审阅后再启动。测试通过并授权科学项目后，用「运行 MAGUS 作业」选择自己的文件，不需要任务图。

在配置中填写 `generator: {mode: parallel, queueName: 你的队列, numCore: 1, numParallel: 2}`。`numParallel` 对应表单的「最多并行子作业」（1–8）；另设「整次搜索的子作业上限」（最多 128）。父搜索也占一个并发名额。每个子作业用 1 CPU，内存、项目时限和队列与父作业相同。上限不足时本次搜索失败，不自动新增配额。两项作业类型目前均支持生成初始种群和后续按需补群；固定 NEP 的 ML 搜索不包含重新训练。

提交后点「核对原作业状态」，可看到每个分块的 Job ID、状态及轨迹是否已返回父搜索。回收后可看末代结构和每个子作业的原始输出哈希。取消父搜索后不再派发；服务只向调度器确认身份的原子作业发送取消。遇到状态未知，请保留原作业等待核对，不要再建一份。

### 让训练池由队列生成，并在父作业中训练 NEP

选择 `MAGUS search -m · queued ML pool + GPU NEP training`，额外登记所选环境中的 GPUMD `nep` 程序，给父作业申请一张 GPU。选择三个输入：搜索配置、主计算器用的参考 NEP、带能量和力标签的初始训练集。配置 `MLCalculator: {calculator: nep, jobPrefix: ML, mode: serial, initTimes: 1, …}`，并设置 `poolSize`。`mlpool1` 的每个生成分块都消耗一个子作业名额；初代生成和后续补群也分别计数。例如，三个阶段各使用两个分块，整次搜索的上限就至少为 6。

MAGUS 从训练池中选点，用主计算器写入标签，再调用父作业中的训练器。`DFTScf: true` 是原生分支名：如果主计算器用的是参考 NEP，新增标签仍来自 NEP，不是密度泛函理论（DFT）结果。请按研究体系设置体积（`minVolume`、`maxVolume`，单位 Å³）；两者指整个晶胞，不是每原子体积。任务结束后点击「回收结果」核对训练轮数、标注数和**本次作业训练得到的势**；展开「各轮训练集与势文件」可分别核对训练池与各代新增的结构数、累计标注数和模型 SHA-256。训练器使用的测试集是训练集副本，损失不反映独立测试误差。

## 从中断的本地搜索续算

在「计算作业」打开已取消或失败的本地独立搜索，点击「续算 → 创建续算草稿」。草稿概览显示父作业、需要重做的代数和检查点文件数；输入页列出来源和原生命令。核对后点击「提交计算」。创建草稿本身不提交；若响应丢失，重试只找回同一份草稿。运行结束后，概览会显示最后完成的代数。

固定版从原生日志最后一条 `Generation N` 和最近的 `volRatio` 恢复，同时需要第 N−1 代的已完成种群。工作台从原作业复制日志、最佳种群、保留种群、此前各代的轨迹与选择记录；如果使用了组成池，也核对原快照。原父作业不被修改，本代尚未完成的中间轨迹不用于继承。随机遗传操作会重新运行，不保证与未中断轨迹逐帧相同。第一代尚未完成、缺少可读的上一代、全局种群可能已被本代部分覆盖或作业状态未知时，不创建猜测性的续算。这不是给已完成搜索追加代数，也不恢复在线 NEP 训练器或嵌套队列的子作业。

## 从 SSH 队列的原作业续算

在「计算资源 → 所选 SSH 资源 → 配置资源工具 → 最近的 MAGUS 作业」打开已中断的独立搜索。核对原作业状态后点击「创建续算草稿」。草稿列出原作业的队列 Job ID、要重做的代数、检查点文件及各自 SHA-256。点击「审阅完成，提交到集群」才会申请新作业。再次打开同一个父作业，创建操作会找回已有子作业，不会重复申请。结果回收后点击「查看续算结果」，核对重做的代数和最后完成的代数；点击「查看末代结构」可逐帧检查。

原队列、环境、已测试的计算器和项目授权必须保持有效；检查点必须仍在该作业的共享目录中。普通搜索和使用已有势的 ML 搜索可以沿此入口恢复。旧版队列安装没有登记续算执行文件时不能据此重建同一环境；状态未知的作业先核对状态。此入口不恢复训练器或嵌套子队列。

## 运行 MAGUS 自带的测试

在「MAGUS → 原生自测」填写一项套件名（如 `formula_pool`）、匹配模式（如 `generator_*`），或填 `*` 运行全部套件。目标环境需要可用的 BeautifulReport；作业不读取项目提交的测试脚本。本地在「概览」展开测试方法，SSH 项目选择经队列测试并授权的 `private.magus-test`，回收后点「查看自测结果」。

每次作业保留 MAGUS 自己生成的 `MagusTestReport.html` 和与之关联的 `selftest-results.json`。桌面读取报告数据，不运行 HTML 脚本。没有匹配的用例、全部跳过、失败或错误、汇总与用例行不一致，都会明确标出，不能据退出码 0 判断成功。有通过也有跳过时单独列出跳过数。这些是软件测试，不等于生产队列或外部计算器通过验证。

## 用已有搜索结果做代际统计

选择「MAGUS → 表面与代际分析 → 代际统计」。填写要分析的连续代数，选择 `results/good.traj` 及从 `raw1.traj` 开始的每代原始轨迹。可选择导出 Excel 或 SVG，绘图标签可填逗号分隔的算子名（例如 `random,rattle`，以轨迹实际包含的算子为准）。SSH 资源可测试并授权 `private.magus-tool-analyze`，再从「运行 MAGUS 作业」选择科学项目自己的轨迹和导出选项。

原生命令按每代轨迹中的 `enthalpy` 计算均值、最小值和最大值；另在所选 `good.traj` 中按 `energy` 找总能量最低的结构，不要求它属于最后一代。作业概览或队列「查看代际统计」显示两者。已勾选 SVG 导出时，点「查看原生统计图」可直接查看本次作业生成的图。`generation-native.txt` 保留 MAGUS 原生输出（包括各组成及算子列）；选择导出时会同时保留 `generation-statistics.xlsx` 或 `generation-statistics.svg`。原生图中的算子子图统一标作 ΔE，但 `random` 列实际是这一代随机结构的焓，不是相对于父结构的变化量。非随机、非种子算子使用 `enthalpy − parentE`。表格导出需要目标环境中可用的 pandas Excel 写入引擎，示例使用 openpyxl。分析不产生新的能量或力，也不证明搜索收敛。

## 结构变异、板层切分与合并、衬底对称性

在本地 MAGUS 工具页选「结构变异」，指定配置和已有的 ASE 种子轨迹，勾选一个或多个算子并填写子代数。工作台用固定版 `magus mutate` 写出 `offspring.traj`。同一种子可选 `rattle` 扰动原子，或在主客结构配置中设 `OffspringCreator.chainslide` 后选择 `chainslide`。这些操作只改变几何，不计算新结构的能量或力。独立变异复用上述算子参数（包括位移区间和对称性选项），但 `mutate` 会等概率抽取勾选的算子；`OffspringCreator.*.prob` 不是此命令的最终抽取概率。

「表面切层」使用原生 `magus tool --inputslab`。选择 VASP 格式的板层结构，并输入三或四个递增的分数坐标 z 边界，例如 `0,0.25,0.75,1`。每个区间 `(a,b]` 对应输出轨迹 `Ref/layerslices.traj` 中的一帧；恰在下边界的原子不属于该区间。原子会先被折回晶胞，因此 z=0 的原子不会进入从 0 开始的第一层。先按具体结构选边界，核对各层原子数。在同一个「表面与代际分析」草稿中，可以将操作改为「衬底对称性分析」并选择已有层轨迹。MAGUS 的 `tool --mine-substrate` 只读取最后一帧。结果页显示该帧的化学式、序号、空间群、沿 [001] 的投影和候选层群；不能据此认定某个重构已经发生。可同时查看原生日志 `substrate-native.log` 与结构化报告 `substrate-symmetry.json`。

「板层合并」运行 `magus tool --getslab`。选择表面配置 `input.yaml`、有序的 `Ref/layerslices.traj` 和 `Ref/refslab.traj`。层的顺序为体相层、可选缓冲层、表层；配置中的 `buffer` 应与帧数一致。原生程序根据 `vacuum_thickness` 添加真空，写出含原子约束的 `slab.vasp`。本地可在结果页预览该结构。SSH 科学项目使用 `private.magus-tool-getslab`，回收后点「查看合并后的板层」，展开「原子约束」可查看从 1 开始的原子编号及其固定的 a、b、c 分数坐标方向。该操作不运行 VASP；ASE 已拆分遗传算法模块的环境需要安装与该版本兼容的 `ase-ga`。

在 SSH 资源中，先在所选队列测试 `magus-mutate`、`magus-tool-inputslab` 或 `magus-tool-mine-substrate`，再给科学项目授权对应的 `private.` 功能。衬底分析的科学作业回收后，点「查看衬底对称性」读取本次作业的结果。由「运行 MAGUS 作业」选择自己的文件和参数。完成后点「回收结果」，再点「查看子代结构」或「查看各层结构」切换帧。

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

**使用已有 NEP 势：** 在 MAGUS 工具页选择「已有 NEP 势（nep-noselect）」并打开结构计算或搜索。给「作业输入」中的 `config.yaml` 和 `inputFold/NEP/nep.txt` 绑定已授权源文件；单点或弛豫另需 `structures.traj`。配置中写 `MainCalculator: {calculator: nep-noselect, jobPrefix: NEP, mode: serial}`，`symbols` 必须是势文件支持的元素。工作台冻结输入字节与 SHA-256，以实际环境中的 PyNEP 加载势；文件不兼容则预检失败。多步工作流可用 `model-NEP-nep` 端口绑定模型。

使用 EMT 或 LJ 计算或搜索时，在 `MainCalculator` 中写明 `calculator: emt` 或 `lj`、各阶段不同的 `jobPrefix` 和 `mode: serial`，相应文件暂存为 `inputFold/<jobPrefix>/emt.yaml` 或 `lj.yaml`。多阶段模板一一对应。轨迹使用 ASE 格式，长度单位 Å。

**原生 ML 搜索（`search -m`）：** 工具页另有「ML 搜索 · 使用已有势」，与普通结构搜索分开。为两个计算阶段分别设置 `MainCalculator.jobPrefix: NEP`、`MLCalculator.jobPrefix: ML`，给两个模型输入绑定各自的真实文件；`MLCalculator.calculator` 使用 `nep-noselect`。在结果中检查 `results/mlraw1.traj`、`results/gen1.traj` 以及相应的选择记录。这个流程不包含用新结构训练势函数。

**让 MAGUS 训练新势（本地 GPU）：** 登记环境时填写 GPUMD 的 `nep` 程序，给项目授权对应 GPU。在工具页选择「ML 搜索 · 在 GPU 上训练新 NEP 势」。绑定配置、参考势和带能量与原子力标签的扩展 XYZ 初始训练集，选择显卡编号。参考计算器 `MainCalculator` 与训练计算器 `MLCalculator` 使用不同目录；训练阶段例如 `MLCalculator: {calculator: nep, jobPrefix: ML, mode: serial, initTimes: 1, generation: 100}`。设置 `poolSize` 指定初始候选池；启用 `DFTScf` 时还需 `initNum`、`minNum`。这里 `serial` 表示训练程序在本次 GPU 分配中运行，不再提交子队列。运行记录可回收 `mlFold/ML/nep.txt`、`loss.out` 和各轮的训练回执。本地项目工作流可用 `train-ML-xyz` 输入端口绑定训练集，用 `model` 输出端口取得训练得到的新势。原生插件的 `test.xyz` 和 `train.xyz` 使用同一批样本。此路径未在唐楼验收。

**主客结构（host–guest structure）：** 给 `seed.vasp` 提供无约束、单元素的块体 POSCAR。`OffspringCreator.guestperiod.ratios: [[3,2],[3,4]]` 对随源码提供的 Li 种子生成 56、64 原子的两个公度近似结构。若显式给 `number`，必须与比例数一致。省略 `HGDectector` 且显式指定主客算子时自动启用；整数 `0` 关闭、`1` 开启。仅带种子的定向生成需要识别开启。

**查看队列搜索结果：** 打开这次搜索的集群运行记录，选择「回收结果 → 查看末代结构」，用「上一帧 / 下一帧」查看候选结构、总能量（total energy，eV）和最大原子力（maximum atomic force，eV/Å）。展开「本次计算使用的势文件」可核对 NEP 模型摘要。回收和切换帧均不重提作业。没有带帧预览的旧作业仍可按文件核对。

**连接两个节点：** 将 `magus.generate` 的输出端口 `structures` 接到 `magus.calculate` 的输入端口 `structures`；给两节点分别绑定 `config`。每份计算器模板在工作流中使用 `template-<jobPrefix>-<emt或lj>` 文件端口，例如 `template-EMT-emt`。工作台冻结上游运行 ID、输出端口和 SHA-256，后续节点从该轨迹读取，而不是按同名文件猜测。结果面板中的文件检查不评价收敛性或势函数精度。

## SSH 计算资源：用自己的 NEP 势提交搜索

打开所选资源的「配置资源工具 → 运行 MAGUS 作业」。选择**科学项目、环境、队列和 MAGUS search · NEP**，填写项目授权目录内的配置和 NEP 势文件绝对路径。点击「准备科学作业草稿」，核对文件名、SHA-256、资源及脚本；再点击「审阅完成，提交到集群」。此步骤不需要创建工作流图。队列使用站点的默认 walltime，应用仍在分配内限制本次作业的运行时间。

在同一页核对原作业状态，结束后点击「回收结果 → 查看末代结构」。离开后可从该资源的「最近的 MAGUS 作业」找回原作业。若没有可选的项目与功能，请先在对应队列完成下面的工具测试，并在科学项目中授权已激活功能；安装测试的作业号不代表科学搜索已提交。

### 在队列内训练新的 NEP 势

在该资源的「配置队列与环境」登记可执行文件：名称为 `nep`，路径为计算节点可见的 GPUMD 训练程序绝对路径。选择允许分配一张 GPU、能够导入 MAGUS 和 PyNEP 的环境。测试 `MAGUS search -m · GPU NEP training` 时，审阅训练程序路径、SHA-256 和测试输入。科学项目需另行授权 `private.magus-search-train-nep`。

在「运行 MAGUS 作业」选择同一训练功能，提供配置、已训练的参考势和带能量及力标签的初始训练集。此模板在 `MainCalculator` 中设 `calculator: nep-noselect`、`jobPrefix: NEP`，在 `MLCalculator` 中设 `calculator: nep`、`jobPrefix: ML`，两个计算器均设 `mode: serial`。MAGUS 在作业分配内调用训练器，不另投子作业。回收结果后可查看训练轮数、标注结构数、新势文件位置及摘要。使用参考势打标签不等于 DFT；固定版插件复用训练样本作为测试样本，此处不提供独立测试误差。

## 在所选队列上测试 MAGUS

在所选 SSH 资源打开「配置资源工具 → MAGUS」，无需选择「接入其他软件」。选择 `MAGUS search · NEP` 或 `MAGUS calculate · NEP` 可直接填写该资源上模型、配置和结构的位置；只显示该资源作业服务实际提供的选项。模板只填写定义，不会自动安装、提交、激活或授权。队列登记的 Python 必须能导入上述固定检出的 MAGUS，计算节点须能读取该源码、已安装的作业服务文件及 Python 环境。没有该版本时先准备软件，不要用另一个节点的成功回执代替。

选择普通生成、种子生成、计算、搜索或三个诊断模板之一。核对项目、队列、CPU 数、时长和输入；计算模板需要一个实际可读的 Al 轨迹，种子模板需要 Li POSCAR，可将示例路径替换为已授权文件。确认后在分配的节点运行最小测试。只有该次测试和输出检查通过才会出现 `private.magus-…` 激活记录。项目另行授权后可在任务图中使用，例如 `private.magus-generate → private.magus-calculate`；这两个节点的 `structures` 端口格式都是 `ase-traj`。队列、环境或输入变动时重新核对。远端回执保留 `native_exit_code`，因此诊断命中可以区分于计算退出成功。

本轮队列测试使用本地 Slurm、LSF 模拟调度器执行实际程序，没有连接生产集群。唐楼必须在其实际环境取得独立的队列回执后，才能报告该资源可用。
