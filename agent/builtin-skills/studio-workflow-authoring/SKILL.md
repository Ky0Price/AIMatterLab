---
name: studio-workflow-authoring
description: Author real scientific inputs, reviewable values and pyGAS graphs in the current AIMatterLab workflow.
---

# Author scientific inputs in the current workflow

1. Start from the current task, saved assets and manual edits. Use the advertised `save_calculation_workflow` for the first draft; use `present_task` for changes to an existing task. In a standalone engine form, if the target API read needs a selected engine, save that route on the same task first. A graph instead binds tools, input files and parameters per invocation; do not add a single-job scaffold to it.
2. Match the objective to the current `describe_engine` contract and actual inputs. Preserve scientific choices. Derive topology, units, software fields and paths from verified evidence. Research uncertainties within the user's source limits. Leave unresolved settings editable and label pilot proposals.
3. Save and read back real files through the authorized source, then bind the returned paths. Use the current hash or graph/source receipt when editing; do not overwrite newer manual changes. Keep actual inputs and form controls synchronized.
4. Preserve provenance and gaps. Use only the selected engine’s declared numerical validation controls. A draft ends at saved reviewable materials; review, validation and execution are separate. For whole-graph execution or observation follow `workflow.roadmap`.

Read the offered [input files and target APIs](references/input-files.md), [parameter form and review](references/review-form.md) or [pyGAS graph guide](references/pygas-graphs.md) for the task at hand. Use the catalog to switch to roadmap planning or an explicitly delegated independent job.
