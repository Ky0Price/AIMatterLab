# 软件规范中的不变量与反例

本次审查以 `eb365da8` 的 [AIMatterLab 软件规范](../software-specification.md)和[任务与科学契约](../contracts.md)为基线。下面的证明明确写出前提，穷举结果只覆盖指定输入和调度顺序。示例中的测试目录、作业和项目都是临时数据。

## 流程图的依赖与产物

**性质。** 在已通过结构验证的流程草稿中，资源至多有一个生产者，且初始输入没有生产者。把具名产物的生产步骤到消费步骤与显式前置步骤合并为有向边。只要图存在环，结构验证就拒绝草稿。无环时，前端分析顺序中的每个前置步骤先于依赖它的步骤出现。算执行闭包时，缺少来源的草稿产物仍保留为待补证据。[共享流程契约](../../contracts/workflows/roadmap.mjs) · [worker 验证](../../backend/worker/studio_worker/transport/roadmap.py) · [节点执行前的检查](../../backend/worker/studio_worker/workspace/roadmap_execution.py)

**证明。** 验证器遍历每个步骤及其所有前置依赖。遍历栈上的步骤还未退出。再次进入其中任一步骤相当于从该步骤沿依赖链返回自身，因此构成环。反过来，若存在环，首次在遍历中沿该环访问一周必然再次进入仍在栈上的步骤。若图无环，按依赖深度归纳。无前置步骤在首次访问时加入顺序。有依赖的步骤先递归加入全部祖先，再加入自身，重复访问直接复用已完成结果。对每个交付物，从它的唯一生产者反向沿同样的边递归，所得集合恰好是其生产者及所有祖先。初始输入是叶子，无来源的资源进入该交付物的缺项集合。该证明针对两份结构验证器与前端分析器的图算法，执行编译器另有权限、环境和产物条件。

**实证。** [跨运行时验证脚本](../../scripts/verify-spec-roadmap.mjs)调用实际 JavaScript 与 Python 验证器，用布尔可达性闭包作独立判据。它检查三个具名步骤的六条非自环有向边。每条边取无关系、产物关系、显式前置关系或两种关系同在，共 4,096 种，另测九个单节点自环。4,105 张图中有 289 张无环图。对每张无环图检查八种交付集合，共 2,312 个投影，另测九个结构实例，覆盖同名、缺少来源和多生产者。运行步骤较多、配额、冻结输入及真实工具调度由各自用例核对。

## SQLite 作业认领与项目授权

**按任务读取执行历史。** 对正常保存的字符串任务标识，按任务过滤的索引扫描返回与旧查询相同的状态标识集合。确认时间互异时，降序排列只有一种顺序。在按降序返回的行中，同一时间必须相邻。检查到相邻值相等后重放旧查询，从而保留原排序的同时间顺序，无须为历史记录引入新的排序规则。运行中的执行核对仍沿原入口，缺少可用索引的 SQLite 亦沿原查询。推导以同一存储读数和已知 SQLite 排序类型为前提。[历史查询](../../backend/worker/studio_worker/infrastructure/store.py) · [存储等价用例](../../backend/worker/tests/test_store_schema.py)

**一次列表只使用一份持久作业状态。** 对已认证的 `GET /api/cluster-runs`，SQLite 的单条查询返回同一读取快照中的作业行。同一次读取的行数据供原有角色过滤和公用展示转换使用。该转换只对已读取的记录做复制、去除私有集群字段、补旧记录的修订默认值及计算健康回执的新鲜度。它不会再次读作业库。因此，在单条查询取得的快照内，一次写入事务对各行的更新只能全部可见或全部不可见，且过滤时采用的项目身份和返回行来自同一份数据。展示用的健康回执仍按实际时间核算，作业状态以外部调度器已进入数据库的证据为限。基线的逐行重读可在同一页混入同一写事务前后的状态。两条 SQLite 连接复查了六个交错和下一次更新可见性，另以 24 个组合核对角色、状态与兼容字段。[列表入口](../../backend/worker/studio_worker/transport/routes.py) · [实际 SQLite 属性](../../backend/worker/tests/test_cluster_run_list.py)

**托管作业草稿的重放身份。** 对正常保存的字符串项目标识和请求标识，SQLite 候选查询返回所有匹配的字符串字段，随后用原 Python 谓词逐项确认，剔除 SQLite 对内嵌 NUL 造成的可能截断误匹配。搜索键含 NUL、孤立代理字符或运行时没有 JSON 查询时沿用原完整扫描。对有效数据库快照，候选为空或唯一时，原扫描也选择相同结果。出现多个匹配时，仍按原扫描选择第一条。请求摘要核对及原草稿返回由同一入口执行，对不同请求保持冲突。该推导针对同一存储快照中的重放，未建立跨 worker 并发创建的全局唯一性。[作业草稿入口](../../backend/worker/studio_worker/compute/cluster.py) · [SQLite 查找](../../backend/worker/studio_worker/infrastructure/store.py) · [48 种生成历史](../../backend/worker/tests/test_cluster.py)

**认领性质与证明。** 对同一个已排队的记录，只要没有显式恢复把它变回可认领状态，任意数量的连接只能成功认领一次。认领要求读取到排队、无认领的记录。SQLite 的写入条件包含完整旧记录，且写入将状态与认领令牌一起提交。按 SQLite 提交顺序，最先成功者会改变稳定的状态和令牌。此前读取的旧快照不再匹配此后的数据库记录，此后读到新记录的调用直接退出。记录仍可能因用户显式恢复产生新的尝试，这条证明的单元是一次可认领的排队状态。[认领与提交条件](../../backend/worker/studio_worker/infrastructure/store.py) · [启动证据](../../backend/worker/studio_worker/compute/launch_protocol.py)

**授权性质与证明。** 两个或更多连接看到同一修订时，只有一个不同的新授权内容能以该修订提交。SQLite 的 `BEGIN IMMEDIATE` 串行化写事务，读取的当前修订与写入在同一事务中。首个改变内容的提交令修订加一，此前的修订再次提交不同内容会冲突回滚。完整内容完全相同的重放直接返回现行修订，无写入。之后对同一项目调用 worker 授权时，worker 读取已提交的策略。上述性质针对所有走 `Store.put_project` 的写入，跨机器使用同一工作区还需要验证服务身份与真实数据库锁。[项目修订](../../backend/worker/studio_worker/infrastructure/store.py) · [worker 授权](../../backend/worker/studio_worker/compute/registrations.py)

**实证。** [SQLite 不变量测试](../../backend/worker/tests/test_spec_store_invariants.py)使用三条独立连接，枚举每条连接先读后写的全部 90 个顺序。两组共 180 个顺序分别检查认领持久化、旧表单冲突、精确重放，以及撤权后真实授权函数拒绝 GPU 请求。另用 324 个实例覆盖九种状态的所有有序状态对，在两个普通修订号上分别测试有无作业标识变化。它检查 `draft` 和 `ready` 在行动权限相同且其他行动字段未变时共用修订，状态或作业标识内容变化时递增。实验在 Windows Python 3.11.9 上运行真实 SQLite，使用受控交错顺序。OS 并发崩溃、远端 SSH 和调度器派发次数需要独立验证。

## 反例与修复

| 基线输入 | JavaScript | 基线 Python worker | 修复后的 Python worker |
| --- | --- | --- | --- |
| 资源 ID 和对它的引用以 LF 结尾 | 拒绝 | 接受 | 拒绝 |
| 简称为 `label` 后接 LF | 拒绝 | 接受 | 拒绝 |
| 完整标签仅含 U+0085 | 接受 | 拒绝 | 接受 |
| 完整标签仅含 U+FEFF | 拒绝 | 接受 | 拒绝 |

