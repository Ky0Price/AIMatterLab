# tool.json v1：声明、注册与版本

本目录带有 [完整 JSON Schema](tool-package.schema.json) 和 [纯声明校验实现](tool-package.mjs)，两者随 skill 一起迁移。`scripts/check-manifest.mjs` 使用这些文件，不依赖 AIMatterLab 仓库、第三方 Node 模块或网络。需要支持 JSON import attributes 的 Node 22.13+；小示例另需 Git，真正执行示例才需 Python 3。

## 字段与默认值

将 `tool.json` 放在 `<id>-package` 根目录，按[随包 schema](tool-package.schema.json)填写字段，用[声明检查器](../scripts/check-manifest.mjs)核对默认值、交叉引用及测试目录。需要完整可运行的清单时，用[CPU 示例生成器](../scripts/create-cpu-reference.mjs)生成一份独立工具包。

填入包内原仓库的真实提交。已有 AIMatterLab 适配时才填写对应的 `engine`。按实际工具说明输入输出的位置、格式、单位和约束，为可选项说明省略后的行为和默认值来源。按参数重要性及调整频率安排展示优先级。用 argv 描述真实调用，说明从哪里取得参数、资源和入口，以及如何识别错误。

每个 `tests.cases[]` 必填 `id,function_id,directory,instructions,entrypoint,resources,expected_outputs,pass_criteria`：

- `directory` 在测试总目录内；`instructions` 为此子目录内 Markdown。
- `entrypoint` 可直接指向原仓库的测试文件，也可为测试总目录内薄 wrapper。原作者测试不用移动。每个功能子目录仍需简短说明和必要脚本/重定向入口。
- `resources` 为所有所需测试资源的包内路径，允许文件或目录，目录递归纳入。原仓库中的已跟踪资源可直接引用，不重复复制；包外层数据可以独立存放，不强制纳入 Git。没有数据时显式 `[]`。
- `expected_outputs` 非空，每项 `{path,format,description}`；path 是任务 **输出 workdir 相对路径**，不是现存输入资源，不需事先制造输出。描述实际结构/字段/形状/容差。
- `pass_criteria` 为非空字符串数组，逐项可核对；既记录真实退出状态，也检查真实产物。

接入测试用例用于证明相应功能在用户环境可安装、可运行并产生承诺产物，不承担代码正确性回归；完整回归、边界和数值测试留在原仓库发布流程。不要为“覆盖完整”加入无关、重复或低级的仓库测试。

全部长度、数量和数据类型界限以随附 schema 为准；manifest 最大512 KiB、有限 JSON、最多12000节点及24层。检查器会补齐声明默认值，但不推断功能或生成安装成功结论。

```text
node <SKILL_DIR>/scripts/check-manifest.mjs <PACKAGE_ROOT>/tool.json
```

成功为 `schema_checked`，安装/测试仍为 `not_run`。该命令只检查 manifest 及以下纯声明约束：规范路径、ID去重、测试覆盖双向一致、默认值及来源、CPU/GPU 默认一致性。它不检查仓库实际 HEAD、文件存在或链接闭包；后者是实际注册检查的职责。

## 流程页中的展示绑定

以已登记功能 `trace.export` 为例：对 `sample-period` 声明 `{"priority":95,"advanced":false,"reason":"每次导出都核对采样间隔"}`，对 `write-metadata` 声明 `{"priority":60,"advanced":true,"reason":"仅在交付格式有要求时调整"}`。它们仍按功能定义各自的类型、单位、必填和默认行为；二级不是可选的同义词。

