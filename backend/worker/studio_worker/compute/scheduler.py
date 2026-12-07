"""SchedulerMixin: implementation extracted from the legacy Service API."""
from studio_worker.infrastructure.paths import WORKER_ROOT
from copy import deepcopy
import json
import os
import secrets
import subprocess
import sys
import time
from pathlib import Path
from studio_worker.tools.adapters import allocated_gpu, run_process_env
from studio_worker.compute.launch_protocol import LAUNCH_SCHEMA, has_launch_evidence, launch_digest, host_identity
from studio_worker.infrastructure.util import alive, atomic_json, identity

from studio_worker.tools import magus_adapter as magus

TERMINAL = ("succeeded", "failed", "cancelled")


def _receipt_fingerprint(receipt):
    try:
        info = receipt.stat()
        return [int(info.st_size), int(info.st_mtime_ns)]
    except OSError:
        return None


def _terminate(process):
    for method in ("terminate", "kill"):
        terminate = getattr(process, method, None)
        if callable(terminate):
            try:
                terminate()
                return
            except Exception:
                pass


class SchedulerMixin:
    def tick(self):
        self.reconcile()
        self.dispatch()

    def reconcile(self):
        with self.store.lock:
            runs = self.store.runs_by_status("queued", "running", "unknown")
        for run in runs:
            if run["status"] == "queued" and has_launch_evidence(run):
                # Older workers could crash after Popen while the row was still
                # queued. Even launch.json alone is ambiguous: never retry it.
                with self.store.lock:
                    current = self.store.run(run["id"])
                    if current["status"] == "queued":
                        run = self.store.update(current, status="unknown",
                            launch_error="Existing launch evidence requires reconciliation; not resubmitted")
            if run["status"] not in ("running", "unknown"):
                continue
            try:
                self.reconcile_run(run)
            except Exception as exc:
                # One unreadable run record or vanished directory must never stop
                # reconciliation or queued-run dispatch.
                self.store.event(run.get("id"), {"error": "Run reconciliation failed: " + str(exc)[:300]})

    def dispatch(self):
        if getattr(self, 'ssh_service_mode', False):
            return  # Reconnecting must never dispatch old local runs on a login host.
        with self.store.lock:
            busy = self.store.runs_by_status("running", "unknown")
            candidates = self.store.runs_by_status("queued", ascending=True)
            cluster_runs = self.store.objects_by_status("cluster-run", "queued", "running", "unknown") if candidates else []
        for run in candidates:
            claimed = False
            baseline = deepcopy(run)
            try:
                # Authorization, snapshot hashing and process start are I/O bound and
                # must not hold the Store lock shared with every HTTP request.
                project, _ = self.authorize(run)
                if allocated_gpu(run) is not None and any(allocated_gpu(busy_run) == allocated_gpu(run) for busy_run in busy):
                    continue
                if sum(busy_run["project_id"] == run["project_id"] for busy_run in busy) + sum(
                        value.get("project_id") == run["project_id"] and value.get("status") in ("queued", "running", "unknown")
                        for value in cluster_runs) >= project["policy"]["max_concurrent"]:
                    continue
                self.verify_snapshot(run)
                link = run.get("studio_workflow_binding") or {}
                if link.get("schema_version")==2:
                    from studio_worker.workspace.roadmap_execution import RoadmapContext, records, check_version, check_run, check_fresh_outputs, check_dispatch_inputs
                    state,snapshot,node,active = records(self,RoadmapContext(link["execution_id"],link["step_id"],self._tool_workflow_token))
                    check_version(self,snapshot,node)
                    check_run(self,state,node,active,run)
                    check_dispatch_inputs(self,state,snapshot,node,active)
                    check_fresh_outputs(run,node)
                directory = Path(run["directory"])
                token = secrets.token_hex(24)
                launch = {"schema": LAUNCH_SCHEMA, "protocol_version": 2, "run_id": run["id"], "claim": token,
                          "store_root": str(self.store.root), "command": run["command"],
                          "environment": run_process_env(run),
                          "max_seconds": run["max_seconds"]}
                if run.get("engine") in magus.ENGINES:
                    launch["magus_run"] = {key:run[key] for key in ("engine", "environment_snapshot", "magus_runtime", "snapshots")}
                    modes={k:True for k in ('use_parallel','use_smfr','train_nep','binary_hull','ternary_hull','phase_hull','pressure_report','kim_variable_cell','stage_pool') if run.get('parameters',{}).get(k)}
                    if run.get('parameters',{}).get('native_plugin'):
                        modes.update(run['parameters'])
                        launch['environment']['AIMATTERLAB_NATIVE_REVIEW']=json.dumps(run['execution_check']['report']['native_operation'],sort_keys=True,allow_nan=False)
                    if run.get('parameters',{}).get('fit_plugin'):
                        modes.update({k:run['parameters'][k] for k in ('fit_plugin','model_device') if k in run['parameters']})
                        launch['environment']['AIMATTERLAB_FIT_REVIEW']=json.dumps(run['execution_check']['report']['potential_fit'],sort_keys=True,allow_nan=False)
                    if run.get('parameters',{}).get('dataset_plugin'):
                        modes.update({k:run['parameters'][k] for k in ('dataset_plugin','dataset_previous') if k in run['parameters']})
                        reviewed=run['execution_check']['report']['dataset_update']
                        launch['environment']['AIMATTERLAB_DATASET_REVIEW']=json.dumps(reviewed,sort_keys=True,allow_nan=False)
                    if run.get('parameters',{}).get('mtp_shared'):modes['mtp_shared']=run['parameters']['mtp_shared']
                    if run.get('parameters',{}).get('stage_chain'):modes['stage_chain']=run['parameters']['stage_chain']
                    if run.get('parameters',{}).get('external_backend'):
                        modes['external_backend']=run['parameters']['external_backend']
                        if 'model_device' in run['parameters']:modes['model_device']=run['parameters']['model_device']
                    if run.get('parameters',{}).get('kim_model'):modes['kim_model']=run['parameters']['kim_model']
                    if run.get('parameters',{}).get('chgnet_device'):modes['chgnet_device']=run['parameters']['chgnet_device']
                    if 'chgnet_device' in modes or magus.mattersim_gpu(run):modes['mode']=run.get('parameters',{}).get('mode','relax')
                    if modes:launch['magus_run']['parameters']=modes
                    if run['engine']=='magus.update':launch['magus_run']['update_build']={key:run['validation'][key] for key in ('driver_sha256','isolation_sha256')}
                with self.store.lock:
                    current = self.store.run(run["id"])
                    if current["status"] != "queued":
                        continue
                    if has_launch_evidence(current):
                        self.store.update(current, status="unknown",
                            launch_error="Existing launch evidence requires reconciliation; not resubmitted")
                        busy.append(current)
                        continue
                    # Authorization/hashing above can overlap a policy edit.
                    # The returned project may have worker-owned input roots
                    # added by the server, so compare its CAS revision only.
                    # A changed policy is reauthorized on the next tick, without
                    # reserving or starting anything from this stale snapshot.
                    current_project = self.store.get("project", current["project_id"])
                    if current_project.get("revision", 0) != project.get("revision", 0):
                        continue
                    if current.get("local_purpose") == "compute":
                        limits = current_project["policy"]["local_compute"]
                        launch["local_compute"] = True
                    if link.get('schema_version') == 2 and self.store.get('environment', current['environment_id']) != node['environment']:
                        raise ValueError('Confirmed registered environment changed')
                    current_busy = self.store.runs_by_status("running", "unknown")
                    if current.get("local_purpose") == "compute":
                        occupied = [row for row in current_busy if row["project_id"] == current["project_id"]]
                        # Unknown or pre-quota runs may still own the whole target.
                        if any("local_resources" not in row for row in occupied) or any(
                                sum(row["local_resources"][key] for row in occupied) + value > limits[key]
                                for key, value in current["local_resources"].items()):
                            continue
                    if ((allocated_gpu(current) is not None and any(allocated_gpu(value) == allocated_gpu(current) for value in current_busy)) or
                            sum(value["project_id"] == current["project_id"] for value in current_busy) + sum(
                                value.get("project_id") == current["project_id"]
                                for value in self.store.objects_by_status("cluster-run", "queued", "running", "unknown")) >= project["policy"]["max_concurrent"]):
                        continue
                    # This commit precedes every possible process creation. A
                    # crash at any later point cannot make this run dispatchable.
                    reserved = self.store.claim_launch(current,
                        {"schema": 1, "protocol_version": 2, "host": host_identity(), "token": token, "claimed_at": time.time(), "payload_sha256": launch_digest(launch)})
                    if reserved is None:
                        continue
                    run = reserved
                    claimed = True
                    busy.append(run)
                atomic_json(directory / "launch.json", launch)
                env = os.environ.copy()
                env["PYTHONPATH"] = str(WORKER_ROOT)
                process = subprocess.Popen([sys.executable, "-m", "studio_worker.runner", str(directory),
                                            "--store-root", str(self.store.root), "--run-id", run["id"], "--launch-claim", token],
                                           env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                           stderr=subprocess.DEVNULL, start_new_session=True)
                with self.store.lock:
                    current = self.store.run(run["id"])
                    if current.get("launch_claim", {}).get("token") != token or current["status"] in TERMINAL:
                        _terminate(process)
                        continue
                    self.processes[run["id"]] = process
                    observed = identity(process.pid)
                    self.store.update(current, status="running" if observed else "unknown", identity=observed, started_at=time.time(),
                        launch_error=None if observed else "Supervisor identity has not yet been confirmed")
            except Exception as exc:
                with self.store.lock:
                    current = self.store.run(run["id"])
                    if claimed and current["status"] not in TERMINAL and current.get("launch_claim", {}).get("token") == token:
                        self.store.compare_update(current, status="unknown", error=str(exc))
                    elif not claimed:
                        self.store.compare_update(baseline, status="failed", error=str(exc))

    def reconcile_run(self, run):
        directory = Path(run["directory"])
        # Adopt the detached supervisor's own identity after a worker crash in
        # Popen/identity persistence. Legacy identity files have no claim field.
        identity_file = directory / "identity.json"
        if not alive(run.get("identity")) and identity_file.is_file():
            try:
                observed = json.loads(identity_file.read_text(encoding="utf-8"))
                expected_claim = run.get("launch_claim", {}).get("token")
                if (isinstance(observed, dict) and all(key in observed for key in ("pid", "start", "boot")) and
                        (not expected_claim or observed.get("launch_claim") == expected_claim)):
                    observed = {key: observed[key] for key in ("pid", "start", "boot")}
                    if alive(observed):
                        with self.store.lock:
                            current = self.store.run(run["id"])
                            if current["status"] not in ("running", "unknown"):
                                return
                            run = self.store.update(current, identity=observed)
            except (OSError, ValueError, TypeError):
                # A bad identity must not hide an otherwise valid completion
                # receipt. Missing identity remains unknown, never re-launched.
                pass
        receipt = directory / "exit.json"
        if receipt.exists():
            fingerprint = _receipt_fingerprint(receipt)
            try:
                result = json.loads(receipt.read_text())
                if (not isinstance(result, dict) or type(result.get("exit_code")) is not int or
                        type(result.get("cancelled", False)) is not bool):
                    raise ValueError("Malformed run receipt")
                expected_claim = run.get("launch_claim", {}).get("token")
                if expected_claim and result.get("launch_claim") != expected_claim:
                    raise ValueError("Run receipt does not match its launch claim")
                if result.get("local_allocation_cleanup") == "unknown":
                    raise ValueError(result.get("reason") or "Local allocation cleanup is unconfirmed")
            except Exception as exc:
                # Preserve the unreadable receipt as evidence and stop retrying the
                # same corrupt bytes on every tick. A rewritten valid receipt is
                # processed on the next tick.
                if run.get("receipt_error") and run.get("receipt_fingerprint") == fingerprint:
                    return
                with self.store.lock:
                    self.store.compare_update(run, status="unknown", receipt_error="Unreadable run receipt: " + str(exc)[:200], receipt_fingerprint=fingerprint)
                return
            state = "failed" if result.get("reason") in ("time_limit", "cancellation_state_unavailable") else (
                "cancelled" if result.get("cancelled") else "succeeded" if result.get("exit_code") == 0 else "failed")
            completion = {}
            if run.get("engine") in magus.ENGINES and not result.get("reason") and not result.get("cancelled"):
                try:
                    completion = magus.completion(run, directory / "results", result["exit_code"], run_process_env(run))
                    state = 'succeeded' if completion['status']=='passed' else 'failed'
                except (OSError, TypeError, ValueError) as error:
                    completion = {"status":"failed", "message":str(error)[:1000]}
                    state = "failed"
            with self.store.lock:
                run = self.store.compare_update(run, status=state, exit=result,
                                                **({"output_validation":completion} if completion else {}), receipt_error=None, receipt_fingerprint=None, launch_error=None)
                if run is None:
                    return  # A concurrent state/evidence change is observed next tick.
            process = self.processes.pop(run["id"], None)
            if process:
                try:
                    process.wait(timeout=2)
                except Exception:
                    pass
            atomic_json(directory / "reproduction.json", run)
        elif alive(run.get("identity")):
            if run["status"] == "unknown":
                with self.store.lock:
                    self.store.compare_update(run, status="running", launch_error=None)
        elif time.time() - run.get("started_at", 0) > 2:
            if run["status"] != "unknown":
                with self.store.lock:
                    self.store.compare_update(run, status="unknown")

    def cluster_loop(self):
        delay, failures = 15, 0
        while not self.stop_event.wait(delay):
            try:
                self.clusters.tick()
                migrated = getattr(self, 'migrated_jobs', None)
                if migrated:
                    migrated.tick()
                if getattr(self, 'ssh_service_mode', False):
                    from studio_worker.tools.resource_tools import ResourceTools
                    ResourceTools(self).tick()
                    from studio_worker.tools.magus_child_service import tick as generation_tick
                    generation_tick(self)
                failures, delay = 0, 15
            except Exception:
                failures += 1
                delay = min(300, 15 * (2 ** min(failures, 4)))
                self.store.event(None, {"kind": "cluster", "error": "Remote monitor unavailable; retrying in %ss" % delay})

    def roadmap_loop(self):
        from studio_worker.workspace.roadmap_execution import RoadmapExecutions
        executions = RoadmapExecutions(self)
        while not self.stop_event.wait(0.5):
            try:
                executions.pump()
            except Exception as exc:
                self.store.event(None,{"kind":"roadmap","error":str(exc)[:2000]})

    def loop(self):
        ticks = 0
        while not self.stop_event.wait(0.3):
            try:
                self.tick()
                ticks += 1
            except Exception as exc:
                self.store.event(None, {"error": str(exc)})
            if ticks and ticks % 1000 == 0:
                try:
                    self.store.prune_events()
                except Exception:
                    pass

    def close(self):
        self.stop_event.set()
        # Keep ownership until in-flight scheduling and observations have finished.
        # Detached supervisors and submitted scheduler jobs retain their own lifetimes.
        for name in ("scheduler", "cluster_monitor", "roadmap_scheduler"):
            thread = getattr(self, name, None)
            if thread is not None:
                thread.join()
        with self.store.lock:
            setup_threads = list(getattr(self, "_resource_tool_workers", {}).values())
        for thread in setup_threads:
            thread.join()
        self.clusters.close()
        migrated = getattr(self, 'migrated_jobs', None)
        if migrated:
            migrated.close()
        if hasattr(self, "authority_lock"):
            self.authority_lock.close()