同一共享 Roadmap 规范应产生相同的文本语法判定。基线 Python 正则将 `$` 解释为也可在最后一个 LF 之前匹配，并且 Python 与 ECMAScript 对空白字符的分类不同。修复使 worker 对仓库内共享 schema 已使用的结尾锚点和非空白条件采用同一个语义。[schema 文字规则](../../contracts/workflows/roadmap.schema.json) · [worker 解析实现](../../backend/worker/studio_worker/tools/package_contract.py) · [用任务入口回归](../../backend/worker/tests/test_spec_roadmap_invariants.py)

正反回归还检查合法的中文、希腊字母和 emoji 标签，标签前后有空白、但能显示有效内容的情况，以及简称尾部行结束符。Python 任务入口检验 ECMAScript 空白字符及边界字符。通过这些用例不保证两种语言对任意正则表达式或 Unicode 输入完全一致。修复无迁移，已有草稿在重新校验时按共享规则处理。已持久化且完成派发的作业沿自己的回执继续查询。

**作业修订的边界反例。** 基线 `8d916005` 在真实认证 HTTP 中返回修订 `9007199254741009`。JavaScript 将其读成 `9007199254741008`，省略了预期修订，worker 随即接受了合成的排队作业的取消。修复后该作业返回 `r:17`，省略修订或带过期的 `r:16` 均在派发前拒绝，准确的 `r:17` 可以取消，随后返回 `r:18`。构造数据从安全整数边界开始，没有日常作业达到该修订的证据。[worker 修订逻辑](../../backend/worker/studio_worker/infrastructure/run_state.py) · [桌面修订传递](../../contracts/compute/run-operation-receipt.mjs)

**修订传输的可区分性。** 设持久修订为非负整数 `n`，安全整数上限为 `M`。当 `n ≤ M` 时传数字，否则传前缀加 `n − M − 1` 的唯一十进制文本。两个区间的 JSON 类型不同，同一区间内的映射也是单射。因此只要持久化和解析能处理原整数，两条不同修订不会被相同的传输值替代。worker 在原授权和锁内以观察值比对当前修订。忽略扩展值的旧客户端可以读已完成的重复请求，但无法在缺少准确扩展修订时开始新的写操作。新桌面遇到旧 worker 的已损失精度的数字会停止动作。worker 正常推进仍使用 SQLite 中原格式的精确整数，底层作业和持久模式沿用原实现。实际 HTTP、MCP 和 JavaScript 的边界测试覆盖数字转字符串、拒绝旧值及跨重开的整数保存。[HTTP 与 MCP 测试](../../backend/worker/tests/test_continuation_review.py) · [集群试验](../../backend/worker/tests/test_cluster_concurrency.py) · [JavaScript 生成试验](../../tests/contracts/run-revision-boundary.test.mjs)

## 迟到的作业回执与提交结果

**调度器观察顺序。** 每次针对非终态作业的主动查询，在持有 worker 存储锁时替换该作业的观察令牌。查询返回和查询报错都重新取同一行，在锁内核对令牌，且跳过已经终结的作业。只要所有观察写入都通过这一入口，对每一条能写入的响应，都可从令牌相等推出没有更新的请求在它之前登记。对提交顺序归纳，一旦状态进入终态，后续查询不发出调度器操作，已在途的查询也不能改写终态。读取当前项目策略发生在登记令牌之前，因此授权撤销后才发起的请求不会进入调度器。证明作用域是同一个 worker 及其 `Store` 锁。[集群观察实现](../../backend/worker/studio_worker/compute/cluster.py)

[程序集成试验](../../backend/worker/tests/test_spec_cluster_observation_invariants.py)通过 `POST /api/cluster/status` 调用同一 worker，在临时 SQLite 作业库中穷举两次查询各自先发后收的六种顺序，以及每次查询五类回执，总计 150 组。预期由请求顺序、当前终态及回执类别决定。检查每次响应和最终 SQLite 行、诊断副本、作业号、退出码、科学证据与调用次数。另由独立 SQLite 连接撤销授权，确认随后请求没有触达调度器。所有调度器数据由可控夹具返回。

**切换工作台记录。** 主进程记录单次读的连接对象、连接代次及来源标识，在请求前后都核对三者。前端只在原选择仍当前且两端服务来源一致时发布可用记录。若切换后仍有相同的来源标识，主进程连接代次或对象的改变会单独拒绝旧记录。由合取条件可推出前端不会把换代后的旧记录作为成功读回。[主进程来源校验](../../backend/main/compute/worker-service-version.mjs) · [前端记录读取](../../frontend/features/runs/selected-service-records.mjs)

[来源组合试验](../../tests/integration/spec-run-source-invariants.test.mjs)执行真实主进程作用域函数和前端读取函数，检查五种切换状态、两种回复顺序与本地端点成功或失败的 20 种组合。另在首次状态回执前改变选择，预期两个 worker 列表请求均未发出。

**未确认提交的写入限制。** 本地提交尝试在派发前保存，适用键为原来源、作业种类和作业标识的元组。桌面重开后同一条 `unconfirmed` 记录仍限制该入口。得到明确未开始的结构化回执，或看到同一会话和项目中匹配的作业、同一调用应答和有效调度器编号，才能按相应结果处理。状态读回只允许最后启动查询的回调写入。原因是每个回调闭包持有不同的票据，登记下一次查询会替换原票据，且写入须核对当前持久尝试身份。此处证明的是桌面尝试记录，远端是否执行由 worker 与调度器自己的认领、提交和退出回执判定。[提交尝试实现](../../backend/main/compute/managed-compute-attempts.mjs) · [工作台派发和历史来源授权](../../backend/main/compute/managed-compute-resources.mjs)

[持久化契约试验](../../tests/backend/spec-submit-attempt-invariants.test.mjs)使用实际桌面 SQLite Catalog，覆盖 256 种提交状态及来源字段组合、七种失败回执和 18 种竞争结果。每个未确认的提交在重开 Catalog 后继续阻止重复调度。另一条回归核对六种错误范围，并复现兼容替代 worker 发回冲突时的事实归属。修改前，替代 worker B 报出的作业号冲突保存了原 worker A 的观察标识。修改后，记录同时保留原提交来源 A 和本次冲突观察来源 B。该回归仅验证已授权的替代服务经当前源码路径进入记录器后的行为，真实 SSH 的主机、账号、工作区和服务升级另需独立核验。

## 不兼容升级时的活动判断

某次已冻结工作流的所有步骤都通过，交付物仍需人工判断时，worker 将流程标为 `needs_review`，设置完成时间，并把它从可调度流程集合移出。旧维护接口却仍把这样的流程计作在途，导致不兼容升级可能一直等待。现有修复只按流程记录的 `needs_review` 判断其已结束。其他种类同名或不认识的状态保持保守。原流程与作业回执仍可读。[流程终态](../../backend/worker/studio_worker/workspace/roadmap_execution.py) · [升级门限](../../backend/worker/studio_worker/infrastructure/job_compatibility.py)

**写入保护。** 对已有数据库的不兼容更新，维护方先取得 SQLite 写锁，再读取在途工作，直至控制器停止前保有该锁。若新提交在维护方取得锁之前提交，在途检查能看到它并拒绝切换。若维护方先取锁，则并发请求不能在检查后抢先写入原数据库。这个先后关系要求 SQLite 写锁在双方进程间生效，且所有可能派发的工作都先持久化。Windows 上用真实 SQLite 独立连接验证两种先后顺序。[升级顺序](../../backend/worker/bootstrap.py) · [维护测试](../../backend/worker/tests/test_spec_upgrade_invariants.py)

该试验从一个已有输出、所有节点已通过的临时流程中调用实际完成逻辑，核对维护接口、工作流详情及不兼容预留。另覆盖五种记录类别共 41 种状态，确认未知与新状态保持等待。基线 `e21137c1` 的 `needs_review` 试验失败，其余核验在修复后通过。未停止或启动已运行的生产 worker。

