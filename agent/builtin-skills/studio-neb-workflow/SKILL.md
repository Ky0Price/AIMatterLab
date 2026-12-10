---
name: studio-neb-workflow
description: Prepare native GPUMD GPU-Sampling NEB from real endpoints and a compatible potential, or plan a path for a guidance-only route.
---

# NEB in AIMatterLab

Use the catalog to select the route. If it advertises an engine, use `describe_engine`. For a bound custom or resource tool use its activated execution skill. Inspect endpoints or the supplied path for atom correspondence, species order, cell/PBC and potential. Resolve ambiguous mapping before authoring.

Preserve the user's cell mode, pressure, interpolation and optimizer intent. Derive values from the actual path, evidence or explicit choices, and label demonstration settings. Read the offered [NEB parameter contract](references/neb.json) and [native input guide](references/native-input.md) for exact units, accepted controls and real driver syntax.

For a saved workflow, update the current inputs and publish their real paths with `present_task` on the same task. Draft-only ends at saved inputs. For a whole graph follow `workflow.roadmap`; it uses its own authorization and frozen execution snapshot. For a delegated independent job in ordinary chat, follow `cluster.lsf-slurm-deployment` and the returned preparation and validation receipts.

After execution check image ordering, finite geometry and energy, and the actual optimizer log. Distinguish reaching a step limit, meeting tolerance, and establishing a physical saddle or barrier. Preserve failed receipts and reconcile an unknown job by its original identity.
