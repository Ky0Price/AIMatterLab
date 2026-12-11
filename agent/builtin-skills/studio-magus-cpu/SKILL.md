---
name: studio-magus-cpu
description: Edit native MAGUS inputs offline and run them on an explicitly selected, authorized SSH queue.
---

# MAGUS in AIMatterLab

Generic calculate/search: see [native route](references/native-route.md) for plugin parameters, model catalog and CPU/one-GPU SSH recipes. Code integrated; production validation pending.

`resume_run`: key, generation, hashes. No QE/trainer/hull restart.

Edit YAML in generate/calculate/search; run only on the selected SSH resource. Keep WSL bindings. Agent drafts: ask about missing science, return `yaml magus-draft:<token>`, do not run. CPU: `gpu:0`. PaMagus: `use_parallel:true`, `num_para_generator`, `num_para_calc` (1–2), `rand_ratio`; no ML/queue.

Forms accept `spacegroup: 1-230`, MLCalculator and multistage optimization. See the native route above.

| Function | Inputs and options | Check |
| --- | --- | --- |
| `magus.generate` | `config.yaml`, pool/seed; `workers` 1–2, `chunk_size`. `molMode:true`: `inputMols` = `blocks/*.xyz`; pool × formula = block counts. | `gen.traj`, geometry. SSH `generate-layer-pool`, `generate-molecular-pool` (2 XYZ). |
| `magus.calculate` | `config.yaml`, `structures.traj`, stages; `mode`, `pressure`. EMT/LJ SCF: `pressure_report:true`. `lammps`: `lmp`, metal `in.scf`; `potential.eam.alloy`. | `out.traj`: E,F; LAMMPS stress GPa, z-sorted. |
| `magus.search` | `config.yaml`, stages, optional `formula-pool.txt`. Ehull: template `binary_hull:true` or SSH `search-binary-emt`; EMT, `formulaType: var`. | `log.txt`, `results/genN.traj`, `results/selectionN.json`, `search-results.json`. Host–guest: check `host_guest_history.json` and unpaired frames. |
| `magus.validate` | `config.yaml`, `target: generate/calculate/search`; calculate: bind structures. | `report.json`: preflight. |
| `magus.doctor` | No inputs, `scheduler: none`. | `report.json`, environment observation. |
| `magus.test` | `totest`: suite/glob (`*`: all); BeautifulReport. | `selftest-results.json`: counts, cases, HTML hash. Empty/inconsistent fails. |
| `magus.update` | Offline candidate: `force`, `user`. | `update-candidate.json`: commit, CLI, imports; no switch. |
| `magus.explain-error` | `log.txt`. | `matched` + exit 1. |

Stages: distinct `jobPrefix`, `mode: serial`. `inputFold/<jobPrefix>/`: `emt.yaml`, `lj.yaml`; DFTB+ SCC: `dftb.yaml`, H/C ordered `A-B.skf`; `xtb.yaml`: nonperiodic, P=0; SSH `calculate-xtb`; `tblite.yaml`: SCF, fixed-cell relax/search; SSH `{calculate,search}-tblite`. `nep-noselect`: `nep.txt`; check hash, PyNEP, elements. `qe`/`espresso`: UPF v2, `pw.scf`/`pw.relax`; fixed cell, free ions. SSH `calculate-qe[-relax]`/`search-qe`: `pw`,`bwrap`. `qe-search.json`: parents, enthalpies, selections. Host–guest seed: unconstrained elemental POSCAR; `HGDectector`: 0/1.

`use_smfr:true`: bind `formula-pool.txt`, `spg_miner`/`frag_gen`, pymatgen. Compare pooled vs used fragments. SSH: `search-smfr[-nep]`. `use_ml:true`: separate MainCalculator/MLCalculator; fixed `nep-noselect` writes `results/mlrawN.traj` without training. GPU template: `{use_ml:true, train_nep:true}`, authorized GPU, registered `nep`, serial `MLCalculator: {calculator: nep}`, labeled `inputFold/<jobPrefix>/train.xyz`. QE: `DFTScf:true`, `pw.scf`, UPF. `DFTRelax:true` instead: add `pw.relax` for terminal labels. SSH: `search-qe[-relax]-train-nep`, one GPU, `pw`,`nep`,`bwrap`. `qe-training.json`: labels and models. Native test=train; NEP labels are not DFT. VASP needs its licensed binary, PAW library, `calculator: vasp`, `inputFold/<jobPrefix>/INCAR` and optional KPOINTS; preflight only.

**Structures:** `magus.mutate`: config, seed, `operators`, `number` → `offspring.traj`. `inputslab`: `Ref/inputslab.vasp`, 3–4 z `slices` → `Ref/layerslices.traj`; `mine-substrate`: last frame and layer groups. `getslab`: `input.yaml`, layers, `Ref/refslab.traj` → `slab.vasp` (geometry, not relaxation). `prepare`, `summary`, `checkpack` and `clean` report to `native-report.txt`. `summary`: `ternary_hull:true`, `var:true`, 3 elemental `boundary`, labeled trajectories with pure ends. Clean only run copies. `analyze`: `results/{good,rawN}.traj`, `generations`, `plot`, `excel`, `labels`; report H vs total E.

**Execution:** Review; `submit_run` if delegated. `run_status`, `collect_artifacts`, `read_log`: same ID; no replay. Graph: `magus.generate.structures → magus.calculate.structures`; separate configs, `template-<jobPrefix>-<emt|lj|tblite|xtb>` or `model-<jobPrefix>-nep`. Verify producer and digest.

**SSH:** Select an authorized project and queue; bind files, review, preflight, then submit. Restart from the original interrupted search. `generate-workers[-pool]` and `search-pa[-nep]` use one allocation. `search-queue[-ml-nep]` uses one CPU per child on the same queue; count pool chunks. NEP: `private.magus-{search,calculate}-nep`; ML: `private.magus-search-ml-nep`. `search[-queue]-train-nep`: one parent GPU, registered `nep`, reference model and labeled `train-ML-xyz`; collect `magus_training`, loss and data. Distinguish site results from setup tests and simulations.
