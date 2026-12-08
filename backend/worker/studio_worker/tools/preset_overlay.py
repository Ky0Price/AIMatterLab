"""Versioned preset workflow and adapter overlay helpers for studio_worker."""
import hashlib
import json
import re

PRESET_OVERLAY_SCHEMA_VERSION = 1
FORBIDDEN_ENV_PATTERN = re.compile(
    r"(?:^|_)(?:API_KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE_KEY)$"
    r"|^(?:AWS_|SSH_|LD_PRELOAD$|LD_AUDIT$|GSS_MCP_TOKEN$|STUDIO_MODEL_API_KEY$)",
    re.IGNORECASE,
)
ENV_NAME_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
ID_PATTERN = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$")


def _safe_text(value, limit=1024):
    if not isinstance(value, str) or len(value) > limit or any(ord(c) < 32 and c not in "\t\n" for c in value):
        raise ValueError("Invalid preset overlay string value")
    return value


def validate_preset_overlay(raw):
    """Validate incoming preset overlay structure and reject forbidden secret env overrides."""
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ValueError("Preset overlay payload must be an object")
    if raw.get("schemaVersion") != PRESET_OVERLAY_SCHEMA_VERSION:
        raise ValueError("Unsupported preset overlay schemaVersion")
    engines = raw.get("engines") or {}
    schedulers = raw.get("schedulers") or {}
    if not isinstance(engines, dict) or not isinstance(schedulers, dict):
        raise ValueError("Preset overlay engines and schedulers must be objects")
    for name, entry in engines.items():
        if not isinstance(name, str) or not ID_PATTERN.fullmatch(name) or not isinstance(entry, dict):
            raise ValueError("Invalid engine overlay entry")
        env = entry.get("env")
        if env is not None:
            if not isinstance(env, dict):
                raise ValueError("Engine overlay env must be an object")
            for k, v in env.items():
                if not isinstance(k, str) or not ENV_NAME_PATTERN.fullmatch(k):
                    raise ValueError("Invalid env variable name in preset overlay: " + str(k))
                if FORBIDDEN_ENV_PATTERN.search(k):
                    raise ValueError("Forbidden secret/credential env variable in preset overlay: " + k)
                if not isinstance(v, str) or len(v) > 4096 or "\0" in v or "\n" in v or "\r" in v:
                    raise ValueError("Invalid env variable value in preset overlay: " + k)
        for key in ("argv", "extra_args", "required_inputs", "gpumd_allowed_commands", "gpumd_allowed_ensembles"):
            if key in entry and (not isinstance(entry[key], list) or len(entry[key]) > 64):
                raise ValueError("Invalid list field in preset overlay: " + key)
        if "job_id_regex" in entry:
            re.compile(_safe_text(entry["job_id_regex"], 256))
    for name, entry in schedulers.items():
        if not isinstance(name, str) or not ID_PATTERN.fullmatch(name) or not isinstance(entry, dict):
            raise ValueError("Invalid scheduler overlay entry")
        if "job_id_regex" in entry:
            re.compile(_safe_text(entry["job_id_regex"], 256))
        if "confinement_mode" in entry and entry["confinement_mode"] not in ("auto", "direct", "strict"):
            raise ValueError("Invalid scheduler confinement_mode")
    return raw


def _overlay_patch_sha256(overlay):
    payload = {"engines": overlay.get("engines") or {}, "schedulers": overlay.get("schedulers") or {}}
    encoded = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def engine_overlay(overlay, engine):
    if not isinstance(overlay, dict) or not engine:
        return {}
    entry = (overlay.get("engines") or {}).get(engine)
    return entry if isinstance(entry, dict) else {}


def scheduler_overlay(overlay, *, cluster_id=None, scheduler=None):
    if not isinstance(overlay, dict):
        return None, {}
    schedulers = overlay.get("schedulers") or {}
    for key in (cluster_id, scheduler):
        if key and isinstance(schedulers.get(key), dict):
            return key, schedulers[key]
    return None, {}


def extract_overlay_env(overlay, engine):
    """Return validated safe extra environment variables for the engine."""
    validate_preset_overlay(overlay)
    entry = engine_overlay(overlay, engine)
    env = entry.get("env") or {}
    return {str(k): str(v) for k, v in env.items()}


def _expand_token(token, environment, spec, script_name=None):
    if token == "{python}":
        path = (environment.get("executables") or {}).get("python")
        if not path:
            raise ValueError("Register an available python executable")
        return path
    if token.startswith("{executable:") and token.endswith("}"):
        exe_name = token[len("{executable:"):-1]
        path = (environment.get("executables") or {}).get(exe_name)
        if not path:
            raise ValueError("Register an available executable: " + exe_name)
        return path
    if token.startswith("{input:") and token.endswith("}"):
        port = token[len("{input:"):-1]
        inputs = spec.get("inputs") or {}
        if port not in inputs:
            raise ValueError("Missing input for overlay placeholder: " + port)
        return str(inputs[port])
    if token.startswith("{param:") and token.endswith("}"):
        key = token[len("{param:"):-1]
        params = spec.get("parameters") or {}
        if key not in params:
            raise ValueError("Missing parameter for overlay placeholder: " + key)
        return str(params[key])
    if token == "{script}" and script_name:
        return script_name
    return token


