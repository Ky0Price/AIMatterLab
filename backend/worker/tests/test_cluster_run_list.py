import itertools
from pathlib import Path
import random
import tempfile
import unittest
from unittest.mock import patch

from studio_worker.compute.service import Service
from studio_worker.infrastructure.store import Store
from studio_worker.transport.routes import dispatch


class ClusterRunListTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='aimlab-cluster-run-list-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.service = Service(self.root, schedule=False)
        self.store = self.service.store
        self.addCleanup(self.store.db.close)
        self.addCleanup(self.service.close)

    @staticmethod
    def row(identifier, **changes):
        return {
            'id': identifier, 'status': 'running', 'project_id': 'project', 'cluster_id': 'cluster',
            'cluster_snapshot': {
                'id': 'cluster', 'scheduler': 'slurm', 'version': 1,
                'queue_targets': {'cpu': {'name': 'cpu'}},
                'identity_file': '/private/key', 'username': 'private-user',
                'connection_check': {'status': 'passed', 'version': 1, 'observed_at': 1},
            },
            **changes,
        }

    def read(self, admin):
        return dispatch(self.service, 'GET', '/api/cluster-runs', {}, admin=admin)

    def test_list_matches_single_run_projection_with_in_place_scope_filtering(self):
        random_fixture = random.Random(1375924)
        for index, (admin, include_private, include_revision, state) in enumerate(itertools.product(
            (True, False), (True, False), (True, False), ('running', 'succeeded', 'unknown'),
        )):
            with self.subTest(admin=admin, private=include_private, revision=include_revision, status=state):
                project = 'workflow-scope-origin' if include_private else 'external-project'
                explicit = {'action_revision': random_fixture.randrange(1, 500)} if include_revision else {}
                row = self.row(f'run-{index}', project_id=project, status=state, **explicit)
                self.store.put('cluster-run', row)
                records = self.store.list('cluster-run')
                expected = [
                    self.service.clusters.run(record['id'])
                    for record in records
                    if admin or not record['project_id'].startswith('workflow-scope-')
                ]
                actual = self.read(admin)
                self.assertEqual(actual, expected)
                revisions = {record['id']: record.get('action_revision', 0) for record in records}
                for result in actual:
                    self.assertNotIn('cluster_snapshot', result)
                    self.assertNotIn('identity_file', result['cluster'])
                    self.assertNotIn('username', result['cluster'])
                    self.assertEqual(result['cluster']['connection_check']['status'], 'stale')
                    self.assertEqual(result['action_revision'], revisions[result['id']])

    def test_each_list_uses_one_authorized_snapshot_even_when_writer_commits_during_projection(self):
        writer = Store(self.root)
        self.addCleanup(writer.db.close)
        list_rows = self.store.list
        for admin, completed in itertools.product((True, False), ('succeeded', 'failed', 'cancelled')):
            with self.subTest(admin=admin, completed=completed):
                first, second = self.row('first'), self.row('second', project_id='workflow-scope-origin')
                self.store.put_many([('cluster-run', first), ('cluster-run', second)])

                def overwrite_after_read(kind):
                    snapshot = list_rows(kind)
                    writer.put_many([
                        (kind, {**first, 'status': completed, 'action_revision': 2}),
                        (kind, {**second, 'status': completed, 'action_revision': 3}),
                    ])
                    return snapshot

                statements = []
                self.store.db.set_trace_callback(statements.append)
                try:
                    with patch.object(self.store, 'list', side_effect=overwrite_after_read):
                        response = self.read(admin)
                finally:
                    self.store.db.set_trace_callback(None)
                expected_ids = ['first', 'second'] if admin else ['first']
                self.assertEqual([run['id'] for run in response], expected_ids)
                self.assertEqual([(run['status'], run['action_revision']) for run in response], [('running', 0)] * len(expected_ids))
                self.assertEqual(len([sql for sql in statements if sql.startswith('SELECT')]), 1)
                current = self.read(admin)
                self.assertEqual([(run['id'], run['status'], run['action_revision']) for run in current],
                                 [('first', completed, 2), ('second', completed, 3)][:len(expected_ids)])
