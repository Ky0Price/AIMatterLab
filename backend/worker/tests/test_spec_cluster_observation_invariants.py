"""Enumerate valid overlapping cluster status requests against the worker route."""

from concurrent.futures import ThreadPoolExecutor
from itertools import permutations, product
import json
from pathlib import Path
import tempfile
from threading import Event, local
from types import SimpleNamespace
import unittest

from studio_worker.compute.cluster import Clusters
from studio_worker.infrastructure.store import Store
from studio_worker.transport.routes import dispatch


ACTORS = ('a', 'b')
TERMINAL = {'succeeded', 'failed', 'cancelled'}
REPLIES = {
    'running': {'scheduler_state': 'RUNNING'},
    'succeeded': {'scheduler_state': 'COMPLETED', 'exit': {'exit_code': 0}, 'validation': {'status': 'passed'}},
    'failed': {'scheduler_state': 'FAILED', 'exit': {'exit_code': 11}},
    'cancelled': {'scheduler_state': 'CANCELLED'},
    'unknown': None,
}


def orders():
    actions = tuple(product(ACTORS, ('request', 'reply')))
    for order in permutations(actions):
        if all(order.index((actor, 'request')) < order.index((actor, 'reply')) for actor in ACTORS):
            yield order


class SpecClusterObservationInvariants(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='aimlab-spec-observation-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.store = Store(self.root)
        self.addCleanup(self.store.db.close)
        self.profile = {'id': 'profile', 'version': 1, 'scheduler': 'slurm', 'remote_root': '/fixture'}
        self.store.put('project', {'id': 'project', 'policy': {'clusters': [self.profile['id']]}})
        self.store.put('cluster', self.profile)
        self.service = SimpleNamespace(root=self.root, store=self.store)
        self.request_context = local()
        self.remote_calls = []
        self.service.clusters = Clusters(self.service, transport=lambda profile: SimpleNamespace(run=self.transport))

    def seed(self, identifier):
        directory = self.root / identifier
        directory.mkdir()
        record = {
            'id': identifier, 'kind': 'cluster-run', 'status': 'queued', 'job_id': '123',
            'job_name': 'test-' + identifier, 'nonce': 'attempt-' + identifier, 'observed_at': 1,
            'directory': str(directory), 'remote_directory': '/fixture/' + identifier,
            'project_id': 'project', 'cluster_id': self.profile['id'], 'cluster_snapshot': self.profile,
        }
        self.store.put('cluster-run', record)
        return record

    def transport(self, _command):
        context = self.request_context
        self.remote_calls.append(context.actor)
        context.started.set()
        if not context.released.wait(5):
            raise AssertionError('test did not release the scheduler reply')
        if context.outcome is None:
            raise ConnectionError('fixture lost scheduler acknowledgement')
        return '__STUDIO_JSON__' + json.dumps({'job_id': '123', 'identity_verified': True, **context.outcome})

    def poll(self, actor, identifier, outcome, started, released):
        context = self.request_context
        context.actor, context.outcome, context.started, context.released = actor, outcome, started, released
        try:
            return dispatch(self.service, 'POST', '/api/cluster/status', {'run_id': identifier}, True)
        finally:
            # A terminal run can answer immediately, without contacting a scheduler.
            started.set()

    def test_newest_started_observation_controls_every_two_request_reply_order(self):
        checked = 0
        with ThreadPoolExecutor(max_workers=2) as pool:
            for order, outcomes in product(orders(), product(REPLIES, repeat=2)):
                description = (order, outcomes)
                identifier = f'job-{checked}'
                self.seed(identifier)
                checked += 1
                self.remote_calls.clear()
                started = {actor: Event() for actor in ACTORS}
                released = {actor: Event() for actor in ACTORS}
                expected = dict(zip(ACTORS, outcomes))
                futures = {}
                status, owner, last_evidence = 'queued', None, None
                calls = []
                try:
                    for actor, action in order:
                        if action == 'request':
                            futures[actor] = pool.submit(self.poll, actor, identifier, REPLIES[expected[actor]],
                                                         started[actor], released[actor])
                            self.assertTrue(started[actor].wait(5), description)
                            if status not in TERMINAL:
                                owner = actor
                                calls.append(actor)
                        else:
                            released[actor].set()
                            value = futures[actor].result(timeout=5)
                            if owner == actor and status not in TERMINAL:
                                status = expected[actor]
                                if REPLIES[status] is not None:
                                    last_evidence = REPLIES[status]
                            self.assertEqual(value['status'], status, description)
                            self.assertEqual(value['job_id'], '123', description)
                            self.assertEqual(value.get('exit'), (last_evidence or {}).get('exit'), description)
                            self.assertEqual(value.get('compute_node_validation'),
                                             (last_evidence or {}).get('validation'), description)
                finally:
                    for event in released.values():
                        event.set()
                self.assertEqual(self.remote_calls, calls, description)
                actual = self.store.get('cluster-run', identifier)
                self.assertEqual(actual['status'], status, description)
                self.assertEqual(json.loads((Path(actual['directory']) / 'run.json').read_text()), actual, description)
        self.assertEqual(checked, 150)

    def test_revocation_blocks_the_next_observation_before_scheduler_contact(self):
        self.seed('revoked')
        old_project = self.store.get('project', 'project')
        # The authorization edit arrives through an independent SQLite connection.
        editor = Store(self.root)
        self.addCleanup(editor.db.close)
        editor.put('project', {**old_project, 'policy': {'clusters': []}})
        with self.assertRaisesRegex(PermissionError, 'Cluster is not authorized'):
            dispatch(self.service, 'POST', '/api/cluster/status', {'run_id': 'revoked'}, True)
        self.assertEqual(self.remote_calls, [])
        self.assertNotIn('observation_token', self.store.get('cluster-run', 'revoked'))


if __name__ == '__main__':
    unittest.main()
