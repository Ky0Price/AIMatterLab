# Local and cluster job-service setup

Use this reference for explicit service setup or repair. A saved connection, authenticated SSH, the conversation's shell, worker health, project access and scientific readiness each have their own evidence. For a queue check on an already hosted resource, follow `compute.queue` and its read-only scheduler discovery instructions.

## Local WSL

Select the installed distribution and saved service root. Prefer an existing dedicated interpreter and discover bounded Conda/venv candidates before proposing installation. Use AIMatterLab's local connection entry and verify the returned service identity. A service interpreter is distinct from the Python registered for individual engines. A local connection grants no project paths, GPUs or execution limits.

## Worker 0.15.0 compatibility

0.3.5 将作业服务 0.15.0 存放在物理工作区内。共用该工作区的桌面请先升级到 0.3.5，再从原 SSH 连接核对该目录并按提示交接旧作业。桌面升级后，远端服务仍需单独接入。其他工作区可以继续使用自己的服务。

AIMatterLab 0.3.5 stores worker 0.15.0 in the physical workspace. Update desktops sharing that workspace to 0.3.5 before opening its original SSH connection and reviewing the handoff there. The desktop update leaves remote service activation as a separate step. Other workspaces keep their own services.

## Worker 0.14.1 compatibility

0.3.4 包含作业服务 0.14.1。更新桌面后，在原 SSH 连接上核对原工作区并升级作业服务，远端才会使用新的退役清理逻辑。共用该工作区的 0.3.1 桌面请先升级。已退役来源的作业记录、输入和结果继续按原服务与作业标识读取。仍在运行或归属待核对的服务请先在原工作区核实。

AIMatterLab 0.3.4 bundles worker 0.14.1. After updating the desktop, verify the original workspace on its SSH connection and upgrade the job service there to enable retirement cleanup. Update any 0.3.1 desktops that share the workspace first. Historical inputs and results remain accessible by original service and job ID. Review active services and unresolved ownership on their original workspace.

## Worker 0.14.0 compatibility

多台桌面共用工作区时，请先把需要访问它的 0.3.1 桌面升级到 0.3.2 或以上，再连接集群、核对原工作区并升级作业服务。0.3.2 可以接入原作业服务 0.13.0。远端升级到 0.14.0 后，0.3.1 桌面将无法通过该服务查询或管理作业。如果多个旧服务的写权尚未核实，工作区会保留在待迁移状态。

If several desktops share a workspace, update each 0.3.1 desktop that needs access to 0.3.2 or later before connecting to the cluster and upgrading the job service. AIMatterLab 0.3.2 can still connect to the original 0.13.0 service. Once the service is upgraded to 0.14.0, a 0.3.1 desktop cannot query or manage its jobs. A workspace remains pending migration when write access by several old services cannot be verified.

## Authenticated and hosted SSH resources

At first handoff, review the account, resolved workspace and discovered service with the user. Reuse the service registered under the resolved workspace. A new workspace can create its own service after confirmation even when the same account has services in other directories. Reconnecting through another path to the same directory reuses its service. If the workspace belongs to another login node, use the original connection. If one or more legacy services claim the selected workspace, review the listed original roots and affected jobs on the authenticated connection. The user can choose **接管并退役旧服务** when ownership and retirement can be verified. A yellow or red warning requires another explicit confirmation. Shared or unverified sources remain pending. Identify a migrated job by its original service and job ID together. Use the reported step when repairing the environment. On ordinary reconnect, read the measured remote and bundled versions before proposing an update. See `cluster.workspace-setup` for the chat's compute directory and `cluster.resource-tools` when the user wants a scientific program installed or adopted.

For a later update, review the original service's inventory on the same workspace. The affected work includes jobs still tracked from earlier handoffs. If the inventory changes or cannot be verified, reread it on the original service before confirming the change.

