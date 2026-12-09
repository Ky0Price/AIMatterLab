# AIMatterLab 0.3.9 开发与验证记录

2026-12-09，基于分支 `fix-checkpoints-update-notices`（紧接 `v0.3.8` / `main` `d77152a9`）修复 Windows 同目录安装包升级与发布验收 UI 脚本问题，重新生成界面状态机/操作指引与签名 Windows x64 安装包，并完成源码与隔离发布前核验。用户可见改动见[更新日志](../../CHANGELOG.md)。

## 0.3.9 修复范围

- **同目录 NSIS 升级兼容（`build/workspace-files.ps1`、`build/workspace-installer.nsh`）**：
  - 将 `resources\app-integrity.json` 加入 `build/workspace-files.ps1` 的 `$exact` 允许清单（与 `desktop/platform/app-payload.mjs` 保持一致）。
  - 新增 `PrepareUpgrade` 模式并在安装器 `customCheckAppRunning` 确认 `AIMatterLab.exe` 未运行后、调用旧版卸载器前执行：严格按 `Read-HotProgramFiles` 校验既有 `resources\studio-updater\app-files.txt`（拒绝软链接、越界目录或未授权路径），仅剥离 `F|resources\app-integrity.json`，使已发布的 `0.3.7` / `0.3.8` 卸载器（其内置 `Test-AppPath` 未包含该路径）能够正常执行并卸载旧版，同时新版 `Remove` 仍在删除阶段保留对 `resources\app-integrity.json` 的清理。
- **隔离 Windows UI 验收修复（`scripts/verify-published-windows-workspace-ui.ps1`、`scripts/verify-published-windows-workspace.mjs`）**：
  - `Get-ExecutableHash` 改用 .NET `[Security.Cryptography.SHA256]::Create()` 直接读取哈希，去除对 PowerShell `Get-FileHash` 模块自动加载的依赖。
  - 由 `verify-published-windows-workspace.mjs` 调用 PowerShell 5.1 时剥离父 `pwsh` 继承的 `PSModulePath`；延续 `d77152a9` 对 `release-assets.githubusercontent.com/github-production-release-asset/` 重定向和 8.3 短路径临时目录的修复。
- **元数据与随包指引对齐**：同步更新 `package.json`、`installation/manifest.json`、安装说明及默认发布工作流目标版本至 `0.3.9` / `v0.3.9`，并重新生成 `0.3.9` 前端状态机与 `user-interface-guide.json`。

## 回归与验证范围

遵循按改动层回归原则：所有核心产品代码（`agent/`、`backend/`、`contracts/`、`frontend/`、`desktop/` 运行时）与 `0.3.8`（`7aea258c`）相比仅修改 `package.json` 版本号、安装脚本与 CI 验收脚本。未改动科学引擎、工作流或 Codex 传输代码；对应全量 Node (`6,610` 通过 / `0` 失败)、WSL Worker (`1,258` 项 OK / `4` 跳过)、真实 Codex blank-to-submit (`lead-product-ordinary-Qn3NBo`) 与冰水两相法实机双窗口 (`run-T9N6NE` + `inspect-Rsg57N`) 证据继续归属于其原始 `0.3.8` 基线（详见[0.3.8 开发与验证记录](aimatterlab-0.3.8.md)），不改写为 `0.3.9` 重跑。

本版在最后一次代码改动后直接运行受影响的全部门检与安装包升级验收套件：

| 层与入口 | 状态 | 观察与限制 |
| --- | --- | --- |
| 安装器、热更新与发布守卫测试 | `passed`（`173` 通过、`0` 失败、`1` 跳过） | 直接运行 `workspace-installer.test.mjs`、`published-windows-workspace.test.mjs`、`layered-update.test.mjs`、`workspace-updater.test.mjs`、`nsis-update-impact-handoff.test.mjs`、`repository-policy.test.mjs`、`doc-links.test.mjs`、`user-interface-guide.test.mjs` 与 6 项随包技能/合约测试：共 174 项（173 通过、1 项条件跳过 `AIMLAB_TEST_MAKENSIS` 原生弹窗编译）。新增用例覆盖 `app-integrity.json` 在 `Install`、`PrepareUpgrade` 与 `Remove` 全链路保留个人数据。 |
| 随包指导、FSM 与源码静态门检 | `passed` | `fsm/build-canvas.mjs --portable --check` 通过（修订 `0.3.9+763cbe57ffc0`，221 节点、535 变体、2,066 边、146 诊断操作）；`sync-tool-contracts.mjs --check`、`package-developer-kit.py --check`（17 文件）、`check-doc-links.mjs`（316 文件）、`check-frontend-style.mjs`、`check-skill-contracts.mjs` 与 `check-bundled-guidance.mjs --source`（13 项技能、59 份文档、42 条读取路由 / 9 混合、`skillInventorySha256: 97bfe24b40b03fece35ee681fd29bfce54510988e20a347d50925d4eb816ffe4`）均退出 0。 |
| 正式 Windows x64 成品与发布后隔离验收 | `pending` | （于打包、推送 `v0.3.9` 并完成 `check-source.yml` 与 `verify-windows-release.yml` `0.3.7 -> 0.3.9` 后如实补记。） |
| 真实 SSH、外部调度与科学计算 | `not_run` | 本次仅修复 Windows 安装/升级与 CI 验收路径，不运行真实 SSH 或科学作业。 |
