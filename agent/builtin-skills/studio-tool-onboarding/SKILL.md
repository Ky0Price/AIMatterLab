---
name: studio-tool-onboarding
description: Register a local scientific tool, inspect a source-local delivery, or connect a selected portable package version to a target setup.
---

# Register a scientific tool definition

Start with the real production program, pinned source and representative minimal case. Derive the interface, units, defaults, launcher and environment from the implementation. For each function, have the tool author identify the primary inputs and parameters (usually up to three per module) and the secondary ones. Record `display.advanced`, `display.priority` and the reason in the declaration. Presentation never supplies a missing value or grants access. Preserve upstream code and put new declarations or test wrappers in the authorized workspace. Track separate evidence for definition, installation, target test and activation.

Use the [local onboarding template](references/local-onboarding-template.md) for a user-scope definition. For a source-local delivery, check the committed declaration and file closure at its exact commit with `scripts/check-aimlab-tools.mjs` from an authorized checkout.

The [source-local guide](https://github.com/tensor4627/AIMatterLab/blob/main/docs/aimlab-tools-internal.md) and [developer package guide](https://github.com/tensor4627/AIMatterLab/blob/main/developer/README.md) links locate the files on the moving main branch. Read the guide at the revision that matches the user’s AIMatterLab. In **第三方工具包**, use **选择并检查工具包** and **登记此工具包**. Check the existing version or review an update under its original record. Keep its package identity, commit and manifest digest with the evidence.

## Hand a portable definition to an SSH resource

From **高级：手动附加本地技能**, select the registered delivery for the current message. Use the catalog's selected definition and its focused `selected.managed` reads for the exact function and case. Bind the provided package reference in `plan_resource_tool_setup`. When another turn needs that definition, obtain a new explicit selection.

Use `cluster.resource-tools` for the selected target. Use the setup schema and declaration to bind the pinned entrypoint, ports and scalar settings. Preserve declared defaults and supply required values in the test. Check each promised output with a real assertion. Use a separately reviewed draft for launchers or ports outside the portable bridge, and the supported setup path for a source-local declaration or older service.

In **配置资源工具**, review the target, source and test. Read the original setup and job receipts and verify the checked outputs. The package case describes requirements and the resource test establishes what ran on this target. Use the activated function and its execution skill for the exact tested version and target. For a saved graph, bind that function to its invocation and follow `workflow.roadmap`. For an expressly delegated independent job, stay in ordinary chat and follow `cluster.lsf-slurm-deployment`. For a managed `cluster-run`, use the advertised `private.*` engine and exact `spec.activation_id` when calling `prepare_compute_run`. Neither registration nor activation grants this conversation execution access or access to another conversation’s history. A legacy local registration is not a new SSH compute target.
