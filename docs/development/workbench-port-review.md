# 工作台与自治分支：合并选型审阅

**交付分支：`port-workbench-frontend`，本地开发分支，不是 0.3.7 发布。** 这次整合保留新的 AIMatterLab 主线、实际的自治工作区和 PR #19，只从旧 `pydyn-agent` 取指定工作台体验及其必要支撑。下面先列影响使用的选型，再列 Git 来源。若只审实现冲突，可直接看[逐文件矩阵](workbench-port-conflict-matrix.md)；测试范围和未通过项在[版本验证记录](../releases/aimatterlab-0.3.7.md)。

## 建议审阅的选型

| 涉及范围 | 本分支采用 | 没有采用及理由 |
|---|---|---|
| 工作区、搜索和自定义导航 | 工具目录并入工作区。通用命令在设置及 Ctrl+K；侧栏保留会话搜索。展开及窄栏均可从工作区、运行记录新建普通对话、点插头选算力。同一历史自定义动作 ID `history` 解释为会话搜索。 | 不保留两个工具目录、两个历史列表或全局「新建计算」。个性化配置不因改名批量重写，也不恢复旧版全局项目选择器。 |
| 「新建计算」与已接入工具 | 去掉不带上下文的建任务入口。保留 #5 引入的 HotHam 五个具体功能，以及工具页确实能准备的引擎输入；先展示可编辑草稿，再由人明确确认准备输入。 | 不把工具目录降为只读名录，也不因点击工具卡自动建作业、选项目或提交。高级工具输入与普通聊天生成工作流是不同操作。 |
| 本地 WSL 与 SSH | 退役桌面本地 WSL 计算的发现、新建、连接、恢复及入口。SSH 保留：显式选 Windows 或 WSL/Linux SSH 客户端、私有认证、普通终端和独立作业服务。历史目标保持原身份；原服务不可用就显示历史，不能拿当前 SSH 代替。 | 不删除发行版、密钥、保存的连接、环境或作业。`target:local` 在已经核验的 SSH 服务上仍表示**该服务器直接执行**，不是在 Windows 本机执行；不改 worker 协议、执行上限和付费队列规则。 |
| 底栏与作业追踪 | 默认收起，只显示终端；用底部标签切换已有登录、连接或 shell，A→B→A 复用原终端缓冲。显示、折叠或选标签不是 `activate`、开连接、关闭连接或移交操作权。运行记录页继续看原作业。 | 移除可视底部队列及顶部会话选择器，不移除 worker 的持久队列。旧版队列展开偏好不自动展开新终端；残存的本地会话 ID 不对外呈现为可用 SSH 标签，不清理其记录。 |
| SSH 草稿恢复（#19） | 分开处理“观察原服务”“用户确认恢复项目关联”“已有作业追踪”。可恢复的原会话 SSH 草稿走现行选择、版本、连接和拥有者校验；输入不可读就列出，不执行。 | 不恢复旧版“导入已有 SSH”、按本机端口回退或将已有本地作业改挂当前项目。状态未知时不重提。原作业只以原来源和原标识追踪。 |
| 图和模块参数 | 图按依赖排布分支、汇合，长链可折行。紧凑态保持完整可操作图；正常高度下展开初值取流程栏约 62%，可拖动、用键盘或复位；短窗保留对内容的滚动。模块收起显示一级摘要，展开后能改一级、再展开调二级，缺项定位可直接跳到所属字段。 | 不为排版制造执行边。参数按已绑定的精确工具/函数版本、作者的 `display.priority/advanced/reason` 排列。只有未声明时才按必填和声明顺序兜底；不把“三个”设成硬上限，不把“二级”当“可选”。仅展示变化不作废科学复核或覆盖已保存参数。[作者交付约定](../../developer/skills/studio-tool-integration/SKILL.md#交付第三方工具包) |
| 聊天、自治和滚动 | 「生成计算流程」初始关闭；讨论成熟或用户要求整理时，Agent 可在原会话原子地保存可编辑草稿并打开开关。用户明确关闭后不再自发生成；重新请求须有当前人类消息依据。流式更新不夺走用户手动滚动位置。 | 不按关键词强造流程；保存不自动跳执行、不创第二个会话，也不授予文件或算力权限。保留自治分支的普通聊天委托、预设覆盖、审批、诊断附件及只读子代理边界。只去掉聊天里的文件位置捷径，未删原工作区文件浏览。 |
| 接口、文档和生成物 | 独立恢复 DTO 与只读 `task.toolDisplay` 并存；在现行主进程、preload、worker 和 schema 镜像内接线。开发者 ZIP 从本分支源重打。状态机、诊断编号与随包 Agent 指南由同一模型生成。 | 不整文件回退到旧 IPC/旧提示词；同一可达操作保留稳定编号，不保留已退役的 WSL 操作。旧版的原生验收截图、发布结论和科学数值不算本次实测。 |

## Git 来源和全部远端 PR

- GitHub `origin/main`：`666c7432`（0.3.6）。本地 `feat/agent-autonomy-editable-workflows` 的分支指针也在这一提交；远端没有同名 ref，实际功能在本地未提交文件里。采用已核对内容的 `bed4e105` 快照（含 13 个原未跟踪文件）。没有切换、暂存、提交或清理原工作区。
- `d533d566` 是真实双亲合并：`bed4e105` + `de286169`。旧设计只对照 `eb365da8..da1a6b37`（`084969d2` 和随后窄屏标签修复），没有将旧分支作为合并父提交；没有把其旧发布、旧版本号或其他后端整树带入。
- 范围为 `git ls-remote origin 'refs/pull/*/head'` 实际公布的 **12 个** GitHub PR 头，已 fetch 并逐个核对 SHA。表中“已在主线”指祖先关系，不是对 GitHub 页面 open/closed 状态的推断。

| PR | 已取回的头 | 处置 |
|---|---|---|
| [#5](https://github.com/tensor4627/AIMatterLab/pull/5) | `48d019ec` | 已在主线。保留特定工具的原生输入能力；不恢复泛用新建按钮。 |
| [#6](https://github.com/tensor4627/AIMatterLab/pull/6) | `a19e8b36` | 已在主线，保持工作区选择时的外部草稿引用。 |
| [#7](https://github.com/tensor4627/AIMatterLab/pull/7) | `e549bfc8` | 已在主线，保留跨桌面的 SSH 作业归属和追踪。 |
| [#8](https://github.com/tensor4627/AIMatterLab/pull/8) | `4de96034` | 已在主线。保留通用控件、终端启动修复和状态机框架，呈现采用新底栏。 |
| [#9](https://github.com/tensor4627/AIMatterLab/pull/9) | `5f81aa52` | 非祖先，仅发布职责文档。主线[仓库规则](../../AGENTS.md#aimatterlab)与[发布规程](windows-update-release.md)已明确只向 GitHub 发布、南大镜像归所有者；不引入重复提交。 |
| [#10](https://github.com/tensor4627/AIMatterLab/pull/10) | `0fbf6717` | 已在主线，保留可离线核对的状态机和历史记录；按本次代码重新生成当前图。 |
| [#11](https://github.com/tensor4627/AIMatterLab/pull/11) | `33c0dbce` | 已在主线，保留 #7 的操作映射和历史验证。 |
| [#12](https://github.com/tensor4627/AIMatterLab/pull/12) | `1173948c` | 已在主线，保留跨层状态机和 pyGAS 兼容记录，不冒充新一次科学验证。 |
| [#14](https://github.com/tensor4627/AIMatterLab/pull/14) | `1e1d048b` | 已在主线，保留精确版本的 7-Zip 来源声明。 |
| [#15](https://github.com/tensor4627/AIMatterLab/pull/15) | `96194ff4` | 已在主线，保留发布记录、Markdown 和 CI 检查。 |
| [#16](https://github.com/tensor4627/AIMatterLab/pull/16) | `b39047a0` | 已在主线，沿用精简指导及离线校验，用新入口更新相应说明。 |
| [#19](https://github.com/tensor4627/AIMatterLab/pull/19) | `de286169` | 新增 71 文件差异，完整合并。保留 SSH 草稿项目恢复、服务更新回执、Windows 启动/签名与 Codex 路径等，不将开发版本说成已发布版本。 |

## 实际冲突与复查办法

1. **PR #19 与自治功能：六个 Git 冲突文件。** [运行时指导迁移](../../agent/context/agent-settings.mjs)同一历史指纹只有注释差别，合为一条；[工作区路由](../../backend/main/workspace/routes.mjs)和[桌面主进程](../../desktop/main.mjs)同时保留预设覆盖和选定资源；[工作台](../../frontend/app/App.tsx)同时保留 SSH 恢复判断和诊断入口；[画布](../../developer/frontend-state-machine.html)与[操作指南](../../agent/context/user-interface-guide.json)不拼接旧文本，从同一个模型重建。用 `git log -1 --remerge-diff d533d566` 可复查。
2. **旧前端的 81 条潜在冲突。** 这是把 `da1a6b37` **整个合并**到 `d533d566` 才会发生的文件级冲突，不是声称手工消了 81 处。实际按功能移植。完整路径、取哪一侧及逐项依据见[81 项矩阵](workbench-port-conflict-matrix.md)。矩阵固定在 `8e70ce11`，其后改动以分支中的提交为准；不能把矩阵里的“未改”或“同源”当作最终树的结论。
3. **集成时另外遇到的重叠。** [工作区 DTO](../../contracts/dto/workspace.ts)保留 PR #19 的项目恢复类型，再添加字段展示回执，不能二选一；[设置保存测试](../../tests/frontend/project-and-materials-ui.test.mjs)两侧都已把过时端口换成终端空闲时间，保留本支的 `90`（旧源 `75` 只是不同测试值）。终端测试选择现行共享 fixture 与真实审批回执而非旧内联实现；聊天、托管 SSH、模块表单和状态图的交叉语义按上表归一，不靠选整份 ours/theirs。
4. **矩阵审阅点之后。** 已补原来源 SSH 的统一入口、终端通道、断开重连和调用审阅；原生走查发现混合列表可能呈现旧本地标签，改为与桌面实际 SSH 列表一致，保留历史数据。集成测试使用私有目录时仍遵守保护，不为测试放宽 `.studio` 的访问；源码测试改为在隔离的公开工作区读取同一入口字节。

可用下列只读命令检查范围：

```sh
git log --oneline --graph 666c7432..port-workbench-frontend
git diff --stat d533d566..port-workbench-frontend
git diff d533d566..port-workbench-frontend -- frontend/app/App.tsx contracts/dto/workspace.ts
git merge-base --is-ancestor de286169 port-workbench-frontend    # 应为 0
git merge-base --is-ancestor da1a6b37 port-workbench-frontend    # 应为 1：没有整并旧线
```

## 留给所有者的两项规范决定

本次没有额外改写已采纳的[软件规范](../software-specification.md)或[开发规范](README.md)；指定自治分支原先自带的文字仍随快照保留。建议所有者批准后单独修订：

1. [计算资源](../software-specification.md#计算资源)仍描述 Windows 桌面直接管理本地 WSL/原生计算。本分支依本次明确指令退役**桌面本地计算入口**，保留 SSH 的 WSL 客户端、服务端直接执行和历史身份。建议把桌面现行能力与可选/历史运行时分开写。
2. [用户在工作台看见什么](../software-specification.md#用户在工作台看见什么)仍要求首页「新建计算任务」。本分支采用「新对话 → 生成计算流程」，具体工具可准备其自身输入，但没有全局建计算按钮。建议用此路径替代原条款。
