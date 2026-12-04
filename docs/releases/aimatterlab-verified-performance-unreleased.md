# 独立性能与规格验证分支

对照基线为 `eb365da8fb17158ef97e64cc9b848bb98f40f909`，AIMatterLab 0.2.20 源码。所有运行使用隔离的本地数据或夹具。主分支、引擎仓库及已部署作业不参与此次修改。

本页记录首轮。后续测量、规格反例和实际案例见[第二轮验收](aimatterlab-verified-performance-round2.md)、[第三轮验收](aimatterlab-verified-performance-round3.md)、[第四轮验收](aimatterlab-verified-performance-round4.md)、[第五轮验收](aimatterlab-verified-performance-round5.md)、[第六轮验收](aimatterlab-verified-performance-round6.md)、[第七轮验收](aimatterlab-verified-performance-round7.md)、[第八轮验收](aimatterlab-verified-performance-round8.md)、[第九轮验收](aimatterlab-verified-performance-round9.md)、[第十轮验收](aimatterlab-verified-performance-round10.md)、[第十一轮验收](aimatterlab-verified-performance-round11.md)、[第十二轮验收](aimatterlab-verified-performance-round12.md)、[第十三轮验收](aimatterlab-verified-performance-round13.md)、[第十四轮验收](aimatterlab-verified-performance-round14.md)和[第十五轮验收](aimatterlab-verified-performance-round15.md)。

## 性能

审阅挑战失效、工具工作流和固定目录复用见[第三十三轮验收](aimatterlab-verified-performance-round33.md)。

工作流索引、本地日志与文本预览及原生验证见[第三十二轮验收](aimatterlab-verified-performance-round32.md)。

集群快照预览及本轮实证见[第三十一轮验收](aimatterlab-verified-performance-round31.md)。

单工作区读取、迟到取消和会话恢复整理见[第三十轮验收](aimatterlab-verified-performance-round30.md)。

工作区资产导入、图片预览和历史画布精简见[第二十九轮验收](aimatterlab-verified-performance-round29.md)。

后台会话删除、链接资产重试与历史属性核对见[第二十八轮验收](aimatterlab-verified-performance-round28.md)。

后台真实删除会话、Worker 重启授权及夹具精简见[第二十七轮验收](aimatterlab-verified-performance-round27.md)。

两个 Worker 重放入口的主键实测及未确认作业的授权反例见[第二十六轮验收](aimatterlab-verified-performance-round26.md)。

最新的侧栏原生配对和工具组创建恢复见[第二十五轮验收](aimatterlab-verified-performance-round25.md)。

最近的分支实测见[第十六轮验收](aimatterlab-verified-performance-round16.md)、[第十七轮验收](aimatterlab-verified-performance-round17.md)、[第十八轮验收](aimatterlab-verified-performance-round18.md)、[第十九轮验收](aimatterlab-verified-performance-round19.md)、[第二十轮验收](aimatterlab-verified-performance-round20.md)、[第二十一轮验收](aimatterlab-verified-performance-round21.md)、[第二十二轮验收](aimatterlab-verified-performance-round22.md)、[第二十三轮验收](aimatterlab-verified-performance-round23.md)和[第二十四轮验收](aimatterlab-verified-performance-round24.md)。

普通对话的本地准备从扫描历史工作流变为按服务商和会话查 SQLite 索引，待审批项也只从当前会话读取。测量调用正式发送链路使用的 `TaskRecords.prepareTurnState`，包含与桌面相同的待审批项查询。使用 Windows x64、Node 24.22.3、SQLite 3.54.1，每个规模每版测 128 次，并对 16 个相同会话逐一比对返回内容。

| 已保存工作流与未读结果数 | p50 基线 → 分支 | p95 基线 → 分支 | p50 加速 |
| --- | ---: | ---: | ---: |
| 0，0 | 0.024 → 0.059 ms | 0.035 → 0.083 ms | 增加 0.035 ms |
| 100，0 | 0.957 → 0.055 ms | 1.157 → 0.079 ms | 17.3× |
| 800，0 | 8.108 → 0.058 ms | 9.358 → 0.078 ms | 139× |
| 4,000，0 | 47.731 → 0.054 ms | 51.542 → 0.084 ms | 891× |
| 800，800 | 14.644 → 0.057 ms | 16.298 → 0.078 ms | 259× |

首次打开原格式数据库时创建索引。夹具观察到的打开耗时为 4.0–29.3 ms，基线为 0.7–1.7 ms。原有会话绑定、旧记录匹配顺序、损坏记录隔离和回滚由 SQLite 测试核对。[本地对话准备基准](../../scripts/benchmark-conversation-preparation.mjs) · [数据库验证](../../tests/backend/conversation-task-owner-index.test.mjs)

