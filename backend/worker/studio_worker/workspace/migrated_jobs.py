"""Original job observations under one verified workspace controller."""
import os
from contextlib import closing
from pathlib import Path
import sqlite3
import stat
from types import SimpleNamespace

from studio_worker.compute.cluster import Clusters
from studio_worker.infrastructure.upgrade_inventory import FINISHED
from studio_worker.workspace.retired_programs import clean_retired_programs
from studio_worker.workspace.service_retirement import clean_retired_registration
from studio_worker.workspace.service_authority import (
    migrated_workspace_sources, migration_hash, migration_records, owner_identity, read_private_authority,
    read_workspace_owner, verified_retired_service, verify_migration_database_fence,
)
from studio_worker.workspace.migration_configuration import restore_workspace_configuration
from studio_worker.workspace.run_artifacts import RunArtifactsMixin
from studio_worker.workspace.run_inputs import RunInputsMixin


class _SourceClusters(Clusters):
    def allowed(self, project_id, cluster_id):
        original = super().allowed(project_id, cluster_id)
        self.service.current.clusters.allowed(project_id, cluster_id)
        return original


class _SourceJobs(RunArtifactsMixin, RunInputsMixin):
    ssh_service_mode = True

    def __init__(self, current, record, source, verify_owner):
        from studio_worker.infrastructure.store import Store
        self.root = Path(source['root'])
        self.record = record
        self.source_id = source['sourceId']
        self.runtime_id = source.get('runtimeId','unconfirmed')
        self.losses = {(row['kind'], row['id']):row['reason'] for row in source['losses']}
        self.workspace = Path(record['workspace'])
        self.verify_owner = verify_owner
        self.current = current
        self.cleanup_complete = False
        marker = read_private_authority(self.root / 'ssh-service.json')
        if verified_retired_service(self.root, marker) != record:
            raise PermissionError('Original job-service retirement cannot be verified')
        database = self.root / 'worker.sqlite'
        info = database.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
            raise PermissionError('Original job database cannot be verified')
        with closing(sqlite3.connect(database.as_uri()+'?mode=ro', uri=True, timeout=3)) as db:
            verify_migration_database_fence(db, record['token'])
        self.store = Store(self.root, migrated_authority=record['token'])
        self.clusters = _SourceClusters(self)
        # Retired schedules cannot dispatch. Verified scheduler observations of
        # their already-submitted children may still follow the original attempts.
        self.managed_schedules = SimpleNamespace(can_poll=lambda *_args: True,
                                                 can_cancel_child=lambda *_args: False,
                                                 explicit_parent_cancel=None)

    def verify_migrated_write(self, path):
        self.verify_owner()
        if not Path(path).resolve().is_relative_to(self.workspace):
            raise PermissionError('Retired job write is outside the transferred workspace')

    def rows(self, kind):
        return self.store.runs() if kind == 'run' else self.store.list('cluster-run')

    def raw(self, kind, identifier):
        return self.store.run(identifier) if kind == 'run' else self.clusters.raw(identifier)

    def authorized(self, kind, identifier):
        record = self.raw(kind, identifier)
        if kind == 'run':
            original = self.store.get('project', record['project_id'])
            project = self.current.store.get('project', record['project_id'])
            environment = record.get('environment_id')
            if any(environment not in row['policy'].get('environments', []) for row in (original, project)):
                raise PermissionError('Original environment is no longer authorized for this project')
            self.current.store.get('environment', environment)
        else:
            self.clusters.allowed(record['project_id'], record['cluster_id'])
        return record


