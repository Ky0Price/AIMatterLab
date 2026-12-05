"""Read-only shared-filesystem discovery for the SSH probe and worker."""
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
from contextlib import closing

if 'observe_database' not in globals():
    from studio_worker.infrastructure.sqlite_snapshot import observe_database

# The desktop embeds this same worker module in the fixed standalone probe.
if 'read_workspace_owner' not in globals():
    from studio_worker.workspace.service_authority import (
        MIGRATION_TARGET_FILE, matches_controller, read_private_authority, read_workspace_migration,
        read_workspace_owner, ssh_service_receipt, verified_retired_service, workspace_owner,
        is_physical_service_root, migration_records, physical_service_root, service_namespace,
    )


def digest(*values):
    return hashlib.sha256(json.dumps(values, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


def owned(path, directory, private=False):
    info = path.lstat()
    return ((stat.S_ISDIR if directory else stat.S_ISREG)(info.st_mode) and info.st_uid == os.getuid()
            and not info.st_mode & (0o077 if private else 0o022))


def unknown(reason):
    return {'status': 'unknown', 'reason': reason}


def service_directory(home, parent):
    for path in [home, *reversed(list(parent.parents)[:3]), parent]:
        try:
            if not owned(path, True) or not os.access(path, os.X_OK):
                return 'layout_unverified'
        except FileNotFoundError:
            return 'missing'
        except OSError:
            return 'layout_unverified'
    return 'verified'


def running(root, *, detailed=False):
    found = []
    for proc in Path('/proc').iterdir():
        if not proc.name.isdecimal():
            continue
        try:
            if proc.stat().st_uid != os.getuid():
                continue
            with (proc / 'cmdline').open('rb') as stream:
                argv = stream.read(8193).decode().rstrip('\0').split('\0')
            if len(argv) not in (7, 8) or not matches_controller(argv, root, argv[6]):
                continue
        except (OSError, ValueError, UnicodeError):
            continue
        try:
            runtime = (proc / 'cwd').resolve(strict=True)
            port = int(argv[6])
            if runtime.parent != root / 'runtimes' or not re.fullmatch('[a-f0-9]{20}', runtime.name) or not 1024 <= port <= 65535:
                return unknown('process_unverified')
            if detailed:
                with (proc / 'stat').open('rb') as stream:
                    start = stream.read(8193).decode().rsplit(')', 1)[1].split()[19]
        except (OSError, ValueError, IndexError):
            return unknown('process_unverified')
        found.append({'runtimeId': runtime.name, 'port': port,
                      **({'pid': int(proc.name), 'start': start, 'argv': argv} if detailed else {})})
    if len(found) > 1:
        return unknown('process_unverified')
    return found[0] if found else None


def workspace_rows(database, wid):
    def query(path, parameters):
        with closing(sqlite3.connect(path.as_uri() + parameters, uri=True, timeout=1)) as db:
            exact = db.execute("SELECT data FROM objects WHERE kind='resource-workspace' AND id=?", (wid,)).fetchone()
            other = db.execute("SELECT data FROM objects WHERE kind='resource-workspace' AND id<>? LIMIT 513", (wid,)).fetchall()
        if len(other) > 512:
            raise OSError('Service workspace registrations exceed the discovery limit')
        return ([exact] if exact else []) + other

    return observe_database(database, query)


def historical_job_binding(database, root, workspace, identity):
    """Establish a workspace from an original scheduler receipt and its private service database."""
    workfiles = Path(workspace) / 'workfile'

    def query(path, parameters):
        with closing(sqlite3.connect(path.as_uri() + parameters, uri=True, timeout=1)) as db:
            try:
                records = db.execute("""SELECT data FROM objects WHERE kind='cluster-run' AND json_valid(data)
                    AND instr(json_extract(data, '$.remote_directory'), ?) = 1""", (str(workfiles) + '/',))
            except sqlite3.OperationalError as error:
                if 'no such function' not in str(error):
                    raise
                records = db.execute("SELECT data FROM objects WHERE kind='cluster-run'")
            for (raw,) in records:
                job = json.loads(raw)
                if not isinstance(job.get('remote_directory'), str) or not job['remote_directory'].startswith(str(workfiles) + '/'):
                    continue
                snapshot = job.get('cluster_snapshot') or {}
                binding = snapshot.get('service_binding') or {}
                if (snapshot.get('transport_kind') != 'ssh-service-local' or binding.get('root') != str(root)
                        or binding.get('uid') != identity['uid'] or snapshot.get('username') != identity['account']):
                    continue
                remote = Path(job['remote_directory']).resolve()
                # A nested physical workspace also has its own workfile tree.
                nearest = next((p for p in remote.parents if p.name == 'workfile' and (p.parent / 'software').is_dir()), None)
                if nearest != workfiles:
                    continue
                host = {key: binding[key] for key in ('hostname','uid','machineId')}
                host['account'] = identity['account']
                workspace_owner(root.name, str(root), host)
                return host
        return None

    return observe_database(database, query)


def candidate_state(root, workspace, identity):
    try:
        namespace = service_namespace(root)
        if not owned(root, True) or not os.access(root, os.X_OK):
            return unknown('layout_unverified')
    except (OSError, ValueError):
        return unknown('layout_unverified')
    marker = root / 'ssh-service.json'
    invalid_receipt = False
    database = root / 'worker.sqlite'
    try:
        if not owned(marker, False, True) or marker.stat().st_size > 4096:
            raise PermissionError('Unverified service receipt')
        receipt = json.loads(marker.read_bytes())
        if verified_retired_service(root, receipt):
            return {'namespace':namespace, 'root':str(root), 'retired':True}
        protected = ssh_service_receipt(namespace, receipt)
    except (OSError, ValueError, TypeError, KeyError):
        # A damaged receipt matters when this database identifies the selected workspace.
        protected = None
        invalid_receipt = True
    if protected and not os.path.lexists(database):
        return {'namespace': namespace, 'root': str(root), 'binding': None, 'bound': False, 'protected': protected}
    account = identity['account']
    host = {key: identity[key] for key in ('hostname', 'uid', 'machineId')}
    resource = digest(namespace, host['hostname'], host['uid'], host['machineId'], account)
    wid = digest(resource, workspace)
    matched_directory = False
    unresolved = {'namespace':namespace, 'root':str(root), 'binding':identity, **unknown('identity_mismatch')}
    try:
        rows = workspace_rows(database, wid)
        binding = None
        for (raw,) in rows:
            try:
                row = json.loads(raw)
            except (ValueError,TypeError):
                continue
            if not isinstance(row, dict) or not isinstance(row.get('root'), str) or not Path(row['root']).is_absolute():
                continue
            registered_root = row['root']
            if registered_root != workspace:
                try:
                    if not Path(registered_root).samefile(workspace):
                        continue
                except OSError:
                    continue
            matched_directory = True
            registered_host = {**row['host_identity'], 'account': row['account']}
            workspace_owner(namespace, str(root), registered_host)
            registered_resource = digest(namespace, registered_host['hostname'], registered_host['uid'],
                                         registered_host['machineId'], registered_host['account'])
            registered_wid = digest(registered_resource, registered_root)
            if ((row['id'], row['workspace_id'], row['resource_id'], row['profile_id']) !=
                    (registered_wid, registered_wid, registered_resource, namespace) or
                    (registered_host['uid'], registered_host['account']) != (host['uid'], account) or
                    binding is not None):
                return unresolved
            binding = registered_host
    except (OSError, ValueError, TypeError, KeyError, sqlite3.Error):
        return unresolved if matched_directory else unknown('database_unreadable')
    if binding is None and not is_physical_service_root(root):
        try:
            binding = historical_job_binding(database, root, workspace, identity)
        except (OSError, ValueError, TypeError, KeyError, sqlite3.Error):
            return unknown('database_unreadable')
    if invalid_receipt and not binding:
        return unknown('receipt_unverified')
    return {'namespace':namespace, 'root':str(root), 'binding':binding, 'bound':bool(rows), 'protected':protected,
            **(unknown('receipt_unverified') if invalid_receipt else {})}


def service_state(candidate, known, expected=None, endpoint=None):
    root = Path(candidate['root'])
    live = running(root)
    if live and live.get('status') == 'unknown':
        return live
    if not live and not known:
        return unknown('unbound_offline')
    if live and expected and (live['port'], live['runtimeId']) != (expected['port'], expected['runtimeId']):
        return unknown('identity_mismatch')
    protected = candidate.get('protected')
    if protected and live and protected != live:
        return unknown('identity_mismatch')
    endpoint = protected or endpoint
    if live and endpoint and live['port'] != endpoint['port']:
        return unknown('identity_mismatch')
    scope = {'namespace': candidate['namespace'], 'root': str(root)}
    if not live:
        return {**scope, 'status': 'offline', **(endpoint or {}), **({'registeredEndpoint': True} if endpoint else {})}
    return {**scope, **live, 'status': 'existing', 'association': 'registered' if known else 'review'}


def candidates(parent, workspace, identity, *, exclude=None):
    result, unverified = {}, None
    for root in parent.iterdir():
        if root.name == exclude or not re.fullmatch('[A-Za-z0-9_-]{1,100}', root.name):
            continue
        result[root.name] = candidate_state(root, workspace, identity)
        if result[root.name].get('status') == 'unknown' and unverified is None:
            unverified = result[root.name]
    return result, unverified


def competing_bindings(rows, owner=None):
    bindings = [row for row in rows.values() if row.get('binding')]
    if len(bindings) > 1 or owner and any(row['namespace'] != owner['namespace'] for row in bindings):
        return {'status': 'ambiguous', 'reason': 'competing_service_bindings', 'sourceCount': len(bindings),
                'migrationSources': [{'root': row['root'], 'hostname': row['binding']['hostname']}
                                     for row in sorted(bindings, key=lambda row: row['root'])[:8]]}
    return None


def unavailable_owner(binding, root):
    return {**unknown('owner_host_unavailable'), 'ownerHostname': binding['hostname'], 'ownerRoot': root}


def pending_migration_sources(record):
    roots = [source['root'] for source in record['sources']]
    return {'status':'ambiguous', 'reason':'competing_service_bindings', 'sourceCount':len(roots),
            'migrationSources':[{'root':root, 'hostname':record['owner']['identity']['hostname']} for root in roots]}


def physical_namespace(workspace, identity):
    return 'ws-' + digest(identity['uid'], identity['account'], str(workspace))


def legacy_handoff(bindings):
    sources = sorted(bindings, key=lambda row: row['root'])
    return {'status':'ambiguous', 'reason':'competing_service_bindings', 'sourceCount':len(sources),
            'migrationSources':[{'root':row['root'], 'hostname':row['binding']['hostname']} for row in sources[:8]]}


def discover(home, workspace, account, hostname, machine, local, ready, expected=None):
    workspace = str(Path(workspace).resolve())
    parent = home / '.local/state/gpu-sampling-studio/ssh-services'
    identity = {'account':account, 'hostname':hostname, 'uid':os.getuid(), 'machineId':machine}
    owner = read_workspace_owner(workspace)
    if owner:
        if (owner['identity']['account'], owner['identity']['uid']) != (account, identity['uid']):
            return unknown('identity_mismatch')
        if owner['identity'] != identity:
            return unavailable_owner(owner['identity'], owner['service_root'])
        recorded = Path(owner['service_root'])
        if is_physical_service_root(recorded):
            if not recorded.parent.parent.samefile(workspace):
                return unknown('identity_mismatch')
            workspace = str(recorded.parent.parent)
        elif recorded.parent != parent or recorded.name != owner['namespace']:
            return unknown('identity_mismatch')
    target = physical_service_root(workspace)
    namespace = owner['namespace'] if owner and owner['service_root'] == str(target) else physical_namespace(workspace, identity)
    migration = read_workspace_migration(workspace)
    retired = []
    if migration:
        if migration['owner']['identity'] != identity:
            return unavailable_owner(migration['owner']['identity'], migration['owner']['service_root'])
        if migration['state'] == 'pending':
            return pending_migration_sources(migration)
        for generation in migration_records(migration):
            for source in generation['sources']:
                root = Path(source['root'])
                if verified_retired_service(root, read_private_authority(root / 'ssh-service.json')) != generation:
                    return unknown('identity_mismatch')
                retired.append(str(root))
        if expected and expected['root'] in retired and expected['identity'] == identity:
            expected = None

    # The account directory is only a catalogue of possible legacy sources.
    # An entry must provide evidence for this physical directory to affect it.
    known_physical = owner and owner['service_root'] == str(target)
    # A registered workspace owns its normal reconnection path. Initial discovery
    # checks the legacy catalogue, while reconnect reads just the recorded root.
    rows = {}
    if not known_physical and service_directory(home, parent) == 'verified':
        rows, _ = candidates(parent, workspace, identity)
    bound = [row for row in rows.values() if row.get('binding')]
    if owner and not known_physical:
        selected = rows.get(owner['namespace'])
        if not selected or not selected.get('binding'):
            # The physical owner receipt itself is positive evidence, even when
            # its original service is offline or the SQLite record is damaged.
            bound.append({'root':owner['service_root'],'binding':owner['identity']})
    if bound:
        if len(bound) == 1 and bound[0]['binding'] != identity:
            return unavailable_owner(bound[0]['binding'], bound[0]['root'])
        return legacy_handoff(bound)
    if expected and (expected['namespace'] != namespace or expected['identity'] != identity or expected['root'] != str(target)):
        return unknown('identity_mismatch')

    scope = {'namespace':namespace, 'root':str(target)}
    if owner:
        scope['authorityReserved'] = True
    if retired:
        scope['retiredSourceRoots'] = retired
    if os.path.lexists(target.parent) and not owned(target.parent, True):
        return unknown('layout_unverified')
    if not os.path.lexists(target):
        if expected or owner and owner['state'] != 'reserved':
            return unknown('layout_unverified')
        return {**scope, 'status':'new'}
    if not owner or not owned(target, True):
        return unknown('layout_unverified')
    if not os.path.lexists(target / 'ssh-service.json') and not any(target.iterdir()) and owner['state'] == 'reserved' and not expected:
        return {**scope, 'status':'new'}
    candidate = candidate_state(target, workspace, identity)
    if candidate.get('status') == 'unknown':
        return candidate
    if candidate.get('retired') or candidate.get('binding') not in (None, identity):
        return unknown('identity_mismatch')
    if not candidate['binding'] and (owner['state'] != 'reserved' or candidate['bound']):
        return unknown('identity_mismatch')
    if (migration and not expected and owner['state'] == 'reserved' and candidate.get('protected') == migration['target']
            and not os.path.lexists(target / 'worker.sqlite') and read_private_authority(target / MIGRATION_TARGET_FILE, optional=True)
            == {'workspace':workspace,'token':migration['token']}):
        return {**scope,'status':'new',**migration['target']}
    state = service_state(candidate, True, expected, owner.get('endpoint'))
    return {**state, **scope} if state['status'] in ('existing','offline') else state
