---
name: studio-install-readiness
description: Install AIMatterLab or audit an existing installation, preserve registered resources, and verify provider and environment readiness with real evidence.
---

# AIMatterLab installation and readiness

Use the software catalog for a named scientific package. For the AIMatterLab application, distinguish a packaged desktop setup from a source installation or existing-machine audit.

For the desktop, start from the setup guide, **计算资源** or **账号与 API** as relevant. A walkthrough prepares an editable draft. To report a check as run, use the installed fixtures and inspect the actual receipt. The user may defer setup. For source installation, use the checkout's `INSTALL_AGENT.md` and its versioned installer. For a reuse audit or generated-launcher check read [installation and audit evidence](references/installation-audit.md).

Discover the desktop's selected SSH resource read-only. Check the Windows OpenSSH client or the configured WSL/Linux OpenSSH client according to the saved profile; the latter is a client for the remote host, not a desktop WSL compute target. Audit a local Linux runtime only when reviewing a source/CLI installation or a historical registration, not as a replacement compute target. Keep versions, paths and private registrations in the private receipts. For an upgrade recover the original SSH profile and verify its live login state. Keep jobs bound to their existing run records.

Use the account flow offered by the chosen provider and verify model access with an actual reply. Record account metadata separately. The user authenticates in their isolated AIMatterLab profile and keeps credential material out of chat. For optional CLI setup, Codex first connection or network/download diagnosis read [provider and network setup](references/provider-network.md).
