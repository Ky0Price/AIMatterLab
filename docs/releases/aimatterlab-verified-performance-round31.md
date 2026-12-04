# 独立性能与规格验证第三十一轮

改动在 `codex/verified-performance`，轮内基线为 `1739a689`。Windows 原生验证在独立后台桌面进行，浏览器使用无界面 Edge。[软件规范](../software-specification.md)

## Codex 会话恢复

恢复已保存的 Codex 会话时，复用按服务商和会话筛选任务的索引。原来用于拒绝多工作流歧义的四次全量任务读取降为零。真实主进程请求入口的配对核对包括恢复回执、原会话记录、新会话和工作流持久绑定。待核对执行、恢复授权和多个工作流的边界均有生成测试。[恢复入口](../../agent/sessions/conversation-recovery.mjs) · [目录索引](../../backend/main/workspace/catalog.mjs)

使用 Windows Node 24.22.3、SQLite 3.54.1、实际主进程请求、会话调度与 SQLite，服务商采用受控传输。六种规模共 42 对交错计时。完整回执、调用记录、持久状态及无关历史摘要逐对一致。

| 无关工作流 | p50 | p95 |
| ---: | ---: | ---: |
| 0 | 8.794 → 8.791 ms | 8.880 → 8.905 ms |
| 24 | 7.941 → 8.164 ms | 8.878 → 8.908 ms |
| 512 | 14.708 → 7.890 ms | 15.900 → 8.850 ms |
| 8,192 | 124.898 → 8.835 ms | 131.719 → 8.872 ms |
| 32,768 | 550.807 → 8.792 ms | 567.716 → 8.829 ms |
| 65,536 | 1,091.313 → 8.834 ms | 1,178.864 → 9.764 ms |

65,536 条压力组的中位耗时提速 123.5 倍，32,768 条提速 62.7 倍。最大旧库首次打开时建立索引，p50 从 2.303 ms 增至 46.101 ms。索引建好后的重开从 1.220 增至 1.992 ms，首次打开和重开各五对。测量范围限于本地恢复链路。

旧库出现两个独立反例。SQLite 把长得像 JSON 的二进制记录交给索引处理，旧读取漏存了应保留的损坏记录。另一个反例中，Node 读回畸形 UTF-8 会产生替换字符，SQLite 的比较仍按原字节进行。现在将二进制记录纳入原恢复路径，并让含替换字符的查询回到原解码和比较过程。[旧库生成属性](../../tests/backend/conversation-task-owner-index.test.mjs)

两条反例在两个固定种子下均由精确基线复现。修复后，两个种子的三条新增属性各通过 192 个生成案例，包括实际恢复的等价性检查，另有 39 项定向回归通过。[恢复入口属性](../../tests/integration/conversation-recovery.test.mjs)

## 集群输入和已收集结果的预览

