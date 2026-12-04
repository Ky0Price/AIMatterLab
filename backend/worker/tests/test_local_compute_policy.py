"""Project policy, public prepare/submit, and actual formal compute limits."""
import csv
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from studio_worker.compute.local_resources import _limit_swap, allocation_devices, delegated_root
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch


class LocalSwapLimitTest(unittest.TestCase):
    def test_swap_limit_is_set_to_zero_when_the_kernel_offers_it(self):
        with tempfile.TemporaryDirectory() as folder:
            group = Path(folder)
            swap = group / "memory.swap.max"
            swap.write_text("max\n")
            _limit_swap(group)
            self.assertEqual(swap.read_text(), "0")

    def test_swap_limit_requires_kernel_readback(self):
        with tempfile.TemporaryDirectory() as folder:
            group = Path(folder)
            (group / "memory.swap.max").write_text("max\n")
            with patch.object(Path, "write_text", return_value=1):
                with self.assertRaisesRegex(ValueError, "did not confirm the requested zero swap limit"):
                    _limit_swap(group)

    def test_missing_swap_limit_requires_confirmed_zero_host_swap(self):
        with tempfile.TemporaryDirectory() as folder:
            group = Path(folder)
            meminfo = group / "meminfo"
            with patch("studio_worker.compute.local_resources._MEMINFO", meminfo):
                for contents in ("SwapTotal: 65536 kB\n", "MemTotal: 1024 kB\n"):
                    with self.subTest(contents=contents), self.assertRaisesRegex(ValueError, "needs a cgroup swap limit"):
                        meminfo.write_text(contents)
                        _limit_swap(group)
                meminfo.write_text("MemTotal: 1024 kB\nSwapTotal: 0 kB\n")
                _limit_swap(group)
            self.assertFalse((group / "memory.swap.max").exists())


class LocalComputePolicyTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.service = Service(self.root / "worker", schedule=False)
        self.env = self.service.register_environment({"id":"env","name":"CPU","executables":{"python":sys.executable}})
        self.policy = {"engines":["hotham.datasets"], "environments":["env"], "gpus":[0],
                       "max_concurrent":2, "max_seconds":45, "input_roots":[str(self.root)]}
        self.driver = self.root / "generate_dataset.py"
        self.driver.write_text("print('local test fixture')\n")
        self.spec = {"engine":"hotham.datasets","gpu":0,"max_seconds":30,"idempotency_key":"first",
                     "inputs":{"generate_dataset.py":str(self.driver)},"project_id":"p","environment_id":"env"}

    def tearDown(self):
        self.service.close()
        self.service.store.db.close()
        self.temp.cleanup()

    def project(self, setting=None):
        policy = dict(self.policy)
        if setting is not None:
            policy["local_compute"] = setting
        return dispatch(self.service, "POST", "/api/projects", {"id":"p","name":"project","policy":policy}, True)

    def prepare(self, **args):
        return dispatch(self.service, "POST", "/api/runs/prepare", {"spec":{**self.spec, **args}}, False)

    def submit(self, run):
        return dispatch(self.service, "POST", "/api/run/submit", {"run_id":run["id"]}, False)

    def test_old_and_explicit_test_projects_keep_authorized_operations(self):
        for index, setting in enumerate([None, {"purpose":"test"}]):
            self.project(setting)
            with patch("studio_worker.compute.local_resources.delegated_root", side_effect=AssertionError("test allocation")):
                run = self.prepare(idempotency_key=str(index))
                self.assertEqual(run["local_purpose"], "test")
                self.assertEqual(self.submit(run)["status"], "queued")
                self.assertNotIn("local_resources", run)
        with self.assertRaisesRegex(PermissionError, "formal local"):
            self.prepare(local_resources={"cpus":1,"memory_mb":32})

    def test_only_project_registers_purpose_and_run_cannot_exceed_it(self):
        formal = {"purpose":"compute","cpus":2,"memory_mb":256}
        self.project(formal)
        with self.assertRaises(PermissionError):
            dispatch(self.service, "POST", "/api/projects", {"id":"p","name":"project","policy":self.policy}, False)
        for invalid in [{"purpose":"compute"},{"purpose":"compute","cpus":True,"memory_mb":128},{"purpose":"typo"}]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.project(invalid)
        with self.assertRaisesRegex(ValueError, "worker-owned"):
            self.prepare(local_purpose="test")
        with self.assertRaisesRegex(PermissionError, "exceeds"):
            self.prepare(local_resources={"cpus":3,"memory_mb":10})
        with self.assertRaisesRegex(PermissionError, "Environment"):
            self.prepare(environment_id="unknown")
        run = self.prepare()
        self.assertEqual((run["local_purpose"],run["local_resources"]), ("compute",{"cpus":1,"memory_mb":256}))
        self.project({"purpose":"test"})
        with self.assertRaisesRegex(PermissionError, "purpose changed"):
            self.submit(run)

    def test_unavailable_delegation_has_no_unbounded_fallback_and_preserves_draft(self):
        self.project({"purpose":"compute","cpus":1,"memory_mb":128})
        run = self.prepare(local_resources={"cpus":1,"memory_mb":48})
        with patch.dict(os.environ, {"AIMATTERLAB_CGROUP_ROOT":str(self.root / "missing")}):
            with self.assertRaisesRegex(ValueError, "delegated cgroup v2"):
                self.submit(run)
        actual = self.service.store.run(run["id"])
        self.assertEqual((actual["status"],actual["execution_check"]["status"]), ("draft","failed"))
        self.assertFalse((Path(actual["directory"]) / "launch.json").exists())

    def test_aggregate_cpu_memory_and_unknown_reservations_hold_other_jobs(self):
        self.project({"purpose":"compute","cpus":2,"memory_mb":128})
        first = self.prepare(local_resources={"cpus":1,"memory_mb":90})
        second = self.prepare(idempotency_key="second", local_resources={"cpus":1,"memory_mb":80})
        for run in (first,second):
            self.service.store.update(run, gpu=0, engine="trajectory.density")
        self.project({ "purpose":"compute","cpus":2,"memory_mb":128})
        project = self.service.store.get("project","p")
        project["policy"]["engines"].append("trajectory.density")
        self.service.store.put("project", project)
        self.service.store.update(first,status="unknown")
        self.service.store.update(second,status="queued")
        self.service.dispatch()
        self.assertEqual(self.service.store.run(second["id"])["status"], "queued")
        self.assertNotIn("launch_claim", self.service.store.run(second["id"]))

    def test_gpu_zero_requires_the_exact_node_and_cpu_allocations_expose_no_gpu(self):
        all_devices = ["/dev/nvidiactl", "/dev/nvidia0", "/dev/nvidia1", "/dev/dxg"]
        self.assertEqual(allocation_devices(0, all_devices), ["/dev/nvidiactl", "/dev/nvidia0"])
        for catalog in ([], ["/dev/nvidiactl"], ["/dev/dxg"], ["/dev/nvidia1"]):
            with self.subTest(catalog=catalog), self.assertRaisesRegex(ValueError, r"GPU 0.*\/dev\/nvidia0"):
                allocation_devices(0, catalog)
        self.assertEqual(allocation_devices(None, all_devices), [])
        self.assertEqual(allocation_devices(None, []), [])

    def test_real_kernel_enforces_registered_limits_through_worker_dispatch(self):
        try:
            delegated_root()
        except ValueError as error:
            self.skipTest(str(error))
        if os.environ.get("AIMATTERLAB_CGROUP_ROOT"):
            explicit = delegated_root()
            membership = next(row[3:] for row in Path("/proc/self/cgroup").read_text().splitlines() if row.startswith("0::"))
            leaf = Path("/sys/fs/cgroup") / membership.lstrip("/")
            if explicit == leaf.parent:
                with patch.dict(os.environ, {"AIMATTERLAB_CGROUP_ROOT":""}):
                    self.assertEqual(delegated_root(), explicit)
        from studio_worker.compute.workspace_confinement import accelerator_devices
        self.project({"purpose":"compute","cpus":2,"memory_mb":128})
        if "/dev/nvidia0" not in accelerator_devices():
            gpu_job = self.prepare(idempotency_key="missing-gpu", local_resources={"cpus":1,"memory_mb":64})
            with self.assertRaisesRegex(ValueError, r"GPU 0.*\/dev\/nvidia0"):
                self.submit(gpu_job)
            rejected = self.service.store.run(gpu_job["id"])
            self.assertEqual((rejected["status"], rejected["execution_check"]["status"]), ("draft","failed"))
            self.assertNotIn("launch_claim", rejected)

        # Use a registered CPU interpreter wrapper to observe the real allocation,
        # then run the shipped density tool on a small trajectory in that same group.
        python_wrapper = self.root / "cpu-python"
        python_wrapper.write_text(
            f"#!{sys.executable}\n"
            "import json,os,sys,subprocess\nfrom pathlib import Path\n"
            "assert os.environ.get('CUDA_VISIBLE_DEVICES') == ''\n"
            "group=Path('/sys/fs/cgroup')/next(row[3:].lstrip('/') for row in Path('/proc/self/cgroup').read_text().splitlines() if row.startswith('0::'))\n"
            "try:\n (group/'memory.max').write_text('max')\nexcept PermissionError:\n protected=True\nelse:\n protected=False\n"
            "assert protected,'workload changed its own limit'\n"
            "child=subprocess.run([sys.executable,'-c',\"x=bytearray(192*1024**2); x[::4096]=b'x'*(len(x)//4096)\"])\n"
            "def swap_limit(path):\n"
            " try:\n  return (path/'memory.swap.max').read_text().strip()\n except FileNotFoundError:\n  return None\n"
            "facts={'cpu':(group/'cpu.max').read_text().strip(),'memory':(group/'memory.max').read_text().strip(),"
            "'project_memory':(group.parent/'memory.max').read_text().strip(),'child_exit':child.returncode,'path':str(group),"
            "'swap':swap_limit(group),'project_swap':swap_limit(group.parent)}\n"
            "Path('observed.json').write_text(json.dumps(facts))\n"
            "os.execv(sys.executable,[sys.executable,*sys.argv[1:]])\n")
        python_wrapper.chmod(0o755)
        self.service.register_environment({"id":"cpu","name":"CPU only","executables":{"python":str(python_wrapper)}})
        self.policy.update(engines=["trajectory.density"], environments=["cpu"], gpus=[])
        self.project({"purpose":"compute","cpus":2,"memory_mb":128})
        trajectory = self.root / "trajectory.xyz"
        trajectory.write_text('1\nTime=1 Lattice="2 0 0 0 2 0 0 0 2" pbc="T T T" Properties=species:S:1:pos:R:3\nSi 1 0 0\n')
        run = self.prepare(engine="trajectory.density", environment_id="cpu", inputs={"trajectory.xyz":str(trajectory)},
                           local_resources={"cpus":1,"memory_mb":64})
        self.assertEqual(self.submit(run)["status"], "queued")
        deadline = time.monotonic()+45
        while time.monotonic()<deadline:
            self.service.tick()
            latest = self.service.store.run(run["id"])
            if latest["status"] in ("failed","succeeded","cancelled"):
                break
            time.sleep(.05)
        console = Path(run["directory"]) / "console.log"
        self.assertEqual(latest["status"], "succeeded", (latest.get("exit") or latest.get("error"),
                                                        console.read_text()[-3000:] if console.exists() else ""))
        with (Path(run["directory"]) / "results" / "density.csv").open() as output:
            densities = [float(row["number_density_per_angstrom3"]) for row in csv.DictReader(output)]
        self.assertEqual(densities, [0.125])
        observed=json.loads((Path(run["directory"])/"results"/"observed.json").read_text())
        self.assertEqual((observed["cpu"], observed["memory"], observed["project_memory"],observed["child_exit"]),
                         ("100000 100000",str(64*1024**2),str(128*1024**2),-9))
        self.assertIn(observed["swap"], ("0", None))
        self.assertEqual(observed["swap"], observed["project_swap"])
        self.assertFalse(Path(observed["path"]).exists())
