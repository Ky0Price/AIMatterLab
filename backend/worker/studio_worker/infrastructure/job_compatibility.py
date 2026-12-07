"""Gate changes to the persisted job format independently of the worker build hash."""
import json
import os
import re
import sqlite3
import stat
from contextlib import ExitStack, closing, contextmanager, nullcontext
import time

from .store import PROTECTED_SSH_STORE_SCHEMA, SCHEMA_VERSION as SQLITE_STORE_SCHEMA, _database_file_lock, _uses_wsl1_database_lock
from .util import atomic_json, read_bounded_unlinked
from .upgrade_inventory import (INTERRUPTED, INVENTORY_UNAVAILABLE, REVIEW_CHANGED,
                                inventory_job_service, upgrade_database)


# Bump only for an incompatible change to job ownership, receipts or recovery.
JOB_RECORD_SCHEMA = 1
FORMAT_MARKER = 'job-record-format.json'
WAIT_FOR_JOBS = 'job_format_requires_finished_tasks'
CONTROLLER_LOCK = 'service.lock'
CONTROLLER_RECEIPT = 'service-controller.json'
CONTROLLER_LOCK_FD = 'STUDIO_BOOTSTRAP_CONTROLLER_LOCK_FD'
UPGRADE_REVIEW_ENV = 'STUDIO_SSH_UPDATE_REVIEW'
WORKER_START_FAILED = 'worker_start_failed'


def persisted_format(root):
    path = root / FORMAT_MARKER
    return json.loads(path.read_text('utf8')) if path.exists() else 1


@contextmanager
def reserve_reviewed_update(root, previous, source_runtime, port, target_runtime, review, *, stage=False):
    """Recheck the exact reviewed source and acquire its SQLite writer before stopping it."""
    expected = {'source_root': str(root), 'source_port': port, 'source_runtime_id': source_runtime,
                'target_runtime_id': target_runtime}
    if (not isinstance(review, dict) or set(review) != set(expected) | {'fingerprint'} or
            any(review[key] != value for key, value in expected.items()) or
            not isinstance(review['fingerprint'], str) or not re.fullmatch('[0-9a-f]{64}', review['fingerprint'])):
        raise RuntimeError(REVIEW_CHANGED)
    try:
        with ExitStack() as locks:
            def open_writer(directory):
                if _uses_wsl1_database_lock():
                    locks.enter_context(_database_file_lock(directory, timeout=5))
                database = locks.enter_context(closing(upgrade_database(directory, 'rw')))
                database.execute('BEGIN IMMEDIATE')
                return database

            db = open_writer(root)
            store_schema = db.execute('PRAGMA user_version').fetchone()[0]
            if store_schema > SQLITE_STORE_SCHEMA:
                raise RuntimeError(INVENTORY_UNAVAILABLE)
            observed, lost = inventory_job_service(db, root, previous, source_runtime, port,
                                                   lambda directory, inventory: inventory(open_writer(directory)))
            if observed['fingerprint'] != review['fingerprint']:
                raise RuntimeError(REVIEW_CHANGED)
            if stage:
                _stage_reviewed_update(db, review, store_schema, previous, lost)
            elif lost:
                _preserve_interrupted(db, lost, previous, source_runtime)
            yield db
            db.commit()
    except (KeyError, ValueError, TypeError, OSError, RecursionError, sqlite3.Error) as exc:
        raise RuntimeError(INVENTORY_UNAVAILABLE) from exc


def _stage_reviewed_update(db, review, store_schema, job_schema, lost):
    db.execute('''CREATE TABLE IF NOT EXISTS reviewed_controller_update(
        id INTEGER PRIMARY KEY CHECK(id=1), review TEXT NOT NULL, store_schema INTEGER NOT NULL,
        job_schema INTEGER NOT NULL, interrupted TEXT NOT NULL)''')
    if db.execute('SELECT 1 FROM reviewed_controller_update').fetchone():
        raise RuntimeError(REVIEW_CHANGED)
    db.execute('INSERT INTO reviewed_controller_update VALUES(1,?,?,?,?)',
               (json.dumps(review), store_schema, job_schema, json.dumps(lost)))
    # A released worker cannot open the store once its successor is committed.
    db.execute(f'PRAGMA user_version={PROTECTED_SSH_STORE_SCHEMA}')


def _pending_update(db):
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='reviewed_controller_update'").fetchone():
        return db.execute('SELECT review,store_schema,job_schema,interrupted FROM reviewed_controller_update').fetchone()
    return None


def has_staged_update(root, review):
    with closing(upgrade_database(root, 'ro')) as db:
        pending = _pending_update(db)
    if pending is not None and json.loads(pending[0]) != review:
        raise RuntimeError(REVIEW_CHANGED)
    return pending is not None


def finish_reviewed_update(store, target_runtime, port):
    with store.database_access(), store.db as db:
        db.execute('BEGIN IMMEDIATE')
        pending = _pending_update(db)
        if pending is None:
            return
        review, _, job_schema, interrupted = pending
        proof = json.loads(review)
        if (proof['target_runtime_id'] != target_runtime or proof['source_port'] != port or
                proof['source_root'] != str(store.root)):
            raise RuntimeError(REVIEW_CHANGED)
        lost = json.loads(interrupted)
        if lost:
            _preserve_interrupted(db, lost, job_schema, proof['source_runtime_id'])
        db.execute('DELETE FROM reviewed_controller_update')


