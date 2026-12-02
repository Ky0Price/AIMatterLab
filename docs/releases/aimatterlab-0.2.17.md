# AIMatterLab 0.2.17

本版从已验收的 `34e8152` 升版。桌面握手、安装清单和构建输出目录使用 0.2.17。源码安装按本版在 GitHub `main` 的完整提交 ID 固定版本。

## 验证范围

| 本版检查 | 结果 | 范围 |
| --- | --- | --- |
| 版本一致性 | passed | 核对桌面协议版本、应用包、安装清单、两份安装指引和 `release/v0.2.17` 输出目录。 |
| 版本与打包相关测试 | passed | 产品标识、安装引用、打包工具和 Codex 协议握手共 64/64 项通过。 |
| 生产构建与 Windows x64 运行时 | passed | 完成类型检查、渲染器构建、CLI 安装存档生成及运行时准备。打包前校验通过，涵盖 Electron、原生终端依赖与固定版本的 DSH。 |
| 文档与内置指导 | passed | 检查 235 份文档的链接，以及 13 个内置技能与当前源码的对应关系。 |
| Linux 远端三路托管 SSH 终端（WSL 2 补验） | passed | Windows 原生 OpenSSH 与 WSL OpenSSH 同时连接两个本机 Linux 测试服务。两端各认证一次，三路独立终端均完成命令读写。 |
| 补充测试异常退出时回收多个终端 | failed | 首轮补充测试提前退出，在清理阶段观察到一次 Windows ConPTY 原生断言。 |
| 科学引擎、生产 SSH 和商业模型 | not_run | 本次变更仅涉及版本元数据和安装文档。 |

此前的前端与 Agent 交互全量回归在 0.2.16 完成。该轮原生 Electron 425/425、独立专项 19/19、普通 SSH 终端回退 6/6。WSL 1 上的 Linux 远端三路托管 PTY 当时为 `blocked`。逐项记录及后端样例范围见 [0.2.16 验收表](aimatterlab-0.2.16.md)。

### 2026-12-02 SSH 补验

在 `d1cef05` 上运行了[仓库的 SSH 回环测试](../../scripts/managed-ssh-loopback.mjs)。Windows 原生连接承载两路终端，WSL 连接承载一路。三个终端各自返回预期的命令结果，重复申请同一终端返回原会话。测试还核对了跨会话读取被拒、每条连接独立限制终端数量，以及关闭 Windows 连接后 WSL 终端仍可读写。Windows 连接的健康检查超时后，原终端恢复读写并保留先前设置的变量。

测试使用仅监听本机回环地址的两个临时 Linux OpenSSH 服务。原入口退出码为 0，标准错误为空。原始输出和执行回执保存在本地忽略目录 `.studio/validation/ssh-pty-v0217/`。

补充测试通过同一个桌面终端代理打开了 Windows 一路、WSL 两路。首轮测试脚本在 Shell 命令替换内部检查标准输出，此时输出已被重定向到管道。脚本误判并提前清理三个活动终端，期间出现 `conpty.node` 的 `remove_pty_baton` 断言。主审核实了窗口所属进程并将其结束。该异常清理路径保留为 `failed`，原生断言的具体原因尚未确认。

修正测试脚本后，在独立 Windows 桌面完成复验。三个远端 Shell 分别返回不同的 `/dev/pts` 设备和进程号，输入和输出均连接到终端。关闭一个 WSL 终端后，其余两路继续读写；随后关闭 Windows 连接，最后一路 WSL 仍使用原设备、原进程和原变量。两个 SSH 服务各认证一次，测试进程正常退出，退出码为 0。主审从 `isolated-recheck-01/broker.receipt.json` 的逐路命令输出核对了上述结果，并确认测试服务和临时密钥已清理。

### 基于 0.2.17 的本地修复（未发布）

终端代理将 `@lydell/node-pty` 从 `1.2.0-beta.10` 升至 `1.2.0-beta.14`。该版本包含 Microsoft 对多个 Windows 终端同时退出时共享句柄访问的修复。第一次试用新版本时，WSL 通道返回了 `spawn_failed`。新版在连接就绪后才提供进程号，桌面现先接收输出、预留会话名额，取得真实进程号后再向调用方返回会话。等待期间退出或取消会释放名额。[上游修复](https://github.com/microsoft/node-pty/pull/922)

| 修复后检查 | 结果 | 验收范围 |
| --- | --- | --- |
| 三路 SSH 活动时关闭代理 | passed | 用 Windows 一路、WSL 两路连接本机 Linux OpenSSH，三路分别实际读写。关闭代理后，按 PID 和启动时间确认三个远端 Shell 均已退出，此时两只 SSH 服务仍在运行。两个服务各认证一次。使用打包暂存区组件复验，测试进程自然退出 0，标准错误为空。 |
| 逐路关闭和连接复用 | passed | 先关闭一路 WSL 终端，再关闭 Windows 连接，剩余终端保持原进程、终端设备和变量。仓库回环入口另以 Windows 两路、WSL 一路执行 `--shared-shutdown`，确认同一管理器回收三个活动终端。 |
| 登录期间取消 SSH 连接 | passed | Windows 和 WSL 各验证两次取消：进程号尚为零时，以及 TCP 已连通、服务端尚未发出 SSH 横幅时。桌面等待 ConPTY 输出管道连通后关闭目标进程，无需等终端输出。四次均取得关闭回执，原进程退出。开发中首次尝试因提前关闭管道出现 `ENOENT`，保留于 `isolated-login-cancel-01/`。 |
| 普通本地终端 | passed | 真实 Electron 原生用例 1/1。对 Windows 和 WSL 的静默子进程，未输入命令即可关闭，并核实原进程退出。程序不存在时返回 `502 spawn_failed`，会话列表为空。 |
| Qwen 安装与启动 | passed | 用隔离目录从官方归档安装 Qwen CLI 0.24.7，核对两个 PTY 组件均为 beta.14，实际完成版本探测和 ACP 初始化。另以契约测试核对旧安装离线复用、混装拒绝。 |
| 工程回归与暂存校验 | passed | 17 个相关 Node 测试文件共 364 项，363 项常规检查通过，1 项需显式启用的原生用例在独立桌面通过。冻结锁文件安装、Windows x64 打包前校验均通过，暂存的 `conpty.node` 与实测文件 SHA-256 一致。 |
| 发布与生产环境 | not_run | 本轮验证对象为工作区源码及打包暂存区，生产集群、科学引擎和商业模型未参与。 |

本地证据根目录为 `.studio/validation/ssh-pty-v0217/`。`broker.receipt.json` 和 `parent-dialog.json` 记录最初的弹窗，`isolated-recheck-fixed-broker-01/` 记录更换依赖后首次启动失败，`isolated-recheck-staged-broker-02/` 保存最终暂存组件的关闭回执。普通本地终端回执位于 `.studio/validation/local-terminal-v0217/isolated-local-01/`。
