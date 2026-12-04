"""Local formal allocations use the worker's delegated Linux cgroup v2 subtree."""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import uuid
from contextlib import contextmanager, nullcontext
from pathlib import Path


_MEMINFO = Path("/proc/meminfo")


class AllocationCleanupUnconfirmed(OSError):
    """The worker cannot release its compute reservation without confirmed cleanup."""


def local_policy(policy):
    setting = policy.get("local_compute", {"purpose": "test"})
    if not isinstance(setting, dict):
        raise ValueError("Local compute purpose must be test or compute")
    if setting == {"purpose": "test"}:
        return setting
    if setting.get("purpose") != "compute" or set(setting) != {"purpose", "cpus", "memory_mb"}:
        raise ValueError("Formal local compute requires explicit CPU and memory limits")
    check_resources({key: setting[key] for key in ("cpus", "memory_mb")})
    return setting


def check_resources(resources):
    if (not isinstance(resources, dict) or set(resources) != {"cpus", "memory_mb"} or
            any(type(value) is not int or not 0 < value < 2**53 for value in resources.values())):
        raise ValueError("Local CPU count and memory in MiB must be positive integers")
    return resources


def allocation(policy, spec):
    setting = local_policy(policy)
    if "id" in spec and spec.get("local_purpose", "test") != setting["purpose"]:
        raise PermissionError("Local compute purpose changed; prepare a new run under the current project")
    if setting["purpose"] == "test":
        if "local_resources" in spec:
            raise PermissionError("A formal local resource request requires a project authorized for compute")
        return None
    requested = check_resources(spec.get("local_resources", {"cpus": 1, "memory_mb": min(1024, setting["memory_mb"])}))
    if any(value > setting[key] for key, value in requested.items()):
        raise PermissionError("Local CPU or memory request exceeds project authorization")
    return requested


def delegated_root():
    mount = Path("/sys/fs/cgroup")
    message = ("Formal local compute requires a writable delegated cgroup v2 subtree with CPU and memory "
               "controllers enabled. Configure AIMATTERLAB_CGROUP_ROOT on the worker or select a supported compute target.")
    try:
        configured = os.environ.get("AIMATTERLAB_CGROUP_ROOT")
        if not (mount / "cgroup.controllers").is_file():
            raise ValueError(message)
        if configured:
            candidates = [Path(configured).resolve(strict=True)]
        else:
            entry = next(row[3:] for row in Path("/proc/self/cgroup").read_text().splitlines() if row.startswith("0::"))
            leaf = (mount / entry.lstrip("/")).resolve(strict=True)
            # A non-root service process commonly lives in a leaf below its
            # delegated branch, where the no-internal-process rule applies.
            candidates = [leaf, *leaf.parents]
        for group in candidates:
            if not group.is_relative_to(mount):
                break
            if os.access(group, os.W_OK) and {"cpu", "memory"}.issubset((group / "cgroup.subtree_control").read_text().split()):
                return group
        raise ValueError(message)
    except (OSError, StopIteration) as exc:
        raise ValueError(message) from exc


def _limit_swap(group):
    swap = group / "memory.swap.max"
    try:
        swap.stat()
    except FileNotFoundError:
        # Some kernels lack per-cgroup swap accounting even with host swap.
        message = "Formal local compute needs a cgroup swap limit when the host has swap"
        try:
            meminfo = _MEMINFO.read_text()
        except OSError as error:
            raise ValueError(message) from error
        if not any(line.split() == ["SwapTotal:", "0", "kB"] for line in meminfo.splitlines()):
            raise ValueError(message)
        return
    swap.write_text("0")
    if swap.read_text().strip() != "0":
        raise ValueError("The kernel did not confirm the requested zero swap limit")


def _limits(group, limits):
    period = 100000
    quota = limits["cpus"] * period
    memory = limits["memory_mb"] * 1024**2
    (group / "cpu.max").write_text(f"{quota} {period}")
    (group / "memory.max").write_text(str(memory))
    # This allocation has a single memory budget. Do not add host swap to it.
    _limit_swap(group)
    actual_quota, actual_period = (group / "cpu.max").read_text().split()
    if (actual_quota == "max" or int(actual_quota) * period != quota * int(actual_period) or
            (group / "memory.max").read_text().strip() != str(memory)):
        raise ValueError("The kernel did not confirm the requested CPU and memory limits")


def _release_group(group, exposed):
    try:
        # Failed preparation never handed over the group for process placement.
        if exposed:
            (group / "cgroup.kill").write_text("1")
        for attempt in range(51):
            try:
                group.rmdir()
                return
            except OSError:
                if attempt == 50:
                    raise
                time.sleep(0.02)
    except OSError as error:
        raise AllocationCleanupUnconfirmed(f"Local allocation cleanup is unconfirmed at {group}: {error}") from error


