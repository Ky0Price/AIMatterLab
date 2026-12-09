import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from studio_worker.tools.adapters import Adapter, process_env
from studio_worker.tools.preset_overlay import (
    apply_engine_argv,
    apply_scheduler_headers,
    provenance_record,
    scheduler_job_id_regex,
    validate_preset_overlay,
)
from studio_worker.workspace.roadmap_invocation import unsupported_reason


class PresetOverlayTests(unittest.TestCase):
    def test_rejects_secret_env_vars_in_overlay(self):
        with self.assertRaisesRegex(ValueError, "Forbidden secret"):
            validate_preset_overlay({
                "schemaVersion": 1,
                "engines": {"gpumd.md": {"env": {"DEEPSEEK_API_KEY": "secret"}}},
                "schedulers": {},
            })

    def test_allows_safe_overlay_env_and_argv_override(self):
        env = process_env(
            {"repositories": {}, "variables": {}},
            extra_env={"CUDA_HOME": "/opt/cuda", "TORCH_EXTENSIONS_DIR": "/tmp/ext"},
        )
        self.assertEqual(env["CUDA_HOME"], "/opt/cuda")
        self.assertEqual(env["TORCH_EXTENSIONS_DIR"], "/tmp/ext")

        overlay = {
            "schemaVersion": 1,
            "revision": 3,
            "baseRevision": "0.3.6",
            "engines": {
                "hotpp.eval": {
                    "replace_args": {"--device": "cpu"},
                    "extra_args": ["--batch-size", "32"],
                }
            },
            "schedulers": {},
        }
        argv = Adapter("hotpp.eval").prepare(
            {
                "engine": "hotpp.eval",
                "inputs": {"m.pt": "/tmp/m.pt", "d.xyz": "/tmp/d.xyz"},
                "parameters": {"model_file": "m.pt", "dataset_file": "d.xyz"},
                "preset_overlay_config": overlay,
            },
            {"executables": {"hotpp": sys.executable}, "repositories": {}},
        )
        self.assertIn("cpu", argv)
        self.assertNotIn("cuda", argv)
        self.assertEqual(argv[-2:], ["--batch-size", "32"])

    def test_custom_step_supported_in_adapter_and_roadmap(self):
        overlay = {
            "schemaVersion": 1,
            "revision": 2,
            "baseRevision": "0.3.6",
            "engines": {
                "custom.rdf": {
                    "script": {"filename": "calc_rdf.py", "content": "print('ok')"},
                    "required_inputs": ["dump.xyz"],
                    "argv": ["{python}", "{script}", "--input", "{input:traj}"],
                    "ports": {"inputs": {"traj": ["dump.xyz", "extxyz"]}, "outputs": {"rdf": ["rdf.csv", "csv"]}},
                }
            },
            "schedulers": {},
        }
        self.assertIsNone(unsupported_reason({"tool": "custom.rdf"}, remote=False, overlay=overlay))
        argv = Adapter("custom.rdf").prepare(
            {
                "engine": "custom.rdf",
                "inputs": {"dump.xyz": "/tmp/dump.xyz", "traj": "dump.xyz"},
                "parameters": {},
                "preset_overlay_config": overlay,
            },
            {"executables": {"python": sys.executable}, "repositories": {}},
        )
        self.assertEqual(argv, [sys.executable, "calc_rdf.py", "--input", "dump.xyz"])
        prov = provenance_record(overlay, engine="custom.rdf")
        self.assertEqual(prov["overlay_revision"], 2)
        self.assertIn("engine.custom.rdf.script", prov["overridden_fields"])

    def test_scheduler_headers_and_job_id_regex_overlay(self):
        overlay = {
            "schemaVersion": 1,
            "revision": 1,
            "baseRevision": "0.3.6",
            "engines": {},
            "schedulers": {
                "slurm": {
                    "remove_headers": ["#SBATCH --export=NONE"],
                    "replace_headers": {"#SBATCH --gres=": "#SBATCH --gpus=2"},
                    "extra_headers": ["#SBATCH --exclusive"],
                    "job_id_regex": r"SUBMITTED_ID=([0-9]+)",
                }
            },
        }
        base = ["#!/bin/bash", "#SBATCH --gres=gpu:1", "#SBATCH --export=NONE"]
        patched = apply_scheduler_headers(base, overlay, "slurm")
        self.assertEqual(patched, ["#!/bin/bash", "#SBATCH --gpus=2", "#SBATCH --exclusive"])
        self.assertEqual(scheduler_job_id_regex(overlay, "slurm"), r"SUBMITTED_ID=([0-9]+)")

    def test_multi_target_provenance_and_cluster_batch_overlay_env(self):
        from studio_worker.compute.cluster import batch_script

        overlay = {
            "schemaVersion": 1,
            "revision": 4,
            "baseRevision": "0.3.6",
            "engines": {
                "gpumd.md": {"env": {"OMP_NUM_THREADS": "4"}, "extra_args": ["--fast"]},
                "custom.rdf": {
                    "script": {"filename": "calc_rdf.py", "content": "print('ok')"},
                    "required_inputs": [],
                    "argv": ["{python}", "{script}"],
                    "ports": {"inputs": {}, "outputs": {}},
                },
            },
            "schedulers": {
                "slurm": {"extra_headers": ["#SBATCH --exclusive"]},
                "c1": {"job_id_regex": r"JOB=([0-9]+)"},
            },
        }
        prov = provenance_record(overlay, engines=["gpumd.md", "custom.rdf"], schedulers=["slurm"], cluster_ids=["c1", "c2"])
        self.assertIsNotNone(prov)
        self.assertEqual(prov["overlay_revision"], 4)
        self.assertIn("engine.gpumd.md.env", prov["overridden_fields"])
        self.assertIn("engine.custom.rdf.script", prov["overridden_fields"])
        self.assertIn("scheduler.slurm.extra_headers", prov["overridden_fields"])
        self.assertIn("scheduler.c1.job_id_regex", prov["overridden_fields"])

        script = batch_script({
            "id": "r-1",
            "job_name": "gss-r-1",
            "nonce": "n-1",
            "engine": "gpumd.md",
            "command": ["gpumd"],
            "remote_directory": "/work/r1",
            "resources": {"cpus": 4, "gpus": 1, "memory_mb": 4096, "seconds": 60, "queue": "gpu"},
            "preset_overlay_config": overlay,
            "cluster_snapshot": {
                "id": "c2",
                "scheduler": "slurm",
                "environment": {"executables": {"python": "/usr/bin/python3"}, "variables": {}, "repositories": {}},
            },
        })
        self.assertIn("export OMP_NUM_THREADS=4", script)
        self.assertIn("#SBATCH --exclusive", script)

    def test_revise_run_route_and_optional_idempotency_key(self):
        from studio_worker.compute.service import Service
        from studio_worker.transport.mcp import mcp_tool_call
        from studio_worker.transport.routes import dispatch

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "worker"
            svc = Service(root, schedule=False, recover_validations=False)
            try:
                in_dir = Path(tmp) / "inputs"
                in_dir.mkdir()
                (in_dir / "data.xyz").write_text("1\nfixture\nH 0 0 0\n", encoding="utf-8")
                (in_dir / "in.py").write_text("print('hi')\n", encoding="utf-8")
                svc.store.put("project", {
                    "id": "p1", "name": "p1",
                    "policy": {
                        "engines": ["pydyn.md"], "gpus": [0], "max_seconds": 60, "max_concurrent": 1,
                        "input_roots": [str(in_dir)], "environments": ["e1"], "clusters": [],
                    },
                })
                svc.store.put("project", {
                    "id": "workflow-scope-1", "name": "wf",
                    "conversation_scope": {"owner": "fixture", "workflow": "wf"},
                    "policy": {
                        "engines": ["pydyn.md"], "gpus": [0], "max_seconds": 60, "max_concurrent": 1,
                        "input_roots": [str(in_dir)], "environments": ["e1"], "clusters": [],
                    },
                })
                svc.store.put("environment", {
                    "id": "e1", "name": "e1",
                    "executables": {"python": sys.executable}, "repositories": {}, "variables": {},
                })
                first = svc.prepare({
                    "project_id": "p1", "environment_id": "e1", "engine": "pydyn.md",
                    "gpu": 0, "max_seconds": 30, "idempotency_key": "k-orig",
                    "inputs": {"run.py": str(in_dir / "in.py"), "model": str(in_dir / "data.xyz")},
                    "parameters": {"steps": 10},
                })
                revised = dispatch(
                    svc, "POST", "/api/run/revise",
                    {"run_id": first["id"], "spec": {"max_seconds": 45}, "edits": {"run.py": "edited"}},
                    True,
                )
                self.assertEqual(revised["revision_of"], first["id"])
                self.assertEqual(revised["max_seconds"], 45)

                mcp_reply = mcp_tool_call(svc, {
                    "name": "revise_run",
                    "arguments": {"run_id": revised["id"], "spec": {"max_seconds": 50}, "edits": {"run.py": "edited2"}},
                }, dispatch=dispatch)
                self.assertFalse(mcp_reply["isError"])
                mcp_revised = json.loads(mcp_reply["content"][0]["text"])
                self.assertEqual(mcp_revised["revision_of"], revised["id"])
                self.assertEqual(mcp_revised["max_seconds"], 50)

                scoped = svc.prepare({
                    "project_id": "workflow-scope-1", "environment_id": "e1", "engine": "pydyn.md",
                    "gpu": 0, "max_seconds": 30, "idempotency_key": "k-scoped",
                    "inputs": {"run.py": str(in_dir / "in.py"), "model": str(in_dir / "data.xyz")},
                    "parameters": {"steps": 10},
                })
                with self.assertRaises(PermissionError):
                    dispatch(
                        svc, "POST", "/api/run/revise",
                        {"run_id": scoped["id"], "spec": {"max_seconds": 40}, "edits": {}},
                        False,
                    )
            finally:
                svc.store.db.close()


if __name__ == "__main__":
    unittest.main()
