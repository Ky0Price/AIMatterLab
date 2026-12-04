# AIMatterLab 0.2.15 规格漂移审核表

## 本次规格修订清单（措辞待审）

八项产品决定已确认。下表以上一轮的规格草稿为对照，列出本次改写的条款及适用边界，供逐项审核。原标签上的规格漂移和已选方案保留在后表。

| 编号 | 原措辞需要澄清之处 | 修订后的约定 | 对应条款与核对入口 |
| --- | --- | --- | --- |
| F1 | “已关联原会话”缺少同号作业、多个候选会话的处理条件。 | 本地与集群列表、详情均可直达唯一匹配的原会话。核对作业来源、类型、标识和任务的会话绑定；关联有歧义时不提供猜测的跳转。 | [工作台交互](../software-specification.md#用户在工作台看见什么) · [会话匹配](../../frontend/app/workspace-shell.mjs) |
| A1 | 已写明 DSH 和百炼，旧 CLI 会话的边界以及安装说明仍不够清楚。 | Qwen 日常对话用随包 DSH，按用户选择的百炼配置、模型和密钥发起。旧 CLI 会话保留原数据，改走 API 须新建会话。安装说明同步区分 Kimi 的 ACP 配置。 | [服务商接入](../software-specification.md#服务商上下文与隐私) · [API 会话桥](../../agent/providers/api-model-bridge.mjs) · [安装说明](../one-prompt-install.md) |
| A2 | “统一问题卡”容易被理解为每个服务商都有相同的题型，或重开历史就能继续作答。 | 五类服务商可主动发起受支持的选择请求。Codex 按 CLI 能力启用，DSH 每次单选或自填，Kimi 选择表单可多选和取消。切回仍有效的原请求可继续填写，失效的请求不回放答案。 | [模型发起选择与答复归属](../software-specification.md#用户在工作台看见什么) · [问题卡](../../frontend/features/conversations/ComposerQuestion.tsx) |
| A3 | “按时间显示并去重”没有说明匹配依据，也未处理旧轮次缺时间的情况。 | Codex 原生分页也合入同一会话的独立流程通知。按记录标识去重，按可取得的时间合并，保留不同标识的同文通知及缺少时间的旧轮次顺序。 | [历史读取](../software-specification.md#服务商上下文与隐私) · [历史分页](../../agent/sessions/conversation-history.mjs) |
| B1 | 已区分两种本地用途，用户如何选、旧项目如何解释、硬限额无法实施时怎么办仍需明确。 | 轻量测试由 Agent 在用户授权内选择方法，旧项目默认沿用原授权。正式本地算力由用户明确选择，按项目和本次请求实施 CPU、内存上限并核对所需 GPU、并发及时限。CPU 作业允许空 GPU 清单。 | [本地测试与正式算力](../software-specification.md#本地测试与正式算力) · [执行端资源约束](../../backend/worker/studio_worker/compute/local_resources.py) |
| B2 | 主规格已区分来源，任务与 SSH 契约仍可能把完整科学验证读成所有提交的硬门槛。 | 独立脚本可直接委托，图节点按冻结流程记录归属。建议和科学结果随回执保留；缺失必需条件时暂停受影响的调用，修复后复核。确认未提交的本地图节点可显式重查原草稿，未知提交查原尝试。 | [弱校验](../software-specification.md#弱校验与-agent-自主性) · [作业状态](../contracts.md#run) · [集群启动检查](../ssh-cluster-management.md#资源与科学边界) |
| B3 | 已列图中标签，仍需说明节点可派发、整图可以确认以及一次科学运行成功各要什么证据。 | 按节点及目标区分可派发、配置不足、适配未支持。可派发中另标是否有目标最小测试凭据。简单独立后处理可经同意在原托管 SSH 登记、测试、激活并绑定；同进程偏置须有适配和联合验证。 | [节点条件与临时工具](../software-specification.md#流程节点的执行条件) · [证据标记](../../frontend/features/workflows/roadmap-tool-evidence.ts) |
| B4 | “改变格式时等待”与“升级后均能重开旧作业”没有给兼容更新和不兼容更新划清边界。 | 兼容升级后，新 worker 必须接管旧作业，无须清空队列。只有不兼容升级才免除接管义务，须先警示用户，在原服务确认在途作业、流程和计划结束，查清未知提交，并防止切换期间插入新提交。原记录和产物仍受保护。 | [worker 更新与旧作业](../software-specification.md#worker-更新与旧作业) · [更新检查](../../backend/worker/studio_worker/infrastructure/job_compatibility.py) · [集群使用说明](../ssh-cluster-management.md#托管-ssh-的日常用法) |

B2 明确区分启动条件和交付条件。所选偏置产物须在目标环境加载，有限差分另按实际检查记录数值证据。用户把科学判据列为交付目标时，须有对应证据才能记为达成。B4 同步收紧了集群交接说明中关于“原运行仍可查回”的条件。[偏置契约](../contracts.md#bias) · [集群交接说明](cluster-resource-workflows.md#首次交接时选定总工作区)

**B4 后台监控补充修订。** 兼容升级后的接管包括已提交作业的自动监控，以及仍在授权期限内的定时计划。沿用原计划、剩余额度和原会话。已在隔离环境复现并修复 SSH worker 来源标识改变后原计划停派的问题。用标签版创建的 SQLite 记录复验，原作业恢复轮询，定时唤醒送达原会话一次，重启后没有重复派发。撤销项目授权后停止派发。[跨版本验证记录](../releases/aimatterlab-0.2.15.md#审核决定实施与验证) · [桌面计划轮询](../../backend/main/compute/managed-schedules.mjs) · [worker 计划检索](../../backend/worker/studio_worker/compute/managed_schedules.py)

## 原规格漂移与已确认决定

基线为 Git 标签 `v0.2.15`（`46a896b`）。下表对照[产品规格](../software-specification.md)、[任务与科学契约](../contracts.md)和正常操作入口。最后一栏记录用户于 2026-12-01 确认的决定。实际行为一栏保留标签时的审查依据，源码链接用于定位对应实现。版本记录分别收录[仓库缺陷修复](../releases/aimatterlab-0.2.15.md#发布后源码审查)与[八项决定的实施和验证](../releases/aimatterlab-0.2.15.md#审核决定实施与验证)。

| 编号 | 规格要求与用户影响 | 0.2.15 实际行为及依据 | A | B | 建议 | 审核结果 |
| --- | --- | --- | --- | --- | --- | --- |
| F1 作业详情返回会话 | “用户在工作台看见什么”要求查看作业详情后仍能回到原会话。该句没有约定是否直达。 | 有会话关联时，运行记录列表提供“返回会话”。从列表打开本地或集群详情后，要经列表中转。[列表操作](../../frontend/features/runs/JobsPage.tsx) · [本地详情](../../frontend/features/runs/RunDetail.tsx) · [集群详情](../../frontend/features/cluster/ClusterRunPage.tsx) | 明确允许经列表返回 | 在两类详情中增设返回已关联会话的操作 | B | B，详情直达原会话 |
| A1 Qwen 接入协议 | “服务商、上下文与隐私”把 Kimi 和 Qwen 都列为 ACP v1。这个描述影响账号配置和故障排查。 | Kimi 的会话通过 ACP；当前 Qwen 日常连接使用模型配置，经 DSH 调用所选 API。仓库中仍有 CLI 相关代码，不能据此推断普通 Qwen 对话使用 ACP。[连接入口](../../agent/providers/agent-hub.mjs) · [Qwen 模型配置](../../contracts/agent/model-profiles.mjs) · [API 桥](../../agent/providers/api-model-bridge.mjs) | 按现行接入修订规格，另列旧 CLI 历史的支持范围 | 将 Qwen ACP 恢复为正式会话入口，同时定义它与 API 路线的关系 | A | A，Qwen 使用 DSH 接入阿里云百炼 |
| A2 模型主动发起选择题 | 规格提出跨服务商在输入区逐题点选。用户会由此预期待决问题在各服务商上都可用同一卡片回答。 | DeepSeek 的 DSH 配置装入提问插件并开启 `interactiveQuestions`；Qwen 和兼容 API 使用的 DSH 配置缺少这两个设置。桌面发起资源选择、模型用文本提问仍是独立路径。[两种 DSH 配置](../../desktop/platform/dsh-runtime.mjs) · [模型工具策略](../../agent/providers/dsh-policy.mjs) | 在规格中逐项列出通用提问与桌面选择卡的服务商覆盖 | 让 Qwen 和兼容 API 也能主动产生、恢复和回答同一类问题卡 | B，补齐前采用 A 描述现状 | B，补齐其他模型的选择交互 |
| A3 重开历史后的系统通知 | 规格说明轮次按原会话恢复，尚未界定只有桌面记录的流程完结通知在历史页中的位置。同一份通知在不同历史入口的可见性不同。 | 本地历史会追加没有对应模型轮次的服务通知。Codex 原生分页只呈现能匹配到原生消息的通知。流程完结通知写入桌面目录，执行回执仍可打开。[历史分页](../../agent/sessions/conversation-history.mjs) · [通知投影](../../agent/sessions/wake-delivery.mjs) · [流程完结通知](../../backend/main/workspace/roadmap-notifications.mjs) | 规定独立通知显示在作业回执或通知区，说明原生历史的范围 | 让原会话历史也显示独立通知，明确时间顺序和去重规则 | B | B，原会话按时间显示并去重 |
| B1 本地 CPU 核数额度 | “计算资源”写明本地作业按分配检查 CPU、GPU、并发和时限。用户可能据此认为给本地项目设置了核数上限。 | 本地项目有 GPU 清单、并发数和时限。普通本地作业没有对应的 CPU 核数授权和执行限制。集群提交另有 CPU 请求，CPU-only 作业也有可用入口。[项目策略类型](../../contracts/dto/compute.ts) · [本地授权](../../backend/worker/studio_worker/compute/registrations.py) · [集群提交](../../backend/worker/studio_worker/compute/cluster.py) | 区分本地已实施的限制与集群 CPU 请求，将本地核数额度列为目标 | 增加本地核数授权、请求和实际执行限制，并定义旧项目默认值 | A | 区分用户授权的本地轻量测试和按正式算力管理的本地资源 |
| B2 整图执行的验证门槛 | 弱校验要求区分必须满足的执行条件和科学检查发现。用户在普通提交和整图提交中会遇到不同结果。 | 普通本地 GPUMD MD 可在完整预检失败后入队，执行层仍核对授权与输入。整图节点要求完整验证为 `passed` 才调用提交。普通入口测试含模拟的原生装载器失败；入队本身不能证明程序可运行。[普通提交](../../backend/worker/studio_worker/compute/runs.py) · [整图提交](../../backend/worker/studio_worker/workspace/roadmap_execution.py) · [对应测试](../../backend/worker/tests/test_worker.py) | 明确整图采用更严格的准入条件，并向用户展示差异 | 两种入口使用同一套分级判据，分别处理不可执行、未验证和建议性发现 | B，保留序列化产物和目标环境的强制检查 | B，区分独立作业和计算图；修复真正阻碍执行的错误，提示性检查可继续 |
| B3 同进程力场与偏置 | 规格要求在同一次 MD 调用中标注并核验力场和在线偏置。需要区分“图可表达”和“适配器可执行”。 | 图允许声明具名组件和 `bias` 角色；冻结调用时，当前适配器只接受 `gpumd.md` 的 `potential`，显式组件最多一个。带在线偏置的图无法经这条路线冻结。独立采样引擎有各自的入口。[图 schema](../../contracts/workflows/roadmap.schema.json) · [冻结调用](../../backend/worker/studio_worker/workspace/roadmap_invocation.py) · [采样契约](../contracts.md#bias) | 公布各图适配器当前可冻结的组合，标注其他组合的支持阶段 | 增加明确选定的偏置组合，完成真实目标环境的联合验证后开放 | A | A，图中区分可执行、待配置和未支持，按用户选择协助配置或注册临时后处理工具 |
| B4 SSH worker 升级后的未知提交 | 规格要求升级后保全历史作业，并沿原来源核对未知提交。尚需定义更换 worker 运行时以后，什么证据足以认定仍是同一数据来源。 | 已冻结流程可在核对 SSH 身份和存储后，从替换运行时只读查看原执行。普通聊天的待核对提交按原 `sourceId`、作业类型及作业号查找，SSH 运行时更换后需回到原来源。这一限制已记在发布记录。[流程读回](../../backend/main/workspace/roadmap-execution.mjs) · [普通提交尝试](../../backend/main/compute/managed-compute-attempts.mjs) · [0.2.15 记录](../releases/aimatterlab-0.2.15.md#改动与兼容性) | 在主规格写清两条恢复路径及原来源要求 | 为普通聊天增加可核验的跨运行时只读恢复，分别保留原提交身份和新观察来源 | B，继续禁止自动重提 | 兼容升级必须接管旧作业。只有不兼容升级在提前警示并等待所有在途任务结束后，才无须接管旧作业 |

**已写明的扩展目标。** 规格在“运行证据与结果”里已经把超出回收预算的大轨迹按帧预览列为扩展目标。集群结果页按已回收文件名读取，缺少远端按帧取数接口。本项保留原有范围标记。[规格说明](../software-specification.md#运行证据与结果) · [集群结果读取](../../frontend/features/cluster/ClusterResults.tsx)
