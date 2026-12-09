"""RegistrationsMixin: implementation extracted from the legacy Service API."""
import secrets
import time
from pathlib import Path
from studio_worker.tools.adapters import LEGACY_ENGINES, SUPPORTED_ENGINES, allocated_gpu
from studio_worker.infrastructure.util import leaf


def _gpu_id(value):
    return type(value) is int and 0 <= value < 2**53


def _gpu_ids(value):
    return isinstance(value, list) and all(_gpu_id(gpu) for gpu in value)


class RegistrationsMixin:
    def register_project(self, value):
        with self.store.lock:
            return self._register_project(value)

    def _register_project(self, value):
        value = dict(value)
        if not value.get("name"):
            raise ValueError("Project name required")
        value.setdefault("id", secrets.token_hex(8))
        leaf(value["id"])
        if value["id"].startswith("workflow-scope-") or "conversation_scope" in value:
            scope = value.get("conversation_scope")
            fields = {"id", "name", "policy", "conversation_scope"}
            if set(value) != fields or not value["id"].startswith("workflow-scope-") or not isinstance(scope, dict) or not scope.get("owner") or not scope.get("workflow"):
                raise ValueError("A desktop conversation scope is required")
            try:
                previous = self.store.get("project", value["id"])
            except ValueError:
                previous = None
            if previous is not None:
                if any(previous.get(field) != value[field] for field in fields):
                    raise PermissionError("The original conversation deployment scope is immutable")
                return previous
        policy = value.setdefault("policy", {})
        for key, default in {"engines": list(LEGACY_ENGINES), "gpus": [0], "max_seconds": 3600,
                             "max_concurrent": 1, "input_roots": [], "environments": []}.items():
            policy.setdefault(key, default)
        if not policy["input_roots"] or any(not Path(p).is_absolute() for p in policy["input_roots"]):
            raise ValueError("Explicit absolute input roots required")
        from studio_worker.compute.local_resources import local_policy
        local_policy(policy)
        if not _gpu_ids(policy["gpus"]):
            raise ValueError("GPU IDs must be a list of nonnegative integers within the safe integer range")
        site_default = (policy["max_seconds"] is None and value.get("conversation_scope") and policy.get("clusters") and not policy["environments"])
        if (not site_default and (type(policy["max_seconds"]) is not int or policy["max_seconds"] <= 0)) or int(policy["max_concurrent"]) <= 0:
            raise ValueError("Resource limits must be positive")
        if not site_default:
            policy["max_seconds"] = int(policy["max_seconds"])
        policy["max_concurrent"] = int(policy["max_concurrent"])
        from studio_worker.compute.bound_cluster import private_engine
        if any(e not in SUPPORTED_ENGINES and not private_engine(e) for e in policy["engines"]):
            raise ValueError("Unsupported engine authorization")
        self.clusters.validate_project_policies(value)
        return self.store.put("project", value)

    def register_environment(self, value, *, _verified_magus=False):
        with self.store.lock:
            return self._register_environment(value, _verified_magus=_verified_magus)

    def _register_environment(self, value, *, _verified_magus=False):
        value = dict(value)
        if not _verified_magus and (set(value) & {"magus_source", "magus_registered_runtime", "magus_observed_modules", "magus_vasp", "magus_trainer", "magus_qe", "magus_lammps", "magus_dftb", "magus_programs"} or str(value.get("id", "")).startswith("magus-") or "magus" in (value.get("executables") or {})):
            raise PermissionError("Use the reviewed MAGUS environment verification route")
        draft_id=value.pop('setup_draft_id',None)
        draft=None
        if draft_id is not None:
            leaf(draft_id)
            draft=self.store.get('environment-draft',draft_id)
            if draft.get('status')!='draft':raise ValueError('This setup proposal has already been saved; read the current registered environment')
        if not value.get("name") or not isinstance(value.get("executables"), dict):
            raise ValueError("Environment name and absolute executable paths required")
        for path in [*value["executables"].values(), *value.get("repositories", {}).values(), *value.get("skills", {}).values()]:
            if not Path(path).is_absolute():
                raise ValueError("Environment paths must be absolute Linux paths")
        value.setdefault("id", secrets.token_hex(8))
        leaf(value["id"])
        value["provider"] = "ssh" if getattr(self, 'ssh_service_mode', False) else "wsl"
        if draft is not None:
            self.store.put_many([('environment',value),('environment-draft',{**draft,'status':'applied','environment_id':value['id'],'applied_at':time.time()})])
            return value
        return self.store.put("environment", value)

    def authorize(self, spec, *, execution=True):
        project = self.store.get("project", spec["project_id"])
        policy = project["policy"]
        if spec["engine"] not in policy["engines"]:
            raise PermissionError("Engine is not authorized")
        if spec["environment_id"] not in policy["environments"]:
            raise PermissionError("Environment is not authorized")
        if not _gpu_id(spec.get("gpu")):
            raise ValueError("GPU ID must be a nonnegative integer within the safe integer range")
        if spec["engine"].startswith("magus.") and allocated_gpu(spec) is None and spec["gpu"] != 0:
            raise PermissionError("CPU MAGUS requires gpu=0 and reserves no GPU")
        gpu = allocated_gpu(spec)
        if not _gpu_ids(policy.get("gpus")) or gpu is not None and gpu not in policy["gpus"]:
            raise PermissionError("GPU is not authorized")
        if not 0 < int(spec["max_seconds"]) <= int(policy["max_seconds"]):
            raise PermissionError("Duration exceeds project authorization")
        environment = self.store.get("environment", spec["environment_id"])
        if execution:
            from studio_worker.compute.local_resources import allocation
            allocation(policy, spec)
            if spec.get("local_purpose") == "compute" and spec["environment_snapshot"] != environment:
                raise PermissionError("Registered local compute environment changed; review a new draft on the intended target")
        return project, environment
