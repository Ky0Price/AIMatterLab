---
name: studio-tool-integration
description: Help developers deliver portable AIMatterLab tool packages or in-repository aimlab-tools declarations with real interfaces and bounded tests, including coupled MD runtimes.
---

# AIMatterLab 工具接入

本 skill 指导软件开发者整理可迁移的交付材料。解压后保留 `references/`、`scripts/` 和 `assets/` 即可独立使用。开发者生成的包根 `SKILL.md` 指导后续安装、操作和测试，应能按实际入口完成这些步骤。

AimLab 内部工具在自己的主工作分支维护 `aimlab-tools/`，改动范围限于该目录，由 AIMatterLab 检查候选提交。按[内部工具约定](references/aimlab-tools.md)使用随包 schema 和校验器，引擎身份及生产 token 以[引擎契约](references/engine-contracts.json)为准。第三方工具走下文的 `<id>-package` 流程。

## 确定功能范围

查阅目标仓库的开发约束、源码、安装说明和原测试，确认真实提交与本次接入范围。逐项对应功能、输入输出、依赖与设备、实际调用入口、原测试和交付测试。范围不明时与开发者确认，约定范围内缺失、失败或未验证的功能要说明原因。

## 交付第三方工具包

1. 在指定工作空间创建 `<id>-package`，包含 `tool.json`、原软件的独立完整 Git 仓库、包根交付 `SKILL.md`、人类手册和 `<id>-tests/`。保留源码布局和开发者工作树，在独立候选副本中准备需要交付的提交。新增说明和薄封装放在包内原仓库之外。
2. 按[交付指南](references/deliverables.md)补齐输入输出资源、执行环境、最小测试、人类手册和 Agent 接口、程序代码及获取方式这五项定义。交付 skill 给出真实 CLI、API 或 MCP 的调用方法、工作目录、产物和判据，用相对 Markdown 链接定位配套材料。设备、环境和输出目录由使用者选择，私有路径与连接信息留在现场配置。
3. 让输入、输出和参数描述与软件行为一致。为可选项写明省略后的实际行为和默认值来源，按重要性和调整频率声明 `display: {priority, advanced, reason}`：`advanced:false` 是一级，建议每个功能最多三个；`true` 是二级。同层内按 `priority` 从高到低，同值保持声明顺序。工作流只用准确注册版本为已绑定字段推荐呈现方式，不创建参数或改变执行。见[流程页中的展示绑定](references/registration.md#流程页中的展示绑定)。必须由用户作出的科学选择列为必填。按[测试包要求](references/deliverables.md#测试包要求)用薄入口调用原测试，明确运行位置、真实退出状态和产物检查。所需模型及数据随包取得，大文件可在包外层声明为 `resources`。
4. 按[随包 schema](references/tool-package.schema.json)编写 v1 `tool.json`，绑定包内 Git 的真实 `HEAD`，声明交付材料、真实调用和逐功能测试。用[注册与版本契约](references/registration.md)核对实际文件闭包、仓库状态及注册更新条件。

从本 skill 目录运行独立声明检查器（Node.js 22.13+）。

```text
node scripts/check-manifest.mjs "<包根>/tool.json"
```

`schema_checked` 表示声明检查通过。AIMatterLab 的包检查另核对实际 Git、文件和链接，给出 `definition_checked`。两个状态下的安装和测试均为 `not_run`。独立开发者可交付候选包和本地检查结果，由用户在 AIMatterLab 检查与登记。

需要完整例包时，可按[CPU 工程示例](references/registration.md#可选cpu工程示例)生成带 Git 提交的样例。需要交付已有 Snakefile 时，用 [Snakemake 示例生成器](scripts/create-snakemake-reference.mjs)查看如何为预览和执行分别声明端口、固定支持文件并核验输入摘要。

## 交付跨工具接口

涉及力场与 MD、增强采样与 MD 或其他跨工具接口时，读[联用交付指南](references/runtime-composition.md)。从实际实现区分顺序产物交接、同进程调用和运行时通信，核实支持的对端、版本、加载模式和依赖约束。用 `guidance.configuration` 交付接口说明，并以现有测试映射交付最小联合用例。

顺序交接在实际消费环境重载产物，on-the-fly 模式在同一任务中执行真实接口。按已测试组合报告结果。AIMatterLab 为用户所选完整工具组配置兼容环境，三方组需有独立于各配对的联合验收证据。遇到明确选择的后端不兼容时，报告受影响模式和原因，保留已选后端。

## 验证与交接

在授权范围内按交付 skill 安装，按声明方式逐项运行有界测试，核对流程从输入到最终产物的实际调用。将候选包放到另一位置，复核相对引用和测试入口。用原仓库之外的隔离目录保存运行产物，并核对原仓库状态。作业状态未知时先核对原任务。

按[结果记录要求](references/deliverables.md#安装与测试结果记录)报告真实版本、环境、命令、退出状态、产物检查和判定。资源缺少记 `blocked`，未执行记 `not_run`。五项定义齐备、实际安装及全部声明功能和流程通过后，才按已验证范围报告接入通过。短用例的结论限于相应环境和执行方式。

经开发者授权更新候选源码后，核对新提交、重定向和依赖。复查并重测受影响项，再显式登记更新。已有任务继续绑定原快照。

在用户实际资源上完成安装和测试后，由用户配置流程按真实 worker 结果激活自足的执行 skill。当前自动配置限于固定串行 CPU worker 工程示例，其他适配按实际实现及测试报告。配置、封存和修复的受控读取见[生命周期约定](references/registration.md#验证与生命周期)。