- 首次用 `save_calculation_workflow` 保存，或已有草稿用 `present_task` 更新时，表单步骤的 `id` 应和同一次调用的 `roadmap.steps[].id` 一致。已绑定的冻结工具组按该版本的步骤 ID 查找准确 `tool_id`、`package_version`、`function_id`。不使用冻结工具组时，也可在表单步骤填 `tool_function: {package_id, package_version, function_id}`，使用登记回执的 64 位内容版本，不猜包名或借用最新版。`tool` 留空或使用与该调用一致的工具标识。表单中的 `tool_function` 仅用于展示，不绑定执行。
- 若图上的调用声明 `parameter_field:"modules.export"`，表单字段键应为 `modules.export.sample-period`、`modules.export.write-metadata`，匹配前缀后的准确参数 ID；无前缀时用准确 ID。`parameters` 仍遵循实际调用约定，不为展示改名或改变绑定。字段键的点号表示路径层级，不会匹配声明中含点号的字面参数 ID；这种情况请在既有可编辑字段直接声明 `display`，不要为了排序重写参数。已声明的初始输入按该调用的同名端口及图上资源的 `field` 绑定展示；后续生成的输出不是可编辑输入。
- 对同一字段，确切包 ID、内容版本和函数 ID 的已登记 `display` 优先于任务的 `fields[].display`。找不到匹配声明时，用任务提示（同形，`reason` 可省略）；已经核对的第一方适配可用其随版展示规则，其余沿用原字段顺序和必填提示。工具组中仅引擎同名不继承第一方科学展示规则；也不会读取包的安装材料、借用其他版本或自动添加未绑定字段。建议每步突出少数一级项，二级仍可查阅原字段。展示不改变必填性、单位、默认值或实际路径，打开页面不采纳默认值。
- 点击图中调用或展示组可在图下打开与参数列表相同的编辑器。组保持每个成员的调用和真实端口，可把少数条目指向确切的成员字段或已核对的原生输入。它不是冻结工具组，也不扩权。只有能确认当前任务、原来源和实际绑定时才读取或编辑相应文件；未读、冲突和历史回执保持未确认或只读，不替用户补值。展示绑定不是安装、配置、验证或运行授权；普通独立作业和整图仍各用自己的入口。

## 注册的额外文件约束

以下约束独立于 JSON Schema 的形状验证，同样是包交付要求：

- manifest 中的资源路径为规范包内 `/` 相对路径；不得绝对、空段、`.`、`..`、反斜杠、控制字符、Windows 保留字符或 `.git` 段。实际文件名还不得尾随点/空格、使用 Windows 设备保留名，或只因大小写不同发生碰撞。输出相对路径适用同样规范。
- 原仓库必须是包内独立完整 Git 仓库，含真实 `.git` 目录。注册不支持 worktree 的 `.git` 指针、浅克隆、partial/promisor clone、对象 alternates、submodule 或链接 Git 管理目录。保留开发者现场，在新副本中准备合适仓库；不要擅自补拉远程或重写分支。
- manifest commit 必须等于实际 HEAD；工作树和索引须干净，无普通未跟踪文件、隐藏的 assume-unchanged/skip-worktree 状态。注册不会替作者提交未提交工作。运行输出放仓库外明确的运行目录。
- 全部已跟踪源码、`tool.json`、手册、具体指导文件、功能/测试入口、测试介绍、说明、resources 和整个测试总目录组成递归闭包。其他包外层引用也要通过这些声明纳入闭包；注册不会顺着 Markdown 文本任意抓取文件。
- 功能和测试 entrypoint 必须最终解析为文件，位于原仓库的已跟踪提交，或测试总目录内的包外层 wrapper。不能把任意包外层 programs 文件误当成已绑定源码。
- 交付 `SKILL.md` 须为 UTF-8、有合法 YAML name/description 及非空正文，最大256 KiB；短 name 使用小写字母数字和单连字符。它可引用包内文件，但要足以操作实际功能。manual 和 guidance 项为文件；额外前置 refs 也应逐文件列入相应 guidance，便于准确封存。不要把程序文件或整个软件目录列为指导。
- 资源目录可递归，最多100000文件。符号链接只允许相对、包内可解析目标；target 可含不越界的 `..`，链接链须无环。绝对目标、包外目标、链接仓库根或 `.git` 管理资源会拒绝。注册同时记录链接本身和实际目标闭包；推荐 wrapper 以避免平台链接权限差异。
- 所需资源须已实际随包取得；下载 URL、包外私有文件和 Git LFS 指针本身不能替代测试所需实际字节。大型模型/数据不必进 Git，可放包外层明确 resources 目录；取得条件未满足时记录 blocked。

AIMatterLab 包检查会验证真实文件、Git 和链接，并计算内容身份；不会安装软件、运行作者程序/测试、执行 Git hooks/filters、自动 fetch/pull 或修改作者历史。若文件变化导致检查不一致，保留现场并重做候选检查，不能报通过。

## 注册、快照和更新

AIMatterLab 提供 typed `tools.packages.inspect/register/update/relocate/list/read`；这些是受 sender 验证的桌面入口，不是让普通 MCP 改权限的接口。运行在 AIMatterLab 外时交付完整包及检查结果，由用户在 AIMatterLab 选择目录检查/注册；不需要把 AIMatterLab 源码复制给开发者。

