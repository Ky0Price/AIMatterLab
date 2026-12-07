"""Review and fence legacy job services for an explicitly approved workspace handoff."""
from contextlib import ExitStack, closing, contextmanager
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import select
import signal
import socket
import sqlite3
import stat

if 'observe_database' not in globals():
    from studio_worker.infrastructure.sqlite_snapshot import database_stamp, observe_database

if 'MIGRATION_FILE' not in globals():
    from studio_worker.workspace.service_authority import (
        MAX_MIGRATION_SOURCES, MIGRATION_FILE, MIGRATION_SOURCE_FILE, MIGRATION_STORE_SCHEMA,
        MIGRATION_TARGET_FILE, OWNER_FILE, claim_workspace_owner, migration_hash, owner_identity,
        read_private_authority, read_workspace_migration, read_workspace_owner, retired_service_marker,
        migration_database_fences, service_endpoint, ssh_service_receipt, stage_private_authority,
        verified_retired_service, verify_migration_database_fence, workspace_owner, physical_service_root, legacy_service_parent,
    )

if 'running' not in globals():
    from studio_worker.workspace.service_discovery import candidates, digest, discover, physical_namespace, running, service_directory

if 'read_source_configuration' not in globals():
    from studio_worker.workspace.migration_configuration import (
        MigrationConfigurationBlocked, configuration_sha256, merge_source_configurations, read_source_configuration,
    )

_TERMINAL = {'succeeded', 'failed', 'cancelled', 'tracking_interrupted'}
_MANAGED_TERMINAL = {
    'managed-schedule': {'stopped', 'completed', 'expired', 'exhausted'},
    'roadmap-state': {'passed', 'failed', 'cancelled', 'blocked', 'completed', 'stale', 'needs_review'},
    'workflow-execution': {'passed', 'failed', 'cancelled', 'blocked', 'completed', 'stale'},
}
_MAX_ROWS = 4096
_MAX_DETAILS = 24


class MigrationScopeBlocked(PermissionError):
    def __init__(self, reason):
        self.reason = reason
        super().__init__(reason)


