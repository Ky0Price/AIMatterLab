# 任务与科学契约

## 项目授权

`Project.policy` 记录 `engines`、`environments`、`gpus`、`max_seconds`、`max_concurrent` 和 `input_roots`。`local_compute.purpose` 为 `test` 时沿用项目的测试授权，为 `compute` 时还需登记 `cpus` 和 `memory_mb` 两项上限。旧项目缺省为 `test`。根目录为 Linux 绝对路径，Windows 通过 /mnt/<盘符>/ 映射。作业服务独立强制检查，Agent MCP 凭据不能修改项目或环境。

注册环境示例：

```json
{
  "name": "PyDyn 核心环境",
  "executables": {
    "python": "/ABSOLUTE/REGISTERED_ENV/bin/python",
    "gpumd": "/ABSOLUTE/REGISTERED_GPUMD/gpumd",
    "nep": "/ABSOLUTE/REGISTERED_GPUMD/nep",
    "hotpp": "/ABSOLUTE/REGISTERED_ENV/bin/hotpp",
    "pygas": "/ABSOLUTE/REGISTERED_ENV/bin/pygas"
  },
  "repositories": {
    "pydyn": "/ABSOLUTE/REGISTERED_SOURCE/pydyn",
    "pygas": "/ABSOLUTE/REGISTERED_SOURCE/pygas",
    "hotpp": "/ABSOLUTE/REGISTERED_SOURCE/hotpp"
  },
  "skills": {"nep-regression-rmse": "/ABSOLUTE/REGISTERED_SKILLS/nep-regression-rmse"},
  "variables": {}
}
```

loader 变量仅允许 LD_LIBRARY_PATH、LIBRARY_PATH、OMP_NUM_THREADS、MKL_NUM_THREADS。环境 probe 记录实际模块路径、CUDA、源码 commit 与 dirty 标记。注册普通/采样 PyDyn 时分别指向实际环境源码；sampling probe 记录其固定 pyGAS 来源。

## 用户审阅与执行

