# Roadmap shape and example

When the advertised schema supports `short_label`, give each resource, tool invocation and in-process component a concise display name. Keep the full descriptive name in `label` for hover and detail. Distinguish repeated steps or similarly named files in this graph.

In a long diagram, blue artifact checkpoints and row-entry references are views of the same resource ID. Read a checkpoint to see the producing and consuming ports. A repeated initial input is not a new file; an ordering-only prerequisite is not an artifact. A checkpoint in a draft is not evidence of execution or of a file on disk. Do not add steps or duplicate inputs just to wrap the drawing.

`schema_version` is 1. `resources` declares each stable ID, human label, optional format, and for a boundary its `basis` (`user` for supplied, confirmed or explicitly delegated intent, `inferred` for a proposal). Record observable product or input conditions in its optional `requirements` list, including requested fields, units, intervals or time range. Bind the corresponding settings in the actual engine control input before execution. A bound parameter value can still be missing. `inputs` and `outputs` are initial and requested resource ID lists. A step has an ID, tool/function identity, label and arrays of `{port,resource}` bindings. `depends_on` lists step IDs whose successful completion is required. `components` contains in-process elements with a unique `id`, registered `role` and optional labels. The interface places these elements in the drawing. Legacy definitions can keep `runtime.top`, `runtime.bottom` and `runtime_labels` until explicitly edited. Never put credentials, job state or private file contents into a label.

```json
{
  "schema_version": 1,
  "resources": [
    {"id":"system","label":"Initial atomic structure","short_label":"Structure","format":"extxyz","field":"structure_file","basis":"user"},
    {"id":"potential","label":"Neuroevolution potential file","short_label":"NEP","field":"potential_file","basis":"user"},
    {"id":"control","label":"MD control file","short_label":"MD controls","field":"control_file","basis":"inferred"},
    {"id":"frames","label":"Molecular dynamics trajectory frames","short_label":"Trajectory","format":"extxyz","basis":"inferred"},
    {"id":"thermo","label":"Thermodynamic series","short_label":"Thermo","requirements":["Temperature in K"],"checks":[{"requirement":"Temperature in K","fact":"fields","op":"contains","value":"temperature_K"}],"basis":"inferred"}
  ],
  "inputs":["system","potential","control"],
  "steps":[{"id":"md-1","tool":"gpumd.md","label":"Molecular dynamics sampling","short_label":"MD",
    "components":[{"id":"nep","role":"potential","label":"Single NEP potential"}],
    "inputs":[{"port":"structure","resource":"system"},{"port":"potential","resource":"potential"},{"port":"control","resource":"control"}],
    "outputs":[{"port":"trajectory","resource":"frames"},{"port":"thermodynamics","resource":"thermo"}]}],
  "outputs":["frames","thermo"]
}
```

The example uses one MD invocation. Replace its ports, input bindings and outputs with the selected mode's actual contract and recording settings. On a task with a shared `parameters.files` list, bind a resource with `"field":"files","file_name":"run.in"` to resolve one exact basename across edits and reordering. Ambiguous basenames remain unresolved. For a generated control file, author it from agreed settings and bind the saved file, or model a real upstream producer. If a later analysis consumes frames, bind its input to `frames`. Keep frames among final outputs only when the user wants them delivered.

## Optional semantic groups

Both `save_calculation_workflow` and `present_task` accept `roadmap.display_groups`. Each group has a local `id`, `label`, and `members` (real invocation IDs, not tool IDs; each at most once in that group). Their order is for display only. Use the optional `primary` list for a few quick summary entries:

- `{"kind":"note","label":...,"text":...}` is read-only context.
- `{"kind":"resource","label":...,"step_id":...,"resource_id":...}` is a read-only reference to an actual input or output of that member, not a filename match, writable path or observed artifact.
- `{"kind":"field","label":...,"step_id":...,"field":...}` references one explicitly declared field under that member's `parameter_field`, using the full dot path. Exact independent `number`, `integer`, `boolean`, `text`, `multiline` and `select` controls can use the existing form editor; use only the field's declared options. Shared controls, file bindings, unknown types and pinned `tool_group` parameters do not get form write shortcuts. The legacy Desktop draft receipt reports `editable:true` and `field_type` for resolved numeric and boolean fields; other form entries retain a read-only `source` there. One edit targets the existing field only.
- Where supported, `{"kind":"native","label":...,"step_id":...,"port":...,"row_id":...,"stage":...}` identifies one adapter row at its actual 1-based stage on a member's bound initial input port. The current graph native reader supports the `control` port of a recognized `gpumd.md` invocation, not arbitrary NEP, Python or third-party files. Use IDs from that adapter's observable input, not an invented row or a file path, basename, line number or edit key. Outputs, artifact checkpoints and file-producing edges are not native edit targets. The draft receipt exposes a read-only resource summary with `native_target` when the port resolves; it does not prove a value was read. Only a permitted read of the current task and original source can resolve or enable the row. Leave unread, unauthorized or conflicting values unconfirmed. An eligible edit saves a draft-owned copy and updates that invocation’s binding, preserving the rest of the line and the original input. If save is unconfirmed, read back the current draft and source instead of resending.

Group related invocations by purpose, even when non-adjacent, and use the group's second tier to inspect each invocation and its ports. An independent temperature sweep can group runs by starting condition, with each point's inputs and outputs still bound to its own ports. A shared basename does not establish identity. Show shared starting inputs as read-only references and an editable value only for its exact member and source. Batch edits require explicit member selection and apply only to eligible independent form fields.

Independent runs started from ice or liquid can explore superheating or supercooling; they do not establish a two-phase coexistence melting point. For a coexistence study, first prepare solid and liquid and assemble and equilibrate a cell containing a real solid–liquid interface. At the intended pressure, start independent runs at several temperatures from the verified coexistence configuration. Choose appropriate cell size, sampling duration and replicas. Bracket the transition using measured interface motion or phase fractions that distinguish solid growth from melting; report uncertainty and inconclusive points. This is method guidance, not a run result or a claim that a chosen engine implements every step. Model multi-stage preparation, interface equilibration, independent temperature runs, and downstream analysis as connected producer-to-consumer steps in roadmap.steps by passing intermediate resource IDs from upstream outputs ({port,resource}) into downstream inputs ({port,resource}), rather than declaring separate placeholder initial inputs with ordering-only depends_on alone (depends_on is only for ordering prerequisites that carry no artifact). Connect built-in downstream tools where applicable (for example trajectory.density consuming gpumd.md extxyz trajectory on port trajectory to produce density) or draft planning stages with explicit {port,resource} edges, while keeping unprovided initial inputs or unconfigured tools honestly unresolved.

A display group is not a registered `tool_group` version and does not grant preview, preparation, execution or file access. Omit `roadmap` for form-only edits; send `display_groups: []` in a replacement roadmap to clear the groups. Direct worker `present_task` saves optional groups under `roadmap`; a form-only receipt may omit the graph even though the groups are unchanged. Neither draft tool reads a native file or validates science.
