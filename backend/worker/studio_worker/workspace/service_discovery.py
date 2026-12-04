"""Read-only shared-filesystem discovery for the SSH probe and worker."""
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
from contextlib import closing
from itertools import islice

if 'observe_database' not in globals():
    from studio_worker.infrastructure.sqlite_snapshot import observe_database

# The desktop embeds this same worker module in the fixed standalone probe.
if 'read_workspace_owner' not in globals():
    from studio_worker.workspace.service_authority import (
        MIGRATION_TARGET_FILE, matches_controller, read_private_authority, read_workspace_migration,
        read_workspace_owner, ssh_service_receipt, verified_retired_service, workspace_owner,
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


def candidate_state(root, workspace, identity):
    namespace = root.name
    try:
        if not owned(root, True) or not os.access(root, os.X_OK):
            return unknown('layout_unverified')
    except OSError:
        return unknown('layout_unverified')
    marker = root / 'ssh-service.json'
    database = root / 'worker.sqlite'
    try:
        if not owned(marker, False, True) or marker.stat().st_size > 4096:
            return unknown('receipt_unverified')
        receipt = json.loads(marker.read_bytes())
        if verified_retired_service(root, receipt):
            return {'namespace':namespace, 'root':str(root), 'retired':True}
        protected = ssh_service_receipt(namespace, receipt)
    except (OSError, ValueError):
        return unknown('receipt_unverified')
    if protected and not os.path.lexists(database):
        return {'namespace': namespace, 'root': str(root), 'binding': None, 'bound': False, 'protected': protected}
    account = identity['account']
    host = {key: identity[key] for key in ('hostname', 'uid', 'machineId')}
    resource = digest(namespace, host['hostname'], host['uid'], host['machineId'], account)
    wid = digest(resource, workspace)
    try:
        rows = workspace_rows(database, wid)
        binding = None
        for (raw,) in rows:
            row = json.loads(raw)
            registered_root = row['root']
            if registered_root != workspace:
                try:
                    if not Path(registered_root).samefile(workspace):
                        continue
                except FileNotFoundError:
                    continue
            registered_host = {**row['host_identity'], 'account': row['account']}
            workspace_owner(namespace, str(root), registered_host)
            registered_resource = digest(namespace, registered_host['hostname'], registered_host['uid'],
                                         registered_host['machineId'], registered_host['account'])
            registered_wid = digest(registered_resource, registered_root)
            if ((row['id'], row['workspace_id'], row['resource_id'], row['profile_id']) !=
                    (registered_wid, registered_wid, registered_resource, namespace) or
                    (registered_host['uid'], registered_host['account']) != (host['uid'], account) or
                    binding is not None):
                return unknown('identity_mismatch')
            binding = registered_host
    except (OSError, ValueError, TypeError, KeyError, sqlite3.Error):
        return unknown('database_unreadable')
    return {'namespace': namespace, 'root': str(root), 'binding': binding, 'bound': bool(rows), 'protected': protected}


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
    roots = list(islice(parent.iterdir(), 257))
    if len(roots) > 256:
        return {}, unknown('scan_limit')
    result, unverified = {}, None
    for root in roots:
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


def discover(home, workspace, account, hostname, machine, local, ready, expected=None):
    parent = home / '.local/state/gpu-sampling-studio/ssh-services'
    uid = os.getuid()
    canonical = 'ws-' + digest(hostname, uid, machine, account, workspace)
    identity = {'account': account, 'hostname': hostname, 'uid': uid, 'machineId': machine}
    owner = read_workspace_owner(workspace)
    migration = read_workspace_migration(workspace)
    retired = []
    if migration:
        if migration['owner']['identity'] != identity:
            return unavailable_owner(migration['owner']['identity'], migration['owner']['service_root'])
        if migration['state'] == 'pending':
            return pending_migration_sources(migration)
        for source in migration['sources']:
            source_root = Path(source['root'])
            if verified_retired_service(source_root, read_private_authority(source_root / 'ssh-service.json')) != migration:
                return unknown('identity_mismatch')
            retired.append(str(source_root))
        if expected and expected['root'] in retired and expected['identity'] == identity:
            expected = None
    if owner:
        if (owner['identity']['account'], owner['identity']['uid']) != (account, uid):
            return unknown('identity_mismatch')
        if owner['identity'] != identity:
            return unavailable_owner(owner['identity'], owner['service_root'])
        root = parent / owner['namespace']
        if (str(root) != owner['service_root'] or expected and
                (expected['namespace'] != owner['namespace'] or expected['identity'] != identity or expected['root'] != str(root))):
            return unknown('identity_mismatch')
    layout = service_directory(home, parent)
    if layout == 'missing' and not expected:
        if owner and owner['state'] != 'reserved':
            return unknown('layout_unverified')
        return {'status': 'new', 'namespace': owner['namespace'], 'authorityReserved': True} if owner else {
            'status': 'new', 'namespace': canonical}
    if layout != 'verified':
        return unknown('layout_unverified')
    rows, unverified = candidates(parent, workspace, identity)
    conflict = competing_bindings(rows, owner)
    if conflict:
        return conflict
    if expected or owner:
        selected = expected or {'namespace': owner['namespace'], 'root': owner['service_root'], 'identity': identity}
        root = parent / selected['namespace']
        if selected['identity'] != identity or selected['root'] != str(root):
            return unknown('identity_mismatch')
        candidate = rows.get(selected['namespace'])
        if (retired and owner and owner['state'] == 'reserved' and not expected and candidate and
                candidate.get('protected') == migration['target'] and not os.path.lexists(root / 'worker.sqlite') and
                read_private_authority(root / MIGRATION_TARGET_FILE, optional=True) == {'workspace': workspace, 'token': migration['token']}):
            return {'status':'new', 'namespace':owner['namespace'], 'authorityReserved':True, 'retiredSourceRoots':retired}
        if candidate is None:
            if owner and owner['state'] == 'reserved' and not expected and not unverified and not root.is_symlink():
                return {'status': 'new', 'namespace': owner['namespace'], 'authorityReserved': True}
            return unverified or unknown('layout_unverified')
        if candidate.get('status') == 'unknown':
            return candidate
        if candidate.get('retired'):
            return unknown('identity_mismatch')
        if candidate['binding'] and candidate['binding'] != identity:
            return unavailable_owner(candidate['binding'], candidate['root'])
        if not candidate['binding'] and not (owner and owner['state'] == 'reserved' and not candidate['bound']):
            return unknown('identity_mismatch')
        state = service_state(candidate, True, expected, owner.get('endpoint') if owner else None)
        if state['status'] == 'existing' and not candidate['binding']:
            state['association'] = 'review'
        if owner and state['status'] in ('existing', 'offline'):
            return {**state, 'authorityReserved': True, **({'retiredSourceRoots': retired} if retired else {})}
        return state
    if unverified:
        return unverified
    matches, unbound, local_candidate = [], [], None
    for namespace, candidate in rows.items():
        if candidate.get('retired'):
            continue
        if candidate['binding'] or namespace == canonical:
            matches.append(candidate)
        elif namespace == local:
            local_candidate = candidate
        elif not candidate['bound']:
            unbound.append(candidate)
    choices = matches or ([local_candidate] if local_candidate else []) + unbound
    if not choices:
        return {'status': 'new', 'namespace': canonical}
    if len(choices) != 1:
        return {'status': 'ambiguous'}
    if choices[0]['binding'] and choices[0]['binding'] != identity:
        return unavailable_owner(choices[0]['binding'], choices[0]['root'])
    result = service_state(choices[0], bool(matches or local_candidate))
    if not ready and result.get('association') == 'review':
        return unknown('unbound_workspace_unconfirmed')
    return result
