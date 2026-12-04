"""Exhaustively check bounded histories against the actual SQLite worker store."""

import itertools
from pathlib import Path
import tempfile
import unittest

from studio_worker.compute.registrations import RegistrationsMixin
from studio_worker.infrastructure.run_state import require_run_revision, updated_run_state, valid_run_revision
from studio_worker.infrastructure.store import Store


ACTORS = ('a', 'b', 'c')


def histories():
    """Every order of three read/write pairs where each actor reads first."""
    actions = tuple(itertools.product(ACTORS, ('read', 'write')))
    for history in itertools.permutations(actions):
        if all(history.index((actor, 'read')) < history.index((actor, 'write')) for actor in ACTORS):
            yield history


class SpecStoreInvariants(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='aimlab-spec-invariants-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.stores = {actor: self.open_store() for actor in ACTORS}

    def open_store(self):
        store = Store(self.root)
        self.addCleanup(store.db.close)
        return store

    def test_at_most_one_durable_launch_claim_in_all_three_reader_histories(self):
        checked = 0
        for index, history in enumerate(histories()):
            run_id = f'run-{index}'
            draft = dict(id=run_id, project_id='project', status='queued',
                         idempotency_key=run_id, request_hash=run_id)
            self.stores['a'].add_run(draft)
            snapshots = {}
            selected = None
            for actor, action in history:
                store = self.stores[actor]
                if action == 'read':
                    snapshots[actor] = store.run(run_id)
                    self.assertEqual(snapshots[actor]['status'], 'queued' if selected is None else 'unknown', history)
                else:
                    outcome = store.claim_launch(snapshots[actor], {'token': actor})
                    if selected is None:
                        self.assertIsNotNone(outcome, history)
                        selected = actor
                    else:
                        self.assertIsNone(outcome, history)
            durable = self.stores['c'].run(run_id)
            self.assertEqual((durable['status'], durable['launch_claim'], durable['action_revision']),
                             ('unknown', {'token': selected}, 1), history)
            checked += 1
        self.assertEqual(checked, 90)

    def test_project_policy_stale_writes_cannot_restore_permissions_in_all_histories(self):
        class Authorization(RegistrationsMixin):
            def __init__(self, store):
                self.store = store

        self.stores['a'].put('environment', {'id': 'environment'})
        checked = 0
        for index, history in enumerate(histories()):
            project_id = f'project-{index}'
            self.stores['a'].put('project', {'id': project_id, 'writer': 'initial',
                'policy': {'engines': ['gpumd.md'], 'environments': ['environment'], 'gpus': [0], 'max_seconds': 100}})
            request = dict(project_id=project_id, engine='gpumd.md', environment_id='environment', gpu=0, max_seconds=10)
            revision, latest_writer, allowed = 0, 'initial', True
            snapshots = {}
            for actor, action in history:
                store = self.stores[actor]
                if action == 'read':
                    snapshots[actor] = store.get('project', project_id)
                    self.assertEqual(snapshots[actor]['revision'], revision, history)
                    continue
                candidate = snapshots[actor]
                candidate['writer'] = actor
                candidate['policy']['gpus'] = [] if actor == 'a' else [0]
                if candidate['revision'] == revision:
                    revision += 1
                    latest_writer = actor
                    allowed = actor != 'a'
                    self.assertEqual(store.put('project', candidate)['revision'], revision, history)
                    # Identical replay reports the committed row without another revision.
                    self.assertEqual(store.put('project', candidate)['revision'], revision, history)
                else:
                    with self.assertRaisesRegex(ValueError, 'project_edit_conflict'):
                        store.put('project', candidate)
                persisted = self.stores['c'].get('project', project_id)
                self.assertEqual((persisted['revision'], persisted['writer']), (revision, latest_writer), history)
                authorization = Authorization(self.stores['c'])
                if allowed:
                    self.assertEqual(authorization.authorize(request, execution=False)[0]['id'], project_id, history)
                else:
                    with self.assertRaisesRegex(PermissionError, 'GPU is not authorized'):
                        authorization.authorize(request, execution=False)
            checked += 1
        self.assertEqual(checked, 90)

    def test_revision_increment_matches_the_action_state_for_every_status_pair(self):
        statuses = ('draft', 'ready', 'validating', 'queued', 'running', 'unknown',
                    'succeeded', 'failed', 'cancelled')
        shared_permission = {'draft', 'ready'}
        checked = 0
        for first, second, revision, details_changed in itertools.product(statuses, statuses, (0, 7), (False, True)):
            original = {'status': first, 'action_revision': revision, 'job_id': '123'}
            changed = {'status': second, 'job_id': '456' if details_changed else original['job_id'],
                       'observed_at': 123}
            result = updated_run_state(original, changed)
            same_status = first == second or {first, second} == shared_permission
            expected = revision + int(details_changed or not same_status)
            self.assertEqual(result['action_revision'], expected, (first, second, revision, details_changed))
            self.assertTrue(valid_run_revision(result['action_revision']))
            require_run_revision(result, expected)
            checked += 1
        self.assertEqual(checked, 324)


if __name__ == '__main__':
    unittest.main()
