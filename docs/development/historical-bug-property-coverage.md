# 历史缺陷属性测试

基线为 `eb365da8`。基线可达的 351 个 Git 提交中，提交消息筛出 112 个修复候选，97 个候选修改了测试目录或测试脚本。计数包含两条合并提交。提交消息有泛化描述的综合修复，也有未标明 `fix` 的行为修复。下表记录已定位到源码、规格和可执行属性的 11 个历史提交，并列出本轮新增修复。其余候选的逐缺陷归因、既有测试有效性及完整覆盖仍待核对。[软件规范](../software-specification.md) · [历史版本记录](../../CHANGELOG.md) · [0.2.15 规格审核](spec-review-0.2.15.md)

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
| 本分支续修 | 指导模块通过异步文件句柄读取内容和状态。拒绝句柄写入及元数据变更，撤权后停止读取，关闭句柄仍然可用。 | [服务商、上下文与隐私](../software-specification.md#服务商上下文与隐私) · [指导文件 I/O](../../agent/skills/policy-io.mjs) | 已在 Windows 隔离文件上证明基线可把权限从 `0666` 改成 `0444`。修复后路由在调系统接口前拒绝，权限保留 `0666`，读取字节一致。 |

修复前重放在忽略目录中的基线源码副本完成。每次只替换目标实现及所需的同一份前置契约，使用相同测试数据观察行为。表内缺少旧接口的行为只登记了当前结果。候选清单、原始重放输出和系统文件权限回执在 `.studio/historical-property-audit/`。

## 重放方法

测试使用当前 Node 和 Python worker 入口。每个生成属性执行 64 个独立案例。默认种子为 `3737137760`。失败报告包含可重放的种子和案例编号。针对某个断言重放时，通过 `STUDIO_PROPERTY_SEED` 指定种子，`STUDIO_PROPERTY_CASE` 指定从 `0` 到 `63` 的案例。清除案例环境变量后会恢复全量案例。Node 与 Python 的生成器独立，两个入口的同号案例各由自身的生成器产生。

```powershell
node scripts/test-node.mjs --file=tests/agent/historical-bug-properties.test.mjs --file=tests/contracts/historical-bug-properties.test.mjs --file=tests/frontend/historical-bug-properties.test.mjs
node scripts/test-worker.mjs --pattern=test_historical_properties.py
```

单次种子共运行 15 个生成属性、960 个案例，另有一个系统文件权限回归。属性使用 Electron 组件测试入口、真实 SQLite 保存与重读、worker 的 Slurm 脚本生成器及 MCP 工具清单。集群、材料 API、模型服务和 GPU 观测使用本地夹具。此组证据的范围是软件契约与回归行为，实际 GPU、模型和生产集群未使用。[Agent 测试](../../tests/agent/historical-bug-properties.test.mjs) · [契约测试](../../tests/contracts/historical-bug-properties.test.mjs) · [前端测试](../../tests/frontend/historical-bug-properties.test.mjs) · [worker 测试](../../backend/worker/tests/test_historical_properties.py)
