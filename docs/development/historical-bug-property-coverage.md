# 历史缺陷属性测试

基线为 `eb365da8`。基线可达的 351 个 Git 提交中，提交消息筛出 112 个修复候选，97 个候选修改了测试目录或测试脚本。计数包含两条合并提交。已把 29 个历史提交与 33 个可执行属性关联，其中 25 个属于消息筛选结果。其余 87 个消息候选仍待逐缺陷归因和核对。单个提交可能含多个修复，未标明 `fix` 的提交也可能修复行为。提交数与缺陷数需要分别统计。[软件规范](../software-specification.md) · [历史版本记录](../../CHANGELOG.md) · [0.2.15 规格审核](spec-review-0.2.15.md)

`node scripts/audit-historical-properties.mjs` 从本地 Git 重建 351 条清单，逐条报告提交消息、历史测试路径和当前带提交编号的属性测试路径。可传入包含这些历史来源的本地提交 ID 重建其他基线。脚本在属性所标提交不存在时失败。清单中的历史测试路径只反映提交涉及的文件，属性的实证记录见下表。[清单生成入口](../../scripts/audit-historical-properties.mjs)

| 修复来源 | 生成输入覆盖的行为 | 规格对照 | 修复前重放 |
| --- | --- | --- | --- |
| `26c5106d` | 数字 ID 和 AlphaID 均按材料 ID 查询，非法混合 ID 在查询前被拒绝。 | [可迁移工具与联用单元](../software-specification.md#可迁移工具与联用单元) · [材料查询工具契约](../../agent/builtin-skills/studio-data-workflow/references/materials-project.json) | AlphaID 被拒绝。 |
| `e47df3cc` | 两种 Electron 控制台事件签名返回相同级别和文本，覆盖空文本、换行和多字节字符。 | [工作台错误反馈](../software-specification.md#用户在工作台看见什么) · [Electron 事件兼容用例](../../tests/desktop/console-message.test.mjs) | 当时的兼容函数尚未引入。保留现行接口的属性。 |
| `5e919f4b` | 合法偏好设置可保存。添加随机未知字段使整个更新被拒绝，原设置保持完整。 | [服务商、上下文与隐私](../software-specification.md#服务商上下文与隐私) · [设置契约](../../desktop/settings-schema.mjs) | 当时的校验内嵌于桌面 IPC。保留现行接口的属性。 |
| `c73e29f3` | Slurm QoS 在部署草稿、部署校验及批脚本中逐字一致。LSF、畸形标识和科学参数各沿自己的输入规则处理。 | [授权与资源限额](../software-specification.md#本地测试与正式算力) · [Slurm 和 LSF 实际目标](../ssh-cluster-management.md) | 旧草稿拒绝 QoS 字段，worker 生成的脚本缺少 QoS 指令。 |
| `fcf946be` | 修改文件用途绑定只替换对应输入。同名不同目录可区分。用途仍被其他字段引用时保留文件，参考字段不传给适配器，修改普通参数保留旧清单。 | [从交付物准备可执行的图](../software-specification.md#从交付物准备可执行的图) | 本次核对现行绑定和适配器参数入口。 |
| `f1a5eb7f` | 指导读取允许常规读取，拒绝写模式或变更函数，且拒绝发生在底层文件操作前。 | [服务商、上下文与隐私](../software-specification.md#服务商上下文与隐私) · [指导文件 I/O](../../agent/skills/policy-io.mjs) | 旧包装器允许写模式请求到达底层函数。 |
| `a8192773` | 实时和历史回合中的空回复不打断终端工具分组。后续真实回复到达时在原位置拆组。 | [会话展示与工具摘要](../software-specification.md#用户在工作台看见什么) | 旧界面被空消息拆成多个工具组。 |
| `cce53879` | 原工作区预览、确认与交接失败时使用各阶段操作编号，保留原输入路径和 SSH 请求目标。 | [连接、会话与工作目录](../software-specification.md#连接会话与工作目录) · [工作台报错](../software-specification.md#用户在工作台看见什么) | 旧工作区预览未记录所属操作编号。 |
| `fcf946be` | SSH 目标改变后忽略迟到的工作区确认候选，避免为旧连接展示确认操作。 | [连接、会话与工作目录](../software-specification.md#连接会话与工作目录) | 本次核对现行组件。 |
| `70ef342b` | GPU 观测保留名称中的逗号，保留每张设备与计数的对应。不可用计数以空值表达，无法识别的设备 ID 报错。 | [本地算力与设备](../software-specification.md#本地测试与正式算力) | 旧解析器拒绝带逗号的设备名。 |
| `08e02e37` | 多次列举 MCP 工具复用已构造的 schema，调用方修改自己得到的嵌套结构不会污染后续结果。 | [工具接入与版本化定义](../software-specification.md#工具接入与版本化定义) | 同一段调用旧版构造三次 schema，现行版只构造一次。 |
| `ea48f2c3` | 畸形退出回执保存在原位置，作业保持待核对。重复观察同一回执稳定，收到有效回执后清除过时错误并按实际结果结算。 | [作业归属与恢复](../software-specification.md#作业归属与恢复) · [Run 契约](../contracts.md#run) | 旧实现将含浮点退出码的畸形回执记为成功。 |
| `1c9dc2e1` | 在真实 SQLite 目录中，继承本项目工作区的会话可保存草稿，写入其他任务被拒绝，已有产物和执行状态保留。 | [从交付物准备可执行的图](../software-specification.md#从交付物准备可执行的图) | 旧入口为继承工作区的草稿隐藏了 `present_task`。 |
| `d7ae55c9` | 提交结果未知时，重启后继续禁止重提。其他来源、会话、作业类型不能解析原提交，只有匹配的最新只读观测可以确认。解析失败回执时保持 `automatic_retry=false`。 | [作业归属与恢复](../software-specification.md#作业归属与恢复) · [运行证据与结果](../software-specification.md#运行证据与结果) | 本次核对现行主进程提交账本及公开回执。 |
| `5ed66f53` | 缺少原准备快照、修订不符、候选重复或作业已结束时，工作流隐藏无效核对动作。 | [弱校验与 Agent 自主性](../software-specification.md#弱校验与-agent-自主性) | 本次核对现行核对契约。 |
| `e8ba66a7` | 重开时恢复各自的未发送文本，迟到确认按原草稿版本清理，不覆盖另一个会话或后续编辑。 | [会话草稿](../software-specification.md#服务商上下文与隐私) | 本次核对现行草稿存储和确认入口。 |
| `6174f825` | 新会话在主进程确认前保留原所有者，旧回调无法换回会话，确认后当前回调才可切换。 | [工作台会话交互](../software-specification.md#用户在工作台看见什么) | 本次核对现行会话选择控制器。 |
| `55b0a79d` | 部署草稿保存跨重载保留最新编辑和原 mutation ID，较旧的回执只推进保存修订。 | [核对并冻结的草稿和执行状态](../software-specification.md#从交付物准备可执行的图) | 本次核对现行部署草稿保存入口。 |
| `8767e6b3` | 已切换执行快照后，旧准备或执行按钮不会派发请求，新按钮仍可准备当前作业。 | [流程节点的执行条件](../software-specification.md#流程节点的执行条件) | 调用旧处理器产生一次过时的写入请求。 |
| `086d6962` | 多段日志持续追加时保留窗口内最长的完整 Unicode 后缀，超额剪裁不破坏完整字符。 | [运行详情和日志](../software-specification.md#运行证据与结果) | 当时的分块缓存尚未引入。保留现行接口的属性。 |
| `bf3ccccf` | 不同级别标题及不同列数和对齐方式的表格按输入呈现，保留表头与数据。 | [工作台会话呈现](../software-specification.md#用户在工作台看见什么) | 旧解析器把这些内容当作段落。 |
| `58f3d61d` | 带人工改动的字段仍用原标签展示，说明和键名由备注提供。实际参数值保持独立。 | [工作流参数与人工修改](../software-specification.md#从交付物准备可执行的图) | 本次核对现行字段显示契约。 |
| `225a6748` | 仅缺失的正式 Codex 版本路径迁移到最新的已安装普通文件。可用固定版本和自选路径保留。 | [服务商与受控 CLI](../software-specification.md#服务商上下文与隐私) | 当时的独立解析入口尚未引入。 |
| `e57c0928` | AIMatterLab 的 Codex 子进程使用空的独立目录，继续传递普通启动环境，原配置和凭据文件留在原处。 | [服务商、上下文与隐私](../software-specification.md#服务商上下文与隐私) | 本次检查私有目录分配和进程环境。 |
| `c36fc2b4` | 在多次终端交接后，忽略缺少租约、旧租约和其他会话的尺寸或关闭请求，当前租约仍可操作。 | [连接的会话租约](../software-specification.md#连接会话与工作目录) | 旧终端代理接受缺少所有者校验的尺寸请求。 |
| `49f30a25` | 会话尚未创建时，兼容 API 的连接诊断能传到桌面，避免查询尚无标识的历史记录。 | [服务商与工作台交互](../software-specification.md#服务商上下文与隐私) | 旧桥先按空标识访问会话目录。 |
| `bb2ebdf4` | 真实 HTTP 工具网关接受正整数分页尺寸，保持协商的最小传输页与正确序号，认证前输出不会回放。 | [终端会话租约](../software-specification.md#连接会话与工作目录) · [共享终端协议](shared-terminal.md) | 本次核对现行代理与终端控制器。 |
| `e4c21903` | 模拟丢失登录证明时沿原 SSH 通道重试预览或确认，目录命令每次只发送一次。 | [连接、会话与工作目录](../software-specification.md#连接会话与工作目录) | 旧 SSH 路由在证明超时后未发出新的挑战。 |
| `088aa7a7` | 私有 CV 复制限制只匹配实际输入中的精确条目、所属项目目录与原作业目录，与输入排列无关。 | [项目授权与数据作用域](../contracts.md#项目授权) | 本次核对现行私有输入选择入口。 |
| `70864167` | PyDyn 必需模块、引擎、解释器与注册源码位置必须匹配当前探测回执。不同解释器、缺少模块及同前缀的其他源码目录都被拒绝。 | [目标资源配置](../software-specification.md#目标资源配置) · [引擎输入](../contracts.md#引擎输入) | 本次核对现行回执校验。模块导入证据使用本地夹具。 |
| 本分支续修 | 指导模块通过异步文件句柄读取内容和状态。拒绝句柄写入及元数据变更，撤权后停止读取，关闭句柄仍然可用。 | [服务商、上下文与隐私](../software-specification.md#服务商上下文与隐私) · [指导文件 I/O](../../agent/skills/policy-io.mjs) | 已在 Windows 隔离文件上证明基线可把权限从 `0666` 改成 `0444`。修复后路由在调系统接口前拒绝，权限保留 `0666`，读取字节一致。 |

修复前重放在忽略目录中的基线源码副本完成。每次只替换目标实现及所需的同一份前置契约，使用相同测试数据观察行为。表内缺少旧接口的行为只登记了当前结果。候选清单、原始重放输出和系统文件权限回执在 `.studio/historical-property-audit/`。

## 重放方法

测试使用当前 Node 和 Python worker 入口。每个生成属性执行 64 个独立案例。默认种子为 `3737137760`。失败报告包含可重放的种子和案例编号。针对某个断言重放时，通过 `STUDIO_PROPERTY_SEED` 指定种子，`STUDIO_PROPERTY_CASE` 指定从 `0` 到 `63` 的案例。清除案例环境变量后会恢复全量案例。Node 与 Python 的生成器独立，两个入口的同号案例各由自身的生成器产生。

```powershell
$properties = @(
  '--file=tests/agent/historical-bug-properties.test.mjs',
  '--file=tests/backend/historical-bug-properties.test.mjs',
  '--file=tests/contracts/historical-bug-properties.test.mjs',
  '--file=tests/desktop/historical-bug-properties.test.mjs',
  '--file=tests/frontend/historical-bug-properties.test.mjs',
  '--file=tests/integration/shared-terminal-access.test.mjs',
  '--file=tests/integration/ssh-workspace-timeout.test.mjs'
)
node scripts/test-node.mjs @properties --test-name-pattern='^[0-9a-f]{8}:|^read-only guidance|^native read-only guidance'
node scripts/test-worker.mjs --pattern=test_historical_properties.py
```

默认种子和 `42` 各通过 29 个 Node 测试与 6 个 Python 测试。每个种子执行 34 个生成属性和 2,176 个案例，外加一个真实文件权限回归。属性使用 Electron 组件测试入口、真实 SQLite 保存与重读、实际 HTTP 终端网关、worker 的 Slurm 脚本生成器及 MCP 工具清单。集群、材料 API、模型服务和 GPU 观测使用本地夹具。此组证据的范围是软件契约与回归行为，实际 GPU、模型和生产集群未使用。[Agent 测试](../../tests/agent/historical-bug-properties.test.mjs) · [主进程测试](../../tests/backend/historical-bug-properties.test.mjs) · [契约测试](../../tests/contracts/historical-bug-properties.test.mjs) · [桌面测试](../../tests/desktop/historical-bug-properties.test.mjs) · [前端测试](../../tests/frontend/historical-bug-properties.test.mjs) · [worker 测试](../../backend/worker/tests/test_historical_properties.py)