def _known_scheduler_attempt(directory, identifier, row):
    nonce = row.get('nonce')
    if not isinstance(nonce, str) or not re.fullmatch('[a-f0-9]{32}', nonce):
        return False
    if row.get('submit_attempted') is True or isinstance(row.get('job_id'), str):
        return True
    for name in ('.submit-attempt', '.submission-receipt.json', 'exit.json'):
        try:
            fd = os.open(directory/name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, 'rb') as stream:
                info = os.fstat(stream.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022 or info.st_size > 4096:
                    continue
                data = stream.read(4097)
                if name == '.submit-attempt':
                    if data.decode('ascii') == nonce:
                        return True
                else:
                    value = json.loads(data)
                    if value.get('nonce') == nonce and value.get('id', identifier) == identifier:
                        return True
        except (OSError, ValueError, TypeError, AttributeError):
            continue
    return False


def _project_id(row):
    for value, key in ((row, 'project_id'), (row.get('scope'), 'projectId'), (row.get('target'), 'project_id')):
        if isinstance(value, dict) and isinstance(value.get(key), str) and value[key]:
            return value[key]
    return None


def _retirement_inventory(db, source, workspace, identity, *, archived=False):
    if db.execute('PRAGMA user_version').fetchone()[0] > MIGRATION_STORE_SCHEMA:
        raise ValueError('Unverified legacy worker database format')
    registrations = db.execute("SELECT id,data FROM objects WHERE kind='resource-workspace' LIMIT 2").fetchall()
    if len(registrations) > 1:
        raise MigrationScopeBlocked('workspace_migration_shared_service')
    if not registrations and not archived:
        raise MigrationScopeBlocked('workspace_migration_source_unverified')
    registration = json.loads(registrations[0][1]) if registrations else None
    host = {key: identity[key] for key in ('hostname', 'uid', 'machineId')}
    if registrations:
        if not isinstance(registration, dict) or not isinstance(registration.get('root'), str) or not Path(registration['root']).is_absolute():
            raise MigrationScopeBlocked('workspace_migration_source_unverified')
        resource = digest(source.name, host['hostname'], host['uid'], host['machineId'], identity['account'])
        wid = digest(resource, registration['root'])
        if (not Path(registration['root']).samefile(workspace) or
                (registration['profile_id'], registration['account'], registration['host_identity']) !=
                (source.name, identity['account'], host) or
                (registrations[0][0], registration['id'], registration['workspace_id'], registration['resource_id']) !=
                (wid, wid, wid, resource)):
            raise MigrationScopeBlocked('workspace_migration_source_unverified')
    sessions = db.execute("SELECT data FROM objects WHERE kind='resource-workspace-session' LIMIT ?", (_MAX_ROWS+1,)).fetchall()
    if len(sessions) > _MAX_ROWS:
        raise ValueError('Legacy service session review exceeds its bound')
    for (raw,) in sessions:
        session = json.loads(raw)
        if registration and (session['workspace_id'], session['resource_id']) != (registration['workspace_id'], registration['resource_id']):
            raise PermissionError('Legacy job service holds a session from another workspace')
    projects = {}
    rows = db.execute('''
        SELECT 'run',id,data FROM runs UNION ALL
        SELECT kind,id,data FROM objects WHERE kind IN ('cluster-run','managed-schedule','roadmap-state','workflow-execution')
        ORDER BY 1,2 LIMIT ?
    ''', (_MAX_ROWS + 1,)).fetchall()
    if len(rows) > _MAX_ROWS:
        raise ValueError('Legacy service task review exceeds its bound')
    entries, losses = [], []
    for kind, identifier, body in rows:
        row = json.loads(body)
        status = row['status']
        if not isinstance(status, str) or not status or row.get('id') != identifier:
            raise ValueError('Unverified original task identity')
        if kind == 'cluster-run':
            directory = Path(row['remote_directory'])
            if not directory.is_absolute() or not directory.resolve().is_relative_to(workspace):
                raise PermissionError('A legacy scheduler job is outside the reviewed workspace')
        if status == 'tracking_interrupted':
            continue
        project_id = _project_id(row)
        if isinstance(project_id, str) and project_id not in projects:
            project = db.execute("SELECT data FROM objects WHERE kind='project' AND id=?", (project_id,)).fetchone()
            projects[project_id] = json.loads(project[0]) if project else {}
        project = projects.get(project_id, {}) if isinstance(project_id, str) else {}
        visible = bool(project) and not project.get('conversation_scope') and not project_id.startswith('workflow-scope-')
        attempted = row.get('submit_attempted') or row.get('job_id') or row.get('launch_claim') or row.get('identity')
        if kind in ('run', 'cluster-run') and status in ('draft', 'prepared', 'ready') and not attempted:
            continue
        active = status not in _MANAGED_TERMINAL.get(kind, _TERMINAL) or bool(row.get('active'))
        reason = None
        if row.get('tracking_schema', 1) != 1:
            reason = 'unsupported_tracking_contract'
        if kind == 'cluster-run':
            snapshot = row['cluster_snapshot']
            if active:
                scheduler = snapshot.get('scheduler')
                if isinstance(scheduler, str) and scheduler not in ('slurm', 'lsf'):
                    reason = reason or 'unsupported_tracking_scheduler'
                if not reason and (status not in ('queued', 'running', 'unknown', 'submitting') or
                        not _known_scheduler_attempt(directory, identifier, row) or
                        snapshot.get('transport_kind') != 'ssh-service-local' or
                        snapshot.get('service_binding') != {**host, 'root': str(source)} or scheduler not in ('slurm','lsf') or
                        row['cluster_id'] not in project.get('policy', {}).get('clusters', [])):
                    raise PermissionError('Original scheduler tracking could not be verified')
        elif active:
            reason = 'unsupported_legacy_execution_tracker'
        entry = {'kind':kind, 'id':identifier, 'status':status, 'active':active,
                 'reason':reason, 'visible':visible, 'jobId':row.get('job_id') if isinstance(row.get('job_id'), str) else None}
        if isinstance(row.get('name'), str):
            entry['name'] = row['name'][:200]
        entries.append(entry)
        if reason:
            losses.append({'kind':kind,'id':identifier,'reason':reason})
    if len(losses) > 1024:
        raise ValueError('Legacy tracking loss review exceeds its bound')
    fingerprint = migration_hash([registration, entries])
    return {'inventory':fingerprint, 'losses':losses}, entries


def _prepare_migration(workspace, identity, roots, existing):
    if not 1 <= len(roots) <= MAX_MIGRATION_SOURCES or roots != sorted(set(roots)):
        return None
    workspace = Path(workspace)
    if workspace.resolve(strict=True) != workspace:
        return None
    paths = list(map(Path, roots))
    parent = paths[0].parent
    if any(path.parent != parent or path.resolve(strict=True) != path for path in paths):
        return None
    if not legacy_service_parent(parent) or service_directory(parent.parents[3], parent) != 'verified':
        return None
    previous = None
    if existing:
        if existing['state'] == 'transferred':
            previous, existing = existing, None
        else:
            previous = existing.get('previous')
    # Finish a partially approved older handoff using its original receipt.
    target = Path(existing['owner']['service_root']) if existing else physical_service_root(workspace)
    namespace = existing['owner']['namespace'] if existing else physical_namespace(workspace, identity)
    if (target == physical_service_root(workspace) and os.path.lexists(target.parent)
            and (target.parent.resolve(strict=True) != target.parent or not target.parent.is_dir()
                 or target.parent.stat().st_uid != os.getuid() or target.parent.stat().st_mode & 0o022)):
        return None
    if previous and (previous['owner']['service_root'] not in roots or 'previous' in previous):
        return None
    if os.path.lexists(target):
        if target.is_symlink() or not target.is_dir():
            return None
        receipt = read_private_authority(target / MIGRATION_TARGET_FILE, optional=True)
        if not existing or (receipt != {'workspace':str(workspace),'token':existing['token']} and any(target.iterdir())):
            return None
    if _has_unreviewed_sources(parent, str(workspace), identity, namespace, roots):
        return None
    owner = workspace_owner(namespace, str(target), identity)
    owners = read_workspace_owner(workspace)
    if owners and (owners['identity'] != identity or owners['service_root'] not in {*roots, str(target)}):
        return None
    sources, processes, entries, configurations = [], {}, [], []
    host = {key:identity[key] for key in ('hostname','uid','machineId')}
    for path in paths:
        info = path.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
            return None
        receipt = read_private_authority(path / 'ssh-service.json', limit=4096)
        retired = verified_retired_service(path, receipt)
        if retired:
            if not existing or retired['token'] != existing['token']:
                return None
            receipt = read_private_authority(path / MIGRATION_SOURCE_FILE, limit=4096)
        endpoint = ssh_service_receipt(path.name, receipt)
        process = running(path, detailed=True)
        if process:
            if (retired or process.get('status') == 'unknown' or not hasattr(os, 'pidfd_open') or
                    not hasattr(signal, 'pidfd_send_signal') or
                    endpoint and (endpoint['runtimeId'], endpoint['port']) != (process['runtimeId'], process['port'])):
                return None
            processes[path] = process
        key = migration_hash(['source', str(path), identity])

        def query(database, parameters):
            with closing(sqlite3.connect(database.as_uri() + parameters, uri=True, timeout=2)) as db:
                if retired:
                    verify_migration_database_fence(db, existing['token'])
                inventory, tasks = _retirement_inventory(db, path, str(workspace), identity)
                return inventory, tasks, read_source_configuration(db, path, target, host)

        inventory, tasks, configuration = observe_database(path / 'worker.sqlite', query)
        prior = next((row for row in existing['sources'] if row['root'] == str(path)), {}) if existing else {}
        runtime = (process or endpoint or {}).get('runtimeId') or prior.get('runtimeId')
        sources.append({'sourceId':key,'root':str(path),'configuration':configuration_sha256(configuration),
                        **inventory,**({'runtimeId':runtime} if runtime else {})})
        configurations.append(configuration)
        entries.extend({'sourceId':key,'sourceRoot':str(path),**task} for task in tasks)
    merge_source_configurations(configurations)
    prior_observations = []
    if previous:
        for archived in previous['sources']:
            archive = Path(archived['root'])
            if verified_retired_service(archive, read_private_authority(archive / 'ssh-service.json')) != previous:
                return None

            def prior_tasks(database, parameters):
                with closing(sqlite3.connect(database.as_uri() + parameters, uri=True, timeout=2)) as db:
                    verify_migration_database_fence(db, previous['token'])
                    return _retirement_inventory(db, archive, str(workspace), identity, archived=True)

            inventory, tasks = observe_database(archive / 'worker.sqlite', prior_tasks)
            prior_observations.append(inventory)
            entries.extend({'sourceId':archived['sourceId'],'sourceRoot':str(archive),**task} for task in tasks)
    losses = sum(bool(task['reason']) for task in entries)
    unfinished = sum(task['active'] for task in entries)
    fingerprint = migration_hash([str(workspace), owner, sources, *prior_observations])
    token = migration_hash([str(workspace), owner, roots])
    record = {'schema':1,'workspace':str(workspace),'owner':owner,'token':token,'state':'pending',
              'fingerprint':fingerprint,'sources':sources,**({'previous':previous} if previous else {})}
    if existing and existing['token'] != token:
        return None
    affected = sorted((task for task in entries if task['visible'] and (task['active'] or task['reason'])),
                      key=lambda task: (not task['reason'], not task['active']))
    details = [{**{key:value for key,value in task.items() if value is not None and key not in ('kind','active','reason','visible')},
                'trackingLost':bool(task['reason'])} for task in affected[:_MAX_DETAILS]]
    review = {'fingerprint':fingerprint,'level':'danger' if losses else 'warning' if unfinished else 'ready',
              'unfinishedCount':unfinished,'totalCount':len(entries),'lossCount':losses,'tasks':details,
              'targetNamespace':namespace,'targetRoot':str(target),'tasksTruncated':len(affected) > _MAX_DETAILS}
    if previous:
        review['previousSourceRoots'] = [source['root'] for source in previous['sources']]
    return record, review, processes


def _has_unreviewed_sources(parent, workspace, identity, target_namespace, roots):
    rows, _ = candidates(parent, workspace, identity)
    return any(row.get('binding') and row['root'] not in roots for row in rows.values())



def migration_plan(workspace, identity, result):
    if result.get('reason') != 'competing_service_bindings' or result['sourceCount'] != len(result['migrationSources']):
        return None
    if any(row['hostname'] != identity['hostname'] for row in result['migrationSources']):
        return None
    paths = sorted(row['root'] for row in result['migrationSources'])
    try:
        return _prepare_migration(workspace, identity, paths, read_workspace_migration(workspace))
    except (MigrationScopeBlocked, MigrationConfigurationBlocked):
        raise
    except (OSError, ValueError, TypeError, KeyError, sqlite3.Error) as error:
        raise MigrationScopeBlocked('workspace_migration_source_unverified') from error


@contextmanager
def _migration_lock(path):
    import fcntl
    descriptor = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    try:
        info, target = os.fstat(descriptor), path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022 or
                (info.st_dev, info.st_ino) != (target.st_dev, target.st_ino)):
            raise PermissionError('Unverified workspace migration lock')
        fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        os.close(descriptor)


