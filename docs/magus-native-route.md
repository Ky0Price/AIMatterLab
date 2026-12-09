# MAGUS 全部原生插件的共用入口（代码已接入，待运行验证）

截至 2026-11-28，工作台提供固定 MAGUS 2.5.0 的 **39 个计算器注册名和 2 个连接器**的共用配置入口。新增代码覆盖此前没有独立草稿路线的 `gromacs`、`intermol_lmp`、`vaspc`、`m3gnet`、`mace-cluster`、`mace-noselect`、`miao`、`mtp-lammps`，并复用原生计算、搜索和 ML 生命周期。别名也计入 39 个名称；这个数量不表示 39 种程序已经安装或实测通过。

本批只检查代码和数据契约，没有运行科学计算、训练、生产队列或 Electron。历史实算仍见[计算器状态表](<magus-calculator-status.md>)，不算作本次通用入口的验收。

## 从工作台创建作业

- **0.3.7 离线模板**：在工作区首页打开 MAGUS，选择计算或搜索，然后选择「全部原生插件」。JSON 可导出；此处不启动计算。执行请走下一条 SSH 路径。
- **旧版（≤0.3.5）本地 WSL**：打开高级原生计算草稿，选择 `magus.calculate` 或 `magus.search`，勾选「全部原生插件 → 使用原生配置入口」。选择计算器或连接器、CPU／单张 CUDA GPU。计算操作另选单点计算 / single-point calculation（SCF）或结构弛豫 / structural relaxation。
- **独立授权 SSH**：在资源工具中选择 `MAGUS · native calculate/search · CPU/CUDA`，沿用原有配置、项目授权、审阅和提交。配置示例使用 LJ，只检查共用路线，不证明其他计算器或 GPU 算子已经可用。科学项目可通过原生选项和自己的项目清单更换插件，不沿用配置示例的数据。
- 两条路线都需要资源登记 `bwrap`。需要外部程序时，在同一资源登记对应程序；需要 Python 插件时，在选定的 MAGUS 环境独立安装。工作台不自动安装软件或下载模型。

基本输入为配置、模型选择映射；批量计算还需要 ASE 轨迹。模板、赝势、拓扑、种子和训练标签通过项目文件清单绑定。例如：

```json
{
  "schema": "aimatterlab-magus-inputs-v1",
  "files": {
    "config.yaml": "project/native-config.yaml",
    "native-models.yaml": "project/model-selection.yaml",
    "structures.traj": "project/structures.traj",
    "inputFold/MACE/mace_setting.yaml": "project/mace-setting.yaml"
  }
}
```

普通模板和数据放在 `inputFold/`、`Seeds/`、`blocks/` 或 `data/`。不能把程序、Python 脚本、pickle 模型或 POTCAR 作为项目上传文件。项目文件路径仍按原有项目权限冻结并记录 SHA-256。

配置使用原生 MAGUS 参数，不为每个插件重新定义一套表单。例如：

```yaml
symbols: [Si]
formula: [1]
MainCalculator:
  calculator: mace-noselect
  jobPrefix: MACE
  mode: serial
  maxStep: 50
  relaxLattice: true
```

选择主动学习 / active learning 时，勾选「使用 MLCalculator」，将参考计算器放在 `MainCalculator`，将所选 ML 插件放在 `MLCalculator`。主动学习中的参考标注、数据更新、训练和下一步势加载由原生流程调用。`naive` 和 `share-trainset` 沿用原生列表配置；各阶段必须使用不同的 `jobPrefix`。

## 模型和可信脚本从资源选择

在资源的程序登记中填写 `magus_runtime`，可使用同一 MAGUS Python 的绝对路径。在该程序旁维护 `.models.json` 清单，例如程序为 `/opt/magus/bin/python` 时使用 `/opt/magus/bin/python.models.json`：

```json
{
  "schema": "aimatterlab-magus-native-models-v1",
  "models": {
    "mace-si": {
      "path": "/opt/models/mace-si.model",
      "sha256": "替换为真实的64位小写SHA-256",
      "kind": "file"
    }
  }
}
```

项目只选择模型 ID、哈希和阶段内目标名：

```yaml
MACE:
  mace_pot.model:
    model: mace-si
    sha256: 替换为资源登记的真实SHA-256
```

没有模型时提供空映射 `{}`。支持 `file`、`directory` 和 `script`；目录哈希是按相对路径排序，对每个普通文件拼接 `relative_name + NUL + size + NUL + sha256 + LF` 后求 SHA-256。脚本和序列化模型是资源管理员信任的可执行内容，不是普通项目数据。执行前核对实际字节，复制到本次阶段目录；不从网络补全。

