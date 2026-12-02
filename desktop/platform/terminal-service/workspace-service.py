"""Read-only discovery for a confirmed SSH account and physical workspace."""
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
from contextlib import closing


def digest(*values):
    return hashlib.sha256(json.dumps(values, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


def owned(path, directory, private=False):
    info = path.lstat()
    return ((stat.S_ISDIR if directory else stat.S_ISREG)(info.st_mode) and info.st_uid == os.getuid()
            and not info.st_mode & (0o077 if private else 0o022))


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
            runtime = (proc / 'cwd').resolve(strict=True)
            if runtime.parent == root / 'runtimes' and re.fullmatch('[a-f0-9]{20}', runtime.name) and 1024 <= int(argv[6]) <= 65535:
                found.append({'runtimeId': runtime.name, 'port': int(argv[6])})
        except (OSError, ValueError, UnicodeError):
            continue
    return found[0] if len(found) == 1 else None


def discover(home, workspace, account, hostname, machine, local, ready):
    parent = home / '.local/state/gpu-sampling-studio/ssh-services'
    uid = os.getuid()
    canonical = 'ws-' + digest(hostname, uid, machine, account, workspace)
    if not parent.exists() and not parent.is_symlink():
        return {'status': 'new', 'namespace': canonical}
    for path in [home, *reversed(list(parent.parents)[:3]), parent]:
        if not owned(path, True):
            return {'status': 'unknown'}
    matches, unbound, local_candidate = [], [], None
    roots = list(parent.iterdir())
    if len(roots) > 256:
        return {'status': 'unknown'}
    for root in roots:
        namespace = root.name
        if not re.fullmatch('[A-Za-z0-9_-]{1,100}', namespace):
            continue
        if not owned(root, True):
            return {'status': 'unknown'}
        marker = root / 'ssh-service.json'
        database = root / 'worker.sqlite'
        if not owned(marker, False, True) or marker.stat().st_size > 4096 or json.loads(marker.read_bytes()) != {
                'schema_version': 1, 'profile_id': namespace, 'role': 'ssh-login-service'} or not owned(database, False):
            return {'status': 'unknown'}
        resource = digest(namespace, hostname, uid, machine, account)
        wid = digest(resource, workspace)
        with closing(sqlite3.connect(database.as_uri() + '?mode=ro', uri=True, timeout=1)) as db:
            exact = db.execute("SELECT data FROM objects WHERE kind='resource-workspace' AND id=?", (wid,)).fetchone()
            any_workspace = db.execute("SELECT 1 FROM objects WHERE kind='resource-workspace' LIMIT 1").fetchone()
        if exact:
            row = json.loads(exact[0])
            if (row.get('id'), row.get('workspace_id'), row.get('resource_id'), row.get('profile_id'),
                row.get('root'), row.get('account'), row.get('host_identity')) != (
                    wid, wid, resource, namespace, workspace, account, {'hostname': hostname, 'uid': uid, 'machineId': machine}):
                return {'status': 'unknown'}
        candidate = {'status': 'existing', 'namespace': namespace, 'root': str(root)}
        if exact or namespace == canonical:
            matches.append(candidate)
        elif namespace == local:
            local_candidate = candidate
        elif not any_workspace and ready:
            unbound.append(candidate)
    choices = matches or ([local_candidate] if local_candidate else unbound)
    if not choices:
        return {'status': 'new', 'namespace': canonical}
    if len(choices) != 1:
        return {'status': 'ambiguous'}
    candidate = choices[0]
    live = running(Path(candidate['root']))
    if not live:
        return {**candidate, 'status': 'offline' if matches or local_candidate else 'unknown'}
    return {**candidate, **live, 'association': 'registered' if matches or local_candidate else 'review'}


if __name__ == '__main__':
    try:
        result = discover(Path(sys.argv[1]), *sys.argv[2:-1], sys.argv[-1] == 'ok')
    except (OSError, ValueError, sqlite3.Error):
        result = {'status': 'unknown'}
    print(json.dumps(result, separators=(',', ':')))