## 有限计划恢复及会话归属

**恢复和额度。** 设下一计划时刻为 `d`，间隔 `I > 0`，当前时间 `t >= d`。跨过时刻后，worker 把记录向前移动 `floor((t-d)/I)+1` 个间隔。这是该时间网格中第一个严格晚于 `t` 的时刻。恢复入口只更新下次时间与计划状态，保持原计划身份、截止时间和计数。正常的派发路径在同一 worker 的存储锁内先核对当前计划余额和共享委托余额，认领一次后在同一事务保存轮次、单计划计数和原委托计数。对每次提交该事务归纳，两项计数每次认领恰加一，也不能超过各自上限。该证明要求一个 worker 控制同一作业库，并且所有轮次通过该认领入口。[计划派发与恢复](../../backend/worker/studio_worker/compute/managed_schedules.py) · [期限与数值约束](../../backend/worker/studio_worker/compute/managed_schedule_policy.py)

[计划恢复实证](../../backend/worker/tests/test_spec_schedule_invariants.py)用受控时钟穷举两次检查的 45 种时刻对，每次可选择正常派发或恢复，共 180 条历史。测试通过真实 worker 路由及同一数据库的两个独立连接执行。比较计划和项目范围、截止时间、剩余额度、下次时刻、轮次与持久通知，并核对其他来源无权确认原通知，以及合法重复确认不会产生新轮次。试验使用本地计时计划和短额度，未运行真实 Slurm/LSF；实际调度、兼容升级中的 336 轮总额度和手动观察仍由原模块用例各自核查。

**恢复已发取消的核对。** 调度器记录取消命令已发送后，worker 会登记原子作业的下一次只读核对。在 `6d811daf`，若 worker 在登记 `verify_cancel_claimed` 后、收到状态前退出，该记录已移除下次检查时间。重启后的计划调度不再检查原作业，无法写入最终结果。现在替代 worker 将这个状态恢复到同一只读检查，继续使用原子作业号。调度锁防止同一个 worker 同时针对这条计划派发两个观察，恢复入口只能查询状态。收到可确认的终态时提交回执。无充分证据时保留待核对状态，后续常规调度不再自动派发或反复查询该次取消。[维护阶段](../../backend/worker/studio_worker/compute/managed_schedules.py)

[中断实证](../../backend/worker/tests/test_managed_schedules.py)通过原 SQLite 作业库测试两种触发方式、三种后续回执和三种查询中断次数，共 18 条历史。两种触发是子作业超时和用户停止，后续回执分别证明取消、证明作业已经独立成功退出或缺少对应身份，查询可中断零次、一次或两次。基线的两个中断实例均未生成 `lastResult`。修复后每次恢复只重查原子作业。观察号、轮次及一次取消信号保持原记录。超时后即使确认终态，轮次仍保留 `timed_out`。无充分证据则记录 `unknown`，后续轮询不再查询该取消。调度器响应使用本地夹具。

**恢复取消发送的早期阶段。** `c7e96005` 的 `cancel_claimed` 同样移除了下次检查时间。即使子作业已保存 `signal_sent=True`，worker 在保存计划核对前退出后，原轮次也可能一直没有结果。现在，原发送方退出后，恢复入口沿原子作业做一次有界只读核对。信号是否已发送沿用原子作业的持久三态回执。子作业的取消终态与信号来源分别记录。已撤销的项目授权使核对停止在传输之前。超时原因在发送认领时保存。旧记录没有超时字段时，以是否已经记录用户停止作为回退依据，旧记录若在超时认领后又发生停止，则可能无法恢复原超时原因。[计划实现](../../backend/worker/studio_worker/compute/managed_schedules.py) · [集群授权与信号](../../backend/worker/studio_worker/compute/cluster.py)

**发送次数的证明。** 在同一个计划轮次中，发送路径必须先在存储锁内写入 `cancelAttemptedAt`，之后才可进入原子作业的集群取消入口。其他发送路径先检查该字段，读到已存在便退出。重启后仍读同一记录，恢复入口只进入集群查询。对存储写入顺序归纳，可得由此轮次进入信号发送路径至多一次。取消正在同一个 worker 运行时，存储锁内的进程占用记录阻止轮询选中该认领。进程退出后，该内存记录消失，持久的认领仍禁止重新发送。读回每次重新核对原计划轮次、子作业绑定和项目授权。推导要求同一作业库同一时刻由一个 worker 控制，SQLite 提交按实际结果持久化，且信号发送只使用该入口。网络及调度器最后是否实际处理一次信号由真实传输决定。

**发送边界实证。** [32 条生成历史](../../backend/worker/tests/test_managed_schedules.py)将用户停止和单轮超时与四个中断点、四种恢复条件组合。中断点覆盖计划认领后、子作业开始检查后、已向测试调度器发送但尚未保存回执、子作业已保存回执。恢复条件覆盖终态、仍运行、身份不可确认和独立 SQLite 连接撤销项目授权。基线的 32 条历史均未产生 `lastResult`。修复后比较原子作业号、原轮次、信号三态与父作业状态。有权时只查询原子作业一次，撤权时查询次数为零。另有并发试验在取消发送尚在途时交替执行常规和恢复轮询，确认没有第二次查询或发送，直到发送完成。所有远端响应均来自本地夹具。

**较新的停止回执优先。** 普通子作业查询在存储锁外等待。基线只有正常返回会在锁内重读计划。若旧查询等待时，用户已经停止计划并保存 `verify_cancel` 和 `signalSent=True`，独立连接又撤销项目授权，则该旧查询的权限错误会把计划错误地改为 `unconfirmed`，将独立的取消核对改为 `child_observation_unavailable`。重新授权后，丢失的核对也不会恢复。修复后，成功与异常共用锁内守卫。若停止已提交，守卫会看到 `stopRequestedAt`，对同一轮次的旧普通查询即使失败也不能改写计划。若该计划轮次已更换，轮次标识检查同样拒绝旧写入。若旧查询先在线性化顺序中提交，之后的停止仍以现行记录为准。证明依赖同一 worker 锁及正常计划入口。[观察与停止实现](../../backend/worker/studio_worker/compute/managed_schedules.py)

[并发实证](../../backend/worker/tests/test_managed_schedules.py)用 WSL 中的实际线程、SQLite 作业库与独立授权连接，枚举较新停止与撤权是否发生的四种组合。修复前，仅同时具备两项的组合改写了新回执，使其状态修订从 7 增到 8。修复后，旧查询报错时原取消记录完整保持，恢复授权后可完成原作业的取消核对，仍只有一次取消信号。无新停止时，普通查询的真实失败仍生成 `child_observation_unavailable`。

**手动核对的独立回执。** `7c9ccf93` 只要求观察标识不同于启动前读到的值。若直接检查晚于手动核对启动，却先写回相同作业的可验证状态，早发的手动核对会把新的直接检查结果存成自己的 `observed` 回执。现在，手动核对将独立生成的标识交给实际集群查询。开始查询时在锁内登记标识。提交结果时，同一个锁内要求标识仍相等，并构造该次查询的返回值。于是并发覆盖会返回不同的标识，手动请求按启动时的作业投影写入 `unknown`。当前作业状态仍单独出现在快照。已在手动请求前核实的终态可直接用作回执。该推导依赖同一个 worker 的存储锁和每个并发查询的观察标识不同，适用于新创建的手动回执。旧数据库中已有 `observed` 回执仍按保存的内容重放，无法由该记录还原当时的并发顺序。[手动核对](../../backend/worker/studio_worker/compute/managed_schedules.py) · [集群结果提交](../../backend/worker/studio_worker/compute/cluster.py)

