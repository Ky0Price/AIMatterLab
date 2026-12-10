---
name: studio-md-workflow
description: Prepare and review PyDyn or GPUMD molecular dynamics with compatible structures and potentials, including enhanced sampling with pyGAS.
---

# Molecular dynamics in AIMatterLab

Choose the function from the scientific skill catalog and read its engine contract with `describe_engine`. Confirm the user's selected version and target. For a configured hosted tool use the activated function and its resource receipt. Repair verified differences only within the delegation.

Inspect the actual structure and potential. Preserve species order, cell, PBC, temperature and units. Match the model type and atomic-number convention to the consumer. Derive CVs and groups from the actual topology and intended observable. Ask only about unresolved scientific intent and label proposed pilot settings.

For a saved workflow use its current input files and hashes. Publish actual saved paths and values on the same task after readback. For GPUMD and PyDyn choose the appropriate [GPUMD input and restart guide](references/gpumd.json) or [PyDyn guide](references/pydyn.json). For unbiased fixed-cell NVE report bounded K + U variation separately from secular drift (eV/atom/ps). At dt/2 double steps and diagnostic strides to compare the same initial state, duration and cadence.

Use shared pyGAS guidance when available. Reload the serialized bias on the actual target and check its structure and CV contract. An explicit `.pt2` selects AOTI. Incompatible loads fail without fallback. Keep the artifact hash and load error, check the actual engine and toolchain, and revalidate any compatible export on that target.

For a verified first-party MD view, keep each stage's ensemble, target temperature and applicable pressure (`stat`); use the bound potential, time step with units, integration steps and actual trajectory stride (`simul`); show modules from actual directives or bindings (`module`). Distinguish thermostat targets, velocity initialization and measured temperatures, and preserve pressure components. A thermo or restart interval is not a trajectory stride. Leave unread or conflicting values unconfirmed; do not run a Python driver just to populate the form.

For native sampling read the advertised [input contract](references/gpumd-native-input.json), [output companion](references/gpumd-native-output.json) or [fixed NEP and pyGAS handoff](references/gpumd-pygas-recipe.md) as needed. Match the source revision and honor existing structure velocities. Source-supported planned seed syntax is authoring evidence. Leave that choice pending only if the user requests a successful target test first.

Save mechanically authorable native files and their hashes even when some runtime evidence remains open. A draft ends at saved inputs and readback. Within an execution delegation, check the actual parameter and prepared revisions, monitor the original run identity, and inspect exits, finite thermo/trajectory data and any requested checkpoint. Report scientific evidence at the scope the run can establish.
