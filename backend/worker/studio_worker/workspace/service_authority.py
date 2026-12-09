"""Durable ownership of one physical workspace, shared by the worker and the SSH setup probe."""
from contextlib import contextmanager
import json
import errno
import hashlib
import os
import re
import stat
from pathlib import Path
from uuid import uuid4


OWNER_FILE = '.aimatterlab-job-service.json'
PROTECTED_CONTROLLER_FLAG = '--ssh-authority-v2'
MIGRATION_FILE = '.aimatterlab-workspace-migration.json'
MIGRATION_SOURCE_FILE = '.retired-ssh-service.json'
MIGRATION_TARGET_FILE = '.workspace-migration.json'
MIGRATION_DB_AUTHORITY = 'studio_workspace_migration_owner'
MAX_MIGRATION_SOURCES = 8
MIGRATION_STORE_SCHEMA = 3


def physical_service_root(workspace):
    return Path(workspace) / '.aimatterlab' / 'job-service'


def is_physical_service_root(root):
    return Path(root).parts[-2:] == ('.aimatterlab', 'job-service')


def canonical_owner_workspace(workspace):
    directory = Path(workspace).resolve()
    owner = read_workspace_owner(directory)
    if owner:
        root = Path(owner['service_root'])
        if is_physical_service_root(root):
            if not root.parent.parent.samefile(directory):
                raise PermissionError('Workspace registration points to another physical directory')
            return root.parent.parent
    return directory


def legacy_service_parent(path):
    return Path(path).parts[-4:] == ('.local', 'state', 'gpu-sampling-studio', 'ssh-services')


def service_namespace(root):
    root = Path(root)
    if not is_physical_service_root(root):
        return root.name
    owner = read_workspace_owner(root.parent.parent)
    if not owner or owner['service_root'] != str(root):
        raise PermissionError('Workspace service registration cannot be verified')
    return owner['namespace']


