"""Reproducible properties for historical worker fixes at their production entry points."""

import json
from hashlib import sha256
import os
from pathlib import Path
import random
import string
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from studio_worker.compute.cluster import batch_script, private_copy_rows, resources
from studio_worker.infrastructure.store import Store
from studio_worker.tools.adapters import Adapter
from studio_worker.transport import mcp
from studio_worker.transport.routes import parse_gpu_rows
from studio_worker.transport.runtime_projection import result_for_agent
import test_scheduler_isolation as scheduler_fixture


def generated():
    seed = int(os.environ.get("STUDIO_PROPERTY_SEED", "3737137760"), 0)
    selection = os.environ.get("STUDIO_PROPERTY_CASE")
    indexes = range(64) if selection is None else (int(selection),)
    if not 0 <= seed <= 0xFFFFFFFF or any(not 0 <= index < 64 for index in indexes):
        raise ValueError("Invalid property seed or case")
    for index in indexes:
        yield seed, index, random.Random(seed + (index + 1) * 0x9E3779B1)


class HistoricalWorkerProperties(unittest.TestCase):
    def test_72ecbef5_retention_preserves_the_latest_ordered_events_and_saved_runs(self):
        with tempfile.TemporaryDirectory() as root:
            store = Store(Path(root) / "retention")
            try:
                run = scheduler_fixture._running_run("observable-run", root)
                store.add_run(run)
                for seed, index, rng in generated():
                    with self.subTest(seed=seed, case=index):
                        store.prune_events(keep=0)
                        size = rng.randint(5, 31)
                        keep = rng.randint(0, size)
                        for event in range(size):
                            store.event(run["id"], {"position": event})
                        original = store.events()
                        self.assertEqual(len(original), size)
                        self.assertEqual(store.prune_events(keep=keep), size-keep)
                        expected = original[size-keep:]
                        self.assertEqual(store.events(), expected)
                        self.assertEqual(store.prune_events(keep=keep), 0)
                        if expected:
                            self.assertEqual(store.events(after=expected[0]["seq"]), expected[1:])
                        self.assertEqual(store.run(run["id"])["status"], run["status"])
            finally:
                store.db.close()

    def test_8acb76b2_observed_nonfinite_values_are_serialized_as_null_in_worker_state(self):
        with tempfile.TemporaryDirectory() as root:
            store = Store(root)
            try:
                for seed, index, rng in generated():
                    with self.subTest(seed=seed, case=index):
                        identifier = f"measurement-{index}"
                        values = [rng.choice([float("nan"),float("inf"),float("-inf")]),rng.uniform(-900, 900),rng.randint(-90,90)]
                        permutation = list(range(len(values)))
                        rng.shuffle(permutation)
                        received = {"id":identifier,"observations":{"energy":[values[i] for i in permutation]}}
                        expected = {"id":identifier,"observations":{"energy":[None if i==0 else values[i] for i in permutation]}}
                        store.put("synthetic-measurement",received)
                        store.event(identifier,{"measurement":received})
                        self.assertEqual(store.get("synthetic-measurement",identifier),expected)
                        self.assertEqual(store.events()[-1]["measurement"],expected)
                        self.assertEqual(store.events()[-1]["run"],identifier)
            finally:
                store.db.close()

    def test_57f7de1a_runtime_views_redact_source_location_and_require_the_exact_receipt(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                environment = f"registered-{index}"
                engine = rng.choice(["pydyn.md", "pydyn.sampling"])
                identifier = "".join(rng.choices(string.ascii_letters,k=rng.randint(2,40)))
                path = f"/fixture/private/{identifier}/pydyn/__init__.py"
                raw = {
                    "environment_id": environment, "engine":engine, "state":"observed", "scientific_status":"not_run",
                    "modules":{"pydyn":{"status":"passed","file":path,"unknown_future_field":"must not be projected"}},
                    "file_watch_inventory":[{"origin":path}],
                }
                receipt = sha256((json.dumps(raw, ensure_ascii=False,indent=2)+"\n").encode()).hexdigest()
                value = {"status":"observed","environment_id":environment,"engine":engine,"facts":raw,"receipt":receipt}
                args = {"environment_id":environment,"engine":engine}
                result = result_for_agent("read_runtime_guide",value,args)
                self.assertEqual(result["receipt"],receipt)
                self.assertEqual(result["facts"]["scientific_status"],"not_run")
                module=result["facts"]["modules"]["pydyn"]
                self.assertEqual(module["file_identity"]["path_sha256"],sha256(path.encode()).hexdigest())
                self.assertTrue(module["file_identity"]["redacted"])
                self.assertNotIn(path,json.dumps(result))
                self.assertNotIn("must not be projected",json.dumps(result))
                self.assertEqual(raw["modules"]["pydyn"]["file"],path)
                with self.assertRaisesRegex(ValueError,"selected identity"):
                    result_for_agent("read_runtime_guide",value,{**args,"environment_id":"other"})

    def test_088aa7a7_private_copy_selection_follows_the_real_run_inputs(self):
        root = Path(tempfile.gettempdir()).resolve() / "synthetic-private-copy-properties"
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                count = rng.randint(2, 8)
                owners = [f"project-{index}-{i}" for i in range(count)]
                runs = [{"project_id": owner, "directory": str(root / "runs" / owner)} for owner in owners]
                rows = [{"project_id": owner, "entry_id": f"cv-{owner}", "paths": [str(root / "private" / f"{owner}.py")]} for owner in owners]
                selected = set(rng.sample(owners, rng.randint(0, count)))
                paths = [root / "public" / "curve.xyz", root / "runs" / (owners[0] + "-sibling") / "output.xyz"]
                for owner in (owner for owner in owners if owner in selected):
                    paths.append(rng.choice([root / "projects" / owner / "inputs" / "nested" / "model.xyz",
                                             root / "runs" / owner / "output.xyz", root / "private" / f"{owner}.py"]))
                rng.shuffle(paths)
                expected = [row for row in rows if row["project_id"] in selected]
                self.assertEqual(private_copy_rows(rows, paths, runs, root), expected)
                self.assertEqual(private_copy_rows(rows, paths[::-1], runs, root), expected)

    def test_70864167_pydyn_imports_must_match_the_requested_interpreter_and_source(self):
        root = Path(tempfile.gettempdir()).resolve() / "synthetic-pydyn-source-properties"
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                target = root / f"source-{index}"
                environment = {"executables": {"python": sys.executable}, "repositories": {"pydyn": str(target)}}
                engine = rng.choice(["pydyn.md", "pydyn.sampling"])
                adapter = Adapter(engine)
                required = ["torch", "cupy", "ase", "pydyn"]
                modules = {module: {"status": "passed", "file": str(target / f"{module}.py")} for module in required}
                observed = {"scope": {"engine": engine}, "executable": sys.executable, "status": "passed", "modules": modules}
                self.assertEqual(adapter.pydyn_import_contract(environment, observed)["modules"], required)
                with self.assertRaisesRegex(ValueError, "different engine/interpreter"):
                    adapter.pydyn_import_contract(environment, {**observed, **rng.choice([
                        {"scope": {"engine": "gpumd.md"}}, {"executable": "/foreign/python"}])})
                missing = rng.choice(required)
                with self.assertRaisesRegex(ValueError, f"failed \\({missing}\\)"):
                    adapter.pydyn_import_contract(environment, {**observed, "modules": {**modules, missing: {"status": "blocked"}}})
                with self.assertRaisesRegex(ValueError, "differs from the explicitly registered source"):
                    foreign = {"status": "passed", "file": str(target.with_name(target.name + "-sibling") / "pydyn.py")}
                    adapter.pydyn_import_contract(environment, {**observed, "modules": {**modules, "pydyn": foreign}})

    def test_70ef342b_gpu_inventory_round_trips_names_and_nullable_counters(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                expected, lines = [], []
                for device_id in rng.sample(range(128), rng.randint(1, 8)):
                    names = ["GPU", *rng.choices(string.ascii_uppercase, k=rng.randint(1, 6))]
                    fields = ["memory_used", "memory_total", "utilization"]
                    values = [rng.choice([rng.randint(0, 24576), None]) for _ in fields]
                    expected.append(dict(id=device_id, name=", ".join(names), **dict(zip(fields, values))))
                    counters = [str(value) if value is not None else "[N/A]" for value in values]
                    lines.append(" ,  ".join([str(device_id), *names, *counters]))
                line_end = rng.choice(["\n", "\r\n"])
                self.assertEqual(parse_gpu_rows((line_end * 2).join(lines)), expected)
                with self.assertRaisesRegex(ValueError, "Unparseable"):
                    parse_gpu_rows(f"unavailable , {lines[0]}")

    def test_c73e29f3_slurm_generates_one_exact_qos_directive(self):
        profile = {"scheduler": "slurm", "queue": "fixture", "limits": {"cpus": 64, "gpus": 8, "memory_mb": 65536},
                   "environment": {"executables": {"python": "/usr/bin/python3"}}}
        draft = {"cluster_snapshot": profile, "job_name": "synthetic", "remote_directory": "~/work", "nonce": "synthetic",
                 "command": ["/usr/bin/python3", "simulation.py"]}
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                allowed = string.ascii_letters + string.digits + "_"
                qos = rng.choice(allowed) + "".join(rng.choices(allowed + "-.", k=rng.randrange(128)))
                requested = {"cpus": rng.randint(1, 64), "gpus": rng.randint(0, 8), "memory_mb": rng.randint(1, 65536)}
                seconds = rng.randint(1, 3600)
                reviewed = resources({**requested, "qos": qos}, profile, seconds)
                script = batch_script({**draft, "resources": reviewed})
                self.assertEqual([line for line in script.splitlines() if line.startswith("#SBATCH --qos")], ["#SBATCH --qos=" + qos])
                without_qos = resources(requested, profile, seconds)
                self.assertNotIn("#SBATCH --qos", batch_script({**draft, "resources": without_qos}))
                for rejected in ("-" + qos, qos + "\nother", qos + "x" * 128):
                    with self.assertRaisesRegex(ValueError, "Invalid Slurm quality of service"):
                        resources({**requested, "qos": rejected}, profile, seconds)
                with self.assertRaises(ValueError):
                    resources({**requested, "qos": qos}, {**profile, "scheduler": "lsf"}, seconds)

    def test_08e02e37_tool_listing_is_immune_to_nested_client_mutation(self):
        class ObservedRoutes(dict):
            observations = 0

            def items(self):
                self.observations += 1
                return super().items()

        routes = ObservedRoutes(mcp.TOOL_ROUTES)
        definitions = getattr(mcp, "_tool_definitions", None)
        if definitions is not None:
            definitions.cache_clear()
            self.addCleanup(definitions.cache_clear)
        with patch.object(mcp, "TOOL_ROUTES", routes):
            original = mcp.tools()
            for seed, index, rng in generated():
                with self.subTest(seed=seed, case=index):
                    changed = mcp.tools()
                    victim = rng.choice(changed)
                    victim["annotations"]["readOnlyHint"] = not victim["annotations"]["readOnlyHint"]
                    victim["inputSchema"]["properties"][f"client-{index}"] = {"type": "boolean"}
                    run = next(item for item in changed if item["name"] == "prepare_cluster_run")
                    run["inputSchema"]["properties"]["spec"]["properties"]["resources"]["required"].append(f"client-{index}")
                    changed.remove(victim)
                    self.assertEqual(mcp.tools(), original)
                    self.assertEqual(routes.observations, 1, "Repeated reads must reuse the constructed schema")

    def test_ea48f2c3_malformed_exit_receipts_wait_for_valid_replacements(self):
        with tempfile.TemporaryDirectory() as root:
            scheduler = scheduler_fixture._Scheduler(root)
            try:
                for seed, index, rng in generated():
                    with self.subTest(seed=seed, case=index):
                        run_id = f"historical-{index}"
                        directory = Path(root) / run_id
                        directory.mkdir()
                        scheduler.store.add_run(scheduler_fixture._running_run(run_id, directory))
                        receipt = directory / "exit.json"
                        invalid = rng.choice([{"exit_code": False}, {"exit_code": "0"}, {"exit_code": 0.0},
                                              {"exit_code": 0, "cancelled": 1}, {"cancelled": False}])
                        original = json.dumps(invalid)
                        receipt.write_text(original, encoding="utf-8")
                        scheduler.tick()
                        observed = scheduler.store.run(run_id)
                        self.assertEqual(observed["status"], "unknown")
                        self.assertIn("Malformed run receipt", observed["receipt_error"])
                        self.assertEqual(receipt.read_text(encoding="utf-8"), original)
                        scheduler.tick()
                        self.assertEqual(scheduler.store.run(run_id), observed)

                        code, cancelled = rng.choice([0, rng.randint(1, 255)]), rng.choice([True, False])
                        receipt.write_text(json.dumps({"exit_code": code, "cancelled": cancelled}), encoding="utf-8")
                        scheduler.tick()
                        observed = scheduler.store.run(run_id)
                        self.assertEqual(observed["status"], "cancelled" if cancelled else "succeeded" if code == 0 else "failed")
                        self.assertIsNone(observed.get("receipt_error"))
                        self.assertIsNone(observed.get("receipt_fingerprint"))
            finally:
                scheduler.close()