def _write_migration_record(path, value):
    with stage_private_authority(path, value) as publish:
        publish()


def transfer_workspace_migration(home, workspace, identity, namespace, fingerprint, target_runtime):
    """Retire exactly the supplied review. Ordinary discovery never calls this function."""
    if (not isinstance(fingerprint, str) or not re.fullmatch('[a-f0-9]{64}', fingerprint)
            or not isinstance(target_runtime, str) or not re.fullmatch('[a-f0-9]{20}', target_runtime)):
        return None
    workspace = Path(workspace)
    with ExitStack() as scope:
        scope.enter_context(_migration_lock(workspace / (MIGRATION_FILE + '.lock')))
        observed = read_workspace_migration(workspace)
        if observed and observed['state'] == 'transferred' and observed['fingerprint'] == fingerprint:
            return observed if observed['owner']['identity'] == identity and observed['target']['runtimeId'] == target_runtime else None
        result = discover(home, str(workspace), identity['account'], identity['hostname'], identity['machineId'], namespace, True)
        prepared = migration_plan(str(workspace), identity, result)
        if not prepared or prepared[0]['fingerprint'] != fingerprint:
            return None
        record, _, processes = prepared
        target_namespace = record['owner']['namespace']
        target_port = 20000 + int(hashlib.sha256(target_namespace.encode()).hexdigest()[:8], 16) % 30000
        pending = observed if observed and observed['state'] == 'pending' else None
        if pending:
            if pending['target']['runtimeId'] != target_runtime:
                return None
            target_port = pending['target']['port']
        if target_port not in {item['port'] for item in processes.values()}:
            with socket.socket() as probe:
                try:
                    probe.bind(('127.0.0.1', target_port))
                except OSError as error:
                    if pending or error.errno != errno.EADDRINUSE:
                        raise
                    probe.bind(('127.0.0.1', 0))
                    target_port = probe.getsockname()[1]
        record['target'] = service_endpoint(target_runtime, target_port)
        databases = []
        configurations = []
        pidfds = {}
        target = Path(record['owner']['service_root'])
        host = {key:identity[key] for key in ('hostname','uid','machineId')}
        for source in record['sources']:
            root = Path(source['root'])
            scope.enter_context(_migration_lock(root / 'service-bootstrap.lock'))
            database = root / 'worker.sqlite'
            for file in (database, database.with_name('worker.sqlite-shm'), database.with_name('worker.sqlite-wal')):
                if file == database or os.path.lexists(file):
                    database_stamp(file)
            db = scope.enter_context(closing(sqlite3.connect(database.as_uri()+'?mode=rw', uri=True, timeout=3)))
            db.execute('BEGIN IMMEDIATE')
            inventory, _ = _retirement_inventory(db, root, str(workspace), identity)
            if source['inventory'] != inventory['inventory']:
                return None
            configuration = read_source_configuration(db, root, target, host)
            if source['configuration'] != configuration_sha256(configuration):
                return None
            configurations.append(configuration)
            process = processes.get(root)
            if process:
                descriptor = os.pidfd_open(process['pid'])
                scope.callback(os.close, descriptor)
                if process != running(root, detailed=True) or select.select([descriptor], [], [], 0)[0]:
                    return None
                pidfds[root] = descriptor
            else:
                scope.enter_context(_migration_lock(root / 'service.lock'))
                if running(root) is not None:
                    return None
            marker = read_private_authority(root / 'ssh-service.json', limit=4096)
            retired = verified_retired_service(root, marker)
            if retired:
                verify_migration_database_fence(db, record['token'])
            backup = read_private_authority(root / MIGRATION_SOURCE_FILE, optional=True, limit=4096)
            if not retired and backup is not None and backup != marker:
                return None
            databases.append((root, db, marker, retired))

        merge_source_configurations(configurations)
        _write_migration_record(workspace / MIGRATION_FILE, record)
        for root, db, marker, retired in databases:
            if root in pidfds:
                signal.pidfd_send_signal(pidfds[root], signal.SIGTERM)
                if not select.select([pidfds[root]], [], [], 4)[0]:
                    return None
                scope.enter_context(_migration_lock(root / 'service.lock'))
            scope.enter_context(_migration_lock(root / 'authority.lock'))
            if running(root) is not None:
                return None
            if not retired:
                for query in migration_database_fences(record['token']).values():
                    # Repeating an interrupted transfer does not drop its fence.
                    db.execute(query.replace('CREATE TRIGGER ', 'CREATE TRIGGER IF NOT EXISTS ', 1))
                db.execute(f'PRAGMA user_version={MIGRATION_STORE_SCHEMA}')
                verify_migration_database_fence(db, record['token'])
                db.commit()
                if not os.path.lexists(root / MIGRATION_SOURCE_FILE):
                    _write_migration_record(root / MIGRATION_SOURCE_FILE, marker)
                _write_migration_record(root / 'ssh-service.json', retired_service_marker(root, record))
        for root, db, _, _ in databases:
            if running(root) is not None or not verified_retired_service(root, read_private_authority(root / 'ssh-service.json')):
                return None
            verify_migration_database_fence(db, record['token'])

        if _has_unreviewed_sources(Path(record['sources'][0]['root']).parent, str(workspace), identity, target_namespace,
                                   {source['root'] for source in record['sources']}):
            return None
        if target == physical_service_root(workspace):
            target.parent.mkdir(mode=0o700, exist_ok=True)
            info = target.parent.lstat()
            if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
                return None
        target.mkdir(mode=0o700, exist_ok=True)
        info = target.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            return None
        if any(item.name not in (MIGRATION_TARGET_FILE,'ssh-service.json') for item in target.iterdir()):
            return None
        _write_migration_record(target / MIGRATION_TARGET_FILE, {'workspace':str(workspace),'token':record['token']})
        target_marker = {'schema_version':2,'profile_id':target_namespace,'role':'ssh-login-service',
                         'runtime_id':target_runtime,'port':target_port}
        previous = read_private_authority(target / 'ssh-service.json', optional=True)
        if previous is not None and previous != target_marker:
            return None
        _write_migration_record(target / 'ssh-service.json', target_marker)
        owner = read_workspace_owner(workspace)
        if owner:
            if owner['service_root'] not in {str(target), *(str(root) for root, *_ in databases)}:
                return None
            _write_migration_record(workspace / OWNER_FILE, {**record['owner'], 'state':'reserved'})
        else:
            claim_workspace_owner(workspace, record['owner'])
        transferred = {**record,'state':'transferred'}
        _write_migration_record(workspace / MIGRATION_FILE, transferred)
        return transferred