@contextmanager
def resource_scope(run, worker_root, connection=None):
    from studio_worker.infrastructure.store import supervisor_connection
    from studio_worker.tools.adapters import allocated_gpu
    root = delegated_root()
    key = hashlib.sha256(json.dumps([str(worker_root), run["project_id"]]).encode()).hexdigest()[:32]
    aggregate = root / ("aimatterlab-" + key)
    group = aggregate / uuid.uuid4().hex
    created = exposed = False
    try:
        # Share the worker's transaction order with project edits and other allocators.
        with (nullcontext(connection) if connection is not None else supervisor_connection(worker_root, timeout=5)) as db:
            if connection is None:
                db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT data FROM objects WHERE kind='project' AND id=?", (run["project_id"],)).fetchone()
            env = db.execute("SELECT data FROM objects WHERE kind='environment' AND id=?", (run["environment_id"],)).fetchone()
            policy = json.loads(row[0])["policy"] if row else {}
            requested = allocation(policy, run)
            gpu = allocated_gpu(run)
            if (not requested or not env or json.loads(env[0]) != run["environment_snapshot"] or
                    run["environment_id"] not in policy["environments"] or run["engine"] not in policy["engines"] or
                    gpu is not None and gpu not in policy["gpus"] or run["max_seconds"] > policy["max_seconds"]):
                raise PermissionError("Local compute target or project authorization changed before allocation")
            limits = policy["local_compute"]
            aggregate.mkdir(exist_ok=True)
            expected_cpu = f"{limits['cpus'] * 100000} 100000"
            expected_memory = str(limits['memory_mb'] * 1024**2)
            if ((aggregate / "cpu.max").read_text().strip() != expected_cpu or
                    (aggregate / "memory.max").read_text().strip() != expected_memory):
                if any(path.is_dir() for path in aggregate.iterdir()):
                    raise ValueError("The project cap changed while an earlier allocation is active; retry after it finishes")
                _limits(aggregate, limits)
            (aggregate / "cgroup.subtree_control").write_text("+cpu +memory")
            group.mkdir()
            created = True
        _limits(group, requested)
        if not os.access(group / "cgroup.procs", os.W_OK) or not os.access(group / "cgroup.kill", os.W_OK):
            raise ValueError("Formal local compute needs delegated process placement and cgroup.kill")
        exposed = True
        yield group
    finally:
        if created:
            _release_group(group, exposed)


@contextmanager
def confined_launch(group, command, environment, results, gpu):
    # An engine running under the worker UID must not write its delegated control
    # files, parent receipts, or writable runtime code. Reuse the SSH workspace boundary.
    with tempfile.TemporaryDirectory(prefix="local-scratch-", dir=results.parent) as scratch:
        argv = [sys.executable, "-I", "-B", str(Path(__file__).resolve()), str(group), str(results),
                scratch, str(gpu) if gpu is not None else "", *command]
        env = {**environment, "TMPDIR":scratch, "XDG_CACHE_HOME":scratch, "PYTHONDONTWRITEBYTECODE":"1"}
        yield argv, env


def formal_check(kind, run, worker_root, options=None):
    from studio_worker.tools.adapters import allocated_gpu
    command = [sys.executable, "-I", "-B", str(Path(__file__).with_name("local_checks.py")), kind]
    directory = Path(run["directory"]) / "results"
    with resource_scope(run, worker_root) as group:
        with confined_launch(group, command, os.environ, directory, allocated_gpu(run)) as (argv, env):
            result = subprocess.run(argv, cwd=directory, input=json.dumps({"run":run, "options":options or {}}),
                                    env=env, capture_output=True, text=True, timeout=min(600, run["max_seconds"]))
    if result.returncode:
        raise ValueError(result.stderr.strip()[-6000:] or "Local compute check failed")
    return json.loads(result.stdout)


def allocation_devices(gpu, host_devices):
    if gpu is None:
        return []
    selected = f"/dev/nvidia{gpu}"
    if selected not in host_devices:
        raise ValueError(f"Formal local GPU {gpu} requires accessible hardware at {selected}; "
                         "the target cannot enforce this allocation")
    controls = ("/dev/nvidiactl", "/dev/nvidia-uvm", "/dev/nvidia-uvm-tools")
    return [device for device in host_devices if device == selected or device in controls]


if __name__ == "__main__":
    group = Path(sys.argv[1])
    (group / "cgroup.procs").write_text(str(os.getpid()))
    if str(os.getpid()) not in (group / "cgroup.procs").read_text().split():
        raise RuntimeError("The kernel did not confirm local process placement")
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from workspace_confinement import accelerator_devices, landlock, bubblewrap, linux_call
    directory, scratch, gpu, *command = sys.argv[2:]
    host_devices = accelerator_devices()
    # An empty CLI field represents CPU-only. The ordinal "0" is a GPU request.
    try:
        devices = allocation_devices(int(gpu) if gpu != "" else None, host_devices)
    except ValueError as error:
        sys.exit(str(error))
    roots = [directory, scratch]
    try:
        if host_devices:
            import ctypes
            # Older Landlock ABIs cannot mediate device ioctls via read-only FDs.
            if os.uname().machine not in ('x86_64', 'aarch64') or linux_call(
                    ctypes.CDLL(None, use_errno=True).syscall, 444, ctypes.c_void_p(), 0, 1) < 5:
                raise OSError("Use device mount isolation on this kernel")
        landlock(roots, devices)
    except OSError:
        command = [*bubblewrap(roots, directory, devices), *command]
    os.execv(command[0], command)