def workspace_owner(namespace, service_root, identity):
    if not isinstance(namespace, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', namespace):
        raise ValueError('Invalid workspace service namespace')
    if (not isinstance(service_root, str) or not Path(service_root).is_absolute() or
            str(Path(service_root)) != service_root or '..' in Path(service_root).parts):
        raise ValueError('Invalid workspace service directory')
    if (not isinstance(identity, dict) or set(identity) != {'hostname', 'uid', 'machineId', 'account'} or
            type(identity['uid']) is not int or identity['uid'] < 0 or
            any(not isinstance(identity[key], str) or not identity[key] or len(identity[key]) > 256
                or re.search(r'[\x00-\x1f\x7f]', identity[key])
                for key in ('hostname', 'machineId', 'account'))):
        raise ValueError('Invalid workspace service identity')
    return {'schema': 1, 'namespace': namespace, 'service_root': service_root, 'identity': identity}


def service_endpoint(runtime_id, port):
    if not isinstance(runtime_id, str) or not re.fullmatch('[a-f0-9]{20}', runtime_id):
        raise ValueError('Invalid workspace service runtime')
    if type(port) is not int or not 1024 <= port <= 65535:
        raise ValueError('Invalid workspace service port')
    return {'runtimeId': runtime_id, 'port': port}


def ssh_service_receipt(namespace, value):
    legacy = {'schema_version': 1, 'profile_id': namespace, 'role': 'ssh-login-service'}
    if not isinstance(namespace, str) or not re.fullmatch('[A-Za-z0-9_-]{1,100}', namespace):
        raise ValueError('Invalid SSH service namespace')
    if value == legacy:
        return None
    if isinstance(value, dict):
        endpoint = service_endpoint(value.get('runtime_id'), value.get('port'))
        if value == {**legacy, 'schema_version': 2, 'runtime_id': endpoint['runtimeId'], 'port': endpoint['port']}:
            return endpoint
    raise ValueError('Invalid SSH service namespace receipt')


def read_ssh_service_authority(root):
    marker = Path(root) / 'ssh-service.json'
    descriptor = os.open(marker, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(descriptor, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
                or info.st_size > 4096):
            raise PermissionError('SSH service namespace receipt unavailable')
        return ssh_service_receipt(service_namespace(root), json.loads(stream.read(4097)))


def stage_ssh_service_authority(root, endpoint):
    """Write and flush the receipt before changing the controller recorded at the root."""
    marker = Path(root) / 'ssh-service.json'
    read_ssh_service_authority(root)
    value = {'schema_version': 1, 'profile_id': service_namespace(root), 'role': 'ssh-login-service'}
    if endpoint is not None:
        checked = service_endpoint(endpoint['runtimeId'], endpoint['port'])
        value.update(schema_version=2, runtime_id=checked['runtimeId'], port=checked['port'])
    return stage_private_authority(marker, value)


@contextmanager
def stage_private_authority(marker, value):
    private = marker.with_name(marker.name + '.' + uuid4().hex)
    descriptor = os.open(private, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(descriptor, 'w', encoding='utf-8') as stream:
            json.dump(value, stream, sort_keys=True, separators=(',', ':'))
            stream.flush()
            os.fsync(stream.fileno())
        directory = os.open(marker.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(directory)

            def publish():
                os.replace(private, marker)
                os.fsync(directory)

            yield publish
        finally:
            os.close(directory)
    finally:
        private.unlink(missing_ok=True)


def protect_ssh_service_authority(root, runtime_id, port):
    """Pin a newly created or explicitly reviewed controller under the root controller lock."""
    with stage_ssh_service_authority(root, service_endpoint(runtime_id, port)) as publish:
        publish()


def read_private_authority(path, *, optional=False, limit=1024 * 1024):
    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        if optional:
            return None
        raise
    with os.fdopen(descriptor, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
                or info.st_size > limit):
            raise PermissionError('Workspace migration receipt unavailable')
        return json.loads(stream.read(limit + 1))


def migration_hash(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def read_workspace_migration(workspace):
    workspace = Path(workspace)
    record = read_private_authority(workspace / MIGRATION_FILE, optional=True)
    if record is None:
        return None
    return _validate_workspace_migration(workspace, record)


def _validate_workspace_migration(workspace, record, *, predecessor=False):
    required = {'schema', 'workspace', 'state', 'owner', 'token', 'fingerprint', 'sources', 'target'}
    if (not isinstance(record, dict) or record.keys() not in (required, required | {'previous'})
            or record['schema'] != 1 or record['state'] not in ('pending', 'transferred') or record['workspace'] != str(workspace)
            or record['owner'] != owner_identity(record['owner']) or not re.fullmatch('[a-f0-9]{64}', record['fingerprint'])
            or record['target'] != service_endpoint(record['target']['runtimeId'], record['target']['port'])):
        raise ValueError('Invalid workspace migration receipt')
    target = Path(record['owner']['service_root'])
    sources = record['sources']
    physical = target == physical_service_root(workspace)
    if not physical and not legacy_service_parent(target.parent):
        raise ValueError('Invalid workspace migration target')
    if not isinstance(sources, list) or not (1 if physical else 2) <= len(sources) <= MAX_MIGRATION_SOURCES:
        raise ValueError('Invalid workspace migration sources')
    for source in sources:
        path = Path(source['root'])
        if (path == target or not path.is_absolute() or '..' in path.parts or not legacy_service_parent(path.parent)
                or path.parent != Path(sources[0]['root']).parent or not physical and path.parent != target.parent
                or not re.fullmatch('[A-Za-z0-9_-]{1,100}', path.name)
                or source['sourceId'] != migration_hash(['source', str(path), record['owner']['identity']])
                or not isinstance(source.get('losses'), list) or not re.fullmatch('[a-f0-9]{64}', source['inventory'])
                or not isinstance(source.get('configuration'), str) or not re.fullmatch('[a-f0-9]{64}', source['configuration'])):
            raise ValueError('Invalid workspace migration source scope')
    roots = [source['root'] for source in sources]
    if roots != sorted(set(roots)) or record['token'] != migration_hash([str(workspace), record['owner'], roots]):
        raise ValueError('Invalid workspace migration scope')
    if 'previous' in record:
        if predecessor or not physical:
            raise ValueError('Invalid historical workspace migration')
        prior = _validate_workspace_migration(workspace, record['previous'], predecessor=True)
        if (prior['state'] != 'transferred' or prior['owner']['service_root'] not in roots or
                prior['owner']['identity'] != record['owner']['identity'] or
                set(roots).intersection(row['root'] for row in prior['sources'])):
            raise ValueError('Invalid predecessor workspace migration')
    return record


def migration_records(record):
    return [record, record['previous']] if 'previous' in record else [record]


def retired_service_marker(root, record):
    return {'schema_version': 3, 'profile_id': root.name, 'role': 'retired-workspace-service',
            'workspace': record['workspace'], 'target_root': record['owner']['service_root'], 'token': record['token']}


def verified_retired_service(root, value):
    if not isinstance(value, dict) or value.get('role') != 'retired-workspace-service':
        return None
    record = read_workspace_migration(value['workspace'])
    record = next((item for item in migration_records(record) if item['token'] == value.get('token')), None) if record else None
    if (not record or value != retired_service_marker(root, record)
            or str(root) not in {row['root'] for row in record['sources']}):
        raise PermissionError('Legacy service retirement unavailable')
    original = read_private_authority(root / MIGRATION_SOURCE_FILE, limit=4096)
    ssh_service_receipt(root.name, original)
    return record


def migrated_workspace_sources(root):
    root = Path(root)
    index = read_private_authority(root / MIGRATION_TARGET_FILE, optional=True)
    if index is None:
        return None
    record = read_workspace_migration(index['workspace'])
    owner = read_workspace_owner(index['workspace'])
    if (not record or record['state'] != 'transferred' or record['owner']['service_root'] != str(root) or
            not owner or owner_identity(owner) != record['owner'] or index != {'workspace':record['workspace'],'token':record['token']}):
        raise PermissionError('Original workspace handoff is unconfirmed')
    for generation in migration_records(record):
        for source in generation['sources']:
            archive = Path(source['root'])
            if verified_retired_service(archive, read_private_authority(archive / 'ssh-service.json')) != generation:
                raise PermissionError('Original job-service retirement cannot be verified')
    return record


def migration_database_fences(token):
    if not re.fullmatch('[a-f0-9]{64}', token):
        raise ValueError('Invalid workspace migration database authority')
    return {
        f'workspace_retired_{table}_{operation}':
        f"""CREATE TRIGGER workspace_retired_{table}_{operation} BEFORE {operation} ON {table}
         WHEN coalesce({MIGRATION_DB_AUTHORITY}(), '') <> '{token}'
         BEGIN SELECT RAISE(ABORT, 'workspace_service_retired'); END"""
        for table in ('objects','runs','events') for operation in ('INSERT','UPDATE','DELETE')
    }


def verify_migration_database_fence(db, token):
    expected = migration_database_fences(token)
    queries = db.execute("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'workspace_retired_%'")
    if {name:' '.join(sql.split()) for name, sql in queries} != {name:' '.join(sql.split()) for name, sql in expected.items()}:
        raise PermissionError('Legacy job database write fence unavailable')
    if db.execute('PRAGMA user_version').fetchone()[0] != MIGRATION_STORE_SCHEMA:
        raise PermissionError('Legacy job database format fence unavailable')


def controller_argv(root, port, *, protected=False):
    return ['-m', 'studio_worker.server', '--root', str(root), '--port', str(port),
            *([PROTECTED_CONTROLLER_FLAG] if protected else [])]


def matches_controller(argv, root, port):
    return argv[1:] in (controller_argv(root, port), controller_argv(root, port, protected=True))


def owner_identity(value):
    return workspace_owner(value['namespace'], value['service_root'], value['identity'])


def read_workspace_owner(workspace):
    return _read_workspace_owner(Path(workspace) / OWNER_FILE)


def _read_workspace_owner(path, *, dir_fd=None):
    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dir_fd)
    except FileNotFoundError:
        return None
    with os.fdopen(descriptor, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_size > 8192:
            raise PermissionError('Workspace service registration cannot be verified')
        value = json.loads(stream.read(8193))
    if not isinstance(value, dict) or value.get('state') not in ('reserved', 'registered'):
        raise ValueError('Invalid workspace service registration')
    expected = {**owner_identity(value), 'state': value['state']}
    if value['state'] == 'registered' and 'endpoint' in value:
        expected['endpoint'] = service_endpoint(value['endpoint']['runtimeId'], value['endpoint']['port'])
    if value != expected:
        raise ValueError('Invalid workspace service registration')
    return value


def claim_workspace_owner(workspace, owner, *, registered=False, endpoint=None):
    """Pin the verified physical directory before reading or publishing its receipt."""
    if owner_identity(owner) != owner:
        raise ValueError('Invalid workspace service owner')
    selected = Path(workspace)
    selected_info = selected.stat()
    directory = selected.resolve(strict=True)
    directory_fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.fstat(directory_fd)
        if not (os.path.samestat(info, selected_info) and os.path.samestat(info, selected.stat())):
            raise PermissionError('Workspace directory changed during registration')
        root = Path(owner['service_root'])
        # Legacy service roots are checked by their original binding or migration,
        # not by deriving a workspace from the service path.
        if is_physical_service_root(root) and not os.path.samestat(info, root.parent.parent.stat()):
            raise PermissionError('Workspace registration points to another physical directory')
        return _claim_workspace_owner(directory_fd, owner, registered=registered, endpoint=endpoint)
    finally:
        os.close(directory_fd)


def _reuse_workspace_owner(existing, owner, registered, endpoint):
    if owner_identity(existing) != owner:
        raise PermissionError('Another job service owns this physical workspace')
    return not registered or (existing['state'] == 'registered'
                              and (endpoint is None or endpoint == existing.get('endpoint')))


def _claim_workspace_owner(directory_fd, owner, *, registered, endpoint):
    existing = _read_workspace_owner(OWNER_FILE, dir_fd=directory_fd)
    if existing is not None and _reuse_workspace_owner(existing, owner, registered, endpoint):
        return existing
    value = {**owner, 'state': 'registered' if registered else 'reserved'}
    if endpoint is not None:
        if not registered or endpoint != service_endpoint(endpoint['runtimeId'], endpoint['port']):
            raise ValueError('Invalid workspace service endpoint')
        value['endpoint'] = endpoint
    private = OWNER_FILE + '.' + uuid4().hex
    descriptor = os.open(private, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory_fd)
    try:
        with os.fdopen(descriptor, 'w', encoding='utf-8') as stream:
            json.dump(value, stream, sort_keys=True, separators=(',', ':'))
            stream.flush()
            os.fsync(stream.fileno())
        if existing is None:
            try:
                # Only one first claim wins; link never replaces a receipt.
                os.link(private, OWNER_FILE, src_dir_fd=directory_fd, dst_dir_fd=directory_fd, follow_symlinks=False)
            except FileExistsError:
                existing = _read_workspace_owner(OWNER_FILE, dir_fd=directory_fd)
                if existing is None:
                    raise PermissionError('Workspace service registration cannot be verified')
                if _reuse_workspace_owner(existing, owner, registered, endpoint):
                    return existing
        if existing is not None:
            # Only the already-elected owner can promote its reservation.
            os.replace(private, OWNER_FILE, src_dir_fd=directory_fd, dst_dir_fd=directory_fd)
        try:
            os.fsync(directory_fd)
        except OSError as error:
            if error.errno not in (errno.EINVAL, errno.ENOTSUP):
                raise
        return value
    finally:
        try:
            os.unlink(private, dir_fd=directory_fd)
        except FileNotFoundError:
            pass