轻量测试沿用用户委托及项目已有授权。正式本地算力分别记录项目上限和本次 CPU、内存请求，执行端须能实际约束作业进程。申请 GPU 0 时须核对目标上的对应设备及其授权。纯 CPU 作业可在 GPU 授权清单为空时运行，正式算力的 CPU、内存限额仍生效。[本地测试与正式算力](software-specification.md#本地测试与正式算力)

用户单独委托的脚本可通过获授权的作业服务提交，也可按明确委托通过原终端提交并读回调度器作业号。worker 管理的独立作业与按冻结计算图派发的节点，依持久记录标明各自来源。独立脚本和图节点都按本次执行所需检查输入、程序和资源。目标软件缺少必要依赖时保留原错误，修复后再核对。科学建议随回执保留。[弱校验与 Agent 自主性](software-specification.md#弱校验与-agent-自主性)

worker 软件版本和持久作业格式分别标识。凡属兼容升级，新 worker 必须沿原作业标识接管旧作业，继续调度或监控在途作业，并保留历史回执可查。跨运行时观察须核实同一 SSH 身份、工作区及数据根，并检查当前项目权限，分别记录原提交来源和实际观察来源。遇到无法管理旧作业的更新，切换前警示用户并在原服务确认所有在途任务结束；未知尝试须先查清。只有完成不兼容升级后，新 worker 才无须接管旧作业。[worker 更新与旧作业](software-specification.md#worker-更新与旧作业)

用户可只委托准备草稿，也可授权执行具体运行或冻结流程。桌面的「确认并执行」绑定不可变输入。托管计算工具在主进程核对当前会话、项目、原服务、运行身份及该操作的人类指示，worker 按引擎、资源和时限再次验证。要求走已复核流程的运行沿用原执行入口。MCP 无法更改项目授权。[托管计算入口](../agent/tools/managed-compute-tools.mjs) · [worker 项目授权](../backend/worker/studio_worker/compute/registrations.py)

/api/run/input 读取不可变输入文本及哈希；/api/run/revise 仅允许桌面用户修订未提交草稿。旧版本保留 superseded_by 并停止使用；修订标识绑定原任务、参数和文本修改。修改后的源码保留在项目输入目录，独立运行目录保持不可变。

## Run

任务请求必需：

```json
{
  "name": "GPUMD 短任务",
  "project_id": "实际项目 ID",
  "environment_id": "实际环境 ID",
  "engine": "gpumd.md",
  "gpu": 0,
  "max_seconds": 300,
  "idempotency_key": "每次新实验唯一，重试相同请求保留",
  "inputs": {"run.in": "/ABSOLUTE/OWNED_INPUTS/run.in", "model.xyz": "/ABSOLUTE/OWNED_INPUTS/model.xyz", "nep.txt": "/ABSOLUTE/OWNED_INPUTS/nep.txt"},
  "parameters": {"seed": 123}
}
```

inputs 的键是独立运行目录内相对路径，值是授权源文件路径。可包含安全的子目录，不能使用绝对路径、反向遍历或逃逸 symlink。

本地作业从 `draft` 开始。显式验证进入 `validating`，通过后成为 `ready`，失败时回到草稿并保留原因。对支持提交的 `draft` 或 `ready`，worker 核对授权、输入快照与必要执行条件后可以入队（`queued`）。实际运行及终态由启动证据和退出回执确定。进程或提交结果无法确认时标为 `unknown`，保留原尝试和相应资源占用，沿原记录核对。科学验证单独记录 `passed / failed / blocked / not_run`、适用范围及原因。集群作业在分配的执行节点核对启动条件，调度器接单仅证明已经提交。

跨桌面操作使用 worker 返回的 `action_revision`。支持此契约的 worker 在健康响应中声明 `run_action_revision_schema: 1`。桌面提交、取消、修订或续算时在请求顶层原样传回观察到的 `expected_revision`，包含有效值零。普通修订仍返回安全整数。超过安全整数的修订返回字符串，首个值为 `r:0`，以后缀的十进制整数计数。当前修订为字符串时，缺少精确修订的旧客户端仍可读取状态及已有回执。新的写入需要先刷新到支持该表示的客户端。worker 用作业及目标身份核对并发变更，重复提交已派发作业可读回原回执，状态冲突则返回 `run_revision_conflict`。同一项目和作业类型中，创建请求重复使用同一幂等键但改变内容时返回 `run_idempotency_conflict`。取消已发出或送达情况未知时按原作业核对。项目授权使用独立的 `revision`，过期表单保存冲突时应重新读取当前授权。[多桌面并发验收](software-specification.md#多台桌面同时使用一个远程工作区)

每个目录含 simulation/（不可变快照）、results/、console.log、validation.json、reproduction.json、退出收据和进程身份。运行命令按 argv 执行。服务托管主进程组和时限；科学 Python 源码属于用户信任的计算输入，并非 OS 容器隔离。

## 引擎输入

| 引擎 | 必需输入/参数 |
|---|---|
| gpumd.md | run.in、model.xyz（契约必需输入）；run.in 引用的势模型由输入闭环核对；原生单位与初始化显式写入 run.in |
| gpumd.neb | run.in；初末态结构、势模型与 NEB 控制由 run.in 引用并经输入闭环与 neb 契约核对 |
| pydyn.md | run.py 及所有引用的结构/模型；使用 pydyn.dynamics 公共 API |
| pygas.build | 静态 build_bias.py、结构；family、cv_definition、cv_units、atom_selection、pbc_convention、cutoff、output_file |
| bias.validate | bias_file、structure_file、cv_size、cutoff、mode（可选 static/metad/wtmetad/bias/cvonly/opes，AIMatterLab 生产调用归一化为 bias/cvonly/opes）；可附 validation_history、atom_selection、cv_reference、fd_step、fd_atol |
| gpumd.sampling | run.in、model.xyz、GAScfg.yaml、bias；run.in 必须加载确切 bias 与配置 |
| pydyn.sampling | run.py、bias/结构；独立 sampling 环境、SamplingConfig、同一 bias 实例及 hooks |
| nep.train | nep.in、train.xyz、test.xyz（后者是验证集）；prediction 0 |
| nep.eval | nep.in、train.xyz、nep.txt；prediction 1；train.xyz 是 NEP 原生固定预测输入名，可放任意评估/验证/测试数据集（文件名不表示训练用途） |
| nep.analyze | energy_train.out、force_train.out，virial_train.out/stress_train.out 可选；环境登记原绘图 skill；使用 --splits train |
| hotpp.train | input.yaml、配置引用的数据集；可传 checkpoint |
| hotpp.eval | model_file、dataset_file 和对应输入；默认 ASE 数据类型 |
| hotpp.export | model_file、symbols（显式数组）；记录 ase-* / lammps-* 两类消费端 |
| pygas.reweight | bias_file、GASGaussian.txt、fes.yaml |
| pygas.opes-reweight | OPES_COLVAR、fes.yaml；独立于 WTMetaD |

NEP prediction 模式原生只读取 train.xyz 并写出 `*_train.out`。`nep.eval` 直接使用该原生输入与原生输出，不再复制 evaluation.xyz、不做角色别名、不写 evaluation.json；数据用途（评估/验证/测试）由任务描述和运行记录说明，不能仅由 train.xyz 文件名判断。模型 species 顺序和架构必须与 nep.in 匹配。独立性仍需对照模型训练/验证结构的来源哈希，不能仅由文件名判断。

## Bias

内置距离 CV 使用零基原子编号、完整三维 PBC、row-cell 最小镜像，单位 Å；bias 能量单位 eV。只有用户显式选择完整 PBC 才生成该模板。自定义 CV 从代码入口接入，邻居/PBC/原子顺序及 CV 数维需自述。

偏置执行须在实际目标环境重新加载所选序列化产物，核对真实邻居及调用所需的 CV/bias/forces/virial 接口。显式选择的 AOTI 产物不兼容时，保留原错误并停止依赖它的调用。数值验证另有回执。适用时使用 pyGAS 验证程序和 CUDA 有限差分，默认 fd_step=1e-5 Å、fd_atol=1e-4，记录实际检查的原子及 cell 导数。尚未执行的数值检查标记为 `not_run`。引擎动态及重启一致性需要相应的运行证据。MetaD/WTMetaD 建议提供代表性非空历史，列顺序为 bias、CV 0、CV 1…。

不将缺失 virial 标签当作零，NEP -1e6 sentinel 被跳过。FES 短运行输出不等于收敛自由能；采样和重加权参数需保留。

## 续算

续算创建新 Run，并保留 parent_run、旧输入哈希和 checkpoint 来源。

- GPUMD MD/固定 static bias：checkpoint_files 中选 restart.xyz，填写 continuation_run_in 的授权路径。续算输入不得重置 velocity。历史依赖采样需单独 restart 工作流。
- HotPP：选 checkpoint_files、checkpoint、continuation_config（明确增加训练范围的 input.yaml）。checkpoint 复制为独立 resume.ckpt，避免被输出目录迁走。框架的优化器和数据策略恢复能力以实际 checkpoint 为准。
- PyDyn：显式 continuation_script + checkpoint_files。采样还需 paired_manifest，其 schema=pydyn-pygas-pair-v1，服务检查 generation 下 MD/采样文件路径与哈希并一起快照。脚本使用 initializer=[]、load_checkpoint、相同 physical_id/积分器/步长/温控上下文。
- 系统停止后 unknown 不自动重试。找不到成对状态或工具链时保留 blocked/failed，不能只用最后一帧替代完整恢复。

## 桥接与凭据

渲染进程只访问白名单 IPC，contextIsolation=true、sandbox=true、nodeIntegration=false。主进程管理 Codex 与凭据引用。WSL 服务绑定 Linux 127.0.0.1、私有 token 0600，拒绝浏览器 Origin；MCP token 仅允许结构化科学工具。

如果 Windows localhost 转发不可用，桥接通过长期 WSL stdio relay 访问 Linux 回环服务；Agent MCP 使用受 token 限制的 Windows 回环转发，不修改系统网络。OpenSSH 使用现有 config 别名和严格 host key 校验；文件浏览不会接受任意拼接 shell 参数。


### Windows文本另存

开发版的 `file.save` IPC 始终通过本次原生保存对话框选择目标；过去的打开文件 `id` 不再隐式指定写入路径。这是1.0前的行为修正，与界面的“另存”语义一致。取消不写入或发布新grant，写入成功后才返回新目标记录；用户明确选择已有文件仍受系统覆盖确认。渲染进程不能传入路径绕过选择器，项目输入保存仍使用独立工作区接口。
