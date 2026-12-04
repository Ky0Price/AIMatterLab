"""Exercise the local daemon entry with a disposable store and loopback clients."""
from contextlib import closing, contextmanager
from http.client import HTTPConnection
from itertools import product
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest

WORKER_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WORKER_ROOT))

from studio_worker.compute.launch_protocol import LAUNCH_SCHEMA, host_identity, launch_digest
from studio_worker.infrastructure.store import Store
from studio_worker.infrastructure.util import atomic_json


@unittest.skipUnless(sys.platform.startswith('linux'), 'The local Worker daemon runs on Linux or WSL')
class LocalWorkerRunOwnership(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='aimlab-local-daemon-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / 'worker'
        self.tokens = {}

    @contextmanager
    def daemon(self):
        with closing(socket.socket()) as reserved:
            reserved.bind(('127.0.0.1', 0))
            self.port = reserved.getsockname()[1]
        log_path = self.root.parent / 'daemon.log'
        with log_path.open('a+', encoding='utf-8') as log, subprocess.Popen(
            [sys.executable, '-B', '-m', 'studio_worker.server', '--root', str(self.root), '--port', str(self.port)],
            cwd=WORKER_ROOT, stdout=log, stderr=log,
        ) as daemon:
            try:
                deadline = time.monotonic() + 10
                while daemon.poll() is None and time.monotonic() < deadline:
                    try:
                        self.tokens = json.loads((self.root / 'connection.json').read_text(encoding='utf-8'))
                        if self.request('/api/health')[0] == 200:
                            break
                    except (OSError, json.JSONDecodeError):
                        pass
                    time.sleep(0.02)
                else:
                    self.fail(f'Disposable Worker did not become ready: {log_path.read_text(encoding="utf-8")}')
                yield
            finally:
                daemon.terminate()
                try:
                    daemon.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    daemon.kill()

    def request(self, path, data=None, credential='admin'):
        with closing(HTTPConnection('127.0.0.1', self.port, timeout=3)) as client:
            client.request('GET' if data is None else 'POST', path, None if data is None else json.dumps(data),
                           {'Authorization': 'Bearer ' + self.tokens[credential], 'Content-Type': 'application/json'})
            response = client.getresponse()
            return response.status, json.load(response)

    def register(self, path, data):
        status, result = self.request(path, data)
        self.assertEqual(status, 200, result)
        return result

    def act(self, action, identifier, credential):
        arguments = {'run_id': identifier}
        if credential == 'admin':
            status, result = self.request('/api/run/' + action, arguments)
            return status != 200, result
        status, result = self.request('/mcp', {'jsonrpc': '2.0', 'id': 1, 'method': 'tools/call',
            'params': {'name': action + '_run', 'arguments': arguments}}, credential)
        self.assertEqual(status, 200, result)
        return result['result']['isError'], json.loads(result['result']['content'][0]['text'])

    def test_existing_local_run_actions_preserve_project_authority_across_daemon_restart(self):
        host = host_identity()
        if not host:
            self.skipTest('Linux machine and boot identity are required for the launch-evidence fixture')
        inputs = self.root.parent / 'inputs'
        inputs.mkdir()
        script = inputs / 'run.py'
        script.write_text('# fixture is never executed\n', encoding='utf-8')
        cases = []
        with self.daemon():
            environment = self.register('/api/environments', {'id': 'python', 'name': 'Fixture', 'executables': {'python': sys.executable}})
            for index, (credential, action, evidence, revoked) in enumerate(product(
                ('admin', 'mcp'), ('cancel', 'reconcile'), ('unstarted', 'same_boot_child'), (False, True)
            )):
                project = self.register('/api/projects', {'id': f'project-{index}', 'name': 'Fixture', 'policy': {
                    'input_roots': [str(inputs)], 'engines': ['pydyn.md'], 'environments': [environment['id']],
                }})
                run = self.register('/api/runs/prepare', {'spec': {'project_id': project['id'], 'environment_id': environment['id'],
                    'engine': 'pydyn.md', 'inputs': {'run.py': str(script)}, 'gpu': 0, 'max_seconds': 10,
                    'idempotency_key': 'daemon-fixture'}})
                cases.append((credential, action, evidence, revoked, project, run))
        # Every fixture reaches unknown before the next daemon can look at its queue.
        store = Store(self.root)
        self.addCleanup(store.db.close)
        for _, _, evidence, _, _, run in cases:
            queued = store.update(run, status='queued')
            launch = {'schema': LAUNCH_SCHEMA, 'protocol_version': 2, 'run_id': run['id'],
                      'claim': run['id'], 'store_root': str(self.root)}
            store.claim_launch(queued, {'token': run['id'], 'schema': 1, 'protocol_version': 2,
                                       'host': host, 'payload_sha256': launch_digest(launch)})
            directory = Path(run['directory'])
            atomic_json(directory / 'launch.json', launch)
            if evidence == 'same_boot_child':
                atomic_json(directory / 'child.start.json', {'claim': run['id'], 'host': host})

        with self.daemon():
            for credential, action, evidence, revoked, project, run in cases:
                with self.subTest(credential=credential, action=action, evidence=evidence, revoked=revoked):
                    if revoked:
                        self.register('/api/projects', {**project, 'policy': {**project['policy'], 'engines': []}})
                    error, result = self.act(action, run['id'], credential)
                    stored = store.run(run['id'])
                    self.assertEqual(stored['launch_claim']['token'], run['id'])
                    self.assertEqual(error, revoked, result)
                    if revoked:
                        self.assertIn('Engine is not authorized', result.get('error') or result.get('message') or '')
                        self.assertEqual(stored['status'], 'unknown')
                        self.assertFalse(stored.get('cancellation'))
                        self.assertFalse(stored.get('reconciliation'))
                    elif action == 'cancel':
                        self.assertEqual(stored['status'], 'unknown')
                        self.assertTrue(stored['cancel_requested'])
                        self.assertIs(stored['cancellation']['signal_sent'], False)
                    else:
                        unstarted = evidence == 'unstarted'
                        self.assertEqual(stored['status'], 'cancelled' if unstarted else 'unknown')
                        self.assertEqual(stored['reconciliation']['reason'], 'child_never_started' if unstarted else 'child_may_be_running')