def rollback_staged_update(root, review, restore_authority):
    """Undo only an unused transition. Detached supervisors may have updated other rows."""
    filesystem_lock = _database_file_lock(root, timeout=5) if _uses_wsl1_database_lock() else nullcontext()
    with filesystem_lock, closing(upgrade_database(root, 'rw')) as db, db:
        db.execute('BEGIN IMMEDIATE')
        pending = _pending_update(db)
        if pending is None or json.loads(pending[0]) != review:
            return False
        db.execute('DELETE FROM reviewed_controller_update')
        db.execute(f'PRAGMA user_version={int(pending[1])}')
        restore_authority()
        return True


def _preserve_interrupted(db, records, source_schema, source_runtime):
    # Keep the exact prior bytes, including opaque future fields and terminal observations.
    db.execute('''CREATE TABLE IF NOT EXISTS interrupted_job_tracking(
        kind TEXT NOT NULL, id TEXT NOT NULL, source_schema INTEGER NOT NULL,
        source_runtime TEXT NOT NULL, last_data TEXT NOT NULL, PRIMARY KEY(kind,id))''')
    for kind, identifier, reason in records:
        if kind == 'run':
            table, predicate, args = 'runs', 'id=?', (identifier,)
        else:
            table, predicate, args = 'objects', 'kind=? AND id=?', (kind, identifier)
        raw = db.execute(f'SELECT data FROM {table} WHERE {predicate}', args).fetchone()[0]
        row = json.loads(raw)
        row['tracking'] = {'status': 'interrupted', 'lastStatus': row['status'], 'sourceRuntimeId': source_runtime,
                           'sourceSchema': source_schema, 'reason': reason}
        row['status'] = INTERRUPTED
        revision = row.get('action_revision', 0)
        if kind in ('run', 'cluster-run') and type(revision) is int and revision >= 0:
            row['action_revision'] = revision + 1
        if kind == 'managed-schedule':
            state_revision = row.get('stateRevision', 0)
            if type(state_revision) is int and state_revision >= 0:
                row['stateRevision'] = state_revision + 1
        db.execute(f'UPDATE {table} SET data=? WHERE {predicate}', (json.dumps(row, ensure_ascii=False), *args))
        db.execute('INSERT INTO interrupted_job_tracking VALUES (?,?,?,?,?)',
                   (kind, identifier, source_schema, source_runtime, raw))
    # Stale supervisors and manual refresh/cancel paths must not change these rows.
    for table in ('runs','objects'):
        for operation, ref in [('INSERT', 'NEW'), ('UPDATE', 'OLD'), ('DELETE', 'OLD')]:
            kind = "'run'" if table == 'runs' else ref + '.kind'
            db.execute(f'''CREATE TRIGGER IF NOT EXISTS keep_interrupted_{table}_{operation} BEFORE {operation} ON {table}
                WHEN EXISTS(SELECT 1 FROM interrupted_job_tracking WHERE kind={kind} AND id={ref}.id)
                BEGIN SELECT RAISE(ABORT,'tracking_interrupted'); END''')


@contextmanager
def service_lock(path, *, inherited=None, timeout=0):
    """Keep a same-root controller lock across a reviewed stop and restart."""
    import fcntl

    if inherited is None:
        fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    else:
        fd = inherited
    try:
        info, current = os.fstat(fd), path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022 or
                not stat.S_ISREG(current.st_mode) or (info.st_dev, info.st_ino) != (current.st_dev, current.st_ino)):
            raise RuntimeError(REVIEW_CHANGED)
        deadline = time.monotonic() + timeout
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise RuntimeError(REVIEW_CHANGED) from None
                time.sleep(.05)
        os.set_inheritable(fd, False)
        yield fd
    finally:
        os.close(fd)


def controller_receipt(root):
    path = root / CONTROLLER_RECEIPT
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    try:
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022):
            raise ValueError(REVIEW_CHANGED)
        value = json.loads(read_bounded_unlinked(path, 4096, scope_error=REVIEW_CHANGED, changed_error=REVIEW_CHANGED))
        if (not isinstance(value, dict) or value.keys() != {'schema', 'runtime_id', 'port'} or value['schema'] != 1 or
                type(value['port']) is not int or not 1024 <= value['port'] <= 65535 or
                not isinstance(value['runtime_id'], str) or not re.fullmatch('[0-9a-f]{20}', value['runtime_id'])):
            raise ValueError(REVIEW_CHANGED)
        return value
    except (OSError, TypeError, ValueError) as exc:
        raise RuntimeError(REVIEW_CHANGED) from exc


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
    idle_runs = {'draft', 'prepared', 'ready', 'succeeded', 'failed', 'cancelled', INTERRUPTED}
    idle_workflows = {'planned', 'passed', 'failed', 'cancelled', 'blocked', 'completed', 'stale', INTERRUPTED}
    for (raw,) in db.execute('SELECT data FROM runs'):
        if json.loads(raw)['status'] not in idle_runs:
            return True
    for kind, raw in db.execute("SELECT kind,data FROM objects WHERE kind IN ('cluster-run','roadmap-state','workflow-execution','managed-schedule')"):
        row = json.loads(raw)
        if row['status'] == INTERRUPTED:
            continue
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