[回执归属试验](../../backend/worker/tests/test_managed_schedules.py)通过真实手动核对和桌面直接检查入口，使同一作业上的两次调用都在途，组合四种启动和返回顺序与三种直接检查回执，共 12 条历史。基线有两个错误，分别把较新直接检查的运行态和终态记到旧手动请求。修复后比较两次读取、SQLite 中的最终作业、已用额度、重启后重放的同一手动回执和独立快照。另核实已保存终态供新手动请求读取时不会增加调度器调用次数。实际数据库和查询线程运行于本机 WSL，调度器回复使用本地夹具。

**唤醒归属。** 桌面第一次检查当前项目和原会话，随后在原会话的轮次槽中重新检查。普通会话负责人标识由服务商、会话和项目共同派生；流程会话还要与保存的任务以及实际采用的项目相符。在 `Catalog` 写入已接收凭据之后才调用服务商，因此传输丢失后，重复唤醒只重放本地接收结论。该性质依赖每个桌面一次只执行同一会话的受控轮次，且多个 worker 仍可能有各自的独立所有者。[唤醒接收](../../agent/sessions/wake-delivery.mjs) · [会话轮次](../../agent/providers/conversation-agent-hub.mjs) · [主进程授权](../../desktop/platform/managed-workbench.mjs)

[桌面唤醒实证](../../tests/agent/spec-wake-ownership-invariants.test.mjs)使用真实 SQLite Catalog 与会话轮次调度，枚举 20 种普通会话或流程会话在两个检查点发生的授权变化。还模拟服务商的响应丢失，重新打开 Catalog 后读取未确认记录，只观察到一次服务商派发入口。服务商调用由本地夹具提供，所有可执行动作保持原受控入口。

**会话恢复与并发删除。** 会话身份是服务商和会话标识组成的有序对。给定合法的字符串标识和同一 SQLite 列表快照，集合成员判断与扫描列表逐个比较这两个字段等价。按原任务更新时间依次处理需要恢复的任务，每次成功找回后把该有序对加入集合。因此归纳可得，稳定快照的恢复选择、顺序和持久结果与原扫描一致。有历史任务的会话若在读取目录后、调用 `remember` 前由另一 SQLite 连接删除，`remember` 返回空。旧版在没有其他会话时会把空项交给调用方，有另一个会话时还可能在排序时抛错。现在仅在 `remember` 确认返回会话后加入结果。该推导适用于恢复路径的这个时序，初始列表仍具有既有快照边界。[会话实现](../../backend/main/workspace/task-records.mjs) · [SQLite 生成用例](../../tests/backend/workspace-and-task-records.test.mjs)

## 本地源码启动的构建凭据

**构建指纹只在构建成功后提交。** 持有源码启动锁时，热启动读取持久构建指纹并计算当前指纹。如果缓存命中且构建输出仍在，热路径保持原构建指纹。一次源码编辑发生在读取该路径的字节之后，若下一次启动前该编辑保持不变，路径及内容的摘要与原指纹不同，下一次便进入构建。旧版会在未构建的热路径末尾重算并写入新指纹，掩盖这次差异。在八种实际文件路径上注入相同时序，旧版均跳过下一次构建，修复后均进入构建。推导以正常摘要、当前源码根和未被替换的已有输出为前提，覆盖热路径的编辑竞态。构建过程中另一个进程修改输入的时序不在该试验范围。[源码启动实现](../../scripts/source-start.mjs) · [生成用例](../../tests/integration/source-start.test.mjs)

## 科学产物的生产与实际消费

**交接身份。** 下游根据被冻结的输入绑定查找源步骤和端口。消费前，worker 逐项核对源步骤、端口、生产作业号、冻结的版本和命令、运行目录、执行退出和实际文件哈希。任一项变化都会在消费前使相应断言失败。对有消费回执的分析器，产物被提交给交付验收之前还要核对实际所读输入的哈希和字节数、真实帧数、端口及回执版本。该性质依赖原 worker 的持久记录、实际工具和正常文件读取行为。哈希等价用于识别同一份内容，完全相同的字节还需原作业和端口身份才能证明来源。[下游输入核对](../../backend/worker/studio_worker/workspace/roadmap_execution.py) · [结果与消费证据](../../backend/worker/studio_worker/workspace/roadmap_outputs.py)

[科学交接实证](../../backend/worker/tests/test_spec_scientific_handoff_invariants.py)包含八组原始产物与替换记录，覆盖原始路径、旧记录、运行标识、端口摘要、版本、退出回执、同字节换路径和同大小改内容。WSL 中运行内置 CPU 密度分析程序读取两帧合成轨迹，计算真实输出文件和摘要，再穷举五个消费回执字段的 32 种匹配组合。只有五项全部匹配时发布密度产物，其他组合保留失败原因。

**实证反例。** 基线 `d9c4d68f` 接受了两个各自有限的帧时间 `-1e308` 和 `1e308`。算出的间隔超出浮点数范围后，旧 `interval_fs` 变成 `Infinity`，让“间隔至少 1”的数值验收通过。这个结果同时无法经冻结流程使用的严格 JSON 编码持久化。修复在发布产物事实时省略无法表示的间隔。两端的实际时间、有效帧数和密度文件仍保留，要求间隔值的验收显示失败。另测了 21 组有限端点与数值范围边界。实际分析程序和被冻结的原生工具文件保持原有内容。本轮未开展科学收敛验证。

**复用资源工具测试时的产物身份。** 对已由资源配置拥有的旧测试，显式复用须沿绑定找到原配置和原测试作业，逐端口核对旧回执中保存的字节数及 SHA-256，再按本配置的判据检查。自动复用另要求原配置的测试键与完整输出回执相等。两条路径都把这次实际核对的产物事实传给激活过程。于是，就每个端口的稳定文件读取而言，复用时保存的摘要来自与历史一致的那次读取。后来变更的文件无法通过激活过程中另一次读取改写历史回执。结论依赖持久作业与配置绑定、成功的退出与节点证据、稳定文件读取及摘要一致性，各端口可独立核对。若原配置的旧回执缺失产物字段，系统可走已有的最小测试路径。其他类型原作业继续使用原有命令、实际目标、输入及产物检查。[资源工具复用和激活](../../backend/worker/studio_worker/tools/resource_tools.py)

**复用反例与实证。** 基线 `c06d9ce1` 的显式复用会接受同一目录中后来写入、仍满足宽松 JSON 验收的文件，或在旧配置没有存下摘要时把当前文件当作匹配的历史产物。自动与显式复用也会在第一次读取后、激活前再次读取并记录另一份文件。[真实入口试验](../../backend/worker/tests/test_resource_tools.py)在本机 WSL 组合自动或显式模式及五种产物状态，共十条历史。它通过临时的实际 CPU 脚本、SQLite 和本地调度器夹具核对激活回执、作业标识、摘要、历史原行和派发次数。基线四种历史失败。修复后，相同产物复用原作业。替换产物和缺少历史摘要的配置重新做最小测试。读取以后再变动的文件保留外部变化，激活回执仍为本次实际验证的旧摘要。

**复现归档保留已取得的退出观察。** 新版 worker 的监督进程把实际退出和启动令牌写入回执。负责核对的 worker 检查令牌和退出字段，在同一 SQLite 更新中保存终态和实际退出信息。复现清单的 `execution.exit` 只取这条存储记录中的有限字段。原目录若有 `exit.json`，仍按当次读取的字节和摘要列为独立诊断文件。对所有能导出的历史，只要 SQLite 行相同，归档中的退出观察就相同，诊断文件的改写只改变它自己的文件记录。没有保存过退出观察的旧记录不会由磁盘文件补推。时间限制、程序退出和科学判定分别保留原证据。推导依赖 worker 正常的回执核对、持久 SQLite 行和目前的本地作业导出入口。[原作业状态核对](../../backend/worker/studio_worker/compute/scheduler.py) · [复现清单](../../backend/worker/studio_worker/workspace/run_artifacts.py)