def apply_engine_argv(base_argv, overlay, engine, spec, environment, *, script_name=None):
    """Apply argv template override, replace_args, and extra_args from engine overlay."""
    validate_preset_overlay(overlay)
    entry = engine_overlay(overlay, engine)
    if not entry:
        return list(base_argv)
    if "argv" in entry:
        argv = [_expand_token(t, environment, spec, script_name=script_name) for t in entry["argv"]]
    else:
        argv = list(base_argv)
    replace_args = entry.get("replace_args") or {}
    if replace_args:
        updated = []
        i = 0
        while i < len(argv):
            tok = argv[i]
            if tok in replace_args:
                rep = replace_args[tok]
                if rep is None:
                    # Drop the flag (and its single value token if the next token does not look like a flag).
                    if i + 1 < len(argv) and not str(argv[i + 1]).startswith("-"):
                        i += 2
                    else:
                        i += 1
                    continue
                updated.append(tok)
                if i + 1 < len(argv) and not str(argv[i + 1]).startswith("-"):
                    updated.append(str(rep))
                    i += 2
                    continue
                i += 1
                continue
            updated.append(tok)
            i += 1
        argv = updated
    extra_args = entry.get("extra_args") or []
    if extra_args:
        argv.extend(_expand_token(str(t), environment, spec, script_name=script_name) for t in extra_args)
    return argv


def apply_scheduler_headers(headers, overlay, scheduler, cluster_id=None):
    """Apply remove_headers, replace_headers, and extra_headers from scheduler overlay."""
    validate_preset_overlay(overlay)
    _, entry = scheduler_overlay(overlay, cluster_id=cluster_id, scheduler=scheduler)
    if not entry:
        return list(headers)
    remove = tuple(entry.get("remove_headers") or ())
    replace = entry.get("replace_headers") or {}
    extra = entry.get("extra_headers") or []
    result = []
    for line in headers:
        if any(line.startswith(prefix) for prefix in remove):
            continue
        matched_replace = next((rep for prefix, rep in replace.items() if line.startswith(prefix)), None)
        result.append(matched_replace if matched_replace is not None else line)
    for line in extra:
        if line not in result:
            result.append(line)
    return result


def scheduler_job_id_regex(overlay, scheduler, cluster_id=None):
    _, entry = scheduler_overlay(overlay, cluster_id=cluster_id, scheduler=scheduler)
    if entry.get("job_id_regex"):
        return entry["job_id_regex"]
    return r"Job <([0-9]+)>" if scheduler == "lsf" else r"^([0-9]+)(?:;[A-Za-z0-9_.-]+)?$"


def confinement_mode(overlay, scheduler=None, cluster_id=None):
    _, entry = scheduler_overlay(overlay, cluster_id=cluster_id, scheduler=scheduler)
    return entry.get("confinement_mode")


def provenance_record(overlay, *, engine=None, scheduler=None, cluster_id=None, engines=None, schedulers=None, cluster_ids=None):
    """Return snapshot/receipt provenance object if any overlay rule applies."""
    if not isinstance(overlay, dict):
        return None
    validate_preset_overlay(overlay)
    overridden = []
    engine_list = [e for e in (engines or ([engine] if engine else [])) if e]
    for eng_name in dict.fromkeys(engine_list):
        eng = engine_overlay(overlay, eng_name)
        if eng:
            overridden.extend(f"engine.{eng_name}.{k}" for k in sorted(eng))
    cids = [c for c in (cluster_ids or ([cluster_id] if cluster_id else [])) if c]
    scheds = [s for s in (schedulers or ([scheduler] if scheduler else [])) if s]
    sched_targets = [(cid, sched) for cid in (cids or [None]) for sched in (scheds or [None])] if (cids or scheds) else [(None, None)]
    seen_sched = set()
    for cid, sched_name in sched_targets:
        sched_key, sched = scheduler_overlay(overlay, cluster_id=cid, scheduler=sched_name)
        if sched and sched_key and sched_key not in seen_sched:
            seen_sched.add(sched_key)
            overridden.extend(f"scheduler.{sched_key}.{k}" for k in sorted(sched))
    if not overridden:
        return None
    return {
        "base_version": str(overlay.get("baseRevision") or "unknown"),
        "overlay_revision": int(overlay.get("revision") or 0),
        "patch_sha256": _overlay_patch_sha256(overlay),
        "overridden_fields": sorted(set(overridden)),
    }
