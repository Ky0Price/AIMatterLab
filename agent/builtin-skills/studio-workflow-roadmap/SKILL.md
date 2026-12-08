---
name: studio-workflow-roadmap
description: Plan a conversation-owned AIMatterLab calculation backwards from requested products and verify producer, input and artifact handoffs.
---

# Plan from deliverables

1. Write down the requested products and checkable quantities, units, cadence, time range and files. Keep the user's choices and mark inferred proposals.
2. Work backwards from each output to an actual producer, its port and required inputs. Use `describe_engine` or the selected tool or group definition. Match exact versions and functions to the verified target. Connect artifact handoffs explicitly. Put a force field or bias evaluated at every MD step in that invocation, and give independent builds, training or exports their own step and port.
3. Keep stable resource IDs for shared artifacts and distinct IDs for independent invocations. Bind supplied inputs to their existing form values. Leave unresolved inputs and producers visible. Use the [roadmap contract](references/roadmap-contract.md) and `present_task` schema to save changes on the same task. When a tool supports only a form, retain it and describe the proposed plan in chat.

Match editable modules to their invocation IDs. Use the selected version's tool/function recommendations or the engine's `parameter_display`: primary fields appear first, secondary fields in the nested menu, higher `priority` first within a tier. Display metadata changes neither required inputs nor execution rights.

Carry forward the current conversation’s approved inputs and verified resource. Before running, read the [execution review and receipts](references/execution-receipts.md) and match actual inputs to frozen ports and expected outputs.

For a supported graph use **执行整张流程图 → 核对执行快照 → 确认并执行整张图**. Draft-only ends at the saved plan. Reconcile an unknown job by its original identity before retrying.
