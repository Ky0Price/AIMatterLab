"""Persist the observation version used to guard individual run actions."""
import time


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
    return ("unsubmitted" if status in ("draft", "ready") else status,
            *(run.get(key) for key in ("job_id", "identity", "launch_claim", "submit_attempted",
                                       "cancel_requested", "cancellation", "superseded_by")))


def updated_run_state(run, changes):
    updated = {**run, **changes, "updated_at": time.time()}
    updated["action_revision"] = run.get("action_revision", 0) + (run_action_state(run) != run_action_state(updated))
    return updated
