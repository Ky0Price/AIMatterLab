# Generic native MAGUS route

`magus.calculate` / `magus.search` accept `native_plugin`, `native_ml`, `model_device: cpu|cuda`, and `mode: scf|relax`. All 39 registry names and the `naive` / `share-trainset` connectors dispatch through this path. Bind `config.yaml`, `native-models.yaml` (`{}` without models), and `structures.traj` for calculate. Bind extra stage data through a project input manifest.

Models, executable training scripts and PAW data come from the resource's `magus_runtime` registration and adjacent `.models.json` catalog. Do not upload project pickle or code as model/data. Register `bwrap` and the required external programs. SSH recipes are `magus-native-calculate-cpu`, `magus-native-calculate-cuda`, `magus-native-search-cpu` and `magus-native-search-cuda`. The LJ setup exercises shared dispatch, not every plugin or GPU kernel. Use serial stages in one allocation, with no nested queue or MPI. When `native_ml` is enabled, `MainCalculator` provides the reference and `MLCalculator` selects the ML stage.

Dedicated fixed-model routes: ANI-1ccx uses `ani.yaml: {}` (SSH `calculate-ani`). The QUIP input template uses `quip.yaml` with SW `potential.xml` or GAP 2b `gap.xml`. CHGNet accepts `chgnet_device: cpu|cuda` and reports MPtrj moment magnitudes. For KIM calculate/search, match `kim_model` to `MainCalculator.model`; use `kim_variable_cell: true` for variable cell. GPU `mattersim-noselect` binds `inputFold/MS/mattersim_setting.yaml` and `inputFold/MS/msim_pot.pth`.

Collect the trajectory and frame index, `native-operation.json`, `native-log.txt` and `native-artifacts.zip`. The archive excludes resource artifacts and lists files over its collection budget. Code coverage is not scientific or production acceptance.
