# 手动验收已发布的 Windows 工作区

仅在 `tensor4627/AIMatterLab` 的默认分支已合入 [验收工作流](../.github/workflows/verify-windows-release.yml)、且正式 Release 已公开后运行。**不要在维护者电脑、自托管 runner 或已有 AIMatterLab 的环境执行验收脚本。**

1. 打开官方仓库 **Actions → Verify published Windows release → Run workflow**，选择 `main`，填 `from_version=0.3.7`、`to_version=0.3.8`（不带 `v`），再手动确认。也可由获准的维护者在已登录的 GitHub CLI 操作：

   ```powershell
   gh workflow run verify-windows-release.yml --repo tensor4627/AIMatterLab --ref main -f from_version=0.3.7 -f to_version=0.3.8
   ```

   工作流本身无发布权限，不使用私有 Release token。目标 tag 的公开 `latest.yml` 必须与官方最新入口一致；两个 tag 均需提供同一构建的签名清单、setup、blockmap、ZIP、`SHA256SUMS.txt`，以及清单中登记的应用载荷。附件缺失、签名或摘要不符、发现现有产品登记/安装时拒绝。将附件回执中的 SHA-256 与签发构建保存的原始 `SHA256SUMS.txt` 独立比对；不要以 `continue-on-error` 跳过。
2. 分别保留 `fresh`、`upgrade`、`in-app` 三台独立 `windows-2025` VM 的任务链接和各自的 `windows-release-*` 附件。`fresh` 与 `upgrade` 仍只运行签名 NSIS 全新安装和原目录升级；不启动桌面，应用内路径一直为 `not_run`。这两份 `summary.json` 保留 HTTP 全量下载和目标 `206`、固定 Authenticode 签发者及 Windows 原始信任状态、NSIS 原始退出码、ASAR 版本、登记、缓存和保留数据。`*-program.files` 与 `*-installed-files.json` 保留完整程序树和逐文件 SHA-256；`SHA256SUMS.txt` 是公开摘要清单而非签名，程序字节另由项目签名清单核对。`UnknownError` 或 `NotTrusted` 不等于系统信任。原升级的 SQLite 见证仍只是隔离合成记录。退出丢失或超时记 `unknown`，不重投。
3. `in-app` 仅用已发布的 **0.3.7** 作旧端。它只运行一次旧版 NSIS 以建立并校验隔离基线；新版必须由普通桌面按钮交给产品自己的更新器。Windows 自带 UI Automation 只在本会话活动、未锁的桌面上操作经核对的窗口：执行文件是项目签名程序清单中的精确字节，路径完全相同，顶层 HWND、PID 和会话匹配。普通启动不带调试或验收参数、不改产品 updater，不配置账号或连接、凭据、真实计划或作业。跳过引导后，只用**标题栏版本按钮**打开「软件更新」，不使用可能直接更新的侧栏图标；仅在仍空闲时可检查一次。核对面板当前/目标版本、GitHub、包方式和完整适用影响后，至多调用一次面板「下载并重启安装」。任何不匹配、归属不明或没有真实 UIA 的情况都不确认；原产品影响提示照常。正常 updater 的镜像回退未经修改；只认可面板实显 GitHub 的证据。特别是 [旧版不理解版本化影响时的独立 NSIS 审阅](../docs/development/windows-update-release.md#需要用户核对的破坏性影响)只提供**手动**入口，不点击其按钮或伪造原自动交接。
4. `in-app` 的 `applicationUpdate` 分别记录提供及**下载中实际观察**的方式（应用包／差分／完整安装器）、界面可见源和大小、旧 PID 退出、新 PID 在旧进程退出后从同一程序路径自动出现，以及新版可见版本。NSIS 路线另把实际下载文件标识与最终提升的缓存相联系，再核对签名包字节；应用层路线读回目标应用字节和保留的全部原签名运行时，不要求其安装器登记或壳版本等于应用版本。两条路线均要解码 ASAR、逐项比对完整程序文件及目录、验证固定签名清单，并读回原 marker、合成文件和单独克隆的 SQLite 见证（不向真实应用目录数据库注入记录）。证据只上传验证清单与摘要目录，不上传二进制、UI 树、日志、工作区或用户目录；故障回滚、长路径与模型、SSH、调度、科学执行不在验收范围内。

## UI 受阻时的人工补验

GitHub 托管 runner 不保证提供交互桌面或可读的 UIA；实际不可用、旧端/窗口/文本不符等确认前情形记 `blocked`（尚未进入 UI 阶段为 `not_run`）；确认后缺少退出、自动重启或下载方式凭据为 `unknown`，不重投、不手动启动新版补齐。三项各自保存，任一失败或受阻不能给另外两项改名，也不能把下载、解包、待安装或纯 UI 回执当成安装结果。

需人工补验时，另用交互式一次性 Windows VM，不使用上述 runner 的登记或共享工作站。按[发布规范](../docs/development/windows-update-release.md#发布后验收)独立核验官方签名与下载，装旧版到该 VM 的临时工作区，自建无敏见证并保存摘要。正常启动，跳过账号/计算引导，打开标题栏「软件更新」，核对 GitHub、版本、实际下载方式和适用影响，再明确批准一次。独立记录旧进程退出、同一路径新进程是否自动启动、显示/ASAR/完整程序版本和见证读回。若只允许手动安装，或自动交接结果未知，按实际情况记录，不能用手动安装结果代替原应用内路径。
