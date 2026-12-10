---
name: studio-workflow-roadmap
description: Plan a conversation-owned AIMatterLab calculation backwards from requested products and verify producer, input and artifact handoffs.
---

# Plan from deliverables

1. Write down the requested products and checkable quantities, units, cadence, time range and files. Keep the user's choices and mark inferred proposals.
2. Work backwards from each output to an actual producer, its port and required inputs. Use `describe_engine` or the selected tool or group definition. Match exact versions and functions to the verified target. Connect artifact handoffs explicitly. Put a force field or bias evaluated at every MD step in that invocation, and give independent builds, training or exports their own step and port.
3. Keep stable resource IDs for shared artifacts and distinct IDs for separate invocations. Bind initial inputs and settings per invocation; do not invent paths or a graph-wide single-job manifest. Leave unresolved inputs and producers visible. With no bound task, use `save_calculation_workflow` for the first draft; use `present_task` for changes to the existing draft. Follow the advertised schema and the [roadmap contract](references/roadmap-contract.md). If only a form is supported, retain it and describe the proposed graph in chat.

Match form modules to their invocation IDs. The exact registered tool/function version's applicable `display` takes precedence over task hints. Use first-party scientific display rules only for the matching adapter contract, never from a name match alone. Put the important controls first and details in the second tier. Optional `roadmap.display_groups` summarize a few real members and their own fields, ports or native rows. Keep every invocation and dependency. Unread or conflicting values remain unconfirmed; do not broaden file access to resolve them. Groups neither change frozen execution nor grant rights.

Draft-only ends at the saved plan. Only the default assistant may use the advertised `submit_calculation_workflow` when the human explicitly delegates it in the original live Send. Use the graph revision at Send, or this turn’s actual first graph save, on the original authorized managed SSH job service. Do not require an additional Agent review or button click for the same authorized submission. The user can instead choose **执行整张流程图 → 核对执行快照 → 确认并执行整张图**. For validation, observation and blocked or unknown receipts, see [execution review and receipts](references/execution-receipts.md).
