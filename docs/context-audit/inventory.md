# 指令与文档清单

本次盘点采用 Git 基线 `decd6092ff8d05d836df5188bb899d923da083d0`。文件表涵盖 392 份基线文件和本次检出中的 5 份本地规则或技能文件。基线文件共 15,250,691 字节，本地文件共 11,703 字节。Git 对象中的字节数不受工作树换行和同分支试改影响。

| 交付物 | 内容 |
| --- | --- |
| [逐文件清单](inventory-files.tsv) | 路径、字节数、Git blob 或本地 SHA-256、文档用途、消费入口及核对条数。 |
| [逐条断言清单](inventory-claims.tsv) | 基线行号、三类判断、核实状态、使用角色、原文片段、定位证据及其限度。 |
| [历史操作与证据清单](inventory-history.tsv) | 旧版升级、恢复等操作说明的原文与适用条件，以及历史日期、变更和测试收据的位置。 |
| [内嵌 JSON 正文清单](inventory-embedded.tsv) | 随包参考文件里的自然语言字段、JSON Pointer、UTF-8 字节、实际读取路由及核对状态。 |
| [人工核对记录](../../scripts/context-audit/inventory-evidence.tsv) | 已对照源码或现行约束的分类、负责实现及复查理由。 |
| [补充人工核对记录](../../scripts/context-audit/inventory-product.tsv) | 另一组源码对照记录。生成器按完整记录去重。 |

## 哪些内容会给 Agent

| 内容 | 依据 |
| --- | --- |
| 开发会话适用根目录 `AGENTS.md`。开发规范和 A/B/C 评审技能从它导航，后者需要用户明确委托。 | [根开发约定](../../AGENTS.md)、[开发规范](../development/README.md)、[评审入口](../development/skills/studio-development-loop/SKILL.md) |
| 产品会话运行规则来自 `agent/context/AGENTS.md`，加载器另处理工作区个人备注。安装模板既帮助人浏览工作区，已知的原始模板正文也会由加载器去重。 | [运行规则](../../agent/context/AGENTS.md)、[启动规则加载器](../../agent/context/agent-settings.mjs)、[安装模板](../../installation/workspace-guide.md) |
| 规划、共享终端、托管资源、私有定义和流程快照分别组装当轮内容。`prompt-bearing-source` 索引保留这批发现的源码入口，带静态提示的文字作为断言候选。 | [交互模式](../../agent/context/interaction-mode.mjs)、[当轮流程上下文](../../agent/context/task-turn-context.mjs)、[资源路由](../../agent/sessions/resource-routing.mjs) |
| 内置产品技能由科学函数映射按任务或文档 ID 读取。主入口、参考、示例和结构化文件在清单中有各自的作用。开发者接入技能用于开发者工具包。 | [科学函数映射](../../agent/skills/scientific-skill-map.json)、[读取接口](../../agent/skills/scientific-skills.mjs)、[开发者接入](../../developer/README.md) |
| 安装提示供用户主动交给其安装 Agent。界面指南、状态机画布、JSON 契约、归档发布记录和测试夹具单列。部分普通产品文档通过专门查询入口可按需取得。 | [安装提示](../../INSTALL_AGENT.md)、[界面指南读取器](../../agent/context/user-interface-guide.mjs)、[文档发布索引](../releases/README.md) |

本次检出发现 `dev-orchestrator`、`spec-architect`、`drift-auditor` 和三者共享的本地规程。`git check-ignore -v` 对这四个文件均返回根 `.gitignore` 第 8 行。`.git/info/exclude` 另记录了三个更窄的技能目录模式。文件表记录本地路径和 SHA-256，断言表只提供本地内容的核对摘要。外部用户技能库、其他仓库、运行数据和依赖目录位于本审计的证据范围之外。

## 如何理解分类

| 分类 | 适用条件 |
| --- | --- |
| `restates` | 结论重复当前接口、类型、生成器或代码给出的事实。移除提示中的重复内容前，要证明正常入口可获得同一事实。产品规范中的验收承诺仍应作为规范维护。 |
| `mechanizable` | 可以用编译器、类型化 API、linter 或测试约束。记录提供可以落地的校验对象。候选校验要通过正常入口测试，随后才能移除对应提示文字。 |
| `judgment` | 必须理解用户意图、证据适用性、科学含义或授权范围。保留各入口确实需要的简明说明。 |
| `unknown` | 现有材料不足以决定三类中的哪一类。 |
| `not-applicable` | 导航、表格片段、示例或其他帮助理解正文的语料。 |

`source-checked` 表示有人对照了这一行概括的声明及其拥有者。行号相同的其他候选可能涵盖额外条件，状态独立。`candidate-unverified` 保留词法和字面量初筛结果。工具名、参考链接和同段的人工证据只是复查入口。`semantic-triage` 保存模型对原文分句提出的初步分类，仍待核实当前实现、可达入口及权威来源。历史与证据文件按用途列入逐文件表。

## 主清单统计

| 核实状态 | 重述代码或类型 | 可机械化 | 需要判断 | 非断言 | 合计 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `source-checked` | 75 | 80 | 117 | 0 | 272 |
| `candidate-unverified` | 259 | 3,815 | 1,381 | 0 | 5,455 |
| `semantic-triage` | 1,128 | 1,109 | 321 | 253 | 2,811 |
| `context-only` | 0 | 0 | 0 | 497 | 497 |
| **合计** | **1,462** | **5,004** | **1,819** | **750** | **9,035** |

