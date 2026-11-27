---
name: studio-magus-cpu
description: Prepare and run MAGUS CPU generation, calculation, search and diagnostics on the selected local or tested scheduler environment.
---

# MAGUS in AIMatterLab

Use MAGUS for an explicit MAGUS request or a selected MAGUS function. The supported scientific methods are bulk generation and serial EMT/Lennard-Jones calculations and searches. Do not replace an ML, GPU or DFT request with a CPU approximation. No nested scheduling or restart is defined by this adapter.

**Local WSL.** Use `describe_engine`, `list_projects` and `list_environments` to identify the function and authorized target. `read_runtime_guide` with `engine: magus.doctor` returns the registration observation, not a functional test. Use actual project files in `prepare_run.spec.inputs` (staged filename → authorized source path). Use `gpu: 0` for CPU, the project's time limit, and one idempotency key per intentional attempt. Keep source and environment registration separate from project grants.

| Function | Staged files | Parameters and observed outputs |
| --- | --- | --- |
| `magus.generate` | `config.yaml`, optional `formula-pool.txt` or `seed.vasp` | `workers` 1 or 2. Omit `number` to get 10 random structures, or one seeded structure per `OffspringCreator.guestperiod.ratios` pair in order. An explicit seeded count must match the number of pairs. Read `gen.traj`. |
| `magus.calculate` | `config.yaml`, `structures.traj`, one template per calculator stage | `mode: scf` or `relax` (default). Read finite energies and forces in `out.traj`. |
| `magus.search` | `config.yaml`, stage templates, optional `formula-pool.txt` | `log.txt`, `results/genN.traj`, `results/selectionN.json` and `search-results.json`. Small host–guest searches also produce `host_guest_history.json`; report unpaired candidates as observed. |
| `magus.validate` | `config.yaml`; structures for `calculate`, stage files as applicable | `target: generate`, `calculate` or `search` (default); `report.json` is preflight, not a calculation. |
| `magus.doctor` | Empty mapping | Local CPU diagnostics use `scheduler: none`; read `report.json`. |
| `magus.explain-error` | `log.txt` | A nonempty `matched` report and native exit 1 are a diagnostic hit. An unmatched log is not a diagnosis. |

Each stage needs `calculator: emt` or `lj`, a unique simple `jobPrefix` and `mode: serial` in `MainCalculator`. Supply actual `inputFold/<jobPrefix>/emt.yaml` or `lj.yaml`. Ask for unresolved scientific choices. ASE trajectory positions are in angstroms, energy in eV and forces in eV/angstrom. For a seeded request use one unconstrained single-element bulk POSCAR. `HGDectector` takes integer 0 or 1; omitted with an explicit host–guest operator enables recognition.

**Choose execution according to delegation.** Prepare/validate a draft when the user asks for review; do not submit it until requested. For an explicitly delegated standalone calculation, use `submit_run` within the existing project authorization. Read `run_status`, `collect_artifacts` and `read_log`. Recover the original ID after interruption; never replay an unknown submission. For a reusable chain, bind `magus.generate.structures → magus.calculate.structures`, separate `config` inputs, and `template-<jobPrefix>-<emt|lj>` files. Use the produced artifact and its hash, not a guessed path.

**SSH resource.** Discover the specific environment's active `private.magus-…` using its resource tool library; never substitute the local WSL registration. Under custom tool configuration the resource CPU templates prefill the function, files and minimal test. The selected queue Python must already import the pinned editable MAGUS source. Test and activate on the chosen scheduler and obtain the project grant before using the private node in a confirmed graph. Read the allocated job receipt (`native_exit_code`, actual files and checks); a fixture, shell login or local run does not establish production readiness.
