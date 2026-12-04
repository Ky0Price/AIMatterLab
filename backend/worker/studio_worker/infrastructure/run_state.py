"""Persist the observation version used to guard individual run actions."""
import re
import time


MAX_NUMERIC_RUN_REVISION = (1 << 53) - 1
EXTENDED_RUN_REVISION_PATTERN = r"^r:(0|[1-9][0-9]*)(?![\s\S])"
UNOBSERVED_RUN_REVISION = object()


class RunRevisionConflict(ValueError):
    pass


class RunIdempotencyConflict(ValueError):
    pass


def valid_run_revision(value):
    return (type(value) is int and 0 <= value <= MAX_NUMERIC_RUN_REVISION or
            isinstance(value, str) and re.fullmatch(EXTENDED_RUN_REVISION_PATTERN, value) is not None)


def wire_run_revision(value):
    if type(value) is int and value > MAX_NUMERIC_RUN_REVISION:
        return f"r:{value - MAX_NUMERIC_RUN_REVISION - 1}"
    return value


def run_revision_view(view):
    """Render exact revision tokens in a response copy; storage keeps integers."""
    view["action_revision"] = wire_run_revision(view.get("action_revision", 0))
    cancellation = view.get("cancellation")
    if isinstance(cancellation, dict):
        requested = cancellation.get("requested_revision")
        revision = wire_run_revision(requested)
        if revision != requested:
            view["cancellation"] = {**cancellation, "requested_revision": revision}
    return view


def has_observed_run_revision(value):
    return value is not None and value is not UNOBSERVED_RUN_REVISION


def require_run_revision(run, expected):
    if expected is None:
        return
    current = wire_run_revision(run.get("action_revision", 0))
    if expected is UNOBSERVED_RUN_REVISION:
        if isinstance(current, str):
            raise RunRevisionConflict("This run requires an exact revision; reload with a compatible client before acting")
        return
    if not valid_run_revision(expected):
        raise ValueError("Expected run revision must be a nonnegative safe integer or an exact extended token")
    if current != expected:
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