主清单中 `unknown` 为 0。27 批模型返回覆盖全部 2,801 个去重的路径与原文摘要组合，并回填到 2,811 行。同一分句在同文件中多次出现时保留各自位置。三个类别的数字包括未核实的归类，只有 `source-checked` 行有逐条源码或契约对照。模型归类和静态候选用于筛查，删减提示前仍需检查真实入口和证据。历史操作和 JSON 正文用各自的样本和状态计数。[语义分类回执](../../scripts/context-audit/semantic-review.jsonl)

## 历史记录中的操作说明

按 203 份历史文档及快照定位记录。历史清单给出 731 条可能指引操作的旧版文字，其中 14 条对照了报告原句和可复查的代码或测试入口，717 条是待核实的候选。另有 7,498 处历史事实、日期、变更与测试收据锚点，以及 15 处示例或历史快照。`record_version` 记录报告文件名中的版本，`explicit_versions` 列出段落出现的版本引用。多版本或未发布记录需回到原文确定各条适用条件。

例如，0.2.19 的现场恢复说明区分实施修复后的桌面和当时缺少新核对按钮的 0.2.18。0.3.0 的更新记录把使用签名安装器或安装器差分限定在与本版运行时 ABI 不同的 0.2.18、0.2.20。历史操作正文可帮助辨认具体版本，当前操作以用户实际安装版本和真实入口复查。[0.2.19 现场恢复](../releases/aimatterlab-0.2.19.md#现场用户如何恢复)、[0.3.0 更新记录](../releases/aimatterlab-0.3.0.md#发布和原地升级)

## 随包 JSON 参考正文

18 份内置 JSON 参考文件在 30 个函数与文档组合中可按需读取。清单记录 623 个自然语言字段，共 86,043 字节的解码文本。同一字段按分句保留原位置，`field_bytes_utf8` 在每个分句行重复，按文件和 JSON Pointer 去重即可计算总量。17 条已与源码对照，860 条是待核实候选，444 条用于保存来源、许可和适用性等旁证。

`read_scientific_skill` 一般入口首先返回 `SKILL.md` 和可用的支持文档 ID。通过当前授权、来源与字节限制后，携带精确 `document_id` 的 focused read 把完整 JSON 字符串放在 `text`，收据另给字节数、SHA-256 和适用的源码观察。整份正文同时包含自然语言规则和结构数据。JSON 表依据这一路径记录 `/rules/zh-CN`、`/rules/en`、`/interface_authority`、`/display_policy`、`/parameter_emission_policy` 等文本，并过滤单独的枚举、SHA 或数值。专用设置或混合来源路由的条件在 `route_conditions` 查阅。现有源码检查从 42 个内置相关路由读回 59 份文档，聚焦正文与实际源文件逐字节对应。该验证使用隔离的公开来源夹具。[科学函数映射](../../agent/skills/scientific-skill-map.json)、[聚焦读取实现](../../agent/skills/scientific-skill-router.mjs)、[随包检查脚本](../../scripts/check-bundled-guidance.mjs)

## 三个复查入口

- 科学技能按 `function_id` 和精确 `document_id` 读取。标题、入口列表和引用资料的声明可从工具接口或科学函数映射派生。按当前意图选路由仍需要判断。[读取契约](../../agent/skills/scientific-skills.mjs)、[路由文件](../../agent/skills/scientific-skill-map.json)
- 角色隔离、特权 IPC、作业身份和未知结果处理可用入口测试表达。显式 AOTI 格式约束有代码检查，完整失败路径还要覆盖实际加载和目标身份。[IPC 与归属契约](../../tests/contracts/ipc-and-ownership-contracts.test.mjs)、[作业派发约束](../../tests/backend/spec-submit-attempt-invariants.test.mjs)、[AOTI 配置检查](../../backend/worker/studio_worker/tools/pygas_settings.py)
- 草稿终止、当前委托范围和科学结论的证据强度受本轮任务约束。生产建议需要保留这些语义，具体身份、回执、字段和权限可从真实工具获取。[弱校验与 Agent 自主性](../software-specification.md#弱校验与-agent-自主性)、[交互与委托组装](../../agent/context/interaction-mode.mjs)

## 复现

在拥有上述基线 Git 对象及相同本地摘要的检出中运行以下命令。校验只比较生成表格字节。

```powershell
python scripts/context-audit/inventory.py --local --check
python scripts/context-audit/inventory-history.py --check
python scripts/context-audit/inventory-embedded.py --check
```

需要在其他检出复查时，省略 `--local` 并用 `--output` 指向独立目录。用 `--no-semantic` 重建语义分类前的静态输入。基线的 Markdown 段落、数据行和围栏有位置锚点。长段按标点拆出候选，内联代码、URL 和常见缩写作保护处理。`source_excerpt` 中的换行会合并，内联提示中的转义换行展开为分隔。语义分类按路径和该原文片段的 UTF-8 SHA-256 命中。文件清单里的归档、生成物与数据文件使用实际字节，二进制内容和生成式参考没有按自然语言语义逐项核对。

已检查文件与行号的对应关系、基线独立生成、本地忽略来源、文档链接，以及用样例复现按原文摘要回填语义结果。`--no-semantic` 的 2,801 个去重路径与原文摘要组合和模型输入清单逐项一致。后加的三条注册文档核对继续保留为人工结论，同时固定当时用于模型比较的静态输入。`source-checked` 和其他状态的数量是表格记录数，包含同一文本位置上的多个声明以及候选行。
