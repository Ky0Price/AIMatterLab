# 规格缺陷修复与回归验收

验收基线为 `7020d6e4`，工作分支为 `codex/verified-performance`。本轮修复 11 个已复现的规格缺陷，新增 13 项生成式属性，每项用两个种子各完成 64 个用例。每项属性在基线上均有失败见证，修复后共通过 1,664 个生成用例。F090 已包含在基线中，本轮继续复跑了其属性与原生 UI 路径。[软件规范](../../software-specification.md) · [新增逐函数证明与反例](round34-functions.md)

## 相对基线的改动清单

| 编号 | 规格要求与旧版反例 | 本轮修复与可复现属性 |
| --- | --- | --- |
| F062 | **保持当前更新状态。** 更新先达到 `ready@2`，先发出的检查随后拒绝，页面退成 `error@2`。 | 维护单调的主进程 `sequence`。只有仍拥有当前动作且观察序号未推进的本地拒绝可以发布错误。真实的新主进程状态仍可推进。2 项属性。[工作台与升级](../../software-specification.md#用户在工作台看见什么) · [属性测试](../../../tests/frontend/update-observation-order.test.mjs) |
| F089 | **确认覆盖当前目标和快照。** 连线状态 `A→离线→A` 后，第一次连线的预览可以再次显示。范围切换的首帧也曾保留旧确认。 | 每次作用域变更取得新身份，预览、错误和确认均按当前身份核对。提交入口再次核对当前预览。2 项属性。[流程执行条件](../../software-specification.md#流程节点的执行条件) · [属性测试](../../../tests/frontend/roadmap-observation-scope.test.mjs) |
| F112 | **读取属于有效的观察范围。** 读取排队后先断开、重新连接或处置，旧任务仍实际调用读取函数。 | 读取发出前核对处置状态、代次和请求身份。成功、失败和调度后续读都受同一身份约束。1 项属性。[连接、会话与工作目录](../../software-specification.md#连接会话与工作目录) · [属性测试](../../../tests/frontend/background-read-lifecycle.test.mjs) |
| F114 | **本地附件失败后可以结束并继续工作。** 原生 PDF Worker 已创建，PDF.js 初始化抛错后仍存活，错误还可能越过本地化分支。 | 将分配后的初始化纳入清理范围，分别尝试释放加载任务、PDF.js 包装对象和原生 Worker。1 项属性。[服务商、上下文与隐私](../../software-specification.md#服务商上下文与隐私) · [属性测试](../../../tests/frontend/background-read-lifecycle.test.mjs) |
| A007 | **按原服务分页，保留历史顺序。** 一次原生分页返回与请求相同的后继游标，具有可见内容的无效页被接受。 | 原生分页公共入口拒绝原地游标，原请求可继续重试。1 项属性。[服务商、上下文与隐私](../../software-specification.md#服务商上下文与隐私) · [属性测试](../../../tests/integration/conversation-history.test.mjs) |
| A007／F092 | **跨次点击保持已加载的历史。** 旧版接受 `A→B→A`，第三次点击打乱原有消息。 | 每条可见历史链记录已消费的输入游标，拒绝回到旧游标并保持原输入可重试。1 项属性，并在真实 React、SQLite 和 Electron 中使用受控游标回放。[服务商、上下文与隐私](../../software-specification.md#服务商上下文与隐私) · [属性测试](../../../tests/frontend/app-conversation-navigation.test.mjs) |
| A025 | **隔离迟到流并保留已保存的终态。** 迟到的活跃数据把已完成的历史轮次改回进行中，还可能显示更短的回复。 | 已保存终态保持原状态，同一轮同一助手项只接受权威文本的前缀延伸。1 项属性。[服务商、上下文与隐私](../../software-specification.md#服务商上下文与隐私) · [属性测试](../../../tests/integration/conversation-history.test.mjs) |
| A082 | **原会话的启动失败可以清理并显式重连。** 同步 spawn 抛错后隔离 waiter 仍存活。 | 先取得实际子进程，再创建 waiter 与定时器。失败仅清理仍由该次启动持有的对象，初始化之前已注册拒绝处理。1 项属性。[服务商、上下文与隐私](../../software-specification.md#服务商上下文与隐私) · [属性测试](../../../tests/agent/dsh-harness.test.mjs) |
| M110 | **保存回执和可见的 SSH 登记来自已提交版本。** SQLite 回滚保留 v1，磁盘环境说明却已经展示 v2。 | 档案先提交，发布派生说明时在序列化事务内重读已保存档案。提交后说明写入失败可重试，实时说明继续按已保存数据生成。1 项属性。[连接、会话与工作目录](../../software-specification.md#连接会话与工作目录) · [属性测试](../../../tests/backend/compute-profile-guide-transaction.test.mjs) |
| M113 | **失败的资源接入可释放当次输入并重新尝试。** 下载响应已经建立，随后打开暂存文件失败，旧版未关闭响应。 | 响应一取得即受失败清理保护。只关闭已持有的文件描述符，保留原打开错误并跳过接收。1 项属性。[可迁移工具与联用单元](../../software-specification.md#可迁移工具与联用单元) · [属性测试](../../../tests/backend/resource-release-transfer.test.mjs) |
| W104 | **草稿编写入口（`/api/authoring/context`）为不同名称的输入保留独立身份。** 两个不同名的等内容文件各收到成功回执，登记却只剩一个。 | 新身份由项目、名称和完整摘要派生。同项目、实际路径及完整摘要匹配时复用旧键，查找及写入在同一个 Store 锁内。1 项属性，另用两个实际进程导入后重启 Worker 验证持久性。[交付物与输入](../../software-specification.md#从交付物准备可执行的图) · [属性测试](../../../backend/worker/tests/test_historical_properties.py) |

同步重建开发者状态机画布和随包 Agent 界面指南，覆盖当前范围、迟到回执和历史导航的失败条件。诊断沿用现有操作 ID。源码规范沿用本轮基线。[状态机模型](../../../scripts/fsm/revise-task.mjs) · [开发者画布](../../../developer/frontend-state-machine.html) · [随包指南](../../../agent/context/user-interface-guide.json)

## 修前、修后复现

| 属性范围 | 基线见证 | 修复后 |
| --- | --- | ---: |
| F062、F089、F112、F114 | `3737137760`、`2443359172` 各有 6 项属性失败。前五项重放案例 `0`，PDF 重放案例 `1` 可见本地化错误差异，专用重放还确认旧 Worker 未终止。 | 768 |
| A007、A007/F092、A025、A082 | 同一组种子，各有 4 项属性在案例 `0` 失败。 | 512 |
| M110、M113 | `271828`、`314159` 各重放 M110 案例 `0`–`5` 和 M113 案例 `0`–`2`。12 例暴露回滚后错误说明，6 例暴露未清理响应。 | 256 |
| W104 | `0xA5B6141C`、`0x6F069AEE` 共 128 例全部复现缺少一个资产。 | 128 |

复现时以 `git archive 7020d6e4` 取得旧实现，在临时副本加入上表指定的当前测试及其测试辅助文件。设置 `STUDIO_PROPERTY_SEED` 后运行 `node --test` 和表中对应的测试文件。设置 `STUDIO_PROPERTY_CASE` 可重放指定用例，移除它则运行该种子的全部 64 例。Worker 使用 `python -m unittest test_historical_properties.HistoricalWorkerProperties.test_named_authoring_imports_keep_distinct_assets_for_identical_content`，并在 `backend/worker` 下将源码与 `tests` 一并加入 `PYTHONPATH`。原始记录在独立工作树的 `.studio/verification/round34-*.log`，文件名包含 `baseline`、`base`、`candidate` 或 `fixed` 及对应范围。基线数字为实际取得的失败见证数，修复后数字为运行完毕的生成用例数。

## 全量回归与现场验收边界

| 层级 | 本轮结果 |
| --- | --- |
| Node | 主运行登记 6,024 项，6,019 通过、5 项平台跳过、0 失败。4 条真实符号链接用例在 WSL 通过，1 条真实 ConPTY 在独立 Windows 桌面通过，6,024 项全部有通过证据。 |
| Python Worker | Ubuntu WSL 主运行登记 1,176 项，1,175 通过、1 项平台跳过、0 失败。唯一的 Node/Python 工具标识等价用例在 Windows 补跑通过。 |
| 无界面 Edge | 4 个分片合计登记并通过 606 个唯一场景，0 失败，含迟到更新、重连后预览、原生历史游标和本地附件。 |
| 后台 Electron | 5 个目标场景通过。覆盖 F062、F089、F090、PDF 读取及历史循环。原生回执确认创建独立 Windows 桌面，前台维持原窗口，渲染器启用沙箱与上下文隔离。 |
| 本机跨进程 | 实际 Windows、WSL OpenSSH 连接同一临时回环 sshd。两套独立桌面档案追溯同一 Worker 和作业，观测一次由本地调度器夹具产生的派发。另有两个实际客户端导入及 Worker 重启，以及真实 WSL cgroup v2 的取消、到期及退出检查。 |
| 静态规范 | TypeScript、前端样式基线、画布与指南一致性、工具契约和随包指导均通过。流程图规格检查枚举 4,105 个图，未发现该模型范围内的反例。 |

当前缺口包括尚未逐条证明的函数异常出口及全部进程交错、真实在线模型的异常和重连、真实远端 SSH 站点及 Slurm/LSF 的账号权限与留存条件、断电和非协作文件系统写入、签名发行的实际安装、完整原生按钮矩阵及真实 GPU 科学计算。SSH 回环、协议夹具、局部证明和自动回归分别以本轮记录的边界为准。[本轮函数补查与边界](round34-functions.md)
