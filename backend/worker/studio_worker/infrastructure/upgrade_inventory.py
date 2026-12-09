"""Read a service's upgrade scope, including from released worker databases."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat

# The fixed desktop SSH probe embeds these same two worker modules.
if 'observe_database' not in globals():
    from studio_worker.infrastructure.sqlite_snapshot import observe_database
if 'migrated_workspace_sources' not in globals():
    from studio_worker.workspace.service_authority import (
        migrated_workspace_sources, migration_hash, migration_records, verify_migration_database_fence,
    )


RUN_KINDS = ('run', 'cluster-run')
MANAGED_KINDS = ('cluster-run', 'roadmap-state', 'workflow-execution', 'managed-schedule')
FINISHED = {
    'run': {'succeeded', 'failed', 'cancelled'},
    'cluster-run': {'succeeded', 'failed', 'cancelled'},
    'roadmap-state': {'passed', 'failed', 'cancelled', 'blocked', 'completed', 'stale', 'needs_review'},
    'workflow-execution': {'passed', 'failed', 'cancelled', 'blocked', 'completed', 'stale'},
    'managed-schedule': {'stopped', 'completed', 'expired', 'exhausted'},
}
DRAFT = {'run': {'draft', 'prepared', 'ready'}, 'cluster-run': {'draft', 'prepared', 'ready'},
         'roadmap-state': {'planned'}, 'workflow-execution': {'planned'}, 'managed-schedule': set()}
TRACKABLE = {
    'run': {'validating', 'queued', 'running', 'unknown'},
    'cluster-run': {'queued', 'running', 'submitting', 'unknown'},
    'roadmap-state': {'running', 'unknown', 'queued'},
    'workflow-execution': {'preparing', 'prepared', 'validating', 'submitting', 'running', 'unknown', 'needs_review'},
    'managed-schedule': {'scheduled', 'running', 'unknown', 'paused'},
}
INVENTORY_UNAVAILABLE = 'service_update_inventory_unavailable'
REVIEW_CHANGED = 'service_update_review_changed'
INTERRUPTED = 'tracking_interrupted'
MAX_TASK_ROWS = 100


def _record_scope(kind, row, source_schema):
    status = row['status']
    if not isinstance(status, str) or not status:
        raise ValueError(INVENTORY_UNAVAILABLE)
    if status == INTERRUPTED and _object(row.get('tracking')).get('status') == 'interrupted':
        return None
    has_attempt = kind in RUN_KINDS and any(row.get(key) for key in (
        'submit_attempted', 'launch_claim', 'job_id', 'child_start_intent', 'identity'))
    if status in DRAFT[kind] and not has_attempt:
        return None
    unfinished = status not in FINISHED[kind] or (kind == 'managed-schedule' and bool(row.get('active')))
    # The current trackers support all recognized states independent of the store
    # marker. A record-specific contract or unsupported scheduler can prove loss.
    required = row.get('tracking_schema', 1)
    if type(required) is not int or required < 1:
        raise ValueError(INVENTORY_UNAVAILABLE)
    reason = None
    if required != 1:
        reason = 'unsupported_tracking_contract'
    elif source_schema != 1 and unfinished and status not in TRACKABLE[kind] | DRAFT[kind] | FINISHED[kind]:
        reason = 'unsupported_tracking_state'
    elif kind == 'cluster-run' and unfinished:
        scheduler = _object(row.get('cluster_snapshot')).get('scheduler')
        if isinstance(scheduler, str) and scheduler not in ('lsf', 'slurm'):
            reason = 'unsupported_tracking_scheduler'
    return bool(unfinished), reason


def _object(value):
    return value if isinstance(value, dict) else {}


def _task_row(kind, identifier, row, active, tracking_lost):
    details = {'id': identifier, 'kind': kind, 'unfinished': active, 'trackingLost': tracking_lost}
    project = (row.get('project_id') or _object(row.get('scope')).get('projectId') or
               _object(row.get('target')).get('project_id') or
               _object(row.get('source')).get('projectId') or _object(row.get('parent')).get('projectId'))
    name = row.get('name') or row.get('title') or _object(row.get('spec')).get('name')
    if isinstance(project, str) and project:
        details['projectId'] = project
    if isinstance(name, str) and name:
        details['name'] = name[:200]
    return details


def inventory_database(db, root, source_schema, source_runtime_id, source_port, *, include_details=False,
                       desktop_projects_only=False, interrupted=None):
    if (type(source_schema) is not int or source_schema < 1 or type(source_port) is not int or
            not 1024 <= source_port <= 65535 or not isinstance(source_runtime_id, str) or
            not re.fullmatch('[0-9a-f]{20}', source_runtime_id)):
        raise ValueError(INVENTORY_UNAVAILABLE)
    digest = hashlib.sha256()

    def include(fields):
        digest.update(json.dumps(fields, ensure_ascii=True, separators=(',', ':'), sort_keys=True).encode() + b'\n')

    include([str(root), source_schema, source_runtime_id, source_port])
    visible_projects = None
    if include_details and desktop_projects_only:
        # Match the authenticated desktop's /api/projects view in this same SQLite snapshot.
        visible_projects = set()
        for identifier, raw in db.execute("SELECT id,data FROM objects WHERE kind='project'"):
            try:
                project = json.loads(raw)
                if isinstance(project, dict) and project.get('id') == identifier and not project.get('conversation_scope'):
                    visible_projects.add(identifier)
            except (ValueError, TypeError):
                continue
    tracked, unfinished, visible_affected = 0, 0, 0
    lost, task_rows = [], []
    requests = (db.execute("SELECT 'run',id,data FROM runs ORDER BY id"),
                db.execute("SELECT kind,id,data FROM objects WHERE kind IN (?,?,?,?) ORDER BY kind,id", MANAGED_KINDS))
    for cursor in requests:
        for kind, identifier, raw in cursor:
            row = json.loads(raw)
            if not isinstance(identifier, str) or not isinstance(row, dict) or row.get('id') != identifier:
                raise ValueError(INVENTORY_UNAVAILABLE)
            if interrupted and (kind, identifier) in interrupted:
                continue
            scope = _record_scope(kind, row, source_schema)
            if scope is None:
                continue
            active, loss_reason = scope
            tracked += 1
            unfinished += active
            if active or loss_reason:
                task = _task_row(kind, identifier, row, active, bool(loss_reason))
                include([kind, identifier, active, loss_reason, task.get('projectId'), row.get('request_hash'),
                         row.get('request_sha256'), row.get('job_id'), row.get('nonce'), row.get('directory'),
                         row.get('submit_attempted'), _object(row.get('launch_claim')).get('token'),
                         row.get('child_start_intent')])
                if include_details and (visible_projects is None or task.get('projectId') in visible_projects):
                    visible_affected += 1
                    if len(task_rows) < MAX_TASK_ROWS:
                        task_rows.append(task)
            if loss_reason:
                lost.append((kind, identifier, loss_reason))
    include([tracked, unfinished, len(lost)])
    result = {'schema': 1, 'job_record_schema': source_schema, 'unfinishedCount': unfinished,
              'trackedCount': tracked, 'lostCount': len(lost), 'fingerprint': digest.hexdigest()}
    if include_details:
        result.update(taskRows=task_rows, taskRowsTruncated=visible_affected > len(task_rows))
        if desktop_projects_only:
            result['taskDetailScope'] = 'desktop-projects'
    return result, lost


def inventory_job_service(db, root, source_schema, source_runtime_id, source_port, read_retired, *,
                          include_details=False, desktop_projects_only=False):
    migration = migrated_workspace_sources(root)
    options = {'include_details':include_details, 'desktop_projects_only':desktop_projects_only or migration is not None}
    observed, lost = inventory_database(db, root, source_schema, source_runtime_id, source_port, **options)
    if not migration:
        return observed, lost
    fingerprints = [observed['fingerprint']]
    for generation in migration_records(migration):
        token = generation['token']
        fingerprints.append(token)
        for source in generation['sources']:
            path = Path(source['root'])
            interrupted = {(row['kind'], row['id']) for row in source['losses']}

            def scan(archive):
                verify_migration_database_fence(archive, token)
                return inventory_database(archive, path, source_schema, source_runtime_id, source_port,
                                          interrupted=interrupted, **options)

            history, interrupted_next = read_retired(path, scan)
            if interrupted_next:
                # Committing a new tracking-format loss in source stores requires a
                # cross-store upgrade protocol. Do not approve an incomplete scope.
                raise ValueError(INVENTORY_UNAVAILABLE)
            for key in ('unfinishedCount', 'trackedCount', 'lostCount'):
                observed[key] += history[key]
            fingerprints.append([source['sourceId'], history['fingerprint']])
            if include_details:
                for task in history['taskRows']:
                    if len(observed['taskRows']) >= MAX_TASK_ROWS:
                        observed['taskRowsTruncated'] = True
                        break
                    alias = 'migrated-' + migration_hash([source['sourceId'], task['kind'], task['id']])
                    observed['taskRows'].append({**task, 'id':alias})
                observed['taskRowsTruncated'] |= history['taskRowsTruncated']
    observed['fingerprint'] = migration_hash(fingerprints)
    return observed, lost


def upgrade_database(root, mode):
    database = Path(root) / 'worker.sqlite'
    for path in (database, database.with_name('worker.sqlite-wal'), database.with_name('worker.sqlite-shm')):
        try:
            info = path.lstat()
        except FileNotFoundError:
            if path == database:
                raise
            continue
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022 or
                path.resolve() != path):
            raise ValueError(INVENTORY_UNAVAILABLE)
    return sqlite3.connect(database.as_uri() + '?mode=' + mode, uri=True, timeout=5)


def read_upgrade_inventory(root, source_schema, source_runtime_id, source_port, *, include_details=False, desktop_projects_only=False, offline_probe=False):
    def read_at(path, read):
        if offline_probe:
            def query(database, parameters):
                with closing(sqlite3.connect(database.as_uri() + parameters, uri=True, timeout=5)) as db:
                    db.execute('BEGIN')
                    return read(db)
            return observe_database(Path(path) / 'worker.sqlite', query)
        with closing(upgrade_database(path, 'ro')) as db:
            db.execute('BEGIN')
            return read(db)

    def read(db):
        return inventory_job_service(db, root, source_schema, source_runtime_id, source_port, read_at,
                                     include_details=include_details, desktop_projects_only=desktop_projects_only)[0]

    try:
        return read_at(root, read)
    except (KeyError, TypeError, ValueError, OSError, RecursionError, sqlite3.Error) as exc:
        raise RuntimeError(INVENTORY_UNAVAILABLE) from exc
