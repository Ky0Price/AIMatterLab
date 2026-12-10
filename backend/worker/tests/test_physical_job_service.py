from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import pwd
import socket
import sqlite3
import stat
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from linux_capabilities import fixture_ssh_identity
from studio_worker.infrastructure.job_compatibility import JOB_RECORD_SCHEMA, REVIEW_CHANGED, reserve_reviewed_update
from studio_worker.infrastructure.store import Store
from studio_worker.infrastructure.upgrade_inventory import read_upgrade_inventory
from studio_worker.workspace import service_migration as migration
from studio_worker.workspace.migrated_jobs import MigratedJobs
from studio_worker.workspace.resource_workspace import guard_workspace_write
from studio_worker.workspace.service_retirement import clean_retired_registration
from studio_worker.workspace.service_authority import (
    MIGRATION_DB_AUTHORITY, OWNER_FILE, claim_workspace_owner, migrated_workspace_sources, migration_hash,
    physical_service_root, read_workspace_owner, verified_retired_service, workspace_owner,
)
from studio_worker.workspace.service_discovery import digest, discover


class PhysicalJobServiceTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name).resolve()
        self.parent = self.home / '.local/state/gpu-sampling-studio/ssh-services'
        self.parent.mkdir(parents=True)
        self.a, self.b = self.home / 'A', self.home / 'B'
        for workspace in (self.a, self.b):
            for leaf in ('workfile', 'software'):
                (workspace / leaf).mkdir(parents=True)
        host = fixture_ssh_identity(self.home)
        self.host = {key:host[key] for key in ('hostname','uid','machineId')}
        self.identity = {**self.host, 'account':pwd.getpwuid(os.getuid()).pw_name}
        self.runtime = 'a' * 20

    def probe(self, path, host=None):
        return discover(self.home, str(path), self.identity['account'], host or self.host['hostname'],
                        self.host['machineId'], 'desktop', True)

    def add_registration(self, store, workspace, namespace):
        resource = digest(namespace, self.host['hostname'], self.host['uid'], self.host['machineId'], self.identity['account'])
        wid = digest(resource, str(workspace))
        store.put('resource-workspace', {'id':wid, 'workspace_id':wid, 'resource_id':resource,
            'root':str(workspace), 'profile_id':namespace, 'account':self.identity['account'], 'host_identity':self.host})

    def legacy(self, name, *workspaces):
        root = self.parent / name
        store = Store(root)
        marker = root / 'ssh-service.json'
        if not marker.exists():
            marker.write_text(json.dumps({'schema_version':1, 'profile_id':name, 'role':'ssh-login-service'}))
            marker.chmod(0o600)
        for workspace in workspaces:
            self.add_registration(store, workspace, name)
        store.db.close()
        return root

    def transfer(self, workspace):
        review = migration.migration_plan(str(workspace), self.identity, self.probe(workspace))[1]
        receipt = migration.transfer_workspace_migration(self.home, str(workspace), self.identity, 'desktop',
                                                         review['fingerprint'], self.runtime)
        self.assertIsNotNone(receipt)
        return receipt

    def test_single_source_handoff_preserves_other_workspace_and_unowned_service(self):
        old = self.legacy('old-a', self.a)
        other = self.legacy('old-b', self.b)
        loose = self.legacy('no-workspace')
        (self.parent / 'damaged-unassociated').mkdir()
        (old / 'results.dat').write_bytes(b'original result')
        before = [(p.stat().st_ino, p.read_bytes()) for p in (other / 'worker.sqlite', loose / 'ssh-service.json')]
        self.assertEqual(self.probe(self.a)['migrationSources'], [{'hostname':self.host['hostname'], 'root':str(old)}])
        target = physical_service_root(self.a)
        port = 20000 + int(hashlib.sha256(migration.physical_namespace(self.a, self.identity).encode()).hexdigest()[:8], 16) % 30000
        with socket.socket() as busy:
            busy.bind(('127.0.0.1', port))
            receipt = self.transfer(self.a)
        self.assertNotEqual(receipt['target']['port'], port)
        self.assertEqual(read_workspace_owner(self.a)['service_root'], str(target))
        self.assertEqual(self.probe(self.a)['port'], receipt['target']['port'])
        self.assertEqual(migrated_workspace_sources(target), receipt)
        self.assertEqual((old / 'results.dat').read_bytes(), b'original result')
        self.assertEqual(before, [(p.stat().st_ino, p.read_bytes()) for p in (other / 'worker.sqlite', loose / 'ssh-service.json')])
        self.assertEqual(self.probe(self.b)['migrationSources'][0]['root'], str(other))
        with sqlite3.connect(old / 'worker.sqlite') as db, self.assertRaises(sqlite3.OperationalError):
            db.execute("INSERT INTO objects VALUES ('late','retry','{}')")

    def test_alias_can_publish_the_first_owner_and_canonical_path_reuses_it(self):
        alias = self.home / 'alias'
        alias.symlink_to(self.a, target_is_directory=True)
        scope = self.probe(self.a)
        owner = workspace_owner(scope['namespace'], scope['root'], self.identity)
        self.assertIsNone(read_workspace_owner(self.a))
        receipt = claim_workspace_owner(alias, owner)
        self.assertEqual(receipt, {**owner, 'state': 'reserved'})
        marker = self.a / OWNER_FILE
        before = marker.stat()
        self.assertEqual(stat.S_IMODE(before.st_mode) & 0o077, 0)
        self.assertEqual(claim_workspace_owner(self.a, owner), receipt)
        self.assertTrue(os.path.samestat(before, marker.stat()))
        self.assertEqual(read_workspace_owner(self.a), receipt)
        endpoint = {'runtimeId': self.runtime, 'port': 23456}
        self.assertEqual(claim_workspace_owner(alias, owner, registered=True, endpoint=endpoint),
                         {**owner, 'state': 'registered', 'endpoint': endpoint})
        self.assertEqual(read_workspace_owner(self.a)['endpoint'], endpoint)
        self.assertEqual(list(self.a.glob(OWNER_FILE + '*')), [marker])

    def test_claim_rejects_another_workspace_and_preserves_the_original_owner(self):
        scope = self.probe(self.a)
        owner = workspace_owner(scope['namespace'], scope['root'], self.identity)
        alias = self.home / 'alias'
        alias.symlink_to(self.b, target_is_directory=True)
        with self.assertRaisesRegex(PermissionError, 'another physical directory'):
            claim_workspace_owner(alias, owner)
        self.assertEqual(list(self.b.glob(OWNER_FILE + '*')), [])
        self.assertIsNone(read_workspace_owner(self.a))

        receipt = claim_workspace_owner(self.a, owner)
        marker = self.a / OWNER_FILE
        before, contents = marker.stat(), marker.read_bytes()
        other = workspace_owner(scope['namespace'], scope['root'], {**self.identity, 'hostname': 'other-login'})
        with self.assertRaisesRegex(PermissionError, 'Another job service owns'):
            claim_workspace_owner(self.a, other, registered=True)
        self.assertEqual(read_workspace_owner(self.a), receipt)
        self.assertEqual(marker.read_bytes(), contents)
        self.assertTrue(os.path.samestat(before, marker.stat()))
        self.assertEqual(list(self.a.glob(OWNER_FILE + '*')), [marker])

    def test_claim_refuses_a_linked_owner_receipt(self):
        scope = self.probe(self.a)
        owner = workspace_owner(scope['namespace'], scope['root'], self.identity)
        original = self.b / OWNER_FILE
        contents = json.dumps({**owner, 'state': 'reserved'}).encode()
        original.write_bytes(contents)
        original.chmod(0o600)
        marker = self.a / OWNER_FILE
        marker.symlink_to(original)
        with self.assertRaises(OSError):
            claim_workspace_owner(self.a, owner)
        self.assertTrue(marker.is_symlink())
        self.assertEqual(original.read_bytes(), contents)
        self.assertEqual(list(self.a.glob(OWNER_FILE + '*')), [marker])

    def test_alias_claims_cross_node_and_wrong_workspace_write(self):
        alias = self.home / 'alias'
        alias.symlink_to(self.a, target_is_directory=True)
        self.legacy('detached')
        a = self.probe(self.a)
        self.assertEqual(a, self.probe(alias))
        b = self.probe(self.b)
        self.assertNotEqual(a['namespace'], b['namespace'])
        self.assertNotEqual(a['root'], b['root'])
        owner = workspace_owner(a['namespace'], a['root'], self.identity)
        with ThreadPoolExecutor(max_workers=2) as pool:
            claims = [pool.submit(claim_workspace_owner, path, owner) for path in (self.a, alias)]
            self.assertEqual(claims[0].result(), claims[1].result())
        self.assertEqual(self.probe(alias,'another-login')['reason'], 'owner_host_unavailable')
        with patch('studio_worker.workspace.service_discovery.candidates', side_effect=AssertionError('scanned other workspaces')):
            self.assertTrue(self.probe(alias)['authorityReserved'])
        service = SimpleNamespace(root=Path(a['root']),ssh_service_mode=True)
        with self.assertRaisesRegex(PermissionError, 'outside'):
            guard_workspace_write(service, str(self.b/'workfile/new-job'))

    def test_shared_service_or_only_job_receipt_keeps_current_workspace_pending(self):
        shared = self.legacy('shared', self.a, self.b)
        with self.assertRaisesRegex(migration.MigrationScopeBlocked, 'shared_service'):
            migration.migration_plan(str(self.a), self.identity, self.probe(self.a))
        self.assertFalse((self.a/'.aimatterlab-job-service.json').exists())
        with sqlite3.connect(shared / 'worker.sqlite') as db:
            self.assertEqual(db.execute("SELECT count(*) FROM objects WHERE kind='resource-workspace'").fetchone()[0], 2)
            db.execute("DELETE FROM objects WHERE kind='resource-workspace'")
            job = {'id':'submitted', 'remote_directory':str(self.a/'workfile/day/task/results'),
                   'cluster_snapshot':{'transport_kind':'ssh-service-local','username':self.identity['account'],
                                       'service_binding':{**self.host,'root':str(shared)}}}
            db.execute("INSERT INTO objects VALUES ('cluster-run','submitted',?)", (json.dumps(job),))
        self.assertEqual(self.probe(self.a)['migrationSources'][0]['root'],str(shared))
        self.assertEqual(self.probe(self.b)['status'],'new')
        with self.assertRaisesRegex(migration.MigrationScopeBlocked, 'source_unverified'):
            migration.migration_plan(str(self.a), self.identity, self.probe(self.a))

    def test_damaged_binding_or_receipt_blocks_only_the_named_directory(self):
        old = self.legacy('associated', self.a)
        with sqlite3.connect(old/'worker.sqlite') as db:
            db.execute("UPDATE objects SET data=json_set(data,'$.resource_id','damaged') WHERE kind='resource-workspace'")
        (old/'ssh-service.json').chmod(0o644)
        self.assertEqual(self.probe(self.a)['migrationSources'][0]['root'],str(old))
        self.assertEqual(self.probe(self.b)['status'],'new')
        with self.assertRaisesRegex(migration.MigrationScopeBlocked, 'source_unverified'):
            migration.migration_plan(str(self.a), self.identity, self.probe(self.a))
        (old/'ssh-service.json').chmod(0o600)
        with self.assertRaisesRegex(migration.MigrationScopeBlocked, 'source_unverified'):
            migration.migration_plan(str(self.a), self.identity, self.probe(self.a))
        self.assertFalse((self.a/'.aimatterlab-job-service.json').exists())

    def test_empty_registration_with_original_job_receipt_cannot_retire_service(self):
        old = self.legacy('damaged-registration', self.a)
        job = {'id':'submitted', 'status':'succeeded', 'remote_directory':str(self.a/'workfile/day/result'),
               'cluster_snapshot':{'transport_kind':'ssh-service-local', 'username':self.identity['account'],
                                   'service_binding':{**self.host, 'root':str(old)}}}
        with sqlite3.connect(old / 'worker.sqlite') as db:
            db.execute("INSERT INTO objects VALUES ('cluster-run','submitted',?)", (json.dumps(job),))
        for invalid in (None, {}, []):
            with self.subTest(invalid=invalid):
                with sqlite3.connect(old / 'worker.sqlite') as db:
                    db.execute("UPDATE objects SET data=? WHERE kind='resource-workspace'", (json.dumps(invalid),))
                sources = self.probe(self.a)
                self.assertEqual(sources['migrationSources'], [{'hostname':self.host['hostname'], 'root':str(old)}])
                with self.assertRaisesRegex(migration.MigrationScopeBlocked, 'source_unverified'):
                    migration.migration_plan(str(self.a), self.identity, sources)
                self.assertEqual(self.probe(self.b)['status'], 'new')
                self.assertIsNone(read_workspace_owner(self.a))

    def test_previous_handoff_keeps_fences_and_original_job_aliases(self):
        origins = [self.legacy(name, self.a) for name in ('first', 'second')]
        for root in origins:
            with sqlite3.connect(root / 'worker.sqlite') as db:
                run = json.dumps({'id':'same','status':'succeeded'})
                db.execute("INSERT INTO runs VALUES ('same','p','key','hash',?)", (run,))
        old_target = self.parent / 'previous-target'
        with patch.object(migration,'physical_service_root',return_value=old_target), patch.object(
                migration,'physical_namespace',return_value=old_target.name):
            prior = self.transfer(self.a)
        for root in origins:
            with sqlite3.connect(root / 'worker.sqlite') as db:
                db.create_function(MIGRATION_DB_AUTHORITY, 0, lambda: prior['token'])
                self.assertTrue(clean_retired_registration(root, prior, db))
                self.assertEqual(db.execute("SELECT count(*) FROM objects WHERE kind='resource-workspace'").fetchone()[0], 0)
        self.legacy(old_target.name, self.a)
        outer = self.transfer(self.a)
        self.assertEqual(outer['previous'], prior)
        target = physical_service_root(self.a)
        self.assertEqual(migrated_workspace_sources(target), outer)
        for root in origins:
            self.assertEqual(verified_retired_service(root, json.loads((root/'ssh-service.json').read_text())), prior)
        current = SimpleNamespace(root=target, store=Store(target))
        self.addCleanup(current.store.db.close)
        with patch('studio_worker.compute.ssh_service.identity', fixture_ssh_identity):
            jobs = MigratedJobs.for_service(current)
        self.addCleanup(jobs.close)
        for row in prior['sources']:
            alias = 'migrated-' + migration_hash([row['sourceId'], 'run', 'same'])
            self.assertEqual(str(jobs.index[alias][0].root), row['root'])
        self.assertEqual(set(self.probe(self.a)['retiredSourceRoots']), {str(root) for root in (*origins, old_target)})

    def test_upgrade_review_includes_previous_handoff_work_and_rejects_a_stale_review(self):
        original = self.legacy('first', self.a)
        self.legacy('second', self.a)
        job = {'id': 'original-job', 'project_id': 'p', 'cluster_id': 'queue', 'status': 'queued',
               'submit_attempted': True, 'job_id': '17', 'nonce': '1' * 32,
               'remote_directory': str(self.a / 'workfile' / 'original-job'),
               'cluster_snapshot': {'scheduler': 'slurm', 'transport_kind': 'ssh-service-local',
                                    'service_binding': {**self.host, 'root': str(original)}}}
        legacy = Store(original)
        with closing(legacy.db):
            legacy.put('project', {'id': 'p', 'policy': {'clusters': ['queue']}})
            legacy.put('cluster-run', job)

        previous_root = self.parent / 'previous-target'
        with patch.object(migration, 'physical_service_root', return_value=previous_root), patch.object(
                migration, 'physical_namespace', return_value=previous_root.name):
            previous = self.transfer(self.a)
        self.legacy(previous_root.name, self.a)
        handoff = self.transfer(self.a)
        target = physical_service_root(self.a)
        self.assertEqual(handoff['previous'], previous)
        current = Store(target, protected_ssh=True)
        with closing(current.db):
            port = handoff['target']['port']

            def inventory(*, offline=False):
                return read_upgrade_inventory(target, JOB_RECORD_SCHEMA, self.runtime, port,
                                              include_details=True, offline_probe=offline)

            online = inventory()
            self.assertEqual(inventory(offline=True), online)
            self.assertEqual((online['unfinishedCount'], online['trackedCount'], online['lostCount']), (1, 1, 0))
            source = next(source for source in previous['sources'] if source['root'] == str(original))
            alias = 'migrated-' + migration_hash([source['sourceId'], 'cluster-run', job['id']])
            self.assertEqual(online['taskRows'], [{'id': alias, 'kind': 'cluster-run', 'unfinished': True,
                                                  'trackingLost': False, 'projectId': 'p'}])

            target_runtime = 'b' * 20
            review = {'source_root': str(target), 'source_port': port, 'source_runtime_id': self.runtime,
                      'target_runtime_id': target_runtime, 'fingerprint': online['fingerprint']}
            with reserve_reviewed_update(target, JOB_RECORD_SCHEMA, self.runtime, port, target_runtime, review):
                pass
            archive = Store(original, migrated_authority=previous['token'])
            with closing(archive.db):
                archive.put('cluster-run', {**job, 'status': 'succeeded', 'exit': {'exit_code': 0}})
            final = inventory()
            self.assertEqual((final['unfinishedCount'], final['trackedCount']), (0, 1))
            self.assertNotEqual(final['fingerprint'], online['fingerprint'])
            with self.assertRaisesRegex(RuntimeError, REVIEW_CHANGED):
                with reserve_reviewed_update(target, JOB_RECORD_SCHEMA, self.runtime, port, target_runtime, review):
                    self.fail('The predecessor job changed after the upgrade was reviewed')