1. Use `list_compute_resources` and `acquire_compute_resource` with one selector for the desired resource. Choose `access: "service"` to examine the available registered service or its read-only queue probe. Choose `access: "command"` for a short inspection or `access: "terminal"` when an interactive shell is needed. AIMatterLab lists hosted SSH resources after verified login. A free slot or service lease does not establish a shell. Follow an offered same-resource service retry after a terminal failure when it can fulfill the request. On Windows OpenSSH, the user finishes any login-node selection privately before clicking **登录完成，交由 AIMatterLab 管理**. Preserve the user's SSH client, username and key namespace.
2. Use an acquired command or terminal capability to inspect the chosen interpreter and activation recipe within the requested scope. Prefer a saved interpreter, existing Conda/venv or site module. Check its actual Python version and `sqlite3` import against the shipped worker, separately from scientific engine dependencies. A missing executable on PATH, activation failure, unsupported version and unanswered probe have different remedies. Consult the minimum version of the bundled worker and loader. Keep checks targeted to the intended environment.
3. Propose the observed interpreter and any needed activation command. On the saved SSH profile, **编辑连接** → **高级：Python 环境** exposes the worker's Python and activation fields. Saving the connection creates a new configuration version. Preserve scientific registrations and engine branches. Keep executable recipes and connection information private.
4. Starting, installing or upgrading a worker requires scope covering that operation. Use `inspect_compute_service` on the acquired resource to check the selected `project_id`. Its `environment_ids` and `cluster_ids` list the grants matched for that project. For `project_access: unobserved`, report the available reason, query step and HTTP status. Preserve project and target checks for submissions. An independent command or terminal lease can still support a requested queue or environment check.
5. For setup or recovery, use the original saved connection and service attempt. Read health and inventory before deciding to repair. When the SSH terminal view is reopened, resume the same live terminal or pending authentication. If the original hosted connection is confirmed lost, the user can sign in again from its saved profile. The desktop verifies the remote identity, confirmed workspace and current authorization before restoring the original conversation leases. An unavailable service read preserves the previous observation. Use **重读服务状态** when offered to check it again. Use **准备作业服务** when a verified hosted connection lacks a prepared service, or **用于当前流程** to attach an existing ready service for the current workflow. A rejected attach leaves the original selection active. Verify the new receipt before reporting a switch. A compatible version warning is diagnostic. Reconcile unknown start, submit and cancel requests on the original attempt.

If the original service cannot be uniquely identified (`ssh_service_discovery_unconfirmed`), keep the verified SSH login. In **计算资源** on the selected connection, or in that connection's **作业服务设置**, choose **核对原工作区与作业服务** when available. Review the remote account and the absolute **远端总工作区** with **核对目录**. The preview reads the service state. If several candidates remain, confirm the original directory and service in the original terminal before proceeding. A workspace confirmation leaves service state unchanged. Return to the original connection and use **准备作业服务** or **首次设置并登记服务** when offered and authorized. For a build difference, review the original service before an explicit update. An independent service update that cannot verify its target leaves the existing channel and grants available.

If the authenticated SSH connection reports `ssh_service_registration_identity_changed`, choose **核对原工作区与作业服务** on its error card. Check the account, workspace path, service directory and online or offline status against the original registration. Opening or cancelling this review preserves the current selection. When the desktop verifies the original service and offers **确认更换工作区**, the user can confirm to restore that workspace selection. An offline service still needs a separate check. Back on the same hosted connection, **重试作业服务** requests a new service check. After the service is ready, use **同步记录** in **运行记录** to read its jobs.

When workspace review or independent service maintenance shows an error reference, keep the error text and use `lookup_user_interface_guide` with the displayed `version@operation` reference. Use the result that matches the user's entry point, such as **计算资源**, the original terminal, or **作业服务设置**. Ordinary chat can look up that path before the job service is connected.

## Manual visible-terminal handoff

Use this path only for a user-selected visible shared terminal. Its ownership control can show **登录完成，交给 Agent** or **交给 Agent**. **我来操作** returns that terminal to the user. Use `list_shared_terminals`, `read_shared_terminal` and `write_shared_terminal` within the grant. On a legacy service-bound terminal, the control transfers that service's use and the terminal is read-only. `inspect_compute_resource` applies only when the selected service advertises it. The actual shell and service grants have independent receipts. For a failed hosted channel, use the original resource's lease flow above.

Service maintenance uses the intended private service channel. Some legacy transports serialize an exchange on the shared shell. Respect its occupied foreground and protocol restoration checks. A timed-out or unknown exchange retains its original fence. Stopping the service channel, ending a shell and ending the entire SSH connection have distinct effects. Preserve existing registration and submitted jobs during recovery. A fresh login may reuse the existing registration after authentication succeeds.

## Record readiness

Record interpreter identity, activation, service handshake, project access, tool inventory, scheduler observation and scientific validation at their actual scope. A login or usable terminal establishes transport. Scheduler output establishes only the queries it answered. An authorized target and a real scientific receipt establish the dependent operation's evidence. Keep actual recipes and raw receipts in private local storage.
