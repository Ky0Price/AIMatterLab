"""Check durable conversation-directory allocation across independent worker connections."""

from concurrent.futures import ThreadPoolExecutor
from itertools import product
import json
from pathlib import Path
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from linux_capabilities import fixture_ssh_identity
from studio_worker.infrastructure.store import Store
from studio_worker.transport.routes import dispatch
from studio_worker.workspace import resource_workspace as workspace


class SpecWorkspaceAllocation(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='aimlab-spec-workspaces-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.first = self.worker()
        self.second = self.worker()
        identity = patch.object(workspace, 'identity', fixture_ssh_identity)
        identity.start()
        self.addCleanup(identity.stop)
        marker = self.first.root / 'ssh-service.json'
        marker.write_text(json.dumps({'schema_version': 1, 'role': 'ssh-login-service', 'profile_id': 'fixture-profile'}))
        self.registrations = [self.register(name) for name in ('initial', 'replacement')]

    def worker(self):
        store = Store(self.root / 'service')
        self.addCleanup(store.db.close)
        return SimpleNamespace(root=store.root, store=store, ssh_service_mode=True)

    @staticmethod
    def call(service, operation, data):
        return dispatch(service, 'POST', '/api/resource-workspace/' + operation, data, True)

    def register(self, name):
        root = self.root / name
        (root / 'workfile').mkdir(parents=True)
        (root / 'software').mkdir()
        resource, profile, account, host = workspace._actual_resource(self.first)
        data = {'resource_id': resource, 'workspace_id': workspace._digest(resource, str(root)),
                'profile_id': profile, 'account': account, 'host_identity': host, 'root': str(root)}
        return self.call(self.first, 'register', data)

    @staticmethod
    def read_request(data):
        return {key: data[key] for key in ('resource_id', 'provider', 'thread_id')}

    def request(self, index, *, registration=0, provider='codex', day='2026-12-03'):
        saved = self.registrations[registration]
        return {'resource_id': saved['resource_id'], 'workspace_id': saved['workspace_id'],
                'provider': provider, 'thread_id': 'conversation-' + str(index), 'date': day}

    def test_recovery_keeps_first_owner_root_date_and_marker_in_every_interruption_case(self):
        count = 0
        for fault, registration, day, provider in product(
            ('none', 'before-directory', 'after-marker'),
            (0, 1), ('2026-12-03', '2026-12-04'), ('codex', 'deepseek'),
        ):
            original = self.request(count, provider=provider)
            retry = {**original, 'workspace_id': self.registrations[registration]['workspace_id'], 'date': day}
            count += 1
            owner = self.read_request(original)
            self.assertIsNone(self.call(self.second, 'session', owner))
            if fault == 'none':
                initial_receipt = self.call(self.first, 'allocate', original)
                original_path = Path(initial_receipt['path'])
            elif fault == 'before-directory':
                with patch.object(workspace, '_claim_directory', side_effect=OSError('interrupted before creation')):
                    with self.assertRaisesRegex(OSError, 'interrupted'):
                        self.call(self.first, 'allocate', original)
                original_path = None
            else:
                put = workspace._put
                paths = []

                def interrupted(store, claim):
                    if 'task_number' in claim:
                        paths.append(Path(self.registrations[0]['root']) / 'workfile' / claim['date'] / f'task-{claim["task_number"]}')
                        raise OSError('interrupted after marker')
                    put(store, claim)

                with patch.object(workspace, '_put', side_effect=interrupted):
                    with self.assertRaisesRegex(OSError, 'interrupted'):
                        self.call(self.first, 'allocate', original)
                self.assertEqual(len(paths), 1)
                original_path = paths[0]
                self.assertTrue((original_path / workspace.CLAIM).is_file())
                self.assertIsNone(self.call(self.second, 'session', owner))
            observed = self.call(self.second, 'allocate', retry)
            self.assertEqual((observed['workspace_id'], observed['date']),
                             (original['workspace_id'], original['date']))
            self.assertEqual(observed['root'], self.registrations[0]['root'])
            if original_path is not None:
                self.assertEqual(Path(observed['path']), original_path)
            self.assertTrue(Path(observed['path']).is_dir())
            verified = workspace.verified_session_directory(self.first, observed, provider=provider, thread_id=original['thread_id'])
            self.assertEqual(verified, Path(observed['path']))
            self.assertNotIn('token', observed)
            foreign = 'kimi'
            self.assertIsNone(self.call(self.first, 'session', {**owner, 'provider': foreign}))
            with self.assertRaisesRegex(PermissionError, 'another conversation'):
                workspace.verified_session_directory(self.second, observed, provider=foreign, thread_id=original['thread_id'])
            with self.assertRaisesRegex(PermissionError, 'another conversation'):
                workspace.verified_session_directory(self.second, observed, provider=provider, thread_id='different-thread')
        self.assertEqual(count, 24)

    def test_two_connections_share_a_session_claim_but_different_owners_keep_distinct_directories(self):
        original_day = Path(self.registrations[0]['root']) / 'workfile' / '2026-12-03'
        original_day.mkdir()
        occupied = original_day / 'task-1'
        occupied.write_text('existing file remains')
        barrier = threading.Barrier(4)
        requests = [(self.first, self.request(1)), (self.second, self.request(1)),
                    (self.first, self.request(1, provider='qwen')), (self.second, self.request(2))]

        def agree(request):
            barrier.wait(timeout=10)
            service, data = request
            return self.call(service, 'allocate', data)

        with ThreadPoolExecutor(max_workers=4) as pool:
            left, same, other_provider, other_thread = pool.map(agree, requests)
        self.assertEqual(left['path'], same['path'])
        self.assertEqual({left['task_number'], other_provider['task_number'], other_thread['task_number']}, {2, 3, 4})
        self.assertEqual(occupied.read_text(), 'existing file remains')
        self.assertEqual(len(list(original_day.glob('*/' + workspace.CLAIM))), 3)


if __name__ == '__main__':
    unittest.main()
