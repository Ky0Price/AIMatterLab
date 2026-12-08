# 从 Git 源码日常启动

## 首次使用 Codex

在对话面板点击“连接 Codex”。首次使用者可直接继续，再到“账号与 API”选择 ChatGPT 浏览器登录或设备码登录。尚未安装 Codex CLI 时，先安装官方 CLI，或在“设置 → Agent → 服务商高级配置”指定已有的 Codex 可执行文件。[Codex 登录说明](https://learn.chatgpt.com/docs/auth)

已有 Codex 的用户可以选择首次导入的内容。

- **代理设置**默认勾选。来源是当前用户的 `CODEX_HOME`，未指定时使用用户目录下的 `.codex`。有 `.env` 时提取 HTTP、HTTPS、ALL、NO_PROXY 及 Node、Electron 的代理开关，并给本地回环地址补上直连规则。`config.toml` 里设置的 `features.respect_system_proxy` 也可沿用。
- **整份 .env** 仅在存在可导入的文件时提供。选择后按原样复制，文件中可能含有 API 密钥。已有的 AIMatterLab `.env` 会保留。
- **默认模型和推理强度**单独选择。只读取全局 `config.toml` 的 `model` 与 `model_reasoning_effort`。登录后核对当前账号列出的模型和档位。缺少对应项时，可在对话面板选择并确认。设置用于新对话，已有对话按自己的模型恢复。临时 CLI 参数、项目配置、个人会话和登录凭据各自独立。[Codex 配置优先级](https://learn.chatgpt.com/docs/config-file/config-basic)

可以取消全部勾选。一次选择保存在当前 AIMatterLab 的独立资料目录。若本机已有可读取的 ChatGPT 文件登录态，连接时可复用该订阅。若凭据仅存系统钥匙串且独立实例读不到，可在 AIMatterLab 登录同一账号。个人会话历史保留在原来的 Codex 目录。

## 启动桌面

需要 Windows、Git、Node.js 22.19+ 和 PATH 中的 pnpm 11。源码检出放在支持硬链接的文件系统（如 NTFS），用于并发启动时互斥。使用正常桌面终端，普通非管理员账户即可。

首次：

```powershell
git clone https://github.com/tensor4627/AIMatterLab.git
cd AIMatterLab
.\Launch-AIMatterLab.cmd
```

每次启动会把当前源码与 `package.json` 对应的本地发布标签比较。源码一致时正常启动。出现差异或无法读取发布基准时，输入 `y` 会重新构建并启动 `AIMatterLab [DEV]`，输入 `n` 或直接回车会退出。首次启动会安装锁定依赖，依赖或锁文件变化时会重新安装。准备状态保存在 `.studio/source-entry/`。首次安装依赖需要联网。

后续更新：先关闭这个桌面，在同一个目录执行 `git pull`，再双击 `Launch-AIMatterLab.cmd`。入口不自动拉取、不切分支。Git 有冲突时先处理自己的修改；不要用重置命令覆盖配置或工作。

默认始终复用这个仓库根目录的 `.config/`，包括设置、连接登记、凭据和 Agent 缓存。`git pull` 不会删除它。需要沿用安装器的 profile 或固定在仓库外的目录时：

```powershell
.\Launch-AIMatterLab.cmd --profile "D:\AIMatterLab-data"
```

`STUDIO_PROFILE_DIR` 环境变量也可指定，命令行 `--profile` 优先。以后继续使用同一个路径；入口不迁移或复制旧凭据。可创建带该命令的快捷方式。

安装版 EXE 每次启动核对发布签名和程序文件，校验失败时停止启动。安装版只提供正常模式，并在所选工作区根目录使用 `.config/`。ZIP 解压版在源码仓库内沿用仓库的 `.config/`，在仓库外使用可执行文件所在目录的 `.config/`。源码版和桌面版如需共用配置，可显式设置相同的 `STUDIO_PROFILE_DIR`。同一配置只允许一个实例运行。切换启动模式或重新构建前，请先退出桌面。

启动失败时窗口保留错误信息；可从终端再次执行同一命令查看。依赖或构建失败不会启动旧构建冒充新版，现有 profile 保留。科学工具环境及实际作业继续由现有登记与 worker 规则管理。

## 代理与 Electron 下载排查

启动时自动复用显式代理；没有显式代理时发现 Windows 已启用的系统 HTTP/mixed 代理，供依赖安装、Electron 下载、桌面及 Agent 子进程使用。本机 worker/MCP 回环直连，不改系统代理设置。按[代理与 Electron 下载说明](network-and-electron-install.md)在本机排查，保留原代理设置和配置；不要把复制 `.env` 当作连通成功。
