# 桌面主进程、计算入口和更新的证明与反例

审计固定在 aa38fff7 的代码与上一轮 M001–M107 盘点。软件规格以[计算资源与作业归属](../../software-specification.md#计算资源)、[科学输入与结果](../../software-specification.md#输入调用与输出)、[Agent 委托](../../software-specification.md#agent-协作与安全边界)与[工作台](../../software-specification.md#用户在工作台看见什么)为准。证明针对表内明确的状态空间。所有外部服务响应均作为输入。证据来自实现分支分析、隔离进程和本机文件系统、单独记录的既有回归。[原始清单](main.md) · [既有证明](../software-spec-invariants.md)

下文 C 为原连接对象及代次，O 为原所有者，R 为持久修订，H 为可读回的规范化快照摘要。单个主进程的无 await 区段视作不可交错。SQLite 证明只用同一数据库中的已提交事务和读取。摘要比较用于检测更改，由摘要相等得到内容相等须假定相关摘要无碰撞。真实远端、外部运行时版本和操作系统事件另有证据边界。

## 连接与作业入口

| 编号与核对点 | 有界证明、反例或缺口 |
| --- | --- |
| M001 连接计划取消 | **已证明。** current 要求计划上下文、worker 意图和连接代次相符。abortOwnStart 只对未进入 connected 的计划处理，并要求其保存的启动同时匹配意图、代次，以及当前在途启动或当前已定位目标。若另一启动推进代次或意图，至少一个等式失败，原计划无法关闭后者。若只是用户改变上下文，仍允许关闭原计划自己未完成的连接。[compute-connection.mjs](../../../backend/main/compute/compute-connection.mjs#L30) · [连接入口用例](../../../tests/backend/compute-connection.test.mjs) |
| M002 旧端口确认 | **已证明。** 存在 legacyPort 时，成功路径要求已有 active 计划、同一计划与同一任务、未在途、原计划处于待确认状态、合法端口，且请求不带 distribution、advanced、newSource。只有原路径上的指定端口可变。类型、取值或任一来源差异均提前抛错。[compute-connection.mjs](../../../backend/main/compute/compute-connection.mjs#L40) |
| M003 连接打开重放 | **已证明。** 固定一个控制器及有效缓存项，对已有 requestId 只比较整个请求的摘要。相同摘要返回原 Promise，不匹配抛出 request_changed。新请求占用记录后异步完成，第二请求经过同一映射。认证成功转移仍受原连接的新鲜传输证明和修订检查约束，成功后才丢弃认证缓冲及输入请求。[ssh-connection.mjs](../../../desktop/platform/terminal-service/ssh-connection.mjs#L139) · [登录夹具](../../../tests/integration/ssh-login-completion.test.mjs) |
| M004 控制通道超时 | **已证明。** 已认证连接调用 verified 时捕获代次。检查抛出控制超时只把失败带回。代次未变且仍为认证状态的其他明确错误才调用 lost。该函数增加代次、置为不可用、清除输入请求，前代通道取不到新证明。[ssh-connection.mjs](../../../desktop/platform/terminal-service/ssh-connection.mjs#L115) |
| M005 关闭及清理确认 | **已证明。** 进入关闭先推进代次并置 closeProof 为假及状态为不可用，再等待退出观察。有退出证据才提交已关闭。如果所属控制对象的清理返回错误，清除 proof 并回到不可用，保留具体错误码。退出证明是否最终成功都无法恢复开始关闭后的旧代次。[ssh-connection.mjs](../../../desktop/platform/terminal-service/ssh-connection.mjs#L339) |
| M006 配置保存与实时采用 | **已证明。** 配置保存退化为普通写入的早期分支依据原类型、版本、内容差异和是否占用。实时路径先捕获原档案、准备租约，在采用请求前再次核对原持久版本。未确认提交时 finally 尝试撤销准备锁。已保存持久配置与已经实时采用分别取证，本条容许已保存但实时采用未知。[compute-profile-environment-save.mjs](../../../backend/main/compute/compute-profile-environment-save.mjs#L7) |
| M009 项目授权跨进程 | **已证明。** 对固定键 [projectId, profileId]，每次成功 set 在一个原子写入中同时替换目标、允许状态和新 UUID。假设 UUID 不重复，归纳得到任意一次同键已提交更改都会使持久授权版本与旧捕获值不等，恢复旧允许值也不恢复修订。其他键写入保持本键。两个真实 Windows Node 进程和同一 SQLite WAL 数据库验证四组操作，覆盖同键撤销、撤销后再授予、其他项目和其他档案。该实验证明桌面授权目录关系，远端 Worker 授权与实际命令另有身份。[managed-project-access.mjs](../../../backend/main/compute/managed-project-access.mjs#L20) |
| M010 终端列表及获取 | **已有证明，复跑。** 列表在异步存活观察后同步复查原对象、持久新鲜版本与租约。获取路径在返回确认后再次读取同一键，故能识别复核前已完成的撤销、撤销后重授及租约对象替换。证明至最后本地复核点。[终端获取和列表](../software-spec-invariants.md#桌面终端授权跨连接的失效边界) · [同键变化试验](../../../tests/backend/managed-compute-resources.test.mjs) |
| M011 终端审批范围 | **已证明。** 审批完成后检查 owner 和存续状态，还须经相同审批守卫。审批等待期间原 owner、修订、到期时间或工作区变化，前提式至少一项失败。在同一个控制器中，当前待批项与收件作用域一致才能消耗该请求。已经到达远端的命令需由原请求回执判定结果。[workspace-terminal-authorization.mjs](../../../backend/main/compute/workspace-terminal-authorization.mjs#L186) · [终端上下文](../../../tests/backend/spec-workspace-terminal-invariants.test.mjs) |
| M012 终端已派发命令 | **已有证明，复跑。** 持久认领键由会话、资源及请求标识确定。写入包含原摘要，重复只对同摘要返回原状态。直到明确无派发才允许移除，连接断开或回执写回失败保持认领。多个进程共享注册目录的模型还需在派发前完成独占认领或由远端去重。[原证明](../software-spec-invariants.md#工作区分配终端授权与写入回执) · [独立目录读取器](../../../tests/backend/spec-workspace-terminal-invariants.test.mjs) |
| M013 健康核对票据 | **已证明。** verified 先同步捕获 C、O、目标及工作区绑定。等待状态后先断言整个元组相等，再比较 status。只在全部相等及 connected 同时成立时返回原票据。使用端异步读后再次调用断言时，另一个目标的成功读无法提交新绑定。若元组可在期间改变后还原，需相应的代次推进才能识别该变化。[verified-worker-scope.mjs](../../../backend/main/compute/verified-worker-scope.mjs#L6) |
| M017 健康回执 | **已证明。** 对原连接发出观察。预算耗尽、报错、健康根或运行策略不一致，或连接和来源证据变化，均不能到达 connected 返回。SSH 路径还对主机身份与可用的运行时 ID 逐字段检查。只读证明以已连接通道为起点。[worker-status.mjs](../../../backend/main/compute/worker-status.mjs#L10) · [SSH 来源测试](../../../tests/integration/ssh-worker-source.test.mjs) |
| M019 未确认提交 | **已有证明，复跑。** 本地恢复只接受原来源、原会话、原项目、原作业与原尝试。新读标记使较旧完成失效。即使标记最新，也须核对持久当前 attemptId。释放条件是由精确协议解析取得的未开始回执。真实服务器派发次数需要远端证据。[managed-compute-attempts.mjs](../../../backend/main/compute/managed-compute-attempts.mjs#L31) · [提交尝试测试](../../../tests/backend/spec-submit-attempt-invariants.test.mjs) |
| M021 无任务计划所有者 | **已证明。** 有 taskId 时直接返回。否则三个原始字段都非空才对 JSON 三元组取摘要并以固定前缀命名。对有效的字符串三元组，假设摘要无碰撞，改变一字段将改变合成所有者。还假定实际任务 ID 不用保留前缀。[schedule-owner.mjs](../../../desktop/platform/schedule-owner.mjs#L5) |
| M022 历史来源恢复 | **已证明 SSH 子域。** 原绑定不在当前连接时返回需原 SSH，未发出状态观察，也不会自动落到 WSL。允许观察时在返回前复核选择和原绑定。项目查找也重新检查连接与代次，项目缺失不能得到可写的判定。[worker-restore.mjs](../../../backend/main/compute/worker-restore.mjs#L7) · [SSH 恢复](../../../tests/integration/ssh-worker-source.test.mjs) |
| M023 控制台时限 | **已有局部证明。** 按本地单调观察代次和独立有效时间复核。来源或主连接变化使旧现场证据无法作为当前就绪。实际站点或服务的状态仍需新的网络观察。[计算控制台观察有效期](../software-spec-invariants.md#工作区分配终端授权与写入回执) |
| M025 SSH 进度及错误投影 | **已证明。** 阶段只从有限集合选取。不识别错误码用固定回退，版本只接纳三个范围内整数，errno 限制为正整数且至多 4095。进度的成功分支检查固定类型和 0 ≤ completedBytes ≤ totalBytes ≤ 16 MiB。其余输入为空。[ssh-service-state.mjs](../../../backend/main/compute/ssh-service-state.mjs#L20) |
| M026 远程通道隔离 | **已证明本地调用边界，待现场。** 托盘隐藏只改变本窗口。显式关闭调用当前桌面注册的代理关闭入口。同步出口没有发送作业取消请求。两客户端与远端 worker 是否观察到相同作业结果，仍需规格中的独立配置、共同真实工作区和调度器。[桌面注册](../../../desktop/main.mjs#L1115) · [托盘](../../../desktop/platform/managed-tray.mjs#L1) |
| M027 双桌面来源收敛 | **真实回环通过，现场并发待证。** 在独立后台 Windows 桌面用 Windows OpenSSH 与 WSL OpenSSH 登录同一个临时 sshd。两套隔离目录的桌面控制器在一个 Node 进程中使用不同档案 ID 和版本，经两个真实连接确认同一工作区及 Worker 身份。本地夹具收到试验提交，双方读回同一作业及调度标识。主进程发现明确为同一服务或有保存的精确离线身份才接入。生产 SSH 两个桌面进程、并发操作与实际调度派发计数仍须现场取证。[managed-compute-services.mjs](../../../backend/main/compute/managed-compute-services.mjs#L44) |
| M028 档案、连接与缓存 | **待组合。** 档案指纹、持久授权修订和连接代次在各自入口核对。真实 WSL 到 SSH、原服务并发重登与同名资源冲突组合仍缺共同轨迹。[resource-binding.mjs](../../../backend/main/compute/resource-binding.mjs#L15) |


## 工作区、运行与资产

| 编号与核对点 | 有界证明、反例或缺口 |
| --- | --- |
| M031 晚到的 Agent 复查 | **已证明保存边界。** 用本轮开始时的修订作为 b。提交重新取读 task 后，对手工字段修订大于 b 的值优先采用当前保存值，对流程图用 manualRoadmapRevision 选择。复查结束若发现 b 后的手选编辑则标 stale，只有其余准备条件也成立才能记录就绪。不同进程同时向一般保存入口写入旧读值的性质另见 M057。[task-records.mjs](../../../backend/main/workspace/task-records.mjs#L278) |
| M032 JSON 兼容查询 | **已有证明，复跑。** 对正常 JSON 对象与没有重复归属键的可往返字符串，JavaScript 比较和 SQLite 索引键比较相等。其他待比值沿旧读法。两路径保留同样的目录顺序再过滤当前任务。命题依赖当前 SQLite 构建及记录列编码。[索引证明](../software-spec-invariants.md#逐段核对及证据边界) · [工作流索引属性](../../../tests/backend/tool-workflow-owned-index.test.mjs) |
| M033 删除按行主键 | **已有证明。** 事务取得按实际所有者筛得的目录主键集合 K，再且仅按 K 删除。保存 ID 可能与主键不同，实际删除参数取自筛得的原键，因此保持任何不属于 K 的行。[原证明](../software-spec-invariants.md#反例与修复) |
| M034 已批准输入映射 | **已证明。** 外部拷贝依据实际会话可用的已批准参数值。只接纳成功的复制回执进入映射。替换把原数组或原参考路径按映射逐个处理，未返回成功条目保持原值。同一来源出现在多个字段不会改变独立字段归属。[task-authoring.mjs](../../../backend/main/workspace/task-authoring.mjs#L29) · [复制映射](../../../backend/main/workspace/task-authoring.mjs#L85) |
| M035 未命名工作区 | **已证明本地附着边界。** 在当前草稿未选正式工作区时可以准备输入。发布前核对相同会话、项目、服务、配置和工作区。任何已发生的可观测变动导致 guard 失败，因而不能把结果附到另一草稿。已写入原输入服务的文件由原调用范围管理。[task-authoring.mjs](../../../backend/main/workspace/task-authoring.mjs#L60) |
| M038 人工审阅与 AI 审阅 | **已证明。** 对合法可序列化任务，reviewFingerprint 是有序规范化快照的摘要。人工回执继承需通过本地目标、工作流版本、当前任务、确切回执 ID、指纹和具体引擎条件的合取。任一条件不符则仍只可能使用对应当前参数版本的 AI 审阅，或返回空。两类回执有不同身份空间。[review-authority.mjs](../../../backend/main/workspace/review-authority.mjs#L4) |
| M039 审阅缓存的代次 | **已有证明，复跑。** 归纳不变量为一个任务的每次刷新使用全新 Symbol。删除键只使映射缺席，重插的值永远不会与删除前同一引用相等。任何需要原代次的检查都拒绝过期回执。这不依赖缓存大小及其他任务请求顺序。[review-authority.mjs](../../../backend/main/workspace/review-authority.mjs#L30) · [保留与过期属性](../../../tests/backend/review-epoch-retention.test.mjs) |
| M040 审阅内容分页 | **已有证明，复跑。** 成功读取以原任务、原权限和原声明的快照身份核对字节、摘要和路径。页号只能在既定文件的读取合约中解释。读前后重查泄漏范围，必要时保持失败而不写入审阅状态。[工作流审阅的所有权和分页](../software-spec-invariants.md#工作区分配终端授权与写入回执) · [分页回归](../../../tests/backend/workspace-review-paging.test.mjs) |
| M044 下游草稿物化 | **已证明单入口。** 保存先按旧预览重新生成并比较闭包，再按此次文件集合逐条物化及校验读回。任意一步失败在保存引用前退出。最后一次新鲜闭包与归属校验通过后才调用保存。成功条目各自证明其内容，失败前留下的文件不获得这次草稿的新引用。[task-consumer-stage.mjs](../../../backend/main/workspace/task-consumer-stage.mjs#L36) |
| M045 部署草稿与准备 | **已证明。** 保存路径拒绝不相同的预期草稿修订。配置经合法化后与当前配置相等时，不推进当前部署修订。准备入口捕获两个修订和配置，其重复动作仅在三者相同时共享进行中的操作。保存的持久请求也只在两类修订相符时复用。[task-deployment.mjs](../../../backend/main/workspace/task-deployment.mjs#L12) |
| M046 部署发布与科学语义 | **已证明。** 返回成功准备前重新取得 fresh 记录，比较参数与部署修订，再保存绑定的产物、参数、输入摘要、目标以及谱系。成功准备时写入的 semanticStatus 是常量 not_run，因此准备成功不能单独证明科学验证成功。[task-deployment.mjs](../../../backend/main/workspace/task-deployment.mjs#L82) · [部署授权回归](../../../tests/integration/deployment-authorization.test.mjs) |
| M047 单动作合并及清除 | **已证明。** 定义槽键为 records 对象引用和 taskId。一个 JS 进程内，在 perform 启动前槽已保存。槽存在时，同 kind 与 identity 返回同 Promise，其他请求在起跑前拒绝。finally 只有当前槽仍指向自身才删除，成功或拒绝都释放。不同 records 对象和不同进程有不同弱映射。[task-operations.mjs](../../../backend/main/workspace/task-operations.mjs#L3) |
| M048 兼容历史读取 | **已有证明，复跑。** 读取历史 SSH 回执的匹配以有效身份和格式相容为前提。来源视图先按历史数据身份挑选再获取健康观察。确认仍需原冻结快照及自身绑定，不能从一个读取权限推出任意控制。[roadmap-execution.mjs](../../../backend/main/workspace/roadmap-execution.mjs#L120) · [路线图执行回归](../../../tests/backend/roadmap-execution-controller.test.mjs) |
| M049 迟到执行索引 | **已有证明，复跑。** 确认及列表更新只接受原任务、原授权快照和原绑定。同一控制器的观察轮次有先后关系，较旧的回执不能以反向顺序覆盖已持久的较新结果。旧库归属查询保持同一集合得以独立重放。[原证明与实证](../software-spec-invariants.md#迟到的作业回执与提交结果) · [执行入口](../../../tests/backend/roadmap-execution-controller.test.mjs) |
| M050 手动阶段确认 | **已证明桌面请求形状。** 配置和服务核验后只接受同执行修订、prepared 状态和同审阅摘要。取消不发 execute 请求。人工确认后再次检查票据并发送原 revision 和 review hash。确认期间 Worker 内部修订可改变，最终接受由 Worker 写入条件判定。反查原会话用同一步骤、run、frozen snapshot 和配置。[tool-workflows.mjs](../../../backend/main/workspace/tool-workflows.mjs#L65) · [准备和执行](../../../backend/main/workspace/tool-workflows.mjs#L104) |
| M051 创建回执重放 | **已有证明，复跑。** 同原服务、任务和 requestId 定位持久意图。发现已有意图且请求摘要不同会拒绝，已记录执行则只读。重试重用原请求。返回前校对绑定与快照，回执 revision 小于当前保存修订时拒绝。未知回复不会把不同创建转为成功。[原证明](../software-spec-invariants.md#迟到的作业回执与提交结果) · [工具组控制器](../../../tests/backend/tool-workflow-controller.test.mjs) |
| M057 多桌面手工字段交错 | **待组合。** M031 已覆盖同一桌面会话内的手工修订与复查。按照规格的“两套独立设置”不能把两个桌面的一般本地目录当成共享草稿。可共享的远端记录还需按 Worker 项目修订分开建模。[task-records.mjs](../../../backend/main/workspace/task-records.mjs#L278) |
| M058 多文件中断 | **局部已证明，待跨入口。** M044 获得本机草稿路径和事务引用的关系。资源上传、后续工作区绑定、迁移及 Worker 物化文件枚举共同跨多个持久化写入，仍需核对每一个入口对中断后残留的判定。[资源工具控制器](../../../backend/main/compute/resource-tools.mjs#L95) |
| M059 第三方引擎语义 | **待现场。** 注册、活跃配置和流程快照可以严格比较选定的包与版本。适配器输出是否等于第三方引擎实际解析出的物理量和单位，仅凭桌面投影不能推出。[适配一致性](../../../backend/main/tools/aimlab-conformance.mjs#L55) |

## 只读证据、主进程和软件更新

| 编号与核对点 | 有界证明、反例或缺口 |
| --- | --- |
| M060 主进程 IPC 与退出 | **已证明。** handle 把关闭状态及存活检查作为同步先决条件，此后验证发件窗口、顶层 frame 及当前 URL，才运行该路由。该论证适用于通过 handle 注册及具有独立同 guard 的入口。显式退出在开始清理前同步置关闭标志，后续收到的新请求不能执行路由。[desktop/main.mjs](../../../desktop/main.mjs#L229) · [退出入口](../../../desktop/main.mjs#L1115) |
| M061 截图的最后提交点 | **已证明。** 将保存解释为临时文件写完并校验后执行的 rename。存在捕获、保存对话框、临时文件写后等检查。用户隐私代次、窗口、frame、URL 与几何的任何可观测变化都拦截成功 rename。发生异常只清理自己排他创建的临时文件。结论以默认写入器与捕获的所有者语义为前提。[workbench-image.mjs](../../../desktop/platform/workbench-image.mjs#L13) · [异步回归](../../../tests/integration/source-recovery-image.test.mjs) |
| M062 凭据的系统可用性 | **已证明本地流程。** get 对不存在文件返回空，已有文件读取之前必须系统加密可用。put 写入和重命名之前检查同一条件，保存及读取路径均由指定用户目录及提供方 ID 计算。操作系统凭据系统自身安全、磁盘和备份不属于这个分支证明。[credential-vault.mjs](../../../desktop/platform/credential-vault.mjs#L5) |
| M064 构建完成凭据 | **已有证明，复跑。** 新构建指纹只在 build 已通过且预期产物存在后，以单文件 rename 发布。之前抛错不会创建新凭据，下次仍需沿来源或依赖指纹重新判断。断电跨目录持久性另需系统证据。[源码启动证明](../software-spec-invariants.md#本地源码启动的构建凭据) · [源码启动测试](../../../tests/integration/source-start.test.mjs) |
| M065 发布签名覆盖面 | **已证明条件。** 固定 NSIS 类型字段经过校验后进入签名序列。顺序由显式数组定义，加入属性或 YAML 排版不改变其解释。其应用层扩展额外绑定 ABI 及应用归档名、尺寸和摘要。若扩展签名错误，最多保留已验证的 installer 回执。实际发布公钥、私钥和供应链信任是前提。[update-release.mjs](../../../desktop/platform/update-release.mjs#L27) · [发布夹具](../../../tests/integration/layered-update.test.mjs) |
| M066 传输与验签 | **已证明客户端分支。** asset 先判定选择的发布源，再构造该源路径和相应凭据。request 对每次重定向重新验证协议，发生不同 origin 时将 auth 清空且后续步骤继续使用空 auth。传输器只返回响应，启动决定由签名验证和归档验证处理。[update-feeds.mjs](../../../desktop/platform/update-feeds.mjs#L29) · [HTTP 传输夹具](../../../tests/desktop/update-feeds.test.mjs) |
| M067 安装包增量 | **已证明局部。** 渐进获取每一块前比对其要求的 Content-Range 和状态，实际读取字节累计不得超出片段。短传输会抛错而不能当成满块。位置信息和写入序列只替换预先规划的区间，下载完成后最终内容仍要通过签名清单中的全量摘要。局部成功不足以握手安装。[update-blocks.mjs](../../../desktop/platform/update-blocks.mjs#L90) · [范围传输回归](../../../tests/integration/update-range-download.test.mjs) |
| M068 分层安装所有权 | **已证明预检。** 线格式解析提供允许的应用文件/目录集合。preflight 逐个核对已拥有的路径并要求所有新名字没有占用。否则先于发布拒绝。解析集合和所有权比较的交集限定写入路径，保留用户文件。证明假定无其他进程在两次具体路径核对间修改同一路径。[app-payload.mjs](../../../desktop/platform/app-payload.mjs#L26) · [事务预检](../../../desktop/platform/app-update-transaction.mjs#L154) |
| M069 可重启回滚 | **已证明原件齐备时。** 日志发布前先有全部旧文件和 plan 摘要。回滚先一次性验证所有备份及计划，随后按原集合逐个恢复。归纳命题是每次恢复之后，已完成前缀内文件都等于原字节，而且不可变备份始终可读。再次执行时，已正确的文件跳过，其他从同一备份恢复。新增文件按所有权及内容判断删除，目录只清理空目录。异步异常或文件锁未解会保留日志供后续核对。[app-update-transaction.mjs](../../../desktop/platform/app-update-transaction.mjs#L180) · [回滚](../../../desktop/platform/app-update-transaction.mjs#L276) |
| M070 更新接受 | **已证明。** 准入 trial 要求活动 helper、匹配的 journal phase/token/version、正确启动参数。启动确认进一步比较原启动进程 PID，观察实际工作台根结构和调用桥才写 startup.ready。原日志尚在而没有活动 helper 时派发恢复入口，普通启动退出。[layered-update.mjs](../../../desktop/platform/layered-update.mjs#L123) · [原生启动确认](../../../desktop/platform/layered-update.mjs#L147) |
| M075 跨进程中断 | **进程中断已证明并实测，断电待证。** 日志改名前没有发布应用字节。日志改名后直到清理前，已有完整备份和经摘要绑定的计划。恢复进程按 M069 收敛。Windows 上 fork 独立 Node 实际执行生产更新代码，在日志发布前、发布后、首个旧文件替换后、trial 已保存、回滚途中五个确定文件系统边界终止执行。后续新进程恢复原三类文件和所有权清单，五例检查私人模拟字段均不变。假定已确认的 rename 与 sync 在进程退出后可见，不涵盖真实断电、任意文件系统、NSIS 自身及跨版本实装。 [apply](../../../desktop/platform/app-update-transaction.mjs#L180) · [finish](../../../desktop/platform/app-update-transaction.mjs#L276) |
| M076 托盘、退出与恢复 | **正常退出已证明，崩溃恢复待组合。** close 在 !isQuitting 时阻止默认销毁并隐藏窗口。明确退出执行一次同步栅栏，所有重复调度复用同一 cleanup Promise，失败或超时均至 finished。resuming 保证重新触发应用退出最多一次。普通流程没有推出硬断电后的计划、远端状态和 UI 合并。[managed-tray.mjs](../../../desktop/platform/managed-tray.mjs#L19) · [desktop-shutdown.mjs](../../../desktop/platform/desktop-shutdown.mjs#L2) · [退出回归](../../../tests/desktop/desktop-shutdown.test.mjs) |
| M077 作业视图按源恢复 | **已证明桌面投影。** allSettled 独立保留本机、集群列表及比较回执。失败与非数组投影为 null，空数组有独立语义。响应前复核来源。读取只允许已知 kind 的操作集合，并比较来源及代次后才请求。旧观察路径在明确找不到 route 时用原列表，不会对另一个来源重试。[managed-run-records.mjs](../../../desktop/platform/managed-run-records.mjs#L20) · [观察回执交错](../../../tests/integration/spec-run-source-invariants.test.mjs) |


## 跨层契约与补查项

| 编号与核对点 | 有界证明、反例或缺口 |
| --- | --- |
| M014 SSH 注册代次 | **已证明。** 固定已通过结构检查的注册，sameIdentity 比较 profile、目标配置摘要、数据根、运行时、运行时 ID、端口和主机三字段。此前已有摘要但不同的新摘要会拒绝，同身份缺少字段时复用证据。同身份首次取得新摘要可以推进身份代次。成功刷新只有身份等式与清单摘要等式同时成立才沿用原代次。[ssh-service-registration.mjs](../../../backend/main/compute/ssh-service-registration.mjs#L68) |
| M029 实际环境 API | **已证明桌面读范围。** 参数检查要求明确环境、固定引擎和有限符号集合。首次 await 前捕获任务、服务和代次，项目读之后重新判断当前项目确实允许该环境，再做 API 读取。返回前再做同样的落点检查，成功响应需匹配环境和引擎。真实解释器及符号由 Worker 验证。[environment-api-read.mjs](../../../backend/main/compute/environment-api-read.mjs#L6) |
| M079 工作流绑定优先级 | **已证明。** 对任意组合的真值绑定集合，taskWorkerSource 返回固定优先序中第一个存在项。空集合时才可能进入待补绑判断，且 legacy 函数还要求没有已准备部署、在途执行和作业产物。SSH 数据兼容比较与完全运行时绑定分别定义，前者条件是后者的一部分，不能推出后者。[task-worker-binding.mjs](../../../contracts/compute/task-worker-binding.mjs#L1) · [SSH 来源回归](../../../tests/integration/ssh-worker-source.test.mjs) |
| M080 原运行的协调请求 | **已证明。** knownRunReconcile 的唯一构造分支需要活动或未确认状态，且排除终态。只接受一个 匹配原 artifactId 的已知类型，v2 另要求准备身份和两个合法修订。函数只有纯数据返回，无 transport 依赖，无论何输入均不会派发。[known-run-reconcile.mjs](../../../contracts/workflows/known-run-reconcile.mjs#L10) |
| M081 回执冲突与整数大小 | **已有证明，复跑。** 正常安全整数与清楚的扩展字符串有不同编解码域，不能将超出安全整数精度的数字作下一次写入依据。提交回执只有明确 not_started 时才从不确定状态退出该分支。作业号或证据冲突时制作不确定观察，不以数字格式看似有效替代原状态。[run-operation-receipt.mjs](../../../contracts/compute/run-operation-receipt.mjs#L7) · [提交尝试属性](../../../tests/backend/spec-submit-attempt-invariants.test.mjs) |
| M082 队列观察形状 | **已证明。** 枚举位置 0 和 1 分别校验两个调度器，所有合法队列均由逐字段重建产生。若条目状态不是 observed，队列必须为空。顶层状态必须且只在至少一个调度器 observed 时为 observed。接受结果只表示这些队列元数据，物理 GPU 和项目权限无从推导。[scheduler-observation.mjs](../../../contracts/compute/scheduler-observation.mjs#L5) |
| M084 流程依赖 | **已有证明。** 受支持结构以每一具名产物最多一个生产者保证来源唯一。依赖可达关系在步骤图中由访问栈证明无环。参数实际具名端口属于其关联的依赖项。某分支返回成功无法补足另一分支的缺项。[原证明及有界穷举](../software-spec-invariants.md#流程图的依赖与产物) |
| M085 旧作业格式 | **已证明支持活动接口子域，另有引导边界。** 发布前端函数在已兼容时直接返回。若不兼容且声明的活动接口受支持，只有返回同一格式且 unfinished 严格为 false 才允许从本函数继续。缺少活动接口的旧构建由替换引导的旧库检查承担。该本地函数早返回本身不能证明旧作业已结束。[worker-job-format.mjs](../../../contracts/compute/worker-job-format.mjs#L7) · [已有写入保护](../software-spec-invariants.md#不兼容升级时的活动判断) |
| M088 跨语言旧记录的等价性 | **部分已证明，剩余待组合。** 同源生成工具契约的尺寸、摘要和当前文件身份可直接核对。旧字段编码、状态修订和版本兼容策略与物理运行观察的组合尚未穷举。不能把生成源码一致性扩大为所有发布版本协议行为完全相同。[sync-tool-contracts.mjs](../../../scripts/sync-tool-contracts.mjs#L36) |
| M089 档案版本和历史写入 | **已证明 SQLite 边界。** 保存进入同一 Catalog 写事务。在旧记录数值有效且预期版本相等时，规范化内容相同返回原版本，否则只能发布严格等于 v+1 的值。读取历史会对当时 ID、version、结构和摘要再次核对。事务范围内的失败会回滚历史和当前行。派生文档的文件系统写入见 M110。[compute-profiles.mjs](../../../backend/main/compute/compute-profiles.mjs#L56) |
| M090 旧端口证据 | **已证明。** 显式保存的端口优先并必须合法。只有没有这个值时才比较来源相同的候选端口。无效或多于一个不同的端口会抛错。可通过当前任务范围验证的旧回执优先于唯一候选。所有候选均缺失时不能从全局配置补造该端口。[explicit-worker-binding.mjs](../../../backend/main/compute/explicit-worker-binding.mjs#L7) |
| M092 监控耗尽通知 | **已证明单控制器。** 对固定 sourceId 与计划标识的键，相关作业在 scope 中通过作业及项目匹配。耗尽且活跃保护生效之外才会写通知。成功写入后，下次处理具有 existing，不能再次走首次通知分支。已观察终态使现有提醒进入 resolved。由写入与派送之间进程死亡导致的恰一次交付另需联合证据。[monitor-attention.mjs](../../../backend/main/compute/monitor-attention.mjs#L8) |
| M094 工作区设置受同一来源约束 | **已证明。** 上下文固定 C、O、实际写入绑定和资源票据。前后检查每一 worker request。再同时读取工作区目录和项目，只有原 id、根路径及 authoring_only 条件均返回才关联目录。任何异步期间作用域变化会先于本地目录记录创建而拒绝。[base-workspace.mjs](../../../backend/main/workspace/base-workspace.mjs#L12) |
| M095 待核对准备回执 | **已证明局部。** beginOperation 将当前 C、O、输入指纹、审核回执 ID、部署配置及修订全部捕获。后续操作只有全部等式仍成立才继续。旧审核通过对新修改不能发布为同一准备身份。[task-local-review.mjs](../../../backend/main/workspace/task-local-review.mjs#L108) |
| M097 路线图的实际消费和验收投影 | **已证明对合法快照。** 输出 observed 先比较资源和正确的生产者三元组及有效文件身份。消费通过要求证据与声明输入的资源、摘要、字节数及生产者一致。目标通过须有绑定产物、至少一项且每项为 passed、覆盖所有预声明的条件，且 Worker 自身标为 passed。程序退出成功没有单独路径提升任何一项科学观察。具体外部测量真实性取决于 Worker 证据。[roadmap-evidence.mjs](../../../backend/main/workspace/roadmap-evidence.mjs#L10) |
| M098 工作流完成通知 | **已证明单进程目录。** sweep 在进行中时拒绝重入。成功回执需匹配原记录的执行、冻结快照、任务和原会话。completed 对固定 execution ID 检查已登记，只有新记录先保存后发事件。两个不同目录分别观察同一远端时的全局合并行为不在本条范围。[roadmap-notifications.mjs](../../../backend/main/workspace/roadmap-notifications.mjs#L15) |
| M101 渲染崩溃恢复 | **已证明。** 每次 navigate 捕获唯一生成号。异步加载前、成功后、异常分支和延后询问都核对相同的生成号。崩溃或 destroyed 会先推进号。旧加载续体不能推动新一代。恢复函数闭包只持有旧窗口及回调，没有改写原 worker 或通道对象的路径。[workbench-recovery.mjs](../../../desktop/platform/workbench-recovery.mjs#L2) |
| M102 另存为 | **已证明。** 选择对话框取消则返回空，未得到清楚文件路径则提前报错。只有 write resolved 才发布新的 ID。旧 ID 不能在调用签名中作为隐式保存目的地。写入错误不产生新文件授权。[windows-save-as.mjs](../../../desktop/platform/windows-save-as.mjs#L6) |
| M107 草稿首次绑定 | **已证明。** 给未取得会话 ID 的启动会话可列出 schema，但普通调用先检验已保存的任务归属。变更需通过精确字段、合法结构和二次作用域检查。前置失败附带 operationNotStarted，成功出口只有保存草稿和返回草稿字段。[workflow-draft-tool.mjs](../../../backend/main/workspace/workflow-draft-tool.mjs#L25) |

## 新发现的异常出口

| 编号及命题 | 有界证明或反例 |
| --- | --- |
| M108 同连接健康请求的去重生命期 | **已证明。** observeHealth 以 worker 对象为键，同时比较 connection、identity 对象与 epoch 匹配。相同元组返回相同 Promise。finally 只删除仍指向自己唯一记录的值，因此旧请求的 resolve/reject 都不能清除新代次的共享请求。某个调用者超时只终止自己的观察，仍容许已有请求为同代次下一次观察所用。实际传输另有自己的超时。[worker-status.mjs](../../../backend/main/compute/worker-status.mjs#L4) · [重入及预算回归](../../../tests/integration/worker-status.test.mjs) |
| M109 托盘恢复的限次退出 | **已证明。** 从 `(pending=null, finished=false, resuming=false)` 起，第一次 run 同步发布栅栏后保存 Promise，并且所有下一次调用都返回它。只有 finally 把 finished 置真。每个 before-quit 续体返回前都检查并同步设置 resuming，所以从挂起集合至多额外请求一次 app.quit。假定生产的 begin 不抛出且定时器可以调度。[desktop-shutdown.mjs](../../../desktop/platform/desktop-shutdown.mjs#L2) · [拒绝与挂起回归](../../../tests/desktop/desktop-shutdown.test.mjs) |
| M110 派生 SSH 说明与档案回滚的原子性 | **已复现反例。** 假设保存失败后磁盘 SKILL.md 总是和持久配置同版本。隔离 Windows 进程在真实 SQLite 中故意使 v2 档案插入失败。通过原注册保存函数取得预期错误，事务回滚后当前及版本历史都只有 v1，磁盘派生说明已写成 v2。该文件与数据库不在同一事务。正常实时说明入口由当前已登记档案即时派生，复现只证明磁盘派生说明不一致，未发出 SSH 请求，也未改变已有真实配置或证明实时采用。[注册保存顺序](../../../backend/main/compute/compute-profiles.mjs#L63) · [派生文件发布](../../../backend/main/compute/ssh-service-environment-guide.mjs#L23) · [实时说明](../../../backend/main/compute/shared-terminal.mjs#L686) |
| M111 ACL 读取的展示快照与当前决定 | **已证明且实测。** 每次生成 displaySnapshot 实例在第一次具体列举时才物化一份按 profile 分组的快照。后续调用使用该已组快照，精确授权的 terminalDecision 和 terminalRevision 则独立通过实时目录读取。不同进程提交新状态后，同一展示实例可保留原设计的投影视图，发送许可必须采用新的读取。四个跨进程夹具同时核对这两条结果。[managed-project-access.mjs](../../../backend/main/compute/managed-project-access.mjs#L31) |
| M112 文件锁重试范围 | **已证明有界。** 只有 EACCES、EBUSY、EPERM 对应三个代码分支尝试退避。至多调用 change 七次，最后延时上限 2,000 毫秒且在最后一次再失败时抛出。其他错误直接带回，代码无继续重试分支。此上界不约束实际单次系统调用迟迟不返回。[app-update-transaction.mjs](../../../desktop/platform/app-update-transaction.mjs#L80) |


## 其他逐条核对

| 编号与核对点 | 有界证明与范围 |
| --- | --- |
| M007 人工终端、托管 shell 和私有服务 | 已证明路由隔离。人工和托管 shell 通过当前连接的代次和各自登记取得。服务打开先占原记录，重试要求同 requestId 及摘要。请求结束后再次比较服务记录引用和认证状态。该论证描述同一连接管理器中的三个用途。 [源码](../../../desktop/platform/terminal-service/ssh-connection.mjs#L295) |
| M008 对话候选选择 | 已证明局部。登记记录包含本轮对象。候选标签函数闭包只读原 bindings，且每次检查 current(scope) 仍是原对象。已登记候选的重复调用沿同一组标签，旧轮次不能取得本轮新增对象。用户自然语言是否真实表达委托仍属语义证据。 [源码](../../../backend/main/compute/managed-compute-intent.mjs#L214) |
| M015 服务发现态 | 已证明桌面分支。明确 ambiguous 或 unknown 抛错。offline 必须有同一原注册和命名空间匹配，明确的新配置和已存在服务分走不同分支。只依赖实际返回的发现事实。 [源码](../../../backend/main/compute/managed-compute-services.mjs#L44) |
| M016 远端维护切换 | 已证明进入切换的条件。开始停止前逐项比较当时保存的运行时、已观察版本、当前服务代次和私有通道。旧通道必须先报告非活动。后来的私有服务可用性、健康响应以及 tools 探查保存独立状态。实际 SSH 主机是否在停止后仍提供旧服务由外部协议决定。 [源码](../../../backend/main/compute/managed-compute-services.mjs#L97) |
| M018 编写项目和执行许可 | 已证明投影。执行权限从符合目标项目的 Worker 返回派生，编写项目不进入执行候选。非空、匹配当前实际资源的环境或集群才生成 authorized 字段，等值容量信息不能产生此记录。 [源码](../../../backend/main/compute/managed-compute-services.mjs#L229) |
| M020 计划回执与唤醒 | 已有证明。接纳持久回复需原 scope、kind 和委托目标均匹配。发送前后由源项及当前代次关联，只有 accepted 或 discarded 能触发原事件的确认。跨进程与多个真实桌面的全局送达计数尚需联合测试。 [源码](../../../backend/main/compute/managed-schedules.mjs#L329) |
| M024 终端服务消息接纳 | 已证明客户端正常解析域。解码器仅在流输出符合声明长度和固定大小时返回，错误或终止会 reject。该分支进入的是具体私有服务请求的响应，普通 PTY 的可读回执并不开放相同的响应表。 [源码](../../../desktop/platform/terminal-service/response-codec.mjs#L3) |
| M030 开发权限与操作委托 | 已证明状态来源边界。临时计算开发权限从所选工作区和本轮人类输入计算，权限持久操作经另一受信入口。前者的数据没有后者的保存路径，不能生成长期 grant。本地判断不扩大原工作区。 [源码](../../../backend/main/compute/developer-compute-access.mjs#L11) |
| M036 选定文件的导入观察 | 已有证明。实际描述符在读取前后给出同一身份、stat 和计数，完整流通过 SHA-256。最后复读原可用文件，并将原项目与 worker 代次再和任务匹配。上游异常或任一不同导致早于附着失败。外部文件系统还原相同元数据且内容亦相同的观察不可区分。 [源码](../../../backend/main/workspace/task-asset-import.mjs#L19) |
| M037 外部文件的拷贝权限 | 已证明入口的请求范围。输入明确指定路径，写入由当前项目和授权工作区确定。返回的拷贝及读回要和当前范围相符。声明文本无法替代该流程的已挂载文件。跨资源真实多文件原子性归 M058。 [源码](../../../backend/main/workspace/copy-project-inputs.mjs#L18) |
| M041 源图镜像 | 已证明并收紧原描述。映射只从合法源图计算。protectGraphMirrors 会把修订不足的字段恢复为已观察值。明确记录且比源图修订新的人工编辑在 reviewGraph 可以投影，缺值或两处改动落同一路径且冲突则抛错。普通同步镜像不改写原 authority.graph。 [源码](../../../backend/main/workspace/composition-authority.mjs#L32) |
| M042 私有 CV 的确认范围 | 已证明同一请求。数值同意的允许分支对任务、项目、环境、解释器、结构及各摘要做合取比较，还要求设备 CPU、60 秒上限和合法唯一原子索引。任一差异退出。dispatch 在执行时另核实可信人为发送者。真实数值结果从实际 Worker 取得。 [源码](../../../backend/main/workspace/task-custom-cv.mjs#L27) |
| M043 私有 CV 修订续改 | 已证明桌面调用态。同一 CV 新草稿候选先恢复当前原绑定并逐字段匹配现有期望修订，由原提供者访问的明确通过回执校验。异步后重新比对，再与真实登记的库覆盖对照。对其他提供者或者历史修订的批准不能使新修订进入成功分支。 [源码](../../../backend/main/workspace/task-custom-cv.mjs#L36) |
| M052 同名工作区发布 | 已有论证。同名显示值与持久目录的键关系分开。查找先确认源服务并核实同一工作区身份，提交入口在同次本地事务发布多条原记录的组合。远端已创建但回复未到的调用仍以原工作区证据恢复。 [源码](../../../backend/main/workspace/resource-workspace.mjs#L242) |
| M053 指定 Git 提交的源码定义 | 已证明。从一个固定 commit tree 取得对象，再按清单枚举闭包，要求每项都是那个 tree 中的文件并按对象读取。工作树的不跟踪或未提交内容不能在它不属于该 commit 时进入范围。外部 Git 对象完整性作为前提。 [源码](../../../backend/main/tools/aimlab-source.mjs#L122) |
| M054 工具包登记的身份及状态 | 已有证明。版本由源目录清单、文件和实际源提交生成。短路径中再次取相同版本才允许发布，因而位置改变不改变版本。metadata 明确写入安装与测试均 not_run。环境安装和实际试验只由独立入口更新。 [源码](../../../backend/main/tools/package-registry.mjs#L169) |
| M055 外部资料与目标安装 | 已证明证据字段。书目读取构成仅含已声明返回字段的结果，已有目录查找带原确认提交，其他版本请求只能返回匹配与否。两个路径均没有真实目标安装的服务调用。外部站点回复内容仍待现场核验。 [源码](../../../backend/main/tools/public-software-docs.mjs#L96) |
| M056 工具运行技能正文 | 已证明本地接受条件。skill 存在才校验具名版本化正文、摘要形状和由实际正文计算的哈希。当前版本不匹配抛错，无法仅凭旧 ID 继承执行证据。Worker 票据独立绑定当前所有者和服务。 [源码](../../../backend/main/compute/tool-configurations.mjs#L16) |
| M063 源码启动与用户目录 | 已证明分支选择。已安装构建可从受确认的 workspace 或 portable 位置读配置，源码使用本 checkout。启动器在各自固定根下先取得该 checkout 锁，再比较构建指纹。有效的另一 profile 启动持锁时直接拒绝复用。 [源码](../../../scripts/source-start.mjs#L64) |
| M071 打包验证范围 | 已证明验证器覆盖的导入域。对 map 中明示支持的依赖类型解析实际存放路径并核对锁定组件。普通依赖不能靠源码中存在 import 而通过实际闭包检查。动态表达式只在受支持的有限分支可证明，未知解析需失败或补独立检查。 [源码](../../../scripts/package-runtime.mjs#L38) |
| M072 ABI 与所有权来源 | 已证明指纹构造。将 Electron 文件、受控配置及非应用可替换层的库存记入摘要输入。修改这些事实在无碰撞前提下改变 ABI。同一次打包输出构造应用可变清单和完整工作区清单。逻辑 ABI 相等不代表全部现有系统资源均可用。 [源码](../../../scripts/workspace-installer-files.mjs#L44) |
| M073 工具契约生成等价 | 已证明当前同步检查。每个生成文件先计算规定字节再和当前文件读取逐字节比较，当前状态只有在全部匹配时返回。随包指导另有对提取包实际读取。此轮没有复跑签名发布包。 [源码](../../../scripts/sync-tool-contracts.mjs#L36) |
| M074 安装观察的科学边界 | 已证明安装检查的汇总。成功由受支持路径、解释器版本、指定模块导入和登记来源合成，最后的状态来自每个检查是否通过。它不执行完整可选的科学流程，后续设备与科学结果的证据不由该汇总字段产生。 [源码](../../../installation/runtime.py#L110) |
| M078 打包伴随元数据 | 已证明输入关系。构建脚本从实际同一输出根的发行文件生成尺寸、摘要及文件名。CI 另比较指定 ref 解析的 commit 和检出 commit。签名包现场状态、上传产物与主持方一致性不由源代码证明。 [源码](../../../scripts/package-companions.mjs#L12) |
| M083 文件引用与角色映射 | 已证明。路径投影以规范化逻辑键去重后保留第一个源值。多用途映射按不同字段单独累积。只有得到同一路径的单一匹配才重置裸文件名。参考键不匹配引擎控制键方可被投影删除，因此不能用 reference_only 删除真正需要的适配器参数。 [源码](../../../contracts/workflows/task-input-fields.mjs#L25) |
| M086 具名端口及参数投影 | 已证明声明层。编译沿冻结定义和登记的工具版本递归连接输入输出，检查同一端口及预期类型关系。适配参数按声明访问允许键，不会从调用对象任意引入新键。远端实际引擎如何解释这些键仍归 M059。 [源码](../../../contracts/tools/tool-group.mjs#L17) |
| M087 SSH 增量发布闭包 | 已证明传输解析条件。缓存候选按路径、尺寸及摘要匹配才能复用。发送完后的接收累计值必须与声明尺寸及全体摘要一致，实际加载的桥接代码再比较其独立摘要。已发布目录是否会被第三方变更属于后续运行观察。 [源码](../../../backend/worker/ssh_service_bootstrap.py#L19) |
| M091 别名归属 | 已证明本地解析。规范化别名只保存已有稳定 ID 与目标身份，更新前再次检查当前登记。发生预期修订冲突才重试有限次数，新轮次解析仍需要当前绑定票据。保存别名本身不生成执行授权。 [源码](../../../backend/main/compute/managed-compute-aliases.mjs#L34) |
| M093 按动作登记委托 | 已证明判断器范围。计划和独立动作的登记值包含同一 owner 以及独立用途标志。固定输入里不同显式动作分别求证。最后有效范围检查在实际私有服务边界再次执行。任意语言指令是否被完整识别不由局部集合证明。 [源码](../../../backend/main/compute/schedule-delegation.mjs#L229) |
| M096 选择生产者的可复用边界 | 已证明。同一进程的实际选择 ID 对应原任务、轮次和预览产物。采用前先消耗该选择，再读取当天的原 Producer 及产物并比较。任何不一致不能建立同一采用回执。采用只登记材料证据，目标 ABI 是另一实际步骤。 [源码](../../../backend/main/workspace/consumer-artifact-access.mjs#L16) |
| M099 托管 shell 容量与迟到打开 | 已证明单管理器的归纳。初始化 slots 为空。每次新增前同步确认 size < 4 随即预占，未完成也占槽。之后跨 await 同 id 原记录、当前连接、取消状态必须均一致。错误只关闭自己的会话及删除仍指向自身的槽。 [源码](../../../desktop/platform/terminal-service/managed-ssh-shells.mjs#L34) |
| M100 工作区观察与执行差异 | 已证明请求构造边界。工作区候选和已观察绝对根用不同解析。手动观察和标准执行依据 mode 选相应允许的协议语义，实际同环境路径和核对生效需要 Worker 异步回执，不能用本地字符串代替。 [源码](../../../desktop/platform/terminal-service/workspace-probe.mjs#L93) |
| M103 代理观察与模型可用性 | 已证明状态构造。在 networkProxy 的本地数据处理选择覆盖、系统设置或回退，无模型调用。独立的 configureNetworkSession 作用是配置 Chromium Session 并等待相应平台回执。获得该返回不产生模型回复的证据。 [源码](../../../desktop/platform/network-proxy.mjs#L33) |
| M104 材料结构采纳的边界 | 已证明桌面导入与目标授权分工。经外部查询的结构 ID 必须与请求匹配，并通过基本晶胞、分数坐标和占有率校验。导入前后验证原会话及 Worker 绑定，项目和环境授权仍由 Worker 路由执行。查询回执未执行模拟或进一步适用性检查。 [源码](../../../backend/main/tools/materials-project.mjs#L48) |
| M105 Worker 模块闭包读取 | 已证明支持来源条件。源目录必须为按实际位置验证的普通目录。按受控闭包枚举内容。包内模式读取前后核对常规文件及归属。包文件、不打包源码和具体资源各有不同入口。并发进程替换为不可区分的文件需要物理权限模型。 [源码](../../../backend/main/compute/worker-runtime-files.mjs#L17) |
| M106 指导与配置复用的目标范围 | 已证明局部。目标票据来自当前注册及选择，后续异步动作复用同一目标 guard。查到一份指导不产生安装请求，安装动作独立要求当前意图、范围及确认路径。目标的实际工具测试由原服务证据完成。 [源码](../../../backend/main/compute/resource-tools.mjs#L383) |


## 复跑与验收边界

438 项现有 Node 定向用例全部通过。其中计算与授权 186 项，启动与更新 101 项，工作区与流程 151 项。使用正常主进程路由、真实 SQLite 和可控本地回执。原始日志位于本工作树的 `.studio/verification/main-invariants-compute.log`、`main-invariants-update.log` 和 `main-invariants-workspace.log`。

在工作树根目录可复跑独立 Windows 进程的实证：

```powershell
node .studio/verification/main-invariants-grant-processes.mjs
node .studio/verification/main-invariants-update-process-cuts.mjs
node .studio/verification/main-invariants-derived-guide-rollback.mjs
node .studio/verification/main-invariants-callable-sites.mjs
```

前三个命令分别验证 4 个已提交授权交错、5 个写入事务中断点和 1 个派生说明反例。返回 JSON 的原始结果同名。三种试验的应用目录、SQLite 和源文件均为工作树忽略目录中的合成夹具。应用更新使用真实事务源码及文件操作，在指定 rename 返回前后停止子进程，捕获实际 Windows 进程退出。权限交错中父子进程各自持有独立 SQLite 连接。派生说明反例以 SQLite 合成事务故障重复执行，正常错误保留且无外部 I/O。

函数级索引由 TypeScript AST 从 199 个跟踪的主进程、计算、桌面及交叉契约 JS 模块中生成，包含 5,117 个可调用声明、方法和回调。其中 612 项含直接 await，788 项含 throw，359 项含 catch，88 项含 finally。各位置和返回索引在 `.studio/verification/main-invariants-callable-sites.tsv`。索引用于寻找入口和异常出口，未给每一个短回调单独指定业务命题。以上逐条讨论覆盖已盘点 M001–M107 的所有编号，新增 M108–M112。仍超出局部证明范围的既有条目为 M026–M028、M057–M059、M075、M076 和 M088。

现场验收按软件规格保留独立范围，包括同一真实 SSH 工作区的双桌面，Slurm／LSF 实际调度及破损回执，旧包实装之后的多版本恢复，断电后 NTFS 持久性，以及第三方科学引擎实跑。本文中的 Windows 没有新建公开分发包，也没有改变已存在真实项目、连接、权限或作业。

当前真回环复放记录 `.studio/verification/implicit-audit-shared-ssh-loopback-final.log`。原生桌面包装回执确认前台未切换。