输入和已收集结果共用一次文件读取。2 MiB 以内核对返回内容本身的摘要和实际字节数，最多读取登记大小加一字节。更大的文件仍可核对摘要和大小，预览返回原有的超限说明。正常回执继续区分文本、二进制和超限。原项目、集群、作业和产物的核对保留在各自入口。[预览实现](../../backend/worker/studio_worker/compute/cluster.py) · [规格](../software-specification.md#运行证据与结果)

以实际集群输入和结果 Worker 路由读取本地冻结快照，组合空文本、有效 UTF-8、二进制、2 MiB 边界、超限文件及读中增长。19 个组合中，旧版有 17 个断言失败。八个正常小快照和四个输入增长案例执行了重复读取，四个结果增长案例进行了无界读取，另一个旧记录返回了错误的大小。最终版全部通过，预览未访问远端网络。[生成属性](../../backend/worker/tests/test_cluster_transfer.py)

随包 LSF 和 Slurm 指导的来源回执重新核对文件摘要、字节数和代码区间，包括预览、队列、派发和观察入口。源码契约与 25 项 Agent 指导回归通过。[LSF 来源](../../agent/builtin-skills/studio-compute-workflow/references/lsf.json) · [Slurm 来源](../../agent/builtin-skills/studio-compute-workflow/references/slurm.json)

## 原生验证脚本精简

普通对话、诊断、工具包和工具流程的原生检查共用回执落盘、超时、退出及主进程和 preload 指纹核对。两份脚本净减 17 行、1,266 字节。旧版和新版各运行 23 项真实 Electron 检查，八次后台桌面启动均确认前台未切换。150 份渲染、主进程和配置输入的摘要一致，148 次 IPC 的内容和次数一致。普通对话中部分并行只读读取及计时上报的相对顺序出现变化，两次会话确认及各项结果相符。另以 10 组结束原因及时间字段组合核对原生生命周期。[普通对话验收入口](../../scripts/native-conversation-check.mjs) · [异常诊断验收入口](../../scripts/native-frontend-error-check.mjs)

终结函数在同一同步段内先设置终结标记，再清理计时器、保存结果和安排退出。此后的重复调用在处理任何副作用前返回，所以同一验收实例的终结回执和退出请求最多产生一次。该推导依赖单个 JavaScript 进程及保存函数按正常路径返回，对照覆盖通过、失败和定时触发。[公共验收生命周期](../../scripts/native-conversation-check.mjs)

## 历史缺陷属性

新增三条生成属性，验证排队准备期间的会话删除约束、选用已登记的 SSH Python 环境后与资源版本同步，以及只有能证明终端操作未派发时才释放 SQLite 认领。两个种子在各自首父复现三条反例，原修复和当前版各通过 384 个生成案例。累计 272 条属性覆盖 234 个历史提交，187 个有精确首父反例。[历史覆盖](../development/historical-bug-property-coverage.md)

本轮两个种子分别通过 241 项 Node 和 33 项 WSL Worker 历史测试，共 34,944 个生成案例。Node 每个种子另含一项实际文件权限回归。

## 全量回归和原生验收

| 检查 | 结果 |
| --- | --- |
| Node | 全量主运行通过 5,987 项。四个实际符号链接检查在本机 WSL 补跑通过，另一个 ConPTY 检查在后台 Windows 桌面补跑通过 |
| Worker | Ubuntu WSL 最终源码全量通过 1,174 项，零跳过 |
| Edge | 四个无界面分片通过 602 个不同场景 |
| 规格和源码 | JavaScript 与 Python 实际校验器对照通过 4,105 张图和 2,312 个交付物投影。文档链接、样式、状态机画布和内置指导通过 |
| Windows 本地测试包 | 独立源码构建和包运行时校验通过。逐字核对 158 个应用文件、5,730 个运行时文件、一个 Worker 模块及依赖锁摘要。两条包内 LSF、Slurm 指导读回回执通过，包内 Worker 四项定向通过。未签名测试包在独立后台桌面启动，前台未切换，渲染进程无未处理错误 |

## 整体目标进度

相对最初的 `eb365da8`，Git 跟踪文件由 2,456 减至 1,794，减少约 27.0%。手写生产代码从 97,089 行增至 97,948 行，含测试的源码从 202,294 行增至 208,758 行。本轮实证了一个 100 倍以上的高负载本地入口。整套软件提速 100 倍、代码库减半、所有历史缺陷及隐式不变量仍待验收。

本轮使用隔离的 SQLite、文件、计算资源和服务商夹具。生产 SSH、调度器、真实模型服务及数值引擎结果未纳入。原始日志在 `.studio/verification/` 和 `.studio/historical-property-audit/`。配对计时及旧库反例见 `round31-conversation-recovery/`。预览的两版文件读取回执见 `round31-cluster-preview/`。原生验收闭包对照见 `round31-native-dedup-receipt.json`。

最终回归分别见 `round31-node-final.log`、`round31-worker-final.log` 和 `round31-renderer.json`。测试包闭包、指南读回、包内 Worker 和后台启动分别见 `round31-package-closure.json`、`round31-packaged-guidance.json`、`round31-packaged-worker.log` 和 `round31-private-startup.log`。
