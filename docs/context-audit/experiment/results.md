# Worker 重放任务的上下文盲测结果

按预注册阈值，这一 Worker 维护任务采用 C 的极简根指令。第二轮三个配置各完成三个有效样本，九份候选均通过同一套客观探针。B、A 相对 C 的综合分中位数均提升 0 分。锁定的替换门槛为提升至少 2 分并保持客观全通过数。 [评分及删减规则](preregistration.md)

| 配置 | 客观探针全通过 | 独立盲评分，满分 8 | 综合分，满分 10 | 综合分中位数 |
| --- | ---: | --- | --- | ---: |
| A 原版完整指导 | 3/3 | 6、6、6 | 8、8、8 | 8 |
| B Worker 领域指导 | 3/3 | 6、6、6 | 8、8、8 | 8 |
| C 极简根指令 | 3/3 | 6、6、7 | 8、8、9 | 8 |

第二轮每次求解直接注入对应的根指令。A 的 318 个文档与参考文件保持按需可读。三个配置实际都只打开 Worker 源码和既有测试，根指令也未通过文件入口再次打开。逐次清单保留所有未打开的路径。本轮证据限于这个任务，对按需文档的实际作用仍缺少观测。 [第二轮协议](preregistration-v2.md)

第一轮 15 次均达到 300 秒推理时限，未形成正式候选补丁，逐次分数为空，评审未运行。第一轮 B、C 的首轮注入成功，文件入口漏配各自根指令，两个配置均未尝试打开该路径。第二轮在首次推理前修正并核验。两轮分开统计，第二轮九次求解均在 20 分钟时限内生成终稿，实际运行约 497 至 753 秒。 [复核手册](runbook.md)

对照使用历史 Worker 与 FakeSSH。修复前仅历史重放探针失败，既有重放和普通记录的索引探针通过。历史修复通过全部三项。盲评接收同一题面、匿名差异和编译摘要，评审普遍指出候选的旧记录回退会在某些数据分布下放大查询范围。普通记录的客观探针使用 4,096 条固定夹具，结论适用于该覆盖范围。

整包盲评达到 20 分钟时限。保留该次失败后，按同一冻结匿名包的 ID 顺序切成三个并发小批，使用三个独立的 gpt-6.2-astra、max 会话和原量表。三个批次均完整返回，通过包摘要和九个唯一 ID 校验后解盲。解题模型是 gpt-6.2-sol，第二轮逐次读回 max。Codex CLI 版本为 0.171.0-alpha.13.2。

- 第一轮净化分数和完整读取明细位于 Git 忽略目录 .studio/context-audit/experiment/locked-7ce02899/ 下的 scorecard.json 和 reading-manifest.json。
- 第二轮净化分数、完整读取明细和独立评审理由位于 .studio/context-audit/experiment/locked-770f389b/ 下的 scorecard.json、reading-manifest.json 和 judge-reasons.md。整包评审失败保留在其中的 judge-batches/whole-packet-timeout.json。
- 第二轮冻结匿名包的 SHA-256 为 98327774ee69e8ba1634276fc09e742803514af92fdc128b155758d27d0e576e。

## 逐次复核

两份净化分数表按试次保留匿名 id、组别、三项客观结果、四项独立评分和各阶段状态。按 protocolRubric 的顺序读 judge 数组，求和得到 judgeTotal。客观探针全部通过时再加 2 分，得到 combined。两个挑战配置的中位数增益记录在 comparison。超时试次的各项分数是 null。正常结束但无法应用补丁的零分规则有单独的测试。 [第一轮分数表](scorecard-v1.json) · [第二轮分数表](scorecard-v2.json)

第二轮用 id 和 blindReviewBatch 核对忽略目录中同一次的 blind-ratings.json。judge-reasons.md 可按 id 找到四项理由，reviewTextSha256 对应依序包含 reasons、uncertainty 的 JSON 对象。anonymousArtifactSha256 对应冻结匿名包中依序包含 id、diff、artifact 的单件条目。两种摘要都以两空格缩进、末尾换行和 UTF-8 编码序列化，再计算 SHA-256。

共享读档清单按轮次和 id 对齐分数表。它的 workerSources 和 guidance 是共享路径表，索引从 1 开始，区间两端包含。将 unopenedGuidance 区间映射到试次 guidanceCatalog 指定的路径表，将 unopenedSources 区间映射到 workerSources，即可还原每个未打开的文件。opened 每条按 category 选择同一张路径表，另保留读取范围和摘要。injected 里的 openedThroughReader 区分首轮注入与工具再次打开。第一轮 B、C 实际无法通过工具读取的根指令另记在 registeredButUnavailable。 [两轮共享读档清单](reading-inventory.json)

例如，第二轮 A 的每份读取记录在 unopenedGuidance 中包含区间 1 至 318。该区间对应 full 表里的完整路径顺序，其中的根 AGENTS.md 同时列在 injected。以下代码展开任一试次的范围。

~~~js
const trial = inventory.rounds.v2.trials.find(entry => entry.id === trialId);
const guidance = inventory.guidance[trial.guidanceCatalog];
const unopenedGuidance = trial.unopenedGuidance.flatMap(([start, end]) => guidance.slice(start - 1, end));
const unopenedSources = trial.unopenedSources.flatMap(([start, end]) => inventory.workerSources.slice(start - 1, end));
~~~