[退出证据试验](../../backend/worker/tests/test_execution_findings.py)在本机 WSL 启动四个有界 CPU Python 子进程，经正常 supervisor 与 SQLite 核对获得实际成功、非零失败、取消和超时。退出码分别为 `0`、`37`、`-15`、`-15`。超时独立保留 `time_limit` 和失败终态。四种已保存退出与原诊断文件存在、缺失、被另一份 JSON 代替或坏掉组合成 16 条历史。`253f154a` 的归档均缺少持久退出字段。修复后，从重开的服务导出，保留相同的退出时间、终态和科学验证状态，并核对实际诊断文件摘要或缺项。另用三个没有存储退出观察的当前或旧状态确认磁盘字节不会升级成 worker 回执。环境探针使用本地夹具，未运行科学引擎或外部作业。

## 工作区分配、终端授权与写入回执

**计算控制台的观察有效期。** `8d916005` 用系统显示时间计算连接、作业服务和会话观察是否仍在 45 秒窗口内。校时前跳会让刚取回的观察提前失效，后拨又会让已过期的观察恢复为在线。现在收到一份回执时同时记录墙钟与同进程单调时刻。显示使用原墙钟。只有该回执的单调年龄在 0 至 45,000 毫秒内时，才能满足原有效期判断。固定回执和两次单调时刻时，改变墙钟不会改变这个差值。随着单调时刻增加，已过期的回执也无法恢复有效，直到重新取得该来源的观察。原服务及会话的身份和代次条件继续与有效期分别检查。推导适用于同一进程内的缓存，依赖平台单调时钟的进程内语义。[控制台观察与投影](../../backend/main/compute/managed-compute-console.mjs)

[控制台试验](../../tests/backend/managed-compute-console.test.mjs)经实际 `refresh` 和 `snapshot` 组合四种经过时间与三种墙钟校时，覆盖边界 45 秒、SSH 连接、终端、作业通道、WSL 托管服务和独立前台服务。基线的四条反例包含两次提前失效和两次过期回执显示在线。修复后 12 条组合均符合单调年龄条件，并核对重新读取后的显示时间。另用 Windows Node 的实际进程单调时钟和可控墙钟复现前跳，旧源失败，新源通过。相关 Node 回归共 111 项。远端响应使用本地夹具，测试未修改真实系统时间或模拟操作系统休眠。

**同名工作区按原作业服务保存。** `351bd88b` 用发行版、数据根目录和工作区标识作为桌面索引键。两个不同的 SSH 来源使用相同绝对路径时，发行版字段都为空，第二次选择会覆盖第一次。新草稿还以原始连接对象的 JSON 比较保存的来源对象，临时 SSH 会话字段或 WSL 端口元数据差异也会使正确的已保存工作区无法继承。修复后，每条索引以稳定、已核实的服务来源和工作区标识共同定位，并以同一来源规则核对读回记录。由 SQLite 键的唯一性，只有该二元组相同的写入才更新已有记录；不同已核实来源即使目录及工作区同名，仍保有各自记录。SSH 会话换代使用规范化后的原服务身份，旧索引仍按保存的来源匹配，有效的旧 SSH 记录需要当前健康身份核验。证明依赖来源摘要无碰撞、当前连接检查及正常工作区选择入口。此前被旧键覆盖的索引行只能从用户重新核对原工作区后登记。[主进程索引](../../backend/main/workspace/routes.mjs) · [作业服务身份](../../contracts/compute/task-worker-binding.mjs)

[双目录连接试验](../../tests/integration/workspace-task-routes.test.mjs)通过实际主进程 IPC 注册、两条 SQLite Catalog 连接和重开后的读取，组合五种 SSH 来源差异与两种写入顺序。基线十条历史均只剩后一条索引，修复后每个来源的新草稿均继承自己的工作区。另复现了基线单来源 SSH 重登和 WSL 端口造成的继承失败，并核对新端口隔离及旧 SSH 回执在当前健康身份失配时的拒绝。SSH 响应由夹具提供。[独立 WSL 试验](../../tests/integration/workflow-input-sources.test.mjs)经真实本机 worker 完成命名工作区创建，在重开桌面 SQLite 后新建草稿，证实原工作区被正确继承。相关 Node 回归共 123 项通过。

**迟到的附件核对保留当前草稿。** `3174065e` 的工作区附件入口在读取 worker 资产前抓取文件列表，等回执后把那份列表整段写回。`task.edit` 可在这段等待期间保存新的人工输入。旧回执因此可能把新路径丢掉、把已删除的路径恢复，或接受来自另一工作区的同号资产。修复后，主进程逐项核对原任务所有者、服务选择和工作区标识。它在异步读取返回后，以当前已保存的列表为准，在同一同步片段追加一个原工作区资产。由此该写入不能恢复其它较早路径。如果资产在最初文件列表已经存在，后来的删除保留现行结果。Windows 驱动器路径和 worker 使用的 WSL 路径按原有逻辑归为同一输入。推导依赖同一个桌面主进程串行保存任务，以及真实服务返回当前已登记资产。它讨论主进程在两次读取之间能观测到的列表状态。[附件入口](../../backend/main/workspace/workspaces.mjs) · [手工输入保存](../../backend/main/workspace/task-records.mjs)

[主进程试验](../../tests/integration/workspace-task-routes.test.mjs)通过实际 IPC 注册函数和可重开的 SQLite，组合附件此前存在与否、两个写入先后顺序和四种手工文件变更，共 16 条历史。基线有七条丢失新输入或恢复已删路径，修复后核对重开后的文件、人工授权清单和并行修改的科学参数。另由受控回执验证拒绝其它工作区，以及原路径使用 Windows 拼写时的删除保持。两项均在旧实现复现。独立的 [桌面到真实 WSL worker 试验](../../tests/integration/workflow-input-sources.test.mjs)通过正常创建、登记输入与附件入口，在两个独立文件上复现并修复了旧路径回写，随后回读了人工替换文件和所附资产的实际摘要。相关主进程、部署与工作区 Node 测试 72 项通过。

**命名工作区创建的恢复。** 在 `5eb44e47`，创建入口先建布局和说明文件，再登记项目。两步之间中断后，同一请求会因目录已非空而无法重试。现在同一 worker 在存储锁内先确认新目录为空，持久保存工作区标识、名称、`copy` 或 `link` 模式，以及原目录的设备与 inode，之后才创建布局。原请求重放必须匹配这组设置和该目录。重复创建目录不替换其中已有内容。工作区说明使用无覆盖发布，同样的说明可重用，有冲突的说明保留原文件。若项目已登记，重复请求只能读取同名、同模式的现有项目。由持久认领先于布局、项目在最后提交的顺序可得，任何经该入口创建的布局中断后都可凭同一原请求接续，期间更换设置和目录的请求不能接管。推导依赖同一 worker 的锁、可用的 SQLite 持久提交、底层目录标识以及文件系统的无覆盖操作。升级前没有登记或认领的非空目录仍需人工核对。本试验覆盖进程级中断，未模拟断电或非协作进程在校验后并发更换目录。[命名工作区创建](../../backend/worker/studio_worker/workspace/workspace_layout.py)

[创建恢复试验](../../backend/worker/tests/test_spec_workspace_creation_invariants.py)通过真实桌面授权路由和重开的 SQLite，组合两种导入模式和三个中断点，共六条历史。基线在前两个中断点的四条历史均无法继续，最后一个中断点的两条历史仍能读取。两种同名换模式的请求在基线也会静默接受。修复确认原布局、现有文件、设置及项目修订保持原样，八个并发重放只返回一个工作区。另对原目录被改换、已有说明不同、布局使用符号链接、旧请求改模式及未认领目录已有用户文件作拒绝试验。WSL 下工作区与输入复制测试通过 46 项，Windows 原生创建测试通过 5 项，符号链接场景由 WSL 执行。桌面和临时 WSL worker 工作区集成通过 17 项。

