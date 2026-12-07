"""Release retired service registrations while keeping the original job store readable."""
import json
import os
from pathlib import Path
import sqlite3
from contextlib import ExitStack

from studio_worker.infrastructure.job_compatibility import CONTROLLER_RECEIPT, controller_receipt
from studio_worker.workspace.service_authority import (
    MIGRATION_SOURCE_FILE, migration_records, owner_identity, read_private_authority, read_workspace_migration, read_workspace_owner,
    ssh_service_receipt, stage_private_authority, verified_retired_service, verify_migration_database_fence,
)
from studio_worker.workspace.service_discovery import digest, running
from studio_worker.workspace.service_migration import _migration_lock


def _exclusive_workspace_registration(db, root, record):
    identity = record['owner']['identity']
    host = {key: identity[key] for key in ('hostname', 'uid', 'machineId')}
    resource_id = digest(root.name, host['hostname'], host['uid'], host['machineId'], identity['account'])
    workspace_id = digest(resource_id, record['workspace'])
    rows = db.execute("SELECT id,data FROM objects WHERE kind='resource-workspace' LIMIT 2").fetchall()
    if rows:
        row = json.loads(rows[0][1])
        if not isinstance(row, dict) or not Path(row['root']).samefile(record['workspace']):
            return None
        workspace_id = digest(resource_id, row['root'])
        expected = {'id': workspace_id, 'workspace_id': workspace_id, 'resource_id': resource_id,
                    'profile_id': root.name, 'root': row['root'], 'host_identity': host,
                    'account': identity['account']}
        if (len(rows) != 1 or rows[0][0] != workspace_id or not isinstance(row, dict) or
                any(row.get(k) != v for k, v in expected.items())):
            return None
    return workspace_id


def clean_retired_registration(root, record, db):
    """Called with the source store's database_access lock; a busy/unverified source can be retried."""
    try:
        source = next((row for row in record['sources'] if row['root'] == str(root)), None)
        if not source or record['state'] != 'transferred' or root.resolve(strict=True) != root:
            return False
        with ExitStack() as scope:
            for name in ('service-bootstrap.lock', 'service.lock', 'authority.lock'):
                scope.enter_context(_migration_lock(root / name))
            scope.enter_context(db)
            owner = read_workspace_owner(record['workspace'])
            current = read_workspace_migration(record['workspace'])
            if (not owner or not current or current['state'] != 'transferred' or
                    owner_identity(owner) != current['owner'] or record not in migration_records(current) or
                    verified_retired_service(root, read_private_authority(root / 'ssh-service.json')) != record or
                    running(root) is not None):
                return False
            db.execute('BEGIN IMMEDIATE')
            verify_migration_database_fence(db, record['token'])
            workspace_id = _exclusive_workspace_registration(db, root, record)
            if workspace_id is None:
                return False
            original_path = root / MIGRATION_SOURCE_FILE
            original = read_private_authority(original_path, limit=4096)
            endpoint = ssh_service_receipt(root.name, original)
            controller = controller_receipt(root)
            if controller and (source.get('runtimeId', controller['runtime_id']) != controller['runtime_id'] or
                               endpoint and (controller['runtime_id'], controller['port']) !=
                               (endpoint['runtimeId'], endpoint['port'])):
                return False
            descriptor = root / 'connection.json'
            has_descriptor = os.path.lexists(descriptor)
            if has_descriptor:
                tokens = read_private_authority(descriptor, limit=65536)
                if (not isinstance(tokens, dict) or set(tokens) - {'schema_version', 'admin', 'mcp'} or
                        tokens.get('schema_version', 1) != 1 or
                        any(not isinstance(tokens.get(key), str) or len(tokens[key]) < 16 for key in ('admin', 'mcp'))):
                    return False
            # Old desktops require both retirement markers to exclude this namespace from discovery.
            # A schema-1 historical identity is sufficient and carries no runnable endpoint.
            if controller:
                (root / CONTROLLER_RECEIPT).unlink()
            if has_descriptor:
                descriptor.unlink()
            if endpoint:
                identity = {'schema_version': 1, 'profile_id': root.name, 'role': 'ssh-login-service'}
                with stage_private_authority(original_path, identity) as publish:
                    publish()
            directory = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
            db.execute("DELETE FROM objects WHERE kind='resource-workspace' AND id=?", (workspace_id,))
        return True
    except (OSError, sqlite3.Error, ValueError, RuntimeError, TypeError, KeyError):
        return False
