"""RunsMixin: implementation extracted from the legacy Service API."""
from copy import deepcopy
import hashlib
import json
import os
import re
import secrets
import shutil
import time
from pathlib import Path, PurePosixPath
from studio_worker.tools.adapters import Adapter
from studio_worker.tools.preset_overlay import engine_overlay, provenance_record, validate_preset_overlay
from studio_worker.infrastructure.run_state import (RunIdempotencyConflict, RunRevisionConflict, has_observed_run_revision,
                                                    require_run_revision, wire_run_revision)
from studio_worker.infrastructure.upgrade_inventory import INTERRUPTED
from studio_worker.compute.run_rejection import run_preflight
from studio_worker.compute.local_resources import allocation, formal_check
from studio_worker.infrastructure.util import atomic_json, contained, digest

from studio_worker.tools import magus_adapter as magus

TERMINAL = ("succeeded", "failed", "cancelled")


def _reviewed_continuation(metadata, snapshots):
    metadata = deepcopy(metadata)
    hashes = {item["name"]: item["sha256"] for item in snapshots}
    if hashes.get("run.in") != metadata["input"]["sha256"]:
        metadata["velocity_initialization"] = "not_checked"
    if hashes.get("model.xyz") != metadata["checkpoint"]["sha256"]:
        metadata["checkpoint"]["source_name"] = None
        metadata["velocity_initialization"] = "not_checked"
    if "model.xyz" in hashes:
        metadata["checkpoint"]["sha256"] = hashes["model.xyz"]
    if "run.in" in hashes:
        metadata["input"]["sha256"] = hashes["run.in"]
    return metadata