**封存资料的路径归属。** 固定一次规则计算读到的启用、配置、包版本、别名和文件清单。版本索引按旧扫描顺序保留第一个相同包标识和版本。配置仍按原顺序处理。同一版本再次出现时，旧循环产生同样的路径，而路径已由首次出现登记。删去这些重复计算以后，任意两个包竞争同一路径时，最先登记的包和角色仍相同。原路径、解析出的链接目标和运行副本沿用同一封存规则。解析前和读取前分别重新检查权限。来自另一 SQLite 连接的新启用记录在下一次读取生效，配置后来标记失败时封存仍有效。证明限于一次计算读到的记录集合，各次文件系统核对仍有原有时序边界。[封存实现](../../backend/worker/studio_worker/tools/archive_guard.py) · [归属及读取测试](../../backend/worker/tests/test_contracts_and_protocol_suite.py)

**桌面计算资源的权限投影。** 固定一次同步读取的权限表，先按资源标识归组，再按实际目标指纹筛选。每组保持原读取顺序。对任一档案和目标，全表筛选只可能留下该档案组的行，因此两种读取给出相同的许可和拒绝序列。实际执行和终端接入仍读取当前授权记录。撤权后重新进入桌面入口可读取新值，旧档案版本或旧目标无法通过真实授权入口。等价性适用于同一 SQLite 资产快照。若外部连接并发写入，各资源在本次投影使用同一次权限读数。[投影实现](../../backend/main/compute/managed-project-access.mjs) · [桌面入口](../../desktop/platform/managed-workbench.mjs) · [生成用例](../../tests/backend/managed-activity.test.mjs)

**工作流审阅的所有权和分页读取。** 六个主进程入口在发出请求前和接受成功响应前，都向原入口重新读取所有者，并对比任务、选择、工作进程连接身份及连接快照。在选中任务、服务商、会话、项目、环境、输入根和选择序号均匹配，且原任务绑定仍有效时，公共判断与原逐字段判断等价。源码预览和阶段文件按旧入口各自的空文件与进度规则读取。归纳每页已积累的文本和提供者报告的大小及摘要，下一页只有保持同一身份才会追加。末页还须同时满足最终偏移、UTF-8 字节数和完整 SHA-256，才会返回文件内容。结论依赖原始入口的授权和返回数据约定。任何后续副作用仍由各调用方的检查约束。[共享判断](../../backend/main/workspace/review-authority.mjs) · [生成分页用例](../../tests/backend/workspace-review-paging.test.mjs)

**列表投影按工作区标识归属。** 给定有效的已登记项目标识和资产表快照，按原表顺序把每条资产追加至其所有项目的列表。逐条归纳可知，处理任意前缀后，每个项目已有的资产序列等于同一前缀上按项目标识过滤得到的子序列。因此相同快照中，与逐项目扫描相比，结果的归属和内部顺序相同。一次批量投影使用同一资产表读数，每个真实目录仍单独核对。项目目录和资产读取之间的并发变化仍受原读取边界限制。[工作区投影](../../backend/worker/studio_worker/workspace/workspace_layout.py) · [真实工作区验收](../../backend/worker/tests/test_workspace_suite.py)

**上传发布的中断恢复。** 桌面上传以原项目、文件名及 SHA-256 定位暂存文件、正式路径和资产记录。分块重放只有在原偏移处已经保存相同字节时才成功。发布前，worker 校验长度和摘要，再通过硬链接独占创建正式名称，随后移除暂存名称并保存 SQLite 资产。由这三个动作的次序可知，发布中断后可能留下暂存名、两个名称共用的同一个 inode，或尚未有 SQLite 记录的单链接正式文件。`03d1174d` 把第二种状态挡在单链接校验下。修复后，该状态必须有恰好两个预定名称，实际文件、固定目录、长度和摘要均相符，随后只移除项目保留的暂存名。其余两种状态沿原上传或资产重放路径。由命名保持和 SQLite 主键唯一可知，合法恢复登记同一资产，正式名称及 inode 沿用初次发布。推导依赖单个 worker 在存储锁内处理上传、POSIX 硬链接语义、实际持久化状态可读，以及最后一次校验与删除之间项目目录没有非协作修改。上传工具不涉及系统断电测试。[上传发布入口](../../backend/worker/studio_worker/workspace/input_upload.py)

[上传恢复试验](../../backend/worker/tests/test_spec_workspace_upload_invariants.py)用本机 WSL 的真实路由、文件系统及重新打开的 SQLite，核对 24 条历史。它组合三个发布中断点、三种首个重试请求和空文件、二进制与多字节文本。基线的八种发布后尚有双链接的历史全失败。修复后验证同一正式 inode、完整字节和摘要、单链接以及同一资产。还验证了四种已有外来链接或内容不符的状态，以及校验后替换暂存名、正式名或内容的三种交错。拒绝时保留现有文件。工作区相关 worker 测试共 48 项通过，桌面到临时 WSL worker 的工作流输入集成共 7 项通过。

**部署采纳保留已有输入。** `/api/authoring/adopt` 把当前草稿中的文件复制到显式选择的计算项目，并由原文件名和内容摘要派生路径。在 `c5d559d5`，重放会直接截断并重写这个路径。若目标文件已被用户修改，原草稿的内容会覆盖修改。若目标目录链接到另一个项目，旧路径检查还可能接受该目录下的文件。现在先在目标目录暂存并比对源摘要，发布使用只允许创建新名称的文件系统操作。任意数量的正常并发请求中，最先发布的名字一旦存在，后续发布只能读取既有稳定文件，比对完整 SHA-256。匹配则复用原文件，冲突则保留现有文件。源内容修订通常生成独立路径，若截断摘要碰巧指向同一目录，仍由完整摘要决定是否复用。目标项目目录的符号链接在写入前拒绝。推导依赖底层 Linux 硬链接或 Windows 重命名的无覆盖语义，并假定外部进程没有在路径校验后替换受控目录。所采纳的文件随后仍由部署入口独立核对。[采纳实现](../../backend/worker/studio_worker/workspace/authoring_workspace.py)

[部署采纳试验](../../backend/worker/tests/test_spec_authoring_adoption_invariants.py)使用真实授权路由、SQLite 及临时文件系统，重开 worker 后对空文件、二进制和多字节文本分别检查同内容重放、目标编辑和源文件修订，共九条历史。基线三次同内容重放改变了修改时间，且三次目标编辑被覆盖。另在本地夹具中证实链接目录使基线改写另一项目文件，并在八个正常并发请求中实测过一次摘要错误。修复通过九条重开历史、八个并发请求、禁止非桌面派发、独立引用保持，以及既有符号链接和发布竞争试验。WSL 共通过 48 项相关 worker 测试，Windows 原生通过三项采纳测试，符号链接场景由 WSL 验证。桌面部署、授权和工作流输入共 38 项 Node 测试通过。

**工作目录的绑定。** worker 先以资源、服务商及会话生成唯一键，在 SQLite 写事务中保存第一次选择的身份、根目录、本地日期和认领标记。后续事务沿同一条记录找回目录，并以实际目录内的认领标记核对。若第一次操作在文件创建前中断，第二次仍读取原认领。若文件标记已经写完、目录编号尚未保存，第二次事务从原日期目录找回同一个标记并保存原编号。独立会话无法使用同一编号领取其目录，因为目录创建采用文件系统独占语义，已有名字会略过。该推导要求写者使用同一作业库、没有人为拷贝或删除目录标记，且底层 SQLite 锁和目录独占写入按预期生效。[worker 工作区分配](../../backend/worker/studio_worker/workspace/resource_workspace.py)

