# 历史缺陷属性测试

基线为 `eb365da8`。基线可达的 351 个 Git 提交中，提交消息筛出 112 个修复候选，97 个候选修改了测试目录或测试脚本。计数包含两条合并提交。现有 60 个可执行属性关联 56 个历史提交，其中 52 个属于消息筛选结果。仍有 60 个消息候选未关联生成属性。单个提交可能含多个修复，未标明 `fix` 的提交也可能修复行为。提交数与缺陷数需要分别统计。[软件规范](../software-specification.md) · [历史版本记录](../../CHANGELOG.md) · [0.2.15 规格审核](spec-review-0.2.15.md)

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
| `d01f8f8b` | 恢复流程草稿时使用原记录的作业服务目录、发行版和端口，拒绝转到同目录但不同端口的服务。 | [作业归属与恢复](../software-specification.md#作业归属与恢复) | 本次核对现行流程来源契约。 |
| `0a881115` | 以任一登记别名选择 OPES，或保留的模式为 OPES，均不会误开本地私有偏置审核。冲突别名返回冲突原因。 | [流程节点的执行条件](../software-specification.md#流程节点的执行条件) · [Bias 契约](../contracts.md#bias) | 本次核对现行入口。 |
| `339d9884` | SSH 指南打开时保留当前原作业目标，重复请求不改写待处理项，关闭后打开最近的不同目标。 | [连接、会话与工作目录](../software-specification.md#连接会话与工作目录) | 本次核对现行指南组合逻辑。 |
| `39bfe1aa` | 后台对话观察只更新跟随对话的项目，保留用户已明确选择的其他项目。 | [用户在工作台看见什么](../software-specification.md#用户在工作台看见什么) | 本次核对现行项目选择规则。 |
| `ffc96c2a` | 无法读取的旧参数草稿保留原始字节。编辑器仍能开启，新修改可独立保存和恢复。 | [服务商、上下文与隐私](../software-specification.md#服务商上下文与隐私) | 旧构造器遇到损坏草稿时抛错。 |
| `ac276106` | 部署错误保存原任务、目标和输入快照。不同任务或作业的成功回执不能解除原未知状态。 | [运行证据与结果](../software-specification.md#运行证据与结果) | 本次核对现行诊断日志作用域。 |
| `c487d4f1` | 续算操作由引擎和已支持的 checkpoint 路线决定。GPUMD 采样入口仅对 static 开放。 | [续算](../contracts.md#续算) | 本次核对现行续算入口条件。 |
| `190b1f47` | 流程步骤按自己当前文件的名称搜索。其他步骤和旧值不会被全局输入或记录误命中。 | [从交付物准备可执行的图](../software-specification.md#从交付物准备可执行的图) | 本次核对现行步骤文件搜索。 |
| `6e1323f0` | 私有更新源使用原站点的凭据，跨站点下载保留 Range 范围并移除凭据。 | [Windows 发布和更新](windows-update-release.md) | 本次核对现行更新源。 |
| `c6a92a42` | 另存总是先选择新目标，取消不写入。写入失败保留旧授权，写入成功才发放本次文件的授权。 | [Windows 文本另存](../contracts.md#windows文本另存) | 本次核对现行桌面文件入口。 |
| `5740cb83` | Windows 启动令牌受限或无法核对时，不解析 Electron 也不启动进程。 | [Windows 启动诊断](windows-startup-diagnostics.md) | 旧版本尚无独立启动校验入口。 |
| `4548541f` | 依赖缓存跟踪安装配置、锁文件和安装钩子，普通构建命令不触发重装。源码锁只发布完整记录并防止争用覆盖。 | [从源码启动桌面](../source-desktop.md) | 本次核对现行文件写入及源码锁。 |
| `2a004576` | 启动入口将实际 Electron 可执行文件路径交给进程，支持重定位的发行目录链接。 | [Windows 启动诊断](windows-startup-diagnostics.md) | 旧启动把别名目录中的路径传给进程。 |
| `7f9ee307` | 输出按任意字节切分时保留协议帧和 UTF-8 字符的顺序。完整超限行被拒绝，缓存始终有界。 | [服务商、上下文与隐私](../software-specification.md#服务商上下文与隐私) | 本次核对现行分帧入口。 |
| `c824e3cf` | ACP 版本观察被取消后不会延迟启动或替换新进程。清理后旧进程监听器释放。 | [服务商、上下文与隐私](../software-specification.md#服务商上下文与隐私) | 旧实现仍复用取消前的启动，未创建新进程所需的版本观察。 |
| `72ecbef5` | SQLite 事件保留按真实序号稳定剪裁，只删除旧事件，作业状态不变。 | [作业归属与恢复](../software-specification.md#作业归属与恢复) | 当时的独立事件保留入口尚未引入。 |
| `8acb76b2` | SQLite 的普通对象与事件都将无穷大及 NaN 保存为 `null`，有限值和维度关系保留。 | [运行证据与结果](../software-specification.md#运行证据与结果) | 旧存储可回读原非有限值。 |
| `57f7de1a` | 工具返回当前选定运行时的回执标识和源码路径摘要。模块路径、未知字段与文件观察清单不会随回执泄露。 | [服务商、上下文与隐私](../software-specification.md#服务商上下文与隐私) | 用前置模块公开入口读取夹具，旧回执含完整模块路径，现行回执只含路径摘要。 |
| `cd19670c` | Tooltip 复合焦点与鼠标处理时，保留原生子控件的所有事件和点击入口。 | [工作台键盘与鼠标交互](../software-specification.md#用户在工作台看见什么) | 旧 Tooltip 覆盖子控件的焦点与鼠标处理。 |
| `19677f5d` | 手工刷新部分失败时报告部分结果，旧资源请求迟到时不给新资源展示成功提示。 | [用户在工作台看见什么](../software-specification.md#用户在工作台看见什么) | 本次核对真实组件和隔离刷新回执。 |
| `978df382` | 渲染恢复中连续退出只保留一个确认提示，推迟后可从托盘打开恢复。 | [用户在工作台看见什么](../software-specification.md#用户在工作台看见什么) | 本次核对现行工作台恢复入口。 |
| `c59b63b2` | 草稿空间不能替代计算项目。只为默认情况建议唯一合格项目，并保留用户明确选择的项目。 | [本地测试与正式算力](../software-specification.md#本地测试与正式算力) · [项目授权](../contracts.md#项目授权) | 本次核对现行部署授权。 |
| `e0998988` | 原服务恢复请求迟到时，切换目标、项目或来回切换的桌面所有权均能阻止旧连接附着。 | [作业归属与恢复](../software-specification.md#作业归属与恢复) | 本次核对真实 WorkerClient 恢复。 |
| `82c2112a` | 保存的普通对话只有在原登记服务中读到同一项目才确认恢复。仅探知服务健康不算恢复。 | [作业归属与恢复](../software-specification.md#作业归属与恢复) · [服务商、上下文与隐私](../software-specification.md#服务商上下文与隐私) | 本次核对真实 WorkerClient 恢复。 |
| `8a965d8a` | Codex CLI 版本偏离时，必须实际核对配置、技能和 MCP 清单；校验通过或被拒绝都不会自行发送消息和执行任务。 | [服务商接入](../software-specification.md#服务商上下文与隐私) | 本次核对现行 CLI 桥的正常握手入口。 |
| `9bd43fee` | 没有模型缓存也可完成 Codex 首次登录准备；账户专用通道不会启动会话、模型或科学工具。 | [服务商接入](../software-specification.md#服务商上下文与隐私) | 本次核对现行账户准备入口，单独替换旧目录模块未重现首次连接缺陷。 |
| `17fe4a1c` | 独立或提升的依赖布局下使用打包器依赖的版本校验，匹配包版本和安装清单，拒绝错误的发布标签。 | [Windows 工作区发布](windows-update-release.md) | 旧入口在隔离依赖布局中无法解析 `app-builder-lib`。 |
| 本分支续修 | 指导模块通过异步文件句柄读取内容和状态。拒绝句柄写入及元数据变更，撤权后停止读取，关闭句柄仍然可用。 | [服务商、上下文与隐私](../software-specification.md#服务商上下文与隐私) · [指导文件 I/O](../../agent/skills/policy-io.mjs) | 已在 Windows 隔离文件上证明基线可把权限从 `0666` 改成 `0444`。修复后路由在调系统接口前拒绝，权限保留 `0666`，读取字节一致。 |

已在 21 个历史提交的修复前源码中重现具体行为差异。重放在忽略目录中的基线源码副本完成。每次只替换目标实现及所需的同一份前置契约，使用相同测试数据观察行为。旧存储和旧元数据投影使用它们各自版本的正常函数入口读回相同数据。表内缺少旧接口或未重现差异的行为只记现行测试。候选清单、原始重放输出和系统文件权限回执在 `.studio/historical-property-audit/`。

## 其余候选的核对状态

七个消息匹配项 `2a39b263`、`c461f641`、`6fb53888`、`dfab3c19`、`211db116`、`66a03864` 和 `a70d0d0c` 属于 Playwright 夹具改造与开发版号更新。逐提交的修改限于检查脚本、文档和版本元数据，在当前记录中归为测试维护。`46310245` 虽以回归记录为标题，仍修改了视图、工具包和运行消息逻辑。综合提交 `03b4cd12`、`078d718d` 等也仍需按影响拆分，不能仅凭标题归类。已覆盖的 56 个提交中同样可能包含尚无对应属性的其他修复。发布后的行为核对需要继续结合首父提交差异和逐版变更说明。

## 重放方法

测试使用当前 Node 和 Python worker 入口。每个生成属性执行 64 个独立案例。默认种子为 `3737137760`。失败报告包含可重放的种子和案例编号。针对某个断言重放时，通过 `STUDIO_PROPERTY_SEED` 指定种子，`STUDIO_PROPERTY_CASE` 指定从 `0` 到 `63` 的案例。清除案例环境变量后会恢复全量案例。Node 与 Python 的生成器独立，两个入口的同号案例各由自身的生成器产生。

```powershell
$audit = node scripts/audit-historical-properties.mjs | ConvertFrom-Json
$properties = @($audit.inventory | ForEach-Object { $_.generatedProperties } |
  Where-Object { $_ -like '*.test.mjs' } | Sort-Object -Unique |
  ForEach-Object { '--file=' + $_ })
node scripts/test-node.mjs @properties --test-name-pattern='^[0-9a-f]{8}:|^read-only guidance|^native read-only guidance'
node scripts/test-worker.mjs --pattern=test_historical_properties.py
```

默认种子和 `42` 各通过 53 个 Node 测试和 9 个原生 Windows Python 测试，共计 7,808 个生成案例。每个种子执行 61 个生成属性和 3,904 个案例，外加一个真实文件权限回归。属性使用 Electron 组件测试入口、真实 SQLite 保存与重读、实际 HTTP 终端网关、worker 的 Slurm 脚本生成器及 MCP 工具清单。集群、材料 API、模型服务和 GPU 观测使用本地夹具。此组证据的范围是软件契约与回归行为，实际 GPU、模型和生产集群未使用。[Agent 测试](../../tests/agent/historical-bug-properties.test.mjs) · [主进程测试](../../tests/backend/historical-bug-properties.test.mjs) · [契约测试](../../tests/contracts/historical-bug-properties.test.mjs) · [桌面测试](../../tests/desktop/historical-bug-properties.test.mjs) · [前端测试](../../tests/frontend/historical-bug-properties.test.mjs) · [worker 测试](../../backend/worker/tests/test_historical_properties.py)