回复格式按文本段解析。203 KB 中英混合纯文本的解析 p50 从 5.009 降至 0.219 ms，249 KB 混合格式文本从 6.135 降至 0.313 ms。每种输入各测 100 次，另用固定种子对 5,000 个输入及三个行内解析深度与基线比较。真实 Electron 长历史用例在 250 条消息上检查了选区节点、选中文本、滚动位置、查找与跨消息选择。基准仅对应本地准备和文本解析阶段。端到端模型等待、网络、计算准备之后的作业耗时和科学引擎速度，未得到 100 倍的验证结论。[格式基准](../../scripts/benchmark-message-markup.mjs)

## 代码库规模

从 Git 移出 752 个 Codex CLI 生成文件。保留协议版本、109 个客户端请求方法、运行时握手、兼容判断和 `pnpm protocol`。从包库取得基线 CLI，验证发行包 SHA-512 后运行原生成入口。重新生成的 752 个输出文件，在换行归一化后与基线 Git blob 全部一致。随后在源码树不含这些生成文件的情况下执行代码、规格和原生回归。Electron 构建配置显式排除此目录。[协议基线](../../contracts/agent/codex-protocol-reference.json) · [生成入口](../../scripts/protocol.mjs)

仓库规模按 Git 跟踪集合测量。文本行以可解码、无 NUL 的 UTF-8 文件计，源码行包括 JS、TS、Python、CSS、PowerShell、NSIS 和命令脚本，包含测试。跟踪文件从 2,456 减至 1,719，减少 30.0%。源码从 202,294 行减至 195,071 行，减少 3.57%。手写产品实现从 97,089 行增至 97,156 行，主要用于索引、校验与权限修复。代码减半仍未达到。worker 和开发者资料中的部分重复契约目前是各自独立运行所需的交付文件。

## 属性与不变量

以软件规范和历史发行记录逐项比对。351 个历史提交筛出 112 个修复候选。已验证 11 个历史提交对应的生成属性，8 个用旧源码复现，并补上只读指导句柄的本轮修复。两个种子共通过 1,920 个生成案例。历史候选仍有未核对项。[历史缺陷属性测试](../development/historical-bug-property-coverage.md)

流程图、产物闭包、认领和项目授权修订具备写明前提的证明。两端实际验证器覆盖 4,105 张图和 2,312 个交付组合，真实 SQLite 覆盖 180 个受控跨连接顺序与 324 个修订案例。共享草稿文本语法的四个基线反例在早期已修复。第十五轮修复了超出安全整数后省略作业预期修订的反例，第十六轮修复了跨连接撤销桌面终端权限后旧请求仍继续的反例。其他未完成证明的规格条款逐项记录。[不变量、证明与反例](../development/software-spec-invariants.md) · [第十六轮验收](aimatterlab-verified-performance-round16.md)

## 复跑与验收范围

| 验证 | 基线 | 分支 |
| --- | --- | --- |
| Node 全量，启用本机 WSL 数据库夹具 | 5,585 通过、15 失败、15 跳过 | 5,616 通过、0 失败、15 跳过 |
| WSL worker 全量 | 1,055 通过、0 失败、3 跳过 | 1,064 通过、0 失败、3 跳过 |
| TypeScript、Vite 构建、共享契约、开发者工具包、文档链接、界面风格、画布和随包指南 | 本轮未重跑全部静态检查 | 通过 |
| Electron 长历史与流式显示 | 1 项通过 | 1 项通过。另有 2 项 Edge 回归通过 |
| Electron 生产主进程、preload、诊断与 DSH 普通对话 | 本轮未重跑这组 | 平台交互 6 项、诊断 4 项通过。真实 DSH 使用隔离回环端点，验证 4 个用户回合、5 次请求、排队、停止、附件和历史恢复 |

基线的 15 个 Node 失败均来自未随生产代码更新的工作流测试夹具。分支将夹具接到实际文件用途视图，52 项相关前端测试通过。

在分支工作树使用已安装的项目依赖。Windows 下需要可访问本地 Ubuntu WSL 才能运行完整 worker 集合及有关的 Node 数据库夹具。

```powershell
node scripts/benchmark-conversation-preparation.mjs <基线工作树绝对路径>
node scripts/benchmark-message-markup.mjs
node scripts/verify-spec-roadmap.mjs
$env:STUDIO_TEST_WSL_DISTRIBUTION = 'Ubuntu'
node scripts/test-node.mjs
node scripts/test-worker.mjs
pnpm run check:frontend-fsm
```

原始性能样本、编译和测试日志、协议重建结果保存于 `.studio/`，独立 Electron 窗口的隔离记录保存于 `.studio/verification/` 和 `validation/local/`。本轮为开发分支验收，正式发行包、真实模型账号、双桌面 SSH、生产调度器及真实科学引擎矩阵均无本轮实测结论。