class RunsMixin:
    def prepare(self, spec, *, _workflow_context=None, _review=None, _resume=None, _magus_restart=None):
        from studio_worker.compute.ssh_service import require_local_execution
        require_local_execution(self)
        spec = dict(spec)
        if "local_purpose" in spec or "id" in spec:
            raise ValueError("Local run identity and purpose are worker-owned")
        if {'magus_runtime','magus_restart','_magus_restart'} & set(spec):
            raise ValueError('MAGUS runtime snapshot and restart binding are worker-owned')
        if _magus_restart is not None:
            spec['magus_restart']=deepcopy(_magus_restart[0])
        if "preset_overlay_config" in spec:
            raise ValueError("Preset overlay config is worker-owned")
        overlay_raw = spec.pop("preset_overlay", None)
        validate_preset_overlay(overlay_raw)
        if overlay_raw is not None:
            spec["preset_overlay_config"] = overlay_raw
        overlay_provenance = provenance_record(overlay_raw, engine=spec.get("engine"))
        if overlay_provenance is not None:
            spec["preset_overlay"] = overlay_provenance
        if "continuation_metadata" in spec:
            raise ValueError("Continuation metadata is worker-owned")
        if set(spec) & {"action_revision", "revision_of", "review_changes", "review_edit_hash", "resume_request_hash",
                        "superseded_by", "launch_claim", "child_start_intent", "submit_attempted", "job_id",
                        "cancel_requested", "cancellation"}:
            raise ValueError("Run action state is worker-owned")
        if _review is not None:
            review_parent, review_changes, edit_hash = _review
            spec["revision_of"] = review_parent["id"]
        resume_request_hash, resume_hashes = _resume if _resume is not None else (None, {})
        if set(spec) & {'studio_workflow_binding', 'workflow_execution_id', 'workflow_step_id', 'workflow_context', 'workflow_directory', '_workflow_context'}:
            raise PermissionError('Workflow run binding is worker-owned')
        if _workflow_context is not None:
            from studio_worker.workspace.tool_workflows import prepare_binding
            spec['studio_workflow_binding'] = prepare_binding(self, _workflow_context, spec)
        for key in ("project_id", "environment_id", "engine", "inputs", "gpu", "max_seconds", "idempotency_key"):
            if key not in spec:
                raise ValueError("Missing " + key)
        if not isinstance(spec["idempotency_key"], str) or not 1 <= len(spec["idempotency_key"]) <= 128:
            raise ValueError("Bounded idempotency_key required")
        if 'magus_input_manifest' in spec:
            raise ValueError('The project manifest receipt is worker-owned')
        if 'input_manifest' in spec:
            if spec['engine'] not in magus.ENGINES or spec['inputs'] != {} or _workflow_context or _magus_restart:
                raise ValueError('Use either a project manifest or individual inputs for an independent MAGUS draft')
            project = self.store.get('project', spec['project_id'])
            policy = project['policy']
            if project.get('authoring_only') or spec['engine'] not in policy['engines'] or spec['environment_id'] not in policy['environments']:
                raise PermissionError('Authorize this MAGUS operation and environment in the compute project first')
            from studio_worker.tools.magus_project_inputs import load
            spec['inputs'], manifest_receipt = load(spec.pop('input_manifest'), [*policy['input_roots'], self.root/'projects'/project['id']/'inputs'])
            spec['magus_input_manifest'] = manifest_receipt
        if not isinstance(spec["inputs"], dict) or (not spec["inputs"] and spec["engine"] not in ("magus.doctor", *("magus."+name for name in magus.utilities.NO_INPUTS))):
            raise ValueError("Explicit inputs required")
        is_magus = spec['engine'] in magus.ENGINES
        if is_magus and (spec.get('parent_run') and _magus_restart is None or _workflow_context is not None and spec['studio_workflow_binding'].get('schema_version') != 2):
            raise ValueError('Use the dedicated interrupted-search resume action or a confirmed file-based workflow')
        spec["max_seconds"] = int(spec["max_seconds"])
        request_hash = hashlib.sha256(json.dumps(spec, sort_keys=True).encode()).hexdigest()
        with self.store.lock:
            project, environment = self.authorize(spec)
            requested = allocation(project["policy"], spec)
            if spec.get("workflow_id"):
                workflow = self.store.get("workflow", spec["workflow_id"])
                if workflow["project_id"] != project["id"]: raise PermissionError("Workflow belongs to another project")
                if workflow.get('schema_version') == 2 and _workflow_context is None: raise PermissionError('Tool-group workflows require the worker-owned step preparation route')
            previous = self.store.by_key(spec["project_id"], spec["idempotency_key"])
            if previous:
                existing_resume = previous.get("resume_request_hash")
                same_request = (existing_resume == resume_request_hash if existing_resume and resume_request_hash
                                else previous["request_hash"] == request_hash)
                if not same_request:
                    raise RunIdempotencyConflict("Idempotency key already used for a different request")
                return previous
            roots = list(project["policy"]["input_roots"]) + [str(self.root / "projects" / project["id"] / "inputs")]
            if (spec.get("studio_workflow_binding") or {}).get("schema_version")==2:
                # prepare_binding matched this exact server-created spec and invocation.
                roots.extend(spec["inputs"].values())
            if spec.get("parent_run"):
                continuation_parent = self.store.run(spec["parent_run"])
                if continuation_parent["project_id"] != project["id"] or continuation_parent["status"] not in TERMINAL:
                    raise PermissionError("Invalid continuation parent")
                roots.append(continuation_parent["directory"])
            inherited_inputs = {}
            if _review is not None:
                if review_parent["project_id"] != project["id"] or review_parent["status"] not in ("draft", "ready"):
                    raise PermissionError("Only an unsubmitted run in the same project can be revised")
                roots.append(review_parent["directory"])
                simulation = Path(review_parent["directory"]) / "simulation"
                inherited_inputs = {asset["name"]: asset for asset in review_parent["snapshots"]
                                    if spec["inputs"].get(asset["name"]) == str(simulation / asset["name"])}
            command = Adapter(spec["engine"]).prepare(spec, environment)
            magus_runtime = magus.run_identity(environment,spec) if spec["engine"] in magus.ENGINES else None
            overlay_entry = engine_overlay(spec.get("preset_overlay_config"), spec["engine"])
            overlay_script = overlay_entry.get("script") if isinstance(overlay_entry, dict) else None
            from studio_worker.infrastructure.util import stable_file_snapshot
            executable = Path(command[0]).resolve()
            executable_snapshot = {"path":command[0], "resolved_path":str(executable), **stable_file_snapshot(executable)}
            from studio_worker.workspace.private_lineage import propagate,check_producer,versions_for
            selected_paths=[]
            for input_name,input_source in spec['inputs'].items():
                self.input_name(input_name);candidate=contained(input_source,roots)
                if not candidate.is_file():raise ValueError('Input unavailable: '+input_name)
                selected_paths.append(str(candidate))
            check_producer(self,spec)
            private_entries=propagate(self,selected_paths,project['id'])
            private_versions=versions_for(self,selected_paths)
            if (spec.get("studio_workflow_binding") or {}).get("schema_version")==2:
                from studio_worker.workspace.roadmap_execution import records
                state,_,node,_ = records(self,_workflow_context)
                for ref in node["inputs"].values():
                    for version in state.get("initial_private_versions",{}).get(ref["resource"],[]):
                        if version not in private_versions: private_versions.append(version)
                        if version["entry_id"] not in private_entries: private_entries.append(version["entry_id"])
            identifier = secrets.token_hex(12)
            prefix = spec.get("directory_name", "")
            if prefix and (not isinstance(prefix, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", prefix)):
                raise ValueError("Invalid scoped working directory name")
            if _workflow_context is not None:
                from studio_worker.workspace.tool_workflows import run_directory
                directory = run_directory(self, _workflow_context, identifier)
            else:
                directory = self.root / "runs" / ((prefix+"-" if prefix else "")+identifier)
            (directory / "simulation").mkdir(parents=True)
            (directory / "results").mkdir()
            snapshots = []
            persisted = False
            try:
                seeded_search = spec['engine']=='magus.search' and bool(spec.get('parameters',{}).get('stage_chain'))
                if seeded_search:
                    from studio_worker.tools.magus_search_seeds import LIMIT as seed_budget
                    seed_remaining = seed_budget
                for name, source in spec["inputs"].items():
                    self.input_name(name)
                    path = contained(source, roots)
                    if not path.is_file():
                        raise ValueError("Input unavailable: " + name)
                    destination = directory / "simulation" / name
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    (directory / "results" / name).parent.mkdir(parents=True, exist_ok=True)
                    if is_magus:
                        limit = magus.input_byte_limit(name)
                        stage_seed = seeded_search and name.startswith('Seeds/')
                        if stage_seed:limit=min(limit,seed_remaining)
                        if _magus_restart and name in _magus_restart[0]['files']:
                            limit=128*1024*1024 if name.endswith('.traj') else 16*1024*1024
                        if path.stat().st_size > limit:
                            raise ValueError('MAGUS input exceeds the byte budget: ' + name)
                        with path.open('rb') as source_file, destination.open('xb') as staged:
                            remaining = limit
                            while block := source_file.read(min(1024 * 1024, remaining + 1)):
                                remaining -= len(block)
                                if remaining < 0:
                                    raise ValueError('MAGUS input exceeds the byte budget: ' + name)
                                staged.write(block)
                        if stage_seed:seed_remaining-=limit-remaining
                    else:
                        shutil.copyfile(path, destination)
                    shutil.copyfile(destination, directory / "results" / name)
                    snapshot = {"name": name, "source": str(path), "sha256": digest(destination),
                                "size": destination.stat().st_size}
                    if name in inherited_inputs and snapshot["sha256"] != inherited_inputs[name]["sha256"]:
                        raise ValueError("Reviewed input snapshot changed: " + name)
                    if name in resume_hashes:
                        expected, message = resume_hashes[name]
                        if snapshot["sha256"] != expected:
                            raise ValueError(message + ": " + name)
                    snapshots.append(snapshot)
                    if is_magus: destination.chmod(0o444)
                if _magus_restart and {s['name']:s['sha256'] for s in snapshots}!=_magus_restart[1]:
                    raise ValueError('MAGUS parent inputs or checkpoint changed while freezing the new draft')
                if isinstance(overlay_script, dict) and overlay_script.get("filename") and overlay_script["filename"] not in spec["inputs"]:
                    script_name = overlay_script["filename"]
                    self.input_name(script_name)
                    script_dst = directory / "simulation" / script_name
                    script_dst.parent.mkdir(parents=True, exist_ok=True)
                    (directory / "results" / script_name).parent.mkdir(parents=True, exist_ok=True)
                    script_bytes = overlay_script["content"].encode("utf-8")
                    script_dst.write_bytes(script_bytes)
                    (directory / "results" / script_name).write_bytes(script_bytes)
                    snapshots.append({"name": script_name, "source": "preset-overlay:" + spec["engine"],
                                      "sha256": digest(script_dst), "size": script_dst.stat().st_size})
                check_fresh_gpumd = spec["engine"] in ("gpumd.md", "gpumd.sampling") and not spec.get("parent_run")
                input_contract = (Adapter(spec["engine"]).input_contract(spec, directory / "simulation")
                                  if spec["engine"] == "gpumd.neb" or check_fresh_gpumd else None)
                run = {**spec, "id": identifier, "name": spec.get("name", spec["engine"]),
                       "request_hash": request_hash, "status": "draft", "validation": {"status": "not_run"},
                       "directory": str(directory), "snapshots": snapshots, "command": command,
                       "executable_snapshot":executable_snapshot,
                       **({"private_cv_entries":private_entries} if private_entries else {}),
                        **({"magus_runtime": magus_runtime} if magus_runtime is not None else {}),
                       **({"input_contract":input_contract} if input_contract is not None else {}),
                       "private_cv_versions":private_versions,
                       "seed": spec.get("parameters",{}).get("seed"),
                       "seed_note": "See immutable engine inputs; unspecified RNG defaults are not inferred",
                       "created_at": time.time(), "updated_at": time.time(), "action_revision": 0,
                       "environment_snapshot": environment, "identity": None}
                run["local_purpose"] = "compute" if requested else "test"
                if requested:
                    run["local_resources"] = requested
                if _review is not None:
                    run.update(review_changes=review_changes, review_edit_hash=edit_hash)
                    if review_parent.get("continuation_metadata"):
                        run["continuation_metadata"] = _reviewed_continuation(review_parent["continuation_metadata"], snapshots)
                if resume_request_hash is not None:
                    run["resume_request_hash"] = resume_request_hash
                    if run["engine"] in ("gpumd.md", "gpumd.sampling"):
                        run["continuation_metadata"] = self._gpumd_continuation(run)
                for snapshot in snapshots:
                    (directory / "simulation" / snapshot["name"]).chmod(0o444)
                atomic_json(directory / "reproduction.json", run)
                if _review is None:
                    self.store.add_run(run)
                else:
                    self.store.add_run(run, supersede=review_parent)
                persisted = True
                if spec.get("workflow_id") and _workflow_context is None:
                    workflow=self.store.get("workflow",spec["workflow_id"])
                    workflow["run_ids"].append(run["id"])
                    self.store.put("workflow",workflow)
                return run
            except Exception:
                # A new workflow intent may already have a durable run row. Preserve its
                # directory for exact by-key reconciliation; never erase unknown evidence.
                if _workflow_context is None and not persisted:
                    durable = self.store.by_key(spec["project_id"], spec["idempotency_key"])
                    if durable is None or durable["id"] != identifier:
                        if os.name == "nt":
                            # Windows cannot unlink read-only files, even in a discarded candidate.
                            for snapshot in snapshots:
                                path = directory / "simulation" / snapshot["name"]
                                if path.is_file() and path.resolve() == path:
                                    path.chmod(0o644)
                        shutil.rmtree(directory)
                raise

    def revise(self, identifier, changes, edits, *, expected_revision=None):
        from studio_worker.compute.launch_protocol import has_launch_evidence
        with self.store.lock:
            parent = self.store.run(identifier)
            if parent.get('magus_restart'):
                raise ValueError('Review and submit the frozen MAGUS restart draft; changing its checkpoint or calculator requires a new search')
            if parent.get("studio_workflow_binding"):
                raise PermissionError("Use the owning workflow to review a bound invocation")
            allowed = ("name","engine","environment_id","gpu","max_seconds","inputs","parameters","local_resources")
            spec = {k:parent[k] for k in ("project_id",*allowed) if k in parent}
            if any(k not in allowed and k != "idempotency_key" for k in changes):
                raise ValueError("Unsupported review field")
            spec.update({k:v for k,v in changes.items() if k in allowed})
            # Continuation ancestry is worker-owned, never a renderer review field.
            if parent.get("parent_run"):
                spec["parent_run"] = parent["parent_run"]
            idempotency_key = changes.get("idempotency_key") or f"revise-{identifier}-{secrets.token_hex(6)}"
            changes_record = {**changes, "idempotency_key": idempotency_key}
            spec.update(origin=parent.get("origin","desktop"), idempotency_key=idempotency_key)
            if not isinstance(edits,dict):
                raise ValueError("Explicit text edits required")
            prepared = self.store.by_key(spec["project_id"], spec["idempotency_key"])
            edit_hash = hashlib.sha256(json.dumps(edits, sort_keys=True).encode()).hexdigest()
            if prepared:
                if prepared.get("revision_of") == identifier and (
                        "review_changes" not in prepared or "review_edit_hash" not in prepared):
                    raise ValueError(f"Incomplete legacy review receipt for {prepared['id']}; compare its frozen "
                                     f"inputs with original {identifier} before explicitly choosing a draft")
                if prepared.get("revision_of") != identifier or prepared.get("review_changes") != changes_record or prepared.get("review_edit_hash") != edit_hash:
                    raise RunIdempotencyConflict("Idempotency key already used for different reviewed inputs")
                self.authorize(prepared)
                if parent.get("superseded_by") != prepared["id"]:
                    # A pre-atomic worker could persist the review receipt and stop before retiring its parent.
                    if parent["status"] not in ("draft", "ready") or has_launch_evidence(parent) or parent.get("superseded_by"):
                        raise ValueError("Original run changed after the saved review; inspect both run records")
                    if self.store.compare_update(parent, status="cancelled", superseded_by=prepared["id"],
                                                 cancel_reason="review_revision") is None:
                        raise ValueError("The original draft changed during review; reload its current state")
                return prepared
            require_run_revision(parent, expected_revision)
            if parent["status"] not in ("draft", "ready") or has_launch_evidence(parent) or parent.get("superseded_by"):
                raise RunRevisionConflict("Submitted inputs cannot be revised; open the current draft")
            inputs = dict(spec["inputs"])
            simulation = Path(parent["directory"]) / "simulation"
            for name in inputs:
                if inputs[name] == parent["inputs"].get(name) or inputs[name] == f"{parent['directory']}/simulation/{name}":
                    inputs[name] = str(simulation / name)
            staging = self.root / "projects" / parent["project_id"] / "inputs" / ("review-"+secrets.token_hex(12))
            retained = False
            try:
                for name,content in edits.items():
                    self.input_name(name)
                    if name not in inputs or not isinstance(content,str) or len(content.encode()) > 2*1024*1024:
                        raise ValueError("Invalid reviewed text input")
                    target = staging / name
                    target.parent.mkdir(parents=True,exist_ok=True)
                    target.write_text(content,encoding="utf-8")
                    inputs[name] = str(target)
                spec["inputs"] = inputs
                run = self.prepare(spec, _review=(parent, changes_record, edit_hash))
                retained = True
                return run
            finally:
                if not retained and staging.exists():
                    durable = self.store.by_key(parent["project_id"], idempotency_key)
                    if not durable or not any(staging in Path(source).parents for source in durable["inputs"].values()):
                        shutil.rmtree(staging)

    def verify_snapshot(self, run):
        if run["engine"] in magus.ENGINES:
            current = self.store.get("environment", run["environment_id"])
            if current != run["environment_snapshot"]:
                raise ValueError("MAGUS environment registration changed; prepare a new reviewed run")
            magus.verify_runtime(run)
        executable = run.get("executable_snapshot")
        if executable:
            from studio_worker.infrastructure.util import stable_file_snapshot
            current = Path(run["command"][0]).resolve()
            if str(current) != executable['resolved_path'] or stable_file_snapshot(current)['sha256'] != executable['sha256']:
                raise ValueError("Prepared executable changed; create a new attempt with the current environment")
        for asset in run["snapshots"]:
            for folder in ("simulation", "results"):
                path = Path(run["directory"]) / folder / asset["name"]
                if not path.is_file() or digest(path) != asset["sha256"]:
                    raise ValueError("Input changed after preparation: " + asset["name"])

    def validate(self, identifier, *, _workflow_context=None):
        from studio_worker.compute.ssh_service import require_local_execution
        with self.store.lock:
            with run_preflight():
                require_local_execution(self)
                run = self.store.run(identifier)
                if run.get('studio_workflow_binding'):
                    from studio_worker.workspace.tool_workflows import assert_bound_run
                    assert_bound_run(self, run, _workflow_context, 'validating')
                if run["status"] not in ("draft", "ready"):
                    raise ValueError("Only an unsubmitted run can be validated")
                self.authorize(run)
                if identifier in self.submission_checks:
                    raise RunRevisionConflict("Submission checks are already in progress for this run")
            self.store.update(run, status="validating")
        try:
            self.verify_snapshot(run)
            key = json.dumps({"engine":run["engine"], "environment":run["environment_snapshot"]}, sort_keys=True)
            current_probe = None
            if run["engine"] == "pydyn.md" or key not in self.provenance:
                try:
                    current_probe = (formal_check("probe", run, self.root)
                                     if run.get("local_purpose") == "compute" else
                                     Adapter(run["engine"]).probe(run["environment_snapshot"]))
                except Exception as exc:
                    current_probe = {"status":"blocked", "error":str(exc)}
                self.provenance[key] = current_probe
            self.store.update(run, provenance=current_probe if run["engine"] == "pydyn.md" else self.provenance[key])
            from studio_worker.tools.cell_derivative_contract import derive as derive_cell_contract
            contract=derive_cell_contract(self,run)
            self.verify_snapshot(run)
            options = {"cell_derivative_contract": contract}
            if run["engine"] == "pydyn.md":
                # Reuse only this invocation's fresh observation, never cached provenance.
                options["probe_report"] = current_probe
            report = (formal_check("validate", run, self.root, options)
                      if run.get("local_purpose") == "compute" else
                      Adapter(run["engine"]).validate(run, run["environment_snapshot"], Path(run["directory"]) / "results", **options))
            if run.get('studio_workflow_binding'):
                with self.store.lock:
                    assert_bound_run(self, run, _workflow_context, 'validating')
                    self.store.update(run, status="ready", validation=report)
            else:
                self.store.update(run, status="ready", validation=report)
        except Exception as exc:
            self.store.update(run, status="draft", validation={"status": "failed", "message": str(exc)})
        atomic_json(Path(run["directory"]) / "validation.json", run["validation"])
        return run

    def submit(self, identifier, *, expected_revision=None, _workflow_context=None):
        from studio_worker.compute.ssh_service import require_local_execution
        with run_preflight(), self.store.lock:
            require_local_execution(self)
            run = self.store.run(identifier)
            self.authorize(run)
            if run.get("superseded_by") and has_observed_run_revision(expected_revision):
                raise RunRevisionConflict("This run was superseded; review the current draft")
            if run["status"] in ("queued", "running", "unknown", INTERRUPTED, *TERMINAL):
                return run
            require_run_revision(run, expected_revision)
            if run.get('studio_workflow_binding'):
                from studio_worker.workspace.tool_workflows import assert_bound_run
                assert_bound_run(self, run, _workflow_context, 'submitting')
            if run["status"] not in ("draft", "ready"):
                raise ValueError("Only an unsubmitted input snapshot can be submitted")
            if identifier in self.submission_checks:
                raise RunRevisionConflict("Submission checks are already in progress for this run")
            self.verify_snapshot(run)
            if run["engine"] in ("gpumd.md", "gpumd.sampling") and run.get("parent_run"):
                Adapter(run["engine"]).input_contract(run, Path(run["directory"]) / "simulation")
            self.submission_checks.add(identifier)
        try:
            return self._submit_checked(run, _workflow_context)
        finally:
            with self.store.lock:
                self.submission_checks.remove(identifier)

    def _submit_checked(self, run, workflow_context):
        identifier = run["id"]
        try:
            report = (formal_check("execution", run, self.root)
                      if run.get("local_purpose") == "compute" else
                      Adapter(run["engine"]).execution_check(run, run["environment_snapshot"], Path(run["directory"]) / "results"))
            check = {"status":"passed", "required":True, "checked_at":time.time(), "report":report}
        except Exception as exc:
            with run_preflight(), self.store.lock:
                current = self.store.run(identifier)
                require_run_revision(current, wire_run_revision(run.get("action_revision", 0)))
                if current["status"] in ("draft", "ready"):
                    self.store.update(current, execution_check={"status":"failed", "required":True,
                                                               "message":str(exc), "checked_at":time.time()})
                raise
        with self.store.lock:
            with run_preflight():
                current = self.store.run(identifier)
                require_run_revision(current, wire_run_revision(run.get("action_revision", 0)))
                if current.get('studio_workflow_binding'):
                    from studio_worker.workspace.tool_workflows import assert_bound_run
                    assert_bound_run(self, current, workflow_context, 'submitting')
                self.authorize(current)
                self.verify_snapshot(current)
            return self.store.update(current, status="queued", submit_attempted=True, execution_check=check)

    def cancel(self, identifier, *, require_known=False, expected_revision=None):
        with self.store.lock:
            with run_preflight():
                run = self.store.run(identifier)
                self.authorize(run, execution=False)
                if run['status'] == INTERRUPTED:
                    return run
                if run.get("cancel_requested"):
                    previous = run.get("cancellation") or {}
                    if (not has_observed_run_revision(expected_revision) or previous.get("signal_sent") is not False or
                            wire_run_revision(previous.get("requested_revision")) == expected_revision or
                            run.get("launch_claim") or run["status"] in TERMINAL):
                        return run
                require_run_revision(run, expected_revision)
                if require_known and run['status'] not in ('queued', 'running'):
                    raise ValueError('Original run status does not confirm a cancellable job')
                from studio_worker.compute.launch_protocol import has_launch_evidence
                launched = run["status"] == "queued" and has_launch_evidence(run)
                if launched and require_known:
                    raise ValueError('Queued run launch evidence requires reconciliation')
            if run["status"] == "queued" and not launched:
                return self.store.update(run, status="cancelled", cancel_requested=True)
            if run["status"] not in ("queued", "running", "unknown"):
                return run
            # Commit the request before signaling. A lost reply cannot cause a
            # second signal. A claimed supervisor also observes this intent.
            requested = {"status": "requested", "signal_sent": None, "requested_revision": run.get("action_revision", 0)}
            changes = {"cancel_requested": True, "cancellation": requested}
            if run["status"] == "queued":
                changes["status"] = "unknown"
            self.store.update(run, **changes)
            try:
                signalled = bool(Adapter(run["engine"]).cancel(run))
            except ProcessLookupError:
                signalled = False
            except Exception:
                self.store.update(run, cancellation={**requested, "status": "unconfirmed",
                    "message": "Cancellation acknowledgement is unavailable. Read the original run status."})
                raise
            if not signalled and not run.get("launch_claim"):
                return self.store.update(run, cancellation={**requested, "status": "unconfirmed", "signal_sent": False,
                    "message": "Run state is retained for reconciliation; process identity is unknown and no signal was sent."})
            return self.store.update(run, cancellation={**requested, "signal_sent": signalled,
                "message": "Cancellation is recorded; process completion has not yet been confirmed."})

    def resolve_unknown(self, identifier):
        """Human recovery only: never infer completion from missing process files."""
        from studio_worker.compute.launch_protocol import recovery_proof
        run = self.store.run(identifier)
        self.authorize(run, execution=False)
        if run["status"] == "unknown":
            self.reconcile_run(run)
        with self.store.database_access():
            try:
                # Shared with the supervisor's final check AND child creation.
                # Once committed terminal, any late supervisor is fenced out.
                self.store.db.execute("BEGIN IMMEDIATE")
                run = self.store.run(identifier)
                # Project authorization may have changed during the initial observation.
                self.authorize(run, execution=False)
                if run["status"] in (*TERMINAL, INTERRUPTED):
                    self.store.db.commit()
                    return run
                if run["status"] != "unknown":
                    return self.store.update(run, reconciliation={"status": "blocked", "reason": "run_still_active",
                        "message": "The supervisor is still active; request cancellation and wait for its receipt.", "checked_at": time.time()})
                try:
                    proven, reason, message = recovery_proof(run)
                except (OSError, ValueError, TypeError, KeyError, AttributeError):
                    proven, reason, message = False, "evidence_unreadable", "Launch evidence could not be verified; the run remains unknown."
                changes = {"reconciliation": {"status": "resolved" if proven else "blocked", "reason": reason,
                                               "message": message, "checked_at": time.time()}}
                if proven:
                    changes.update(status="cancelled", cancel_requested=True, launch_error=None)
                return self.store.update(run, **changes)
            except Exception:
                self.store.db.rollback()
                raise

    @staticmethod
    def _gpumd_continuation(run):
        snapshots = {item["name"]: item for item in run["snapshots"]}
        actual_input = (Path(run["directory"])/"simulation"/"run.in").read_text()
        no_velocity_command = not any(line.split("#")[0].strip().startswith("velocity")
                                      for line in actual_input.splitlines())
        return {"schema": "gpumd-continuation-v1", "parent_run": run["parent_run"],
                "parameter_scope": "inherited_unverified",
                "checkpoint": {"input": "model.xyz", "source_name": "restart.xyz",
                    "sha256": snapshots["model.xyz"]["sha256"], "has_velocities": None,
                    "velocity_status": "not_checked"},
                "input": {"name": "run.in", "sha256": snapshots["run.in"]["sha256"]},
                "velocity_initialization": "no_velocity_command" if no_velocity_command else "not_checked"}

    def resume(self, identifier, parameters, *, expected_revision=None):
        from studio_worker.compute.ssh_service import require_local_execution
        require_local_execution(self)
        parameters = dict(parameters)
        key = parameters.get("idempotency_key")
        if not isinstance(key, str) or not 1 <= len(key) <= 128:
            raise ValueError("Bounded idempotency_key required")
        resume_request_hash = hashlib.sha256(json.dumps([identifier, parameters], sort_keys=True).encode()).hexdigest()
        with self.store.lock:
            run = self.store.run(identifier)
            project, _ = self.authorize(run)
            if run['engine']=='magus.search':
                from studio_worker.tools.magus_restart import resume as resume_magus
                require_run_revision(run, expected_revision)
                return resume_magus(self,run,parameters)
            existing = self.store.by_key(run["project_id"], key)
            if existing and existing.get("resume_request_hash"):
                if existing["resume_request_hash"] != resume_request_hash:
                    raise RunIdempotencyConflict("Idempotency key already used for a different request to continue a run")
                return existing
            require_run_revision(run, expected_revision)
            if run["status"] not in TERMINAL or run.get("superseded_by"):
                raise ValueError("A continuation requires a terminal parent")
        directory = Path(run["directory"])
        inherited_paths = {item["name"]: str(directory / "simulation" / item["name"]) for item in run["snapshots"]}
        inputs = dict(inherited_paths)
        results = directory / "results"
        paired_hashes = {}
        names = parameters.get("checkpoint_files", [])
        for name in names:
            self.input_name(name)
            path = contained(results/name,[results])
            if not path.is_file():
                raise ValueError("Checkpoint unavailable")
            inputs[name] = str(path)
        if run["engine"] == "hotpp.train":
            checkpoint = parameters.get("checkpoint")
            if checkpoint not in inputs or checkpoint not in names:
                raise ValueError("Select an actual HotPP checkpoint")
            inputs["resume.ckpt"] = inputs.pop(checkpoint)
            parameters["checkpoint"] = "resume.ckpt"
            continuation = parameters.get("continuation_config")
            if not continuation:
                raise ValueError("Supply continuation_config with explicit additional training limits")
            inputs["input.yaml"] = str(contained(continuation,project["policy"]["input_roots"]))
        elif run["engine"] in ("gpumd.md","gpumd.sampling"):
            if "restart.xyz" not in names:
                raise ValueError("GPUMD continuation requires restart.xyz")
            continuation = parameters.get("continuation_run_in")
            if not continuation:
                raise ValueError("Supply continuation_run_in explicitly; no implicit velocity or thermostat reset")
            target = contained(continuation, project["policy"]["input_roots"])
            if any(line.split("#")[0].strip().startswith("velocity") for line in target.read_text().splitlines()):
                raise ValueError("Continuation input must preserve restart velocities")
            if run["engine"] == "gpumd.sampling" and run["parameters"]["mode"] != "static":
                raise ValueError("History-dependent GPUMD sampling requires an explicit workflow with its independent restart contract")
            inputs["run.in"] = str(target)
            inputs["model.xyz"] = inputs.pop("restart.xyz")
        elif run["engine"].startswith("pydyn."):
            continuation = parameters.get("continuation_script")
            if not continuation or not names:
                raise ValueError("Supply an explicit continuation_script and checkpoint files")
            inputs["run.py"] = str(contained(continuation,project["policy"]["input_roots"]))
            if run["engine"] == "pydyn.sampling":
                manifest_name = parameters.get("paired_manifest")
                if manifest_name not in names:
                    raise ValueError("Explicit paired_manifest required")
                manifest_bytes = Path(inputs[manifest_name]).read_bytes()
                manifest = json.loads(manifest_bytes)
                if manifest.get("schema") != "pydyn-pygas-pair-v1":
                    raise ValueError("Unknown paired checkpoint schema")
                paired_hashes[manifest_name] = hashlib.sha256(manifest_bytes).hexdigest()
                for entry in manifest["files"].values():
                    name = str(PurePosixPath(manifest_name).parent / entry["path"])
                    self.input_name(name)
                    target = contained(results/name,[results])
                    if paired_hashes.setdefault(name, entry["sha256"]) != entry["sha256"]:
                        raise ValueError("Paired checkpoint hash mismatch")
                    inputs[name] = str(target)
        else:
            raise ValueError("This engine does not declare a checkpoint continuation")
        spec = {key:run[key] for key in ("project_id","environment_id","engine","gpu","max_seconds")}
        if "local_resources" in run:
            spec["local_resources"] = run["local_resources"]
        child_parameters = deepcopy({**run.get("parameters",{}),**parameters})
        gpumd = run["engine"] in ("gpumd.md", "gpumd.sampling")
        if gpumd:
            for group, derived_field in (("structure", "has_initial_velocities"),
                                         ("dynamics", "velocity_initialization_temperature_K")):
                if isinstance(child_parameters.get(group), dict):
                    child_parameters[group].pop(derived_field, None)
        spec.update(inputs=inputs,parameters=child_parameters,
            parent_run=run["id"],name=run["name"]+" → continuation",idempotency_key=key)
        resume_hashes = {
            item["name"]: (item["sha256"], "Inherited continuation input snapshot changed")
            for item in run["snapshots"] if inputs.get(item["name"]) == inherited_paths[item["name"]]
        }
        resume_hashes.update((name, (expected, "Paired checkpoint hash mismatch")) for name, expected in paired_hashes.items())
        return self.prepare(spec, _resume=(resume_request_hash, resume_hashes))
