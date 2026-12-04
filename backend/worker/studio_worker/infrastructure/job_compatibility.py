"""Gate changes to the persisted job format independently of the worker build hash."""
import json
import sqlite3
from contextlib import closing, contextmanager

from .util import atomic_json


# Bump only for an incompatible change to job ownership, receipts or recovery.
JOB_RECORD_SCHEMA = 1
FORMAT_MARKER = 'job-record-format.json'
WAIT_FOR_JOBS = 'job_format_requires_finished_tasks'


def persisted_format(root):
    path = root / FORMAT_MARKER
    return json.loads(path.read_text('utf8')) if path.exists() else 1


@contextmanager
def reserve_update(root, previous, *, live_controller=False):
    """Keep an incompatible old store idle until its controller has exited."""
    if type(previous) is not int or previous < 1:
        raise RuntimeError(WAIT_FOR_JOBS)
    if previous == JOB_RECORD_SCHEMA:
        yield
        return
    database = root / 'worker.sqlite'
    if not database.exists():
        if live_controller:
            raise RuntimeError(WAIT_FOR_JOBS)
        yield
        return
    try:
        db = sqlite3.connect(database.resolve().as_uri() + '?mode=rw', uri=True, timeout=5)
    except sqlite3.Error as error:
        raise RuntimeError(WAIT_FOR_JOBS) from error
    with closing(db):
        try:
            db.execute('BEGIN IMMEDIATE')
            if _unfinished(db):
                raise RuntimeError(WAIT_FOR_JOBS)
        except (ValueError, TypeError, KeyError, sqlite3.Error) as error:
            raise RuntimeError(WAIT_FOR_JOBS) from error
        yield


def has_unfinished_jobs(root):
    database = root / 'worker.sqlite'
    if not database.exists():
        return False
    # The health endpoint only observes activity and never reserves a writer.
    try:
        with closing(sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True)) as db:
            db.execute('BEGIN')
            return _unfinished(db)
    except (ValueError, TypeError, KeyError, sqlite3.Error) as error:
        raise RuntimeError(WAIT_FOR_JOBS) from error


def _unfinished(db):
    idle_runs = {'draft', 'prepared', 'ready', 'succeeded', 'failed', 'cancelled'}
    idle_workflows = {'planned', 'passed', 'failed', 'cancelled', 'blocked', 'completed', 'stale'}
    for (raw,) in db.execute('SELECT data FROM runs'):
        if json.loads(raw)['status'] not in idle_runs:
            return True
    for kind, raw in db.execute("SELECT kind,data FROM objects WHERE kind IN ('cluster-run','roadmap-state','workflow-execution','managed-schedule')"):
        row = json.loads(raw)
        if kind == 'managed-schedule':
            waiting = bool(row.get('active')) or row['status'] not in ('stopped', 'completed', 'expired', 'exhausted')
        elif kind == 'roadmap-state' and row['status'] == 'needs_review':
            # Every invocation has finished. The remaining acceptance check is manual.
            waiting = False
        else:
            waiting = row['status'] not in (idle_runs if kind == 'cluster-run' else idle_workflows)
        if waiting:
            return True
    return False


def remember_format(root):
    if persisted_format(root) != JOB_RECORD_SCHEMA:
        atomic_json(root / FORMAT_MARKER, JOB_RECORD_SCHEMA)