| 插件 | 共用入口需要的阶段内容 |
| --- | --- |
| `m3gnet` | 资源目录 `matgl-model`，包含 MatGL 模型和配置 |
| `mace-noselect`、`mace-cluster` | `mace_setting.yaml`，显式 `model_paths` 或 `model` 指向同阶段资源模型 |
| `mace` | 初始模型按需使用 `mace_pot.model`、`init_mace_pot.model`、`mace_desc.model`；项目提供 `mace_train.yaml` 和标签数据 |
| `mattersim-noselect` | `mattersim_setting.yaml` 和资源权重 `msim_pot.pth` |
| `mattersim` | `msim_pot.pth`、项目训练参数 `msim_train.txt`、资源可信脚本 `finetune_mattersim.py`；不隐式获取预训练权重 |
| `miao` | 资源 TorchScript 模型 `model.pt` |
| `chgnet` | 资源 checkpoint `chgnet.pth.tar`；已有专用入口仍可使用其原来的随包权重路径 |
| `ani` | 资源保存的、具有 `.ase()` 方法的 TorchANI 模型对象 `ani-model.pt`；已有专用入口保持原来的 ANI-1ccx 路径 |
| `dp`、`dp-noselect`、`dp-otf` | 资源冻结图，默认 `graph.pb`；在线训练另需项目 `input.json` 和标签。需要随机 dropout 的在线策略必须使用真正支持 `keep_prob` 的图，不模拟不确定度 |
| `mtp`、`mtp2`、`mtp-lammps`、`mtp-noselect` | 项目文本 `pot.mtp`、CFG、`mlip.ini`；使用登记的 `mlp`，LAMMPS 路线另需 `lmp_mtp` 和输入卡 |
| `gromacs` | 项目 `scf.mdp`、`top` 和 `smiles` 所指的分子结构文件；资源登记 `gmx`。内部以零步力计算供 ASE 优化器使用 |
| `intermol_lmp` | 项目拓扑、分子结构和 `in.scf`／`in.relax`；资源 `intermol` 指向可信 `convert.py`，另登记 `lmp` |
| `vasp`、`vaspc`、`confine` | 项目 INCAR、KPOINTS 和受限势参数；资源目录 `paw-library`，普通 VASP 使用 ASE 所需 PAW 树。普通 VASP 登记 `vasp`，受限补丁版本登记 `vasp_confine`（保留站点补丁声明） |

## 本批补充的兼容逻辑

- 补齐 MACE cluster、MatterSim active、CASTEP 的串行方法，以及 VASP 受限分支中缺失的对象和参数传递。
- MACE、MatterSim、NEP 训练在本次分配内前台执行，不创建嵌套调度作业；保留训练返回后的工作目录和模型重载。MACE 的 FPS 描述符调用补上串行路径。
- 补 DeePMD 已注释的推断和数据接口，在线弛豫保留实际逐步不确定度；训练失败会传播，不把参考计算器回退结果标为 ML 计算成功。
- 修正 MTP 固定势路径、单进程命令和带 rank 后缀结果收集；补选点、扰动和 ML 连接器的生命周期转发。
- GROMACS 使用原子映射读回力，旋转回输入坐标系；应力 / stress 由其 virial 张量按 `P = 2(Ekin − Xi)/V` 转换到 ASE 的拉伸为正约定。公式依据 [GROMACS 分子动力学手册](<https://manual.gromacs.org/current/reference-manual/algorithms/molecular-dynamics.html>)；尚未以独立数值差分验证。
- 修正 Miao 对展平 virial 做转置的张量处理，以及 InterMol/LAMMPS 返回应力的单位转换。上述数值相关改动均待实算核对。

## 结果和当前边界

成功后回收轨迹、结构帧预览、原生日志、调用报告和有大小上限的 ZIP。ZIP 包含原生搜索记录、训练日志和本次新模型；不导出资源模型、可信脚本或 PAW 原文件。超过 120 MiB／4096 文件的部分列在归档内的收集说明中，原文件保留在作业目录。失败时保留错误摘要和可用日志，不自动重提。

当前通用路线在**同一个 CPU 或单 GPU 分配内串行执行插件**。不接管嵌套队列、多节点 MPI、多 GPU 分布式训练；已有专用队列生成入口保持独立。设备选择不意味着插件原生支持 CUDA；外部程序及 Python 包的版本、模型类型、元素范围、许可和训练脚本仍须匹配。原生搜索参数被直接保留，不代表所有搜索算子组合均已验证。

本批完成的是入口和调用链的代码覆盖。需要在实际环境进一步确认依赖版本、模型读取、数据格式、取消和失败回收、数值单位与收敛行为；生产测试按使用顺序后续进行。