[分配恢复试验](../../backend/worker/tests/test_spec_workspace_allocation_invariants.py)在本机 WSL 中执行真实 worker 路由、两个独立 SQLite 连接和临时文件系统。对照 24 种正常分配、创建前中断、标记写完后中断与不同工作区、日期及服务商的组合。恢复保留原路径与日期。另通过四个并发请求验证同会话共享一次分配、不同服务商和会话分配不同目录，预先存在的用户文件保持原内容。未使用真实站点认证，主机身份由固定夹具提供。

**桌面只读认领目录的等价性。** 以从 Catalog 常规写入入口产生的记录为集合。对于服务商和会话标识是有效字符串的请求，SQLite 查询只选择两个字段都相等的行，并按原来的记录标识排序。原先全表读取后的 JavaScript 筛选正是相同的等值谓词。候选行随后共用原目录、计算档案、资源回执和当前权限核对。因此两条路径的匹配集合、顺序和授权边界相同。不可索引的数据库及 SQLite 不能保持的 UTF-16 字符串仍走原路径。把重复的同名顶层键直接写入 SQLite 可构造反例，SQLite 的提取取首项，JavaScript JSON 解析取末项。产品写入使用 `JSON.stringify`，它不会产生这种记录。[原会话目录的规格](cluster-resource-workflows.md#在原对话继续规划) · [目录读取](../../backend/main/workspace/resource-workspace.mjs) · [生成用例](../../tests/backend/resource-workspace.test.mjs)

**同一终端上的授权切换。** 保存的物理 shell 可以在可信流程中补上任务、项目、环境和输入根，映射到新的会话授权，而 shell 标识和所有者代次可以沿用。进入命令必须先通过新授权检查。控制器在执行前核对四项绑定，只使用同一次授权收到的暂存文本与工作目录。旧请求标识保留在原终端台账中，绑定变化时也不能借重放执行旧内容。由此可推出，同一 shell 即使被授权到新范围，也只有在新范围再次暂存的文本才能经 Enter 进入命令通道。该推导针对已走主进程工作区检查的共享终端，依赖上游撤销时更新会话绑定及验证当前授权。[终端授权切换](../../backend/main/compute/shared-terminal.mjs) · [工作区命令入口](../../backend/main/compute/workspace-terminal-authorization.mjs)

基线 `318c5857` 出现两个反例。尚未发送的 `mkdir` 在接入新项目后按 Enter 会执行，原范围中的当前目录也会被新范围沿用。修复后新的授权从登记目录开始，并拒绝来自旧授权的请求标识。一组 [16 种绑定组合的试验](../../tests/backend/spec-workspace-terminal-invariants.test.mjs)覆盖同一终端上四项授权变化，另核对同一授权中的输入重放、跨会话和所有者代次的隔离。通过 [共享终端入口](../../tests/backend/shared-terminal-connections.test.mjs)也复查了同一真实控制器调用路径，底层 SSH 输出与执行器使用受控夹具。

**SSH 位置契约的交付等价性。** 源码终端和桌面直接引用同一校验函数。Windows 目录包把契约唯一源复制至独立终端的原位置。生成终端运行目录时，从源码运行取契约源文件，从安装包运行取同一位置的交付文件，两者写入相同的相对路径。两份源字节相等时，其摘要、校验内容和依赖闭包一致。测试对同一套其他输入生成两次，核对完整回执相等，移除原夹具后仍能从缓存加载、接受真实格式的位置记录并拒绝含上级路径的记录。这条等价性依赖构建文件集包含所指定的契约，以及运行目录发布时保持受验证字节。[位置契约](../../contracts/compute/ssh-service-locations.mjs) · [终端分发检查](../../tests/backend/terminal-runtime.test.mjs)

**已派发写入的持久化。** 对结构化命令，第一次产生副作用之前，以会话、资源与请求标识记录此次尝试，同时保存项目、工作区及命令的摘要。使用同一桌面目录的重复请求会因同一行已存在而只返回保存的结果或待核对状态。只有可信传输完全确定此前没有派发才清除该行；一次成功写回将原行变成可重复读取的完成结果。这个顺序要求同一 Catalog 写入事务的原子性，且传输如实标记是否派发。[写入约束和回执](../../backend/main/compute/workspace-terminal-authorization.mjs) · [真实 SQLite 的三种回执试验](../../tests/backend/spec-workspace-terminal-invariants.test.mjs)

## 逐段核对及证据边界

**计算侧栏按原来源保序。** 一次同步快照只读一次桌面作业索引。按有效的字符串来源标识分组时，每组保留原顺序，因此得到的行序列与逐来源过滤原列表相同。同一快照中，同一服务商和会话的当前项目、删除状态及工作流绑定可复用。每条作业仍独立比对来源、作业标识、种类及适用权限。下一次调用重新读取，所以保存新的撤销、删除、恢复或工作流绑定会改变下一次快照。该等价性以一个桌面主进程的同步投影为边界，跨进程 SQLite 表的原子快照由各自事务决定。后台 Electron 通过已注册主进程入口验证完整响应逐字节一致，并在 64 个生成案例中实测标记变化。[侧栏工作台入口](../../desktop/platform/managed-workbench.mjs) · [会话活动](../../backend/main/compute/conversation-activity.mjs) · [生成案例](../../tests/backend/managed-workbench-snapshot.test.mjs)

**Codex 配置解析的分发等价性。** 源码及打包从同一个锁定发行包取得 TOML 的 `parse`。构建将 parse-only 模块和许可证放入 `dist`，打包后的导入映射只指向包内生成模块。生成字节与上一版随包文件完全相等，因此在同一 Electron 版本与相同参数下执行相同解析实现。配置读取方沿用原来的字段筛选和用户选择持久化。两个实际 Electron 目录包用 64 个配对输入复查提示、可保存的默认值、代理状态、环境文件及取消结果。用例使用合成文件和独立目录，读取的是现场包内代码。[生成入口](../../scripts/build-cli-installer.mjs) · [包内导入校验](../../scripts/package-runtime.mjs) · [配置读取](../../desktop/platform/codex-env-import.mjs)

**Windows 深路径 Git 发现反例。** 在较深的本机隔离基线目录，原生工具包登记快照时以 `tool_package_source_changed` 拒绝。独立复测用同一已知提交的短路径 Git 夹具克隆到不同深度。187 和 220 字符的目标路径读取到原 HEAD，247 字符时 `git -C` 返回成功但 HEAD 与夹具不符。272 和 294 字符目标仍成功克隆，后续查找退出码为 128。在这个实测场景，旧登记保留了源提交约束并拒绝发布。字符数是本机工具链和目录组合的观测值。

**登记目录深度与版本身份。** 当登记快照的 Git 管理路径过长时，新建与复查共用受控临时路径。新建先核对实际克隆的 HEAD，再校验快照和原包的完整版本摘要。把已核对的临时快照完整复制到登记目录下的暂存位置，复制失败会退出。设暂存内容等于已核对快照，登记目录所在文件系统中的一次改名保持其文件内容和版本身份。已有版本仍按原摘要核对并复用。由此可得，在写入由同一注册流程控制且文件系统复制与改名成功时，登记目录深度不改变发布的源提交和资源摘要。三个目标深度的生成用例及后台桌面的原生登记试验验证了这些前提。长路径源交付目录依然适用原有检查边界。[快照核对](../../backend/main/tools/package-registry.mjs) · [Windows 生成用例](../../tests/backend/tool-package-registry.test.mjs)

| 规格条款 | 从条款与实现推导的不变量 | 当前证据 |
| --- | --- | --- |
| 计算资源、用途及硬限制 | 执行绑定明确的用途和版本化环境。CPU-only 作业不消耗 GPU 授权，正式本地资源须实施硬限制。SSH 可独立于 WSL 工作。 | 已定位[本地授权与运行限制](../../backend/worker/studio_worker/compute/local_resources.py)、[实际 GPU 分配](../../backend/worker/studio_worker/tools/adapters.py)。本轮 SQLite 实验只核对一次 GPU 授权变化。真实 Windows、WSL、SSH 与引擎适用范围各需实验。 |
| 连接、会话与工作目录 | 认证、普通终端、会话租约和 worker 身份各有自己的状态与所有者。重新选择资源不能带走另一个会话或服务的权限，存档运行沿原来源读回。 | 已定位[SSH 控制器](../../backend/main/compute/ssh-connection-service.mjs)、[普通终端控制器](../../backend/main/compute/shared-terminal.mjs)及[任务来源匹配](../../contracts/compute/task-worker-binding.mjs)。完整并发租约历史尚未形式化。 |
| 作业归属与恢复 | 运行状态由 worker 持有，桌面索引须带服务来源。断线后的未知尝试不重提。取消的确认与已进入终态分别看证据。 | 认领已证明并穷举。[本地保存与提交](../../backend/worker/studio_worker/compute/runs.py)、[集群合并](../../backend/worker/studio_worker/compute/cluster.py)、[本地未确认提交记录](../../backend/main/compute/managed-compute-attempts.mjs)有既有用例。真实调度器派发与取消数未由本实验核验。 |
| worker 更新、旧作业与有限计划 | 可读格式兼容和满足控制动作所需的权限分别核对。兼容更新沿同一作业与计划继续，不兼容切换需确认空闲并保留原数据。 | 已定位[作业格式接口](../../contracts/compute/worker-job-format.mjs)、[服务来源及历史](../../backend/main/compute/worker-service-version.mjs)与[计划 API](../../backend/worker/studio_worker/compute/managed_schedules.py)。同版本本机计划恢复已验证 180 条历史。现场升级与跨版本计划恢复仍待实证。 |
| 多桌面共用工作区 | 先后两个请求依据当前保存权限决定，旧表单不可恢复撤销，迟到响应不可覆盖新版记录。重复同一意图与用户授权的新实验分别识别。 | 已穷举 SQLite 写入和授权顺序。[集群并发用例](../../backend/worker/tests/test_cluster_concurrency.py)与[前端来源读法](../../frontend/features/runs/selected-service-records.mjs)覆盖不同层。规范所需的两套客户端同接一个真实工作区，仍需单独实证。 |
| 工具定义与版本 | 版本、程序来源、具名 I/O、默认值来源、最小用例与执行环境共同形成一个版本化定义。兼容更新不得改变已冻结引用。 | 通过两端 schema 同步检查。[包声明](../../contracts/tools/tool-package.mjs)、[worker 交付包](../../backend/worker/studio_worker/tools/package_contract.py)和[配置用例](../../backend/worker/tests/test_tool_configurations.py)用于接口核对。各工具的最小科学测试需在各自目标跑。 |
| 目标配置、联用及执行 skill | 测试结论绑定当时的命令、环境和产物。同一 MD 进程内的在线组合需要联合测试。技能提供步骤及依据，授权另由实际用户、项目和服务决定。 | 已定位[工具组契约](../../contracts/tools/tool-group.mjs)、[目标配置测试](../../backend/worker/tests/test_tool_configurations.py)和[技能授权](../../agent/skills/read-policy.mjs)。未验证引擎组合或设备实际可用性。 |
| 输入、调用、图与执行条件 | 具名产物源唯一、依赖无环、依赖闭包一致。允许保留残缺草稿，实际派发须有不可变输入和目标回执。参考字段不会自动成为执行参数。 | 前三项已证明并实测。[冻结与派发](../../backend/worker/studio_worker/workspace/roadmap_execution.py)、[草稿输入字段](../../contracts/workflows/task-input-fields.mjs)、[复现资料](../../backend/worker/studio_worker/workspace/run_artifacts.py)分别负责其余约束。实际冻结、读用证据和科学判据有独立用例。 |
| 科学结果、工具中断与恢复 | 调度器接单、运行退出和科学验收都是独立事实。指定 AOTI 产物不兼容时须保留原错误并停止依赖路径。无同源回执不能推断曾派发或成功。 | 已定位[流程产物检查](../../backend/worker/studio_worker/workspace/roadmap_outputs.py)及[引擎约束](../contracts.md#bias)。回执处理有契约与过往版本测试，本轮未加载真实目标上的科学产物。 |
| Agent 弱校验与长期权限 | 只阻断依赖缺必需输入、硬限额、授权、指定程序或未确认提交的操作。普通聊天与冻结图分别走实际入口。长期授权由可信人类入口持有。 | 项目修订和撤权后查读已实测。端到端入口需同时看[托管计算接口](../../agent/tools/managed-compute-tools.mjs)、[主进程权限入口](../../backend/main/compute/user-permissions.mjs)及[工作流执行](../../backend/main/workspace/roadmap-execution.mjs)。 |
| 服务商、上下文与隐私 | 轮次、提问、工具结果、历史和通知只回到原拥有者，会话变更或权限撤销使旧租约失效。渲染进程只使用类型化 IPC。 | 已定位[会话历史](../../agent/sessions/conversation-history.mjs)、[通知保存](../../backend/main/workspace/roadmap-notifications.mjs)、[IPC 入口](../../desktop/main.mjs)及[相应契约测试](../../tests/contracts/ipc-and-ownership-contracts.test.mjs)。真实账号、接口和并发服务商的全集未证明。 |
| 前端自定义与工作台 | 个人修订冲突需提示。自定义按钮只能引向已开放动作和草稿。诊断 ID 与画布入口一致。作业返回会话时必须核验来源和身份。 | 已定位[公开动作目录](../../contracts/frontend/custom-fsm-catalog.mjs)、[诊断契约测试](../../tests/contracts/frontend-operation-diagnostics.test.mjs)和[工作台规范](../../developer/README.md)。完整原生交互和无 worker 的帮助应单独按实际入口验证。 |
| 升级与数据保护 | 软件包签名、内容和版本身份受校验。更新与重启须保留既有连接、授权和真实资料。 | 已定位[分层更新](../../desktop/platform/layered-update.mjs)和[更新流程测试](../../tests/integration/layered-update.test.mjs)。本次证明没有创建或安装分发包，也没有对现有用户配置做写入实验。 |

## 复跑

在本分支根目录执行以下命令。第一个在当前 Node 和 Python 上比较真实两端实现，第二个执行桌面记录和唤醒相关用例。worker 测试入口在 Windows 下经 WSL 执行。没有 WSL 时可在 Windows 运行其他独立 worker 用例，真实密度适配器用例依赖 POSIX 文件打开选项。

```powershell
node scripts/verify-spec-roadmap.mjs
node scripts/test-node.mjs --file=tests/backend/spec-submit-attempt-invariants.test.mjs --file=tests/integration/spec-run-source-invariants.test.mjs --file=tests/agent/spec-wake-ownership-invariants.test.mjs --file=tests/backend/spec-workspace-terminal-invariants.test.mjs
node scripts/test-worker.mjs "--pattern=test_spec_*_invariants.py"
$env:PYTHONPATH = 'backend/worker'
python -B -m unittest discover -s backend/worker/tests -p 'test_spec_*_invariants.py' -v
```

如需复现基线，给验证脚本传入 `eb365da8` 工作树中 `backend/worker` 的绝对路径。预期输出上表的四个反例并返回退出码 1。分支中的同一命令省略该参数时，预期四个反例消失并返回退出码 0。可用 `STUDIO_SPEC_PYTHON` 指定 Python。

```powershell
$env:PYTHONPATH = 'backend/worker'
python -B -c 'from studio_worker.infrastructure.run_state import updated_run_state, valid_run_revision; row=updated_run_state(dict(status="queued", action_revision=(1<<53)-1), dict(status="running")); print(row["action_revision"], valid_run_revision(row["action_revision"]))'
node scripts/test-node.mjs --file=tests/contracts/run-revision-boundary.test.mjs
```

最后两条命令分别输出 `9007199254740992 False` 和 `{}`，用于复查尚未解决的修订边界反例。
