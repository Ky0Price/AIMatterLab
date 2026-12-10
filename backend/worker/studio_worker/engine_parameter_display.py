# Generated from contracts/tools/engine-parameter-display.json by sync-tool-contracts.mjs.
import json

PARAMETER_DISPLAY = json.loads(r'''{
  "schema_version": 1,
  "scope": "Display only. Use exact saved field paths or exact declared aliases. Higher priority appears first; advanced selects the secondary tier. Do not manufacture a field, value, requirement, alias or execution default.",
  "engines": {
    "trajectory.density": {
      "files": {"priority": 100, "advanced": false},
      "engine": {"priority": 20, "advanced": true}
    },
    "gpumd.neb": {
      "neb.initial_file": {"priority": 100, "advanced": false},
      "neb.final_file": {"priority": 95, "advanced": false},
      "neb.structure_files": {"priority": 94, "advanced": false},
      "neb.force_tolerance": {"priority": 90, "advanced": false},
      "files": {"priority": 80, "advanced": false},
      "neb.max_steps": {"priority": 90, "advanced": true},
      "neb.optimizer": {"priority": 80, "advanced": true},
      "neb.climb": {"priority": 70, "advanced": true},
      "neb.cell_mode": {"priority": 60, "advanced": true},
      "engine": {"priority": 20, "advanced": true}
    },
    "gpumd.md": {
      "structure_file": {"priority": 10, "advanced": true},
      "potential_file": {"priority": 94, "advanced": false},
      "temperature_K": {"priority": 98, "advanced": false},
      "temperature": {"priority": 98, "advanced": false},
      "dynamics.temperature_K": {"priority": 98, "advanced": false},
      "md.temperature_K": {"priority": 98, "advanced": false},
      "pressure_GPa": {"priority": 96, "advanced": false},
      "files": {"priority": 10, "advanced": true},
      "ensemble": {"priority": 100, "advanced": false},
      "time_step_fs": {"priority": 92, "advanced": false},
      "steps": {"priority": 90, "advanced": false},
      "control_file": {"priority": 50, "advanced": true},
      "engine": {"priority": 20, "advanced": true}
    },
    "pydyn.md": {
      "structure_file": {"priority": 10, "advanced": true},
      "potential_file": {"priority": 94, "advanced": false},
      "temperature_K": {"priority": 98, "advanced": false},
      "dynamics.temperature_K": {"priority": 98, "advanced": false},
      "pressure_GPa": {"priority": 96, "advanced": false},
      "files": {"priority": 85, "advanced": true},
      "ensemble": {"priority": 100, "advanced": false},
      "time_step_fs": {"priority": 92, "advanced": false},
      "dt": {"priority": 92, "advanced": false},
      "steps": {"priority": 90, "advanced": false},
      "engine": {"priority": 20, "advanced": true}
    },
    "nep.train": {
      "type": {"priority": 100, "advanced": false},
      "cutoff": {"priority": 98, "advanced": false},
      "basis_size": {"priority": 96, "advanced": false},
      "neuron": {"priority": 94, "advanced": false},
      "training.train_file": {"priority": 92, "advanced": false},
      "lambda_e": {"priority": 90, "advanced": false},
      "lambda_f": {"priority": 90, "advanced": false},
      "lambda_v": {"priority": 90, "advanced": false},
      "batch": {"priority": 88, "advanced": false},
      "generation": {"priority": 86, "advanced": false},
      "training.test_file": {"priority": 20, "advanced": true},
      "training.config": {"priority": 10, "advanced": true},
      "files": {"priority": 10, "advanced": true},
      "engine": {"priority": 20, "advanced": true}
    },
    "nep.eval": {
      "model_file": {"priority": 100, "advanced": false},
      "dataset_file": {"priority": 95, "advanced": false},
      "files": {"priority": 88, "advanced": false},
      "engine": {"priority": 20, "advanced": true}
    },
    "nep.analyze": {
      "files": {"priority": 100, "advanced": false},
      "engine": {"priority": 20, "advanced": true}
    },
    "hotpp.train": {
      "training.config": {"priority": 100, "advanced": false},
      "training.train_file": {"priority": 96, "advanced": false},
      "training.epochs": {"priority": 92, "advanced": false},
      "files": {"priority": 88, "advanced": false},
      "checkpoint": {"priority": 80, "advanced": true},
      "training.batch_size": {"priority": 75, "advanced": true},
      "engine": {"priority": 20, "advanced": true}
    },
    "hotpp.eval": {
      "model_file": {"priority": 100, "advanced": false},
      "dataset_file": {"priority": 96, "advanced": false},
      "files": {"priority": 85, "advanced": false},
      "engine": {"priority": 20, "advanced": true}
    },
    "hotpp.export": {
      "model_file": {"priority": 100, "advanced": false},
      "symbols": {"priority": 96, "advanced": false},
      "files": {"priority": 85, "advanced": false},
      "engine": {"priority": 20, "advanced": true}
    },
    "pygas.reweight": {
      "bias_file": {"priority": 100, "advanced": false},
      "files": {"priority": 95, "advanced": false},
      "engine": {"priority": 20, "advanced": true}
    },
    "pygas.opes-reweight": {
      "files": {"priority": 100, "advanced": false},
      "engine": {"priority": 20, "advanced": true}
    },
    "pygas.build": {
      "family": {"priority": 100, "advanced": false},
      "cv_definition": {"priority": 96, "advanced": false},
      "atom_selection": {"priority": 92, "advanced": false},
      "cv_units": {"priority": 90, "advanced": true},
      "pbc_convention": {"priority": 86, "advanced": true},
      "cutoff": {"priority": 82, "advanced": true},
      "files": {"priority": 70, "advanced": true},
      "output_file": {"priority": 60, "advanced": true},
      "engine": {"priority": 20, "advanced": true}
    },
    "bias.validate": {
      "bias_file": {"priority": 100, "advanced": false},
      "structure_file": {"priority": 96, "advanced": false},
      "mode": {"priority": 92, "advanced": false},
      "cv_size": {"priority": 90, "advanced": true},
      "cutoff": {"priority": 86, "advanced": true},
      "atom_selection": {"priority": 82, "advanced": true},
      "validation_history": {"priority": 76, "advanced": true},
      "validation.fd_step": {"priority": 70, "advanced": true},
      "validation.fd_atol": {"priority": 68, "advanced": true},
      "files": {"priority": 60, "advanced": true},
      "engine": {"priority": 20, "advanced": true}
    },
    "gpumd.sampling": {
      "bias_file": {"priority": 100, "advanced": false},
      "structure_file": {"priority": 96, "advanced": false},
      "dynamics.temperature_K": {"priority": 92, "advanced": false},
      "mode": {"priority": 88, "advanced": true},
      "dynamics.dt_fs": {"priority": 92, "advanced": false},
      "dynamics.steps": {"priority": 90, "advanced": false},
      "cv_size": {"priority": 86, "advanced": true},
      "cutoff": {"priority": 84, "advanced": true},
      "atom_selection": {"priority": 82, "advanced": true},
      "dynamics.cv_log_interval": {"priority": 65, "advanced": true},
      "dynamics.cv_storage_interval": {"priority": 63, "advanced": true},
      "dynamics.cv_change_interval": {"priority": 61, "advanced": true},
      "dynamics.dump_thermo": {"priority": 55, "advanced": true},
      "dynamics.dump_restart": {"priority": 53, "advanced": true},
      "dynamics.dump_exyz": {"priority": 88, "advanced": false},
      "validation_history": {"priority": 76, "advanced": true},
      "validation.fd_step": {"priority": 70, "advanced": true},
      "validation.fd_atol": {"priority": 68, "advanced": true},
      "files": {"priority": 60, "advanced": true},
      "engine": {"priority": 20, "advanced": true}
    },
    "pydyn.sampling": {
      "bias_file": {"priority": 100, "advanced": false},
      "structure_file": {"priority": 96, "advanced": false},
      "mode": {"priority": 92, "advanced": false},
      "dynamics.temperature_K": {"priority": 88, "advanced": true},
      "cv_size": {"priority": 86, "advanced": true},
      "cutoff": {"priority": 84, "advanced": true},
      "atom_selection": {"priority": 82, "advanced": true},
      "validation_history": {"priority": 76, "advanced": true},
      "validation.fd_step": {"priority": 70, "advanced": true},
      "validation.fd_atol": {"priority": 68, "advanced": true},
      "files": {"priority": 60, "advanced": true},
      "engine": {"priority": 20, "advanced": true}
    },
    "hotham.datasets": {
      "files": {"priority": 100, "advanced": false},
      "engine": {"priority": 20, "advanced": true}
    },
    "hotham.train": {
      "training.config": {"priority": 100, "advanced": false},
      "training.epochs": {"priority": 95, "advanced": false},
      "files": {"priority": 88, "advanced": false},
      "training.batch_size": {"priority": 75, "advanced": true},
      "engine": {"priority": 20, "advanced": true}
    },
    "hotham.eval": {
      "files": {"priority": 100, "advanced": false},
      "engine": {"priority": 20, "advanced": true}
    },
    "hotham.export": {
      "files": {"priority": 100, "advanced": false},
      "engine": {"priority": 20, "advanced": true}
    },
    "hotham.diagonalize": {
      "files": {"priority": 100, "advanced": false},
      "engine": {"priority": 20, "advanced": true}
    }
  }
}''')
