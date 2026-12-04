"""Verified configuration carried into a successor of several retired job services."""
import json
from pathlib import Path

if 'migration_hash' not in globals():
    from studio_worker.workspace.service_authority import migration_hash


_CONFIGURATION_KINDS = ('cluster', 'cluster-version', 'environment', 'project')
_CONFIGURATION_LIMIT = 4096
_CONFIGURATION_BYTES = 32 * 1024 * 1024
_CONFIGURATION_RECEIPT = 'workspace-migration-configuration'


class MigrationConfigurationBlocked(ValueError):
    def __init__(self, kind=None):
        self.reason = (f'workspace_migration_{kind}_conflict' if kind else
                       'workspace_migration_configuration_unverified')
        super().__init__(self.reason)


def _identifier(value):
    return (isinstance(value, str) and value not in ('', '.', '..') and
            not any(char in value for char in ('/', '\\', '\0', '\n', '\r')))


def _project_targets(project):
    policy = project.get('policy')
    if not isinstance(policy, dict):
        raise MigrationConfigurationBlocked()
    targets = (('cluster', policy.get('clusters', [])), ('environment', policy.get('environments', [])))
    if any(not isinstance(values, list) or any(not _identifier(value) for value in values) for _, values in targets):
        raise MigrationConfigurationBlocked()
    return targets


def read_source_configuration(db, source_root, target_root, host_identity):
    """Read stored definitions; move only the verified same-host service binding."""
    old_binding = {key: host_identity[key] for key in ('hostname', 'uid', 'machineId')}
    old_binding['root'] = str(source_root)
    rows, size = [], 0
    query = 'SELECT kind,id,data FROM objects WHERE kind IN (?,?,?,?) ORDER BY kind,id LIMIT ?'
    for kind, identifier, raw in db.execute(query, (*_CONFIGURATION_KINDS, _CONFIGURATION_LIMIT + 1)):
        if not isinstance(raw, str):
            raise MigrationConfigurationBlocked()
        size += len(raw)
        if len(rows) >= _CONFIGURATION_LIMIT or size > _CONFIGURATION_BYTES:
            raise MigrationConfigurationBlocked()
        try:
            row = json.loads(raw)
        except (ValueError, TypeError) as exc:
            raise MigrationConfigurationBlocked() from exc
        if not isinstance(row, dict) or not _identifier(identifier) or row.get('id') != identifier:
            raise MigrationConfigurationBlocked()
        if kind == 'project':
            revision = row.setdefault('revision', 0)
            if type(revision) is not int or revision < 0:
                raise MigrationConfigurationBlocked()
            _project_targets(row)
        elif kind == 'environment':
            for field in ('executables', 'repositories', 'skills'):
                paths = row.get(field, {})
                if not isinstance(paths, dict) or any(not isinstance(path, str) or '\0' in path or
                        not Path(path).is_absolute() for path in paths.values()):
                    raise MigrationConfigurationBlocked()
        else:
            version = row.get('version')
            if type(version) is not int or version < 1 or row.get('scheduler') not in ('lsf', 'slurm'):
                raise MigrationConfigurationBlocked()
            if row.get('transport_kind') == 'ssh-service-local':
                binding = row.get('service_binding')
                if not isinstance(binding, dict) or type(binding.get('uid')) is not int or binding != old_binding:
                    raise MigrationConfigurationBlocked()
                row['service_binding'] = {**old_binding, 'root': str(target_root)}
            # A connection observation belongs to the source service session.
            row.pop('connection_check', None)
            row.pop('probe', None)
        rows.append((kind, row))
    return rows


def configuration_sha256(rows):
    return migration_hash(rows)


def merge_source_configurations(configurations):
    merged = {}
    catalogs = [{(kind, row['id']): row for kind, row in rows} for rows in configurations]
    for catalog in catalogs:
        for (kind, identifier), row in catalog.items():
            key = kind, identifier
            prior = merged.get(key)
            if prior is None:
                merged[key] = row
                continue
            if kind == 'project':
                same = migration_hash({**prior, 'revision': 0}) == migration_hash({**row, 'revision': 0})
            else:
                same = migration_hash(prior) == migration_hash(row)
            if not same:
                raise MigrationConfigurationBlocked('cluster' if kind == 'cluster-version' else kind)
            if kind == 'project' and row['revision'] > prior['revision']:
                merged[key] = row
    for catalog in catalogs:
        for (kind, _), row in catalog.items():
            if kind != 'project':
                continue
            for target_kind, identifiers in _project_targets(row):
                if any((target_kind, identifier) not in catalog and (target_kind, identifier) in merged
                       for identifier in identifiers):
                    # An authorization to an absent target must not become live from another source.
                    raise MigrationConfigurationBlocked(target_kind)
    return [(key[0], merged[key]) for key in sorted(merged)]


def restore_workspace_configuration(current, record, archives):
    """Publish the complete reviewed catalog once, before the successor serves requests."""
    sources = record['sources']
    if len(sources) != len(archives):
        raise MigrationConfigurationBlocked()
    configurations = []
    for source, archive in zip(sources, archives):
        with archive.store.database_access():
            rows = read_source_configuration(archive.store.db, archive.root, current.root, record['owner']['identity'])
        if source.get('configuration') != configuration_sha256(rows):
            raise MigrationConfigurationBlocked()
        configurations.append(rows)
    combined = merge_source_configurations(configurations)
    token = record['token']
    receipt = {'id': token, 'schema': 1, 'configuration': configuration_sha256(combined)}
    store = current.store
    with store.database_access(), store.db as db:
        db.execute('BEGIN IMMEDIATE')
        previous = db.execute('SELECT data FROM objects WHERE kind=? AND id=?', (_CONFIGURATION_RECEIPT, token)).fetchone()
        if previous:
            if json.loads(previous[0]) != receipt:
                raise MigrationConfigurationBlocked()
            return
        # A first activation owns a fresh catalog. A retry must not replace an existing policy.
        if db.execute('SELECT 1 FROM objects WHERE kind IN (?,?,?,?,?) LIMIT 1',
                      (*_CONFIGURATION_KINDS, _CONFIGURATION_RECEIPT)).fetchone():
            raise MigrationConfigurationBlocked()
        for kind, profile in combined:
            if kind == 'cluster':
                current.clusters.write_profile_skill(profile)
        db.executemany('INSERT INTO objects VALUES(?,?,?)',
                       [(kind, row['id'], json.dumps(row, ensure_ascii=False))
                        for kind, row in [*combined, (_CONFIGURATION_RECEIPT, receipt)]])
