# 重放盲测复核

从仓库根目录调用以下入口。运行标识必须是尚未使用的小写标识。提交标识必须包含锁定版预注册和三组题面材料。命令在每次运行前对照已提交内容。

~~~powershell
$auditRun = 'reproduction-7ce02899'
$auditRegistration = '7ce02899'
$auditCodex = (Get-Command -CommandType Application codex).Source

node scripts/context-audit/experiment/run.mjs prepare $auditRun $auditRegistration
node scripts/context-audit/experiment/run.mjs solve $auditRun $auditRegistration $auditCodex
node scripts/context-audit/experiment/report.mjs grade $auditRun $auditRegistration
node scripts/context-audit/experiment/report.mjs judge $auditRun $auditRegistration $auditCodex
node scripts/context-audit/experiment/report.mjs unblind $auditRun $auditRegistration
~~~

prepare 在忽略的实验目录写入共同源父提交和三个干净 Git 快照。它比较 216 个 Worker 源文件的 Git 对象并验证修复前和历史修复后的对照。它不调用模型。solve 通过 AIMatterLab 已有的订阅连接使用当前授权的 Codex 登录，在系统临时目录启动隔离 app-server。它记录空原生环境、指令来源、技能和外部工具，模型只读取限定的快照。解题进程把原始回答留在实验目录。

逐字节复现 A 需要历史 Git 对象，以及同一检出中 Git 忽略的三个项目 skill 源文件和一个本地规程引用。路径见相应协议的 localGuidance，四个摘要已计入锁定的指导清单，正式运行的 snapshots.json 逐个保存摘要。缺少文件或摘要不符时，记录为 A 的复现条件缺失。更换文件会形成独立的 A 配置。

grade 在正常工作区沙箱应用模型的文本替换、运行独立探针并编译。编译摘要使用相同模块和函数名称，包括 CPython 指令计数、跳转指令和嵌套函数名称。judge 只向独立模型发送匿名材料。补丁头部保留仓库路径，移除 Git 对象 ID 和工作区路径。数组按随机匿名标识排序。unblind 在评审回执存在后生成 scorecard.json 和 reading-manifest.json，分别记录逐次分数、选样与对照，以及首轮注入、实际读取和拒绝记录。

测试仓库、原始模型答复、评审理由和探针日志位于 Git 忽略的 .studio/context-audit/experiment/ 目录。固定题面、评分规则和运行脚本可独立审阅。机器可读汇总用摘要关联原文。

两轮完成后，可用 node scripts/context-audit/experiment/export-evidence.mjs locked-7ce02899 locked-770f389b 重新生成净化分数表和共享读档清单。导出时校验匿名工件、逐次加分和未打开路径的完整回放。逐项复核规则见[结果记录](results.md#逐次复核)。

执行第二轮时，将 AIMATTERLAB_CONTEXT_AUDIT_PROTOCOL 设为 v2，使用独立运行标识和[第二轮注册](preregistration-v2.md)提交。solve 额外接收第一轮运行标识，先按已结束试次与剩余名额检验激活条件，再创建新会话。progress.jsonl 按次记录设置生效、文件读取范围和计量事件。隔离失败、超时和拦截均保留。

整包盲评若留下已到时限的失败回执，可在同一运行使用 report.mjs 的 judge-batches 子命令，参数与 judge 相同。它用同一匿名包的 ID 顺序划分三个小批，保留整包失败，合并前逐批核对身份和分数。该步骤用于第二轮实际发生的评审超时。 [结果记录](results.md)

## 本机核验

预检使用 Codex CLI 0.171.0-alpha.13.2。直接复用当前登录环境时，工作目录一致，但线程上报宿主 AGENTS.md，隔离检查以 Unexpected native instruction source 拒绝。正式运行使用产品已有的隔离订阅连接。无推理预检和第二轮回执确认原生指令来源、原生技能、外部工具与宿主环境清单均为空。

第一轮已运行的 B、C 试次收到各自完整的首轮指令，但文件读取入口漏配了各自根 AGENTS.md。第二轮首次推理前修正并验证三个入口分别返回对应的根指令。两轮保留不同的结果与读取清单。

用 node --test scripts/context-audit/experiment/runner.test.mjs 核对超时、补丁应用、读档隔离、匿名边界、技术阻塞结果、缺失盲评和删减阈值。
