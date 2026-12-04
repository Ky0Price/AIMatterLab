"""Read-only discovery for a confirmed SSH account and physical workspace."""
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
import tempfile
from contextlib import closing
from itertools import islice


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


def running(root):
    found = []
    for proc in Path('/proc').iterdir():
        if not proc.name.isdecimal():
            continue
        try:
            if proc.stat().st_uid != os.getuid():
                continue
            with (proc / 'cmdline').open('rb') as stream:
                argv = stream.read(8193).decode().rstrip('\0').split('\0')
            if len(argv) != 7 or argv[1:6] != ['-m', 'studio_worker.server', '--root', str(root), '--port']:
                continue
        except (OSError, ValueError, UnicodeError):
            continue
        try:
            runtime = (proc / 'cwd').resolve(strict=True)
            port = int(argv[6])
            if runtime.parent != root / 'runtimes' or not re.fullmatch('[a-f0-9]{20}', runtime.name) or not 1024 <= port <= 65535:
                return unknown('process_unverified')
        except (OSError, ValueError):
            return unknown('process_unverified')
        found.append({'runtimeId': runtime.name, 'port': port})
    if len(found) > 1:
        return unknown('process_unverified')
    return found[0] if found else None


def database_stamp(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        raise PermissionError('Unverified service database')
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def wal_stamp(path):
    try:
        return database_stamp(path)
    except FileNotFoundError:
        return None


def copy_database(path, target, size):
    # Private, size-bounded snapshots keep SQLite WAL-index writes away from live paths.
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as source, target.open('wb') as output:
        for offset in range(0, size, 1024 * 1024):
            output.write(source.read(min(size - offset, 1024 * 1024)))
        if output.tell() != size or source.read(1):
            raise OSError('Service database changed during discovery')


def workspace_rows(database, wid):
    wal = database.with_name(database.name + '-wal')
    db_before, wal_before = database_stamp(database), wal_stamp(wal)

    def query(path, parameters):
        with closing(sqlite3.connect(path.as_uri() + parameters, uri=True, timeout=1)) as db:
            exact = db.execute("SELECT data FROM objects WHERE kind='resource-workspace' AND id=?", (wid,)).fetchone()
            any_workspace = db.execute("SELECT 1 FROM objects WHERE kind='resource-workspace' LIMIT 1").fetchone()
        return exact, any_workspace

    if wal_before and wal_before[2]:
        if db_before[2] + wal_before[2] > 256 * 1024 ** 2:
            raise OSError('Service database snapshot exceeds the discovery limit')
        with tempfile.TemporaryDirectory(prefix='aimatterlab-discovery-') as temporary:
            snapshot = Path(temporary) / database.name
            copy_database(database, snapshot, db_before[2])
            copy_database(wal, snapshot.with_name(wal.name), wal_before[2])
            if (db_before, wal_before) != (database_stamp(database), wal_stamp(wal)):
                raise OSError('Service database changed during discovery')
            return query(snapshot, '?mode=ro')
    rows = query(database, '?mode=ro&immutable=1')
    if (db_before, wal_before) != (database_stamp(database), wal_stamp(wal)):
        raise OSError('Service database changed during discovery')
    return rows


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
        if not owned(marker, False, True) or marker.stat().st_size > 4096 or json.loads(marker.read_bytes()) != {
                'schema_version': 1, 'profile_id': namespace, 'role': 'ssh-login-service'}:
            return unknown('receipt_unverified')
    except (OSError, ValueError):
        return unknown('receipt_unverified')
    account = identity['account']
    host = {key: identity[key] for key in ('hostname', 'uid', 'machineId')}
    resource = digest(namespace, host['hostname'], host['uid'], host['machineId'], account)
    wid = digest(resource, workspace)
    try:
        exact, any_workspace = workspace_rows(database, wid)
        if exact:
            row = json.loads(exact[0])
            if not isinstance(row, dict) or (row.get('id'), row.get('workspace_id'), row.get('resource_id'), row.get('profile_id'),
                    row.get('root'), row.get('account'), row.get('host_identity')) != (wid, wid, resource, namespace, workspace, account, host):
                return unknown('identity_mismatch')
    except (OSError, ValueError, TypeError, sqlite3.Error):
        return unknown('database_unreadable')
    return {'namespace': namespace, 'root': str(root), 'exact': bool(exact), 'bound': bool(any_workspace)}


def service_state(candidate, known, expected=None):
    root = Path(candidate['root'])
    live = running(root)
    if live and live.get('status') == 'unknown':
        return live
    if not live and not known:
        return unknown('unbound_offline')
    if live and expected and (live['port'], live['runtimeId']) != (expected['port'], expected['runtimeId']):
        return unknown('identity_mismatch')
    scope = {'namespace': candidate['namespace'], 'root': str(root)}
    if not live:
        return {**scope, 'status': 'offline'}
    return {**scope, **live, 'status': 'existing', 'association': 'registered' if known else 'review'}


def discover(home, workspace, account, hostname, machine, local, ready, expected=None):
    parent = home / '.local/state/gpu-sampling-studio/ssh-services'
    uid = os.getuid()
    canonical = 'ws-' + digest(hostname, uid, machine, account, workspace)
    identity = {'account': account, 'hostname': hostname, 'uid': uid, 'machineId': machine}
    layout = service_directory(home, parent)
    if layout == 'missing' and not expected:
        return {'status': 'new', 'namespace': canonical}
    if layout != 'verified':
        return unknown('layout_unverified')
    if expected:
        root = parent / expected['namespace']
        if expected['identity'] != identity or expected['root'] != str(root):
            return unknown('identity_mismatch')
        candidate = candidate_state(root, workspace, identity)
        if candidate.get('status') == 'unknown':
            return candidate
        if not candidate['exact']:
            return unknown('identity_mismatch')
        return service_state(candidate, True, expected)
    matches, unbound, local_candidate = [], [], None
    roots = list(islice(parent.iterdir(), 257))
    if len(roots) > 256:
        return unknown('scan_limit')
    for root in roots:
        namespace = root.name
        if not re.fullmatch('[A-Za-z0-9_-]{1,100}', namespace):
            continue
        candidate = candidate_state(root, workspace, identity)
        if candidate.get('status') == 'unknown':
            return candidate
        if candidate['exact'] or namespace == canonical:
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
    result = service_state(choices[0], bool(matches or local_candidate))
    if not ready and result.get('association') == 'review':
        return unknown('unbound_workspace_unconfirmed')
    return result


if __name__ == '__main__':
    try:
        expected = json.loads(sys.argv[8]) if len(sys.argv) > 8 else None
        result = discover(Path(sys.argv[1]), *sys.argv[2:7], sys.argv[7] == 'ok', expected)
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error):
        result = unknown('probe_unavailable')
    print(json.dumps(result, separators=(',', ':')))
