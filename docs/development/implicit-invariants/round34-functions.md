# 本轮函数补查、证明与反例

对照[软件规范](../../software-specification.md)与原 [422 项逐函数清单](README.md#逐函数补查证明与反例)，范围从用户入口追到异常出口、IPC、数据所有者和外部回执。下列证明是带前提的源码推导。有限实测和反例在相应行或证据段标注。可执行属性入口、基线种子和修复结果见[改动与验收](round34.md)。

## 修复后的不变量

| 编号 | 命题、推导及边界 | 实现 |
| --- | --- | --- |
| F062 | 令 `s` 为页面接受过的主进程序号。每项权威观察在序号小于 `s` 时无状态写入，其余令 `s` 取当前或更大的序号，归纳得到 `s` 单调。局部拒绝只在动作票据仍当前且 `s` 与动作开始时相等才发布错误。该推导依赖主进程序号契约。 | [SoftwareUpdate](../../../frontend/features/settings/SoftwareUpdate.tsx) |
| F089 | 令 `t` 表示已提交渲染树的范围身份。不同任务修订、连接、工具或目标生成新的 `t`。异步回执只有在捕获身份等于提交身份时可写，渲染又只显示等于本帧身份的预览。故范围切回同值时也不会复用第一次进入的身份。当前确认缺失则提交入口结束。已经发送的远程请求由其服务端所有者处理。 | [RoadmapExecutionPanel](../../../frontend/features/workflows/RoadmapExecutionPanel.tsx) |
| F112 | 排队读的最早外部调用点和所有状态发布点共享谓词 `!disposed ∧ epoch=捕获代次 ∧ flight=原请求`。断连、重连和处置改变该谓词。凡变化发生在调用点之前，原读取无调用。已在途的读取可以完成，结果不得覆盖新范围。 | [ObservedRead](../../../frontend/api/observed-read.mjs) |
| F114 | 原生 Worker 一旦构造成功，PDF.js 工厂、加载调用、期限及解析均从同一个 `try` 出口进入 `finally`。加载任务和包装对象的故障分别被吸收，原生端口总会收到终止调用。旧版同步工厂失败可以跳过该调用，修复后以相同失败注入确认终止。 | [readPdfText](../../../frontend/features/conversations/read-pdf-text.ts) |
| A007 | `nativePage(input)` 只有返回空后继或返回与 `input` 不同的游标才可把页交给原生调用方。原地游标在一次请求内可判定。页宽缩小重试沿用原输入，读取不改变已保存会话。 | [conversation-history](../../../agent/sessions/conversation-history.mjs) |
| A007／F092 | 令 `C` 为当前可见链成功消费的输入。成功页的非空后继须不属于 `C ∪ {input}`，而成功后 `C` 仅增加 `input`。归纳可得当前链已接受的后继不能回到已消费输入。拒绝时 `C`、已有消息和原输入都保留，重试可沿原路径继续。权威的最新页、定位或重新打开会新建链。证据包含真实 SQLite 和 React 的 `最新页→A→B→A`。 | [Agent](../../../frontend/features/conversations/Agent.tsx) |
| A025 | 同轮及同项匹配后，历史有正文时，只有同类型、以前一历史全文为前缀的实时项可替代正文。已保存终态总是原终态。故同一轮的迟到流不能缩短已保存回复或降低其状态，对较旧的未知历史顺序无额外假设。 | [conversation-history](../../../agent/sessions/conversation-history.mjs) |
| A082 | 启动的获取顺序是子进程、隔离等待、初始化。若首步同步失败，等待对象尚未创建。之后的失败释放仍属于原子进程和代次的资源。等待拒绝处理在初始化前安装，受控同步故障回放未留下悬挂 waiter。真实服务商可用性需要现场证据。 | [DSH](../../../agent/providers/dsh.mjs) |
| M110 | 第一事务失败不能进入派生发布。第二事务以 `BEGIN IMMEDIATE` 读取当前已提交档案，读出的版本在发布阶段不能被其他写事务修改。旧保存调用稍晚进入发布阶段也只能写当前已提交版本。提交后写说明失败可令说明暂时保留旧的已提交版本。实际 SQLite 双连接验证并发 v2/v3 和失败后恢复。 | [compute-profiles](../../../backend/main/compute/compute-profiles.mjs) · [ssh-service-environment-guide](../../../backend/main/compute/ssh-service-environment-guide.mjs) |
| W104 | 草稿编写入口（`/api/authoring/context`）的键固定分隔项目、名称和完整内容摘要，项目相同且名称不同的派生输入不同。假设 SHA-256 无碰撞，两者不会共用 SQLite 主键。旧键复用要求项目、实际路径和完整摘要均相等，然后在同一 Store 锁中保存。重放相同输入仍得到同一键。两个真实客户端同时导入，两项通过 Worker 重启保留。此前漏记的资产需用户重新选择原文件来补齐来源。 | [authoring_workspace](../../../backend/worker/studio_worker/workspace/authoring_workspace.py) |

## 前端异常出口与跨层接口

| 编号 | 命题、推导及本机观察 | 实现 |
| --- | --- | --- |
| F120 | `useAssetRequest` 成功和错误写当前观察都要求 `owner===ticket ∧ mounted ∧ epoch=捕获值 ∧ sequence=捕获值`。清理只修改同范围且同代次的过期 pending 标记，当前渲染只展示匹配代次。故 `A→B→A` 中旧 A 的结果不能成为新 A 的观察。用真实 TS 和受控延迟回执生成 64 例。已发出的写入由服务端另行核对。 | [useAssetRequest](../../../frontend/features/assets/useAssetRequest.ts#L4) |
| F121 | `decodeUnicode` 以首两字节识别 UTF-16 LE/BE BOM，其余严格按 UTF-8 解码。`collectText` 在附加字符串前累计其 UTF-8 长度，超过字节上限即拒绝，`checkedText` 另拒绝纯空白和所列控制字符。实测 64 个生成用例覆盖三种编码、空内容、非法序列及大小上限。 | [chat-file-text](../../../frontend/features/conversations/chat-file-text.ts#L6) |
| F122 | Office `readParts` 每收到 entry 递增计数，若超过 2,048 即拒绝。选中的 entry 每个限 4 MiB，选中解压字节合计限 12 MiB。成功需每个选中名称都有完成记录，重复名称提前拒绝。`localXml` 排除 DTD、ENTITY 和解析错误，`relationships` 只引用已经解包选中的文件并略过 External。全量浏览器回归包含本地文档解码，容量结论依赖解压器按其回调契约提供内容。 | [read-office-text](../../../frontend/features/conversations/read-office-text.ts#L15) |
| F123 | `ClusterQueueSettings.approve` 读取时和保存应答后均要求同一组件、范围与动作。传输前项目授权指纹和档案版本须仍与确认时一致，成功提示还要求服务返回的策略指纹一致。`boundedTest` 从已保存允许目标取与项目引擎的交集，时长及付费硬限制取适用上限的 min。真实并发权限写入须通过 Worker 的修订与权限校验。 | [ClusterQueueSettings](../../../frontend/features/cluster/ClusterQueueSettings.tsx#L56) |
| F124 | `usePublishedWorkflow` 的原绑定与目标不符时在 IPC 之前结束。IPC 状态、服务准备、连接及档案版本匹配，而且再次读得当前选择相同时才把该选择投影到前端。失去会话所有权或选择已变化时返回未确认。传输动作已经完成时后置检查仅约束本地投影。 | [App.usePublishedWorkflow](../../../frontend/app/App.tsx#L1097) |
| F125 | `connectSavedLocal` 一次只持有一个显式连接票据。清除目标是当次读取的原选择。首次读取后、清除后、引导后及读取设置后分别检查会话代次与所需选择。因而已知的新资源选择不会被旧连接结果覆盖。连接引导及已发出的清除 IPC 的持久效果由对应入口另外核对。 | [App.connectSavedLocal](../../../frontend/app/App.tsx#L1196) |
| F126 | `openChatOriginalRun` 的显式引用路径要求类型、作业号、项目和已核对来源共同命中。具有记录服务代次时核对 ready、scope 和来源，否则再次观察实际 Worker 并比较来源。异步前后的确认共用会话与服务代次守卫。结论适用于有原作业引用的入口，旧的不带引用导航走独立函数。 | [App.openChatOriginalRun](../../../frontend/app/App.tsx#L1701) |
| F127 | `RunDetail.action` 的提交或取消需要原动作修订和用户确认。确认后再次核对原集合代次、运行身份及可操作状态，工作中的身份阻止重复操作。请求提交后持有本地等待状态。异常分支只读取同一个 `run_id` 的状态并刷新，无法自动重新发出提交。真实远端最终结果取决于原服务。 | [RunDetail](../../../frontend/features/runs/RunDetail.tsx#L159) |
| F128 | `ClusterRunPage.inspect` 只接受通过 `readClusterRun` 原作业号检查且检查范围仍当前的响应。先发布原运行状态，再按需读取日志。日志异常只更新对应范围的日志失败和连接提示。日志成为可见结果需当次检查仍当前且 `text` 为字符串。该入口只观察，实际日志完整性由来源服务负责。 | [ClusterRunPage](../../../frontend/features/cluster/ClusterRunPage.tsx#L154) |
| F129 | `readChatFile` 在读取字节前拒绝空文件与超过 20 MiB 的文件。可接受的图片需同时匹配字节签名、图片上限和浏览器解码，失败产生可见错误。PDF、Office 和文本均走本地读取分支。原生 Electron 通过有文本和无文本层的 PDF 场景，完整格式兼容性需要相应源文件。 | [readChatFile](../../../frontend/features/conversations/read-chat-file.ts#L10) |
| F130 | `readPdfText.extract` 每页成功获取 reader 后进入独立 `finally`，正常浏览器 reader 会取消、释放锁并执行页面清理。若注入内部清理的同步抛错，后续同页调用可以被跳过，仍会进入 F114 的外层终止。端口终止是本轮实证的保证，库内部清理全部完成需要更强的前提。 | [readPdfText](../../../frontend/features/conversations/read-pdf-text.ts#L55) |

在 F120、F121 的生成样本中执行的是实际源码。运行 `node .studio/verification/round34-frontend-proof-samples.mjs` 可重放，记录为同名前缀的 JSON。其余行的断点、守卫和前提以源码为依据，由本机浏览器回归覆盖已登记的入口。

## Agent 与 Worker 的补充观察

| 条目或函数 | 证明、反例与可观测边界 |
| --- | --- |
| A022 `nativeList`、`nativeFind` 与 `nativeItems` | 超帧重试保留原游标并将页宽减半直至最小页。单趟查找和目录读取拒绝原地和已见游标。A007 本轮补齐公共入口和连续点击。不同形式的游标若指向相同数据，缺少可信历史时间，或服务商永久重排时，依赖原服务契约，当前观测不足以还原物理先后。 |
| A088 独立 JSONL 分帧与生产子进程 | 独立分帧器可在超限重置后接收下一块，这是可重放的反例。三个生产适配器 Codex、ACP、DSH 的超限回调同步失效原 child，且每条待处理 frame 再核对 child 对象。因此同块和后续块中的旧子进程帧无法发布，该见证无需产品修复。 |
| W025 cgroup 生命周期 | Ubuntu WSL 2 的实际 cgroup v2 委托子树创建两次受限本地运行。父进程与独立会话子进程实际属于同组，限制为每运行 1 CPU、64 MiB。观察正常取消为 `cancelled`，真实到期为 `failed / time_limit`，两次均解除 cgroup 且无活动子孙进程。GPU、其他内核和掉电仍需独立证据。 |
| W038 `Clusters.poll` 与调度观察 | 每次实际读先在锁内取得观察 token。新观察开始后，旧成功和异常均不能写回，已知终态和冲突作业号各自保留。150 种受控交错通过。若真实接收和未接收在本地观察等价，无法证明必定恢复作业号。保留 `unknown`、沿原尝试核对并禁止自动重提符合规格。 |
| W044 暂存分块与完成文件 | 暂存中同偏移只有等字节重放可接受。已发布路径依据项目、名称、长度和 SHA-256 返回旧完整回执，原 inode 及字节保留。桌面等待分块时可接受这份完整回执。该反例只推翻把暂存分块的等字节检查套用到已完成对象的命题。 |
| `Clusters._download` | 原远端身份、尺寸、精确偏移和本地最终摘要共同守护成功回执。短块、错误偏移或身份变化没有完成回执。需要另验第三方直接修改原专用暂存路径及真实网络故障。 |
| `Clusters.submit.reviewed` | 交互认证等待期间释放 Store 锁，恢复后重新核对准备态、快照和项目限额。持久认领成功会消耗可提交状态，同请求沿原记录核对。两套本机客户端与受控调度回执通过，现场真实派发另需观测。 |
| `scheduler_observation.queue_output`、`queue_rows` | 非正常进程输出或无可信绑定时保持 unavailable 或 unknown。作业与 nonce 唯一匹配才接受对应观察。额外复放本机进程超时和输出截断。真实站点格式与留存仍是外部前提。 |
| `workspace_materialize.materialize_input` | 写入同步后排他发布，已占用目标只有实际大小、摘要和身份均匹配才复用。失败清理按自身创建的 inode 核对。已有正常进程退出实证，真实断电、挂载变化和异构内核未验证。 |
| `runtime_guides.sampling_provenance` | 两份输入都必须经过原根目录、稳定读取和对象结构验证。任何失败无法得到已观察结果。该投影只说明已登记来源的数据边界，科学环境仍需独立验收。 |

另用现有真实入口复查 F113 与 F087。F113 的无 key 组件夹具可保留旧任务，但工作台两处生产入口以 task ID 重挂载，跨 task 的原组件回执失去实例归属。同任务重连的实际失败由 F089 单独修复。F087 的图表记录带独立 `sourceLine`，规格未要求 x 轴等于物理行号，超出原命题需要自己的规格依据。

## 本机跨进程证据和剩余范围

- 真实 Windows、WSL OpenSSH 各自登录同一临时环回实例。两套互不共享本地档案的桌面控制器对同一工作区打开各自的交互 Shell，并读回同一 Worker 和同一个作业来源。第二套通过已授权原记录提交一次，第一套看到同一作业与调度标识。调度执行由本地夹具提供。证据 `round34-managed-ssh-loopback.log`。
- 两个独立客户端进程经真实桥接和环回 HTTP 对同一临时 Worker 导入不同名的相同内容。重启该临时 Worker 后读回两个相同的资产标识和原字节。实际 cgroup 取消和到期是另一组独立运行。证据 `round34-worker-two-authoring-clients.*`、`round34-worker-cgroup-actions.*`。
- 当前仍有未逐条证明的函数异常出口、回调与进程交错。原前端、主进程、Agent、Worker 的逐函数索引继续提供定位。此次新增行的证明只覆盖各自的谓词与依赖。真实在线模型及端点、远端 SSH 权限、Slurm/LSF 策略和留存、掉电恢复、全原生按钮矩阵、物理 GPU 与科学结果都缺当前版的端到端证据。

## 桌面主进程函数补查

本轮从原 M001–M112 未直接归到源码位置的入口继续，新增 M113–M132。对照[工具接入与目标配置](../../software-specification.md#可迁移工具与联用单元)、[作业归属与恢复](../../software-specification.md#作业归属与恢复)、[运行证据与结果](../../software-specification.md#运行证据与结果)及[工作台与升级](../../software-specification.md#用户在工作台看见什么)。所有外部返回均取受控夹具或作为证明输入，未连接真实 SSH、Slurm、外部发布源或科学环境。

| 编号 | 命题、证明或反例 | 地点与证据 |
| --- | --- | --- |
| M113 | **已复现并修复。** 在返回的下载响应与尝试打开暂存文件之间已获得响应资源所有权。基线中打开暂存文件的位置在 finally 之外，打开抛错会越过响应清理。修复以后获得响应后立即进入 try，finally 对持有响应无条件关闭，已取得文件描述符才关闭。生成试验核对响应被销毁、返回原错误、没有 accept、暂存目录被移除。 | `backend/main/compute/resource-release-transfer.mjs:15`，`tests/backend/resource-release-transfer.test.mjs` |
| M114 | **已证明并回放实际传输入口。** 以累计 offset 为循环变量，初始值必须是 0 至文件长度的整数。一轮块长大于零且不越界，只有回应准确等于 offset 加块长才能进位。归纳得到每轮已确认位置向文件末尾严格增加。类型错误、负数、越界或错误回应均先于 upload-finish 抛错。受测使用合成上传位置和回执。 | `backend/main/compute/resource-release-transfer.mjs:102` |
| M115 | **已证明单次打开的观察范围。** openRelease 先取得文件描述符并限制普通文件的大小，所有读取、统计和 SHA-256 批次都来自描述符。长度不足即失败。初始摘要完成后核对元数据，transferRelease 在发出 closing receipt 之前再核对一次。该条件支持对同一描述符在所列观察时点的证明，无法覆盖操作系统和第三方程序在这些时点之间不可观察的改动。 | `backend/main/compute/resource-release-transfer.mjs:72` |
| M116 | **已证明并回放。** 预览切片大小为 min(文件大小, 16 KiB)，UTF-8 截断采用流式解码以排除末尾不完整字符。正文有零字节或 UTF-8 无效时只保留大小和完整摘要。对同一内容结论由 M115 的描述符及末次元数据核对支持。 | `backend/main/compute/resource-release-transfer.mjs:89`，试验包括多字节裁切及二进制 |
| M117 | **已证明并回放。** 只有接收流全部落到本地，或者 Git 打包过程完成后才调用 accept。无论 accept 成功或失败，finally 都按原临时根下的身份重新检查并负责清理。若本地清理本身失败，原接口仍可能抛错，见异常边界。 | `backend/main/compute/resource-release-transfer.mjs:48` |
| M118 | **已证明并在实际 Worker 线程回放。** 同一序列化 kind/options 在 pending 中时只返回同一个 Promise。worker 的消息、error、exit 中先至者置 settled，迟到事件不能改写已结算结果。finally 仅当 pending 项仍指向自己才删除，因此失败之后重新尝试可取得新的 Promise。 | `backend/main/compute/preparation-worker-client.mjs:4` |
| M119 | **已证明并回放主进程的故障投影。** 旧数据根观察只有准确识别 available 才报 available，其他返回、解析失败或进程异常统一归于 unavailable。Python helper 的只读、immutable SQLite 观察核对预期表与主库，持久主库完好并不能推出 WAL 实时作业状态。 | `backend/main/compute/existing-worker.mjs:159`、`:182` |
| M120 | **已证明并部分回放。** legacy 启动预检只枚举有限时间、有限数量的进程和当前可绑定的端口。未知状态、stdout 不符或进程错误返回 unknown。available 只代表当时一次 bind 成功，后续另一个进程可改变端口状态，真正启动持久归属必须由引导程序另证。回放只使用本机子进程返回夹具。 | `backend/main/compute/existing-worker.mjs:103`、`:152` |
| M121 | **已证明并回放。** workerConnectionFailure 对优先级有一个互斥序列，依次匹配 WSL 权限、格式阻挡、缺失 WSL、找不到发行版、超时，剩余落固定启动失败。拷贝请求或子进程原文从未进入返回消息。 | `backend/main/compute/worker-connection-failure.mjs:4` |
| M122 | **已证明并回放。** updateDraftWorker 只有同主机、原数据根和认证连接的运行时变化，且同一个无作业、无绑定部署的纯编写草稿，才产生候选。读取项目后验证作者用途及原输入根并复读完整任务、连接和代次。若期间状态变化，则观察后保持不写。正常分支同时推进同源 authoring 与 workspace 绑定。 | `backend/main/workspace/update-draft-worker.mjs:5` |
| M123 | **已证明部署权属构造。** describeWorkflowDeploymentScope 对会话与原服务绑定取摘要，按原目标实际登记及排序后的输入根、环境、引擎及已授权队列生成项目身份。给定同一规范化作用域和同一字节表示的配置，所得摘要确定。ensure 仅当服务回执的 ID、scope 和 policy 精确等于请求才返回。相同语义但对象键次序任意的 JSON 不在摘要相等证明范围。 | `backend/main/workspace/workflow-deployment-scope.mjs:13`、`:41` |
| M124 | **已证明桌面部署页返回的关联。** 开始前明确 taskId、当前会话对该任务归属及未删除。建立前台工作流票据后，连接与同步完成各自再核对票据，最后读回原会话绑定。只有当前仍对应同 taskId 时返回。连接动作的实际远端副作用由其独立 transport 入口控制。 | `backend/main/workspace/deployment-session.mjs:4` |
| M125 | **已证明任务范围并回放。** readTaskInput 只使用已保存项目 ID、当前参数中的文件字段及一个原文件路径。异步后在同项目、同参数修订且仍有原路径引用时返回。任务变更时拒绝旧内容。独立 transport 的服务代次是另一条命题，在整个任务预览的所有传输组合中尚待补证。 | `backend/main/workspace/task-input-preview.mjs:7` |
| M126 | **已证明并回放。** 只有合法版本和确认的更新目录才读原版本完工标记。该分支通过 readBounded 的 0 字节上限把此记录定义为空普通文件。缺失、其他版本及异常大小保留独立结果。它不单独证明整个安装有效。 | `desktop/platform/update-announcement.mjs:12` |
| M127 | **已证明最多一次认领，并复现更强命题的反例。** 事务对固定 version 做读和写，提交后回调才运行。用两个实际 SQLite 连接执行，第一回调故障时第二认领仍返回 false。由此反驳“只要写下认领，就一定实际显示一次”。本地目录间的认领性质独立，规格未要求通知呈现失败后必须重试。 | `desktop/platform/update-announcement.mjs:20` |
| M128 | **已证明 Worker SSH lane 的转发边界。** forward 先捕获当前 transport 和 epoch。进入 Promise 的发出点前与成功回复后均重新验证，用于内部决策的接受状态还要是 100–599 整数。该定义只覆盖使用 serviceTransport 的普通入口，HTTP fallback 自身分支的连接和目标生命周期不同。 | `backend/main/compute/worker.mjs:141` |
| M129 | **已证明下载流和回执的类型界限。** readPublic 只把累计不超出 2 MiB 的块转为正文。超限关闭流并拒绝。对实际文档内容工具的最终投影还要求可读媒体类型和正文无 NUL，只返回最多 18,000 个 UTF-16 码元。真实服务的可用性与文本正确性另证。 | `backend/main/tools/public-software-docs.mjs:47`、`:126` |
| M130 | **已证明工具定义绑定，复跑现有本地入口。** 接受输出证据前先确认冻结 package、function、reference case 三元组。牌号、源码提交或已装程序摘要、输入输出端口、默认值、命令和可定位的支持文件需各自过确认。无法表示的适配形状提前报错而不创建运行。实际科学设备和外部程序仍须另行试验。 | `backend/main/compute/resource-tool-definition.mjs:34` |
| M131 | **已证明并回放。** isRunObservationRequest 对方法、路径及 mcp 取值的正常协议域做穷举。允许域仅包括三条 GET 和两条 POST，均为普通服务通道，其他组合无法获同一个观察分类。 | `desktop/platform/terminal-service/run-observation-request.mjs:2` |
| M132 | **已证明清单与匹配的边界。** 文件源目录注册在本地发布清单。别名匹配构造使用展开名称、去重复及长度优先的正则，匹配键再以相同规范化得到记录。已登记源命中只说明本地固定记录，不能验证真实外部版本。存在重复规范化别名时结果依赖发布清单顺序，需由发行源清单维护保证。 | `contracts/tools/release-tool-sources.mjs:3`、`:11` |

### 复跑

- M113 对 `7020d6e4` 的所需生产文件做精确 Git 归档，使用当前属性。种子 271828 和 314159 各用案例 0–2 重放，六例都在响应仍未清理的断言失败。
- 候选 M113 两种子各通过 64 例。相关资源与 SSH 服务资源三份 Node 文件通过 40 项。
- 补查夹具 `.studio/verification/round34-desktop-supplement.test.mjs` 使用生产入口，10 项通过。证据含真实文件读写、Node Worker 线程、SQLite 两条独立连接、受控服务回执和 WSL stdout。无真实远端访问。
- 输出位于 `round34-desktop-supplement.log`、`round34-m113-baseline-*.log`、`round34-m113-candidate*.log`、`round34-m113-resource-near.log`。

### 剩余边界

- M115、M117 的文件系统同时变更及清理异常路径还需系统级取证。
- M119 与 M120 的真实 WSL 控制器存在代次交错，M122、M123、M128 和 M130 的远端动作及跨客户端合并需现场工作区事件序列。
- M125 的任务身份、所有服务传输以及返回后界面的联合调度仍需额外入口验证。
- M126、M127 的实际安装和弹窗需要独立原生证据。程序退出与交付成功不是同一事件。
