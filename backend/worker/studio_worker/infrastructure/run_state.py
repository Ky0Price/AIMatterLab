"""Persist the observation version used to guard individual run actions."""
import time

ACTION_FIELDS = ("job_id", "identity", "launch_claim", "submit_attempted", "cancel_requested", "cancellation", "superseded_by")


class RunRevisionConflict(ValueError):
    pass


class RunIdempotencyConflict(ValueError):
    pass


def valid_run_revision(value):
    return type(value) is int and 0 <= value <= (1 << 53) - 1


def require_run_revision(run, expected):
    if expected is None:
        return
    if not valid_run_revision(expected):
        raise ValueError("Expected run revision must be a nonnegative safe integer")
    if run.get("action_revision", 0) != expected:
        raise RunRevisionConflict("Run changed; reload its current state before acting")


def run_action_state(run):
    status = run["status"]
    # Draft and ready both allow the same submission and revision of immutable inputs.
    if status in ("draft", "ready"):
        status = "unsubmitted"
    return (status, *(run.get(field) for field in ACTION_FIELDS))


def updated_run_state(run, changes):
    updated = {**run, **changes, "updated_at": time.time()}
    revision = run.get("action_revision", 0)
    if run_action_state(run) != run_action_state(updated):
        revision += 1
    updated["action_revision"] = revision
    return updated
