import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from studio_worker.compute.cluster import Clusters
from studio_worker.infrastructure.store import Store
from studio_worker.workspace.migrated_jobs import _SourceClusters
from studio_worker.workspace.migration_configuration import (
    MigrationConfigurationBlocked, configuration_sha256, merge_source_configurations,
    read_source_configuration, restore_workspace_configuration,
)


class WorkspaceMigrationConfigurationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix='aimlab-migration-config-')
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.host = {'hostname':'fixture', 'uid':1000, 'machineId':'machine'}
        self.source_a = self.service('source-a')
        self.source_b = self.service('source-b')
        self.target = self.service('target')

    def service(self, alias):
        root = self.root / alias
        store = Store(root)
        self.addCleanup(store.db.close)
        service = SimpleNamespace(root=root, store=store)
        service.clusters = Clusters(service)
        return service

    def seed(self, source, *, project_id='shared', revision=0, cpus=2, queue='cpu', executable='/usr/bin/python3',
             with_cluster=True, with_environment=True):
        policy = {'clusters':['queue'], 'environments':['formal'], 'max_concurrent':1}
        with source.store.database_access(), source.store.db as db:
            db.execute('INSERT INTO objects VALUES (?,?,?)', ('project', project_id,
                json.dumps({'id':project_id, 'name':project_id, 'revision':revision, 'policy':policy})))
        if with_environment:
            source.store.put('environment', {'id':'formal', 'name':'Formal', 'provider':'ssh',
                                             'executables':{'python':executable}})
        if with_cluster:
            profile = {'id':'queue', 'name':'Original queue', 'version':4, 'scheduler':'slurm', 'queue':queue,
                       'limits':{'cpus':cpus}, 'transport_kind':'ssh-service-local',
                       'service_binding':{**self.host, 'root':str(source.root)},
                       'probe':{'observed_at':revision}, 'connection_check':{'status':'passed'}}
            source.store.put('cluster', profile)
            source.store.put('cluster-version', {**profile, 'id':'queue-v4'})

    def snapshot(self, source):
        with source.store.database_access():
            return read_source_configuration(source.store.db, source.root, self.target.root, self.host)

    def review(self):
        return {'token':'a'*64, 'owner':{'identity':self.host}, 'sources':[
            {'configuration':configuration_sha256(self.snapshot(source))} for source in (self.source_a,self.source_b)]}

    def activate(self, review):
        return restore_workspace_configuration(self.target, review, (self.source_a, self.source_b))

    def test_same_definition_imports_once_and_preserves_current_edits(self):
        self.seed(self.source_a, revision=2)
        self.seed(self.source_b, revision=7)
        review = self.review()
        self.activate(review)
        project = self.target.store.get('project', 'shared')
        profile = self.target.store.get('cluster', 'queue')
        self.assertEqual((project['revision'], profile['version']), (7, 4))
        self.assertEqual(profile['service_binding'], {**self.host, 'root':str(self.target.root)})
        self.assertNotIn('connection_check', profile)
        self.assertEqual(self.target.store.get('cluster-version', 'queue-v4')['service_binding'], profile['service_binding'])
        self.assertEqual(self.target.store.get('environment', 'formal')['executables'], {'python':'/usr/bin/python3'})
        self.assertIn('"queue": "cpu"', self.target.clusters.skill('shared','queue')['source'])
        self.assertEqual(self.source_a.store.get('cluster', 'queue')['service_binding']['root'], str(self.source_a.root))

        archived = _SourceClusters(SimpleNamespace(store=self.source_a.store, current=self.target))
        archived.allowed('shared', 'queue')
        changed = self.target.store.put_project({**project, 'policy':{**project['policy'], 'clusters':[]}})
        with self.assertRaises(PermissionError):
            archived.allowed('shared', 'queue')
        self.activate(review)
        self.assertEqual(self.target.store.get('project', 'shared'), changed)
        self.assertEqual(self.source_a.store.get('project', 'shared')['policy']['clusters'], ['queue'])

    def test_configuration_change_or_failed_skill_staging_leaves_no_partial_project(self):
        self.seed(self.source_a)
        self.seed(self.source_b, project_id='second')
        review = self.review()
        cluster = self.source_b.store.get('cluster', 'queue')
        self.source_b.store.put('cluster', {**cluster, 'queue':'changed'})
        with self.assertRaisesRegex(MigrationConfigurationBlocked, 'configuration_unverified'):
            self.activate(review)
        self.assertEqual(self.target.store.list('project'), [])
        self.source_b.store.put('cluster', cluster)
        with patch.object(self.target.clusters, 'write_profile_skill', side_effect=OSError('Fixture unavailable')):
            with self.assertRaises(OSError):
                self.activate(review)
        self.assertEqual(self.target.store.list('environment'), [])
        self.activate(review)
        self.assertEqual({row['id'] for row in self.target.store.list('project')}, {'shared','second'})

    def test_collisions_and_missing_targets_cannot_widen_original_policy(self):
        self.seed(self.source_a)
        self.seed(self.source_b)
        configurations = [self.snapshot(self.source_a), self.snapshot(self.source_b)]
        for kind, field, replacement in (('project','policy',{'clusters':[]}), ('cluster','queue','gpu'),
                                          ('environment','executables',{'python':'/other/python'})):
            with self.subTest(kind=kind):
                altered = [(row_kind, {**row, field:replacement} if row_kind == kind else row)
                           for row_kind, row in configurations[1]]
                with self.assertRaisesRegex(MigrationConfigurationBlocked, f'{kind}_conflict'):
                    merge_source_configurations([configurations[0], altered])
        for kind in ('cluster', 'environment'):
            without_target = [(row_kind, row) for row_kind, row in configurations[0] if row_kind != kind]
            with self.assertRaisesRegex(MigrationConfigurationBlocked, f'{kind}_conflict'):
                merge_source_configurations([without_target, configurations[1]])


if __name__ == '__main__':
    unittest.main()