| 操作 | 事实边界 |
| --- | --- |
| inspect | 只读定义与文件闭包，返回 `definition_checked`；不创建安装记录或写注册快照 |
| register | 首次注册准确包版本，保留独立、完整、内容固定的源码/材料快照；安装和测试仍 not_run |
| update | 明确 package_id、候选 package_root 和 expected_revision；核对当前 revision 后记录候选版本，保留已注册旧版本 |
| relocate | 相同包版本迁移目录，需 expected_revision；内容变化须走 update |
| list/read | 读取已登记元数据；日常读取不能为了重算哈希重新打开封存指导 |

`package_version` 为 SHA256 内容身份，覆盖准确 source commit、原始 tool.json 字节和文件/链接闭包；不是可自由填写的 semver。重定位不改变身份，但 manifest 排版、交付说明或 wrapper 字节变化也会改变身份。快照保留完整 Git 历史以固定版本，清除远程及宿主 Git 配置；不是作者后续 pull 的活动工作树。

在作者授权下，正常 `git pull` 可同步候选原仓库的代码及原位置测试。随后更新 tool.json commit，核对 wrapper、资源和交付指导，再作定义检查与受影响安装/功能测试，最后显式 update。AIMatterLab 不自动 pull，也不原地更新旧任务/环境依赖的快照。作者只需继续维护已有布局和必要最小测试；包外层材料由接入流程维护。

## 验证与生命周期

分别记录四层状态，不能互相替代：

1. `schema_checked`：纯声明检查通过。
2. `definition_checked`：真实 Git/文件闭包及快照注册检查通过，installation/tests 均 not_run。
3. 开发者接入：五项定义、实际安装和全部声明功能/流程测试在明确版本与环境范围内通过；保留逐项 failed/blocked/not_run 及原因。
4. 用户配置：用户真实资源上完成安装、对应真实测试及产物判据，由 worker 记录软件/环境/运行身份后激活自足执行 skill。

当前第4层自动能力 **仅支持固定串行 CPU `installation.check/worker` 工程 reference**：一个线程、一个进程、零 GPU；固定 `['{python}','{entrypoint}']`；无 inputs/parameters；一个 JSON 输出；测试 resources 为空；实际原始脚本字节须匹配随产品提供的 worker case。声明任意 `engine:'installation.check'`、复制 passed 字段、probe 可用或开发者测试成功均不能绕过这个限制。一般科学软件仍可交付、检查和注册，实际安装/执行适配的未实现部分应明确 blocked/not_run，不伪装配置通过。

配置后的执行 skill 应包含日常完整操作及最小结果判断，使用后端保存的自足快照。delivery/installation/configuration 的准确文件及 refs 保留但封存，不能因未选配置、激活失效或路由切换而重新读回。显式 configure/repair/update 人工操作可授予当前确切版本、资源 ID、owner/lease/revision 和期限的读取 scope；MCP/文档不能自建 grant。执行授权和项目权限另行保持。此门覆盖受控指导入口及 worker 文件路径入口，不声称防止任意终端命令读取全局文件系统。

## 可选CPU工程示例

需要一个可检查的完整交付包时，可在一个明确 **全新** 的目录生成固定 reference；不是处理开发者真实软件的必要步骤：

```text
node <SKILL_DIR>/scripts/create-cpu-reference.mjs --output <ABSOLUTE_NEW_PARENT>/cpu-worker-reference-package
node <SKILL_DIR>/scripts/check-manifest.mjs <ABSOLUTE_NEW_PARENT>/cpu-worker-reference-package/tool.json
```

生成器只使用随 skill 的 `assets/worker-smoke.py`，保留其固定原始内容，创建一个自有的全新 Git 仓库与真实提交，生成 tool.json、交付 skill、人类说明、安装交接和外层测试 wrapper。它不会执行程序、安装环境、访问网络、复用现有输出目录、提交到 AIMatterLab 仓库或伪造原作者历史。仅生成时安装/测试为 not_run。

人工检查后，可把整个包复制到另一父目录（保留 `cpu-worker-reference-package` 目录名），运行声明检查，再通过 AIMatterLab inspect 检查真实闭包；移动后仍应得到同一版本身份。若另行授权执行，包内测试说明给出 Python 命令、全新输出目录和实际 JSON/stdout 判据。工程结果只能证明短 CPU 子进程及产物链，不能证明通用安装、GPU/集群能力或任何科学结论。