class MigratedJobs:
    """Project original source IDs without merging or replacing their original records."""

    @classmethod
    def for_service(cls, service):
        record = migrated_workspace_sources(service.root)
        return cls(service, record) if record else None

    def __init__(self, current, record):
        from studio_worker.compute.ssh_service import identity
        self.record = record
        host = identity(current.root)
        old_host = record['owner']['identity']
        if any(host[key] != old_host[key] for key in ('hostname','uid','machineId')):
            raise PermissionError('Original workspace handoff belongs to another login node')
        self.verify_owner()
        self.sources, self.index = [], {}
        try:
            for generation in migration_records(record):
                archives = []
                for source in generation['sources']:
                    archive = _SourceJobs(current, generation, source, self.verify_owner)
                    archives.append(archive)
                    self.sources.append(archive)
                    for kind in ('run','cluster-run'):
                        for row in archive.rows(kind):
                            identifier = row['id']
                            alias = 'migrated-' + migration_hash([archive.source_id, kind, identifier])
                            self.index[alias] = (archive, kind, identifier)
                if generation is record:
                    restore_workspace_configuration(current, record, archives)
            for archive in self.sources:
                self._clean_retired_source(archive)
        except BaseException:
            self.close()
            raise

    def verify_owner(self):
        current = read_workspace_owner(self.record['workspace'])
        if not current or owner_identity(current) != self.record['owner']:
            raise PermissionError('Current job service no longer owns the transferred workspace')

    def view(self, alias, source, kind, identifier, raw):
        from studio_worker.compute.cluster import cluster_run_view
        from studio_worker.transport.routes import run_view
        host = self.record['owner']['identity']
        origin = {key:host[key] for key in ('hostname','uid','machineId')}
        origin.update(source_id=source.source_id, root=str(source.root), run_id=identifier, kind=kind)
        row = {**raw, 'id':alias, 'migration_origin':origin}
        loss = source.losses.get((kind, identifier))
        if loss:
            row.update(status='tracking_interrupted', tracking={'status':'interrupted','lastStatus':raw['status'],
                'sourceRuntimeId':source.runtime_id,'sourceSchema':1,'reason':loss})
        return run_view(row) if kind == 'run' else cluster_run_view(row)

    def list(self, kind):
        self.verify_owner()
        result = []
        for alias, (archive, source_kind, identifier) in self.index.items():
            if source_kind != kind:
                continue
            try:
                record = archive.authorized(kind, identifier)
            except (KeyError, ValueError, PermissionError):
                continue
            result.append(self.view(alias, archive, kind, identifier, record))
        return result

    def lookup(self, data):
        self.verify_owner()
        identity = self.record['owner']['identity']
        if any(data[key] != identity[key] for key in ('hostname','uid','machineId')):
            return None
        source_id = migration_hash(['source', data['root'], identity])
        alias = 'migrated-' + migration_hash([source_id, data['kind'], data['run_id']])
        if alias not in self.index:
            return None
        source, kind, identifier = self.index[alias]
        return self.view(alias, source, kind, identifier, source.authorized(kind, identifier))

    def request(self, path, data, *, admin):
        alias = data.get('run_id')
        if not isinstance(alias, str) or not alias.startswith('migrated-'):
            return None
        if not admin or alias not in self.index:
            raise PermissionError('Original workspace job access required')
        self.verify_owner()
        source, kind, identifier = self.index[alias]
        raw = source.authorized(kind, identifier)
        operation = path.rsplit('/', 1)[-1]
        if kind == 'run' and path.startswith('/api/run/'):
            if operation in ('status', 'reconcile'):
                return self.view(alias, source, kind, identifier, raw)
            if operation == 'input':
                return source.input_file(identifier, data['name'])
            if operation == 'log':
                return source.log(identifier, data.get('offset', 0))
            if operation == 'file':
                return source.file(identifier, data['name'], data.get('offset', 0))
            if operation == 'collect':
                return {**source.collect(identifier, data.get('names')), 'run':alias}
        elif kind == 'cluster-run' and path.startswith('/api/cluster/'):
            if operation in ('status', 'observation'):
                if operation == 'status' and (kind, identifier) not in source.losses:
                    source.clusters.poll(identifier)
                    raw = source.raw(kind, identifier)
                    self._clean_retired_source(source)
                return self.view(alias, source, kind, identifier, raw)
            if operation == 'input':
                return source.clusters.input_file(identifier, data['name'])
            if operation == 'log':
                return source.clusters.read(identifier, data.get('name', 'console.log'), data.get('offset', 0))
            if operation == 'result':
                if data.get('list') is True:
                    receipt = source.clusters.list_results(identifier, data['project_id'], data['cluster_id'])
                    return {**receipt,'run_id':alias}
                return source.clusters.result_file(identifier, data['name'], project_id=data.get('project_id'),
                                                   cluster_id=data.get('cluster_id'))
        raise PermissionError('Use the original transferred job for verified observation and artifact access')

    def tick(self):
        self.verify_owner()
        for source in self.sources:
            source.clusters.tick(eligible=lambda row: ('cluster-run', row['id']) not in source.losses)
            self._clean_retired_source(source)

    def _clean_retired_source(self, source):
        with source.store.lock:
            if source.cleanup_complete:
                return
            self.verify_owner()
            try:
                in_use = self._programs_in_use(source)
            except (ValueError, KeyError, TypeError, AttributeError, sqlite3.Error, OSError):
                # An incomplete historical observation defers cleanup of this source only.
                return
            if in_use:
                return
            with source.store.database_access():
                if not clean_retired_registration(source.root, source.record, source.store.db):
                    return
            try:
                source.cleanup_complete = clean_retired_programs(source.root, source.record['token'])
            except (OSError, ValueError):
                # A later monitor tick retries cleanup while history remains available.
                pass

    @staticmethod
    def _programs_in_use(source):
        if (source.store.runs_by_status('queued', 'running', 'unknown', 'validating') or
                source.store.objects_by_status('cluster-run', 'queued', 'running', 'unknown', 'submitting')):
            return True
        for kind, identifier in source.losses:
            row = source.store.run(identifier) if kind == 'run' else source.store.get(kind, identifier)
            status = row.get('status')
            if status == 'tracking_interrupted':
                status = row.get('tracking', {}).get('lastStatus')
            if status not in FINISHED[kind] or row.get('active'):
                return True
        for kind, finished in FINISHED.items():
            interrupted = (source.store.runs_by_status('tracking_interrupted') if kind == 'run' else
                           source.store.objects_by_status(kind, 'tracking_interrupted'))
            if any(row.get('tracking', {}).get('lastStatus') not in finished for row in interrupted):
                return True
        return False

    def close(self):
        for source in self.sources:
            source.clusters.close()
            source.store.db.close()
